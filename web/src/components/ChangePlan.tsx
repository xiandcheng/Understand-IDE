import { useEffect, useState } from "react";
import { api, type WorkspaceSummary } from "../api";
import { useIdeStore } from "../store";

export function ChangePlan() {
  const {
    changePlan,
    setReviewId,
    applyGroupDecision,
    openFile,
    setViewMode,
    showToast,
  } = useIdeStore();
  const [copies, setCopies] = useState<WorkspaceSummary[]>([]);
  const groups = changePlan?.groups ?? [];
  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const list = await api.getWorkspaces();
        if (alive)
          setCopies(
            list.filter(
              (item) =>
                item.changeCount > 0 &&
                !["test", "run"].includes(item.provider) &&
                !["accepted", "rejected"].includes(item.status),
            ),
          );
      } catch (e) {
        if (alive) showToast(String(e), "warn");
      }
    }
    void load();
    const timer = setInterval(load, 4000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [showToast]);
  return (
    <section className="change-plan flex-1 overflow-auto">
      {!copies.length && !groups.length && <p>暂无待审阅的修改。</p>}
      {copies.map((task) => (
        <article key={task.id}>
          <div>
            <strong>{task.rationale || task.prompt}</strong>
            <p>{task.changedPaths?.join(" · ")}</p>
          </div>
          <button onClick={() => setReviewId(task.id)}>
            版本映照 · {task.changeCount} 个文件
          </button>
        </article>
      ))}
      {groups.length > 1 && (
        <div className="flex gap-2 items-center">
          <span>项目文件 · {changePlan?.totalFiles} 个</span>
          <button
            onClick={() =>
              void applyGroupDecision(
                "accept",
                groups.flatMap((g) => g.items),
                "项目文件",
              )
            }
          >
            全部确认
          </button>
          <button
            onClick={() =>
              void applyGroupDecision(
                "reject",
                groups.flatMap((g) => g.items),
                "项目文件",
              )
            }
          >
            全部拒绝
          </button>
        </div>
      )}
      {groups.map((group) => (
        <article key={group.id}>
          <div>
            <strong>{group.rationale}</strong>
            <p>
              {group.files.map((path) => (
                <button
                  key={path}
                  onClick={() => {
                    setViewMode("blocks");
                    void openFile(path);
                  }}
                >
                  {path}
                </button>
              ))}{" "}
              +{group.additions} / −{group.deletions}
            </p>
          </div>
          <button
            onClick={() =>
              void applyGroupDecision("accept", group.items, group.title)
            }
          >
            确认修改
          </button>
          <button
            onClick={() =>
              void applyGroupDecision("reject", group.items, group.title)
            }
          >
            拒绝
          </button>
        </article>
      ))}
    </section>
  );
}
