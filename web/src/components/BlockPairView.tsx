import {AnalyzeButton} from "./TopToolbar";
import React, { useState } from "react";
import {
  Play,
  Pencil,
  MessageSquare,
  Zap,
  Check,
  RotateCcw,
  GitBranch,
  Lightbulb,
} from "lucide-react";
import { CodeSyntax } from "./CodeSyntax";
import { useIdeStore } from "../store";
import type { BlockExplanation, CodeBlock, DiffSource, PendingBlockDiff } from "../types";

interface BlockPairViewProps {
  filePath: string;
  fileLanguage: string;
  block: CodeBlock;
  explanation?: BlockExplanation;
  diffs: PendingBlockDiff[];
  isActive: boolean;
  isExplaining: boolean;
  onHoverBlock: (block: CodeBlock) => void;
  onLeaveBlock: () => void;
  onSelectExplain: (block: CodeBlock) => void;
}

const SOURCE_LABEL: Record<DiffSource, string> = {
  antigravity: "Antigravity",
  codex: "Codex",
  claude: "Claude Code",
  "llm-api": "LLM API",
  external: "已写入",
};

export const BlockPairView: React.FC<BlockPairViewProps> = ({
  filePath,
  fileLanguage,
  block,
  explanation,
  diffs,
  isActive,
  isExplaining,
  onHoverBlock,
  onLeaveBlock,
  onSelectExplain,
}) => {
  const {
    setActiveBlockId,
    setAskContext,
    setModifyContext,
    runBlockTest,
    sendCommand,
    applyGroupDecision,
  } = useIdeStore();

  const [showCalls, setShowCalls] = useState(false);

  const hasDiff = diffs.length > 0;
  const primaryDiff = diffs[0];
  const diffAgentName = primaryDiff ? SOURCE_LABEL[primaryDiff.source] : "Agent";

  const chip = {
    filePath,
    blockId: block.id,
    blockName: block.name,
    startLine: block.startLine,
    endLine: block.endLine,
    codeSnippet: block.code,
  };

  const renderDiffLines = () => {
    const rawLines = block.code.split("\n");
    const rendered: Array<{
      key: string;
      type: "context" | "add" | "remove";
      lineNo: string;
      prefix: string;
      text: string;
    }> = [];

    const sortedDiffs = [...diffs].sort((a, b) => a.startLine - b.startLine);
    let cursorLine = block.startLine;

    for (const d of sortedDiffs) {
      while (cursorLine < (d.mode==="proposal"?d.oldStartLine:d.startLine) && cursorLine <= block.endLine) {
        rendered.push({
          key: `ctx-${cursorLine}`,
          type: "context",
          lineNo: String(cursorLine),
          prefix: " ",
          text: rawLines[cursorLine - block.startLine] ?? "",
        });
        cursorLine++;
      }
      d.lines.forEach((dl, idx) => {
        rendered.push({
          key: `diff-${d.id}-${idx}`,
          type: dl.type,
          lineNo: dl.type === "remove" ? String(dl.oldLine ?? "") : String(dl.newLine ?? ""),
          prefix: dl.type === "remove" ? "-" : "+",
          text: dl.content,
        });
      });
      if(d.mode==="proposal"){if(d.deletions>0)cursorLine=Math.max(cursorLine,d.oldEndLine+1);}
      else if (d.additions > 0) {
        cursorLine = Math.max(cursorLine, d.endLine + 1);
      }
    }

    while (cursorLine <= block.endLine) {
      rendered.push({
        key: `ctx-tail-${cursorLine}`,
        type: "context",
        lineNo: String(cursorLine),
        prefix: " ",
        text: rawLines[cursorLine - block.startLine] ?? "",
      });
      cursorLine++;
    }

    return (
      <div className="py-2 font-mono-code text-[12.5px] leading-[1.65] overflow-x-auto">
        {rendered.map((row) => (
          <div
            key={row.key}
            className={`flex px-3 min-w-max ${
              row.type === "add"
                ? "diff-line-add text-[#B9F6CA]"
                : row.type === "remove"
                  ? "diff-line-remove text-[#FFB4B4] line-through decoration-[#F85149]/50"
                  : "text-[var(--jb-text-secondary)] hover:bg-[var(--jb-bg-panel)]/60"
            }`}
          >
            <span className="w-9 shrink-0 text-right pr-3 select-none text-[11.5px] text-[var(--jb-text-muted)]">
              {row.lineNo}
            </span>
            <span
              className={`w-4 shrink-0 select-none font-bold ${
                row.type === "add"
                  ? "text-[#4ADE80]"
                  : row.type === "remove"
                    ? "text-[#F87171]"
                    : "text-transparent"
              }`}
            >
              {row.prefix}
            </span>
            <span className="whitespace-pre">{row.text}</span>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div
      id={`block-row-${block.id}`}
      onMouseEnter={() => onHoverBlock(block)}
      onMouseLeave={onLeaveBlock}
      onClick={() => {
        setActiveBlockId(block.id);
        onSelectExplain(block);
      }}
      className={`group relative rounded-lg bg-[var(--jb-bg-canvas)] border code-block-card flex flex-col overflow-hidden cursor-pointer ${
        hasDiff
          ? "border-[#3FB950]/75 shadow-[0_0_0_1px_rgba(63,185,80,0.28)]"
          : isExplaining || isActive
            ? "border-[#3574F0]/80 shadow-[0_0_0_1px_rgba(53,116,240,0.28)]"
            : "border-[var(--jb-border)]"
      }`}
      style={{
        borderLeftWidth: "3px",
        borderLeftColor: hasDiff ? "#3FB950" : block.accentColor,
      }}
    >
      {/* Compact Unified Block Header Bar */}
      <div className="block-head min-h-8 py-1.5 px-3 bg-[var(--jb-bg-canvas)] border-b border-[var(--jb-border)] flex items-center justify-between gap-2 select-none flex-wrap">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: hasDiff ? "#3FB950" : block.accentColor }}
          />
          <span className="text-[12.5px] font-mono-code font-semibold text-[var(--jb-text-primary)] truncate">
            {block.name}
          </span>
          <span className="text-[11px] font-mono-code text-[var(--jb-text-muted)] shrink-0 whitespace-nowrap">
            L{block.startLine}–{block.endLine}
          </span>
          {hasDiff && primaryDiff && (
            <span className="px-1.5 py-0.5 rounded bg-[var(--jb-bg-canvas)] border border-[#2F6A41] text-[10.5px] font-mono-code text-[#7BD88F] shrink-0 whitespace-nowrap">
              {diffAgentName} +{primaryDiff.additions}/-{primaryDiff.deletions}
            </span>
          )}
        </div>
        <div className="block-actions flex flex-wrap items-center gap-1">
          {!explanation?<AnalyzeButton block={block}/>:
          <button
            onClick={(e) => {
              e.stopPropagation();
              setActiveBlockId(block.id);
              onSelectExplain(block);
            }}
            className={`flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] transition-colors cursor-pointer whitespace-nowrap ${
              isExplaining
                ? "bg-[#2C3F68] border-[#3574F0] text-[#C6DEFF]"
                : "bg-[var(--jb-bg-panel)] hover:bg-[#2B3750] border-[var(--jb-border)] hover:border-[#6BA3FF] text-[var(--jb-text-primary)]"
            }`}
            title="固定/查看该代码块的功能、传参与输出解释浮窗"
          >
            <Lightbulb className="w-3 h-3 text-[#FACC15] shrink-0" />
            <span>查看分析</span>
          </button>}

          <button
            onClick={(e) => {
              e.stopPropagation();
              void runBlockTest(filePath, block.name);
            }}
            className="flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--jb-bg-panel)] hover:bg-[var(--jb-bg-elevated)] border border-[var(--jb-border)] hover:border-[#4D885B] text-[11px] text-[var(--jb-text-primary)] hover:text-[#96F2A7] transition-colors cursor-pointer whitespace-nowrap"
            title="测试这个代码块"
          >
            <Play className="w-3 h-3 text-[#57965C] fill-current shrink-0" />
            <span>测试</span>
          </button>

          <button
            onClick={(e) => {
              e.stopPropagation();
              setModifyContext(chip);
            }}
            className="flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--jb-bg-panel)] hover:bg-[#283B63] border border-[var(--jb-border)] hover:border-[#3574F0] text-[11px] text-[var(--jb-text-primary)] hover:text-[#9BC1FF] transition-colors cursor-pointer whitespace-nowrap"
            title="发送修改指令给当前智能体"
          >
            <Pencil className="w-3 h-3 text-[#6BA3FF] shrink-0" />
            <span>修改</span>
          </button>

          <button
            onClick={(e) => {
              e.stopPropagation();
              setAskContext(chip);
            }}
            className="flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--jb-bg-panel)] hover:bg-[#3A3052] border border-[var(--jb-border)] hover:border-[#A97BFF] text-[11px] text-[var(--jb-text-primary)] hover:text-[#D4BBFF] transition-colors cursor-pointer whitespace-nowrap"
            title="针对该代码块向 AI 提问"
          >
            <MessageSquare className="w-3 h-3 text-[#A97BFF] shrink-0" />
            <span>询问</span>
          </button>

          <button
            onClick={(e) => {
              e.stopPropagation();
              void sendCommand(
                "optimize",
                `请审查并优化代码块 ${block.name}（L${block.startLine}-L${block.endLine}）的健壮性、性能与边界条件处理`,
                chip
              );
            }}
            className="hidden sm:flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--jb-bg-panel)] hover:bg-[var(--jb-bg-elevated)] border border-[var(--jb-border)] hover:border-[#E09F3E] text-[11px] text-[var(--jb-text-primary)] hover:text-[#FAD58E] transition-colors cursor-pointer whitespace-nowrap"
            title="优化该代码块"
          >
            <Zap className="w-3 h-3 text-[#E09F3E] shrink-0" />
            <span>优化</span>
          </button>

          {block.calls.length > 0 && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                setShowCalls((v) => !v);
              }}
              className={`p-1 rounded border text-[11px] transition-colors cursor-pointer ${
                showCalls
                  ? "bg-[#2E436E] border-[#3574F0] text-white"
                  : "bg-[var(--jb-bg-panel)] border-[var(--jb-border)] text-[var(--jb-text-muted)] hover:text-white"
              }`}
              title="查看该块调用的下游函数"
            >
              <GitBranch className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Optional Mini Call Trace Bar */}
      {showCalls && block.calls.length > 0 && (
        <div className="px-3 py-1.5 bg-[var(--jb-bg-canvas)] border-b border-[var(--jb-border)] flex items-center flex-wrap gap-1.5 text-[11px]">
          <span className="text-[var(--jb-text-muted)]">调用关系：</span>
          {block.calls.map((c) => (
            <span key={c} className="px-1.5 py-0.5 rounded bg-[var(--jb-bg-panel)] text-[#9BC1FF] font-mono-code">
              {c}()
            </span>
          ))}
        </div>
      )}

      {/* Read-Only Code Body OR Red/Green Diff Body */}
      <div className="flex-1">
        {hasDiff ? (
          renderDiffLines()
        ) : (
          <CodeSyntax code={block.code} language={fileLanguage} startLine={block.startLine} />
        )}
      </div>

      {/* Cursor-style Accept / Reject / Refine Confirmation Bar */}
      {hasDiff && primaryDiff && (
        <div className="px-3 py-2 bg-[var(--jb-bg-panel)] border-t border-[var(--jb-border)] flex items-center justify-between flex-wrap gap-2">
          <span className="text-[11.5px] text-[var(--jb-text-muted)]">
            版本映照 · {diffAgentName}
          </span>
          <div className="flex gap-3 text-xs" onClick={event=>event.stopPropagation()}>
            <button className="flex items-center gap-1 text-emerald-300" onClick={()=>void applyGroupDecision("accept",diffs.map(d=>({filePath:d.filePath,diffId:d.id})),block.name)}><Check size={14}/>确认更新</button>
            <button className="flex items-center gap-1 text-rose-300" onClick={()=>void applyGroupDecision("reject",diffs.map(d=>({filePath:d.filePath,diffId:d.id})),block.name)}><RotateCcw size={14}/>拒绝</button>
          </div>
        </div>
      )}
    </div>
  );
};
