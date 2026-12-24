import {selection} from "./projectKnowledge.js";
import {withProjectLock} from "./projectLock.js";
import {OverviewSync} from "./overviewSync.js";
import {TerminalService} from "./terminal.js";
import {codexCatalog,codexSelection,effortName,localRuntimes,modelName} from "./localOptions.js";
import {Insights} from "./insights.js";
import { registerWorkspaceRoutes } from "./workspaceRoutes.js";
import http from "http";
import {spawn} from "node:child_process";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import express from "express";
import { z } from "zod";
import { atomicText } from "./transactions.js";
import { WebSocketServer, type WebSocket } from "ws";
import { fileURLToPath } from "url";
import { ProjectScanner } from "./scanner.js";
import { buildBlocksFromDynamicAnalysis, parseCodeBlocks } from "./blockParser.js";
import { ExplainerService } from "./explainer.js";
import { DiffEngine } from "./diffEngine.js";
import { AiAnalyzerService } from "./aiAnalyzer.js";
import { AntigravityBridge } from "./antigravityBridge.js";
import type { DiffSource, FileDetailPayload, LangCode } from "./types.js";

const currentDir =
  typeof __dirname !== "undefined" ? __dirname : path.dirname(fileURLToPath(import.meta.url));

function resolveProjectRoot(): string {
  const cliArg = process.argv[2];
  if (cliArg && !cliArg.startsWith("-")) {
    return path.resolve(cliArg);
  }
  if (process.env.PROJECT_DIR) return path.resolve(process.env.PROJECT_DIR);
  if (process.env.GRAPH_DIR) return path.resolve(process.env.GRAPH_DIR);
  return process.cwd();
}

const PROJECT_ROOT = resolveProjectRoot();
const PORT = Number(process.env.PORT || 4178);
const ACCESS_TOKEN = process.env.UNDERSTAND_ACCESS_TOKEN || crypto.randomBytes(12).toString("hex");
const REQUIRE_TOKEN = process.env.UNDERSTAND_REQUIRE_TOKEN === "1";

withProjectLock(PROJECT_ROOT,startWorkbench);
function startWorkbench(){
const scanner = new ProjectScanner(PROJECT_ROOT);
const explainer = new ExplainerService(scanner.ideDir);
const analyzer = new AiAnalyzerService(scanner);
const diffEngine = new DiffEngine(scanner);
const bridge = new AntigravityBridge(scanner, diffEngine, analyzer);
const insights=new Insights(scanner,bridge);

// Proactively snapshot project files on startup so ANY agent (Antigravity, Codex, Claude, API)
// editing any file immediately triggers Cursor-style Red/Green Diff blocks!
diffEngine.warmBaselines();

const app = express();
function localRequest(req:http.IncomingMessage){
  const host=req.headers.host;
  if(!host||! /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host))return false;
  return !req.headers.origin||req.headers.origin==="http://"+host;
}
app.use((req,res,next)=>{
  if(!localRequest(req)){res.sendStatus(403);return;}
  res.set("Referrer-Policy","no-referrer");
  next();
});
app.use(express.json({ limit: "3mb" }));

app.use("/api", (req, res, next) => {
  if (!REQUIRE_TOKEN) return next();
  const token = req.header("x-understand-token") || req.query.token;
  if (token !== ACCESS_TOKEN) {
    res.status(401).json({ error: "Access token required" });
    return;
  }
  next();
});

const server = http.createServer(app);
const terminals=new TerminalService();
app.post("/api/terminal-ticket",(req,res)=>{
  if(!req.headers.origin||!req.is("application/json")||req.get("x-ide-terminal")!=="open"||!z.object({}).strict().safeParse(req.body).success){
    res.sendStatus(403);return;
  }
  try{res.set("Cache-Control","no-store").json({ticket:terminals.issue()});}
  catch{res.status(429).json({error:"请先关闭其他终端"});}
});
const socketParams=(req:http.IncomingMessage)=>new URL(req.url||"/","http://localhost").searchParams;
const wss = new WebSocketServer({server,path:"/ws",maxPayload:128*1024,verifyClient:({req}:{req:http.IncomingMessage})=>{
  if(!localRequest(req))return false;
  const params=socketParams(req);
  if(params.has("terminal"))return !!req.headers.origin&&terminals.consume(params.get("terminal")||"");
  return !REQUIRE_TOKEN||params.get("token")===ACCESS_TOKEN;
}});
const sockets = new Set<WebSocket>();

