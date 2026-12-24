import React from "react";
import { Highlight, type PrismTheme } from "prism-react-renderer";

// Authentic JetBrains PyCharm New UI Dark (Darcula / Islands Dark) token colors
export const PYCHARM_DARCULA_THEME: PrismTheme = {
  plain: {
    color: "#dbe5ff",
    backgroundColor: "transparent",
  },
  styles: [
    { types: ["comment", "prolog", "doctype", "cdata"], style: { color: "#99a9c8", fontStyle: "italic" } },
    { types: ["punctuation"], style: { color: "#dbe5ff" } },
    { types: ["keyword", "boolean", "important"], style: { color: "#d2a6ff" } },
    { types: ["operator"], style: { color: "#dbe5ff" } },
    { types: ["string", "char", "attr-value", "regex"], style: { color: "#92e4c0" } },
    { types: ["number", "constant"], style: { color: "#ffca95" } },
    { types: ["function", "method"], style: { color: "#86c9ff" } },
    { types: ["class-name", "maybe-class-name", "builtin"], style: { color: "#fbaace" } },
    { types: ["property", "attr-name", "symbol"], style: { color: "#fbaace" } },
    { types: ["decorator", "annotation"], style: { color: "#f7d79a" } },
    { types: ["parameter", "variable"], style: { color: "#dbe5ff" } },
    { types: ["tag"], style: { color: "#D5B778" } },
  ],
};

function normalizePrismLang(lang: string): string {
  const map: Record<string, string> = {
    python: "python",
    typescript: "typescript",
    tsx: "tsx",
    javascript: "javascript",
    jsx: "jsx",
    json: "json",
    css: "css",
    markup: "markup",
    markdown: "markdown",
    bash: "bash",
    yaml: "yaml",
    go: "go",
    rust: "rust",
    c: "c",
    cpp: "cpp",
    sql: "sql",
  };
  return map[lang] ?? "typescript";
}

interface CodeSyntaxProps {
  code: string;
  language: string;
  startLine: number;
}

export const CodeSyntax: React.FC<CodeSyntaxProps> = ({ code, language, startLine }) => {
  return (
    <Highlight theme={PYCHARM_DARCULA_THEME} code={code} language={normalizePrismLang(language)}>
      {({ tokens, getLineProps, getTokenProps }) => (
        <pre className="m-0 py-2.5 text-[12.5px] leading-[1.65] font-mono-code overflow-x-auto bg-transparent">
          {tokens.map((line, i) => {
            const lineNo = startLine + i;
            const { key: _k, ...lineProps } = getLineProps({ line, key: i });
            return (
              <div
                key={i}
                {...lineProps}
                className="flex px-3 hover:bg-[var(--jb-bg-panel)]/70 transition-colors min-w-max"
              >
                <span className="w-10 shrink-0 text-right pr-4 select-none text-[#7786aa] text-[11.5px]">
                  {lineNo}
                </span>
                <span className="whitespace-pre">
                  {line.map((token, key) => {
                    const { key: _tk, ...tokenProps } = getTokenProps({ token, key });
                    return <span key={key} {...tokenProps} />;
                  })}
                </span>
              </div>
            );
          })}
        </pre>
      )}
    </Highlight>
  );
};
