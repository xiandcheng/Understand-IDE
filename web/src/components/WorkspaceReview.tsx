import {ChangeImpact} from "./ChangeImpact";
import {useIdeStore} from "../store";
import { useEffect, useRef, useState } from "react";
import { api, type WorkspaceSummary, type WorkspaceView } from "../api";

export function WorkspaceReview() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tasks, setTasks] = useState<WorkspaceSummary[]>([]);
  const [task, setTask] = useState<WorkspaceView>();
  const [requirement, setRequirement] = useState("");
  const seq = useRef(0);
  const select = async (id: string, retain = false) => {
    const request = ++seq.current;
    if (!retain) {
      setTask(undefined);
      setOutput("");
      setRequirement("");
    }
    const item = await api.getWorkspace(id);
    if (request !== seq.current) return;
    setTask(item);
    if (!retain)
      setTarget(item.changes.find((c) => c.after !== null)?.path ?? "");
  };
  const [target, setTarget] = useState("");
  const [output, setOutput] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = async (open = false) => {
    const list = await api.getWorkspaces();
    setTasks(list);
    if (open && list[0]) await select(list[0].id);
  };
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (dialog.current?.open)
        void refresh().catch((error) => setOutput(String(error)));
    }, 3000);
    return () => window.clearInterval(timer);
  }, []);
  const {reviewId,setReviewId}=useIdeStore();
  useEffect(()=>{
    if(!reviewId)return;
    dialog.current?.showModal();
    void refresh().catch(error=>setOutput(String(error)));
    void select(reviewId).catch(error=>setOutput(String(error)));
    setReviewId("");
  },[reviewId,setReviewId]);
  const current = tasks.find((item) => item.id === task?.id);
  const stale = current && current.revision !== task?.revision;
  const locked =
    busy ||
    current?.operationRunning ||
    stale ||
    !task ||
    ["accepted", "rejected", "running"].includes(task.status);
  const perform = async (action: string) => {
    if (!task) return;
    setBusy(true);
    try {
      const result = await api.workspaceAction(
        task.id,
        action === "accept" || action === "reject" ? "decision" : action,
        {
          action,
          revision: task.revision,
          filePath: target,
          maxAttempts: 2,
          requirement,
        },
      );
      if (
        action === "restore" &&
        result &&
        typeof result === "object" &&
        "id" in result &&
        typeof result.id === "string"
      ) {
        await refresh();
        await select(result.id);
        return;
      }
      setOutput(
        ["accept", "reject", "collect"].includes(action)
          ? action==="accept"?"已合入 · 可在整体框架图点击「更新思路图」":"操作完成 · " + action
          : JSON.stringify(result, null, 2),
      );
      await refresh();
      await select(task.id, true);
    } catch (error) {
      setOutput(String(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button
        className="px-3 py-1 text-xs text-sky-300 hover:underline"
        onClick={() => {
          dialog.current?.showModal();
          void refresh(true).catch((error) => setOutput(String(error)));
        }}
      >
        独立工作区
      </button>
      <dialog
        ref={dialog}
        className="workspace-dialog m-auto w-[95vw] max-w-6xl h-[85vh] bg-[var(--jb-bg-canvas)] text-[var(--jb-text-primary)] border border-[var(--jb-border)] p-4 backdrop:bg-black/60"
      >
        <header className="flex justify-between items-center mb-3">
          <h2>独立工作区 · 版本映照</h2>
          <button
            onClick={() => dialog.current?.close()}
            aria-label="关闭工作区审阅"
          >
            关闭
          </button>
        </header>
        <div className="flex gap-4 h-[90%]">
          <nav aria-label="工作区任务" className="w-64 shrink-0 overflow-auto">
            {tasks.length === 0 && (
              <p>尚无任务。在底部发送需求后会建立独立副本。</p>
            )}
            {tasks.map((item) => (
              <button
                key={item.id}
                className={`block text-left p-2 mb-2 w-full border ${task?.id === item.id ? "border-sky-400" : "border-gray-600"}`}
                disabled={busy}
                onClick={() =>
                  void select(item.id).catch((error) =>
                    setOutput(String(error)),
                  )
                }
              >
                {item.prompt}
                <br />
                <small>
                  {item.provider} · {item.status} · {item.changeCount} 文件
                </small>
              </button>
            ))}
          </nav>
          <main className="min-w-0 flex-1 overflow-auto">
            {!task && output && <p role="alert">{output}</p>}
            {task && (
              <>
                <p className="text-xs break-all mb-2">副本目录：{task.root}</p>
                <p className="text-xs mb-2">
                  审批会一次写入所有列出的文件。请先审阅候选代码和测试。副本不限制系统访问，仅运行可信代码。
                </p>
                <ChangeImpact task={task} onTarget={setTarget}/>
                {stale && (
                  <button
                    onClick={() =>
                      void select(task.id).catch((error) =>
                        setOutput(String(error)),
                      )
                    }
                  >
                    任务已更新，重新载入并审阅
                  </button>
                )}
                {task.output && task.status==="queued" && (
                  <details>
                    <summary>查看交接提示词</summary>
                    <pre className="whitespace-pre-wrap text-xs">
                      {task.output}
                    </pre>
                  </details>
                )}
                <div className="flex flex-wrap gap-2 mb-3">
                  {task.status === "accepted" && task.changes.length > 0 && (
                    <button
                      disabled={busy}
                      onClick={() => void perform("restore")}
                    >
                      生成恢复提案
                    </button>
                  )}
                  <button
                    disabled={locked}
                    onClick={() => void perform("collect")}
                  >
                    收集修改
                  </button>
                  <button
                    disabled={
                      locked || task.status !== "review" || !task.changes.length
                    }
                    onClick={() => void perform("accept")}
                  >
                    接受全部 {task.changes.length} 个文件
                  </button>
                  <button
                    disabled={locked || task.status !== "review"}
                    onClick={() => void perform("reject")}
                  >
                    拒绝任务
                  </button>
                </div>
                <label className="text-xs block" htmlFor="workspace-test-file">
                  测试目标（相对路径）
                </label>
                <input
                  id="workspace-test-file"
                  className="bg-[var(--jb-bg-elevated)] border border-gray-500 px-2 py-1 w-full mb-2"
                  value={target}
                  onChange={(event) => setTarget(event.target.value)}
                />
                <details className="text-xs my-2">
                  <summary>根据验收要求生成测试</summary>
                  <label>
                    预期行为及边界条件
                    <textarea
                      className="block w-full p-2 bg-black/20"
                      maxLength={5000}
                      value={requirement}
                      onChange={(e) => setRequirement(e.target.value)}
                    />
                  </label>
                  <button
                    disabled={locked || !target || !requirement.trim()}
                    onClick={() => void perform("generate")}
                  >
                    发送源码和要求至已配置模型，生成待审测试
                  </button>
                </details>
                <div className="flex flex-wrap gap-3 text-xs mb-3">
                  <button
                    disabled={busy || !target}
                    onClick={() => void perform("test-plan")}
                  >
                    查看发现的测试
                  </button>
                  <button
                    disabled={locked || !target}
                    onClick={() => void perform("test")}
                  >
                    在副本运行测试
                  </button>
                  <button
                    disabled={locked || !target}
                    onClick={() => void perform("repair")}
                  >
                    AI 修复并复测（最多 2 次）
                  </button>
                  <button
                    onClick={() => {
                      void api
                        .workspaceAction(task.id, "cancel")
                        .catch((error) => setOutput(String(error)));
                    }}
                  >
                    取消测试 / 修复
                  </button>
                </div>
                {task.changes.map((change) => (
                  <details
                    key={change.path}
                    className="border border-gray-600 mb-2 p-2"
                  >
                    <summary>
                      {change.path} ·{" "}
                      {change.before === null
                        ? "新增"
                        : change.after === null
                          ? "删除"
                          : "修改"}
                    </summary>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <section>
                        <h3>原始版本</h3>
                        <pre className="whitespace-pre-wrap bg-red-950/40 p-2">
                          {change.before ?? "（不存在）"}
                        </pre>
                      </section>
                      <section>
                        <h3>候选版本</h3>
                        <pre className="whitespace-pre-wrap bg-green-950/40 p-2">
                          {change.after ?? "（删除）"}
                        </pre>
                      </section>
                    </div>
                  </details>
                ))}
                {task.history.length > 0 && (
                  <details>
                    <summary>最近记录（历史结果可能已过期）</summary>
                    <pre className="whitespace-pre-wrap text-xs">
                      {JSON.stringify(task.history, null, 2)}
                    </pre>
                  </details>
                )}
                {output && (
                  <pre
                    role="status"
                    className="whitespace-pre-wrap text-xs mt-3"
                  >
                    {output}
                  </pre>
                )}
              </>
            )}
          </main>
        </div>
      </dialog>
    </>
  );
}
