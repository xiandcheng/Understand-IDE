import type {
  AntigravityTask,
  AppSettings,
  BridgeStatus,
  ChangePlanSummary,
  FileDetailPayload,
  FileTreeNode,
  LangCode,
  PendingBlockDiff,
  ProjectOverview,
  TestRunResult,
} from "./types";

function getToken(): string | null {
  const params = new URLSearchParams(window.location.search);
  const t = params.get("token");
  if (t) {
    sessionStorage.setItem("understand_token", t);
    return t;
  }
  return sessionStorage.getItem("understand_token");
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(token ? { "x-understand-token": token } : {}),
  };
  const res = await fetch(url, { ...init, headers: { ...headers, ...(init?.headers as Record<string, string>) } });
  if (!res.ok) {
    const text = await res.text();
    let detail:unknown;
    try { detail=JSON.parse(text)?.error; } catch { /* Plain text response. */ }
    if(typeof detail==="string"&&detail)throw new Error(detail);
    throw new Error(text || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export interface WorkspaceSummary {
  id:string; prompt:string; provider:string; root:string; status:string; revision:string;
  operationRunning?:boolean; changeCount:number;changedPaths?:string[];rationale?:string;
}
export interface WorkspaceView extends Omit<WorkspaceSummary,"changeCount"> {
  changes:Array<{path:string;before:string|null;after:string|null}>; output?:string; history:unknown[];
}
export type AnalysisChoice={mode:"local"|"smart"|"deep";folder:string;lang:LangCode};
export type ProjectPreview=AnalysisChoice & {revision:string;dirs:string[];files:string[];changed:string[];deleted:string[];core:string[];chars:number;structureChars:number;sentChars:number;ast:number;symbols:number;reused:boolean;queued?:string;result?:{summary:string;flows:{title:string;steps:string[];keyFiles:string[]}[]}; savedAt?:string};
type Totals={calls:number;tokens:number;hits:number;measured:number;chars:number};
export type UsageTotals=Totals & {recent:(Totals&{at:string;scope:string})[];byScope:Record<string,Totals>};
export const api = {
  previewProject:(choice:AnalysisChoice)=>request<ProjectPreview>("/api/knowledge/preview",{method:"POST",body:JSON.stringify(choice)}),
  analyzeProject:(choice:AnalysisChoice,revision:string)=>request<ProjectPreview>("/api/knowledge/run",{method:"POST",body:JSON.stringify({...choice,revision})}),
  usage:()=>request<UsageTotals>("/api/usage"),
  terminalTicket:()=>request<{ticket:string}>("/api/terminal-ticket",{method:"POST",headers:{"x-ide-terminal":"open"},body:"{}"}),
  getWorkspaces: () => request<WorkspaceSummary[]>("/api/workspaces?summary=1"),
  getWorkspace: (id:string)=>request<WorkspaceView>("/api/workspaces/"+encodeURIComponent(id)),
  workspaceAction: (id:string,action:string,payload:Record<string,unknown>={}) => request<unknown>(`/api/workspaces/${encodeURIComponent(id)}/${action}`,{method:"POST",body:JSON.stringify(payload)}),
  getStatus: () => request<BridgeStatus>("/api/status"),
  getTree: () => request<{ projectRoot: string; projectName: string; tree: FileTreeNode[] }>("/api/tree"),
  cancelCodex:(id:string)=>request<{ok:boolean}>("/api/tasks/"+encodeURIComponent(id)+"/cancel",{method:"POST",body:"{}"}),
  syncMaps:()=>request<ProjectOverview>("/api/overview/refresh",{method:"POST",body:"{}"}),
  getOverview: () => request<ProjectOverview>("/api/overview"),
  getFile: (filePath: string, lang: LangCode) =>
    request<FileDetailPayload>(
      `/api/file?path=${encodeURIComponent(filePath)}&lang=${lang}`
    ),
  saveFile: (path: string, content: string, baseContent: string) =>
    request<{ ok: boolean }>("/api/file/save", {
      method: "POST",
      body: JSON.stringify({ path, content, baseContent }),
    }),
  saveFileAndAnalyze: (
    path: string,
    content: string,
    baseContent: string,
    lang: LangCode,
    rationale:string,
  ) =>
    request<{ ok: boolean; mode: "llm" | "incremental"; updatedBlocks: string[]; message: string }>(
      "/api/file/save-and-analyze",
      {
        method: "POST",
        body: JSON.stringify({ path, content, baseContent, lang,rationale }),
      }
    ),
  updateMeaning: (path: string, meaning: Record<string, string>) =>
    request<{ ok: boolean }>("/api/meaning", {
      method: "POST",
      body: JSON.stringify({ path, meaning }),
    }),
  analyzeFileDynamic: (path: string, lang: LangCode) =>
    request<{ status:"queued"|"ready"; message: string }>("/api/analyze/file", {
      method: "POST",
      body: JSON.stringify({ path, lang }),
    }),
  refreshBlockExplanation: (path: string, blockId: string, lang: LangCode,contentHash:string) =>
    request<{status:"queued"|"ready";message:string}>("/api/explain", {
      method: "POST",
      body: JSON.stringify({ path, blockId, lang,contentHash }),
    }),
  getDiffs: () => request<{ diffs: PendingBlockDiff[]; summary: ChangePlanSummary }>("/api/diffs"),
  acceptDiff: (filePath: string, diffId: string) =>
    request<{ remaining: PendingBlockDiff[]; allDiffs: PendingBlockDiff[]; summary: ChangePlanSummary }>(
      "/api/diffs/accept",
      {
        method: "POST",
        body: JSON.stringify({ filePath, diffId }),
      }
    ),
  rejectDiff: (filePath: string, diffId: string) =>
    request<{ remaining: PendingBlockDiff[]; allDiffs: PendingBlockDiff[]; summary: ChangePlanSummary }>(
      "/api/diffs/reject",
      {
        method: "POST",
        body: JSON.stringify({ filePath, diffId }),
      }
    ),
  applyGroupDecision: (
    action: "accept" | "reject",
    items: Array<{ filePath: string; diffId: string }>
  ) =>
    request<{ ok: boolean; touchedFiles: string[]; allDiffs: PendingBlockDiff[]; summary: ChangePlanSummary }>(
      "/api/diffs/group-decision",
      {
        method: "POST",
        body: JSON.stringify({ action, items }),
      }
    ),
  getTasks: () => request<{ tasks: AntigravityTask[]; tests: TestRunResult[] }>("/api/antigravity/tasks"),
  sendToAntigravity: (payload: {
    kind: AntigravityTask["kind"];
    prompt: string;
    filePath?: string;
    blockId?: string;
    blockName?: string;
    startLine?: number;
    endLine?: number;
    codeSnippet?: string;
  }) =>
    request<AntigravityTask>("/api/antigravity/send", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  runBlockTest: (filePath: string, blockName?: string,pythonOnce?:string) =>
    request<TestRunResult>("/api/antigravity/test", {
      method: "POST",
      body: JSON.stringify({ filePath, blockName,pythonOnce }),
    }),
  chat:(prompt:string)=>request<AntigravityTask>("/api/chat",{method:"POST",body:JSON.stringify({prompt})}),
  runFile:(filePath:string)=>request<TestRunResult>("/api/run-file",{method:"POST",body:JSON.stringify({filePath})}),
  localOptions:()=>request<LocalOptions>("/api/local-options"),
  getSettings: () => request<AppSettings>("/api/settings"),
  saveSettings: (patch: Partial<AppSettings>) =>
    request<{ ok: boolean; status: BridgeStatus }>("/api/settings", {
      method: "POST",
      body: JSON.stringify(patch),
    }),
};

export function connectLiveSocket(onMessage: (event: string, payload: unknown) => void): () => void {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = `${proto}//${window.location.host}/ws`;
  let ws: WebSocket | null = null;
  let closed = false;
  let retryTimer: number | null = null;

  const connect = () => {
    if (closed) return;
    const token=getToken();
    ws = new WebSocket(wsUrl+(token?"?token="+encodeURIComponent(token):""));
    ws.onopen=()=>{if(retryTimer)onMessage("reconnected",{});};
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data) as { event: string; payload: unknown };
        onMessage(msg.event, msg.payload);
      } catch {
        // ignore
      }
    };
    ws.onclose = () => {
      if (!closed) {
        retryTimer = window.setTimeout(connect, 2000);
      }
    };
  };

  connect();
  return () => {
    closed = true;
    if (retryTimer) clearTimeout(retryTimer);
    ws?.close();
  };
}

export type LocalOptions={defaultModel:string;defaultEffort?:string;models:{id:string;name:string;efforts?:string[];defaultEffort?:string}[];runtimes:{kind:"node"|"python";name:string;path:string;isDefault?:boolean;hasPytest?:boolean}[]};