function broadcast(event: string, payload: unknown) {
  const data = JSON.stringify({ event, payload });
  for (const ws of sockets) {
    if (ws.readyState === ws.OPEN) {
      ws.send(data);
    }
  }
}

wss.on("connection", (ws,req) => {
  if(socketParams(req).has("terminal")){
    terminals.attach(ws,scanner.projectRoot,bridge.getSettings());
    return;
  }
  sockets.add(ws);
  ws.send(JSON.stringify({ event: "status", payload: bridge.getStatus() }));
  ws.on("close", () => sockets.delete(ws));
});

let recheckTimer:NodeJS.Timeout|undefined;
function scheduleEvidenceCheck(){
  clearTimeout(recheckTimer);
  recheckTimer=setTimeout(()=>{
    if(sockets.size)broadcast("tests_updated",bridge.getTestResults());
  },400);
}
diffEngine.startWatching((filePath, diffs) => {
  scheduleEvidenceCheck();
  broadcast("diff_updated", {
    filePath,
    diffs,
    allDiffs: diffEngine.getAllPendingDiffs(),
    summary: diffEngine.buildChangePlanSummary(),
  });
});

bridge.setCallbacks(
  (task) => broadcast("task_updated", task),
  (res) => broadcast("test_result", res),
  (filePath) => broadcast("analysis_updated", { filePath })
);

const language=z.enum(["zh","en","ja","bilingual"]);
const persona="developer" as const;
const sourcePath=z.string().min(1).max(4096).refine(p=>!!scanner.sourcePath(p));
const taskInput=z.object({branchFolder:z.string().max(255).optional(),kind:z.enum(["ask","analyze","modify","command","optimize","explain","test"]),prompt:z.string().trim().min(1).max(100000),filePath:sourcePath.optional(),
  blockName:z.string().optional(),blockId:z.string().optional(),codeSnippet:z.string().optional(),startLine:z.number().int().positive().optional(),endLine:z.number().int().positive().optional()});
app.use("/api",(req,res,next)=>{
  const args=req.method==="GET"?req.query:req.body;
  if(!args||typeof args!=="object"||Array.isArray(args)||
    (args.lang!==undefined&&!language.safeParse(args.lang).success)||
    (args.path!==undefined&&!sourcePath.safeParse(args.path).success)||
    (args.filePath!==undefined&&!sourcePath.safeParse(args.filePath).success)){
      res.status(400).json({error:"路径、语言或请求体无效"});return;
  }
  next();
});
// === REST API ===
registerWorkspaceRoutes(app,bridge,()=>{broadcast("tree_updated",{});scheduleEvidenceCheck();});

app.get("/api/usage",(_,res)=>{
  try{res.json(bridge.usage.read());}catch(e){res.status(422).json({error:String(e)});}
});
app.post("/api/knowledge/preview",(req,res)=>{
 const input=selection.safeParse(req.body);
 if(!input.success){res.status(400).json({error:"分析模式或范围无效"});return;}
 try{res.json(bridge.knowledge.preview(input.data));}catch(e){res.status(422).json({error:String(e)});}
});
app.post("/api/knowledge/run",async(req,res)=>{
 const input=selection.extend({revision:z.string().regex(/^[0-9a-f]{64}$/)}).safeParse(req.body);
 if(!input.success){res.status(400).json({error:"请先预览分析范围"});return;}
 const {revision,...choice}=input.data;
 try{res.json(await bridge.knowledge.run(choice,revision));}catch(e){res.status(422).json({error:String(e)});}
});
app.get("/api/status", (_req, res) => {
  res.json(bridge.getStatus());
});

app.get("/api/tree", (_req, res) => {
  const tree = scanner.scanTree(diffEngine.getPendingCountMap());
  res.json({
    projectRoot: scanner.projectRoot,
    projectName: path.basename(scanner.projectRoot),
    tree,
  });
});

