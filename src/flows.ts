import ts from "typescript";
import {
  Language,
  Fields,
  Failure,
  Place,
  place,
  relative,
  unbox,
  settled,
} from "./language";
import type { runtimeExports } from "./exports";
import { Context } from "./model";
import { FileMap } from "./pack";

type Flow = NonNullable<FileMap["flows"]>[number];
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

function traceCalls(
  c: Context,
  lang: Language,
  scope: Set<string>,
  spec: Extract<Flow, { kind: "excludeCall" }>,
  entry: Fn,
  key: string,
  site: Place,
  initialEnv: Bindings = new Map(),
) {
  const targets = new Set(
    [spec.target, ...(spec.alternatives ?? [])].map(
      (t) => t.from + "#" + t.name,
    ),
  );
  const stack = new Set<Fn>();
  const reached = new Map<
    ts.CallExpression,
    { chain: Place[]; certain: boolean; expected: string }
  >();
  let remaining = 512;
  const gap = (message: string, p: Place) => c.gap(message, p, [spec.rule.id]);
  // A branch can have more than one possible completion. Only a normal
  // completion reaches the next statement. A callee return resumes its caller.
  const Next = 1,
    Returned = 2,
    Thrown = 4;
  const then = (state: number, run: (sure: boolean) => number) =>
    state & Next ? (state & ~Next) | run(state === Next) : state;
  function visit(
    fn: Fn,
    chain: Place[],
    env: Bindings,
    certain: boolean,
    defaults: ts.Expression[] = [],
  ): number {
    lang.tick();
    if (!fn.body || !scope.has(relative(fn))) {
      gap("Invocation leaves the entry scope", chain.at(-1) ?? place(fn));
      return Next | Thrown;
    }
    if (stack.has(fn) || chain.length > 32 || --remaining < 0) {
      if (remaining >= -1) gap("Recursive or bounded invocation", place(fn));
      return Next | Thrown;
    }
    stack.add(fn);
    const condition = (e: ts.Expression) => {
      const decision = destination(lang, e, env);
      if (typeof decision === "boolean") return decision;
      const v = lang.value(e);
      return typeof v === "boolean" ? v : undefined;
    };
    const expression = (
      expr: ts.Expression,
      sure: boolean,
      awaited = false,
    ): number => {
      lang.tick();
      const e = unbox(expr);
      if (ts.isAwaitExpression(e)) return expression(e.expression, sure, true);
      if (ts.isConditionalExpression(e)) {
        return then(expression(e.condition, sure), (ok) => {
          const test = condition(e.condition);
          if (test !== undefined)
            return expression(
              test ? e.whenTrue : e.whenFalse,
              sure && ok,
              awaited,
            );
          return (
            expression(e.whenTrue, false, awaited) |
            expression(e.whenFalse, false, awaited)
          );
        });
      }
      if (ts.isBinaryExpression(e)) {
        return then(expression(e.left, sure), (ok) => {
          const op = e.operatorToken.kind;
          if (
            op === ts.SyntaxKind.AmpersandAmpersandToken ||
            op === ts.SyntaxKind.BarBarToken ||
            op === ts.SyntaxKind.QuestionQuestionToken ||
            op === ts.SyntaxKind.AmpersandAmpersandEqualsToken ||
            op === ts.SyntaxKind.BarBarEqualsToken ||
            op === ts.SyntaxKind.QuestionQuestionEqualsToken
          ) {
            const nullish =
              op === ts.SyntaxKind.QuestionQuestionToken ||
              op === ts.SyntaxKind.QuestionQuestionEqualsToken;
            const left = nullish ? lang.value(e.left) : undefined;
            const wanted =
              op === ts.SyntaxKind.AmpersandAmpersandToken ||
              op === ts.SyntaxKind.AmpersandAmpersandEqualsToken;
            const test = nullish
              ? left instanceof Failure
                ? undefined
                : left == null
              : condition(e.left);
            if (test === undefined)
              return Next | expression(e.right, false, awaited);
            if (test !== (nullish || wanted)) return Next;
          }
          return expression(e.right, sure && ok);
        });
      }
      if (ts.isPrefixUnaryExpression(e)) return expression(e.operand, sure);
      if (ts.isVoidExpression(e) || ts.isTypeOfExpression(e))
        return expression(e.expression, sure);
      if (!ts.isCallExpression(e)) {
        let call: ts.CallExpression | undefined;
        const inspect = (node: ts.Node) => {
          lang.tick();
          if (call || ts.isFunctionLike(node)) return;
          if (ts.isCallExpression(node)) call = node;
          else ts.forEachChild(node, inspect);
        };
        inspect(e);
        if (call) gap("Unsupported invocation expression", place(call));
        return Next;
      }
      const optional = ts.isOptionalChain(e);
      let state = expression(e.expression, sure);
      const active = sure && !optional;
      for (const arg of e.arguments)
        state = then(state, (ok) =>
          expression(
            ts.isSpreadElement(arg) ? arg.expression : arg,
            active && ok,
          ),
        );
      const result = then(state, (ok) => {
        // Only a populated, direct literal proves an eager callback call.
        // Check the first present element. A prior callback might otherwise
        // throw or mutate the array before a later element is visited.
        const callee = unbox(e.expression);
        if (
          ts.isPropertyAccessExpression(callee) &&
          ["map", "forEach"].includes(callee.name.text) &&
          e.arguments.length === 1
        ) {
          const array = unbox(callee.expression);
          if (ts.isArrayLiteralExpression(array)) {
            const first = array.elements.find(
              (x) => !ts.isOmittedExpression(x),
            );
            if (!first) return Next;
            if (
              !array.elements.every(
                (x) =>
                  ts.isOmittedExpression(x) ||
                  ts.isStringLiteralLike(x) ||
                  ts.isNumericLiteral(x) ||
                  x.kind === ts.SyntaxKind.TrueKeyword ||
                  x.kind === ts.SyntaxKind.FalseKeyword ||
                  x.kind === ts.SyntaxKind.NullKeyword,
              )
            ) {
              gap("Unresolved array dispatch", place(e));
              return Next | Thrown;
            }
            const callback = destination(lang, e.arguments[0], env);
            if (
              typeof callback === "object" &&
              callback.parameters.every(
                (p) =>
                  ts.isIdentifier(p.name) &&
                  !p.initializer &&
                  !p.dotDotDotToken,
              )
            ) {
              const bindings = new Map(env);
              for (const [i, param] of callback.parameters.entries())
                bindings.set(
                  param,
                  i === 0 ? destination(lang, first, env) : undefined,
                );
              const completion = visit(
                callback,
                [...chain, place(e)],
                bindings,
                active && ok,
              );
              if (array.elements.length > 1)
                gap("Additional callback invocations", place(e));
              return callback.modifiers?.some(
                (x) => x.kind === ts.SyntaxKind.AsyncKeyword,
              )
                ? Next
                : completion;
            }
          }
        }
        const target = destination(lang, e.expression, env);
        if (typeof target === "string" && targets.has(target)) {
          if (!reached.get(e)?.certain)
            reached.set(e, { chain, certain: active && ok, expected: target });
        } else if (typeof target === "object") {
          const bindings = new Map(env);
          const spread = e.arguments.some(ts.isSpreadElement);
          const initializers: ts.Expression[] = [];
          for (const [i, param] of target.parameters.entries()) {
            if (!ts.isIdentifier(param.name) || param.dotDotDotToken) continue;
            let arg = e.arguments[i];
            const useDefault =
              !spread &&
              param.initializer &&
              (!arg || lang.value(arg) === undefined);
            if (useDefault && param.initializer) {
              arg = param.initializer;
              initializers.push(arg);
            }
            bindings.set(
              param,
              !spread && arg
                ? destination(lang, arg, useDefault ? bindings : env)
                : undefined,
            );
          }
          const completion = visit(
            target,
            [...chain, place(e)],
            bindings,
            active && ok,
            initializers,
          );
          if (
            !awaited &&
            target.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
          )
            return Next;
          return completion;
        } else if (target === undefined) {
          gap("Unresolved invocation target", place(e));
        }
        return Next;
      });
      return optional ? result | Next : result;
    };
    const step = (st: ts.Statement, sure: boolean): number => {
      lang.tick();
      if (ts.isBlock(st)) {
        let state = Next;
        for (const item of st.statements) {
          if (!(state & Next)) break;
          state = then(state, (ok) => step(item, sure && ok));
        }
        return state;
      }
      if (ts.isIfStatement(st)) {
        return then(expression(st.expression, sure), (ok) => {
          const test = condition(st.expression);
          if (test === true) return step(st.thenStatement, sure && ok);
          if (test === false)
            return st.elseStatement ? step(st.elseStatement, sure && ok) : Next;
          return (
            step(st.thenStatement, false) |
            (st.elseStatement ? step(st.elseStatement, false) : Next)
          );
        });
      }
      if (ts.isReturnStatement(st) || ts.isThrowStatement(st)) {
        const result = st.expression ? expression(st.expression, sure) : Next;
        return then(result, () =>
          ts.isThrowStatement(st) ? Thrown : Returned,
        );
      }
      if (ts.isExpressionStatement(st)) return expression(st.expression, sure);
      if (ts.isVariableStatement(st)) {
        let state = Next;
        for (const d of st.declarationList.declarations)
          if (d.initializer)
            state = then(state, (ok) => expression(d.initializer!, sure && ok));
        return state;
      }
      if (!ts.isFunctionDeclaration(st) && !ts.isEmptyStatement(st)) {
        gap("Unsupported invocation path", place(st));
        return Next | Returned | Thrown;
      }
      return Next;
    };
    // Evaluate parameter defaults with callee bindings and recursion guards.
    let initialized = Next;
    for (const init of defaults)
      initialized = then(initialized, (ok) => expression(init, certain && ok));
    const body = fn.body;
    const exits = then(initialized, (ok) =>
      ts.isBlock(body)
        ? step(body, certain && ok)
        : expression(body, certain && ok),
    );
    stack.delete(fn);
    return (exits & Thrown) | (exits & (Next | Returned) ? Next : 0);
  }
  visit(entry, [site], initialEnv, true);
  let violation = false;
  for (const [call, { chain, certain, expected }] of reached) {
    c.observe(
      place(call),
      "invocation",
      expected,
      certain ? "observed" : "conditional",
      key,
      chain,
      { depth: chain.length },
    );
    if (!certain) {
      gap("Conditional invocation of " + expected, place(call));
      continue;
    }
    const message =
      expected.split("#").at(-1) + " is unavailable in this entry";
    if (violation) c.finding(spec.rule, key, place(call), message, chain);
    else c.check(spec.rule, key, place(call), true, message, chain);
    violation = true;
  }
  if (!violation) c.check(spec.rule, key, site, false, "No proven invocation");
}
export function planFlows(
  c: Context,
  lang: Language,
  file: string,
  tree: number,
  sf: ts.SourceFile | undefined,
  scope: Set<string>,
  role: string,
  info: ReturnType<typeof runtimeExports>,
  dynamic: boolean,
  flows: Flow[],
  settings?: Fields,
): (() => void)[] {
  const candidates: (() => void)[] = [];
  for (const spec of flows) {
    if (!spec.roles.includes(role) || (spec.kind === "arrayReturn" && !dynamic))
      continue;
    const entries = [...new Set(spec.names)].filter(
      (name) => info.values.has(name) || info.opaque,
    );
    for (const name of entries)
      c.plan.expect(JSON.stringify(["flow", tree, file, role, name]), [
        spec.rule,
      ]);
    if (entries.length)
      candidates.push(() => {
        const mode = flowMode(c, lang, file, role, spec, info, settings);
        for (const name of entries)
          checkFlow(
            c.candidate(JSON.stringify(["flow", tree, file, role, name])),
            lang,
            file,
            sf,
            scope,
            role,
            info,
            spec,
            name,
            mode,
            settings,
          );
      });
  }
  return candidates;
}

