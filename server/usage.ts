import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { atomicText } from "./transactions.js";
import type { ProjectScanner } from "./scanner.js";

export function dataFile(scanner: ProjectScanner, name: string) {
  const target = scanner.resolveSafePath(
    path.relative(scanner.projectRoot, path.join(scanner.ideDir, name)),
  );
  if (!target) throw new Error("项目数据路径不可用");
  return target;
}
export function readData<T>(
  file: string,
  schema: z.ZodType<T>,
  fallback: T,
): T {
  if (!fs.existsSync(file)) return fallback;
  try {
    return schema.parse(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    throw new Error(path.basename(file) + " 无效，已保留原文件");
  }
}
const count = z.number().int().nonnegative();
const usage = z.object({
  totalTokens: count.optional(),
  total_tokens: count.optional(),
  input_tokens: count.optional(),
  output_tokens: count.optional(),
  prompt_tokens: count.optional(),
  completion_tokens: count.optional(),
});
export function providerTotal(raw: unknown) {
  const u = usage.safeParse(raw).data;
  if (!u) return undefined;
  const input = u.input_tokens ?? u.prompt_tokens,
    output = u.output_tokens ?? u.completion_tokens;
  return (
    u.totalTokens ??
    u.total_tokens ??
    (input !== undefined && output !== undefined ? input + output : undefined)
  );
}
const totals = z.object({
  calls: count,
  measured: count,
  tokens: count,
  hits: count,
  chars: count,
});
const row = totals.extend({ at: z.string(), scope: z.string() });
const ledger = totals.extend({
  recent: z.array(row),
  byScope: z.record(z.string(), totals),
});
const empty = () => ({ calls: 0, measured: 0, tokens: 0, hits: 0, chars: 0 });
export class Usage {
  constructor(private scanner: ProjectScanner) {}
  read() {
    return readData(dataFile(this.scanner, "token-usage.json"), ledger, {
      ...empty(),
      recent: [],
      byScope: {},
    });
  }
  record(scope: string, input: string, total?: number, hit = false) {
    // A missing usage report is unknown, never zero. Statistics must not fail a task.
    try {
      const data = this.read();
      const entry = {
        at: new Date().toISOString(),
        scope,
        calls: +!hit,
        measured: +(total !== undefined),
        tokens: total ?? 0,
        hits: +hit,
        chars: input.length,
      };
      const key = "scope:" + scope;
      const detail = data.byScope[key] ?? empty();
      for (const dest of [data, detail])
        for (const field of [
          "hits",
          "chars",
          "tokens",
          "calls",
          "measured",
        ] as const)
          dest[field] += entry[field];
      data.byScope[key] = detail;
      data.recent = [entry, ...data.recent].slice(0, 50);
      atomicText(
        dataFile(this.scanner, "token-usage.json"),
        JSON.stringify(data),
      );
    } catch {
      console.warn("用量统计写入失败，已保留原数据");
    }
  }
}
