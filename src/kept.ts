import ts from "typescript";

// What the scan of one file found, in a form that a later run can repeat
// without asking the type checker. Nodes are numbered in source order.
export type Scan = {
  // Files that the numbers below point into. The first is the file itself.
  files: string[];
  names: string[];
  lines: number[];
  ops: number[];
  steps: number;
};
// Answers of the type checker about nodes of one file. All lists are flat.
export type Answers = {
  files: string[];
  names: string[];
  // Node, file + 1 (0 for no declaration), node of that file, steps.
  declarations: number[];
  // Node, name + 1 (0 for no origin).
  origins: number[];
  typeOrigins: number[];
};
export type Kept = {
  // The project files that the imports of this file load.
  // An import without a project file counts as "".
  edges: string[];
  // Declares something for all files, so its change can affect every file. The
  // number is its place among such files: when two declare the same name, the
  // compiler takes the one it reads first.
  global?: number;
  scan?: Scan;
  answers?: Answers;
  // Analysis steps of the rows that `implementations` made for this file.
  rows?: number;
};
export type KeptFiles = Record<string, Kept>;
// The same for a report. Each path is in `names` once, the rest are numbers:
// in a large project the paths would be two thirds of all kept data.
type Numbered<T> = Omit<T, "files"> & { files: number[] };
export type StoredFiles = {
  names: string[];
  // One entry for each of the first names.
  files: (Omit<Kept, "edges" | "scan" | "answers"> & {
    edges: number[];
    scan?: Numbered<Scan>;
    answers?: Numbered<Answers>;
  })[];
};
export function store(kept: KeptFiles): StoredFiles {
  const own = Object.keys(kept).sort();
  const others = new Set<string>();
  for (const { edges, scan, answers } of Object.values(kept))
    for (const file of [
      ...edges,
      ...(scan?.files ?? []),
      ...(answers?.files ?? []),
    ])
      if (!Object.hasOwn(kept, file)) others.add(file);
  const names = [...own, ...[...others].sort()];
  const numbers = new Map(names.map((name, i) => [name, i]));
  const number = (file: string) => numbers.get(file)!;
  return {
    names,
    files: own.map((name) => {
      const { edges, scan, answers, ...rest } = kept[name];
      return {
        ...rest,
        edges: edges.map(number),
        ...(scan ? { scan: { ...scan, files: scan.files.map(number) } } : {}),
        ...(answers
          ? { answers: { ...answers, files: answers.files.map(number) } }
          : {}),
      };
    }),
  };
}
export function restore({ names, files }: StoredFiles): KeptFiles {
  const paths = (list: number[]) => list.map((i) => names[i]);
  return Object.fromEntries(
    files.map(({ edges, scan, answers, ...rest }, i) => [
      names[i],
      {
        ...rest,
        edges: paths(edges),
        ...(scan ? { scan: { ...scan, files: paths(scan.files) } } : {}),
        ...(answers
          ? { answers: { ...answers, files: paths(answers.files) } }
          : {}),
      },
    ]),
  );
}

const numbered = new WeakMap<ts.SourceFile, ts.Node[]>();
// Every node of a file in source order. Many checks pass over all files, and
// a list is much faster to read than the tree.
export function nodesOf(sf: ts.SourceFile): readonly ts.Node[] {
  const known = numbered.get(sf);
  if (known) return known;
  const nodes: ts.Node[] = [];
  const visit = (n: ts.Node) => {
    nodes.push(n);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  numbered.set(sf, nodes);
  return nodes;
}
export function numberOf(sf: ts.SourceFile, node: ts.Node) {
  // Positions do not decrease in source order, so no table is needed.
  const nodes = nodesOf(sf);
  let low = 0;
  let high = nodes.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (nodes[middle].pos < node.pos) low = middle + 1;
    else high = middle;
  }
  while (low < nodes.length && nodes[low].pos === node.pos)
    if (nodes[low++] === node) return low - 1;
  const found = nodes.indexOf(node);
  return found < 0 ? undefined : found;
}

// Whether other files can depend on this one without importing it.
export function reachesAll(sf: ts.SourceFile) {
  const internal = sf as ts.SourceFile & {
    commonJsModuleIndicator?: unknown;
    jsGlobalAugmentations?: { size: number };
  };
  return (
    !(ts.isExternalModule(sf) || internal.commonJsModuleIndicator) ||
    !!internal.jsGlobalAugmentations?.size ||
    sf.referencedFiles.length > 0 ||
    sf.typeReferenceDirectives.length > 0 ||
    sf.statements.some(
      (st) =>
        // export as namespace x
        ts.isNamespaceExportDeclaration(st) ||
        (ts.isModuleDeclaration(st) &&
          (ts.isStringLiteral(st.name) ||
            !!(st.flags & ts.NodeFlags.GlobalAugmentation))),
    )
  );
}

// The files whose earlier results still hold: neither they nor any file that
// they load, directly or not, has changed.
export function unchanged(
  sources: readonly ts.SourceFile[],
  name: (sf: ts.SourceFile) => string,
  edges: ReadonlyMap<string, readonly string[]>,
  prior: KeptFiles,
  changed: readonly string[],
) {
  const none = new Set<string>();
  const present = new Set(sources.map(name));
  const before = Object.keys(prior)
    .filter((file) => prior[file].global !== undefined)
    .sort((a, b) => prior[a].global! - prior[b].global!);
  const after = sources.filter(reachesAll).map(name);
  if (before.length !== after.length || before.some((x, i) => x !== after[i]))
    return none;
  const users = new Map<string, string[]>();
  const dirty = new Set(changed);
  for (const file of present) {
    const now = edges.get(file) ?? [];
    const old = Object.hasOwn(prior, file) ? prior[file].edges : undefined;
    if (old?.length !== now.length || old.some((x, i) => x !== now[i]))
      dirty.add(file);
    for (const used of now) {
      const list = users.get(used);
      if (list) list.push(file);
      else users.set(used, [file]);
    }
  }
  for (const file of dirty)
    for (const user of users.get(file) ?? []) dirty.add(user);
  if (after.some((file) => dirty.has(file))) return none;
  return new Set([...present].filter((file) => !dirty.has(file)));
}
