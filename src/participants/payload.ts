import ts from "typescript";
import { Failure, Fields, Language, place, relative, unbox } from "../language";
import { Context } from "../model";
import { Selector } from "../pack";

// Keep only option names in diagnostics. A type annotation does not prove
// that a receiver runs the referenced package implementation.
export function checkPayload(
  c: Context,
  lang: Language,
  node: ts.Node,
  s: NonNullable<Selector["payloadOptions"]>,
  origin: string,
  member?: string,
  injected?: boolean,
) {
  if (
    !ts.isCallExpression(node) ||
    !ts.isPropertyAccessExpression(node.expression)
  ) {
    c.inapplicable(s.rule, place(node));
    return;
  }
  const file = relative(node);
  const key = JSON.stringify([file, origin, member]);
  const scoped = c.partition(file, key);
  const unknown = () => {
    scoped.gap("Unresolved payload or options", place(node), [s.rule.id]);
    scoped.check(
      s.rule,
      key,
      place(node),
      false,
      "Unresolved payload or options",
    );
  };
  const receiver = construction(lang, node, origin);
  if (!receiver && !injected) return unknown();
  const arg = node.arguments[s.payload];
  const payload = arg && lang.value(arg);
  if (payload instanceof Failure) return unknown();
  if (typeof payload !== "string") {
    scoped.inapplicable(s.rule, place(node));
    return;
  }
  const option = node.arguments[s.options];
  const init = receiver?.arguments?.[0];
  // The defaults of an injected object are set where it is registered.
  const config = receiver
    ? init && lang.value(init)
    : new Failure("registered elsewhere");
  const defaults = config instanceof Fields ? config.read(s.defaults) : config;
  const sources = [defaults, option && lang.value(option)];
  const invalid = sources.some(
    (x) => x instanceof Fields && s.objectOnly.some((k) => x.has(k)),
  );
  if (
    !invalid &&
    sources.some((x) => x != null && (!(x instanceof Fields) || x.opaque))
  )
    return unknown();
  scoped.check(
    s.rule,
    key,
    place(node),
    invalid,
    "Object-only options with a string payload",
    receiver && [place(receiver)],
  );
}

export function construction(
  lang: Language,
  node: ts.CallExpression,
  origin: string,
) {
  if (
    !ts.isPropertyAccessExpression(node.expression) ||
    ts.isOptionalChain(node)
  )
    return;
  let expr: ts.Expression = node;
  if (ts.isAwaitExpression(expr.parent)) expr = expr.parent;
  const st = expr.parent;
  if (
    !(ts.isExpressionStatement(st) && ts.isSourceFile(st.parent)) &&
    !(
      ts.isVariableDeclaration(st) &&
      ts.isVariableStatement(st.parent.parent) &&
      ts.isSourceFile(st.parent.parent.parent)
    )
  )
    return;
  let receiver = unbox(node.expression.expression);
  for (let i = 0; i < 8; i++) {
    if (ts.isPropertyAccessExpression(receiver) && !ts.isOptionalChain(receiver)) {
      receiver = unbox(receiver.expression);
      continue;
    }
    if (ts.isIdentifier(receiver)) {
      const d = lang.declaration(receiver);
      if (d && ts.isBindingElement(d)) {
        let cur: ts.BindingElement = d;
        let decl: ts.VariableDeclaration | undefined;
        for (let j = 0; j < 8; j++) {
          if (cur.dotDotDotToken || cur.initializer) return;
          if (!ts.isObjectBindingPattern(cur.parent)) return;
          const owner = cur.parent.parent;
          if (ts.isVariableDeclaration(owner)) {
            decl = owner;
            break;
          }
          if (ts.isBindingElement(owner)) {
            cur = owner;
            continue;
          }
          return;
        }
        if (
          !decl ||
          !decl.initializer ||
          !(decl.parent.flags & ts.NodeFlags.Const) ||
          !ts.isSourceFile(decl.parent.parent.parent) ||
          decl.getSourceFile() !== node.getSourceFile() ||
          decl.end >= node.pos ||
          lang.modified(decl)
        )
          return;
        receiver = unbox(decl.initializer);
        continue;
      }
      if (
        !d ||
        !ts.isVariableDeclaration(d) ||
        !d.initializer ||
        !(d.parent.flags & ts.NodeFlags.Const) ||
        !ts.isSourceFile(d.parent.parent.parent) ||
        d.getSourceFile() !== node.getSourceFile() ||
        d.end >= node.pos ||
        lang.modified(d)
      )
        return;
      receiver = unbox(d.initializer);
      continue;
    }
    break;
  }
  if (
    !ts.isNewExpression(receiver) ||
    lang.origin(receiver.expression) !== origin ||
    node.arguments.some(ts.isSpreadElement)
  )
    return;
  return receiver;
}
