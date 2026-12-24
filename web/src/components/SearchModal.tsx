import React, { useMemo, useState } from "react";
import { Search, FileCode, Folder, X } from "lucide-react";
import { useIdeStore } from "../store";
import type { FileTreeNode } from "../types";

export const SearchModal: React.FC = () => {
  const { searchOpen, setSearchOpen, tree, language, openFile } = useIdeStore();
  const [query, setQuery] = useState("");

  const flatNodes = useMemo(() => {
    const out: FileTreeNode[] = [];
    const walk = (nodes: FileTreeNode[]) => {
      for (const n of nodes) {
        out.push(n);
        if (n.children) walk(n.children);
      }
    };
    walk(tree);
    return out;
  }, [tree]);

  if (!searchOpen) return null;

  const q = query.trim().toLowerCase();
  const matches = flatNodes
    .filter((n) => n.type === "file")
    .filter((n) => {
      if (!q) return true;
      const blob = `${n.name} ${n.path} ${Object.values(n.meaning).join(" ")} ${(n.exports ?? []).join(" ")}`.toLowerCase();
      return blob.includes(q);
    })
    .slice(0, 18);

  return (
    <div
      className="fixed inset-0 bg-black/55 backdrop-blur-[2px] z-50 flex items-start justify-center pt-[12vh] px-4"
      onClick={() => setSearchOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[580px] max-w-full rounded-xl bg-[var(--jb-bg-panel)] border border-[var(--jb-border)] shadow-2xl overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-[var(--jb-border)] flex items-center gap-2.5">
          <Search className="w-4 h-4 text-[#6BA3FF]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
            placeholder="PyCharm 全局语义搜索：输入文件名、导出函数名或中文职责含义..."
            className="flex-1 bg-transparent text-[13.5px] text-[var(--jb-text-primary)] placeholder-[#6F7480] outline-none"
          />
          <button
            onClick={() => setSearchOpen(false)}
            className="p-1 rounded hover:bg-[var(--jb-bg-elevated)] text-[var(--jb-text-muted)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[380px] overflow-y-auto p-2 space-y-1">
          {matches.length === 0 ? (
            <div className="py-10 text-center text-[12.5px] text-[var(--jb-text-muted)]">未找到匹配的文件或含义</div>
          ) : (
            matches.map((n) => (
              <button
                key={n.id}
                onClick={() => {
                  void openFile(n.path);
                  setSearchOpen(false);
                }}
                className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#2E436E] flex items-center justify-between gap-3 transition-colors cursor-pointer group"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {n.type === "dir" ? (
                    <Folder className="w-4 h-4 text-[#D8A657] shrink-0" />
                  ) : (
                    <FileCode className="w-4 h-4 text-[#56A8F5] shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-[var(--jb-text-primary)] truncate">
                      {n.name}
                      <span className="ml-2 text-[11px] font-mono-code text-[var(--jb-text-muted)] group-hover:text-[#BBD3FF]">
                        {n.path}
                      </span>
                    </div>
                    <div className="text-[11.5px] text-[var(--jb-text-muted)] group-hover:text-[#DCE8FF] truncate">
                      {n.meaning[language] || n.meaning.zh}
                    </div>
                  </div>
                </div>
                <span className="text-[10.5px] font-mono-code text-[var(--jb-text-muted)] shrink-0">
                  {n.lineCount ? `${n.lineCount}L` : ""}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
