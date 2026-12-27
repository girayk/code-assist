import path from "node:path";
import ts from "typescript";
import { Language, relative, walk } from "../language";
import { Pack, rules } from "../pack";
import { Gap } from "../model";

// Parse recovery can return usable-looking declarations. Trace the inputs
// of each importer. For registration and reachability checks also include
// callers, since a broken entry can change which declarations participate.
function syntaxDependencies(lang: Language, broken: Set<string>) {
  const callers = new Map<string, Set<string>>();
  const links = new Map<string, Set<string>>();
  function edge(graph: typeof links, a: string, b: string) {
    if (!graph.has(a)) graph.set(a, new Set());
    graph.get(a)!.add(b);
  }
  for (const source of lang.program.getSourceFiles()) {
    const file = relative(source);
    walk(source, (node) => {
      lang.tick();
      if (!ts.isIdentifier(node) && !ts.isStringLiteralLike(node)) return;
      const target = lang.checker.getSymbolAtLocation(node)?.valueDeclaration;
      if (!target || target.getSourceFile() === source) return;
      const other = relative(target);
      edge(callers, other, file);
      edge(links, file, other);
      edge(links, other, file);
    });
  }
  const closure = (graph: typeof links) => {
    const affected = new Set(broken);
    for (const file of affected)
      for (const next of graph.get(file) ?? []) affected.add(next);
    return affected;
  };
  return { inputs: closure(callers), connected: closure(links) };
}

function syntaxGaps(
  p: Pack,
  consumer: string,
  affected: ReturnType<typeof syntaxDependencies>,
) {
  const config = p.ownership?.configs ?? p.files?.configs ?? [];
  const gaps: Gap[] = [];
  const add = (ids: string[], files?: Set<string>) => {
    if (!ids.length) return;
    gaps.push({
      consumer,
      pack: p.name,
      rules: ids,
      reason: files
        ? "Syntax error in a source dependency"
        : "Syntax error in a configuration dependency",
      ...(files ? { affectedFiles: [...files].sort() } : {}),
    });
  };
  const fileRules = rules({
    ...p,
    scope: undefined,
    features: undefined,
    dtsContracts: undefined,
    selectors: undefined,
    participants: undefined,
  });
  const paths = new Set([
    p.ownership?.rule.id,
    ...(p.files?.trees ?? []).flatMap((t) => [
      t.constraints?.terminal.id,
      t.constraints?.unique.id,
      t.constraints?.consistent.id,
      t.branches?.groupRule.id,
      t.branches?.slotRule.id,
      t.traversal?.rule.id,
    ]),
    ...(p.files?.entryContracts ?? [])
      .filter((x) => x.kind === "excludeRole")
      .map((x) => x.rule.id),
    ...(p.manifest?.packages ?? []).map((x) => x.minimum?.rule.id),
  ]);
  if (
    config.some((file) => affected.inputs.has(path.posix.join(consumer, file)))
  )
    add(fileRules.map((r) => r.id));
  else {
    const graph = new Set(p.files?.graph?.contracts.map((x) => x.rule.id));
    add(
      fileRules
        .map((r) => r.id)
        .filter((id) => !paths.has(id) && !graph.has(id)),
      affected.inputs,
    );
    add([...graph], affected.connected);
  }
  const sourceRules = rules({
    ...p,
    ownership: undefined,
    files: undefined,
    manifest: undefined,
  });
  add(
    sourceRules.map((r) => r.id),
    p.scope || p.participants || p.features || p.dtsContracts
      ? affected.connected
      : affected.inputs,
  );
  return gaps;
}

export { syntaxDependencies, syntaxGaps };
