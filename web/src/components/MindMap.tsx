import {RefreshMaps} from "./RefreshMaps";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Braces,
  ChevronRight,
  ChevronLeft,
  FileCode2,
  FolderOpen,
  FolderTree,
  Maximize,
  Minus,
  Plus,
  Network,
  Search,
  Sparkles,
} from "lucide-react";
import { useIdeStore } from "../store";
import type { CodeBlock, FileTreeNode } from "../types";

const kinds: Record<CodeBlock["kind"], string> = {
  imports: "导入",
  class: "类",
  function: "函数",
  method: "方法",
  type: "类型",
  config: "配置",
  section: "片段",
};
const icons = {
  file: FileCode2,
  dir: FolderOpen,
  block: Braces,
  in: ArrowDownLeft,
  out: ArrowUpRight,
};
type Leaf = {
  id: string;
  type: keyof typeof icons;
  name: string;
  hint: string;
  detail: string;
  tone: number;
  open: () => void;
  analyzed?: boolean;
};
const last = (path: string) => path.split("/").pop() ?? path;
const clamp = (n: number) => Math.min(2.5, Math.max(0.45, n));
const origin = { x: 0, y: 0, z: 1 };

function Branches({
  leaves,
  title,
  caption,
  folder,
  onOpen,
}: {
  leaves: Leaf[];
  title: string;
  caption: string;
  folder: boolean;
  onOpen: () => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [size, setSize] = useState({ w: 1080, h: 600 });
  const [view, setView] = useState(origin);
  const [focus, setFocus] = useState("");
  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) =>
      setSize({ w: entry.contentRect.width, h: entry.contentRect.height }),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const stacked = size.w < 630;
  const width = 1020,
    rows = Math.max(1, Math.ceil(leaves.length / 2)),
    pitch = rows < 4 ? 145 : 106;
  const height = Math.max(360, rows * pitch + 24);
  const fit = Math.min(1.22, (size.w - 24) / width, (size.h - 60) / height);
  const scale = Math.max(0.63, fit) * view.z;
  const zoom = (factor: number, x = 0, y = 0) =>
    setView((old) => {
      const z = clamp(old.z * factor);
      return {
        z,
        x: x - ((x - old.x) * z) / old.z,
        y: y - ((y - old.y) * z) / old.z,
      };
    });
  const positions = leaves.map((leaf, i) => {
    const side = i % 2 === 0 ? 1 : -1;
    const count = side === 1 ? rows : leaves.length - rows;
    const offset = Math.floor(i / 2) - (count - 1) / 2;
    const x = width / 2 + side * (374 - Math.min(50, Math.abs(offset) * 22));
    const y = height / 2 + offset * pitch;
    const start = width / 2 + side * 94,
      end = x - side * 121;
    const curve = `M${start} ${height / 2} C${start + side * 90} ${height / 2}, ${end - side * 84} ${y}, ${end} ${y}`;
    return { leaf, x, y, curve, end, side };
  });
  return (
    <div
      ref={frame}
      className="map-frame"
      data-stack={stacked}
      onPointerDown={(e) => {
        if (
          stacked ||
          e.button !== 0 ||
          (e.target as Element).closest("button")
        )
          return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX - view.x, y: e.clientY - view.y };
      }}
      onPointerMove={(e) => {
        if (drag.current)
          setView({
            ...view,
            x: e.clientX - drag.current.x,
            y: e.clientY - drag.current.y,
          });
      }}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
      onWheel={(e) => {
        if (stacked) return;
        const rect = e.currentTarget.getBoundingClientRect();
        zoom(
          Math.exp(-e.deltaY * 0.0012),
          e.clientX - rect.left - size.w / 2,
          e.clientY - rect.top - size.h / 2 + 14,
        );
      }}
    >
      <div
        className="map-world"
        style={
          stacked
            ? {}
            : {
                width,
                height,
                transform: `translate(-50%,-50%) translate(${view.x}px,${view.y}px) scale(${scale})`,
              }
        }
      >
        {!stacked && (
          <svg
            width={width}
            height={height}
            aria-hidden="true"
            className="map-lines"
          >
            {[147, 193, 249].map((r) => (
              <circle
                key={r}
                cx={width / 2}
                cy={height / 2}
                r={r}
                className="orbit-ring"
              />
            ))}
            {positions.map(({ leaf, curve, end, y }) => (
              <g
                key={leaf.id}
                style={{ color: `var(--branch-${leaf.tone})` }}
                opacity={!focus || leaf.id === focus ? 1 : 0.2}
              >
                <path
                  d={curve}
                  stroke="currentColor"
                  strokeWidth={focus === leaf.id ? 3 : 1.6}
                  opacity={0.85}
                  fill="none"
                />
                <path
                  className="signal"
                  d={curve}
                  pathLength={100}
                  stroke="currentColor"
                  strokeLinecap="round"
                  fill="none"
                  style={{ animationDelay: -y / 100 + "s" }}
                />
                <circle cx={end} cy={y} r="4.5" fill="currentColor" />
              </g>
            ))}
          </svg>
        )}
        <button
          className="map-core"
          onClick={onOpen}
          title={folder ? "返回上一级" : "阅读源码"}
        >
          {folder ? <FolderTree /> : <Network />}
          <strong>{title}</strong>
          <span>{caption}</span>
        </button>
        {positions.map(({ leaf, x, y }, index) => {
          const Icon = icons[leaf.type];
          return (
            <button
              key={leaf.id}
              className="map-node"
              title={[leaf.name, leaf.detail].join("\n")}
              style={
                {
                  left: x,
                  top: y,
                  "--tone": `var(--branch-${leaf.tone})`,
                } as CSSProperties
              }
              onPointerEnter={() => setFocus(leaf.id)}
              onPointerLeave={() => setFocus("")}
              onFocus={() => setFocus(leaf.id)}
              onBlur={() => setFocus("")}
              onClick={leaf.open}
            >
              <div>
                <Icon size={14} />
                {leaf.hint}
                {leaf.analyzed && <Sparkles size={12} />}
                <small>{String(index + 1).padStart(2, "0")}</small>
              </div>
              <strong>{leaf.name}</strong>
              <span>{leaf.detail}</span>
            </button>
          );
        })}
      </div>
      {!stacked && (
        <div className="map-controls">
          <button aria-label="缩小" onClick={() => zoom(0.85)}>
            <Minus />
          </button>
          <span>{Math.round(scale * 100)}%</span>
          <button aria-label="放大" onClick={() => zoom(1.18)}>
            <Plus />
          </button>
          <button aria-label="重置视图" onClick={() => setView(origin)}>
            <Maximize />
          </button>
        </div>
      )}
    </div>
  );
}

