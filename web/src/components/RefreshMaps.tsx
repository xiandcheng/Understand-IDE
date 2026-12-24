import { RefreshCw, Sparkles } from "lucide-react";
import { useIdeStore } from "../store";

export function RefreshMaps() {
  const paths = useIdeStore((s) => s.overview?.pendingPaths) ?? [];
  const update = useIdeStore((s) => s.syncMaps);
  const busy = useIdeStore((s) => s.syncingMaps);
  const showAnalysis = useIdeStore((s) => s.showAnalysis);
  return (
    <>
      <button
        type="button"
        className="refresh-maps"
        onClick={() => showAnalysis("project")}
      >
        <Sparkles size={14} />
        项目分析
      </button>
      <button
        type="button"
        className="refresh-maps"
        disabled={busy}
        aria-label="更新思路图"
        data-pending={!!paths.length}
        title={[
          "重扫项目、目录、文件和依赖，复用已审批的修改说明。仅本地运行，不调用模型。",
          ...paths.slice(0, 12),
        ].join("\n")}
        onClick={() => void update()}
      >
        <RefreshCw size={14} className={busy ? "animate-spin" : ""} />
        {busy ? "更新中…" : "更新思路图"}
        {!busy && paths.length > 0 && <span>{paths.length} 待更新</span>}
      </button>
    </>
  );
}
