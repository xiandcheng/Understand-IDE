import React, { useEffect, useState } from "react";
import { Save, Sparkles, X, Lock, RotateCcw } from "lucide-react";
import { api } from "../api";
import { useIdeStore } from "../store";

const drafts = new Map<string, { content: string; base: string; rationale?:string }>();

export function useDraftProtection(){
  useEffect(() => {
    const protect = (event: BeforeUnloadEvent) => {
      if (drafts.size) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, []);

}

export const FullPageEditor: React.FC = () => {
  const {
    activeFile,
    activeBlockId,
    language,
    openFile,
    refreshOverview,
    refreshTree,
    setViewMode,
    showToast,
  } = useIdeStore();

  const [rationale,setRationale]=useState("");
  const [draft, setDraft] = useState("");
  const [baseContent, setBaseContent] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!activeFile) return;
    const saved = drafts.get(activeFile.path);
    setBaseContent(saved?.base ?? activeFile.content);
    setRationale(saved?.rationale??"");
    setDraft(saved?.content ?? activeFile.content);
  }, [activeFile?.path, activeFile?.content]);

  if (!activeFile) return null;

  const isDirty = draft !== baseContent;
  const lineCount = draft ? draft.split(/\r\n|\n|\r/).length : 1;

  const handleSaveAndAnalyze = async () => {
    const content=baseContent.includes("\r\n")&&!/(^|[^\r])\n/.test(baseContent)?draft.replace(/\r?\n/g,"\r\n"):draft;
    setSaving(true);
    try {
      const res = await api.saveFileAndAnalyze(activeFile.path, content, baseContent, language,rationale);
      drafts.delete(activeFile.path);
      if(useIdeStore.getState().activeFilePath!==activeFile.path)return;
      await Promise.all([
        openFile(activeFile.path, activeBlockId ?? undefined),
        refreshTree(),
        refreshOverview(),
      ]);
      setViewMode("blocks");
      showToast(res.message || "已保存并更新本地分块", "success");
    } catch (err) {
      showToast(`保存失败：${String(err)}`, "warn");
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    setViewMode("blocks");
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[var(--jb-bg-canvas)] overflow-hidden">
      {/* Edit Mode Banner Bar */}
      <div className="min-h-10 flex-wrap py-1 px-4 bg-[var(--jb-bg-panel)] border-b border-[var(--jb-border)] flex items-center justify-between gap-3 text-[12px] shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="px-2 py-0.5 rounded bg-[#283B63] border border-[#3574F0] text-[#BBD3FF] text-[11px] font-semibold">
            编辑模式
          </span>
          <span className="text-[var(--jb-text-primary)] font-mono-code truncate">{activeFile.path}</span>
          <span className="text-[var(--jb-text-muted)] text-[11.5px] shrink-0">{lineCount} 行</span>
          {isDirty && (
            <span className="px-1.5 py-0.2 rounded bg-[#3E321D] border border-[#6E5425] text-[#F4CA73] text-[10.5px]">
              未保存更改
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isDirty&&<input aria-label="修改思路" placeholder="修改思路（可选）" className="w-[min(25vw,240px)] rounded border border-[var(--jb-border)] px-2 py-1" maxLength={800} value={rationale} onChange={e=>{
            setRationale(e.target.value);
            drafts.set(activeFile.path,{content:draft,base:baseContent,rationale:e.target.value});
          }}/>}
          {isDirty && (
            <button
              onClick={() => {
                drafts.delete(activeFile.path);
                setBaseContent(activeFile.content);
                setDraft(activeFile.content);setRationale("");
              }}
              className="flex items-center gap-1 px-2.5 py-1 rounded bg-[var(--jb-bg-panel)] hover:bg-[var(--jb-bg-elevated)] text-[var(--jb-text-secondary)] text-[11.5px] cursor-pointer"
              title="还原未保存修改"
            >
              <RotateCcw className="w-3.5 h-3.5" /> 还原
            </button>
          )}

          <button
            onClick={() => void handleSaveAndAnalyze()}
            disabled={saving}
            className="flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#2E7D46] hover:bg-[#379453] disabled:opacity-50 text-white text-[12px] font-medium shadow-sm cursor-pointer"
          >
            {saving ? (
              <>
                <Sparkles className="w-3.5 h-3.5 animate-spin" />
                <span>保存中…</span>
              </>
            ) : (
              <>
                <Save className="w-3.5 h-3.5" />
                <span>保存文件</span>
              </>
            )}
          </button>

          <button
            onClick={handleCancel}
            disabled={saving}
            className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--jb-bg-panel)] hover:bg-[var(--jb-bg-elevated)] border border-[var(--jb-border)] text-[var(--jb-text-primary)] text-[11.5px] cursor-pointer"
            title="退出编辑模式并返回只读分块视图"
          >
            <Lock className="w-3 h-3 text-[var(--jb-text-muted)]" />
            <span>退回只读</span>
            <X className="w-3 h-3 ml-0.5" />
          </button>
        </div>
      </div>

      {/* Full-Width Code Textarea with Synchronized Line Gutter */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="w-12 bg-[var(--jb-bg-canvas)] border-r border-[var(--jb-border)] py-4 pr-2.5 text-right font-mono-code text-[12.5px] leading-[1.65] text-[var(--jb-text-muted)] select-none overflow-hidden shrink-0">
          {Array.from({ length: lineCount }, (_, i) => (
            <div key={i}>{i + 1}</div>
          ))}
        </div>
        <textarea
          aria-label="源码编辑器"
          readOnly={saving} wrap="off" onScroll={e=>{const gutter=e.currentTarget.previousElementSibling;if(gutter)gutter.scrollTop=e.currentTarget.scrollTop;}}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            if(e.target.value===baseContent.replace(/\r\n/g,"\n"))drafts.delete(activeFile.path);
            else drafts.set(activeFile.path, { content: e.target.value, base: baseContent,rationale });
          }}
          spellCheck={false}
          className="flex-1 h-full p-4 bg-[var(--jb-bg-canvas)] text-[var(--jb-text-primary)] font-mono-code text-[12.5px] leading-[1.65] outline-none resize-none overflow-auto"
        />
      </div>
    </div>
  );
};
