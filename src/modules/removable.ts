import ts from "typescript";
import { Language, unbox } from "../language";

// What is known about the nodes of one analysis, so that no node is judged twice.
// A function that calls itself has no constant result.
type Facts = {
  foldable: Map<ts.Node, boolean>;
  quits: Map<ts.Node, ts.Statement | undefined>;
};
const facts = new WeakMap<Language, Facts>();
function known(lang: Language): Facts {
  let all = facts.get(lang);
  if (!all) facts.set(lang, (all = { foldable: new Map(), quits: new Map() }));
  return all;
}
// Whether a bundler may know the value of an expression, such as a comparison
// with process.env or typeof window. The value of a parameter, of an await and
// of most calls is only known when the code runs.
function foldable(lang: Language, expr: ts.Expression, depth = 0): boolean {
  const e = unbox(expr);
  const { foldable: seen } = known(lang);
  const result = seen.get(e);
  if (result !== undefined) return result;
  lang.tick();
  seen.set(e, false);
  const value = mayFold(lang, e, depth);
  seen.set(e, value);
  return value;
}
function mayFold(lang: Language, e: ts.Expression, depth: number): boolean {
  const next = (x: ts.Expression) => foldable(lang, x, depth + 1);
  if (depth > 32) return true;
  if (ts.isAwaitExpression(e) || ts.isNewExpression(e)) return false;
  if (ts.isTypeOfExpression(e)) return true;
  if (ts.isPrefixUnaryExpression(e)) return next(e.operand);
  if (ts.isPropertyAccessExpression(e)) return next(e.expression);
  if (ts.isElementAccessExpression(e))
    return next(e.expression) && next(e.argumentExpression);
  if (ts.isCallExpression(e)) {
    const callee = unbox(e.expression);
    if (!ts.isIdentifier(callee))
      return next(callee) && e.arguments.every(next);
    // A bundler can put the constant result of a function in place of its call.
    let d: ts.Node | undefined = lang.declaration(callee);
    if (d && ts.isVariableDeclaration(d))
      d = d.initializer && unbox(d.initializer);
    if (!d || !ts.isFunctionLike(d) || !("body" in d) || !d.body) return false;
    const body = d.body as ts.ConciseBody;
    if (!ts.isBlock(body)) return next(body);
    const constant = (n: ts.Node): boolean =>
      ts.isReturnStatement(n)
        ? !n.expression || next(n.expression)
        : !ts.isFunctionLike(n) && !!ts.forEachChild(n, constant);
    const { foldable: seen } = known(lang);
    const result = seen.get(body) ?? (seen.set(body, false), constant(body));
    seen.set(body, result);
    return result;
  }
  if (ts.isBinaryExpression(e)) {
    const one = [
      ts.SyntaxKind.AmpersandAmpersandToken,
      ts.SyntaxKind.BarBarToken,
      ts.SyntaxKind.QuestionQuestionToken,
      ts.SyntaxKind.CommaToken,
    ].includes(e.operatorToken.kind);
    return one ? next(e.left) || next(e.right) : next(e.left) && next(e.right);
  }
  if (ts.isIdentifier(e)) {
    let d: ts.Node | undefined = lang.valueSymbol(e)?.declarations?.[0];
    while (
      d &&
      (ts.isBindingElement(d) ||
        ts.isObjectBindingPattern(d) ||
        ts.isArrayBindingPattern(d))
    )
      d = d.parent;
    if (d && ts.isParameter(d)) return false;
    if (d && ts.isVariableDeclaration(d))
      return !!d.initializer && next(d.initializer);
  }
  return true;
}
// Whether nothing after a statement runs, as far as a bundler may know.
function quits(lang: Language, st: ts.Statement | undefined): boolean {
  if (!st) return false;
  lang.tick();
  const any = (n: ts.Node): boolean =>
    ts.isReturnStatement(n) ||
    ts.isThrowStatement(n) ||
    (!ts.isFunctionLike(n) && !!ts.forEachChild(n, any));
  if (ts.isBlock(st)) return !!lastRun(lang, st);
  if (ts.isIfStatement(st)) {
    const one = quits(lang, st.thenStatement);
    const two = quits(lang, st.elseStatement);
    return (one && two) || ((one || two) && foldable(lang, st.expression));
  }
  if (ts.isForInStatement(st) || ts.isForOfStatement(st)) return false;
  if (ts.isWhileStatement(st))
    return foldable(lang, st.expression) && any(st.statement);
  if (ts.isForStatement(st))
    return (!st.condition || foldable(lang, st.condition)) && any(st.statement);
  return ts.isBreakOrContinueStatement(st) || any(st);
}
// The first statement of a block after which nothing runs.
function lastRun(lang: Language, block: ts.Block | ts.CaseOrDefaultClause) {
  const { quits: seen } = known(lang);
  if (!seen.has(block))
    seen.set(
      block,
      block.statements.find((st) => quits(lang, st)),
    );
  return seen.get(block);
}
// Whether a bundler may remove the code at a node: a branch whose condition it
// knows, or code after a statement that leaves the block.
function removable(lang: Language, node: ts.Node): boolean {
  for (let n = node; n.parent && !ts.isSourceFile(n); n = n.parent) {
    const { parent } = n;
    let test: ts.Expression | undefined;
    if (ts.isIfStatement(parent) || ts.isWhileStatement(parent))
      test = parent.expression;
    if (ts.isSwitchStatement(parent)) test = parent.expression;
    if (ts.isConditionalExpression(parent) || ts.isForStatement(parent))
      test = parent.condition;
    if (
      ts.isBinaryExpression(parent) &&
      [
        ts.SyntaxKind.AmpersandAmpersandToken,
        ts.SyntaxKind.BarBarToken,
        ts.SyntaxKind.QuestionQuestionToken,
      ].includes(parent.operatorToken.kind)
    )
      test = parent.left;
    if (test && test !== n && foldable(lang, test)) return true;
    // A function declaration is hoisted above the return.
    if (
      !ts.isFunctionDeclaration(n) &&
      (ts.isBlock(parent) || ts.isCaseOrDefaultClause(parent))
    ) {
      const last = lastRun(lang, parent);
      if (last && last.end <= n.pos) return true;
    }
  }
  return false;
}
// A bundler can drop an import() in a branch that a build setting switches off.
function guarded(n: ts.Node): boolean {
  for (let x = n.parent; x && !ts.isSourceFile(x); x = x.parent)
    if (
      ts.isIfStatement(x) ||
      ts.isConditionalExpression(x) ||
      ts.isSwitchStatement(x) ||
      ts.isIterationStatement(x, false) ||
      (ts.isBinaryExpression(x) &&
        [
          ts.SyntaxKind.AmpersandAmpersandToken,
          ts.SyntaxKind.BarBarToken,
          ts.SyntaxKind.QuestionQuestionToken,
        ].includes(x.operatorToken.kind)) ||
      // Code after a return in a branch may not run, and a bundler drops code
      // after a return.
      (ts.isBlock(x) &&
        x.statements.some(
          (st) =>
            ts.isIfStatement(st) ||
            ((ts.isReturnStatement(st) || ts.isThrowStatement(st)) &&
              st.end <= n.pos),
        ))
    )
      return true;
  return false;
}

export { removable, guarded };
