import React, { useState } from "react";
import { X, Send, MessageSquare, Pencil, Sparkles } from "lucide-react";
import { useIdeStore } from "../store";

interface ChatMsg {
  role: "user" | "assistant";
  text: string;
}

const QUICK_ASK_PRESETS = [
  "请一步步解释这段代码的执行流程",
  "这段代码存在哪些边界条件或潜在 Bug？",
  "如何为这个代码块编写高覆盖率单元测试？",
  "如果要重构它让可读性更好，你建议怎么改？",
];

const QUICK_MODIFY_PRESETS = [
  "增加参数合法性校验与清晰的类型注解",
  "补充异常捕获和详细的错误提示日志",
  "优化时间复杂度并提取重复逻辑",
  "为该函数补充中文 docstring 与关键行注释",
];

export const AskDrawer: React.FC = () => {
  const { askContext, modifyContext, setAskContext, setModifyContext, sendCommand } = useIdeStore();

  const [askInput, setAskInput] = useState("");
  const [askMessages, setAskMessages] = useState<ChatMsg[]>([]);
  const [asking, setAsking] = useState(false);

  const [modifyInput, setModifyInput] = useState("");
  const [modifying, setModifying] = useState(false);

  const submitAsk = async (q: string) => {
    if (!q.trim() || !askContext || asking) return;
    const question = q.trim();
    setAskMessages((prev) => [...prev, { role: "user", text: question }]);
    setAskInput("");
    setAsking(true);
    try {
      const task = await sendCommand("ask", question, askContext);
      setAskMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: task?.responseText || "尚无响应，请检查任务状态。",
        },
      ]);
    } finally {
      setAsking(false);
    }
  };

  const submitModify = async (instruction: string) => {
    if (!instruction.trim() || !modifyContext || modifying) return;
    setModifying(true);
    try {
      await sendCommand("modify", instruction.trim(), modifyContext);
      setModifyInput("");
      setModifyContext(null);
    } catch(error){useIdeStore.getState().showToast(String(error),"warn");} finally {
      setModifying(false);
    }
  };

  return (
    <>
      {/* 1. Right Slide-Over Drawer: 询问代码块 (Ask Code Block) */}
      {askContext && (
        <div className="fixed inset-y-0 right-0 w-[420px] max-w-[92vw] bg-[var(--jb-bg-panel)] border-l border-[var(--jb-border)] shadow-2xl z-40 flex flex-col">
          <div className="h-11 px-4 bg-[var(--jb-bg-panel)] border-b border-[var(--jb-border)] flex items-center justify-between">
            <div className="flex items-center gap-2 min-w-0">
              <MessageSquare className="w-4 h-4 text-[#A97BFF] shrink-0" />
              <span className="text-[13px] font-semibold text-[var(--jb-text-primary)] truncate">
                询问代码块 · {askContext.blockName}
              </span>
            </div>
            <button
              onClick={() => {
                setAskContext(null);
                setAskMessages([]);
              }}
              className="p-1 rounded hover:bg-[var(--jb-bg-elevated)] text-[var(--jb-text-muted)] hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Attached Block Context Preview */}
          <div className="p-3 bg-[var(--jb-bg-canvas)] border-b border-[var(--jb-border)]">
            <div className="text-[11px] font-mono-code text-[#6BA3FF] mb-1">
              {askContext.filePath}
              {askContext.startLine ? ` (L${askContext.startLine}–L${askContext.endLine})` : ""}
            </div>
            <pre className="m-0 text-[11px] font-mono-code text-[var(--jb-text-muted)] max-h-24 overflow-y-auto whitespace-pre-wrap">
              {askContext.codeSnippet}
            </pre>
          </div>

          {/* Quick Question Chips */}
          <div className="px-3 py-2 border-b border-[var(--jb-border)] flex flex-wrap gap-1.5">
            {QUICK_ASK_PRESETS.map((p) => (
              <button
                key={p}
                onClick={() => void submitAsk(p)}
                className="px-2 py-1 rounded-md bg-[var(--jb-bg-panel)] hover:bg-[var(--jb-bg-elevated)] border border-[var(--jb-border)] text-[11px] text-[var(--jb-text-secondary)] transition-colors cursor-pointer text-left"
              >
                {p}
              </button>
            ))}
          </div>

          {/* Conversation Messages */}
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {askMessages.length === 0 ? (
              <div className="text-center text-[12px] text-[var(--jb-text-muted)] py-8">
                点击上方快捷问题或直接输入你想问的内容，上下文已自动绑定该代码块。
              </div>
            ) : (
              askMessages.map((m, idx) => (
                <div
                  key={idx}
                  className={`p-2.5 rounded-lg text-[12.5px] leading-relaxed whitespace-pre-wrap ${
                    m.role === "user"
                      ? "bg-[#2E436E] text-white ml-6"
                      : "bg-[var(--jb-bg-canvas)] border border-[var(--jb-border)] text-[var(--jb-text-primary)] mr-3"
                  }`}
                >
                  {m.text}
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitAsk(askInput);
            }}
            className="p-3 bg-[var(--jb-bg-panel)] border-t border-[var(--jb-border)] flex items-center gap-2"
          >
            <input
              value={askInput}
              onChange={(e) => setAskInput(e.target.value)}
              placeholder="针对这个代码块提问..."
              autoFocus
              className="flex-1 bg-[var(--jb-bg-canvas)] border border-[var(--jb-border)] focus:border-[#A97BFF] rounded-md px-3 py-1.5 text-[12.5px] text-[var(--jb-text-primary)] outline-none"
            />
            <button
              type="submit"
              disabled={!askInput.trim() || asking}
              className="px-3 py-1.5 rounded-md bg-[#7C5DFA] hover:bg-[#8E72FF] disabled:opacity-40 text-white text-[12px] font-medium flex items-center gap-1 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" /> 提问
            </button>
          </form>
        </div>
      )}

      {/* 2. Cursor-style Cmd+K Modal: 修改代码块 (Send Modify Request to Antigravity) */}
      {modifyContext && (
        <div
          className="fixed inset-0 bg-black/55 backdrop-blur-[2px] z-50 flex items-center justify-center p-4"
          onClick={() => setModifyContext(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-[560px] max-w-full rounded-xl bg-[var(--jb-bg-panel)] border border-[var(--jb-border)] shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 bg-[var(--jb-bg-panel)] border-b border-[var(--jb-border)] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Pencil className="w-4 h-4 text-[#6BA3FF]" />
                <span className="text-[13px] font-semibold text-[var(--jb-text-primary)]">
                  {modifyContext.blockName}
                </span>
              </div>
              <button
                onClick={() => setModifyContext(null)}
                className="p-1 rounded hover:bg-[var(--jb-bg-elevated)] text-[var(--jb-text-muted)] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              <div className="text-[11.5px] font-mono-code text-[var(--jb-text-muted)]">
                目标位置：<span className="text-[#9BC1FF]">{modifyContext.filePath}</span>
                {modifyContext.startLine ? ` (L${modifyContext.startLine}–L${modifyContext.endLine})` : ""}
              </div>

              <textarea
                value={modifyInput}
                onChange={(e) => setModifyInput(e.target.value)}
                rows={3}
                autoFocus
                placeholder="说明想修改或添加的功能…"
                className="w-full bg-[var(--jb-bg-canvas)] border border-[var(--jb-border)] focus:border-[#3574F0] rounded-lg p-3 text-[13px] text-[var(--jb-text-primary)] placeholder-[#6B707B] outline-none resize-none"
              />

              <div className="flex flex-wrap gap-1.5">
                {QUICK_MODIFY_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setModifyInput(preset)}
                    className="px-2 py-1 rounded bg-[var(--jb-bg-panel)] hover:bg-[var(--jb-bg-elevated)] border border-[var(--jb-border)] text-[11px] text-[var(--jb-text-secondary)] cursor-pointer"
                  >
                    + {preset}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-[var(--jb-border)]">
                <span className="text-[11.5px] text-[var(--jb-text-muted)] flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5 text-[#57965C]" />
                  在「版本映照」中审阅候选修改，批准后写回项目
                </span>
                <button
                  onClick={() => void submitModify(modifyInput)}
                  disabled={!modifyInput.trim() || modifying}
                  className="px-4 py-1.5 rounded-md bg-[#3574F0] hover:bg-[#4682FA] disabled:opacity-45 text-white text-[12.5px] font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{modifying ? "派发中..." : "发送修改请求"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
