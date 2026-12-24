import test from "node:test";
import assert from "node:assert/strict";
import { parseCodeBlocks } from "../server/blockParser.js";
for (const [language, source] of [
  [
    "python",
    "@cache\nasync def score(\n  n: int\n):\n    def helper(x):\n        return x + 1\n    return helper(n)\n",
  ],
  [
    "tsx",
    "export function score(n:number){\n function helper(x:number){ return x+1; }\n return <div>{helper(n)}</div>\n}\n",
  ],
] as const)
  test(language + " AST keeps nested symbols, signature and stable IDs", () => {
    const blocks = parseCodeBlocks(source, language, "source");
    const shifted = parseCodeBlocks(
      "import abc" +
        (language === "python" ? "" : ' from "abc"') +
        "\n" +
        source,
      language,
      "source",
    );
    const score = blocks.find((b) => b.name === "score");
    const child = blocks.find((b) => b.name === "helper");
    assert.ok(score && child);
    assert.equal(child.parentBlockId, score.id);
    assert.equal(shifted.find((b) => b.name === "helper")?.id, child.id);
    assert.equal(blocks.map((b) => b.code).join("\n"), source);
    if (language === "python")
      assert.match(score.code, /^@cache\nasync def score\(\n  n: int\n\):/);
  });
test("long function splits at statements and never inside argument lists", () => {
  const source =
    "function work() {\n" +
    "  dispatch(\n    value,\n    option\n  );\n".repeat(25) +
    "}\n";
  const blocks = parseCodeBlocks(source, "javascript", "a.js");
  assert.ok(blocks.length >= 3);
  for (const block of blocks.slice(1))
    assert.match(block.code, /^  dispatch\(/);
  assert.equal(blocks.map((b) => b.code).join("\n"), source);
});