export function MindMap() {
  const {
    tree,
    activeFile: file,
    overview,
    mapFolder,
    showMap,
    setViewMode,
    setActiveBlockId,
    status,
    language,
    loadingFile,
  } = useIdeStore();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const folder = mapFolder !== null;
  const path = mapFolder ?? file?.path ?? "";
  const parts = path.split("/").filter(Boolean);
  const project = status?.projectName ?? "项目";
  const title = last(path) || project;
  useEffect(() => {
    setPage(0);
    setQuery("");
  }, [path, folder]);
  const read = (block?: CodeBlock) => {
    setViewMode("blocks");
    if (block) {
      setActiveBlockId(block.id);
      requestAnimationFrame(() =>
        document
          .getElementById("block-row-" + block.id)
          ?.scrollIntoView({ block: "center" }),
      );
    }
  };
  const up = () =>
    path
      ? showMap(parts.slice(0, -1).join("/"), true)
      : setViewMode("framework");
  let leaves: Leaf[] = [];
  let caption = "";
  if (folder) {
    let nodes: FileTreeNode[] = tree;
    for (const part of parts)
      nodes =
        nodes.find((n) => n.name === part && n.type === "dir")?.children ?? [];
    leaves = nodes.map((n, i) => ({
      id: n.path,
      type: n.type,
      name: n.name,
      hint:
        n.type === "dir"
          ? "目录 · " + (n.children?.length ?? 0) + " 项"
          : n.language + " · " + (n.lineCount ?? 0) + " 行",
      detail:
        [overview?.featureLabels?.[n.path],n.meaning[language] || n.meaning.zh || n.exports?.join(" · ") || n.path].filter(Boolean).join(" · "),
      tone: n.type === "dir" ? 1 : i % 5,
      open: () => showMap(n.path, n.type === "dir"),
    }));
    const dirs = nodes.filter((n) => n.type === "dir").length;
    caption = dirs + " 个目录 · " + (nodes.length - dirs) + " 个文件";
  } else if (file && !loadingFile) {
    leaves = file.blocks.map((b, i) => ({
      id: "block:" + b.id,
      type: "block",
      name: b.name,
      hint:
        (kinds[b.kind] ?? "代码块") + " · L" + b.startLine + "–" + b.endLine,
      detail:
        file.explanations[b.id]?.summary ||
        b.signature ||
        b.code.trim().split("\n")[0],
      analyzed: !!file.explanations[b.id],
      tone: i % 5,
      open: () => read(b),
    }));
    const linked = new Set<string>();
    for (const edge of overview?.graph?.edges ?? []) {
      const out = edge.from === path;
      if (!out && edge.to !== path) continue;
      const target = out ? edge.to : edge.from;
      const id = (out ? "out:" : "in:") + target;
      if (linked.has(id) || target === path) continue;
      linked.add(id);
      leaves.push({
        id,
        type: out ? "out" : "in",
        name: last(target),
        hint: out ? "依赖文件" : "被引用",
        detail: target,
        tone: out ? 2 : 3,
        open: () => showMap(target, false),
      });
    }
    caption = [overview?.featureLabels?.[file.path],file.blocks.length + " 个代码块 · " + file.lineCount + " 行"].filter(Boolean).join(" · ");
  }
  const matches = leaves.filter((l) =>
    (l.name + " " + l.detail + " " + l.hint)
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const pages = Math.max(1, Math.ceil(matches.length / 12));
  const current = Math.min(page, pages - 1);
  return (
    <section
      className="mind-map"
      aria-label={folder ? "目录思维图" : "文件思维图"}
    >
      <header className="map-heading">
        <nav aria-label="思维图路径">
          <button onClick={() => showMap("", true)}>
            <FolderTree size={16} /> {project}
          </button>
          {parts.map((part, i) => (
            <span key={i}>
              <ChevronRight size={12} />
              {i === parts.length - 1 ? (
                <b>{part}</b>
              ) : (
                <button
                  onClick={() => showMap(parts.slice(0, i + 1).join("/"), true)}
                >
                  {part}
                </button>
              )}
            </span>
          ))}
        </nav>
        <label>
          <Search size={14} />
          <input
            aria-label="查找节点"
            value={query}
            placeholder="查找节点"
            onChange={(e) => {
              setPage(0);
              setQuery(e.target.value);
            }}
          />
        </label>
        {pages > 1 && (
          <div>
            <button
              aria-label="上一页"
              disabled={!current}
              onClick={() => setPage(current - 1)}
            >
              <ChevronLeft />
            </button>
            {current + 1}/{pages}
            <button
              aria-label="下一页"
              disabled={current + 1 === pages}
              onClick={() => setPage(current + 1)}
            >
              <ChevronRight />
            </button>
          </div>
        )}
        <RefreshMaps/>
        <button onClick={folder ? up : () => read()}>
          {folder ? (path ? "上级目录" : "项目框架") : "阅读源码"}
          <ArrowUpRight size={14} />
        </button>
      </header>
      {!folder && (loadingFile || !file) ? (
        <p className="m-auto">正在读取文件结构…</p>
      ) : !matches.length ? (
        <p className="m-auto">
          {query ? "没有匹配的节点" : "此处没有可展示的节点"}
        </p>
      ) : (
        <Branches
          key={path + current + folder}
          leaves={matches.slice(current * 12, current * 12 + 12)}
          title={title}
          caption={caption}
          folder={folder}
          onOpen={folder ? up : () => read()}
        />
      )}
    </section>
  );
}