function flowMode(
  c: Context,
  lang: Language,
  file: string,
  role: string,
  spec: Flow,
  info: ReturnType<typeof runtimeExports>,
  settings?: Fields,
) {
  if (spec.kind !== "excludeCall" || !spec.whenExport) return "selected";
  const gate = spec.whenExport;
  const disabled = settings?.read(gate.unlessSetting);
  if (disabled === true) return "other";
  const decl = info.targets.get(gate.name);
  if (!decl)
    return info.opaque || info.values.has(gate.name) ? "unknown" : "other";
  const expr =
    ts.isVariableDeclaration(decl) && decl.initializer
      ? unbox(decl.initializer)
      : undefined;
  if (
    disabled instanceof Failure ||
    relative(decl) !== file ||
    !ts.isVariableDeclaration(decl) ||
    !(decl.parent.flags & ts.NodeFlags.Const) ||
    !ts.isVariableStatement(decl.parent.parent) ||
    !decl.parent.parent.modifiers?.some(
      (x) => x.kind === ts.SyntaxKind.ExportKeyword,
    ) ||
    !ts.isIdentifier(decl.name) ||
    decl.name.text !== gate.name ||
    lang.modified(decl) ||
    !expr ||
    !ts.isStringLiteralLike(expr)
  )
    return "unknown";
  const mode = expr.text === gate.equals ? "selected" : "other";
  c.observe(place(decl), "mode", gate.name, mode, role);
  return mode;
}

