import ts from "typescript";
import { Language, unbox } from "../language";

type Fn = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;
export function callable(
  lang: Language,
  decl?: ts.Declaration,
  depth = 0,
  seen = new Set<ts.Node>(),
): Fn | undefined {
  if (!decl || depth > 16 || seen.has(decl) || lang.modified(decl)) return;
  seen.add(decl);
  let node: ts.Node = decl;
  if (ts.isVariableDeclaration(node)) {
    if (!node.initializer || !(node.parent.flags & ts.NodeFlags.Const)) return;
    node = unbox(node.initializer);
  } else if (ts.isExportAssignment(node)) node = unbox(node.expression);
  if (ts.isIdentifier(node))
    return callable(lang, lang.declaration(node), depth + 1, seen);
  if (
    (ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node)) &&
    node.body &&
    !node.asteriskToken
  )
    return node;
}

// An argument is a possible callee only when the function body actually
// dispatches it. Keep bindings per invocation and retain the entry witness.
type Destination = Fn | string | boolean | undefined;
type Bindings = Map<ts.Declaration, Destination>;
function destination(
  lang: Language,
  expr: ts.Expression,
  env: Bindings,
  depth = 0,
): Destination {
  lang.tick();
  if (depth > 32) return;
  const e = unbox(expr);
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e))
    return callable(lang, e);
  if (
    e.kind === ts.SyntaxKind.TrueKeyword ||
    e.kind === ts.SyntaxKind.FalseKeyword
  )
    return e.kind === ts.SyntaxKind.TrueKeyword;
  // Follow returned imports only through a single synchronous return.
  // Returning the function itself is not evidence that it ran.
  if (
    ts.isCallExpression(e) &&
    !ts.isOptionalChain(e) &&
    !e.arguments.some(ts.isSpreadElement)
  ) {
    const target = destination(lang, e.expression, env, depth + 1);
    if (
      typeof target !== "object" ||
      !target.body ||
      target.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
    )
      return;
    const body = target.body;
    const result = !ts.isBlock(body)
      ? body
      : body.statements.length === 1 && ts.isReturnStatement(body.statements[0])
        ? body.statements[0].expression
        : undefined;
    if (!result) return;
    const bindings = new Map(env);
    for (const [i, param] of target.parameters.entries()) {
      if (
        !ts.isIdentifier(param.name) ||
        param.dotDotDotToken ||
        param.initializer
      )
        return;
      const arg = e.arguments[i];
      bindings.set(
        param,
        arg ? destination(lang, arg, env, depth + 1) : undefined,
      );
    }
    const value = destination(lang, result, bindings, depth + 1);
    return typeof value === "string" ? value : undefined;
  }
  if (!ts.isIdentifier(e) && !ts.isPropertyAccessExpression(e)) return;
  const d = lang.declaration(e);
  if (d && lang.modified(d)) return;
  if (d && env.has(d)) return env.get(d);
  if (
    d &&
    ts.isVariableDeclaration(d) &&
    ts.isIdentifier(d.name) &&
    d.initializer &&
    d.parent.flags & ts.NodeFlags.Const
  )
    return destination(lang, d.initializer, env, depth + 1);
  return lang.origin(e) ?? callable(lang, d);
}
function resolveEntry(
  lang: Language,
  decl?: ts.Declaration,
): { fn: Fn; env: Bindings } | undefined {
  const direct = callable(lang, decl);
  if (direct) return { fn: direct, env: new Map() };
  if (!decl || lang.modified(decl)) return;
  let expr: ts.Expression | undefined;
  if (
    ts.isVariableDeclaration(decl) &&
    decl.initializer &&
    decl.parent.flags & ts.NodeFlags.Const
  )
    expr = unbox(decl.initializer);
  else if (ts.isExportAssignment(decl)) expr = unbox(decl.expression);
  if (
    !expr ||
    !ts.isCallExpression(expr) ||
    ts.isOptionalChain(expr) ||
    expr.arguments.some(ts.isSpreadElement)
  )
    return;
  const calleeNode = unbox(expr.expression);
  const wrapper =
    ts.isArrowFunction(calleeNode) || ts.isFunctionExpression(calleeNode)
      ? callable(lang, calleeNode)
      : callable(lang, lang.declaration(calleeNode));
  if (
    !wrapper?.body ||
    wrapper.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
  )
    return;
  let returned: ts.Expression | undefined;
  if (!ts.isBlock(wrapper.body)) returned = unbox(wrapper.body);
  else if (
    wrapper.body.statements.length === 1 &&
    ts.isReturnStatement(wrapper.body.statements[0]) &&
    wrapper.body.statements[0].expression
  )
    returned = unbox(wrapper.body.statements[0].expression);
  if (
    !returned ||
    (!ts.isArrowFunction(returned) && !ts.isFunctionExpression(returned)) ||
    !returned.body ||
    returned.asteriskToken
  )
    return;
  const env: Bindings = new Map();
  for (const [i, p] of wrapper.parameters.entries()) {
    if (!ts.isIdentifier(p.name) || p.dotDotDotToken) continue;
    const arg = expr.arguments[i] ?? p.initializer;
    if (arg) env.set(p, destination(lang, arg, new Map()));
  }
  return { fn: returned, env };
}

export { type Fn, type Bindings, destination, resolveEntry };
