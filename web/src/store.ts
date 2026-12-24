let fileRequest=0;
import { create } from "zustand";
import { api } from "./api";
import type {
  AntigravityTask,
  BottomTab,
  BridgeStatus,
  ChangePlanSummary,
  CodeBlock,
  ContextChip,
  FileDetailPayload,
  FileTreeNode,
  LangCode,
  LeftRailTab,
  PendingBlockDiff,
  ProjectOverview,
  TestRunResult,
  ViewMode,
} from "./types";



interface IdeState {
  analysisPanel:"project"|"usage"|null;
  showAnalysis:(panel:"project"|"usage"|null)=>void;
  status: BridgeStatus | null;
  tree: FileTreeNode[];
  overview: ProjectOverview | null;
  openTabs: string[];
  activeFilePath: string | null;
  activeFile: FileDetailPayload | null;
  activeBlockId: string | null;
  loadingFile: boolean;
  analyzingBlocks:Record<string,boolean>;
  requestInsight:(block?:CodeBlock)=>Promise<void>;
  syncInsights:()=>Promise<void>;
  ideaOpen:boolean;
  setIdeaOpen:(open:boolean)=>void;
  reviewId:string;
  setReviewId:(id:string)=>void;
  mapFolder:string|null;
  showMap:(path:string,directory:boolean)=>void;

  viewMode: ViewMode;
  language: LangCode;
  leftRailTab: LeftRailTab;
  bottomTab: BottomTab;
  bottomOpen: boolean;

  allDiffs: PendingBlockDiff[];
  changePlan: ChangePlanSummary | null;
  tasks: AntigravityTask[];
  tests: TestRunResult[];

  // Modals / Drawers
  askContext: ContextChip | null;
  modifyContext: ContextChip | null;
  chatDraft:string;
  setChatDraft:(text:string)=>void;
  chatBusy:boolean;
  runningFile:boolean;
  runFile:(path:string)=>Promise<void>;
  searchOpen: boolean;
  settingsOpen: boolean;
  toast: { text: string; tone?: "info" | "success" | "warn" } | null;

  // Actions
  init: () => Promise<void>;
  refreshTree: () => Promise<void>;
  refreshOverview: () => Promise<void>;
  selectedFlow:string|null;
  selectFlow:(id:string|null)=>void;
  syncingMaps:boolean;
  syncMaps:()=>Promise<void>;
  openFile: (filePath: string, focusBlockId?: string) => Promise<void>;
  closeTab: (filePath: string) => void;
  setActiveBlockId: (blockId: string | null) => void;
  setViewMode: (mode: ViewMode) => void;
  setLanguage: (lang: LangCode) => Promise<void>;
  setLeftRailTab: (tab: LeftRailTab) => void;
  setBottomTab: (tab: BottomTab) => void;
  setBottomOpen: (open: boolean) => void;

  setAskContext: (ctx: ContextChip | null) => void;
  setModifyContext: (ctx: ContextChip | null) => void;
  setSearchOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  showToast: (text: string, tone?: "info" | "success" | "warn") => void;

  analyzeCurrentFile: () => Promise<void>;
  acceptDiff: (filePath: string, diffId: string) => Promise<void>;
  rejectDiff: (filePath: string, diffId: string) => Promise<void>;
  applyGroupDecision: (
    action: "accept" | "reject",
    items: Array<{ filePath: string; diffId: string }>,
    groupTitle?: string
  ) => Promise<void>;
  sendCommand: (
    kind: AntigravityTask["kind"]|"chat",
    prompt: string,
    chip?: ContextChip | null,
  ) => Promise<AntigravityTask | null>;
  runBlockTest: (filePath: string, blockName?: string,pythonOnce?:string) => Promise<void>;
  refreshBlockExplanation: (block: CodeBlock) => Promise<void>;

  handleWsEvent: (event: string, payload: unknown) => void;
}

function findFirstCodeFile(nodes: FileTreeNode[]): string | null {
  const preferredExts = [".py", ".ts", ".tsx", ".js", ".jsx", ".go", ".rs"];
  const allFiles: FileTreeNode[] = [];
  const walk = (list: FileTreeNode[]) => {
    for (const n of list) {
      if (n.type === "file") allFiles.push(n);
      if (n.children) walk(n.children);
    }
  };
  walk(nodes);
  const requested = new URLSearchParams(location.search).get("file");
  if(requested&&allFiles.some(f=>f.path===requested))return requested;
  const preferred = allFiles.find((f) => preferredExts.some((ext) => f.name.endsWith(ext)));
  return preferred?.path ?? allFiles[0]?.path ?? null;
}

