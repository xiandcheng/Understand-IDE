import {PanelResize} from "./PanelResize";
import React, { useState } from "react";
import {
  ChevronRight,
  ChevronDown,
  Folder,
  FolderOpen,
  FileCode,
  FileJson,
  FileText,
  FolderTree,
  Network,
  ListTree,
  Search,SquareTerminal,
  Settings,
  RefreshCw,
} from "lucide-react";
import { useIdeStore } from "../store";
import type { FileTreeNode, LangCode } from "../types";

function getMeaningText(meaning: Record<string, string>, lang: LangCode): string {
  return meaning[lang] || meaning.zh || meaning.en || "";
}

function FileIcon({ language, name }: { language: string; name: string }) {
  if (language === "python") return <FileCode className="w-3.5 h-3.5 text-[#519ABA] shrink-0" />;
  if (["typescript", "tsx"].includes(language)) return <FileCode className="w-3.5 h-3.5 text-[#3574F0] shrink-0" />;
  if (["javascript", "jsx"].includes(language)) return <FileCode className="w-3.5 h-3.5 text-[#E5C07B] shrink-0" />;
  if (language === "json" || name.endsWith(".json")) return <FileJson className="w-3.5 h-3.5 text-[#E09F3E] shrink-0" />;
  return <FileText className="w-3.5 h-3.5 text-[var(--jb-text-muted)] shrink-0" />;
}

interface TreeItemProps {
  node: FileTreeNode;
  depth: number;
  expanded: Record<string, boolean>;
  toggleExpand: (path: string,open:boolean) => void;
}

