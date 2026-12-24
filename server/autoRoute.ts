import type { AntigravityTask, FileTreeNode } from "./types.js";
import type { ProjectScanner } from "./scanner.js";
import type { ProjectConversations } from "./conversations.js";

const question =
  /^(?:请问|怎么|如何|能否|可否|什么|为什么|解释|介绍|说明|帮我理解|告诉我|why\b|how\b|what\b|explain\b)|只(?:想)?(?:问|聊|解释|分析)|是(?:怎么|如何)实现|支持(?:哪些|什么)|实现了(?:哪些|什么)|(?:吗|么)[。 ]*$|\b(?:do not|don.t|never)\s+(?:edit|change|modify|write)\b|(?:不要|不用|先别|别)(?:改|修改|写|动|实现)|[?？]$/i;
const edit =
  /增加|添加|新增|加个|加上|加一|加入|加点|加.{1,16}功能|改一下|改一改|改掉|改进|改写|做一个|写一个|补上|适配|重写|改为|改成|更改|改下|修改|调整|完善|实现|支持|修复|优化|删除|移除|去掉|补充|重构|创建|编写|开发|扩展|写个|做个|加回|替换|更新|引入|\b(add|build|change|update|implement|create|remove|delete|fix|refactor|modify|replace)\b/i;
const continuation =
  /^(?:请|麻烦)?(?:继续|接着|刚才|上次|上一|再|还要|另外再|这个功能|刚刚|在此基础|上面|它的|那就|also\b|continue\b|then\b|and\b)/i;
export function chatKind(text: string): "modify" | "ask" {
  if (question.test(text)) return "ask";
  return edit.test(text) ||
    /^(?:继续|接着)(?:做|处理|完成|执行|修改)?[。！! ]*$/.test(text)
    ? "modify"
    : "ask";
}
function topicOf(text: string) {
  return text
    .toLowerCase()
    .replace(
      /(?:请|帮我|希望|想要|增加|添加|新增|实现|调整|优化|完善|修改|修复|功能|项目|代码|文件|一下|继续|再加|的|模块|逻辑|一个)|\b(?:the|a|and|add|change|update|fix|feature|implement)\b/gi,
      "",
    )
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim()
    .slice(0, 80);
}
function tokens(text: string) {
  const pieces =
    text.toLowerCase().match(/[a-z0-9]{2,}|[\u3400-\u9fff]+/g) ?? [];
  const result = new Set<string>();
  for (const piece of pieces) {
    if (/^[a-z0-9]/.test(piece)) result.add(piece);
    else
      for (let i = 0; i < piece.length - 1; i++)
        result.add(piece.slice(i, i + 2));
  }
  return result;
}
function affinity(query: Set<string>, value: string) {
  let score = 0;
  for (const part of tokens(value)) if (query.has(part)) score++;
  return score;
}

export function routeChat(
  scanner: ProjectScanner,
  conversations: ProjectConversations,
  tasks: AntigravityTask[],
  text: string,
) {
  const kind = chatKind(text);
  const topic = topicOf(text);
  const query = tokens(topic);
  const files: FileTreeNode[] = [];
  const dirs: FileTreeNode[] = [];
  const visit = (nodes: FileTreeNode[]) => {
    for (const n of nodes) {
      if (n.type === "file") files.push(n);
      else {
        if (!n.path.includes("/")) dirs.push(n);
        visit(n.children ?? []);
      }
    }
  };
  visit(scanner.scanTree(new Map()));
  const mentions = (name: string) =>
    new RegExp(
      "(^|[^a-z0-9_])" +
        name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
        "(?=$|[^a-z0-9_])",
      "i",
    ).test(text.replaceAll("\\", "/"));
  const explicit = files.filter((f) => mentions(f.path));
  const named = explicit.length
    ? explicit
    : files.filter((f) => mentions(f.name));
  const autoFile = named.length === 1 ? named[0].path : undefined;
  const folders = dirs.filter((d) => mentions(d.name));
  const folder = folders.length === 1 ? folders[0].path : undefined;
  const previous = tasks.filter(
    (t) => t.kind !== "analyze" && t.conversationId && t.status !== "error" && t.status !== "cancelled",
  );
  const last = previous[0];
  const existing = (task: AntigravityTask) => ({
    kind,
    topic: task.topic || topic,
    thread: conversations.resume(task),
  });
  if (!named.length && !folders.length && last && continuation.test(text)) {
    if (kind === "modify" && !last.parentConversationId)
      return {
        kind,
        topic,
        thread: conversations.feature(topic || last.topic || text),
      };
    return existing(last);
  }
  if (
    !folder &&
    !autoFile &&
    kind === "ask" &&
    /这个项目|整个项目|项目整体|项目是|the project|整个工程/i.test(text)
  )
    return { kind, thread: conversations.thread(), topic };
  if (folders.length > 1)
    return {
      kind,
      topic,
      thread: conversations.feature(topic || text),
      filePath: autoFile,
    };
  const scored = files
    .map((file) => {
      const name = file.name.replace(/\.[^.]+$/, "");
      const score =
        affinity(query, name) * 5 +
        affinity(query, (file.exports ?? []).join(" ")) * 2 +
        affinity(query, file.meaning.zh || "");
      return { file, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  const likely =
    scored[0]?.score > (scored[1]?.score ?? 0) ? scored[0]?.file : undefined;
  const inferred =
    autoFile || (!folder && !named.length ? likely?.path : undefined);
  const top =
    folder || (inferred?.includes("/") ? inferred.split("/")[0] : undefined);
  const related = previous.find(
    (t) =>
      t.topic &&
      topic &&
      t.parentConversationId &&
      (topic.includes(t.topic) ||
        t.topic.includes(topic) ||
        affinity(query, t.topic) >= 2),
  );
  if (!named.length && !folder && related) return existing(related);
  const fromChanges = previous.find(
    (t) =>
      t.parentConversationId &&
      t.changedPaths?.some(
        (p) => p === inferred || (top && p.startsWith(top + "/")),
      ),
  );
  if (fromChanges) return { ...existing(fromChanges), filePath: autoFile };
  if (top)
    return {
      kind,
      topic,
      thread: conversations.thread(undefined, top),
      filePath: autoFile,
    };
  if (kind === "ask" && !inferred)
    return { kind, topic, thread: conversations.thread() };
  const key = inferred || topic || text.slice(0, 80);
  return {
    kind,
    topic: topic || key,
    filePath: autoFile,
    thread: conversations.feature(key),
  };
}
