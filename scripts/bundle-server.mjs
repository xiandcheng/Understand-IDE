import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

function findEsbuildBin() {
  const direct = path.join(
    repoRoot,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "esbuild.cmd" : "esbuild"
  );
  if (fs.existsSync(direct)) return direct;

  // Locate esbuild installed inside pnpm store (brought in by vite/tsx)
  const pnpmDir = path.join(repoRoot, "node_modules", ".pnpm");
  if (fs.existsSync(pnpmDir)) {
    const entries = fs.readdirSync(pnpmDir).filter((d) => d.startsWith("esbuild@"));
    for (const dir of entries) {
      const bin = path.join(
        pnpmDir,
        dir,
        "node_modules",
        "esbuild",
        "bin",
        "esbuild"
      );
      if (fs.existsSync(bin)) return bin;
    }
  }
  return "esbuild";
}

const outFile = path.join(repoRoot, "dist", "server", "bundle.cjs");
fs.mkdirSync(path.dirname(outFile), { recursive: true });

const esbuildBin = findEsbuildBin();
const esbuildArgs = [
  path.join(repoRoot, "server", "index.ts"),
  "--bundle",
  "--platform=node",
  "--target=node20",
  "--format=cjs",
  "--define:import.meta.url=__bundleUrl",
  "--banner:js=const __bundleUrl=require(\x27node:url\x27).pathToFileURL(__filename).href;",
  "--minify",
  "--external:fsevents",
  "--external:bufferutil",
  "--external:utf-8-validate",
  `--outfile=${outFile}`,
];

console.log("📦 Bundling standalone zero-node_modules server...");
const res = spawnSync(
  esbuildBin.endsWith(".cmd") || esbuildBin === "esbuild" ? esbuildBin : process.execPath,
  esbuildBin.endsWith(".cmd") || esbuildBin === "esbuild" ? esbuildArgs : [esbuildBin, ...esbuildArgs],
  {
    cwd: repoRoot,
    stdio: "inherit",
    shell: process.platform === "win32" && esbuildBin.endsWith(".cmd"),
  }
);

if (res.status !== 0) {
  console.error("Failed to bundle standalone server.");
  process.exit(res.status ?? 1);
}

const stat = fs.statSync(outFile);
console.log(`✓ Standalone server bundled: dist/server/bundle.cjs (${(stat.size / 1024).toFixed(1)} KB)`);

// Keep native PTY libraries and its helper process together, outside node_modules.
const ptySource=fs.realpathSync(path.join(repoRoot,"node_modules/node-pty"));
const vendor=path.join(path.dirname(outFile),"vendor/node-pty");
fs.mkdirSync(vendor,{recursive:true});
for(const name of ["package.json","LICENSE","lib"]){
  fs.cpSync(path.join(ptySource,name),path.join(vendor,name),{recursive:true,filter:p=>!p.endsWith(".map")&&!p.endsWith(".test.js")});
}
for(const target of ["prebuilds/win32-x64","prebuilds/win32-arm64","prebuilds/darwin-arm64","prebuilds/darwin-x64","build/Release"]){
  const from=path.join(ptySource,target);
  if (!fs.existsSync(from)) continue;
  fs.cpSync(from, path.join(vendor, target), {
    recursive: true,
    filter(source, destination) {
      if (fs.statSync(source).isDirectory()) return true;
      if (!/\.(node|dll|exe)$|spawn-helper$/.test(source)) return false;
      // Windows locks loaded native modules even after the terminal tab closes.
      // Skip only identical binaries. An upgrade must still replace the file or fail.
      return !fs.existsSync(destination) ||
        !fs.readFileSync(source).equals(fs.readFileSync(destination));
    },
  });
}
for(const [name,label] of [["xterm","xterm"],["addon-fit","addon-fit"]]){
  fs.copyFileSync(path.join(repoRoot,"node_modules/@xterm",name,"LICENSE"),path.join(vendor,"LICENSE-"+label));
}

// Also assemble a completely self-contained `dist/standalone/` folder with ZERO node_modules
const standaloneDir = path.join(repoRoot, "dist", "standalone");
if (path.dirname(standaloneDir) !== path.join(repoRoot, "dist")) throw new Error("Unsafe output directory");
if(fs.existsSync(standaloneDir)){
  if(fs.realpathSync(standaloneDir)!==path.join(fs.realpathSync(repoRoot),"dist","standalone"))throw new Error("Unexpected output path");
  if([".ua",".understand-anything",".git"].some(name=>fs.existsSync(path.join(standaloneDir,name))))throw new Error("Found user data in release directory");
}
fs.rmSync(standaloneDir, { recursive: true, force: true });
fs.mkdirSync(path.join(standaloneDir, "bin"), { recursive: true });
fs.mkdirSync(path.join(standaloneDir, "dist", "server"), { recursive: true });

fs.copyFileSync(path.join(repoRoot, "bin", "launch.mjs"), path.join(standaloneDir, "bin", "launch.mjs"));
fs.copyFileSync(outFile, path.join(standaloneDir, "dist", "server", "bundle.cjs"));
fs.copyFileSync(path.join(repoRoot,"bin","understand-ide.mjs"),path.join(standaloneDir,"bin","understand-ide.mjs"));

const copyDirIfExists = (src, dest) => {
  if (fs.existsSync(src)) {
    fs.cpSync(src, dest, { recursive: true });
  }
};

copyDirIfExists(vendor,path.join(standaloneDir,"dist","server","vendor","node-pty"));
copyDirIfExists(path.join(repoRoot, "dist", "web"), path.join(standaloneDir, "dist", "web"));
for(const name of ["scripts/install-codex.ps1","scripts/install-codex.sh","README.md", "AGENTS.md", ".antigravity-plugin/plugin.json", ".codex/skills/understand-ide/SKILL.md", "skills/understand-ide/SKILL.md", "docs/AGENT_INTEGRATION.md", "docs/ARCHITECTURE.md", "docs/CODE_REVIEW.md", "docs/DEVELOPMENT_PLAN.md", "docs/HANDOVER.md", "docs/OPEN_SOURCE_REFERENCES.md", "docs/PROJECT_OVERVIEW.md", "docs/RELEASE.md", "docs/TEST_REPORT.md", "prompts/agent-workspace.md", "prompts/chunk-and-explain.md", "prompts/project-meanings.md"]){
  const dest=path.join(standaloneDir,name);
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.copyFileSync(path.join(repoRoot,name),dest);
}

// Minimal dependency-free package.json so standalone folder can be linked globally or copied anywhere
const minimalPkg = {
  name: "understand-ide",
  version: JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8")).version,
  files: ["bin", "dist", "prompts", "skills", "docs", "AGENTS.md", "README.md", ".codex/skills/understand-ide/SKILL.md", "scripts/install-codex.*"],
  engines:{node:">=20.9"},
  description: "Local code maps, selective analysis and isolated review",
  type: "module",
  bin: {
    "understand-ide": "./bin/understand-ide.mjs",
  },
  scripts: {
    start: "node bin/launch.mjs",
  },
};
fs.writeFileSync(path.join(standaloneDir, "package.json"), JSON.stringify(minimalPkg, null, 2), "utf-8");

console.log(`✓ Zero-node_modules portable package ready at: dist/standalone/`);
