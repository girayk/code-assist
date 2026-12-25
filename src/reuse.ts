import type { Observation, Report } from "./model";

// Score two methods by the vocabulary they share. Rare words weigh more.
const similarEnough = 0.5;
// A method of the same file is already in view. Only point out a close copy.
const similarInFile = 0.65;
function similar(before: Report, after: Report) {
  const id = (x: { consumer: string; file: string; key: string }) =>
    JSON.stringify([x.consumer, x.file, x.key]);
  const known = new Set(
    before.map.filter((x) => x.kind === "implementation").map(id),
  );
  const all = after.methods ?? [];
  const added = all.filter((x) => !known.has(id(x)));
  if (!added.length || added.length === all.length) return [];
  const counts = all.map(
    (x) =>
      new Map(
        x.words.split(" ").map((entry): [string, number] => {
          const [, count, word] = /^(\d+)\*(.+)$/.exec(entry) ?? [, 1, entry];
          return [String(word), Number(count)];
        }),
      ),
  );
  const uses = new Map<string, number[]>();
  counts.forEach((count, i) => {
    for (const word of count.keys()) {
      const list = uses.get(word);
      if (list) list.push(i);
      else uses.set(word, [i]);
    }
  });
  const weight = (i: number, word: string) =>
    (1 + Math.log(counts[i].get(word)!)) *
    Math.sqrt(Math.log(1 + all.length / uses.get(word)!.length));
  const length = counts.map((count, i) =>
    Math.sqrt(
      [...count.keys()].reduce((sum, word) => sum + weight(i, word) ** 2, 0),
    ),
  );
  return added.flatMap((candidate) => {
    const i = all.indexOf(candidate);
    const shared = new Map<number, number>();
    for (const word of counts[i].keys())
      for (const j of uses.get(word)!)
        shared.set(j, (shared.get(j) ?? 0) + weight(i, word) * weight(j, word));
    return [...shared]
      .map(([j, sum]) => ({
        candidate,
        existing: all[j],
        similarity: sum / (length[i] * length[j]),
      }))
      .filter(
        (x) =>
          known.has(id(x.existing)) &&
          x.similarity >=
            (x.existing.file === candidate.file
              ? similarInFile
              : similarEnough),
      )
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, 3);
  });
}
type Located = { consumer: string; file: string; line: number; key: string };
export type Reuse = {
  candidate: Located;
  existing: Located;
  similarity: number;
};
// Methods that a new one repeats. Only the same code has the similarity 1.
export function reuse(before: Report, after: Report): Reuse[] {
  const located = ({ consumer, file, line, key }: Located): Located => ({
    consumer,
    file,
    line,
    key,
  });
  const same = repeated(before.map, after.map);
  const found = new Set(
    same.map((x) => x.candidate.file + "#" + x.candidate.key),
  );
  return [
    ...same.map((x) => ({ ...x, similarity: 1 })),
    ...similar(before, after)
      .filter((x) => !found.has(x.candidate.file + "#" + x.candidate.key))
      .map((x) => ({ ...x, similarity: Math.min(x.similarity, 0.99) })),
  ].map((x) => ({
    candidate: located(x.candidate),
    existing: located(x.existing),
    similarity: Math.round(x.similarity * 100) / 100,
  }));
}
function repeated(before: Observation[], after: Observation[]) {
  const byFingerprint = new Map<string, Observation[]>();
  const old = new Set(
    before
      .filter((x) => x.kind === "implementation")
      .map((x) => JSON.stringify([x.consumer, x.file, x.key, x.detail])),
  );
  const seen = (x: Observation) =>
    old.has(JSON.stringify([x.consumer, x.file, x.key, x.detail]));
  const out: { candidate: Observation; existing: Observation }[] = [];
  for (const x of after) {
    if (x.kind !== "implementation" || !x.detail) continue;
    const key = x.consumer + "#" + x.detail;
    const list = byFingerprint.get(key) ?? [];
    list.push(x);
    byFingerprint.set(key, list);
  }
  for (const list of byFingerprint.values()) {
    const first = list.find(seen) ?? list[0];
    for (const x of list)
      if (x !== first && !seen(x)) out.push({ candidate: x, existing: first });
  }
  return out;
}
