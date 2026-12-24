import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { z } from "zod";
import type { AppSettings } from "./types.js";

const win = process.platform === "win32";
const executable = (name: string) => (win ? name + ".exe" : name);
const isFile = (file: string) => {
  try {
    if (!path.isAbsolute(file) || !fs.statSync(file).isFile()) return false;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
};
const safeText = (file: string) => {
  try {
    const stat = fs.statSync(file);
    if (stat.isFile() && stat.size < 4 * 1024 * 1024)
      return fs.readFileSync(file, "utf8");
  } catch {
    /* Optional host configuration. */
  }
  return "";
};
export const modelName = z
  .string()
  .max(128)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/);
export const effortName = z.string().regex(/^[a-z][a-z0-9_-]{0,30}$/);
export function codexCatalog(
  home = process.env.CODEX_HOME || path.join(os.homedir(), ".codex"),
) {
  const config =
    safeText(path.join(home, "config.toml")).split(/^\s*\[/m)[0] ?? "";
  const defaultEffort = effortName.safeParse(
    config.match(/^\s*model_reasoning_effort\s*=\s*["']([^"']+)["']/m)?.[1],
  ).data;
  const configured = config.match(/^\s*model\s*=\s*["']([^"']+)["']/m)?.[1];
  const defaultModel = modelName.safeParse(configured).data || "";
  const models = new Map<
    string,
    { id: string; name: string; efforts?: string[]; defaultEffort?: string }
  >();
  for (const filename of [
    "models_cache.json",
    "models_cache.codex_work_desktop.json",
    "models.json",
  ]) {
    try {
      const list = z
        .object({ models: z.array(z.unknown()) })
        .parse(JSON.parse(safeText(path.join(home, filename))));
      for (const entry of list.models) {
        const m = z
          .object({
            slug: modelName,
            display_name: z.string().optional(),
            visibility: z.string().optional(),
            hidden: z.boolean().optional(),
            supported_reasoning_levels: z.array(z.unknown()).nullish(),
            default_reasoning_level: z.string().nullish(),
          })
          .safeParse(entry).data;
        if (m && !m.hidden && (!m.visibility || m.visibility === "list")) {
          const efforts = [
            ...new Set(
              (m.supported_reasoning_levels || []).flatMap((e) => {
                const value = effortName.safeParse(
                  typeof e === "string"
                    ? e
                    : z.object({ effort: z.string() }).safeParse(e).data
                        ?.effort,
                ).data;
                return value ? [value] : [];
              }),
            ),
          ];
          models.set(m.slug, {
            id: m.slug,
            name: m.display_name || m.slug,
            ...(efforts.length
              ? {
                  efforts,
                  defaultEffort: efforts.find(
                    (x) => x === m.default_reasoning_level,
                  ),
                }
              : {}),
          });
        }
      }
    } catch {
      continue;
    }
    if (models.size) break;
  }
  return {
    defaultModel,
    ...(defaultEffort ? { defaultEffort } : {}),
    models: [...models.values()],
  };
}

export function codexSelection(
  settings: Partial<AppSettings>,
  catalog = codexCatalog(),
) {
  const model = settings.codexModel || catalog.defaultModel || undefined;
  const selected = catalog.models.find((m) => m.id === model);
  const efforts = selected?.efforts ?? [];
  const effort = [
    settings.codexEffort,
    catalog.defaultEffort,
    selected?.defaultEffort,
  ].find((e) => !!e && efforts.includes(e));
  return { model, effort, efforts };
}

export type Runtime = {
  path: string;
  name: string;
  kind: "python" | "node";
  isDefault?: boolean;
  hasPytest?: boolean;
};
// Resolve the same executable for the settings label, direct runs and test discovery.
export function defaultPython() {
  const configured = process.env.UNDERSTAND_PYTHON;
  if (configured && path.isAbsolute(configured)) return configured;
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    if (!path.isAbsolute(dir) || /\\Microsoft\\WindowsApps(?:\\|$)/i.test(dir))
      continue;
    const names = configured
      ? [configured]
      : win
        ? ["python"]
        : ["python3", "python"];
    for (const name of names) {
      const file = path.join(
        dir,
        win && !name.toLowerCase().endsWith(".exe") ? executable(name) : name,
      );
      if (isFile(file)) return file;
    }
  }
  return configured || "python";
}
function pytestInstalled(prefix: string) {
  // Metadata only. Do not import packages just to fill in a settings menu.
  try {
    const lib = path.join(prefix, win ? "Lib" : "lib");
    const roots = win
      ? [lib]
      : fs
          .readdirSync(lib)
          .filter((n) => /^python3\.\d+$/.test(n))
          .map((n) => path.join(lib, n));
    return roots.some((dir) =>
      ["site-packages", "dist-packages"].some((folder) =>
        fs.existsSync(path.join(dir, folder, "pytest", "__main__.py")),
      ),
    );
  } catch {
    return false;
  }
}
// Discovery only inspects paths and metadata. Never execute a project interpreter on page load.
export function localRuntimes(
  root: string,
  settings: Partial<AppSettings> = {},
) {
  const result = new Map<string, Runtime>();
  const python = defaultPython();
  function add(
    kind: Runtime["kind"],
    file: string | undefined,
    source: string,
  ) {
    if (!file || /\\Microsoft\\WindowsApps\\/i.test(file) || !isFile(file))
      return;
    const key = win ? file.toLowerCase() : file;
    if (result.has(key)) return;
    const parent = path.dirname(file);
    const prefix = /^(?:Scripts|bin)$/i.test(path.basename(parent))
      ? path.dirname(parent)
      : parent;
    let version = "";
    if (kind === "python") {
      const venv = safeText(path.join(prefix, "pyvenv.cfg")).match(
        /^version(?:_info)?\s*=\s*(\d+\.\d+(?:\.\d+)?)/im,
      );
      version = venv?.[1] || "";
      try {
        const conda = fs
          .readdirSync(path.join(prefix, "conda-meta"))
          .find((n) => /^python-\d+\.\d+\.\d+-/.test(n));
        if (conda) {
          version = conda.split("-")[1];
          source = "Conda · " + path.basename(prefix);
        }
      } catch {
        /* Not a Conda environment. */
      }
    } else if (file === process.execPath) version = process.versions.node;
    else if (source.startsWith("系统"))
      source =
        path.basename(parent) === "bin"
          ? path.basename(prefix) + "/bin"
          : path.basename(parent);
    const name = [kind === "node" ? "Node.js" : "Python", version, "·", source]
      .filter(Boolean)
      .join(" ");
    const preferred = kind === "node" ? process.execPath : python;
    result.set(key, {
      name,
      path: file,
      kind,
      ...(kind === "python" ? { hasPytest: pytestInstalled(prefix) } : {}),
      isDefault:
        path.isAbsolute(preferred) && path.relative(preferred, file) === "",
    });
  }
  add("node", process.execPath, "工作台");
  for (const name of [".venv", "venv", "env"]) {
    add(
      "python",
      path.join(root, name, win ? "Scripts" : "bin", executable("python")),
      "项目 " + name,
    );
  }
  for (const home of [process.env.VIRTUAL_ENV, process.env.CONDA_PREFIX]) {
    if (home) {
      add(
        "python",
        path.join(home, win ? "Scripts" : "bin", executable("python")),
        "当前环境",
      );
      if (win) add("python", path.join(home, "python.exe"), "当前环境");
    }
  }
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    for (const name of win ? ["python"] : ["python3", "python"])
      add(
        "python",
        path.join(dir, executable(name)),
        "系统 · " + path.basename(dir),
      );
    add(
      "node",
      path.join(dir, executable("node")),
      "系统 · " + path.basename(dir),
    );
  }
  for (const prefix of safeText(
    path.join(os.homedir(), ".conda", "environments.txt"),
  )
    .split(/\r?\n/)
    .slice(0, 120)) {
    if (path.isAbsolute(prefix.trim()))
      add(
        "python",
        path.join(prefix.trim(), win ? "python.exe" : "bin/python"),
        "Conda · " + path.basename(prefix),
      );
  }
  add("python", python, "环境变量");
  add("python", settings.pythonPath, "已配置");
  add("node", settings.nodePath, "已配置");
  return [...result.values()];
}

export function executionEnv(root: string, command: string) {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (
      /^(?:PATHEXT|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR|COMSPEC|LANG|LC_ALL)$/i.test(
        key,
      )
    )
      env[key] = value;
  }
  const bin = path.dirname(command);
  const prefixes = path.isAbsolute(command) ? [bin] : [];
  if (path.isAbsolute(command) && fs.existsSync(path.join(bin, "conda-meta"))) {
    env.CONDA_PREFIX = bin;
    if (win)
      prefixes.push(
        path.join(bin, "Library", "bin"),
        path.join(bin, "Scripts"),
      );
  }
  if (
    path.isAbsolute(command) &&
    fs.existsSync(path.join(bin, "..", "pyvenv.cfg"))
  )
    env.VIRTUAL_ENV = path.dirname(bin);
  return {
    ...env,
    PATH: [...prefixes, process.env.PATH].filter(Boolean).join(path.delimiter),
    PYTHONDONTWRITEBYTECODE: "1",
    PYTHONIOENCODING: "utf-8",
    HOME: root,
    USERPROFILE: root,
    GIT_CEILING_DIRECTORIES: path.dirname(root),
  };
}
