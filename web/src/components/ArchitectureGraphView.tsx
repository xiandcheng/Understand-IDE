import {RefreshMaps} from "./RefreshMaps";
import React, { useMemo, useRef, useState } from "react";
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  Layers,
  Workflow,
  FileCode2,
  ArrowRight,
  X,
} from "lucide-react";
import { useIdeStore } from "../store";
import type { OverviewGraphNode } from "../types";

const NODE_W = 224;
const NODE_H = 74;
const NODE_GAP_X = 28;
const LAYER_PAD_X = 28;
const LAYER_HEADER_H = 24;
const LABEL_WIDTH=220;
const LAYER_PAD_BOTTOM = 22;
const LAYER_GAP_Y = 42;
const CANVAS_PAD = 40;
const MAX_COLS = 4;

interface PositionedNode {
  node: OverviewGraphNode;
  x: number;
  y: number;
  cx: number;
  topY: number;
  bottomY: number;
  color: string;
}

interface PositionedLayer {
  id: string;
  name: string;
  role: string;
  color: string;
  x: number;
  y: number;
  width: number;
  height: number;
  nodeCount: number;
}

export const ArchitectureGraphView: React.FC = () => {
  const { overview,showMap,openFile, setViewMode } = useIdeStore();

  const [compactLayers, setCompactLayers] = useState(false);
  const [activeLayerFilter, setActiveLayerFilter] = useState<string | null>(null);
  const {selectedFlow:activeFlowId,selectFlow:setActiveFlowId}=useIdeStore();
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  // Pan & Zoom state
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ dragging: boolean; startX: number; startY: number; origX: number; origY: number }>({
    dragging: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });

  const graphNodes = overview?.graph?.nodes ?? [];
  const graphEdges = overview?.graph?.edges ?? [];
  const layers = overview?.layers ?? [];
  const language=useIdeStore(s=>s.language);
  const flows = [...(overview?.knowledgeFlows??[]).filter(f=>f.lang===language).map(f=>({...f,title:(f.folder||"AI")+" · "+f.title})),...(overview?.flows??[])];

  const activeFlow = flows.find((f) => f.id === activeFlowId) ?? null;
  const activeFlowFiles = useMemo(() => new Set(activeFlow?.keyFiles ?? []), [activeFlow]);

  // Deterministic, clean Understand-Anything-style layered architecture layout (never messy spaghetti!)
  const layout = useMemo(() => {
    const posLayers: PositionedLayer[] = [];
    const posNodes = new Map<string, PositionedNode>();

    const visibleLayers = activeLayerFilter
      ? layers.filter((l) => l.id === activeLayerFilter)
      : layers;

    // Determine uniform band width so all layers align into an elegant architectural stack
    let maxRowCols = 2;
    for (const layer of visibleLayers) {
      const count = graphNodes.filter((n) => n.layerId === layer.id).length;
      maxRowCols = Math.max(maxRowCols, Math.min(MAX_COLS, Math.max(1, count)));
    }
    const bandWidth = compactLayers
      ? 540
      : LABEL_WIDTH + LAYER_PAD_X * 2 + maxRowCols * NODE_W + Math.max(0, maxRowCols - 1) * NODE_GAP_X;

    let cursorY = CANVAS_PAD;

    for (const layer of visibleLayers) {
      const layerNodes = graphNodes.filter((n) => n.layerId === layer.id);
      if (compactLayers) {
        const h = 92;
        posLayers.push({
          id: layer.id,
          name: layer.name,
          role: layer.role,
          color: layer.color,
          x: CANVAS_PAD,
          y: cursorY,
          width: bandWidth,
          height: h,
          nodeCount: layerNodes.length,
        });
        cursorY += h + LAYER_GAP_Y;
      } else {
        const rows = Math.max(1, Math.ceil(layerNodes.length / MAX_COLS));
        const h =
          LAYER_HEADER_H +
          rows * NODE_H +
          Math.max(0, rows - 1) * 18 +
          LAYER_PAD_BOTTOM;

        posLayers.push({
          id: layer.id,
          name: layer.name,
          role: layer.role,
          color: layer.color,
          x: CANVAS_PAD,
          y: cursorY,
          width: bandWidth,
          height: h,
          nodeCount: layerNodes.length,
        });

        layerNodes.forEach((node, idx) => {
          const row = Math.floor(idx / MAX_COLS);
          const col = idx % MAX_COLS;
          const itemsInRow = Math.min(MAX_COLS, layerNodes.length - row * MAX_COLS);
          const rowWidth = itemsInRow * NODE_W + Math.max(0, itemsInRow - 1) * NODE_GAP_X;
          const startX = CANVAS_PAD + (bandWidth + LABEL_WIDTH - rowWidth) / 2;
          const nx = startX + col * (NODE_W + NODE_GAP_X);
          const ny = cursorY + LAYER_HEADER_H + row * (NODE_H + 18);

          posNodes.set(node.path, {
            node,
            x: nx,
            y: ny,
            cx: nx + NODE_W / 2,
            topY: ny,
            bottomY: ny + NODE_H,
            color: layer.color,
          });
        });

        cursorY += h + LAYER_GAP_Y;
      }
    }

    // Aggregate inter-layer edges for compact overview mode
    const layerEdges: Array<{ from: string; to: string; count: number }> = [];
    if (compactLayers) {
      const nodeLayerMap = new Map<string, string>();
      for (const n of graphNodes) nodeLayerMap.set(n.path, n.layerId);
      const counts = new Map<string, number>();
      for (const e of graphEdges) {
        const fl = nodeLayerMap.get(e.from);
        const tl = nodeLayerMap.get(e.to);
        if (!fl || !tl || fl === tl) continue;
        const k = `${fl}::${tl}`;
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
      for (const [k, count] of counts) {
        const [from, to] = k.split("::");
        layerEdges.push({ from, to, count });
      }
    }

    return {
      layers: posLayers,
      nodes: posNodes,
      layerEdges,
      width: bandWidth + CANVAS_PAD * 2,
      height: Math.max(460, cursorY + CANVAS_PAD),
    };
  }, [layers, graphNodes, graphEdges, activeLayerFilter, compactLayers]);

  const focusedNodeId = hoveredNodeId ?? selectedNodeId;
  const selectedNode = selectedNodeId ? graphNodes.find((n) => n.path === selectedNodeId) ?? null : null;

  const connectedSet = useMemo(() => {
    if (!focusedNodeId) return null;
    const set = new Set<string>([focusedNodeId]);
    for (const e of graphEdges) {
      if (e.from === focusedNodeId) set.add(e.to);
      if (e.to === focusedNodeId) set.add(e.from);
    }
    return set;
  }, [focusedNodeId, graphEdges]);

  const selectedUpstream = useMemo(
    () => (selectedNodeId ? graphEdges.filter((e) => e.to === selectedNodeId).map((e) => e.from) : []),
    [selectedNodeId, graphEdges]
  );
  const selectedDownstream = useMemo(
    () => (selectedNodeId ? graphEdges.filter((e) => e.from === selectedNodeId).map((e) => e.to) : []),
    [selectedNodeId, graphEdges]
  );

  if (!overview) {
    return (
      <div className="flex-1 flex items-center justify-center text-[13px] text-[var(--jb-text-muted)]">
        正在加载项目整体框架图...
      </div>
    );
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button, [data-node='true']")) return;
    dragRef.current = {
      dragging: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.dragging) return;
    setPan({
      x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
      y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
    });
  };

  const handlePointerUp = () => {
    dragRef.current.dragging = false;
  };

  const openCodeForNode = async (filePath: string) => {
    await openFile(filePath);
    setViewMode("blocks");
  };

  return (
    <div className="architecture flex-1 flex flex-col min-h-0 relative overflow-hidden select-none">
      {/* Top Architecture Legend & Controls Bar (Understand-Anything LayerLegend inspired) */}
      <div className="px-4 py-2 bg-[var(--jb-bg-panel)] border-b border-[var(--jb-border)] flex items-center justify-between gap-3 flex-wrap shrink-0">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--jb-text-primary)] mr-1">
            <Layers className="w-4 h-4 text-[#6BA3FF]" />
            <span>{overview.projectName} · 整体架构框架图</span>
          </div>

          <button
            onClick={() => setActiveLayerFilter(null)}
            className={`px-2 py-0.5 rounded text-[11px] cursor-pointer transition-colors ${
              activeLayerFilter === null
                ? "bg-[#3574F0] text-white font-medium"
                : "bg-[var(--jb-bg-panel)] text-[var(--jb-text-secondary)] hover:text-white"
            }`}
          >
            全部分层 ({layers.length})
          </button>

          {layers.map((layer) => {
            const count = graphNodes.filter((n) => n.layerId === layer.id).length;
            const isSelected = activeLayerFilter === layer.id;
            return (
              <button
                key={layer.id}
                onClick={() => setActiveLayerFilter(isSelected ? null : layer.id)}
                className={`flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] cursor-pointer transition-colors ${
                  isSelected
                    ? "bg-[#2E384D] border-[#6BA3FF] text-white font-medium"
                    : "bg-[var(--jb-bg-canvas)] border-[var(--jb-border)] text-[var(--jb-text-secondary)] hover:border-[var(--jb-border)]"
                }`}
              >
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: layer.color }} />
                <span>{layer.name.replace(/^\d+\.\s*/, "")}</span>
                <span className="text-[var(--jb-text-muted)]">({count})</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => setCompactLayers((v) => !v)}
            className={`px-2.5 py-1 rounded border text-[11.5px] cursor-pointer transition-colors ${
              compactLayers
                ? "bg-[#2C3F68] border-[#3574F0] text-[#D2E3FF]"
                : "bg-[var(--jb-bg-panel)] border-[var(--jb-border)] text-[var(--jb-text-secondary)] hover:text-white"
            }`}
            title="切换精简分层卡片或完整文件依赖图"
          >
            {compactLayers ? "展开文件节点" : "精简分层总览"}
          </button>

          <div className="flex items-center bg-[var(--jb-bg-canvas)] border border-[var(--jb-border)] rounded-md overflow-hidden">
            <button
              onClick={() => setScale((s) => Math.max(0.55, Number((s - 0.1).toFixed(2))))}
              className="p-1.5 hover:bg-[var(--jb-bg-elevated)] text-[var(--jb-text-secondary)] cursor-pointer"
              title="缩小"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 text-[11px] font-mono-code text-[var(--jb-text-muted)]">
              {Math.round(scale * 100)}%
            </span>
            <button
              onClick={() => setScale((s) => Math.min(1.5, Number((s + 0.1).toFixed(2))))}
              className="p-1.5 hover:bg-[var(--jb-bg-elevated)] text-[var(--jb-text-secondary)] cursor-pointer"
              title="放大"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => {
                setScale(1);
                setPan({ x: 0, y: 0 });
              }}
              className="p-1.5 hover:bg-[var(--jb-bg-elevated)] text-[var(--jb-text-secondary)] border-l border-[var(--jb-border)] cursor-pointer"
              title="重置视图"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <RefreshMaps/>
        </div>
      </div>

      {/* Optional Core Execution Flow Highlight Pills */}
      {flows.length > 0 && (
        <div className="px-4 py-1.5 bg-[var(--jb-bg-canvas)] border-b border-[var(--jb-border)] flex items-center gap-2 overflow-x-auto shrink-0">
          <span className="flex items-center gap-1 text-[11px] text-[#7BD88F] font-medium shrink-0">
            <Workflow className="w-3.5 h-3.5" />
            核心链路高亮：
          </span>
          {flows.map((flow) => {
            const on = activeFlowId === flow.id;
            return (
              <button
                key={flow.id}
                onClick={() => setActiveFlowId(on ? null : flow.id)}
                className={`px-2.5 py-0.5 rounded-full text-[11px] border transition-colors cursor-pointer whitespace-nowrap ${
                  on
                    ? "bg-[var(--jb-bg-canvas)] border-[#3FB950] text-[#96F2A7] font-medium"
                    : "bg-[var(--jb-bg-panel)] border-[var(--jb-border)] text-[var(--jb-text-secondary)] hover:text-white"
                }`}
              >
                {flow.title}
              </button>
            );
          })}
          <span className="ml-auto text-[11px] text-[var(--jb-text-muted)] shrink-0 hidden md:inline">
            拖拽空白处平移 · 悬停节点高亮上下游依赖 · 双击节点直达代码结构
          </span>
        </div>
      )}

      {activeFlow&&<aside className="map-flow-summary">
        <strong>{activeFlow.title}</strong> {activeFlow.steps.join("。")}
      </aside>}
      {/* Interactive Pan/Zoom Architecture Graph Canvas */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        onWheel={(e) => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            setScale((s) => Math.min(1.5, Math.max(0.55, Number((s - e.deltaY * 0.001).toFixed(2)))));
          }
        }}
        className="flex-1 overflow-auto relative cursor-grab active:cursor-grabbing"
        style={{
          backgroundImage:
            "radial-gradient(circle at 1px 1px, rgba(130, 140, 160, 0.14) 1px, transparent 0)",
          backgroundSize: "24px 24px",
        }}
      >
        <div
          className="relative origin-top transition-transform duration-75 mx-auto"
          style={{
            width: `${layout.width}px`,
            height: `${layout.height}px`,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
          }}
        >
          {/* Layer Band Containers */}
          {layout.layers.map((layer) => (
            <button disabled={!compactLayers} type="button"
              key={layer.id}
              onClick={() => {
                if (compactLayers) {
                  setCompactLayers(false);
                  setActiveLayerFilter(layer.id);
                }
              }}
              className={`layer-band absolute rounded-xl border border-[var(--jb-border)] shadow-[0_8px_28px_rgba(0,0,0,0.35)] overflow-hidden ${
                compactLayers ? "cursor-pointer hover:border-[#6BA3FF]" : ""
              }`}
              style={{
                left: layer.x,
                top: layer.y,
                width: layer.width,
                height: layer.height,
                borderLeftWidth: "4px",
                borderLeftColor: layer.color,
              }}
            >
              <div className="px-4 py-2.5 h-full flex items-center justify-between gap-3" style={{width:compactLayers?"100%":LABEL_WIDTH+12}}>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-semibold text-[var(--jb-text-primary)]">{layer.name}</span>
                    <span
                      className="px-1.5 py-0.2 rounded text-[10px] font-mono-code"
                      style={{
                        backgroundColor: `${layer.color}22`,
                        color: layer.color,
                        border: `1px solid ${layer.color}55`,
                      }}
                    >
                      {layer.nodeCount} 个文件
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--jb-text-muted)] leading-relaxed line-clamp-3 mt-1">{layer.role}</div>
                </div>
                {compactLayers && (
                  <span className="text-[11px] text-[#6BA3FF] shrink-0">点击展开此层 →</span>
                )}
              </div>
            </button>
          ))}

          {/* SVG Real Dependency Arrows Overlay */}
          <svg
            width={layout.width}
            height={layout.height}
            className="absolute inset-0 pointer-events-none overflow-visible"
          >
            <defs>
              <marker
                id="arrow-default"
                markerWidth="8"
                markerHeight="8"
                refX="7"
                refY="4"
                orient="auto"
              >
                <path d="M0,1 L7,4 L0,7 Z" fill="#9baefa" />
              </marker>
              <marker
                id="arrow-active"
                markerWidth="8"
                markerHeight="8"
                refX="7"
                refY="4"
                orient="auto"
              >
                <path d="M0,1 L7,4 L0,7 Z" fill="#5CA0FF" />
              </marker>
              <marker
                id="arrow-flow"
                markerWidth="8"
                markerHeight="8"
                refX="7"
                refY="4"
                orient="auto"
              >
                <path d="M0,1 L7,4 L0,7 Z" fill="#4ADE80" />
              </marker>
            </defs>

            {compactLayers
              ? layout.layerEdges.map((edge) => {
                  const fromL = layout.layers.find((l) => l.id === edge.from);
                  const toL = layout.layers.find((l) => l.id === edge.to);
                  if (!fromL || !toL) return null;
                  const x1 = fromL.x + fromL.width / 2;
                  const y1 = fromL.y + fromL.height;
                  const x2 = toL.x + toL.width / 2;
                  const y2 = toL.y;
                  const midY = (y1 + y2) / 2;
                  return (
                    <g key={`${edge.from}->${edge.to}`}>
                      <path
                        d={`M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`}
                        fill="none"
                        stroke="#5CA0FF"
                        strokeWidth={Math.min(4, 1.5 + edge.count * 0.4)}
                        strokeOpacity={0.7}
                        markerEnd="url(#arrow-active)"
                      />
                    </g>
                  );
                })
              : graphEdges.map((edge) => {
                  const from = layout.nodes.get(edge.from);
                  const to = layout.nodes.get(edge.to);
                  if (!from || !to) return null;

                  const isDirectFocus =
                    focusedNodeId === edge.from || focusedNodeId === edge.to;
                  const isFlowEdge =
                    activeFlowFiles.size > 0 &&
                    activeFlowFiles.has(edge.from) &&
                    activeFlowFiles.has(edge.to);
                  const dimmed = Boolean(focusedNodeId && !isDirectFocus) || (activeFlowFiles.size > 0 && !isFlowEdge);

                  const sameRow = Math.abs(from.y - to.y) < 20;
                  let d = "";
                  if (sameRow) {
                    const right=from.x<to.x;
                    const x1=right?from.x+NODE_W:from.x;
                    const x2=right?to.x:to.x+NODE_W;
                    const y=from.topY+NODE_H/2;
                    d="M "+x1+" "+y+" H "+x2;
                  } else if(Math.abs(from.y-to.y)>NODE_H+LAYER_HEADER_H+LAYER_PAD_BOTTOM+LAYER_GAP_Y+5) {
                    const sign=from.y<to.y?1:-1;
                    const start=sign>0?from.bottomY:from.topY;
                    const end=sign>0?to.topY:to.bottomY;
                    const lane=from.cx+to.cx>layout.width+LABEL_WIDTH?layout.width-20:CANVAS_PAD+LABEL_WIDTH+4;
                    const a=start+sign*16,b=end-sign*16;
                    d=["M",from.cx,start,"Q",from.cx,a,from.cx+Math.sign(lane-from.cx)*16,a,"H",lane,"V",b,"H",to.cx+Math.sign(lane-to.cx)*16,"Q",to.cx,b,to.cx,end].join(" ");
                  } else if (from.y < to.y) {
                    const x1 = from.cx;
                    const y1 = from.bottomY;
                    const x2 = to.cx;
                    const y2 = to.topY;
                    const dy = Math.max(36, (y2 - y1) * 0.48);
                    d = `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`;
                  } else {
                    const x1 = from.cx;
                    const y1 = from.topY;
                    const x2 = to.cx;
                    const y2 = to.bottomY;
                    const dy = Math.max(36, (y1 - y2) * 0.48);
                    d = `M ${x1} ${y1} C ${x1} ${y1 - dy}, ${x2} ${y2 + dy}, ${x2} ${y2}`;
                  }

                  return (
                    <path
                      className={isDirectFocus||isFlowEdge?"active-link":undefined}
                      key={`${edge.from}->${edge.to}`}
                      d={d}
                      fill="none"
                      stroke={isFlowEdge ? "#4ADE80" : isDirectFocus ? "#5CA0FF" : "#9baefa"}
                      strokeWidth={isDirectFocus || isFlowEdge ? 2.2 : 1.35}
                      strokeOpacity={dimmed ? 0.14 : isDirectFocus || isFlowEdge ? 0.95 : 0.52}
                      markerEnd={
                        isFlowEdge
                          ? "url(#arrow-flow)"
                          : isDirectFocus
                            ? "url(#arrow-active)"
                            : "url(#arrow-default)"
                      }
                    />
                  );
                })}
          </svg>

          {/* File Module Cards inside each Layer */}
          {!compactLayers &&
            Array.from(layout.nodes.values()).map(({ node, x, y, color }) => {
              const isSelected = selectedNodeId === node.path;
              const isInFlow = activeFlowFiles.has(node.path);
              const isConnected = !connectedSet || connectedSet.has(node.path);
              const dimmed =
                (Boolean(focusedNodeId) && !isConnected) ||
                (activeFlowFiles.size > 0 && !isInFlow);

              return (
                <button
                  key={node.path}
                  data-node="true"
                  onMouseEnter={() => setHoveredNodeId(node.path)}
                  onMouseLeave={() => setHoveredNodeId(null)}
                  onClick={() => setSelectedNodeId(node.path)}
                  onDoubleClick={() => void openCodeForNode(node.path)}
                  className={`absolute rounded-lg px-3 py-2 bg-[var(--jb-bg-canvas)] border transition-all duration-150 cursor-pointer flex flex-col justify-between ${
                    isSelected
                      ? "border-[#5CA0FF] shadow-[0_0_0_2px_rgba(92,160,255,0.35),0_8px_20px_rgba(0,0,0,0.45)]"
                      : isInFlow
                        ? "border-[#4ADE80] shadow-[0_0_0_1px_rgba(74,222,128,0.35)]"
                        : "border-[var(--jb-border)] hover:border-[#6BA3FF]"
                  }`}
                  style={{
                    left: x,
                    top: y,
                    width: NODE_W,
                    height: NODE_H,
                    opacity: dimmed ? 0.28 : 1,
                    borderTopWidth: "2px",
                    borderTopColor: isInFlow ? "#4ADE80" : color,
                  }}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <FileCode2 className="w-3.5 h-3.5 shrink-0" style={{ color }} />
                      <span className="text-[12px] font-mono-code font-semibold text-[var(--jb-text-primary)] truncate">
                        {node.name}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono-code text-[var(--jb-text-muted)] shrink-0">
                      {node.lineCount}L
                    </span>
                  </div>

                  <div className="text-[11px] text-[var(--jb-text-muted)] line-clamp-2 leading-snug">
                    {node.meaning}
                  </div>
                </button>
              );
            })}
        </div>
      </div>

      {/* Bottom-Right Floating Node Inspector (When a node is clicked) */}
      {selectedNode && (
        <div className="absolute right-5 bottom-5 z-20 w-[340px] max-w-[90vw] rounded-xl bg-[var(--jb-bg-panel)]/96 backdrop-blur-md border border-[var(--jb-border)] shadow-2xl p-3.5 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[13px] font-mono-code font-semibold text-[var(--jb-text-primary)] truncate">
                {selectedNode.name}
              </div>
              <div className="text-[11px] font-mono-code text-[var(--jb-text-muted)] truncate">
                {selectedNode.path} · {selectedNode.lineCount} 行
              </div>
            </div>
            <button
              onClick={() => setSelectedNodeId(null)}
              className="p-1 rounded hover:bg-[var(--jb-bg-elevated)] text-[var(--jb-text-muted)] hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <p className="text-[12px] text-[var(--jb-text-secondary)] leading-relaxed m-0">{selectedNode.meaning}</p>

          {selectedNode.exports.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {selectedNode.exports.slice(0, 6).map((ex) => (
                <span
                  key={ex}
                  className="px-1.5 py-0.2 rounded bg-[var(--jb-bg-panel)] text-[10.5px] font-mono-code text-[#A8C7FA]"
                >
                  {ex}
                </span>
              ))}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 text-[11px] pt-1 border-t border-[var(--jb-border)]">
            <div>
              <div className="text-[var(--jb-text-muted)] mb-1">上游调用方 ({selectedUpstream.length})</div>
              {selectedUpstream.length === 0 ? (
                <div className="text-[var(--jb-text-muted)]">入口/无上游</div>
              ) : (
                <div className="space-y-0.5">
                  {selectedUpstream.slice(0, 4).map((p) => (
                    <button
                      key={p}
                      onClick={() => setSelectedNodeId(p)}
                      className="block text-left text-[#9BC1FF] hover:underline truncate max-w-full cursor-pointer font-mono-code"
                    >
                      ← {p.split("/").pop()}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="text-[var(--jb-text-muted)] mb-1">下游依赖 ({selectedDownstream.length})</div>
              {selectedDownstream.length === 0 ? (
                <div className="text-[var(--jb-text-muted)]">叶子模块</div>
              ) : (
                <div className="space-y-0.5">
                  {selectedDownstream.slice(0, 4).map((p) => (
                    <button
                      key={p}
                      onClick={() => setSelectedNodeId(p)}
                      className="block text-left text-[#86EFAC] hover:underline truncate max-w-full cursor-pointer font-mono-code"
                    >
                      → {p.split("/").pop()}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <button className="analyze-btn w-full justify-center" onClick={()=>showMap(selectedNode.path,false)}>文件思维图</button>
          <button
            onClick={() => void openCodeForNode(selectedNode.path)}
            className="w-full py-1.5 rounded-md bg-[#3574F0] hover:bg-[#4682FA] text-white text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <span>打开代码结构视图</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
