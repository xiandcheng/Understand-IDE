import { affectedBy } from "../impact";
import { useIdeStore } from "../store";
import type { WorkspaceView } from "../api";
export function ChangeImpact({
  task,
  onTarget,
}: {
  task: WorkspaceView;
  onTarget: (path: string) => void;
}) {
  const overview = useIdeStore((s) => s.overview);
  if (!task.changes.length || !overview?.graph) return null;
  const affected = affectedBy(
    task.changes.map((c) => c.path),
    overview.graph.edges,
  );
  return (
    <details className="change-impact">
      <summary>
        影响范围 · {task.changes.length} 个变更文件 · {affected.length}{" "}
        个关联文件
      </summary>
      <p>
        根据项目图中的静态导入追踪，可能遗漏动态调用。点击路径可设为测试目标。
      </p>
      {!!overview.pendingPaths?.length && (
        <p>项目图有待更新内容，当前结果仅供参考。</p>
      )}
      {affected.map((item) => (
        <div key={item.file}>
          <button type="button" onClick={() => onTarget(item.file)}>
            {item.file}
          </button>
          {item.depth === 1
            ? "直接引用"
            : "间接引用 · 第 " + item.depth + " 层"}{" "}
          · {item.via}
        </div>
      ))}
    </details>
  );
}
