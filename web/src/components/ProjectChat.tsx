import { useEffect, useRef, useState } from "react";
import { ArrowUp, LoaderCircle, RotateCcw, Sparkles } from "lucide-react";
import * as z from "zod/mini";
import { useIdeStore } from "../store";
import type { AntigravityTask } from "../types";

const provider = {
  "conversation-api": "Antigravity",
  inbox: "本地交接",
  codex: "Codex",
  claude: "Claude Code",
  "llm-api": "模型 API",
};
function Running({ task }: { task: AntigravityTask }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const elapsed = Math.max(
    0,
    Math.floor((now - Date.parse(task.createdAt)) / 1000),
  );
  return (
    <span role="status">
      {task.progress ||
        (task.kind === "ask" ? "正在阅读项目…" : "正在处理需求…")}{" "}
      · {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
      {task.preview && (
        <span className="block whitespace-pre-wrap">{task.preview}</span>
      )}
    </span>
  );
}
function reply(t: AntigravityTask) {
  if (t.reviewState === "accepted")
    return "已合入项目 · " + (t.changedPaths?.length || 0) + " 个文件";
  if (t.reviewState === "rejected") return "已拒绝，原项目保持不变。";
  if (t.status === "queued") return "已交接，等待副本执行";
  if (t.status === "running") return <Running task={t} />;
  if (t.status === "error") {
    if (/timeout|timed out|reconnect|超时/i.test(t.responseText ?? ""))
      return "连接超时，请检查本机网络后重试。";
    if (
      t.mode === "codex" &&
      !t.autoRouted &&
      t.responseText?.startsWith("Codex CLI 执行返回码")
    )
      return "上次 Codex 执行未完成，可重新发送。";
  }
  return t.responseText;
}

export function ProjectChat() {
  const {
    tasks,
    sendCommand,
    setReviewId,
    setBottomTab,
    selectFlow,
    setViewMode,
    overview,
    showToast,
    status,
    chatDraft,
    setChatDraft,
    chatBusy,
  } = useIdeStore();
  const [expanded, setExpanded] = useState(false);
  const turns = tasks
    .filter((t) => t.kind !== "analyze")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const last = turns.at(-1);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [last?.id, last?.status, last?.preview]);
  const submit = async () => {
    const value = z
      .string()
      .check(z.minLength(1), z.maxLength(20000))
      .safeParse(chatDraft.trim());
    if (!value.success || chatBusy) return;
    const original = chatDraft;
    setChatDraft("");
    try {
      await sendCommand("chat", value.data);
    } catch (err) {
      if (!useIdeStore.getState().chatDraft) setChatDraft(original);
      showToast(String(err), "warn");
    }
  };
  return (
    <section className="project-chat">
      <div role="log" aria-label="项目消息" ref={log}>
        {turns.length === 0 && (
          <p className="m-auto text-sm text-[var(--soft)]">
            可以询问项目，也可以直接描述希望修改或新增的功能。
          </p>
        )}
        {!expanded && turns.length > 30 && (
          <button onClick={() => setExpanded(true)}>查看更早的消息</button>
        )}
        {(expanded ? turns : turns.slice(-30)).map((t) => {
          const changed =
            !!t.changedPaths?.length ||
            (!t.changedPaths &&
              t.status === "done" &&
              ["modify", "optimize", "command"].includes(t.kind));
          return (
            <article key={t.id}>
              <p>
                {t.filePath && !t.autoRouted && <small>{t.filePath} · </small>}
                {t.prompt}
              </p>
              <div className="chat-reply" data-state={t.status}>
                {t.status === "running" ? (
                  <LoaderCircle className="animate-spin" size={14} />
                ) : (
                  <Sparkles size={14} />
                )}
                <span
                  title={[t.codexModel, t.codexEffort]
                    .filter(Boolean)
                    .join(" · ")}
                >
                  {provider[t.mode]}
                </span>
                <div>
                  {reply(t)}
                  {t.mode === "codex" &&
                    t.codexThreadId &&
                    z.uuid().safeParse(t.codexThreadId).success && (
                      <a
                        href={"codex://threads/" + t.codexThreadId}
                        title="使用本机 Codex 打开这条会话"
                        className="ml-2 text-xs text-[var(--ice)]"
                      >
                        在 Codex 打开
                      </a>
                    )}
                  {t.reviewState === "accepted" && t.workspaceId && (
                    <button
                      onClick={() => {
                        const id = "accepted:" + t.workspaceId;
                        selectFlow(id);
                        setViewMode("framework");
                        if (!overview?.flows.some((flow) => flow.id === id))
                          showToast(
                            "点击「更新思路图」同步已合入的功能",
                            "info",
                          );
                      }}
                    >
                      查看思路图
                    </button>
                  )}
                  {changed && !t.reviewState && (
                    <button onClick={() => setBottomTab("change-plan")}>
                      变更整体思路
                    </button>
                  )}
                  {(changed || t.status === "queued") && t.workspaceId && (
                    <button onClick={() => setReviewId(t.workspaceId ?? "")}>
                      {changed ? "查看版本映照" : "查看交接"}
                    </button>
                  )}
                  {(t.status === "error" || t.status === "cancelled") && (
                    <button
                      title="填回输入框，确认后重新发送"
                      onClick={() => {
                        setChatDraft(t.prompt);
                        input.current?.focus();
                      }}
                    >
                      <RotateCcw size={12} />
                      重新编辑
                    </button>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <textarea
          ref={input}
          aria-label="项目消息输入"
          maxLength={20000}
          rows={1}
          value={chatDraft}
          placeholder={
            "向 " + (status?.label ?? "Agent") + " 提问，或描述希望修改的功能…"
          }
          onChange={(e) => setChatDraft(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        <button
          aria-label="发送请求"
          title="Enter 发送，Shift + Enter 换行"
          type="submit"
          disabled={chatBusy || !chatDraft.trim()}
        >
          <ArrowUp size={16} />
        </button>
      </form>
    </section>
  );
}
