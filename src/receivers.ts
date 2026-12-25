import ts from "typescript";
import { Fields, Language, Value, unbox, place, Place } from "./language";
import { callable } from "./flows";

type Body = ts.SourceFile | ts.Block;
function immediate(expr: ts.Expression) {
  let e = unbox(expr);
  while (ts.isAwaitExpression(e) || ts.isVoidExpression(e))
    e = unbox(e.expression);
  return e;
}
function isProcessArgv1(expr: ts.Expression): boolean {
  const u = unbox(expr);
  return (
    ts.isElementAccessExpression(u) &&
    ts.isNumericLiteral(unbox(u.argumentExpression)) &&
    unbox(u.argumentExpression).getText() === "1" &&
    ts.isPropertyAccessExpression(unbox(u.expression)) &&
    unbox(u.expression).getText() === "process.argv"
  );
}

function isImportMetaUrl(expr: ts.Expression): boolean {
  const u = unbox(expr);
  return (
    ts.isPropertyAccessExpression(u) &&
    u.name.text === "url" &&
    ts.isMetaProperty(unbox(u.expression)) &&
    (unbox(u.expression) as ts.MetaProperty).keywordToken ===
      ts.SyntaxKind.ImportKeyword
  );
}

function isFileUrlToPathImportMetaUrl(expr: ts.Expression): boolean {
  const u = unbox(expr);
  return (
    ts.isCallExpression(u) &&
    u.arguments.length === 1 &&
    isImportMetaUrl(u.arguments[0]) &&
    ((ts.isIdentifier(u.expression) && u.expression.text === "fileURLToPath") ||
      (ts.isPropertyAccessExpression(u.expression) &&
        u.expression.name.text === "fileURLToPath"))
  );
}

export function isDirectMainGuard(expr: ts.Expression): boolean {
  const u = unbox(expr);
  // import.meta.main (Node 22.18+, Bun, Deno)
  if (
    ts.isPropertyAccessExpression(u) &&
    u.name.text === "main" &&
    ts.isMetaProperty(unbox(u.expression)) &&
    (unbox(u.expression) as ts.MetaProperty).keywordToken ===
      ts.SyntaxKind.ImportKeyword
  ) {
    return true;
  }
  if (
    ts.isBinaryExpression(u) &&
    u.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
  ) {
    // process.argv[1] === fileURLToPath(import.meta.url)
    if (
      (isProcessArgv1(u.left) && isFileUrlToPathImportMetaUrl(u.right)) ||
      (isProcessArgv1(u.right) && isFileUrlToPathImportMetaUrl(u.left))
    ) {
      return true;
    }
    // require.main === module
    const isReqMain = (e: ts.Expression) => {
      const x = unbox(e);
      return (
        ts.isPropertyAccessExpression(x) &&
        ts.isIdentifier(x.expression) &&
        x.expression.text === "require" &&
        x.name.text === "main"
      );
    };
    const isModule = (e: ts.Expression) => {
      const x = unbox(e);
      return ts.isIdentifier(x) && x.text === "module";
    };
    if (
      (isReqMain(u.left) && isModule(u.right)) ||
      (isReqMain(u.right) && isModule(u.left))
    ) {
      return true;
    }
  }
  return false;
}