const overviewSync=new OverviewSync(scanner,bridge.workspaces,bridge.knowledge);
app.get("/api/overview", (_req, res) => {
  res.json(overviewSync.get(diffEngine.getPendingCountMap()));
});
app.post("/api/overview/refresh",(req,res)=>{
  if(!z.object({}).strict().safeParse(req.body)){res.status(400).json({error:"无需传入文件或命令"});return;}
  try{
    const next=overviewSync.get(diffEngine.getPendingCountMap(),true);
    res.json(next);
    broadcast("overview_updated",next);
  }catch(error){res.status(422).json({error:String(error)});}
});

app.get("/api/file", (req, res) => {
  const relPath = String(req.query.path || "");
  const lang = String(req.query.lang || "zh") as LangCode;

  const read = scanner.readTextFile(relPath);
  if (!read) {
    res.status(404).json({ error: "File not found or unreadable" });
    return;
  }

  diffEngine.ensureBaseline(relPath);
  const dynamicAnalysis = analyzer.loadDynamicAnalysis(relPath, lang, persona);
  const blocks = dynamicAnalysis
    ? buildBlocksFromDynamicAnalysis(read.content, read.language, dynamicAnalysis)
    : parseCodeBlocks(read.content, read.language, relPath);

  const pendingDiffs = diffEngine.getPendingDiffsForFile(relPath);
  const previous=explainer.getExplanationsForFile(relPath,blocks,lang,persona,[],dynamicAnalysis,true);
  const {fileIdea,pendingInsights,insightError,agent,explanations:recent}=insights.read({filePath:relPath,content:read.content,lang,blocks});
  const explanations={...previous,...recent};
  const payload: FileDetailPayload = {
    fileIdea,pendingInsights,insightError,
    analysisSource:agent??(Object.keys(previous).length?analyzer.sourceLabel(dynamicAnalysis):"尚未分析"),
    analysisStatus:Object.keys(explanations).length||fileIdea?"valid":"unavailable",
    path: relPath,
    name: path.basename(relPath),
    language: read.language,
    content: read.content,
    lineCount: read.lineCount,
    sizeBytes: read.sizeBytes,
    meaning: scanner.getFileMeaning(relPath),
    chunkSource: dynamicAnalysis && dynamicAnalysis.generatedBy!=="heuristic" ? "ai-dynamic" : "structural",
    blocks,
    explanations,
    pendingDiffs,
  };

  res.json(payload);
});

app.post("/api/file/save", (req, res) => {
  const { path: relPath, content, baseContent } = req.body as { path?: string; content?: string; baseContent?: string };
  if (!relPath || typeof content !== "string" || content.includes("\0") || Buffer.byteLength(content)>512*1024) {
    res.status(400).json({ error: "需要有效路径和不超过 512 KiB 的文本" });
    return;
  }
  const abs = scanner.resolveSafePath(relPath);
  if (!abs) {
    res.status(400).json({ error: "Invalid path" });
    return;
  }
  if (typeof baseContent !== "string" || scanner.readTextFile(relPath)?.content !== baseContent) {
    res.status(409).json({error: "文件已变化，请保留草稿并重新加载比较"}); return;
  }
  diffEngine.ensureBaseline(relPath);
  diffEngine.transactions.commit([{path:relPath,before:baseContent,after:content}]);
  diffEngine.recomputeFileDiffs(relPath);
  broadcast("file_saved", { filePath: relPath });
  res.json({ ok: true });
});

