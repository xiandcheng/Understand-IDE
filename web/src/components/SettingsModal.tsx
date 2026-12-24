import { useEffect, useRef, useState } from "react";
import { Bot, FileCode2, X, RefreshCw } from "lucide-react";
import { api, type LocalOptions } from "../api";
import { useIdeStore } from "../store";
import type { AppSettings, AgentProvider } from "../types";

const levels: Record<string, string> = {
  none: "关闭",
  minimal: "最少",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "超高",
  max: "最高",
  ultra: "极高",
  persistent: "持续",
};
const options: Record<AgentProvider, string> = {
  auto: "自动选择",
  codex: "Codex",
  claude: "Claude Code",
  "llm-api": "模型 API",
  antigravity: "Antigravity（手动交接）",
  inbox: "本地队列",
};
type Field =
  | "pythonPath"
  | "codexCommand"
  | "claudeCommand"
  | "llmApiKey"
  | "llmBaseUrl"
  | "llmModel"
  | "antigravityAddress"
  | "antigravityToken"
  | "antigravityProjectId";
export function SettingsModal() {
  const { settingsOpen, setSettingsOpen, status, activeFile, showToast } =
    useIdeStore();
  const dialog = useRef<HTMLDialogElement>(null);
  const [local, setLocal] = useState<LocalOptions>();
  const [saved, setSaved] = useState<AppSettings>();
  const [patch, setPatch] = useState<Partial<AppSettings>>({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!settingsOpen) return;
    const el = dialog.current;
    el?.showModal();
    setLocal(undefined);
    setSaved(undefined);
    setPatch({});
    setError("");
    let active = true;
    void api
      .localOptions()
      .then((value) => {
        if (active) setLocal(value);
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    void api
      .getSettings()
      .then((value) => {
        if (active) setSaved(value);
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
      el?.close();
    };
  }, [settingsOpen]);
  if (!settingsOpen) return null;
  const form = { ...saved, ...patch };
  const provider = form.agentProvider ?? "auto";
  const showModels =
    provider === "codex" || (provider === "auto" && status?.mode === "codex");
  const model = local?.models.find(
    (m) => m.id === (form.codexModel || local.defaultModel),
  );
  const efforts = model?.efforts ?? [];
  const fallbackEffort = [local?.defaultEffort, model?.defaultEffort].find(
    (e) => !!e && efforts.includes(e),
  );
  const runtimes = local?.runtimes ?? [];
  const kinds = activeFile?.path.match(/\.[cm]?js$/i)
    ? (["node", "python"] as const)
    : (["python", "node"] as const);
  const close = () => setSettingsOpen(false);
  const field = (key: Field, label: string, secret = false) => (
    <label className="block">
      {label}
      <input
        type={secret ? "password" : "text"}
        autoComplete="off"
        value={form[key] ?? ""}
        onChange={(e) => setPatch({ ...patch, [key]: e.target.value })}
      />
    </label>
  );
  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const result = await api.saveSettings(patch);
      useIdeStore.setState({ status: result.status });
      const state = useIdeStore.getState();
      if (
        (patch.insightInstructions !== undefined ||
          patch.agentProvider !== undefined) &&
        state.activeFilePath
      )
        await state.openFile(state.activeFilePath);
      showToast("设置已保存", "success");
      close();
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <dialog
      ref={dialog}
      className="agent-settings"
      aria-labelledby="agent-settings-title"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <header className="flex items-center justify-between mb-4">
          <h2 id="agent-settings-title" className="text-sm font-semibold">
            Agent 设置
          </h2>
          <button type="button" aria-label="关闭设置" onClick={close}>
            <X size={17} />
          </button>
        </header>
        <dl className="grid grid-cols-[auto_1fr] items-center gap-3">
          <dt>
            <FileCode2 size={15} />
            分析来源
          </dt>
          <dd title={activeFile?.path}>
            {activeFile?.analysisSource ?? "尚未打开文件"}
          </dd>
          <dt>
            <Bot size={15} />
            当前 Agent
          </dt>
          <dd>{status?.label ?? "读取中…"}</dd>
        </dl>
        {saved && (
          <fieldset className="agent-local" disabled={saving}>
            {showModels && (
              <label>
                Codex 模型
                <select
                  aria-label="Codex 模型"
                  value={form.codexModel || ""}
                  onChange={(e) =>
                    setPatch({
                      ...patch,
                      codexModel: e.target.value,
                      codexEffort: "",
                    })
                  }
                >
                  <option value="">
                    跟随本机
                    {local?.defaultModel
                      ? " · " + local.defaultModel
                      : "默认模型"}
                  </option>
                  {form.codexModel &&
                    !local?.models.some((m) => m.id === form.codexModel) && (
                      <option value={form.codexModel}>
                        {form.codexModel} · 已配置
                      </option>
                    )}
                  {local?.models.map((model) => (
                    <option value={model.id} key={model.id}>
                      {model.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {showModels && (
              <label>
                思考程度
                <select
                  aria-label="思考程度"
                  disabled={!efforts.length}
                  value={
                    efforts.includes(form.codexEffort || "")
                      ? form.codexEffort
                      : ""
                  }
                  onChange={(e) =>
                    setPatch({ ...patch, codexEffort: e.target.value })
                  }
                >
                  <option value="">
                    {!local
                      ? "读取中…"
                      : !efforts.length
                        ? "跟随模型默认设置"
                        : fallbackEffort
                          ? "默认 · " +
                            (levels[fallbackEffort] || fallbackEffort)
                          : "默认"}
                  </option>
                  {efforts.map((level) => (
                    <option key={level} value={level}>
                      {levels[level] || level} · {level}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="flex justify-between items-center">
              <span>本机运行环境</span>
              <button
                type="button"
                aria-label="重新检测本机环境"
                title="重新检测"
                onClick={() =>
                  void api
                    .localOptions()
                    .then(setLocal)
                    .catch((e) => setError(String(e)))
                }
              >
                <RefreshCw size={14} />
              </button>
            </div>
            {kinds.map((kind) => {
              const key = kind === "python" ? "pythonPath" : "nodePath";
              const current = form[key] || "";
              const choices = runtimes.filter((r) => r.kind === kind);
              const fallback = choices.find((r) => r.isDefault);
              const label = kind === "python" ? "Python" : "Node.js";
              return (
                <label className="runtime-select" key={kind}>
                  <span>{label}</span>
                  <select
                    value={current}
                    aria-label={label + " 环境"}
                    title={current || fallback?.path || "使用默认环境"}
                    onChange={(e) =>
                      setPatch({ ...patch, [key]: e.target.value })
                    }
                  >
                    <option value="">
                      {!local
                        ? "检测中…"
                        : fallback
                          ? "默认 · " +
                            fallback.name
                              .replace(/^(Python|Node\.js) /, "")
                              .replace("Conda · ", "")
                          : choices.length
                            ? "选择运行环境"
                            : "未检测到环境"}
                    </option>
                    {current && !choices.some((r) => r.path === current) && (
                      <option value={current}>已保存 · {current}</option>
                    )}
                    {choices.map((item) => (
                      <option
                        key={item.path}
                        value={item.path}
                        title={item.path}
                      >
                        {item.name}
                        {item.hasPytest ? " · pytest" : ""}
                      </option>
                    ))}
                  </select>
                  {current && <small>{current}</small>}
                </label>
              );
            })}
            <p>运行和测试使用副本。终端直接操作本机，重启终端后应用新环境。</p>
          </fieldset>
        )}
        {saved && (
          <details className="mt-4 border-t border-[var(--jb-border)] pt-3">
            <summary>高级设置</summary>
            <fieldset disabled={saving} className="grid gap-3 mt-4">
              <label>
                派发方式
                <select
                  value={provider}
                  onChange={(e) => {
                    const agentProvider = Object.keys(options).find(
                      (k): k is AgentProvider => k === e.target.value,
                    );
                    if (agentProvider) setPatch({ ...patch, agentProvider });
                  }}
                >
                  {Object.entries(options).map(([key, label]) => (
                    <option value={key} key={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              {provider === "codex" && field("codexCommand", "Codex 命令")}
              {provider === "claude" && field("claudeCommand", "Claude 命令")}
              {provider === "antigravity" && (
                <>
                  <p>任务在副本中排队，需手动交接。</p>
                  {field("antigravityAddress", "地址")}
                  {field("antigravityToken", "令牌", true)}
                  {field("antigravityProjectId", "项目 ID")}
                </>
              )}
              <details open={provider === "llm-api"}>
                <summary>模型 API</summary>
                {field("llmBaseUrl", "基础地址")}
                {field("llmModel", "模型")}
                {field("llmApiKey", "API Key", true)}
                <p>凭据保存在项目本地设置中，请勿分享。</p>
              </details>
              <details>
                <summary>按需分析偏好</summary>
                <textarea
                  aria-label="按需分析偏好"
                  rows={7}
                  value={form.insightInstructions ?? ""}
                  maxLength={1600}
                  placeholder="可选，例如优先说明边界条件"
                  onChange={(e) =>
                    setPatch({ ...patch, insightInstructions: e.target.value })
                  }
                />
                <button
                  type="button"
                  onClick={() =>
                    setPatch({ ...patch, insightInstructions: "" })
                  }
                >
                  清空偏好
                </button>
              </details>
            </fieldset>
          </details>
        )}
        {saved && (
          <div className="flex justify-end mt-4">
            <button
              type="submit"
              className="justify-self-end px-4 py-2 rounded bg-[var(--jb-blue)] text-white disabled:opacity-50"
              disabled={!Object.keys(patch).length || saving}
            >
              {saving ? "保存中…" : "保存"}
            </button>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
      </form>
    </dialog>
  );
}