// A runner always calls its callback. An options argument, a context parameter
// or a variant such as a skipped test can prevent the call.
function runner(
  lang: Language,
  st: ts.Node,
  callbacks: readonly string[],
): { call: ts.CallExpression; index: number } | undefined {
  if (!ts.isExpressionStatement(st) || !ts.isCallExpression(st.expression))
    return;
  const call = st.expression;
  if (!ts.isIdentifier(call.expression)) return;
  const name = lang.valueSymbol(call.expression)
    ? lang.origin(call.expression)?.split("#")[1]
    : call.expression.text;
  const index = call.arguments.findIndex(
    (a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a),
  );
  const fn = call.arguments[index];
  if (
    name &&
    callbacks.includes(name) &&
    index >= 0 &&
    index <= 1 &&
    (fn as ts.FunctionExpression).parameters.length === 0 &&
    call.arguments.slice(index + 1).every(ts.isNumericLiteral)
  )
    return { call, index };
}
function straight(body: Body, statement: ts.Node) {
  for (const st of body.statements) {
    if (st === statement) return true;
    if (
      ts.isThrowStatement(st) ||
      ts.isReturnStatement(st) ||
      ts.isIfStatement(st) ||
      ts.isTryStatement(st) ||
      ts.isSwitchStatement(st)
    )
      return false;
  }
  return false;
}
// An exported bootstrap helper might never run. Recognize direct module
// invocations, leaving conditional starts and externally called helpers open.
function active(
  lang: Language,
  body: Body,
  callbacks: readonly string[] = [],
): boolean {
  if (ts.isSourceFile(body)) return true;
  if (
    ts.isIfStatement(body.parent) &&
    body.parent.thenStatement === body &&
    !body.parent.elseStatement &&
    ts.isSourceFile(body.parent.parent) &&
    isDirectMainGuard(body.parent.expression)
  ) {
    return true;
  }
  const fn = body.parent;
  if (
    !ts.isFunctionDeclaration(fn) &&
    !ts.isFunctionExpression(fn) &&
    !ts.isArrowFunction(fn)
  )
    return false;
  const st = ts.isCallExpression(fn.parent) ? fn.parent.parent : undefined;
  const run = st && runner(lang, st, callbacks);
  if (st && run?.call.arguments[run.index] === fn) {
    const outer = st.parent;
    return (
      (ts.isSourceFile(outer) || ts.isBlock(outer)) &&
      straight(outer, st) &&
      // A hook only runs for a test beside it.
      (run.index === 1 ||
        outer.statements.some(
          (x) => runner(lang, x, callbacks)?.index === 1,
        )) &&
      active(lang, outer, callbacks)
    );
  }
  const decl = ts.isFunctionDeclaration(fn) ? fn : fn.parent;
  if (!ts.isVariableDeclaration(decl) && !ts.isFunctionDeclaration(decl))
    return false;
  const container = ts.isVariableDeclaration(decl)
    ? decl.parent.parent.parent
    : decl.parent;
  if (!ts.isSourceFile(container) || callable(lang, decl) !== fn) return false;
  for (const st of container.statements) {
    lang.tick();
    if (ts.isThrowStatement(st) || ts.isReturnStatement(st)) break;
    if (
      !ts.isExpressionStatement(st) ||
      (ts.isVariableDeclaration(decl) && st.pos < decl.end)
    )
      continue;
    let e = immediate(st.expression);
    // An eager call remains evaluated when the result has a method chain.
    while (
      ts.isCallExpression(e) &&
      ts.isPropertyAccessExpression(e.expression)
    ) {
      lang.tick();
      e = immediate(e.expression.expression);
    }
    if (
      ts.isCallExpression(e) &&
      ts.isIdentifier(e.expression) &&
      lang.declaration(e.expression) === decl
    )
      return true;
  }
  return false;
}
// Reject branches, dormant callbacks and prior abrupt exits as entry proof.
export function reachedEntry(
  lang: Language,
  call: ts.CallExpression,
  callbacks?: readonly string[],
) {
  let current: ts.Node = call;
  if (ts.isOptionalChain(call)) return false;
  while (
    ts.isAwaitExpression(current.parent) ||
    ts.isParenthesizedExpression(current.parent) ||
    ts.isVoidExpression(current.parent)
  )
    current = current.parent;
  const parent = current.parent;
  const statement = ts.isVariableDeclaration(parent)
    ? parent.parent.parent
    : parent;
  if (
    !ts.isExpressionStatement(statement) &&
    !ts.isReturnStatement(statement) &&
    !ts.isVariableStatement(statement)
  )
    return false;
  const body = statement.parent;
  return (
    (ts.isSourceFile(body) || ts.isBlock(body)) &&
    active(lang, body, callbacks) &&
    straight(body, statement)
  );
}
// Such an option can replace the supplied values before they are checked.
export function keepsValues(
  lang: Language,
  boot: ts.CallExpression,
  option?: string,
) {
  return (
    !option ||
    (!boot.arguments.some(ts.isSpreadElement) &&
      boot.arguments.slice(1).every((arg) => {
        const e = unbox(arg);
        // An imported class instance is a server adapter, not an option list.
        if (ts.isNewExpression(e) && lang.origin(e.expression)) return true;
        const v = lang.value(arg);
        return (
          v == null || (v instanceof Fields && v.read(option) === undefined)
        );
      }))
  );
}
type ReceiverCall = {
  call: ts.CallExpression;
  method: string;
  lookup?: ts.CallExpression;
  arg: Value;
  name: string;
  chain: Place[];
  ordered: boolean;
  joined: boolean;
};
export function receiverCalls(
  lang: Language,
  boot: ts.CallExpression,
  unknown: () => void,
  mode: "awaited" | "application" | "service" = "awaited",
  callbacks?: readonly string[],
) {
  const result: ReceiverCall[] = [];
  const wait = mode === "service" ? boot : boot.parent,
    d = wait.parent;
  if (
    (mode !== "service" && !ts.isAwaitExpression(wait)) ||
    !ts.isVariableDeclaration(d) ||
    !ts.isIdentifier(d.name) ||
    !(d.parent.flags & ts.NodeFlags.Const) ||
    lang.modified(d)
  )
    return result;
  const statement = d.parent.parent;
  if (!ts.isVariableStatement(statement)) return result;
  const body = statement.parent;
  if (
    !(ts.isSourceFile(body) || ts.isBlock(body)) ||
    !reachedEntry(lang, boot, callbacks)
  )
    return result;
  const name = d.name.text;
  let remaining = 128;
  let halted = false;
  const stop = () => {
    halted = true;
    unknown();
  };
  const visiting = new Set<ts.Node>();
  function visit(
    body: Body | ts.Expression,
    after: number,
    aliases: Set<ts.Declaration>,
    frame: Map<ts.Declaration, Value>,
    chain: Place[],
    ordered: boolean,
    returnedToAwait: boolean,
  ) {
    if (chain.length > 12 || --remaining < 0 || visiting.has(body))
      return stop();
    visiting.add(body);
    try {
      const isReceiver = (e: ts.Expression) => {
        const x = unbox(e);
        if (!ts.isIdentifier(x)) return false;
        const target = lang.declaration(x);
        return !!target && aliases.has(target) && !lang.modified(target);
      };
      function inspect(expr: ts.Expression, returns = false) {
        lang.tick();
        const call = immediate(expr);
        if (!ts.isCallExpression(call) || ts.isOptionalChain(call)) return;
        // A helper may return the receiver's promise without awaiting it.
        // Only an unbroken return chain to an await establishes completion.
        let wrapper: ts.Expression = call;
        while (ts.isParenthesizedExpression(wrapper.parent))
          wrapper = wrapper.parent;
        const joined =
          ts.isAwaitExpression(wrapper.parent) ||
          (returns && returnedToAwait && unbox(expr) === call);
        const method = call.expression;
        const target = ts.isPropertyAccessExpression(method)
          ? unbox(method.expression)
          : undefined;
        const lookup =
          mode === "application" &&
          target &&
          ts.isCallExpression(target) &&
          !ts.isOptionalChain(target) &&
          ts.isPropertyAccessExpression(target.expression) &&
          isReceiver(target.expression.expression)
            ? target
            : undefined;
        if (
          ts.isPropertyAccessExpression(method) &&
          (lookup || isReceiver(method.expression))
        ) {
          const arg =
            call.arguments.length === 1 ||
            (mode !== "awaited" && call.arguments.length > 0)
              ? lang.value(call.arguments[0], frame)
              : undefined;
          result.push({
            call,
            method: method.name.text,
            lookup,
            arg,
            name,
            chain,
            ordered,
            joined,
          });
          return;
        }
        if (!call.arguments.some(isReceiver)) return;
        let fn = ts.isIdentifier(method)
          ? callable(lang, lang.declaration(method))
          : undefined;
        let alias: ts.Expression = method;
        for (
          let depth = 0;
          !fn && depth < 16 && ts.isIdentifier(alias);
          depth++
        ) {
          const d = lang.declaration(alias);
          if (
            !d ||
            !ts.isVariableDeclaration(d) ||
            !d.initializer ||
            !(d.parent.flags & ts.NodeFlags.Const) ||
            lang.modified(d)
          )
            break;
          alias = unbox(d.initializer);
          if (ts.isIdentifier(alias))
            fn = callable(lang, lang.declaration(alias));
        }
        if (
          !fn ||
          !fn.body ||
          call.arguments.some(ts.isSpreadElement) ||
          fn.parameters.some(
            (p) =>
              !ts.isIdentifier(p.name) ||
              p.initializer ||
              p.dotDotDotToken ||
              lang.modified(p),
          )
        )
          return stop();
        const next = new Set<ts.Declaration>();
        const values = new Map<ts.Declaration, Value>();
        for (const [i, p] of fn.parameters.entries()) {
          const arg = call.arguments[i];
          if (arg && isReceiver(arg)) next.add(p);
          else values.set(p, arg && lang.value(arg, frame));
        }
        if (next.size)
          visit(
            fn.body,
            -1,
            next,
            values,
            [...chain, place(call)],
            ordered &&
              (joined ||
                !fn.modifiers?.some(
                  (m) => m.kind === ts.SyntaxKind.AsyncKeyword,
                )),
            joined,
          );
      }
      if (!ts.isSourceFile(body) && !ts.isBlock(body))
        return inspect(body, true);
      for (const st of body.statements) {
        lang.tick();
        if (halted) return;
        if (st.pos < after) {
          if (ts.isReturnStatement(st) || ts.isThrowStatement(st)) return;
          continue;
        }
        if (ts.isExpressionStatement(st)) {
          const e = unbox(st.expression);
          inspect(
            ts.isBinaryExpression(e) &&
              e.operatorToken.kind === ts.SyntaxKind.EqualsToken
              ? e.right
              : e,
          );
        } else if (ts.isReturnStatement(st)) {
          if (st.expression) inspect(st.expression, true);
          return;
        } else if (ts.isVariableStatement(st)) {
          for (const decl of st.declarationList.declarations) {
            if (halted) return;
            if (!decl.initializer) continue;
            if (
              isReceiver(decl.initializer) &&
              ts.isIdentifier(decl.name) &&
              decl.parent.flags & ts.NodeFlags.Const &&
              !lang.modified(decl)
            )
              aliases.add(decl);
            else inspect(decl.initializer);
          }
        } else if (ts.isThrowStatement(st)) return stop();
        else if (
          !ts.isFunctionDeclaration(st) &&
          !ts.isClassDeclaration(st) &&
          !ts.isEmptyStatement(st) &&
          !ts.isImportDeclaration(st) &&
          !ts.isExportDeclaration(st)
        )
          return stop();
      }
    } finally {
      visiting.delete(body);
    }
  }
  visit(
    body,
    statement.end,
    new Set([d]),
    new Map(),
    [place(boot)],
    true,
    false,
  );
  return result;
}
