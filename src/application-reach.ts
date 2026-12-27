import ts from "typescript";
import { Language, relative, unbox } from "./language";
import type { Class } from "./application-access";

// The exported class behind a module reference or a call to its factory.
export function moduleOrigin(lang: Language, node: ts.Expression) {
  let e = unbox(node);
  if (ts.isAwaitExpression(e)) e = unbox(e.expression);
  if (ts.isCallExpression(e)) e = unbox(e.expression);
  while (ts.isPropertyAccessExpression(e) && !lang.origin(e))
    e = unbox(e.expression);
  return lang.origin(e);
}
// "**/*.service{.ts,.js}" lets a dependency load the file on its own.
// shortcut: "*" and "other/*" are taken for texts or other folders. Compare
// whole paths when a package loads the project like this.
function loads(pattern: string, file: string) {
  // "(?" only starts a group of a regular expression.
  if (!pattern.includes("*") || pattern.includes("(?")) return false;
  const last = pattern.slice(pattern.lastIndexOf("/") + 1);
  if (last === "*") {
    const folder = (path: string) => path.split("/").at(-2);
    return !!folder(pattern) && folder(pattern) === folder(file);
  }
  if (last.length > 128 || last.split("*").length > 6 || /[@!+*?]\(/.test(last))
    return !/\s/.test(last);
  const group = (text: string) =>
    text.replace(
      /\\\{([^{}]*)\\\}/g,
      (_, items: string) => "(?:" + items.replaceAll(",", "|") + ")",
    );
  try {
    const name = new RegExp(
      "^" +
        group(group(last.replace(/[.+^$()|\\{}]/g, "\\$&")))
          .replace(/\?(?!:)/g, ".")
          .replace(/\*+/g, ".*") +
        "$",
    );
    const source = file.slice(file.lastIndexOf("/") + 1);
    return [source, source.replace(/ts(x?)$/, "js$1")].some((x) =>
      name.test(x),
    );
  } catch {
    return true;
  }
}
type Loaded = { files: Set<ts.SourceFile>; objects: Set<ts.Symbol> };
// The project files that run together with this one, and the modules that they
// load as one object. Undefined if an import can load any file.
export function loadedFiles(
  lang: Language,
  from: ts.SourceFile,
  dependency: (spec: string) => boolean,
): Loaded | undefined {
  const files = new Set([from]);
  const objects = new Set<ts.Symbol>();
  const follow = (spec: ts.Expression | undefined, object: boolean) => {
    if (!spec || !ts.isStringLiteralLike(spec)) return false;
    const module = lang.checker.getSymbolAtLocation(spec);
    if (!module) return spec.text.endsWith(".json") || dependency(spec.text);
    for (const d of module.declarations ?? [])
      if (ts.isSourceFile(d)) files.add(d);
    if (object) objects.add(module);
    return true;
  };
  for (const sf of files) {
    // This file belongs to another package of the repository.
    if (!lang.local(sf)) return;
    for (const s of sf.statements) {
      if (
        (ts.isImportDeclaration(s) && s.importClause?.isTypeOnly) ||
        (ts.isExportDeclaration(s) && s.isTypeOnly)
      )
        continue;
      const clause = ts.isImportDeclaration(s)
        ? s.importClause?.namedBindings
        : ts.isExportDeclaration(s)
          ? s.exportClause
          : undefined;
      if (
        (ts.isImportDeclaration(s) ||
          (ts.isExportDeclaration(s) && s.moduleSpecifier)) &&
        !follow(
          s.moduleSpecifier,
          !!clause &&
            (ts.isNamespaceImport(clause) || ts.isNamespaceExport(clause)),
        )
      )
        return;
      if (
        ts.isImportEqualsDeclaration(s) &&
        ts.isExternalModuleReference(s.moduleReference) &&
        !follow(s.moduleReference.expression, true)
      )
        return;
    }
    for (const n of lang.syntax(sf).sites) {
      lang.tick();
      if (
        ts.isCallExpression(n) &&
        (n.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(n.expression) && n.expression.text === "require")) &&
        !follow(n.arguments[0], true)
      )
        return;
    }
  }
  return { files, objects };
}
// Whether any of these files can give the class to other code. Types, imports
// and the metadata of the framework only name it.
export function passesOn(
  lang: Language,
  { files, objects }: Loaded,
  target: Class,
  framework: (origin: string) => boolean,
) {
  const name = target.name?.text;
  if (!name) return true;
  const names = (n: ts.Identifier): boolean => {
    const { parent } = n;
    if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent))
      return !parent.propertyName;
    if (
      parent === target ||
      ts.isImportClause(parent) ||
      (ts.findAncestor(n, ts.isTypeNode)?.kind !==
        ts.SyntaxKind.ExpressionWithTypeArguments &&
        ts.isPartOfTypeNode(n))
    )
      return true;
    if (
      ts.isPropertyAccessExpression(parent) &&
      parent.expression === n &&
      parent.name.text === "name"
    )
      return !target.members.some((m) => m.name?.getText() === "name");
    let x: ts.Node = n;
    for (; ; x = x.parent) {
      const up: ts.Node = x.parent;
      if (ts.isCallExpression(up)) {
        const origin = up.expression !== x && lang.origin(up.expression);
        if (!origin || !framework(origin)) return false;
        if (ts.isDecorator(up.parent)) return true;
      } else if (
        !ts.isObjectLiteralExpression(up) &&
        !ts.isArrayLiteralExpression(up) &&
        !ts.isPropertyAssignment(up) &&
        !ts.isShorthandPropertyAssignment(up) &&
        !ts.isParenthesizedExpression(up) &&
        !ts.isArrowFunction(up)
      )
        return false;
    }
  };
  const visit = (n: ts.Node): boolean => {
    lang.tick();
    return ts.isIdentifier(n)
      ? n.text === name && lang.declaration(n) === target && !names(n)
      : !!ts.forEachChild(n, visit);
  };
  for (const module of objects)
    for (const x of lang.checker.getExportsOfModule(module)) {
      const symbol =
        x.flags & ts.SymbolFlags.Alias ? lang.checker.getAliasedSymbol(x) : x;
      if (symbol.declarations?.includes(target)) return true;
    }
  for (const sf of files) {
    lang.tick();
    for (const [, , pattern] of sf.text.matchAll(
      /(["'`])([^"'`\n]*\*[^"'`\n]*)\1/g,
    ))
      if (loads(pattern, relative(target))) return true;
    // A default import can have any name.
    for (const s of sf.statements)
      if (
        ts.isImportDeclaration(s) &&
        s.importClause?.name &&
        s.importClause.name.text !== name &&
        lang.declaration(s.importClause.name) === target
      )
        return true;
    if (sf.text.includes(name) && visit(sf)) return true;
  }
  return false;
}
// A dependency can only provide a project class that its inputs reach.
// Code that cannot be followed may reach anything.
// shortcut: a dependency that loads a whole folder from a plain path is not
// seen. Read such paths when a package does this.
export function reaches(
  lang: Language,
  from: ts.Expression,
  target: Class,
  dependency: (spec: string) => boolean,
) {
  const seen = new Set<ts.Node>([from]);
  function visit(n: ts.Node): boolean {
    lang.tick();
    if (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) return false;
    if (
      n === target ||
      ((ts.isStringLiteralLike(n) || ts.isTemplateTail(n)) &&
        loads(n.text, relative(target))) ||
      n.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isExportDeclaration(n) && n.moduleSpecifier)
    )
      return true;
    if (!ts.isIdentifier(n)) return !!ts.forEachChild(n, visit);
    const symbol = lang.valueSymbol(n);
    // `export default …` is no value declaration.
    const [assigned] =
      (symbol &&
        symbol.flags & ts.SymbolFlags.Alias &&
        lang.checker.getAliasedSymbol(symbol).declarations) ||
      [];
    const d =
      lang.declaration(n) ??
      (assigned && ts.isExportAssignment(assigned) ? assigned : undefined);
    if (d) {
      // The caller of a function that is not followed can pass anything.
      const given =
        ts.isParameter(d) && !ts.findAncestor(d, (x) => seen.has(x));
      seen.add(d);
      return given || !!lang.modified(d);
    }
    let link: ts.Node | undefined = symbol?.declarations?.[0];
    while (link && !ts.isImportDeclaration(link)) link = link.parent;
    return link
      ? !link.importClause?.isTypeOnly &&
          !dependency((link.moduleSpecifier as ts.StringLiteral).text)
      : n.text === "require";
  }
  for (const n of seen) if (visit(n)) return true;
  return false;
}
