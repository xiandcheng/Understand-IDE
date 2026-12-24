#!/usr/bin/env node
import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath,pathToFileURL } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const args = process.argv.slice(2);
if(process.argv.includes("--help")){
  console.log("Understand-IDE [项目路径] [--port 4178] [--token] [--open | --no-open]");
  process.exit(0);
}
if(process.argv.includes("--version")){
  console.log(JSON.parse(fs.readFileSync(path.join(repoRoot,"package.json"),"utf8")).version);
  process.exit(0);
}
if(process.argv.includes("--open"))process.env.UNDERSTAND_OPEN_BROWSER="1";
if(process.argv.includes("--no-open"))process.env.UNDERSTAND_OPEN_BROWSER="0";
let targetDir = process.env.PROJECT_DIR || process.env.GRAPH_DIR || process.cwd();
let port = process.env.PORT || "4178";
let requireToken = process.env.UNDERSTAND_REQUIRE_TOKEN || "0";

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--port" && args[i + 1]) {
    port = args[++i];
  } else if (a === "--token") {
    requireToken = "1";
  } else if (!a.startsWith("-")) {
    targetDir = path.resolve(a);
  }
}

if(!/^\d+$/.test(port)||Number(port)>65535){console.error("端口无效");process.exit(1);}
if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
  console.error(`Error: Project directory not found: ${targetDir}`);
  process.exit(1);
}

// Priority 1: Zero-node_modules single-file bundle (`dist/server/bundle.cjs`)
const bundledServer = path.join(repoRoot, "dist", "server", "bundle.cjs");
// Priority 2: Standard compiled ESM server (`dist/server/index.js`)
const compiledServer = path.join(repoRoot, "dist", "server", "index.js");

const env = {
  ...process.env,
  PROJECT_DIR: targetDir,
  PORT: port,
  UNDERSTAND_REQUIRE_TOKEN: requireToken,
};

let child;
if (fs.existsSync(bundledServer)) {
  Object.assign(process.env,env);
  process.argv=[process.execPath,bundledServer,targetDir];
  await import(pathToFileURL(bundledServer).href);
} else if (fs.existsSync(compiledServer)) {
  child = spawn(process.execPath, [compiledServer, targetDir], {
    cwd: repoRoot,
    env,
    stdio: "inherit",
  });
} else {
  child = spawn(process.execPath, ["--import","tsx",path.join(repoRoot, "server", "index.ts"), targetDir], {
    cwd:repoRoot,env,stdio:"inherit",shell:false,
  });
}

child?.on("exit", (code) => process.exit(code ?? 0));
