import {Starfield} from "./components/Starfield";
import { MindMap } from "./components/MindMap";
import { ReadingView } from "./components/ReadingView";
import React, { useEffect, useRef, useState } from "react";
import { X, ChevronRight, FileCode2, Check, RotateCcw, Edit3, Sparkles } from "lucide-react";
import { connectLiveSocket } from "./api";
import { useIdeStore } from "./store";
import { TopToolbar } from "./components/TopToolbar";
import { SidebarExplorer } from "./components/SidebarExplorer";
import { BlockPairView } from "./components/BlockPairView";
import { FloatingExplainPopover } from "./components/FloatingExplainPopover";
import { FullPageEditor,useDraftProtection } from "./components/FullPageEditor";
import { ArchitectureGraphView } from "./components/ArchitectureGraphView";
import { BottomDock } from "./components/BottomDock";
import { AskDrawer } from "./components/AskDrawer";
import { SearchModal } from "./components/SearchModal";
import { SettingsModal } from "./components/SettingsModal";
import { WorkspaceReview } from "./components/WorkspaceReview";
import type { CodeBlock } from "./types";

export const App: React.FC = () => {
  const {
    openTabs,
    activeFilePath,
    activeFile,
    activeBlockId,
    loadingFile,
    viewMode,
    language,
    toast,
    init,
    openFile,
    closeTab,
    setViewMode,
    applyGroupDecision,
    setSearchOpen,
    handleWsEvent,
  } = useIdeStore();

  useDraftProtection();
  const [focus,setFocus]=useState(false);
  useEffect(()=>{document.documentElement.style.setProperty("--code-width",(localStorage.getItem("code-width")||"50")+"%");},[]);
  // On-demand floating explanation popover state (omits permanent right column; shows only when hovering/selecting!)
  const [floatingBlockId, setFloatingBlockId] = useState<string | null>(null);
  const [floatingPinned, setFloatingPinned] = useState(false);
  const showTimerRef=useRef<number | null>(null);
  const cancelShow=()=>{if(showTimerRef.current!==null)window.clearTimeout(showTimerRef.current);};
  const hideTimerRef = useRef<number | null>(null);

  useEffect(() => {
    void init();
    const disconnect = connectLiveSocket((event, payload) => {
      handleWsEvent(event, payload);
    });
    return disconnect;
  }, [init, handleWsEvent]);

  // Clear floating popover when switching files or leaving read-only blocks view
  useEffect(() => {
    setFloatingBlockId(null);
    setFloatingPinned(false);
    return ()=>{cancelShow();if(hideTimerRef.current!==null)window.clearTimeout(hideTimerRef.current);};
  }, [activeFilePath,activeFile?.content,language,viewMode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if((e.ctrlKey||e.metaKey)&&e.code==="Backquote"&&!document.querySelector("dialog[open]")){
        e.preventDefault();
        setFocus(false);
        const state=useIdeStore.getState();
        if(state.bottomOpen&&state.bottomTab==="terminal")state.setBottomOpen(false);
        else state.setBottomTab("terminal");
      }else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === "Escape") {
        cancelShow();
        setFloatingBlockId(null);
        setFloatingPinned(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setSearchOpen]);

  const cancelHideTimer = () => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  };

  const handleHoverBlock = (block: CodeBlock) => {
    cancelHideTimer();
    cancelShow();
    if(floatingPinned)return;
    setFloatingBlockId(null);
    if(activeFile?.explanations[block.id])showTimerRef.current=window.setTimeout(()=>setFloatingBlockId(block.id),1000);
  };

  const handleLeaveBlock = () => {
    cancelShow();
    if (floatingPinned) return;
    cancelHideTimer();
    hideTimerRef.current = window.setTimeout(() => {
      setFloatingBlockId(null);
    }, 260);
  };

  const handleSelectExplain = (block: CodeBlock) => {
    cancelHideTimer();
    cancelShow();
    if(!activeFile?.explanations[block.id])return;
    if (floatingPinned && floatingBlockId === block.id) {
      setFloatingPinned(false);
      setFloatingBlockId(null);
    } else {
      setFloatingBlockId(block.id);
      setFloatingPinned(true);
    }
  };

  const activeBlock = activeFile?.blocks.find((b) => b.id === activeBlockId);
  const floatingBlock =
    viewMode === "blocks" && floatingBlockId && activeFile?.explanations[floatingBlockId]
      ? activeFile?.blocks.find((b) => b.id === floatingBlockId) ?? null
      : null;
  const floatingDiffs =
    floatingBlock && activeFile
      ? activeFile.pendingDiffs.filter(
          (d) =>
            (d.mode==="proposal"?d.oldStartLine:d.startLine) >= floatingBlock.startLine && (d.mode==="proposal"?d.oldEndLine:d.endLine) <= floatingBlock.endLine 
        )
      : [];

  const graph=viewMode==="framework"||viewMode==="map";
  const pathSegments = activeFile ? activeFile.path.split("/") : [];

  return (
    <div data-graph={graph} className="ide-shell h-dvh w-screen flex flex-col overflow-hidden">
      <Starfield reading={!graph}/>
      <TopToolbar />

      {/* 2. Middle IDE Workbench */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Project Explorer / Architecture Framework Sidebar */}
        {!focus&&<SidebarExplorer />}

        {/* Main Workspace + Bottom Dock */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          {/* Editor File Tabs + Subtle Workspace Review Entry */}
          <div className="editor-tabs h-9 bg-[var(--jb-bg-panel)] border-b border-[var(--jb-border)] flex items-center justify-between select-none shrink-0">
            <div className="flex items-center h-full overflow-x-auto min-w-0">
              {openTabs.map((tabPath) => {
                const name = tabPath.split("/").pop() || tabPath;
                const isSelected = tabPath === activeFilePath && !graph;
                return (
                  <div
                    key={tabPath}
                    onClick={() => {
                      if (graph) setViewMode("blocks");
                      void openFile(tabPath);
                    }}
                    className={`group h-full px-3 flex items-center gap-2 border-r border-[var(--jb-border)] text-[12.5px] cursor-pointer shrink-0 border-b-2 transition-colors ${
                      isSelected
                        ? "bg-[var(--jb-bg-canvas)] text-[var(--jb-text-primary)] border-b-[#3574F0]"
                        : "bg-[var(--jb-bg-panel)] text-[var(--jb-text-muted)] border-b-transparent hover:bg-[var(--jb-bg-elevated)] hover:text-[var(--jb-text-primary)]"
                    }`}
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-[#56A8F5]" />
                    <button onClick={e=>{e.stopPropagation();if(graph)setViewMode("blocks");void openFile(tabPath);}}>{name}</button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(tabPath);
                      }}
                      className="p-0.5 rounded hover:bg-[var(--jb-bg-elevated)] opacity-60 group-hover:opacity-100 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="shrink-0 pr-2 flex items-center">
              <button className="text-xs px-2 shrink-0" onClick={()=>setFocus(!focus)}>{focus?"退出专注":"专注"}</button>
              <WorkspaceReview />
            </div>
          </div>

          {/* PyCharm Breadcrumb + Read-Only/Edit Quick Strip (Shown when viewing code) */}
          {activeFile && !graph && (
            <div className="crumb h-8 px-4 bg-[var(--jb-bg-canvas)] border-b border-[var(--jb-border)] flex items-center justify-between gap-4 text-[11.5px] select-none shrink-0">
              <div className="flex items-center gap-1 text-[var(--jb-text-muted)] min-w-0 overflow-hidden">
                {pathSegments.map((seg, i) => (
                  <React.Fragment key={i}>
                    {i > 0 && <ChevronRight className="w-3 h-3 text-[var(--jb-text-muted)] shrink-0" />}
                    <span
                      className={
                        i === pathSegments.length - 1
                          ? "text-[var(--jb-text-primary)] font-medium truncate"
                          : "truncate"
                      }
                    >
                      {seg}
                    </span>
                  </React.Fragment>
                ))}
                {activeBlock && (
                  <>
                    <ChevronRight className="w-3 h-3 text-[var(--jb-text-muted)] shrink-0" />
                    <span className="text-[#A97BFF] font-mono-code truncate">{activeBlock.name}</span>
                  </>
                )}
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <select aria-label="阅读模式" className="bg-[var(--jb-bg-panel)] p-1" value={viewMode} onChange={e=>{const mode=e.target.value;if(mode==="text"||mode==="parallel"||mode==="flow"||mode==="blocks"||mode==="edit")setViewMode(mode);}}>
                  <option value="blocks">悬浮阅读</option><option value="parallel">代码对照</option><option value="text">纯文字</option><option value="flow">执行流程</option><option value="edit">整页编辑</option>
                </select>
                <span className="hidden 2xl:inline text-[var(--jb-text-muted)] truncate max-w-[230px]">
                  {activeFile.meaning[language] || activeFile.meaning.zh}
                </span>

                {activeFile.pendingDiffs.length > 0 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() =>
                        void applyGroupDecision(
                          "accept",
                          activeFile.pendingDiffs.map((d) => ({ filePath: d.filePath, diffId: d.id })),
                          activeFile.name
                        )
                      }
                      className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#264F36] hover:bg-[#2F6A44] text-[#86EFAC] text-[11px] font-medium cursor-pointer"
                    >
                      <Check className="w-3 h-3" /> 全部确认 ({activeFile.pendingDiffs.length})
                    </button>
                    <button
                      onClick={() =>
                        void applyGroupDecision(
                          "reject",
                          activeFile.pendingDiffs.map((d) => ({ filePath: d.filePath, diffId: d.id })),
                          activeFile.name
                        )
                      }
                      className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#4A2226] hover:bg-[#5E2A30] text-[#FCA5A5] text-[11px] font-medium cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" /> 全部拒绝
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Main Content Area: Clean Architecture Framework Graph OR Edit Mode OR Unified Block-by-Block Read-Only Code */}
          <main className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
            {viewMode==="map"?<MindMap/>:viewMode === "framework" ? (
              <ArchitectureGraphView />
            ) : loadingFile && !activeFile ? (
              <div className="flex-1 flex items-center justify-center text-[13px] text-[var(--jb-text-muted)]">
                正在解析文件结构与代码块...
              </div>
            ) : !activeFile ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center px-6 space-y-2">
                <div className="text-[15px] font-semibold text-[var(--jb-text-primary)]">
                  欢迎使用 Understand-IDE
                </div>
                <div className="text-[12.5px] text-[var(--jb-text-muted)] max-w-md">
                  打开文件阅读代码，或从思维图探索目录和模块。
                </div>
              </div>
            ) : viewMode === "edit" ? (
              <FullPageEditor key={activeFile.path} />
            ) : viewMode==="text"||viewMode==="flow"||viewMode==="parallel" ? (
              <ReadingView file={activeFile}/>
            ) : (
              <div className="code-reader flex-1 overflow-y-auto px-5 py-4 space-y-3">
                {/* Compact status / hint bar */}
                <div className="flex items-center justify-between gap-3 px-1 text-[11.5px] text-[var(--jb-text-muted)] select-none">
                  <div className="flex items-center gap-2">
                    <Sparkles size={14}/>
                    <span>{activeFile.blocks.length} 个代码块 · 已分析 {Object.keys(activeFile.explanations).length} 个<span className="hidden md:inline"> · 悬停 1 秒查看分析</span></span>
                  </div>
                  <button
                    onClick={() => setViewMode("edit")}
                    className="flex items-center gap-1 text-[#6BA3FF] hover:text-[#9BC1FF] cursor-pointer shrink-0"
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>编辑文件</span>
                  </button>
                </div>

                {/* Single-Column Full-Width Code Blocks (Right explanation column omitted; shown on-demand in Floating Popover!) */}
                <div className="space-y-4">
                  {activeFile.blocks.map((block) => {
                    const blockDiffs = activeFile.pendingDiffs.filter(
                      (d) =>
                        (d.mode==="proposal"?d.oldStartLine:d.startLine) >= block.startLine && (d.mode==="proposal"?d.oldEndLine:d.endLine) <= block.endLine 
                    );
                    return (
                      <BlockPairView
                        key={block.id}
                        filePath={activeFile.path}
                        fileLanguage={activeFile.language}
                        block={block}
                        explanation={activeFile.explanations[block.id]}
                        diffs={blockDiffs}
                        isActive={activeBlockId === block.id}
                        isExplaining={floatingBlockId === block.id}
                        onHoverBlock={handleHoverBlock}
                        onLeaveBlock={handleLeaveBlock}
                        onSelectExplain={handleSelectExplain}
                      />
                    );
                  })}
                </div>
              </div>
            )}

            {/* On-Demand Floating Explanation Popover */}
            {activeFile && floatingBlock && (
              <FloatingExplainPopover
                filePath={activeFile.path}
                block={floatingBlock}
                explanation={activeFile.explanations[floatingBlock.id]}
                diffs={floatingDiffs}
                pinned={floatingPinned}
                onTogglePin={() => setFloatingPinned((p) => !p)}
                onClose={() => {
                  setFloatingPinned(false);
                  setFloatingBlockId(null);
                }}
                onMouseEnter={cancelHideTimer}
                onMouseLeave={handleLeaveBlock}
              />
            )}
          </main>

          {/* Bottom PyCharm Tool Window & Multi-Agent Dock */}
          {!focus&&<BottomDock />}
        </div>
      </div>

      {/* Modals & Drawers */}
      <AskDrawer />
      <SearchModal />
      <SettingsModal />

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-14 right-5 z-50 px-3.5 py-2 rounded-lg shadow-xl border text-[12.5px] font-medium ${
            toast.tone === "success"
              ? "bg-[var(--jb-bg-canvas)] border-[#326B46] text-[#86EFAC]"
              : toast.tone === "warn"
                ? "bg-[#432428] border-[#78343D] text-[#FCA5A5]"
                : "bg-[#26324A] border-[#3574F0]/60 text-[#C6DBFF]"
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
};

export default App;
