import React from "react";
import {
  X,
  Pin,
  PinOff,
  Globe,
  Copy,
  ArrowDownToLine,
  ListChecks,
  ArrowUpFromLine,
  AlertTriangle,
  MessageSquare,
  Pencil,
} from "lucide-react";
import { useIdeStore } from "../store";
import type { BlockExplanation, CodeBlock, LangCode, PendingBlockDiff } from "../types";

const NEXT_LANG: Record<LangCode, LangCode> = {
  zh: "en",
  en: "ja",
  ja: "bilingual",
  bilingual: "zh",
};

const LANG_LABEL: Record<LangCode, string> = {
  zh: "中文",
  en: "EN",
  ja: "日本語",
  bilingual: "双语",
};

interface FloatingExplainPopoverProps {
  filePath: string;
  block: CodeBlock;
  explanation?: BlockExplanation;
  diffs: PendingBlockDiff[];
  pinned: boolean;
  onTogglePin: () => void;
  onClose: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}

export const FloatingExplainPopover: React.FC<FloatingExplainPopoverProps> = ({
  filePath,
  block,
  explanation,
  diffs,
  pinned,
  onTogglePin,
  onClose,
  onMouseEnter,
  onMouseLeave,
}) => {
  const {
    language,
    setLanguage,
    setAskContext,
    setModifyContext,
    showToast,
  } = useIdeStore();

  const hasDiff=diffs.length>0;
  const chip = {
    filePath,
    blockId: block.id,
    blockName: block.name,
    startLine: block.startLine,
    endLine: block.endLine,
    codeSnippet: block.code,
  };

  return (
    <aside
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      aria-label="代码块功能解释浮窗"
      className="fixed right-5 top-28 z-30 w-[430px] max-w-[90vw] max-h-[calc(100vh-14.5rem)] flex flex-col rounded-xl bg-[var(--jb-bg-panel)]/96 backdrop-blur-md border border-[var(--jb-border)] shadow-[0_18px_50px_rgba(0,0,0,0.62)] overflow-hidden"
      style={{
        borderLeftWidth: "4px",
        borderLeftColor: hasDiff ? "#3FB950" : block.accentColor,
      }}
    >
      {/* Popover Header */}
      <div className="px-3.5 py-2.5 bg-[var(--jb-bg-panel)] border-b border-[var(--jb-border)] flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0 flex items-center gap-2">
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: hasDiff ? "#3FB950" : block.accentColor }}
          />
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-[var(--jb-text-primary)] truncate">
              {explanation?.title ?? block.name}
            </div>
            <div className="text-[10.5px] font-mono-code text-[var(--jb-text-muted)]">
              {block.name} · L{block.startLine}–L{block.endLine}
              {explanation?.agent ? " · "+explanation.agent : ""}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={() => void setLanguage(NEXT_LANG[language])}
            className="flex items-center gap-1 px-1.5 py-1 rounded hover:bg-[var(--jb-bg-elevated)] text-[11px] text-[#A8C7FA] cursor-pointer"
            title="切换解释语言 (中 / EN / 日本語 / 双语)"
          >
            <Globe className="w-3 h-3" />
            <span>{LANG_LABEL[language]}</span>
          </button>

          <button
            onClick={onTogglePin}
            className={`p-1 rounded cursor-pointer transition-colors ${
              pinned
                ? "bg-[#2E436E] text-[#9BC1FF]"
                : "hover:bg-[var(--jb-bg-elevated)] text-[var(--jb-text-muted)] hover:text-white"
            }`}
            title={pinned ? "取消固定（移开鼠标自动隐藏）" : "固定浮窗（保持显示）"}
          >
            {pinned ? <Pin className="w-3.5 h-3.5" /> : <PinOff className="w-3.5 h-3.5" />}
          </button>

          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-[var(--jb-bg-elevated)] text-[var(--jb-text-muted)] hover:text-white cursor-pointer"
            title="关闭解释浮窗"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Scrollable Explanation Body */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
        {/* Tags */}
        {block.tags.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {block.tags.map((tag) => (
              <span
                key={tag}
                className="px-2 py-0.5 rounded bg-[var(--jb-bg-elevated)] border border-[var(--jb-border)] text-[10.5px] text-[var(--jb-text-secondary)]"
              >
                {tag}
              </span>
            ))}
          </div>
        )}

        {/* Summary */}
        {explanation?.summary && (
          <p className="text-[12.5px] text-[var(--jb-text-primary)] leading-relaxed m-0 whitespace-pre-line">
            {explanation.summary}
          </p>
        )}

        {/* 1. 传参过程详解 */}
        {explanation?.paramFlow && explanation.paramFlow.length > 0 && (
          <div className="rounded-md bg-[var(--jb-bg-canvas)] border border-[var(--jb-border)] p-2.5 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#6BA3FF]">
              <ArrowDownToLine className="w-3.5 h-3.5" />
              <span>传参过程详解</span>
            </div>
            <div className="space-y-1.5">
              {explanation.paramFlow.map((p, idx) => (
                <div
                  key={idx}
                  className="text-[11.5px] leading-relaxed bg-[var(--jb-bg-panel)] rounded px-2 py-1.5 border border-[var(--jb-border)]"
                >
                  <div className="flex items-center flex-wrap gap-1.5">
                    <code className="text-[#9BC1FF] font-mono-code font-semibold">{p.name}</code>
                    <span className="px-1.5 py-0.2 rounded bg-[var(--jb-bg-panel)] text-[10.5px] font-mono-code text-[#C77DBB]">
                      {p.type}
                    </span>
                    <span className="text-[11px] text-[var(--jb-text-muted)]">← {p.source}</span>
                  </div>
                  <div className="text-[var(--jb-text-secondary)] mt-0.5">{p.usage}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 2. 执行步骤 */}
        {explanation?.steps && explanation.steps.length > 0 && (
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--jb-text-primary)]">
              <ListChecks className="w-3.5 h-3.5 text-[#A97BFF]" />
              <span>执行步骤</span>
            </div>
            <ol className="m-0 pl-4 space-y-1 text-[12px] text-[var(--jb-text-secondary)] leading-relaxed list-decimal marker:text-[var(--jb-text-muted)]">
              {explanation.steps.map((step, idx) => (
                <li key={idx}>{step}</li>
              ))}
            </ol>
          </div>
        )}

        {/* 3. 输出与去向 */}
        {explanation?.outputFlow && (
          <div className="rounded-md bg-[var(--jb-bg-canvas)] border border-[var(--jb-border)] p-2.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#7BD88F]">
                <ArrowUpFromLine className="w-3.5 h-3.5" />
                <span>输出与去向</span>
              </div>
              <code className="px-1.5 py-0.2 rounded bg-[var(--jb-bg-panel)] text-[10.5px] font-mono-code text-[#86EFAC]">
                {explanation.outputFlow.returnType}
              </code>
            </div>
            <div className="text-[11.5px] text-[var(--jb-text-secondary)] leading-relaxed">
              {explanation.outputFlow.description}
            </div>
            <div className="text-[11px] text-[#94B8A0]">
              去向：{explanation.outputFlow.destination}
            </div>
            {explanation.outputFlow.sideEffects?.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {explanation.outputFlow.sideEffects.map((se, i) => (
                  <span
                    key={i}
                    className="px-1.5 py-0.2 rounded bg-[var(--jb-bg-panel)] border border-[#325140] text-[10.5px] text-[#A7DFB9]"
                  >
                    副作用：{se}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 4. 边界提示 */}
        {explanation?.notes && explanation.notes.length > 0 && (
          <div className="flex items-start gap-1.5 px-2.5 py-1.5 rounded bg-[var(--jb-bg-panel)] border border-[#4D3F26] text-[11px] text-[#E6C78A]">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#E09F3E]" />
            <span>{explanation.notes.join(" · ")}</span>
          </div>
        )}
      </div>

      {/* Quick Action Footer */}
      <div className="px-3.5 py-2 bg-[var(--jb-bg-canvas)] border-t border-[var(--jb-border)] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setAskContext(chip)}
            className="flex items-center gap-1 px-2 py-1 rounded bg-[var(--jb-bg-elevated)] hover:bg-[#41365C] border border-[#5B498B] text-[11px] text-[#D7C4FF] cursor-pointer"
          >
            <MessageSquare className="w-3 h-3" /> 询问此块
          </button>
          <button
            onClick={() => setModifyContext(chip)}
            className="flex items-center gap-1 px-2 py-1 rounded bg-[#263654] hover:bg-[#314770] border border-[#3B5CA0] text-[11px] text-[#B7D3FF] cursor-pointer"
          >
            <Pencil className="w-3 h-3" /> 指令修改
          </button>
        </div>

        <button
          onClick={() => {
            const text = [
              `# ${explanation?.title ?? block.name}`,
              explanation?.summary ?? "",
              `传参：${(explanation?.paramFlow ?? []).map((p) => `${p.name}(${p.type}): ${p.usage}`).join("; ")}`,
              `输出：${explanation?.outputFlow?.returnType ?? ""} - ${explanation?.outputFlow?.description ?? ""}`,
            ].join("\n");
            void navigator.clipboard.writeText(text);
            showToast("已复制该块详细解释", "info");
          }}
          className="flex items-center gap-1 px-2 py-1 rounded hover:bg-[var(--jb-bg-elevated)] text-[11px] text-[var(--jb-text-muted)] hover:text-white cursor-pointer"
        >
          <Copy className="w-3 h-3" /> 复制
        </button>
      </div>
    </aside>
  );
};
