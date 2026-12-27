import ts from "typescript";
import { Language } from "../language";
import { FileMap } from "../pack";
import { unbox } from "../language";
import { callable } from "../flows";

// Record literal guard syntax only. Never query the environment or
// attribute an import inside a nested callback to the enclosing hook.
function hookBranches(
  lang: Language,
  body: ts.Node,
  guard: NonNullable<NonNullable<FileMap["hooks"]>[number]["guard"]>,
) {
  const branches: string[] = [];
  let dynamicImports = 0;
  function visit(n: ts.Node) {
    lang.tick();
    if (ts.isFunctionLike(n)) return;
    if (
      ts.isCallExpression(n) &&
      n.expression.kind === ts.SyntaxKind.ImportKeyword
    )
      dynamicImports++;
    if (ts.isIfStatement(n)) {
      const expr = unbox(n.expression);
      if (
        ts.isBinaryExpression(expr) &&
        expr.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
        ts.isStringLiteralLike(expr.right) &&
        guard.values.includes(expr.right.text)
      ) {
        let obj = unbox(expr.left);
        const keys: string[] = [];
        while (ts.isPropertyAccessExpression(obj)) {
          keys.unshift(obj.name.text);
          obj = unbox(obj.expression);
        }
        if (
          ts.isIdentifier(obj) &&
          !lang.checker.getSymbolAtLocation(obj) &&
          !lang.globalWrites.has(obj.text) &&
          JSON.stringify([obj.text, ...keys]) === JSON.stringify(guard.path)
        )
          branches.push(expr.right.text);
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(body);
  return { branches, dynamicImports };
}

// A direct, immutable literal can prove a non-callable hook. An unresolved
// expression may still evaluate to a function or an absent hook.
function invalidHook(lang: Language, decl: ts.Declaration | undefined) {
  if (callable(lang, decl)) return false;
  if (
    !decl ||
    !ts.isVariableDeclaration(decl) ||
    !ts.isIdentifier(decl.name) ||
    !decl.initializer ||
    !(decl.parent.flags & ts.NodeFlags.Const) ||
    lang.modified(decl)
  )
    return;
  const init = unbox(decl.initializer);
  if (ts.isStringLiteralLike(init)) return !!init.text;
  if (ts.isNumericLiteral(init)) return !!Number(init.text);
  if (
    init.kind === ts.SyntaxKind.FalseKeyword ||
    init.kind === ts.SyntaxKind.NullKeyword
  )
    return false;
  if (
    init.kind === ts.SyntaxKind.TrueKeyword ||
    ts.isArrayLiteralExpression(init) ||
    ts.isObjectLiteralExpression(init)
  )
    return true;
}

export { hookBranches, invalidHook };
