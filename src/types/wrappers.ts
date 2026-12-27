import ts from "typescript";

const PROMISE_WRAPPERS = new Set(["Promise", "PromiseLike", "Awaited"]);
const SINGLE_WRAPPERS = new Set([
  "Readonly",
  "NonNullable",
  "Required",
  "Partial",
]);
const ARRAY_WRAPPERS = new Set(["Array", "ReadonlyArray", "Set"]);
const SCALAR_NAMES = new Set([
  "string",
  "number",
  "boolean",
  "bigint",
  "symbol",
  "Date",
  "RegExp",
  "Buffer",
  "Uint8Array",
  "URL",
]);
const NON_ENTITY_NAMES = new Set([
  ...PROMISE_WRAPPERS,
  ...SINGLE_WRAPPERS,
  ...ARRAY_WRAPPERS,
  ...SCALAR_NAMES,
  "Record",
  "Map",
  "WeakMap",
  "WeakSet",
  "Object",
  "object",
  "Function",
  "Pick",
  "Omit",
  "Exclude",
  "Extract",
  "ReturnType",
  "Parameters",
  "Error",
  "unknown",
  "any",
  "never",
  "void",
  "null",
  "undefined",
]);
// Types that stand for the type in their first argument. The project names its
// own; a pack names those of its package, which count only when imported from it.
export type TypeWrappers = {
  names: ReadonlySet<string>;
  imported: ReadonlyMap<string, "single" | "list">;
  // Properties that hold the list of a page, such as "items" in { items, total }
  listKeys: ReadonlySet<string>;
};
const declaredWrappers = new WeakMap<ts.TypeChecker, TypeWrappers>();
export const declareWrappers = (
  checker: ts.TypeChecker,
  wrappers: TypeWrappers,
) => void declaredWrappers.set(checker, wrappers);
const holdsList = (checker: ts.TypeChecker, name: string | undefined) =>
  !!name && !!declaredWrappers.get(checker)?.listKeys.has(name);

function entityNameText(name: ts.EntityName): string {
  return ts.isIdentifier(name) ? name.text : name.right.text;
}

function wrapperKind(
  checker: ts.TypeChecker,
  node: ts.EntityName,
): "single" | "list" | undefined {
  const wrappers = declaredWrappers.get(checker);
  if (!wrappers) return undefined;
  if (wrappers.names.has(entityNameText(node))) return "single";
  if (!wrappers.imported.size) return undefined;
  const [root, member] = ts.isQualifiedName(node)
    ? [node.left, node.right.text]
    : [node, undefined];
  for (const d of checker.getSymbolAtLocation(root)?.declarations ?? []) {
    let clause: ts.Node = d;
    while (clause && !ts.isImportDeclaration(clause)) clause = clause.parent;
    if (!clause || !ts.isStringLiteral(clause.moduleSpecifier)) continue;
    const name = ts.isImportSpecifier(d)
      ? !member && (d.propertyName ?? d.name).text
      : ts.isNamespaceImport(d) && member;
    const kind =
      name && wrappers.imported.get(clause.moduleSpecifier.text + "#" + name);
    if (kind) return kind;
  }
  return undefined;
}

export {
  PROMISE_WRAPPERS,
  SINGLE_WRAPPERS,
  ARRAY_WRAPPERS,
  SCALAR_NAMES,
  NON_ENTITY_NAMES,
  declaredWrappers,
  holdsList,
  entityNameText,
  wrapperKind,
};
