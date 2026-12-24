// Follow reverse import edges once, including cycles and diamond-shaped paths.
export function affectedBy(
  changed: string[],
  edges: readonly { from: string; to: string }[],
) {
  const inbound = new Map<string, Set<string>>();
  for (const { from, to } of edges) {
    const refs = inbound.get(to) ?? new Set<string>();
    refs.add(from);
    inbound.set(to, refs);
  }
  const seen = new Set(changed);
  const queue = Array.from(seen, (file) => ({ file, depth: 0 }));
  const affected: { file: string; via: string; depth: number }[] = [];
  for (const { file, depth } of queue) {
    for (const from of inbound.get(file) ?? []) {
      if (seen.has(from)) continue;
      seen.add(from);
      const item = { file: from, via: file, depth: depth + 1 };
      affected.push(item);
      queue.push(item);
    }
  }
  return affected;
}
