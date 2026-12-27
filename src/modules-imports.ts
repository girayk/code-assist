import ts from "typescript";
import { Language, Place, place } from "./language";
import { moduleFile } from "./exports";
import { removable, guarded } from "./modules-removable";

// Keep only imports with runtime use and explicit value re-exports. Type
// references, unused imports and erased re-exports do not create a path.
function imports(lang: Language, sf: ts.SourceFile) {
  const read = new Set<ts.Symbol>();
  // Read by code that no bundler removes.
  const kept = new Set<ts.Symbol>();
  const exported = new Set<ts.Symbol>();
  const result: {
    target?: ts.SourceFile;
    site: Place;
    dynamic?: boolean;
    conditional?: boolean;
    guarded?: boolean;
    // The exports that the code of this file certainly reads by name.
    names?: string[];
  }[] = [];
  // Keep unresolved relative script edges visible. Bare external packages
  // and explicit assets cannot supply local script contracts.
  const unresolved = (spec: ts.Expression) =>
    !ts.isStringLiteralLike(spec) ||
    (/^\.\.?\//.test(spec.text) &&
      (!/\.[^/]+$/.test(spec.text) ||
        /\.([cm]?[jt]s|[jt]sx)$/.test(spec.text)));
  function edge(
    spec: ts.Expression,
    site: Place,
    dynamic = false,
    conditional = false,
    guarded = false,
    names?: string[],
  ) {
    const target = moduleFile(lang, spec);
    if (target || unresolved(spec))
      result.push({ site, target, dynamic, conditional, guarded, names });
  }
  function direct(n: ts.Node): boolean {
    let current = n;
    for (;;) {
      const parent = current.parent;
      if (!parent) return false;
      if (ts.isSourceFile(parent)) return true;
      if (ts.isFunctionLike(parent)) {
        if (
          !(
            ts.isFunctionDeclaration(parent) ||
            ts.isFunctionExpression(parent) ||
            ts.isArrowFunction(parent)
          ) ||
          parent.asteriskToken
        )
          return false;
        if (ts.isExportAssignment(parent.parent)) return true;
        const st = ts.isVariableDeclaration(parent.parent)
          ? parent.parent.parent.parent
          : parent;
        return (
          ts.isSourceFile(st.parent) &&
          ts.canHaveModifiers(st) &&
          !!ts
            .getModifiers(st)
            ?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
        );
      }
      if (ts.isBlock(parent)) {
        if (!ts.isFunctionLike(parent.parent)) return false;
        for (const st of parent.statements) {
          if (st === current) break;
          if (!ts.isVariableStatement(st) && !ts.isExpressionStatement(st))
            return false;
        }
      } else if (
        !ts.isAwaitExpression(parent) &&
        !ts.isParenthesizedExpression(parent) &&
        !ts.isVariableDeclaration(parent) &&
        !ts.isVariableDeclarationList(parent) &&
        !ts.isVariableStatement(parent) &&
        !ts.isExpressionStatement(parent) &&
        !ts.isReturnStatement(parent) &&
        !ts.isPropertyAccessExpression(parent) &&
        !(ts.isCallExpression(parent) && parent.expression === current)
      )
        return false;
      current = parent;
    }
  }
  const scan = (n: ts.Node) => {
    lang.tick();
    if (
      ts.isTypeNode(n) ||
      ts.isImportDeclaration(n) ||
      ts.isInterfaceDeclaration(n) ||
      ts.isTypeAliasDeclaration(n)
    )
      return;
    if (
      (ts.isExportDeclaration(n) && n.isTypeOnly) ||
      (ts.isExportSpecifier(n) && n.isTypeOnly)
    )
      return;
    if (
      ts.isCallExpression(n) &&
      n.expression.kind === ts.SyntaxKind.ImportKeyword &&
      n.arguments.length
    ) {
      edge(n.arguments[0], place(n), true, !direct(n), guarded(n));
    }
    if (ts.isExportSpecifier(n) && !n.parent.parent.moduleSpecifier) {
      const target = lang.checker.getExportSpecifierLocalTargetSymbol(n);
      if (target) exported.add(target);
    }
    if (ts.isIdentifier(n)) {
      const sym = ts.isShorthandPropertyAssignment(n.parent)
        ? lang.checker.getShorthandAssignmentValueSymbol(n.parent)
        : lang.checker.getSymbolAtLocation(n);
      if (sym) {
        read.add(sym);
        // Only the names of imports count below.
        if (
          sym.flags & ts.SymbolFlags.Alias &&
          !kept.has(sym) &&
          !removable(lang, n)
        )
          kept.add(sym);
      }
    }
    ts.forEachChild(n, scan);
  };
  scan(sf);
  const live = (name: ts.Identifier) => {
    const symbol = lang.checker.getSymbolAtLocation(name);
    return !!symbol && (read.has(symbol) || exported.has(symbol));
  };
  const reads = (name: ts.Identifier) =>
    kept.has(lang.checker.getSymbolAtLocation(name)!);

  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) && !ts.isExportDeclaration(st)) continue;
    if (!st.moduleSpecifier) continue;
    const names: string[] = [];
    if (ts.isImportDeclaration(st)) {
      const clause = st.importClause;
      if (clause?.isTypeOnly) continue;
      if (clause) {
        const bindings = clause.namedBindings;
        const active =
          (clause.name && live(clause.name)) ||
          (bindings &&
            (ts.isNamespaceImport(bindings)
              ? live(bindings.name)
              : bindings.elements.some((e) => !e.isTypeOnly && live(e.name))));
        if (!active) continue;
        if (clause.name && reads(clause.name)) names.push("default");
        if (bindings && ts.isNamedImports(bindings))
          for (const e of bindings.elements)
            if (!e.isTypeOnly && reads(e.name))
              names.push((e.propertyName ?? e.name).text);
      }
    } else if (
      st.isTypeOnly ||
      (st.exportClause &&
        ts.isNamedExports(st.exportClause) &&
        st.exportClause.elements.every((e) => e.isTypeOnly))
    )
      continue;
    edge(st.moduleSpecifier, place(st), false, false, false, names);
  }
  return result;
}

export { imports };