const TreeItem: React.FC<TreeItemProps> = ({ node, depth, expanded, toggleExpand }) => {
  const { activeFilePath, language, openFile, setViewMode,showMap } = useIdeStore();
  const isSelected = node.type === "file" && activeFilePath === node.path;
  const isOpen = expanded[node.path] ?? depth < 2;
  const meaningText = getMeaningText(node.meaning, language);

  return (
    <div>
      <div className="tree-row">
      <button data-open={node.type==="file"} aria-expanded={node.type==="dir"?isOpen:undefined}
        onClick={() => {
          if (node.type === "dir") toggleExpand(node.path,isOpen);
          else {
            setViewMode("blocks");
            void openFile(node.path);
          }
        }}
        style={{ paddingLeft: `${8 + depth * 14}px` }}
        title={node.detail || `${node.path} — ${meaningText}`}
        className={`group flex w-full text-left flex-col py-1.5 pr-2.5 rounded-md mx-1 cursor-pointer transition-colors ${
          isSelected ? "bg-[#2E436E] text-white" : "hover:bg-[var(--jb-bg-elevated)] text-[var(--jb-text-primary)]"
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {node.type === "dir" ? (
            <>
              {isOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-[var(--jb-text-muted)] shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-[var(--jb-text-muted)] shrink-0" />
              )}
              {isOpen ? (
                <FolderOpen className="w-3.5 h-3.5 text-[#D8A657] shrink-0" />
              ) : (
                <Folder className="w-3.5 h-3.5 text-[#D8A657] shrink-0" />
              )}
            </>
          ) : (
            <>
              <span className="w-3.5 shrink-0" />
              <FileIcon language={node.language} name={node.name} />
            </>
          )}

          <span
            className={`text-[12.5px] truncate ${
              node.type === "dir" ? "font-medium" : "font-normal"
            } ${node.hasPendingDiff && !isSelected ? "text-[#6BA3FF]" : ""}`}
          >
            {node.name}
          </span>

          {node.pendingDiffCount ? (
            <span className="ml-auto shrink-0 flex items-center gap-1">
              <span className="px-1.5 py-0.2 rounded-full bg-[#264F36] text-[#7BD88F] text-[10px] font-semibold">
                +{node.pendingDiffCount}
              </span>
            </span>
          ) : null}
        </div>

        {meaningText && (
          <div
            className={`pl-6 text-[11px] leading-snug truncate mt-0.5 ${
              isSelected ? "text-[#BBD3FF]" : "text-[var(--jb-text-muted)] group-hover:text-[var(--jb-text-muted)]"
            }`}
          >
            {meaningText}
          </div>
        )}
      </button>
      <button data-open="true" className="tree-map" title={"打开 "+node.name+" 思维图"} aria-label={node.path+" 思维图"} onClick={()=>showMap(node.path,node.type==="dir")}><Network size={14}/></button>
      </div>
      {node.type === "dir" && isOpen && node.children && (
        <div>
          {node.children.map((child) => (
            <TreeItem
              key={child.id}
              node={child}
              depth={depth + 1}
              expanded={expanded}
              toggleExpand={toggleExpand}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export const SidebarExplorer: React.FC = () => {
  const {
    tree,
    leftRailTab,
    activeFile,
    activeBlockId,
    setLeftRailTab,
    setViewMode,
    setSearchOpen,bottomOpen,bottomTab,setBottomTab,setBottomOpen,
    setSettingsOpen,
    setActiveBlockId,
    refreshTree,showMap,
  } = useIdeStore();

  const [mobileOpen,setMobileOpen]=useState(false);
  const toggle=(tab:"project"|"structure")=>{
    setMobileOpen(!mobileOpen||tab!==leftRailTab);
    setLeftRailTab(tab);
  };
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState("");

  const toggleExpand = (p: string,open:boolean) => {
    setExpanded((prev) => ({ ...prev, [p]: !open }));
  };

  const filterTree = (nodes: FileTreeNode[], q: string): FileTreeNode[] => {
    if (!q.trim()) return nodes;
    const lower = q.toLowerCase();
    const out: FileTreeNode[] = [];
    for (const n of nodes) {
      const text = `${n.name} ${n.path} ${Object.values(n.meaning).join(" ")}`.toLowerCase();
      if (n.type === "dir") {
        const filteredChildren = filterTree(n.children ?? [], q);
        if (text.includes(lower) || filteredChildren.length > 0) {
          out.push({ ...n, children: filteredChildren });
        }
      } else if (text.includes(lower)) {
        out.push(n);
      }
    }
    return out;
  };

  const visibleTree = filterTree(tree, filter);

  return (
    <aside data-open={mobileOpen} onKeyDown={event=>{if(event.key==="Escape")setMobileOpen(false);}} className="project-side flex h-full shrink-0 select-none">
      {/* Far-left PyCharm New UI narrow icon rail */}
      <div className="w-11 bg-[var(--jb-bg-panel)] border-r border-[var(--jb-border)] flex flex-col items-center py-2 justify-between">
        <div className="flex flex-col items-center gap-1.5">
          <button
            onClick={() => toggle("project")}
            className={`w-8 h-8 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
              leftRailTab === "project"
                ? "bg-[#3574F0]/20 text-[#6BA3FF] border border-[#3574F0]/40"
                : "text-[var(--jb-text-muted)] hover:bg-[var(--jb-bg-elevated)] hover:text-[var(--jb-text-primary)]"
            }`}
            title="项目结构与文件含义"
          >
            <FolderTree className="w-4 h-4" />
          </button>

          <button
            onClick={() => setSearchOpen(true)}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--jb-text-muted)] hover:bg-[var(--jb-bg-elevated)] hover:text-[var(--jb-text-primary)] transition-colors cursor-pointer"
            title="全局语义搜索 (Ctrl+K)"
          >
            <Search className="w-4 h-4" />
          </button>

          <button
            onClick={() => toggle("structure")}
            className={`w-8 h-8 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
              leftRailTab === "structure"
                ? "bg-[#3574F0]/20 text-[#6BA3FF] border border-[#3574F0]/40"
                : "text-[var(--jb-text-muted)] hover:bg-[var(--jb-bg-elevated)] hover:text-[var(--jb-text-primary)]"
            }`}
            title="当前文件代码块大纲 (Structure)"
          >
            <ListTree className="w-4 h-4" />
          </button>
          <button type="button" aria-label="终端" title="终端 · Ctrl+` · 在当前项目目录执行命令" aria-pressed={bottomOpen&&bottomTab==="terminal"}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--jb-text-muted)] hover:bg-[var(--jb-bg-elevated)] aria-pressed:text-[var(--ice)]"
            onClick={()=>{setMobileOpen(false); if(bottomOpen&&bottomTab==="terminal")setBottomOpen(false);else setBottomTab("terminal");}}>
            <SquareTerminal size={17}/>
          </button>

        </div>

        <button
          onClick={() => setSettingsOpen(true)}
          className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--jb-text-muted)] hover:bg-[var(--jb-bg-elevated)] hover:text-[var(--jb-text-primary)] transition-colors cursor-pointer"
          title="设置"
        >
          <Settings className="w-4 h-4" />
        </button>
      </div>

      {/* Main Sidebar Panel */}
      {mobileOpen&&<button aria-label="收起文件树" className="side-dismiss" onClick={()=>setMobileOpen(false)}/>}
      <div onClick={e=>{if((e.target as Element).closest('[data-open="true"] button[data-open=true],.tree-map,.map-root,.outline-item'))setMobileOpen(false);}} className="explorer relative w-[min(60vw,var(--sidebar-width,285px))] bg-[var(--jb-bg-panel)] border-r border-[var(--jb-border)] flex flex-col min-h-0">
        <PanelResize side/>
        {leftRailTab === "project" && (
          <>
            <div className="px-3 py-2.5 border-b border-[var(--jb-border)] flex items-center justify-between">
              <span className="text-[12px] font-semibold text-[var(--jb-text-primary)] tracking-wide">
                项目结构
              </span>
              <button className="map-root ml-auto mr-2 flex items-center gap-1 text-xs" onClick={()=>showMap("",true)}><Network size={14}/>目录图</button>
              <button
                onClick={() => void refreshTree()}
                className="p-1 rounded hover:bg-[var(--jb-bg-elevated)] text-[var(--jb-text-muted)] hover:text-[var(--jb-text-primary)] cursor-pointer"
                title="重新扫描项目文件"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="px-2.5 py-2 border-b border-[var(--jb-border)]">
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                aria-label="筛选文件" placeholder="筛选文件或含义…"
                className="w-full bg-[var(--jb-bg-canvas)] border border-[var(--jb-border)] focus:border-[#3574F0] rounded px-2.5 py-1 text-[12px] text-[var(--jb-text-primary)] placeholder-[#6F737A] outline-none"
              />
            </div>

            <div className="flex-1 overflow-y-auto py-1.5 space-y-0.5">
              {visibleTree.length === 0 ? (
                <div className="px-3 py-6 text-center text-[12px] text-[var(--jb-text-muted)]">
                  没有匹配的文件
                </div>
              ) : (
                visibleTree.map((node) => (
                  <TreeItem
                    key={node.id}
                    node={node}
                    depth={0}
                    expanded={expanded}
                    toggleExpand={toggleExpand}
                  />
                ))
              )}
            </div>
          </>
        )}

        {leftRailTab === "structure" && (
          <>
            <div className="px-3 py-2.5 border-b border-[var(--jb-border)]">
              <span className="text-[12px] font-semibold text-[var(--jb-text-primary)]">
                代码块大纲 · {activeFile?.name ?? "未打开文件"}
              </span>
            </div>
            <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
              {!activeFile ? (
                <div className="px-3 py-8 text-center text-[12px] text-[var(--jb-text-muted)]">请先打开一个文件</div>
              ) : (
                activeFile.blocks.map((blk) => (
                  <button
                    key={blk.id}
                    onClick={() => {
                      setViewMode("blocks");
                      setActiveBlockId(blk.id);
                      requestAnimationFrame(()=>document.getElementById(`block-row-${blk.id}`)?.scrollIntoView({
                        behavior: "smooth",
                        block: "center",
                      }));
                    }}
                    className={`outline-item w-full text-left px-2.5 py-2 rounded-md transition-colors cursor-pointer ${
                      activeBlockId === blk.id
                        ? "bg-[#2E436E] text-white"
                        : "hover:bg-[var(--jb-bg-elevated)] text-[var(--jb-text-secondary)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-[12px] font-medium truncate">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: blk.accentColor }}
                        />
                        <span className="truncate">{blk.name}</span>
                      </span>
                      <span className="text-[10.5px] font-mono-code text-[var(--jb-text-muted)] shrink-0">
                        L{blk.startLine}-{blk.endLine}
                      </span>
                    </div>
                  </button>
                ))
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
