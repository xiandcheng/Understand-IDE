import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { Eraser, RotateCw, SquareTerminal, X } from "lucide-react";
import { api } from "../api";
import { useIdeStore } from "../store";

export default function TerminalPanel({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const [status, setStatus] = useState("启动中…");
  const [generation, restart] = useState(0);
  const project = useIdeStore((s) => s.status?.projectName);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const t = new Terminal({
      fontFamily: 'Consolas, "Cascadia Mono", monospace',
      fontSize: 13,
      cursorBlink: true,
      scrollback: 4000,
      theme: {
        background: "#050507",
        foreground: "#e4e7ed",
        cursor: "#b8bbff",
        selectionBackground: "#514482",
      },
    });
    const fit = new FitAddon();
    t.loadAddon(fit);
    t.open(el);
    term.current = t;
    let closed = false;
    let socket: WebSocket | undefined;
    const send = (data: object) => {
      if (socket?.readyState === WebSocket.OPEN)
        socket.send(JSON.stringify(data));
    };
    function resize() {
      if (!el?.offsetWidth || el.clientHeight < 22) return;
      fit.fit();
    }
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    const size = () => ({
      cols: Math.min(500, Math.max(2, t.cols)),
      rows: Math.min(200, Math.max(1, t.rows)),
    });
    const data = t.onData((value) => send({ type: "input", data: value }));
    const dimensions = t.onResize(() => send({ type: "resize", ...size() }));
    setStatus("启动中…");
    void api
      .terminalTicket()
      .then(({ ticket }) => {
        if (closed) return;
        resize();
        socket = new WebSocket(
          (location.protocol === "https:" ? "wss://" : "ws://") +
            location.host +
            "/ws?terminal=" +
            encodeURIComponent(ticket),
        );
        socket.onopen = () => {
          if (closed) return;
          send({ type: "start", ...size() });
          setStatus("已连接");
          t.focus();
        };
        socket.onmessage = (event) => {
          if (!closed && typeof event.data === "string") t.write(event.data);
        };
        socket.onclose = (event) => {
          if (closed) return;
          setStatus(event.code === 1000 ? "已退出" : "连接中断");
          t.writeln(
            event.code === 1000
              ? "\r\n进程已退出 · " + event.reason
              : "\r\n无法连接本机终端，请检查服务后重启终端。",
          );
        };
      })
      .catch((err) => {
        if (!closed) {
          setStatus("未连接");
          t.writeln(String(err));
        }
      });
    return () => {
      closed = true;
      socket?.close();
      observer.disconnect();
      dimensions.dispose();
      data.dispose();
      term.current = null;
      t.dispose();
    };
  }, [generation]);
  useEffect(() => {
    if (visible) term.current?.focus();
  }, [visible]);
  return (
    <section className="shell-panel" aria-label="项目终端">
      <header>
        <SquareTerminal size={14} />
        <strong>{project}</strong>
        <span role="status">{status}</span>
        <span
          className="min-w-0 truncate"
          title="命令直接作用于原项目，不经过 Agent 审批。更改环境后重启终端生效。"
        >
          本机 · 直接操作项目文件
        </span>
        <button
          type="button"
          className="ml-auto"
          aria-label="清屏"
          title="清屏"
          onClick={() => {
            term.current?.clear();
            term.current?.focus();
          }}
        >
          <Eraser size={14} />
        </button>
        <button
          type="button"
          aria-label="重启终端"
          title="重启终端并应用当前环境"
          onClick={() => restart((n) => n + 1)}
        >
          <RotateCw size={14} />
        </button>
        <button
          type="button"
          aria-label="关闭终端"
          title="关闭终端并结束进程"
          onClick={onClose}
        >
          <X size={15} />
        </button>
      </header>
      <div ref={host} className="shell-output" />
    </section>
  );
}
