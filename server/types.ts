export type LangCode = "zh" | "en" | "ja" | "bilingual";
export type PersonaMode = "beginner" | "developer" | "architect";
export type AgentProvider = "auto" | "antigravity" | "codex" | "claude" | "llm-api" | "inbox";
export type DiffSource = "antigravity" | "codex" | "claude" | "llm-api" | "external";

export interface FileTreeNode {
  id: string;
  name: string;
  path: string;
  type: "dir" | "file";
  language: string;
  meaning: Record<string, string>;
  detail?: string;
  sizeBytes?: number;
  lineCount?: number;
  exports?: string[];
  imports?: string[];
  hasPendingDiff?: boolean;
  pendingDiffCount?: number;
  status?: "clean" | "modified" | "added";
  hasAiAnalysis?: boolean;
  children?: FileTreeNode[];
}

export interface ParamFlowItem {
  name: string;
  type: string;
  source: string;
  usage: string;
}

export interface OutputFlowDetail {
  returnType: string;
  description: string;
  destination: string;
  sideEffects: string[];
}

export interface CodeBlock {
  parentBlockId?:string;
  id: string;
  kind: "imports" | "class" | "function" | "method" | "type" | "config" | "section";
  name: string;
  signature: string;
  startLine: number;
  endLine: number;
  code: string;
  contentHash: string;
  tags: string[];
  calls: string[];
  accentColor: string;
  chunkSource?: "ai-dynamic" | "structural";
}

export interface BlockExplanation {
  agent?:string;
  blockId: string;
  contentHash: string;
  language: LangCode;
  persona: PersonaMode;
  title: string;
  summary: string;
  bullets: string[];
  paramFlow: ParamFlowItem[];
  steps: string[];
  outputFlow: OutputFlowDetail;
  notes?: string[];
  inputs?: string;
  outputs?: string;
  sideEffects?: string[];
  changeSummary?: string;
  stale?: boolean;
  generatedBy: "heuristic" | "llm" | "antigravity" | "graph-import";
}

export interface DynamicFileAnalysis {
  analysisAgent?: "codex" | "claude" | "antigravity" | "llm-api";
  analysisModel?: string;
  analysisVersion?:string;
  filePath: string;
  fileHash: string;
  language: LangCode;
  persona: PersonaMode;
  generatedBy: "llm" | "antigravity" | "heuristic";
  updatedAt: string;
  fileMeaning?: Record<string, string>;
  blocks: Array<{
    id: string;
    contentHash?: string;
    kind: CodeBlock["kind"];
    name: string;
    startLine: number;
    endLine: number;
    tags: string[];
    explanation: {
      title: string;
      summary: string;
      paramFlow: ParamFlowItem[];
      steps: string[];
      outputFlow: OutputFlowDetail;
      notes?: string[];
    };
  }>;
}

export interface DiffLine {
  type: "context" | "add" | "remove";
  content: string;
  oldLine?: number;
  newLine?: number;
}

export interface PendingBlockDiff {
  mode: "proposal" | "external-written";
  id: string;
  filePath: string;
  blockId?: string;
  blockName: string;
  startLine: number;
  endLine: number;
  oldStartLine: number;
  oldEndLine: number;
  oldCode: string;
  newCode: string;
  lines: DiffLine[];
  summary: string;
  reason?: string;
  source: DiffSource;
  createdAt: string;
  additions: number;
  deletions: number;
}

export interface FeatureChangeGroup {
  id: string;
  title: string;
  rationale: string;
  source: DiffSource;
  files: string[];
  highlights: string[];
  items: Array<{ filePath: string; diffId: string; blockName: string; additions: number; deletions: number }>;
  hunkCount: number;
  additions: number;
  deletions: number;
}

export interface ChangePlanSummary {
  overallRationale: string;
  totalFeatures: number;
  totalFiles: number;
  totalHunks: number;
  totalAdditions: number;
  totalDeletions: number;
  groups: FeatureChangeGroup[];
}

