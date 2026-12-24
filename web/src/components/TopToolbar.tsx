import { useEffect, useRef, useState } from "react";
import {
  Orbit,
  Braces,
  Layers3,
  Network,
  Sparkles,
  Languages,
  Play,
  FlaskConical,
  Search,
  X,
  MoonStar,
  Stars,
  Settings2,
  LoaderCircle,
} from "lucide-react";
import { useIdeStore } from "../store";
import type { LangCode, CodeBlock } from "../types";

function useInsightState(block?: CodeBlock) {
  const { activeFile: file, language, analyzingBlocks } = useIdeStore();
  const pending = file?.pendingInsights?.[block?.id ?? "file"];
  const running =
    analyzingBlocks[JSON.stringify([language, file?.path, block?.id])];
  const progress = useIdeStore(
    (s) =>
      s.tasks.find(
        (t) =>
          t.kind === "analyze" &&
          t.status === "running" &&
          t.filePath === file?.path &&
          t.blockId === block?.id,
      )?.progress,
  );
  return { pending, running, progress };
}

export function AnalyzeButton({ block }: { block: CodeBlock }) {
  const { pending, running, progress } = useInsightState(block);
  const { refreshBlockExplanation, setReviewId } = useIdeStore();
  return (
    <button
      className="analyze-btn"
      disabled={running}
      onClick={(e) => {
        e.stopPropagation();
        if (pending) setReviewId(pending);
        else void refreshBlockExplanation(block);
      }}
      title={pending ? "查看交接提示词及结果路径" : "仅分析当前代码块"}
    >
      {running ? (
        <LoaderCircle size={14} className="animate-spin" />
      ) : (
        <Sparkles size={14} />
      )}
      {running ? progress || "分析中…" : pending ? "等待回传" : "分析代码块"}
    </button>
  );
}

function FileIdea() {
  const { activeFile: file, ideaOpen, setIdeaOpen, showMap } = useIdeStore();
  const ref = useRef<HTMLDialogElement>(null);
  const idea = file?.fileIdea;
  useEffect(() => {
    const dialog = ref.current;
    if (ideaOpen && idea) dialog?.showModal();
    else dialog?.close();
  }, [ideaOpen, idea]);
  return (
    <dialog
      className="file-idea"
      aria-label="文件整体思路"
      ref={ref}
      onClose={() => setIdeaOpen(false)}
    >
      {file && idea && (
        <>
          <header>
            <Sparkles size={16} /> 文件思路 · {file.name}
            <span className="ml-auto">{idea.agent}</span>
            <button
              aria-label="关闭文件思路"
              onClick={() => setIdeaOpen(false)}
            >
              <X size={18} />
            </button>
          </header>
          <h2>{idea.title}</h2>
          <p>{idea.summary}</p>
          <ol>
            {idea.steps.map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ol>
          {idea.notes?.map((n, i) => (
            <p key={i}>{n}</p>
          ))}
          <button
            className="analyze-btn"
            onClick={() => showMap(file.path, false)}
          >
            <Network size={14} /> 打开文件思维图
          </button>
        </>
      )}
    </dialog>
  );
}

export function TopToolbar() {
  const {
    status,
    viewMode,
    language,
    activeFile: file,
    setViewMode,
    setLanguage,
    setSearchOpen,
    setSettingsOpen,
    runBlockTest,
    runFile,
    runningFile,
    analyzeCurrentFile,
    showMap,
    loadingFile,
    setReviewId,
    syncInsights,
  } = useIdeStore();
  const { pending, running } = useInsightState();
  const [sky, setSky] = useState(
    () => localStorage.getItem("ide-theme") !== "night",
  );
  useEffect(() => {
    const value = sky ? "stars" : "night";
    document.documentElement.dataset.theme = value;
    localStorage.setItem("ide-theme", value);
  }, [sky]);
  const waiting = Object.keys(file?.pendingInsights ?? {}).length > 0;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void syncInsights().catch(() => undefined);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [waiting, syncInsights]);
  return (
    <>
      <header className="topbar">
        <div className="brand">
          <Orbit size={24} />
          <b>Understand-IDE</b>
          <span title={status?.projectRoot}>{status?.projectName}</span>
        </div>
        <nav aria-label="视图">
          <button
            aria-pressed={!["map", "framework"].includes(viewMode)}
            onClick={() => setViewMode("blocks")}
          >
            <Braces />
            代码结构
          </button>
          <button
            aria-pressed={viewMode === "map"}
            onClick={() => showMap(file?.path ?? "", !file)}
          >
            <Network />
            思维图
          </button>
          <button
            aria-pressed={viewMode === "framework"}
            onClick={() => setViewMode("framework")}
          >
            <Layers3 />
            整体框架图
          </button>
          <button
            className="idea-link"
            disabled={!file || loadingFile || running}
            title={
              file?.fileIdea ? "查看整体思路" : "一键分析当前文件的整体思路"
            }
            onClick={() =>
              pending ? setReviewId(pending) : void analyzeCurrentFile()
            }
          >
            {running ? <LoaderCircle className="animate-spin" /> : <Sparkles />}
            {running ? "分析中…" : pending ? "等待回传" : "文件思路"}
          </button>
        </nav>
        <div className="tools">
          <button
            title="搜索项目 (Ctrl + K)"
            onClick={() => setSearchOpen(true)}
          >
            <Search />
          </button>
          <button
            title={sky ? "星空 · 切换至静夜" : "静夜 · 切换至星空"}
            aria-label="切换主题"
            aria-pressed={sky}
            onClick={() => setSky(!sky)}
          >
            {sky ? <Stars /> : <MoonStar />}
          </button>
          <label>
            <Languages />
            <select
              aria-label="解释语言"
              value={language}
              onChange={(e) => void setLanguage(e.target.value as LangCode)}
            >
              <option value="zh">中文</option>
              <option value="en">English</option>
              <option value="ja">日本語</option>
              <option value="bilingual">双语</option>
            </select>
          </label>
          <button
            aria-label="当前 Agent"
            className="agent-btn"
            title={"分析来源 · " + (file?.analysisSource ?? "尚未分析")}
            onClick={() => setSettingsOpen(true)}
          >
            <i data-live={status?.connected} />
            <span>{status?.label ?? "Agent"}</span>
            <Settings2 />
          </button>
          {file && /\.(?:py|[cm]?js)$/i.test(file.path) && (
            <button
              title="使用本机环境，在独立副本运行已保存的文件"
              aria-label="运行当前文件"
              disabled={runningFile || loadingFile || viewMode === "edit"}
              onClick={() => void runFile(file.path)}
            >
              {runningFile ? (
                <LoaderCircle className="animate-spin" />
              ) : (
                <Play className="text-emerald-300" />
              )}
            </button>
          )}
          <button
            title="在副本运行关联测试或语法检查"
            disabled={!file}
            onClick={() => file && void runBlockTest(file.path)}
          >
            <FlaskConical />
          </button>
        </div>
      </header>
      <FileIdea />
    </>
  );
}