export const useIdeStore = create<IdeState>((set, get) => ({
  status: null,
  tree: [],
  analysisPanel:null,
  showAnalysis:(analysisPanel)=>set({analysisPanel}),
  overview: null,
  openTabs: [],
  activeFilePath: null,
  activeFile: null,
  activeBlockId: null,
  loadingFile: false,
  analyzingBlocks:{},
  ideaOpen:false,
  setIdeaOpen:(ideaOpen)=>set({ideaOpen}),
  reviewId:"",
  setReviewId:(reviewId)=>set({reviewId}),
  mapFolder:null,
  showMap:(path,directory)=>{
    set({viewMode:"map",mapFolder:directory?path:null,ideaOpen:false});
    if(!directory&&path!==get().activeFilePath) void get().openFile(path);
  },

  viewMode: "blocks",
  language: "zh",
  leftRailTab: "project",
  bottomTab: "command",
  bottomOpen: false,

  allDiffs: [],
  changePlan: null,
  tasks: [],
  tests: [],

  askContext: null,
  modifyContext: null,
  chatDraft:"",
  chatBusy:false,
  runningFile:false,
  setChatDraft:chatDraft=>set({chatDraft}),
  searchOpen: false,
  settingsOpen: false,
  toast: null,

  showToast: (text, tone = "info") => {
    set({ toast: { text, tone } });
    window.setTimeout(() => {
      if (get().toast?.text === text) set({ toast: null });
    }, 3800);
  },

  init: async () => {
    const [status, treeRes, overview, diffRes, taskRes] = await Promise.all([
      api.getStatus(),
      api.getTree(),
      api.getOverview(),
      api.getDiffs(),
      api.getTasks(),
    ]);
    set({
      status,
      tree: treeRes.tree,
      overview,
      allDiffs: diffRes.diffs,
      changePlan: diffRes.summary,
      tasks: taskRes.tasks,
      tests: taskRes.tests,
    });
    const first = findFirstCodeFile(treeRes.tree);
    if (first) {
      await get().openFile(first);
      const search = new URLSearchParams(location.search);
      if(search.get("chat")==="1")get().setBottomTab("command");
      if(search.get("settings")==="1")get().setSettingsOpen(true);
      const feature=search.get("feature");
      if(feature&&overview.flows.some(f=>f.id==="accepted:"+feature))get().selectFlow("accepted:"+feature);
      const view=search.get("view");
      if(view==="map"||view==="framework")get().setViewMode(view);
    }
  },

  refreshTree: async () => {
    const treeRes = await api.getTree();
    set({ tree: treeRes.tree });
  },

  selectedFlow:null,
  selectFlow:(selectedFlow)=>set({selectedFlow}),
  syncingMaps:false,
  syncMaps:async()=>{
    if(get().syncingMaps)return;
    set({syncingMaps:true});
    try{
      const overview=await api.syncMaps();
      set({overview});
      await get().refreshTree();
      const file=get().activeFilePath;
      if(file&&get().viewMode!=="edit")await get().openFile(file);
      get().showToast("已更新项目、目录和文件思路图 · 未调用模型","success");
    }catch(error){get().showToast(String(error),"warn");}
    finally{set({syncingMaps:false});}
  },
  refreshOverview: async () => {
    const overview = await api.getOverview();
    set({ overview });
  },

  openFile: async (filePath, focusBlockId) => {
    const request=++fileRequest;
    const { openTabs, language } = get();
    const nextTabs = openTabs.includes(filePath) ? openTabs : [...openTabs, filePath];
    set({
      ...(get().activeFilePath!==filePath?{ideaOpen:false}:{}),
      openTabs: nextTabs,
      activeFilePath: filePath,
      loadingFile: true,
    });
    try {
      const detail = await api.getFile(filePath, language);
      if (request!==fileRequest || get().activeFilePath !== filePath || get().language !== language) return;
      const firstBlock = focusBlockId ?? detail.blocks[0]?.id ?? null;
      set({
        activeFile: detail,
        activeBlockId: firstBlock,
        loadingFile: false,
      });
    } catch (err) {
      if(request!==fileRequest)return;
      set({ loadingFile: false,activeFile:null });
      get().showToast(`无法打开文件：${String(err)}`, "warn");
    }
  },

  closeTab: (filePath) => {
    const { openTabs, activeFilePath } = get();
    const next = openTabs.filter((t) => t !== filePath);
    set({ openTabs: next });
    if (activeFilePath === filePath) {
      const fallback = next[next.length - 1] ?? null;
      if (fallback) {
        void get().openFile(fallback);
      } else {
        set({ activeFilePath: null, activeFile: null, activeBlockId: null });
      }
    }
  },

  setActiveBlockId: (activeBlockId) => set({activeBlockId}),

  setViewMode: (viewMode) => set({ viewMode }),

  setLanguage: async (language) => {
    set({ language, ideaOpen:false });
    const { activeFilePath, activeBlockId } = get();
    if (activeFilePath) {
      await get().openFile(activeFilePath, activeBlockId ?? undefined);
    }
  },

  setLeftRailTab: (leftRailTab) => set({ leftRailTab }),
  setBottomTab: (bottomTab) => set({ bottomTab, bottomOpen: true }),
  setBottomOpen: (bottomOpen) => set({ bottomOpen }),

  setAskContext: (askContext) => set({ askContext }),
  setModifyContext: (modifyContext) => set({ modifyContext }),
  setSearchOpen: (searchOpen) => set({ searchOpen }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),

  analyzeCurrentFile:async()=>{
    const file=get().activeFile;
    if(!file)return;
    if(file.fileIdea){set({ideaOpen:true});return;}
    await get().requestInsight();
  },
  syncInsights:async()=>{
    const {activeFile:file,language}=get();
    if(!file)return;
    const next=await api.getFile(file.path,language);
    const current=get();
    if(current.activeFilePath!==file.path||current.language!==language||current.activeFile?.content!==file.content||next.content!==file.content)return;
    if(next.insightError)get().showToast(next.insightError,"warn");
    // Concurrent requests may finish in different orders. Keep already delivered results.
    const explanations={...current.activeFile.explanations,...next.explanations};
    const fileIdea=next.fileIdea??current.activeFile.fileIdea;
    const pendingInsights=Object.fromEntries(Object.entries(next.pendingInsights??{}).filter(([key])=>key==="file"?!fileIdea:!explanations[key]));
    set({activeFile:{...next,explanations,fileIdea,pendingInsights},...(fileIdea&&current.activeFile.pendingInsights?.file?{ideaOpen:true}:{})});
  },
  requestInsight:async(block)=>{
    const {activeFile:file,language,loadingFile}=get();
    if(!file||loadingFile)return;
    const key=JSON.stringify([language,file.path,block?.id]);
    if(get().analyzingBlocks[key])return;
    set(state=>({analyzingBlocks:{...state.analyzingBlocks,[key]:true}}));
    try{
      const result=block?await api.refreshBlockExplanation(file.path,block.id,language,block.contentHash):await api.analyzeFileDynamic(file.path,language);
      if(get().activeFilePath===file.path&&get().language===language&&get().activeFile?.content===file.content){
        await get().syncInsights();
        if(!block&&get().activeFile?.path===file.path&&get().activeFile?.fileIdea)set({ideaOpen:true});
      }
      get().showToast(result.message,result.status==="ready"?"success":"info");
    }catch(error){get().showToast(String(error),"warn");}
    finally{set(state=>{const keys={...state.analyzingBlocks};delete keys[key];return {analyzingBlocks:keys};});}
  },

  acceptDiff: async (filePath, diffId) => {
    try {
    const res = await api.acceptDiff(filePath, diffId);
    set({ allDiffs: res.allDiffs, changePlan: res.summary });
    if (get().activeFilePath === filePath) {
      await get().openFile(filePath, get().activeBlockId ?? undefined);
    }
    await get().refreshTree();
    get().showToast("已确认更新并同步基准快照 ✓", "success");
    } catch (error) { get().showToast(`审批失败：${String(error)}`, "warn"); }
  },

  rejectDiff: async (filePath, diffId) => {
    try {
    const res = await api.rejectDiff(filePath, diffId);
    set({ allDiffs: res.allDiffs, changePlan: res.summary });
    if (get().activeFilePath === filePath) {
      await get().openFile(filePath, get().activeBlockId ?? undefined);
    }
    await get().refreshTree();
    get().showToast("已拒绝修改并无损回滚该代码块 ↺", "info");
    } catch (error) { get().showToast(`审批失败：${String(error)}`, "warn"); }
  },

  applyGroupDecision: async (action, items, groupTitle) => {
    try {
    const res = await api.applyGroupDecision(action, items);
    set({ allDiffs: res.allDiffs, changePlan: res.summary });
    const activePath = get().activeFilePath;
    if (activePath && res.touchedFiles.includes(activePath)) {
      await get().openFile(activePath, get().activeBlockId ?? undefined);
    }
    await get().refreshTree();
    get().showToast(
      action === "accept"
        ? `已一键确认功能「${groupTitle || "所选变更"}」的全部修改 ✓`
        : `已拒绝并回滚功能「${groupTitle || "所选变更"}」的全部修改 ↺`,
      action === "accept" ? "success" : "info"
    );
    } catch (error) { get().showToast(`审批失败：${String(error)}`, "warn"); }
  },

  sendCommand: async(kind,prompt,chip)=>{
    if(kind==="chat")set({chatBusy:true});
    try{
      const task=kind==="chat"?await api.chat(prompt):await api.sendToAntigravity({kind,prompt,...chip});
      set(s=>({tasks:[task,...s.tasks.filter(t=>t.id!==task.id)],...(kind==="chat"?{}:{bottomOpen:true,bottomTab:kind==="test"?"tests":"command"})}));
      if(kind!=="chat"&&task.status==="error")get().showToast(task.responseText||"任务失败","warn");
      return task;
    }finally{if(kind==="chat")set({chatBusy:false});}
  },
  runFile:async(filePath)=>{
    if(get().runningFile)return;
    set({bottomOpen:true,bottomTab:"tests",runningFile:true});
    try{
      const result=await api.runFile(filePath);
      set(s=>({tests:[result,...s.tests.filter(t=>t.id!==result.id)]}));
    }catch(error){get().showToast(String(error),"warn");}
    finally{set({runningFile:false});}
  },
  
  runBlockTest: async (filePath, blockName,pythonOnce) => {
    set({ bottomOpen: true, bottomTab: "tests" });
    get().showToast(`正在测试 ${blockName || filePath}...`, "info");
    const result = await api.runBlockTest(filePath, blockName,pythonOnce).catch(err=>{get().showToast(String(err),"warn");return null;});
    if(!result)return;
    set((s) => ({
      tests: [result, ...s.tests.filter((t) => t.id !== result.id)],
    }));
    get().showToast(
      `${result.testType === "unit" ? "单元测试" : "检查（未执行功能测试）"}：${result.status} (${result.durationMs}ms)`,
      result.passed ? "success" : "warn"
    );
  },

  refreshBlockExplanation: (block)=>get().requestInsight(block),

  handleWsEvent: (event, payload) => {
    if(event==="reconnected"){
      void Promise.all([api.getDiffs(),api.getTasks(),get().refreshTree(),get().refreshOverview()]).then(([diffs,history])=>{
        set({allDiffs:diffs.diffs,changePlan:diffs.summary,tasks:history.tasks,tests:history.tests});
        const active=get().activeFilePath;
        if(active)void get().openFile(active,get().activeBlockId??undefined);
      }).catch(()=>get().showToast("重连同步失败，请重新加载","warn"));
    }else if (event === "status") {
      set({ status: payload as BridgeStatus });
    } else if (event === "diff_updated") {
      const data = payload as {
        filePath?: string;
        touchedFiles?: string[];
        allDiffs: PendingBlockDiff[];
        summary?: ChangePlanSummary;
      };
      set((s) => ({
        allDiffs: data.allDiffs,
        changePlan: data.summary ?? s.changePlan,
      }));
      void get().refreshTree();
      void get().refreshOverview();
      const active = get().activeFilePath;
      if (active && (active === data.filePath || data.touchedFiles?.includes(active))) {
        void get().openFile(active, get().activeBlockId ?? undefined);
      }
    } else if (event === "analysis_updated") {
      const data = payload as { filePath: string };
      if (get().activeFilePath === data.filePath) {
        void get().openFile(data.filePath);
      }
    } else if (event === "task_updated") {
      const task = payload as AntigravityTask;
      set((s) => ({ tasks: [task, ...s.tasks.filter((t) => t.id !== task.id)] }));
    } else if(event==="tests_updated"){
      set({tests:payload as TestRunResult[]});
    } else if (event === "test_result") {
      const res = payload as TestRunResult;
      set((s) => ({ tests: [res, ...s.tests.filter((t) => t.id !== res.id)] }));
    } else if (event === "tree_updated" || event === "file_saved") {
      void get().refreshTree();
      void get().refreshOverview();
    }
  },
}));