app.post("/api/file/save-and-analyze", async (req, res) => {
  const rationale=z.string().trim().max(800).optional().safeParse(req.body.rationale);
  if(!rationale.success){res.status(400).json({error:"修改思路过长或格式错误"});return;}
  const {
    path: relPath,
    content,
    baseContent,
  } = req.body as {
    path?: string;
    content?: string;
    baseContent?: string;
    lang?: LangCode;
  };
  if (!relPath || typeof content !== "string" || content.includes("\0") || Buffer.byteLength(content)>512*1024) {
    res.status(400).json({ error: "需要有效路径和不超过 512 KiB 的文本" });
    return;
  }
  const abs = scanner.resolveSafePath(relPath);
  if (!abs) {
    res.status(400).json({ error: "Invalid path" });
    return;
  }
  if (typeof baseContent !== "string" || scanner.readTextFile(relPath)?.content !== baseContent) {
    res.status(409).json({ error: "文件已变化，请保留草稿并重新加载比较" });
    return;
  }

  try {
    diffEngine.ensureBaseline(relPath);
    diffEngine.transactions.commit([{path:relPath,before:baseContent,after:content}]);
    diffEngine.markNextChangeReason(relPath,rationale.data||"编辑器已保存修改，等待核对。","external");
    broadcast("file_saved",{filePath:relPath});
    scheduleEvidenceCheck();
    const analysisResult={mode:"incremental",updatedBlocks:[],message:"已保存，本地分块已更新。可按需分析。"};
    const diffs=diffEngine.recomputeFileDiffs(relPath);
    broadcast("diff_updated", {
      filePath: relPath,
      diffs,
      allDiffs: diffEngine.getAllPendingDiffs(),
      summary: diffEngine.buildChangePlanSummary(),
    });

    res.json({
      ok: true,
      ...analysisResult,
    });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

app.post("/api/meaning", (req, res) => {
  const { path: relPath, meaning } = req.body as { path?: string; meaning?: Record<string, string> };
  if (!relPath || !meaning) {
    res.status(400).json({ error: "path and meaning required" });
    return;
  }
  scanner.saveCustomMeaning(relPath, meaning);
  broadcast("tree_updated", {});
  res.json({ ok: true });
});

// === Dynamic AI Chunking & Deep Explanation Endpoints ===

for(const route of ["/api/analyze/file","/api/explain"]){
  app.post(route,async(req,res)=>{
    const input=z.object({path:sourcePath,lang:language.default("zh"),blockId:z.string().min(1).optional(),contentHash:z.string().optional()}).safeParse(req.body);
    if(!input.success){res.status(400).json({error:"分析参数无效"});return;}
    const {path:filePath,lang,blockId,contentHash}=input.data;
    const read=scanner.readTextFile(filePath);
    if(!read){res.status(404).json({error:"文件不可用"});return;}
    const dynamic=analyzer.loadDynamicAnalysis(filePath,lang,persona);
    const blocks=dynamic?buildBlocksFromDynamicAnalysis(read.content,read.language,dynamic):parseCodeBlocks(read.content,read.language,filePath);
    const block=route==="/api/explain"?blocks.find(b=>b.id===blockId):undefined;
    if(route==="/api/explain"&&(!block||contentHash&&block.contentHash!==contentHash)){
      res.status(409).json({error:"代码块已变化，请刷新"});return;
    }
    try{
      const result=await insights.request({filePath,content:read.content,lang,blocks},block);
      res.json(result);
    }catch(error){res.status(422).json({error:String(error)});}
  });
}

// === Diff Review Endpoints ===

app.get("/api/diffs", (_req, res) => {
  res.json({
    diffs: diffEngine.getAllPendingDiffs(),
    summary: diffEngine.buildChangePlanSummary(),
  });
});

for (const action of ["accept", "reject"] as const) {
  app.post(`/api/diffs/${action}`, (req, res) => {
    const { filePath, diffId } = req.body;
    if (typeof filePath !== "string" || typeof diffId !== "string" || !diffId) {
      res.status(400).json({error: "filePath 和 diffId 必填；批量操作请显式提交 items"}); return;
    }
    try {
      const { allDiffs } = diffEngine.applyGroupDecision(action, [{filePath, diffId}]);
      const remaining = diffEngine.getPendingDiffsForFile(filePath);
      const summary = diffEngine.buildChangePlanSummary();
      broadcast("diff_updated", {filePath, diffs: remaining, allDiffs, summary});
      res.json({remaining, allDiffs, summary});
    } catch (error) { res.status(409).json({error: String(error)}); }
  });
}

app.post("/api/diffs/group-decision", (req, res) => {
  const { action, items } = req.body as {
    action: "accept" | "reject";
    items: Array<{ filePath: string; diffId: string }>;
  };
  if (!Array.isArray(items) || (action !== "accept" && action !== "reject")) {
    res.status(400).json({ error: "Invalid action or items" });
    return;
  }
  try {
  const { touchedFiles, allDiffs } = diffEngine.applyGroupDecision(action, items);
  const summary = diffEngine.buildChangePlanSummary();
  broadcast("diff_updated", { filePath: touchedFiles[0] ?? "", touchedFiles, allDiffs, summary });
  res.json({ ok: true, touchedFiles, allDiffs, summary });
  } catch (error) { res.status(409).json({error: String(error)}); }
});

// === Multi-Agent & API Bridge Endpoints ===

app.get("/api/antigravity/tasks", (_req, res) => {
  res.json({ tasks: bridge.getTasks(), tests: bridge.getTestResults() });
});

app.post("/api/tasks/:id/cancel",(req,res)=>{
  if(!z.string().regex(/^tsk-[a-f0-9]{8}$/).safeParse(req.params.id).success||!z.object({}).strict().safeParse(req.body).success){res.sendStatus(400);return;}
  if(!bridge.cancelCodex(req.params.id)){res.status(409).json({error:"任务已结束或无法取消"});return;}
  res.json({ok:true});
});

app.post("/api/chat",async(req,res)=>{
  const parsed=z.object({prompt:z.string().trim().min(1).max(20000)}).strict().safeParse(req.body);
  if(!parsed.success){res.status(400).json({error:"请填写项目问题或修改需求"});return;}
  try{res.json(await bridge.chat(parsed.data.prompt));}
  catch(error){res.status(422).json({error:String(error)});}
});

app.post("/api/antigravity/send", async (req, res) => {
  try {
    const input=taskInput.safeParse(req.body);
    if(!input.success){res.status(400).json({error:"任务输入无效"});return;}
    const task = await bridge.dispatchTask(input.data);
    res.json(task);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// Universal Patch Endpoint: ANY external agent (Antigravity, Codex, Claude, custom script/API)
// can POST proposed changes here to immediately display Cursor-style Red/Green Diff blocks!
const handleApplyPatch: express.RequestHandler = (req, res) => {
  try {
    const { filePath, newContent, reason, source = "antigravity" } = req.body as {
      filePath: string;
      newContent: string;
      reason?: string;
      source?: DiffSource;
    };
    if(!z.enum(["antigravity","codex","claude","llm-api","external"]).safeParse(source).success||typeof newContent!=="string"||reason!==undefined&&typeof reason!=="string"){
      res.status(400).json({error:"提案内容或来源无效"});return;
    }
    const diffs = diffEngine.applyProposedFileContent(
      filePath,
      newContent,
      reason || `${source} 提交了代码修改，请审阅版本映照。`,
      source
    );
    res.json({ ok: true, diffs });
  } catch (err) {
    res.status(400).json({ error: String(err) });
  }
};

app.post("/api/antigravity/apply-patch", handleApplyPatch);
app.post("/api/agent/apply-patch", handleApplyPatch);

app.post("/api/antigravity/test", async (req, res) => {
  try {
    const input=z.object({filePath:sourcePath,blockName:z.string().max(500).optional(),pythonOnce:z.string().min(1).max(4096).optional()}).strict().safeParse(req.body);
    if(!input.success){res.status(400).json({error:"测试参数无效"});return;}
    const {filePath,blockName,pythonOnce}=input.data;
    if(pythonOnce&&(!filePath.endsWith(".py")||!localRuntimes(scanner.projectRoot,bridge.getSettings()).some(r=>r.kind==="python"&&r.path===pythonOnce&&r.hasPytest))){
      res.status(400).json({error:"请重新选择已检测到 pytest 的 Python 环境"});return;
    }
    const result = await bridge.runBlockTest(filePath, blockName,false,pythonOnce);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

app.post("/api/run-file",async(req,res)=>{
  const parsed=z.object({filePath:sourcePath}).safeParse(req.body);
  if(!parsed.success){res.status(400).json({error:"运行路径无效"});return;}
  try{res.json(await bridge.runBlockTest(parsed.data.filePath,undefined,true));}
  catch(error){res.status(422).json({error:String(error)});}
});

app.get("/api/local-options",(_req,res)=>{
  res.json({...codexCatalog(),runtimes:localRuntimes(scanner.projectRoot,bridge.getSettings())});
});

app.get("/api/settings", (_req, res) => {
  const s = bridge.getSettings();
  res.json({
    ...s,
    antigravityToken:s.antigravityToken?"••••••••":"",
    llmApiKey: s.llmApiKey ? "••••••••" : "",
    hasLlmApiKey: Boolean(s.llmApiKey),
    hasAntigravityToken: Boolean(s.antigravityToken),
  });
});

app.post("/api/settings", (req, res) => {
  const parsed=z.object({
    agentProvider:z.enum(["auto","inbox","codex","claude","antigravity","llm-api"]),
    llmApiKey:z.string(),llmBaseUrl:z.string(),llmModel:z.string(),analysisPrompt:z.string(),insightInstructions:z.string().max(1600),
    antigravityToken:z.string(),antigravityAddress:z.string(),antigravityProjectId:z.string(),
    pythonPath:z.string().max(4096),nodePath:z.string().max(4096),codexEffort:z.union([z.literal(""),effortName]),codexModel:z.union([z.literal(""),modelName]),codexCommand:z.string(),claudeCommand:z.string(),
    defaultLanguage:language
  }).partial().safeParse(req.body);
  if(!parsed.success){res.status(400).json({error:"设置参数无效"});return;}
  const patch=parsed.data;
  if(patch.codexEffort!==undefined||patch.codexModel!==undefined){
    const selected=codexSelection({...bridge.getSettings(),...patch});
    if(patch.codexEffort&&!selected.efforts.includes(patch.codexEffort)){
      res.status(400).json({error:"当前模型不支持此思考程度，请刷新模型列表"});return;
    }
    if(patch.codexModel!==undefined&&patch.codexEffort===undefined)patch.codexEffort="";
  }
  if(patch.pythonPath||patch.nodePath){
    const runtimes=localRuntimes(scanner.projectRoot,bridge.getSettings());
    for(const kind of ["python","node"] as const){
      const value=kind==="python"?patch.pythonPath:patch.nodePath;
      if(value&&!runtimes.some(r=>r.kind===kind&&r.path===value)){
        res.status(400).json({error:"请重新选择本机已检测的运行环境"});return;
      }
    }
  }
  if(patch.antigravityToken==="••••••••")delete patch.antigravityToken;
  if (patch.llmApiKey === "••••••••") delete patch.llmApiKey;
  bridge.updateSettings(patch);
  broadcast("status", bridge.getStatus());
  res.json({ ok: true, status: bridge.getStatus() });
});

app.use("/api",(_req,res)=>{res.status(404).json({error:"未知接口"});});

// === Static Production Web App ===
// Always prefer built `dist/web` before `../web` so running via `tsx server/index.ts` never serves unbuilt dev HTML
const webDistFromRoot = path.resolve(process.cwd(), "dist/web");
const webDistSibling = path.resolve(currentDir, "../web");
const isBuiltHtml = (dir: string) => {
  const idx = path.join(dir, "index.html");
  if (!fs.existsSync(idx)) return false;
  return !fs.readFileSync(idx, "utf-8").includes("/src/main.tsx");
};
const staticDir = isBuiltHtml(webDistSibling)
  ? webDistSibling
  : isBuiltHtml(webDistFromRoot)
    ? webDistFromRoot
    : null;

if (staticDir) {
  app.use(express.static(staticDir));
  app.use((_req, res) => {
    res.sendFile(path.join(staticDir, "index.html"));
  });
}

server.listen(PORT, "127.0.0.1", () => {
  const address=server.address();
  const port=address&&typeof address!=="string"?address.port:PORT;
  const url = REQUIRE_TOKEN
    ? `http://127.0.0.1:${port}?token=${ACCESS_TOKEN}`
    : `http://127.0.0.1:${port}`;
  if(process.env.UNDERSTAND_OPEN_BROWSER==="1"){
    const windows=process.platform==="win32";
    const command=windows?"rundll32.exe":process.platform==="darwin"?"open":"xdg-open";
    const child=spawn(command,windows?["url.dll,FileProtocolHandler",url]:[url],{windowsHide:true,stdio:"ignore"});
    child.on("error",()=>console.warn("无法自动打开浏览器，请使用本地地址"));
    child.unref();
  }
  console.log(`\n🚀 Understand-IDE Server listening on ${url}`);
  console.log(`📂 Project Root: ${scanner.projectRoot}`);
  console.log(`💾 Data Dir:     ${scanner.dataDir}`);
  console.log(`🔗 Active Agent: ${bridge.getStatus().label} (${bridge.getStatus().mode})\n`);
});

process.on("SIGINT", () => {
  terminals.close();
  diffEngine.stopWatching();
  process.exit(0);
});

}
