import ts from "typescript";
import type { Language, Place } from "./language";
import { place } from "./language";
type Info = {
  values: Map<string, Place>;
  targets: Map<string, ts.Declaration>;
  opaque: boolean;
};
export function moduleFile(lang: Language, spec: ts.Expression) {
  if (!ts.isStringLiteralLike(spec)) return;
  const target = lang.checker.getSymbolAtLocation(spec)?.valueDeclaration;
  if (target && ts.isSourceFile(target) && lang.local(target)) return target;
}
export function runtimeExports(
  lang: Language,
  sf: ts.SourceFile,
  stack = new Set<ts.SourceFile>(),
  memo = new Map<ts.SourceFile, Map<number, Info>>(),
): Info {
  const values = new Map<string, Place>();
  const targets = new Map<string, ts.Declaration>();
  let opaque = false;
  const module = lang.checker.getSymbolAtLocation(sf);
  if (stack.has(sf) || stack.size >= 32)
    return { values, targets, opaque: true };
  // Reuse only complete subtrees at the same remaining depth. A cycle can
  // make a partial result depend on which ancestors were visited first.
  const levels = memo.get(sf) ?? new Map<number, Info>();
  const cached = levels.get(stack.size);
  if (cached) return cached;
  memo.set(sf, levels);
  stack.add(sf);
  const stars = new Map<string, ts.Declaration>();
  const ambiguous = new Set<string>();
  for (const st of sf.statements) {
    lang.tick();
    if (
      !ts.isExportDeclaration(st) ||
      st.isTypeOnly ||
      !st.moduleSpecifier ||
      st.exportClause
    )
      continue;
    const child = moduleFile(lang, st.moduleSpecifier);
    if (!child) {
      opaque = true;
      continue;
    }
    const nested = runtimeExports(lang, child, stack, memo);
    if (nested.opaque) opaque = true;
    for (const [name, decl] of nested.targets) {
      lang.tick();
      if (name === "default") continue;
      if (stars.has(name) && stars.get(name) !== decl) ambiguous.add(name);
      stars.set(name, decl);
    }
  }
  stack.delete(sf);
  for (let symbol of module ? lang.checker.getExportsOfModule(module) : []) {
    lang.tick();
    const name = symbol.name;
    const original = symbol.declarations?.[0];
    if (!original) {
      opaque = true;
      continue;
    }
    if (original.getSourceFile() !== sf) {
      if (ambiguous.has(name)) {
        opaque = true;
        continue;
      }
      if (!stars.has(name)) continue;
    }
    const seen = new Set<ts.Symbol>();
    let erased = false;
    while (symbol.flags & ts.SymbolFlags.Alias) {
      if (seen.has(symbol)) {
        opaque = true;
        break;
      }
      seen.add(symbol);
      const d = symbol.declarations?.[0];
      if (
        d &&
        ((ts.isExportSpecifier(d) &&
          (d.isTypeOnly || d.parent.parent.isTypeOnly)) ||
          (ts.isImportSpecifier(d) &&
            (d.isTypeOnly || d.parent.parent.isTypeOnly)) ||
          (ts.isImportClause(d) && d.isTypeOnly))
      ) {
        erased = true;
        break;
      }
      const next = lang.checker.getImmediateAliasedSymbol(symbol);
      if (!next) {
        opaque = true;
        break;
      }
      symbol = next;
    }
    if (erased || symbol.flags & ts.SymbolFlags.Alias) continue;
    if (!symbol.valueDeclaration || !symbol.declarations?.length) {
      if (!(symbol.flags & ts.SymbolFlags.Type)) opaque = true;
      continue;
    }
    if (
      !(symbol.flags & ts.SymbolFlags.Value) ||
      symbol.declarations.some(
        (d) =>
          ts.canHaveModifiers(d) &&
          ts
            .getModifiers(d)
            ?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword),
      )
    )
      continue;
    if (!lang.local(symbol.valueDeclaration.getSourceFile())) {
      opaque = true;
      continue;
    }
    targets.set(name, symbol.valueDeclaration);
    values.set(
      name,
      original.getSourceFile() === sf ? place(original) : place(sf),
    );
  }
  const result = { values, opaque, targets };
  if (!opaque) levels.set(stack.size, result);
  return result;
}