function checkFlow(
  c: Context,
  lang: Language,
  file: string,
  sf: ts.SourceFile | undefined,
  scope: Set<string>,
  role: string,
  info: ReturnType<typeof runtimeExports>,
  spec: Flow,
  name: string,
  mode: ReturnType<typeof flowMode>,
  settings?: Fields,
) {
  const site = info.values.get(name) ?? { file, line: 1 };
  const key = JSON.stringify([file, role, name]);
  const scoped = c.partition(file, key);
  if (mode === "other") {
    scoped.inapplicable(spec.rule, site);
    return;
  }
  if (mode === "unknown" || info.opaque) {
    const reason =
      mode === "unknown" ? "Unresolved entry mode" : "Unresolved flow exports";
    scoped.gap(reason, site, [spec.rule.id]);
    if (mode === "unknown" || !info.values.has(name)) {
      scoped.check(spec.rule, key, site, false, reason);
      return;
    }
  }
  const decl = info.targets.get(name);
  const resolved = resolveEntry(lang, decl);
  const entry = resolved?.fn;
  const entryEnv = resolved?.env ?? new Map();
  if (
    !sf ||
    !entry ||
    !scope.has(relative(entry)) ||
    (info.opaque && entry.getSourceFile() !== sf)
  ) {
    scoped.gap("Unresolved entry " + name, site, [spec.rule.id]);
    scoped.check(spec.rule, key, site, false, "Unresolved entry");
    return;
  }
  if (spec.kind === "rejectPlainResult") {
    const body = entry.body!;
    const stmt = ts.isBlock(body) ? body.statements[0] : undefined;
    if (
      ts.isBlock(body) &&
      (body.statements.length > 1 || (stmt && !ts.isReturnStatement(stmt)))
    ) {
      const at = place(entry);
      if (stmt && ts.isThrowStatement(stmt)) scoped.inapplicable(spec.rule, at);
      else {
        scoped.gap("Unresolved result flow for " + name, at, [spec.rule.id]);
        scoped.check(spec.rule, key, at, false, "Unresolved result flow");
      }
      return;
    }
    const expr = ts.isBlock(body)
      ? stmt && ts.isReturnStatement(stmt)
        ? stmt.expression
        : undefined
      : body;
    const x = expr && unbox(expr);
    const constructor =
      x &&
      ts.isNewExpression(x) &&
      ts.isIdentifier(x.expression) &&
      spec.constructors.includes(x.expression.text) &&
      !lang.checker.getSymbolAtLocation(x.expression);
    const value = expr ? settled(lang.value(expr)) : undefined;
    const invalid =
      value == null ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      value instanceof Fields;
    const at = place(expr ?? entry);
    if (!constructor && !invalid)
      scoped.gap("Unresolved result for " + name, at, [spec.rule.id]);
    scoped.check(
      spec.rule,
      key,
      at,
      invalid,
      "Unsupported result for " + name,
      entry.getSourceFile() === sf ? [] : [site],
    );
    return;
  }
  if (spec.kind === "excludeCall") {
    traceCalls(scoped, lang, scope, spec, entry, key, site, entryEnv);
    return;
  }
  const value = lang.project(entry);
  const flag = settings?.read(spec.nonemptyWhen);
  const empty = Array.isArray(value) && value.length === 0;
  const unknown =
    value instanceof Failure ||
    (empty && flag !== undefined && typeof flag !== "boolean") ||
    (value instanceof Fields && (value.opaque || value.has("then")));
  const at = place(entry);
  if (unknown) scoped.gap("Unresolved return for " + name, at, [spec.rule.id]);
  const invalid = !Array.isArray(value) || (empty && flag === true);
  c.observe(
    at,
    "return",
    name,
    unknown ? "unknown" : Array.isArray(value) ? "array" : "other",
    role,
    undefined,
    { empty },
  );
  scoped.check(
    spec.rule,
    key,
    at,
    !unknown && invalid,
    name + " requires " + (flag === true ? "a nonempty array" : "an array"),
    entry.getSourceFile() === sf ? [] : [site],
  );
}
