import { useState } from "react";
import { api, type LocalOptions } from "../api";
import { useIdeStore } from "../store";
import type { TestRunResult } from "../types";

export function RetryTest({ result }: { result: TestRunResult }) {
  const [choices, setChoices] = useState<LocalOptions["runtimes"]>();
  const [busy, setBusy] = useState(false);
  const { showToast, runBlockTest, setSettingsOpen } = useIdeStore();
  const refresh = async () => {
    setBusy(true);
    try {
      const { runtimes } = await api.localOptions();
      setChoices(runtimes.filter((r) => r.kind === "python" && r.hasPytest));
    } catch (error) {
      showToast(String(error), "warn");
    } finally {
      setBusy(false);
    }
  };
  const run = async (python: string) => {
    setBusy(true);
    try {
      await runBlockTest(result.filePath, result.blockName, python);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-3 px-3 py-2 text-xs text-[var(--soft)]">
      <button
        className="text-[var(--ice)]"
        disabled={busy}
        onClick={() => void refresh()}
      >
        {busy ? "处理中…" : choices ? "重新检测" : "仅本次换环境重测"}
      </button>
      {choices?.length === 0 && <span>没有检测到安装 pytest 的本机环境</span>}
      {choices?.map((r) => (
        <button
          key={r.path}
          disabled={busy}
          title={r.path}
          className="text-[var(--ice)]"
          onClick={() => void run(r.path)}
        >
          用 {r.name} 重测
        </button>
      ))}
      <button onClick={() => setSettingsOpen(true)}>环境设置</button>
      {choices && <span>保留默认解释器</span>}
    </div>
  );
}
