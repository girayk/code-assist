import ts from "typescript";
import { unbox } from "../language";
import { prologue } from "../sites";
import { runtimeExports } from "../exports";

type Exports = ReturnType<typeof runtimeExports>;
type Shape = "async" | "sync" | "value" | "unknown";
const marked = (sf: ts.SourceFile, directive: string) =>
  prologue(sf.statements).some((x) => x.text === directive);
function shape(decl: ts.Declaration): Shape {
  let node: ts.Node = decl;
  if (ts.isVariableDeclaration(node)) {
    if (!node.initializer || !(node.parent.flags & ts.NodeFlags.Const))
      return "unknown";
    node = unbox(node.initializer);
  } else if (ts.isExportAssignment(node)) node = unbox(node.expression);
  if (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node)
  ) {
    if (!node.body || node.asteriskToken) return "unknown";
    return node.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
      ? "async"
      : "sync";
  }
  if (
    ts.isStringLiteralLike(node) ||
    ts.isNumericLiteral(node) ||
    ts.isObjectLiteralExpression(node) ||
    ts.isArrayLiteralExpression(node) ||
    [
      ts.SyntaxKind.TrueKeyword,
      ts.SyntaxKind.FalseKeyword,
      ts.SyntaxKind.NullKeyword,
    ].includes(node.kind)
  )
    return "value";
  return "unknown";
}
// Build tools look for the function keyword in the syntax. Parentheses, a type
// assertion or a separate export can hide a plain function from them.
function hiddenFunction(decl: ts.Declaration, list: boolean): boolean {
  if (ts.isExportAssignment(decl)) return false;
  if (
    ts.isVariableDeclaration(decl) &&
    decl.initializer &&
    unbox(decl.initializer) !== decl.initializer
  )
    return true;
  const st = ts.isVariableDeclaration(decl) ? decl.parent.parent : decl;
  return (
    !list &&
    !(
      ts.canHaveModifiers(st) &&
      ts.getModifiers(st)?.some((x) => x.kind === ts.SyntaxKind.ExportKeyword)
    )
  );
}

export { type Exports, type Shape, marked, shape, hiddenFunction };