export interface ArchitectureLayer {
  id: string;
  name: string;
  role: string;
  color: string;
  directories: string[];
  entryFiles: Array<{ path: string; label: string }>;
}

export interface ArchitectureFlow {
  id: string;
  title: string;
  steps: string[];
  keyFiles: string[];
}

export interface OverviewGraphNode {
  id: string;
  path: string;
  name: string;
  layerId: string;
  meaning: string;
  language: string;
  lineCount: number;
  exports: string[];
  hasPendingDiff: boolean;
}

export interface OverviewGraphEdge {
  from: string;
  to: string;
  label: string;
}

export interface ProjectOverview {
  knowledgeFlows?:(ArchitectureFlow & {lang:LangCode;folder:string;mode:string})[];
  pendingPaths?:string[];
  syncedAt?:string;
  featureLabels?:Record<string,string>;
  projectName: string;
  layers: ArchitectureLayer[];
  flows: ArchitectureFlow[];
  graph?: {
    nodes: OverviewGraphNode[];
    edges: OverviewGraphEdge[];
  };
  generatedBy: "structural" | "ai";
}

export interface FileDetailPayload {
  insightError?:string;
  pendingInsights?:Record<string,string>;
  fileIdea?:{title:string;summary:string;steps:string[];notes?:string[];agent:string};
  analysisSource?:string;
  analysisStatus: "valid" | "unavailable";
  path: string;
  name: string;
  language: string;
  content: string;
  lineCount: number;
  sizeBytes: number;
  meaning: Record<string, string>;
  chunkSource: "ai-dynamic" | "structural";
  blocks: CodeBlock[];
  explanations: Record<string, BlockExplanation>;
  pendingDiffs: PendingBlockDiff[];
}

export interface AntigravityTask {
  codexThreadId?:string;
  progress?:string;
  preview?:string;
  codexProjectId?:string;
  codexParentId?:string;
  codexModel?:string;
  codexEffort?:string;
  topic?:string;
  changedPaths?:string[];
  reviewState?:"accepted"|"rejected";
  autoRouted?:boolean;
  branchFolder?: string;
  parentConversationId?: string;
  workspaceId?: string;
  id: string;
  kind: "modify" | "test" | "ask" | "optimize" | "explain" | "analyze" | "command";
  prompt: string;
  filePath?: string;
  blockId?: string;
  blockName?: string;
  startLine?: number;
  endLine?: number;
  status: "queued" | "running" | "done" | "error" | "cancelled";
  mode: "conversation-api" | "codex" | "claude" | "llm-api" | "inbox";
  conversationId?: string;
  responseText?: string;
  createdAt: string;
  finishedAt?: string;
}

export interface TestRunResult {
  workspaceId?: string;
  testType: "run" | "readability" | "syntax" | "unit";
  targetVersion: string;
  status: "passed" | "failed" | "timeout" | "environment-missing" | "no-tests" | "unsupported" | "stale" | "cancelled";
  id: string;
  filePath: string;
  blockName?: string;
  command: string;
  passed: boolean;
  exitCode: number;
  durationMs: number;
  output: string;
  createdAt: string;
}

export interface BridgeStatus {
  connected: boolean;
  mode: "conversation-api" | "codex" | "claude" | "llm-api" | "inbox";
  activeProvider: AgentProvider;
  availableProviders: {
    antigravity: boolean;
    codex: boolean;
    claude: boolean;
    llmApi: boolean;
  };
  label: string;
  projectRoot: string;
  projectName: string;
  gitBranch: string;
  dataDir: string;
  hasLegacyGraph: boolean;
}

export interface AppSettings {
  agentProvider: AgentProvider;
  codexCommand: string;
  claudeCommand: string;
  llmBaseUrl: string;
  llmApiKey: string;
  llmModel: string;
  antigravityAddress: string;
  antigravityToken: string;
  antigravityProjectId: string;
  defaultLanguage: LangCode;
  defaultPersona: PersonaMode;
  analysisPrompt?: string;
  insightInstructions?:string;
  pythonPath?:string;
  codexModel?:string;
  codexEffort?:string;
  nodePath?:string;
}
