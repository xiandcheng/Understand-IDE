import { api } from "../api";
import { PanelResize } from "./PanelResize";
import React from "react";
import { ProjectChat } from "./ProjectChat";
import {
  Terminal,
  CheckCircle2,
  XCircle,
  ChevronDown,
  ChevronUp,
  Sparkles,
  Compass,
} from "lucide-react";
import { useIdeStore } from "../store";
import { RetryTest } from "./RetryTest";
const ChangePlan = React.lazy(() =>
  import("./ChangePlan").then((m) => ({ default: m.ChangePlan })),
);
const AnalysisPanel = React.lazy(() =>
  import("./AnalysisPanel").then((m) => ({ default: m.AnalysisPanel })),
);
const TerminalPanel = React.lazy(() => import("./TerminalPanel"));
export const BottomDock: React.FC = () => {
  const {
    bottomTab,
    bottomOpen,
    tasks: history,
    tests,
    runningFile,
    changePlan,
    setBottomTab,
    setBottomOpen,
  } = useIdeStore();

  const terminalVisible = bottomOpen && bottomTab === "terminal";
  const [opened, setOpened] = React.useState(false);
  React.useEffect(() => {
    if (terminalVisible) setOpened(true);
  }, [terminalVisible]);
  const tasks = history.filter((task) => task.kind !== "analyze");
  const checks = tests.filter(
    (t) =>
      t.testType !== "run" &&
      ["passed", "failed", "timeout"].includes(t.status),
  );
  const passedCount = checks.filter((t) => t.passed).length;
  const staleCount = tests.filter((t) => t.status === "stale").length;
  const featureCount = changePlan?.totalFeatures ?? 0;

  return (
    <section
      className={`ide-dock bg-[var(--jb-bg-panel)] border-t border-[var(--jb-border)] flex flex-col relative shrink-0 ${
        bottomOpen ? "h-[min(65vh,var(--dock-height,245px))]" : "min-h-9"
      }`}
    >
      {bottomOpen && <PanelResize />}
      {history
        .filter((task) => task.status === "running" && task.mode === "codex")
        .map((task) => (
          <div key={task.id} className="codex-activity">
            <span className="min-w-0 truncate">
              {task.kind === "analyze"
                ? (task.filePath || task.prompt) + " · "
                : "Codex · "}
              {task.progress || "处理中…"}
            </span>
            <button
              type="button"
              onClick={() =>
                void api
                  .cancelCodex(task.id)
                  .catch((e) =>
                    useIdeStore.getState().showToast(String(e), "warn"),
                  )
              }
            >
              停止任务
            </button>
          </div>
        ))}
      {/* PyCharm Bottom Dock Tab Strip */}
      <div className="h-9 px-3 bg-[var(--jb-bg-panel)] border-b border-[var(--jb-border)] flex items-center justify-between select-none shrink-0 overflow-x-auto">
        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={() => setBottomTab("command")}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              bottomTab === "command" && bottomOpen
                ? "border-[#3574F0] text-[var(--jb-text-primary)]"
                : "border-transparent text-[var(--jb-text-muted)] hover:text-[var(--jb-text-primary)]"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-[#6BA3FF]" />
            <span>项目对话</span>
            {tasks.length > 0 && (
              <span className="px-1.5 rounded-full bg-[var(--jb-bg-elevated)] text-[10.5px] text-[var(--jb-text-secondary)]">
                {tasks.length}
              </span>
            )}
          </button>

          {opened && (
            <button
              type="button"
              className="flex gap-1 items-center px-3 py-1 text-xs aria-pressed:text-[var(--ice)]"
              aria-pressed={terminalVisible}
              onClick={() => setBottomTab("terminal")}
            >
              <Terminal size={14} />
              终端
            </button>
          )}
          <button
            onClick={() => setBottomTab("tests")}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              bottomTab === "tests" && bottomOpen
                ? "border-[#3574F0] text-[var(--jb-text-primary)]"
                : "border-transparent text-[var(--jb-text-muted)] hover:text-[var(--jb-text-primary)]"
            }`}
          >
            <Terminal className="w-3.5 h-3.5 text-[#57965C]" />
            <span>
              运行与测试
              {checks.length > 0
                ? ` (${passedCount}/${checks.length} 检查通过)`
                : ""}
              {staleCount > 0 && " · " + staleCount + " 已过期"}
            </span>
          </button>

          <button
            aria-label="变更整体思路"
            onClick={() => setBottomTab("change-plan")}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              bottomTab === "change-plan" && bottomOpen
                ? "border-[#3FB950] text-[var(--jb-text-primary)]"
                : "border-transparent text-[var(--jb-text-muted)] hover:text-[var(--jb-text-primary)]"
            }`}
          >
            <Compass className="w-3.5 h-3.5 text-[#4ADE80]" />
            <span>变更整体思路</span>
            {featureCount > 0 && (
              <span className="px-1.5 rounded-full bg-[#244A34] border border-[#377B50] text-[10.5px] text-[#86EFAC] font-semibold">
                {featureCount} 项功能
              </span>
            )}
          </button>
        </div>

        <React.Suspense fallback={null}>
          <AnalysisPanel />
        </React.Suspense>
        <button
          onClick={() => setBottomOpen(!bottomOpen)}
          className="p-1 rounded hover:bg-[var(--jb-bg-elevated)] text-[var(--jb-text-muted)] hover:text-[var(--jb-text-primary)] cursor-pointer shrink-0"
          title={bottomOpen ? "折叠底部面板" : "展开底部面板"}
        >
          {bottomOpen ? (
            <ChevronDown className="w-4 h-4" />
          ) : (
            <ChevronUp className="w-4 h-4" />
          )}
        </button>
      </div>

      {opened && (
        <div className="flex-1 min-h-0" hidden={!terminalVisible}>
          <React.Suspense fallback={<p role="status">正在加载终端…</p>}>
            <TerminalPanel
              visible={terminalVisible}
              onClose={() => {
                setOpened(false);
                setBottomTab("command");
              }}
            />
          </React.Suspense>
        </div>
      )}
      {bottomOpen && !terminalVisible && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {bottomTab === "command" && <ProjectChat />}

          {bottomTab === "tests" && (
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {runningFile && (
                <p role="status" className="text-xs text-[var(--ice)]">
                  正在独立副本运行…
                </p>
              )}
              {tests.length === 0 ? (
                <div className="text-[12px] text-[var(--jb-text-muted)] text-center py-6">
                  使用顶部运行或测试按钮，结果会显示在这里。
                </div>
              ) : (
                tests.map((r) => (
                  <div
                    key={r.id}
                    className="rounded-md bg-[var(--jb-bg-canvas)] border border-[var(--jb-border)] overflow-hidden"
                  >
                    <div className="px-3 py-1.5 bg-[var(--jb-bg-panel)] flex items-center justify-between text-[12px]">
                      <div className="flex items-center gap-2">
                        {r.status === "stale" ? (
                          <span className="text-[var(--ice)]">已过期</span>
                        ) : r.passed ? (
                          <CheckCircle2 className="w-4 h-4 text-[#4ADE80]" />
                        ) : (
                          <XCircle className="w-4 h-4 text-[#F87171]" />
                        )}
                        <span className="font-mono-code text-[var(--jb-text-primary)]">
                          {r.testType === "run" ? "运行 · " : ""}
                          {r.filePath}
                          {r.blockName ? ` :: ${r.blockName}` : ""}
                        </span>
                        <span className="text-[11px] text-[var(--jb-text-muted)] font-mono-code break-all">
                          {r.command} · 退出码 {r.exitCode}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono-code text-[var(--jb-text-muted)]">
                        {r.durationMs}ms
                      </span>
                    </div>
                    {r.status === "environment-missing" &&
                      r.filePath.endsWith(".py") &&
                      r.testType === "unit" && <RetryTest result={r} />}
                    <pre className="m-0 p-2.5 text-[11.5px] font-mono-code text-[var(--jb-text-secondary)] whitespace-pre-wrap max-h-28 overflow-y-auto">
                      {r.output}
                    </pre>
                  </div>
                ))
              )}
            </div>
          )}

          {bottomTab === "change-plan" && (
            <React.Suspense fallback={null}>
              <ChangePlan />
            </React.Suspense>
          )}
        </div>
      )}
    </section>
  );
};
