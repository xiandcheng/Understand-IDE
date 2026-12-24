import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  ArrowUpRight,
  Check,
  ChevronRight,
  Database,
  LoaderCircle,
  Orbit,
  RefreshCw,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { z } from "zod";
import {
  api,
  type AnalysisChoice,
  type ProjectPreview,
  type UsageTotals,
} from "../api";
import { useIdeStore } from "../store";
import "./analysis.css";

const modes = [
  { id: "local", name: "极速", icon: Zap, detail: "本地结构 · 0 Token" },
  { id: "smart", name: "智能", icon: Sparkles, detail: "结构摘要与文档" },
  { id: "deep", name: "深度", icon: Orbit, detail: "附加核心源码" },
] as const;
const number = (n: number) => n.toLocaleString("zh-CN");
function UsageView({ data }: { data: UsageTotals }) {
  const all = data.calls + data.hits;
  const last = data.recent[0];
  const [price, setPrice] = useState("");
  const rate = price.trim()
    ? z.coerce.number().finite().nonnegative().safeParse(price).data
    : undefined;
  return (
    <>
      <div className="ua-metrics" aria-label="累计用量">
        <span>
          <b>{data.measured || !data.calls ? number(data.tokens) : "未上报"}</b>
          已上报 Token
        </span>
        <span>
          <b>{number(data.calls)}</b>模型请求
        </span>
        <span>
          <b>{all ? Math.round((100 * data.hits) / all) + "%" : "—"}</b>
          请求缓存命中
        </span>
      </div>
      {last && (
        <p>
          最近一次 · {last.scope} ·{" "}
          {last.hits
            ? "使用缓存"
            : last.measured
              ? number(last.tokens) + " Token"
              : "用量未上报"}
        </p>
      )}
      <p>
        共 {data.calls - data.measured}{" "}
        次请求未上报用量，累计值仅含已上报部分。缓存命中率按主动请求计算。提示字符数仅统计工作台提供的内容。
      </p>
      <details>
        <summary>估算费用</summary>
        <label>
          综合单价
          <input
            aria-label="每百万 Token 综合单价"
            type="number"
            min="0"
            step="any"
            placeholder="每百万 Token 的平均单价"
            value={price}
            onChange={(event) => setPrice(event.target.value)}
          />
        </label>
        {rate !== undefined && (
          <p>
            按上报用量约{" "}
            {((data.tokens * rate) / 1000000).toLocaleString("zh-CN", {
              maximumFractionDigits: 6,
            })}{" "}
            元。单价由你填写，以服务商账单为准。
          </p>
        )}
      </details>
      {all > 0 && (
        <div className="ua-table">
          <table>
            <thead>
              <tr>
                <th>范围</th>
                <th>调用</th>
                <th>命中</th>
                <th>提示字符</th>
                <th>已报 Token</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(data.byScope).map(([key, d]) => (
                <tr key={key}>
                  <td>{key.slice(6)}</td>
                  <td>{d.calls}</td>
                  <td>{d.hits}</td>
                  <td>{number(d.chars)}</td>
                  <td>{d.measured ? number(d.tokens) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
export function AnalysisPanel() {
  const panel = useIdeStore((s) => s.analysisPanel);
  const open = useIdeStore((s) => s.showAnalysis);
  const tasks = useIdeStore((s) => s.tasks);
  const lang = useIdeStore((s) => s.language);
  const mapFolder = useIdeStore((s) => s.mapFolder);
  const view = useIdeStore((s) => s.viewMode);
  const [usage, setUsage] = useState<UsageTotals>();
  const [mode, setMode] = useState<AnalysisChoice["mode"]>("smart");
  const [folder, setFolder] = useState("");
  const [preview, setPreview] = useState<ProjectPreview>();
  const [error, setError] = useState("");
  const [usageError, setUsageError] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [nonce, refresh] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const ended = tasks
    .filter((t) => t.status !== "running")
    .map((t) => t.id)
    .join(",");
  useEffect(() => {
    let current = true;
    api
      .usage()
      .then((d) => {
        if (current) {
          setUsage(d);
          setUsageError("");
        }
      })
      .catch((e) => {
        if (current) setUsageError(String(e));
      });
    return () => {
      current = false;
    };
  }, [ended, panel, busy, nonce]);
  useEffect(() => {
    const el = dialog.current;
    if (!panel || !el) return;
    if (!el.open) el.showModal();
    return () => el.close();
  }, [panel]);
  useEffect(() => {
    if (panel === "project") setFolder(view === "map" ? mapFolder || "" : "");
  }, [panel, view, mapFolder]);
  useEffect(() => {
    if (panel !== "project") return;
    let current = true;
    setError("");
    setLoading(true);
    api
      .previewProject({ folder, lang, mode })
      .then((d) => {
        if (current) setPreview(d);
      })
      .catch((e) => {
        if (current) {
          setError(String(e));
          setPreview(undefined);
        }
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [panel, folder, mode, lang, nonce]);
  const changed = new Set(preview?.changed);
  const core = new Set(preview?.core);
  const ready =
    preview?.folder === folder &&
    preview.lang === lang &&
    preview.mode === mode &&
    !loading
      ? preview
      : undefined;
  const run = async () => {
    if (!ready || busy) return;
    setError("");
    setBusy(true);
    try {
      const next = await api.analyzeProject(
        { folder, lang, mode },
        ready.revision,
      );
      setPreview(next);
      if (mode === "local") await useIdeStore.getState().syncMaps();
      else await useIdeStore.getState().refreshOverview();
      useIdeStore
        .getState()
        .showToast(
          next.queued
            ? "已交接，完成后点「收集结果」"
            : next.reused
              ? "已复用分析"
              : mode === "local"
                ? "本地结构已更新"
                : "分析已保存",
          "success",
        );
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  const close = () => open(null);
  const recent = usage?.recent[0];
  const display = recent?.hits
    ? "已命中"
    : recent?.measured
      ? number(recent.tokens) + " Token"
      : recent
        ? "未上报"
        : "0 Token";
  return (
    <>
      <button
        className="ua-usage"
        aria-label="项目分析与用量"
        title="项目分析与用量"
        onClick={() => open("usage")}
      >
        <Activity size={14} />
        <span>{busy ? "分析中…" : display}</span>
      </button>
      {panel &&
        createPortal(
          <dialog
            className="ua-analysis"
            ref={dialog}
            aria-labelledby="analysis-title"
            onCancel={close}
          >
            <header>
              <h2 id="analysis-title">
                <Sparkles size={18} />
                项目分析
              </h2>
              <button aria-label="关闭项目分析" onClick={close}>
                <X size={18} />
              </button>
            </header>
            <nav aria-label="切换分析面板">
              <button
                aria-pressed={panel === "project"}
                onClick={() => open("project")}
              >
                分析与记忆
              </button>
              <button
                aria-pressed={panel === "usage"}
                onClick={() => open("usage")}
              >
                用量记录
              </button>
              <button
                className="ua-reload"
                disabled={busy || (loading && panel === "project")}
                aria-label="重新预览"
                title="重新读取本地文件"
                onClick={() => refresh((n) => n + 1)}
              >
                <RefreshCw size={14} />
              </button>
            </nav>
            {panel === "usage" ? (
              <>
                {usageError ? (
                  <p role="alert">{usageError}</p>
                ) : usage ? (
                  <UsageView data={usage} />
                ) : (
                  <p>正在读取统计…</p>
                )}
              </>
            ) : (
              <>
                <div className="ua-modes">
                  {modes.map((m) => (
                    <button
                      key={m.id}
                      aria-pressed={mode === m.id}
                      disabled={busy}
                      onClick={() => setMode(m.id)}
                    >
                      <strong>
                        <m.icon size={15} />
                        {m.name}
                        {mode === m.id && <Check size={14} />}
                      </strong>
                      <small>{m.detail}</small>
                    </button>
                  ))}
                </div>
                <label>
                  分析范围
                  <select
                    value={folder}
                    disabled={busy}
                    onChange={(e) => {
                      const v = z.string().max(4096).safeParse(e.target.value);
                      if (
                        v.success &&
                        (!v.data || preview?.dirs.includes(v.data))
                      )
                        setFolder(v.data);
                    }}
                  >
                    <option value="">整个项目</option>
                    {(preview?.dirs ?? []).map((d) => (
                      <option value={d} key={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </label>
                {loading && <p role="status">正在本地预览…</p>}
                {error && <p role="alert">{error}</p>}
                {ready && (
                  <>
                    <div className="ua-metrics">
                      <span>
                        <b>{number(ready.files.length)}</b>索引文件
                      </span>
                      <span>
                        <b>{number(ready.symbols)}</b>符号与声明
                      </span>
                      <span>
                        <b>{number(ready.structureChars)}</b>结构字符
                      </span>
                    </div>
                    <details>
                      <summary>
                        查看分析范围 · {ready.ast} 份语法树 · 原文{" "}
                        {number(ready.chars)} 字符
                      </summary>
                      <ul>
                        {ready.files.map((p) => (
                          <li key={p}>
                            <span>{p}</span>
                            <small>
                              {mode === "local"
                                ? "本地"
                                : !changed.has(p)
                                  ? "复用"
                                  : core.has(p)
                                    ? "含源码"
                                    : "摘要"}
                            </small>
                          </li>
                        ))}
                        {ready.deleted.map((p) => (
                          <li key={p}>{p} · 已移除</li>
                        ))}
                      </ul>
                    </details>
                    {ready.result ? (
                      <article>
                        <h3>
                          <Database size={14} />
                          已保存的思路 ·{" "}
                          {ready.savedAt &&
                            new Date(ready.savedAt).toLocaleString()}
                        </h3>
                        <p>{ready.result.summary}</p>
                        {ready.result.flows.map((flow, i) => (
                          <button
                            key={i}
                            onClick={() => {
                              const s = useIdeStore.getState();
                              s.setViewMode("framework");
                              s.selectFlow(
                                "knowledge:" + ready.revision + ":" + i,
                              );
                              close();
                            }}
                          >
                            <ChevronRight size={14} />
                            {flow.title}
                            <small>{flow.keyFiles.length} 个文件</small>
                            <ArrowUpRight size={14} />
                          </button>
                        ))}
                      </article>
                    ) : ready.queued ? (
                      <p>已交给独立工作区，完成后可收集结果。{ready.queued}</p>
                    ) : (
                      <p>
                        {mode === "local"
                          ? "在本机更新索引与思路图，不调用模型。"
                          : (mode === "deep"
                              ? "将发送 " +
                                ready.core.filter((p) => changed.has(p))
                                  .length +
                                " 个核心文件的相关源码。"
                              : "发送结构、已有说明和文档摘录。") +
                            " 仅更新变化范围，复用已保存的思路。预计提示内容 " +
                            number(ready.sentChars) +
                            " 字符。"}
                      </p>
                    )}
                  </>
                )}
                <footer>
                  <span>
                    {busy
                      ? "可关闭面板，分析会继续"
                      : mode === "local"
                        ? "本地计算"
                        : "按当前语言生成"}
                  </span>
                  <button
                    className="ua-primary"
                    disabled={!ready || busy || !ready.files.length}
                    onClick={() => void run()}
                  >
                    {busy ? (
                      <>
                        <LoaderCircle size={15} className="animate-spin" />
                        处理中…
                      </>
                    ) : mode === "local" ? (
                      "更新本地索引"
                    ) : ready?.queued ? (
                      "收集结果"
                    ) : ready?.result ? (
                      "复用已有结果"
                    ) : (
                      "开始分析"
                    )}
                  </button>
                </footer>
              </>
            )}
          </dialog>,
          document.body,
        )}
    </>
  );
}
