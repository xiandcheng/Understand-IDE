import {AnalyzeButton} from "./TopToolbar";
import { useState } from "react";
import type { CodeBlock, FileDetailPayload } from "../types";
import { CodeSyntax } from "./CodeSyntax";
import { useIdeStore } from "../store";

type Progress = {
  status: string;
  note: string;
  star: boolean;
  hash: string;
  updated: string;
};
const empty: Progress = {
  status: "尚未阅读",
  note: "",
  star: false,
  hash: "",
  updated: "",
};

function ReadingNote({ block, file }: { block: CodeBlock; file: string }) {
  const root = useIdeStore((s) => s.status?.projectRoot);
  const key = JSON.stringify(["understand-note", root, file, block.id]);
  const [value, setValue] = useState<Progress>(
    () => JSON.parse(localStorage.getItem(key) ?? "null") ?? empty,
  );
  const change = (patch: Partial<Progress>) => {
    const next = {
      ...value,
      ...patch,
      updated: new Date().toISOString(),
      hash: block.contentHash,
    };
    localStorage.setItem(key, JSON.stringify(next));
    setValue(next);
  };
  return (
    <details className="mt-2 text-xs">
      <summary>
        {value.star ? "★ " : ""}
        {value.status} · 个人笔记{" "}
        {value.hash && value.hash !== block.contentHash
          ? " · 代码已变，请复读"
          : ""}
      </summary>
      <label>
        阅读进度{" "}
        <select
          value={value.status}
          onChange={(e) => change({ status: e.target.value })}
        >
          {["尚未阅读", "正在理解", "已经理解", "存在疑问", "重点关注"].map(
            (label) => (
              <option key={label}>{label}</option>
            ),
          )}
        </select>
      </label>
      <button
        aria-pressed={value.star}
        onClick={() => change({ star: !value.star })}
      >
        {value.star ? "取消收藏" : "收藏"}
      </button>
      <textarea
        aria-label={"个人笔记 " + block.name}
        value={value.note}
        onChange={(e) => change({ note: e.target.value })}
        className="block w-full my-2 p-2 bg-black/20"
        placeholder="个人补充或疑问，保存在当前浏览器"
      />
    </details>
  );
}
export function ReadingView({ file }: { file: FileDetailPayload }) {
  const {
    viewMode,
    language,
    setActiveBlockId,
    activeBlockId,
    overview,
    openFile,
  } = useIdeStore();
  const [level, setLevel] = useState(
    localStorage.getItem("ide-detail") || "标准",
  );
  const split = viewMode === "parallel",
    flow = viewMode === "flow";
  const edges =
    overview?.graph?.edges.filter(
      (e) => e.from === file.path || e.to === file.path,
    ) ?? [];
  return (
    <section className="reader flex-1 overflow-auto text-sm p-4">
      <header className="flex gap-3 items-center mb-3">
        <strong>{file.name}</strong>
        <label>
          解释深度{" "}
          <select
            value={level}
            onChange={(e) => {
              setLevel(e.target.value);
              localStorage.setItem("ide-detail", e.target.value);
            }}
          >
            <option>精简</option>
            <option>标准</option>
            <option>深度</option>
          </select>
        </label>
        {split && (
          <label>
            代码宽度{" "}
            <input
              type="range"
              min="25"
              max="75"
              defaultValue={localStorage.getItem("code-width") ?? "50"}
              onChange={(e) => {
                localStorage.setItem("code-width", e.target.value);
                document.documentElement.style.setProperty(
                  "--code-width",
                  e.target.value + "%",
                );
              }}
            />
          </label>
        )}
      </header>
      <p className="mb-3">
        {file.meaning[language] ?? "缺少当前语言的文件说明"}
      </p>
      {edges.length > 0 && (
        <details open={flow}>
          <summary>跨文件依赖（静态推断）</summary>
          {edges.map((e, i) => (
            <button
              key={i}
              onClick={() =>
                void openFile(e.from === file.path ? e.to : e.from)
              }
            >
              {e.from} → {e.to}
            </button>
          ))}
        </details>
      )}
      {flow && (
        <p className="my-3">
          以下按源码顺序排列。调用关系来自名称匹配，实际执行路径取决于运行时分支。
        </p>
      )}
      {file.blocks.map((b, index) => {
        const exp = file.explanations[b.id];
        const upstream = file.blocks.filter((other) =>
          other.calls.includes(b.name),
        );
        const code = (
          <CodeSyntax
            code={b.code}
            language={file.language}
            startLine={b.startLine}
          />
        );
        return (
          <article
            id={"read-" + index}
            key={file.path + b.id}
            className="border-b border-[var(--jb-border)] py-3"
            style={{
              display: split ? "grid" : "block",
              gridTemplateColumns: "var(--code-width,50%) minmax(0,1fr)",
              background:
                activeBlockId === b.id ? "var(--jb-bg-panel)" : undefined,
            }}
            onClick={() => setActiveBlockId(b.id)}
          >
            {split && <div className="overflow-x-auto">{code}</div>}
            <div className="px-3 min-w-0 break-words">
              <button onClick={() => setActiveBlockId(b.id)}>
                {flow ? index + 1 + ". " : ""}
                {exp?.title || b.name} · L{b.startLine}–{b.endLine}
              </button>
              {exp?<p>{exp.summary}</p>:<AnalyzeButton block={b}/>}
              {level !== "精简" && exp && (
                <>
                  <p className="mt-2">
                    输入 ·{" "}
                    {exp.paramFlow.map((p) => p.name).join("，") || "未识别"}
                  </p>
                  <ol className="list-decimal pl-5">
                    {exp.steps.map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ol>
                  <p>输出 · {exp.outputFlow.description}</p>
                </>
              )}
              {exp && (
                <details open={level === "深度" || flow}>
                  <summary>
                    参数流向、调用与副作用 ·{" "}
                    {exp.generatedBy === "heuristic" ? "本地推断" : "AI 分析"}
                  </summary>
                  {exp.paramFlow.map((p, i) => (
                    <p key={i}>
                      {p.name} ({p.type}) · {p.source} → {p.usage}
                    </p>
                  ))}
                  <p>
                    {exp.outputFlow.returnType} → {exp.outputFlow.destination}
                  </p>
                  <p>{exp.outputFlow.sideEffects.join("，")}</p>
                  <p>{exp.notes?.join("，")}</p>
                  {upstream.map((c) => (
                    <a key={c.id} href={"#read-" + file.blocks.indexOf(c)}>
                      ← {c.name}{" "}
                    </a>
                  ))}
                  {b.calls.map((name) => {
                    const target = file.blocks.findIndex(
                      (o) => o.name === name,
                    );
                    return target === -1 ? (
                      <span key={name}> → {name} </span>
                    ) : (
                      <a key={name} href={"#read-" + target}>
                        {" "}
                        → {name}
                      </a>
                    );
                  })}
                </details>
              )}
              {!split && (
                <details>
                  <summary>展开源码 · {b.name}</summary>
                  {code}
                </details>
              )}
              <ReadingNote file={file.path} block={b} />
            </div>
          </article>
        );
      })}
    </section>
  );
}
