import ts from "typescript";
import { nodesOf, numberOf, type Scan } from "./kept";
import { Language, unbox, place, Place, relative, virtual } from "./language";

const arrayMutators = new Set([
  "push",
  "pop",
  "shift",
  "unshift",
  "splice",
  "sort",
  "reverse",
  "fill",
  "copyWithin",
]);
const globals = new Set(["globalThis", "global", "window", "self"]);
const visitors = new Set(["map", "forEach", "filter", "some", "every", "find"]);
const objectWriters = new Set([
  "assign",
  "defineProperty",
  "defineProperties",
  "set",
  "deleteProperty",
  "setPrototypeOf",
]);
// The only syntax that the scan below looks at.
const relevant = new Set([
  ts.SyntaxKind.BinaryExpression,
  ts.SyntaxKind.DeleteExpression,
  ts.SyntaxKind.PostfixUnaryExpression,
  ts.SyntaxKind.PrefixUnaryExpression,
  ts.SyntaxKind.CallExpression,
  ts.SyntaxKind.NewExpression,
  ts.SyntaxKind.MethodDeclaration,
  ts.SyntaxKind.PropertyDeclaration,
  // Type elements of an interface, see ts.isTypeElement.
  ts.SyntaxKind.ConstructSignature,
  ts.SyntaxKind.CallSignature,
  ts.SyntaxKind.PropertySignature,
  ts.SyntaxKind.MethodSignature,
  ts.SyntaxKind.IndexSignature,
  ts.SyntaxKind.GetAccessor,
  ts.SyntaxKind.SetAccessor,
  ts.SyntaxKind.NotEmittedTypeElement,
]);
type Helper =
  | ts.FunctionDeclaration
  | ts.FunctionExpression
  | ts.ArrowFunction
  | ts.MethodDeclaration
  | ts.ConstructorDeclaration;
// Standard functions that read their arguments and keep nothing of them.
const readers = new Set([
  "Array",
  "BigInt",
  "Boolean",
  "Buffer",
  "JSON",
  "Math",
  "Number",
  "Object",
  "Promise",
  "String",
  "Symbol",
  "console",
  "structuredClone",
]);
const readMethods = new Set([
  "concat",
  "has",
  "get",
  "includes",
  "indexOf",
  "join",
  "lastIndexOf",
]);
const copies =
  /^(Array|Blob|Date|FormData|Headers|Map|Request|Response|Set|URL|URLSearchParams|Weak(Map|Set)|\w*Array|\w*Error)$/;
function readsOnly(lang: Language, call: ts.CallExpression | ts.NewExpression) {
  const fn = unbox(call.expression);
  let root = fn;
  while (ts.isPropertyAccessExpression(root)) root = unbox(root.expression);
  const global = ts.isIdentifier(root) && !lang.valueSymbol(root) && root.text;
  if (ts.isNewExpression(call)) return !!global && copies.test(global);
  return (
    (!!global && readers.has(global)) ||
    (ts.isPropertyAccessExpression(fn) && readMethods.has(fn.name.text))
  );
}
function resolveCallee(
  lang: Language,
  expr: ts.Expression,
): Helper | ts.ParameterDeclaration | undefined {
  let current = unbox(expr);
  const seen = new Set<ts.Node>();
  while (!seen.has(current) && seen.size < 32) {
    lang.tick();
    seen.add(current);
    if (ts.isFunctionExpression(current) || ts.isArrowFunction(current))
      return current;
    const d = lang.declaration(current);
    if (!d) return;
    if (ts.isParameter(d)) return d;
    if (ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d))
      return d.body ? d : undefined;
    if (ts.isPropertyAssignment(d)) {
      current = unbox(d.initializer);
      continue;
    }
    if (ts.isShorthandPropertyAssignment(d)) {
      current = d.name;
      continue;
    }
    if (
      !ts.isVariableDeclaration(d) ||
      !d.initializer ||
      !(d.parent.flags & ts.NodeFlags.Const)
    )
      return;
    current = unbox(d.initializer);
  }
}

function callee(lang: Language, expr: ts.Expression) {
  const target = resolveCallee(lang, expr);
  return target && !ts.isParameter(target) ? target : undefined;
}
// Collect call sites first. Only propagate writes back through inputs that
// actually reach a mutated formal, including nested destructuring aliases.
export function writes(
  lang: Language,
  sources: readonly ts.SourceFile[],
  // Called when every file is scanned and only the results are combined.
  scanned: () => void,
) {
  const origins = new Map<ts.Declaration, Place>();
  const directInputs = new Map<Place, ts.Identifier[]>();
  const { multipleWrites } = lang;
  type Inputs = readonly ts.Expression[];
  const callers = new Map<Helper, Inputs[]>();
  const dispatches: [ts.ParameterDeclaration, ts.CallExpression][] = [];
  const elements = new Map<Helper, ts.Expression[]>();
  const assigned = new Map<ts.Declaration, ts.BinaryExpression[]>();
  const stored = new Map<ts.Declaration, ts.Expression[]>();
  const stores = new Map<Place, [ts.Declaration, ts.Expression]>();
  const work = new Map<ts.Expression, Place>();
  const deep = new Set<ts.Expression>();
  const keep = new Set<ts.Expression>();
  const propagated = new Set<ts.Declaration>();
  const propagatedKeep = new Set<ts.Declaration>();
  function add<K, V>(map: Map<K, V[]>, key: K, value: V) {
    const list = map.get(key) ?? [];
    list.push(value);
    map.set(key, list);
  }
  const imported = (e: ts.Expression) =>
    lang.valueSymbol(e) && (!lang.declaration(e) || lang.origin(e));
  // In a JavaScript file the checker gives the free names `module` and `exports`
  // a symbol, which the assignment or the file itself declares.
  const declared = (e: ts.Expression) =>
    lang
      .valueSymbol(e)
      ?.declarations?.some(
        (d) => !ts.isBinaryExpression(d) && !ts.isSourceFile(d),
      );
  // A member added to an imported class exists on all its instances.
  const prototypeWrite = (target: ts.Expression, member: string) => {
    let e = unbox(target);
    const alias = ts.isIdentifier(e) && lang.declaration(e);
    if (alias && ts.isVariableDeclaration(alias) && alias.initializer)
      e = unbox(alias.initializer);
    const all = ts.isPropertyAccessExpression(e) && e.name.text === "prototype";
    while (ts.isPropertyAccessExpression(e)) e = unbox(e.expression);
    if (imported(e)) does(all ? "prototype" : "import", member);
  };
  // Code that is not followed can keep or change a literal that it receives.
  const handed = new Map<ts.ParameterDeclaration, ts.Node>();
  const handOver = (
    expr: ts.Expression,
    site: ts.Node,
    seen = new Set<ts.Node>(),
  ) => {
    lang.tick();
    const x = unbox(expr);
    if (seen.has(x) || seen.size > 256) return;
    seen.add(x);
    const next = (e: ts.Expression) => handOver(e, site, seen);
    if (ts.isObjectLiteralExpression(x)) {
      for (const p of x.properties)
        if (ts.isPropertyAssignment(p)) next(p.initializer);
        else if (ts.isShorthandPropertyAssignment(p)) next(p.name);
    } else if (ts.isArrayLiteralExpression(x)) {
      for (const item of x.elements) if (!ts.isSpreadElement(item)) next(item);
    } else if (ts.isConditionalExpression(x)) {
      next(x.whenTrue);
      next(x.whenFalse);
    } else if (ts.isBinaryExpression(x)) {
      next(x.left);
      next(x.right);
    } else if (ts.isIdentifier(x) || ts.isPropertyAccessExpression(x)) {
      const d = lang.declaration(x);
      if (d && ts.isParameter(d)) {
        does("hand", d, site);
      } else if (
        d &&
        (ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d)) &&
        d.initializer
      ) {
        const init = unbox(d.initializer);
        if (
          ts.isObjectLiteralExpression(init) ||
          ts.isArrayLiteralExpression(init) ||
          ts.isIdentifier(init)
        ) {
          does("handLiteral", d, site);
          next(init);
        }
      }
      if (ts.isPropertyAccessExpression(x)) next(x.expression);
    }
  };
  const mark = (
    expr: ts.Expression,
    site: Place,
    nested = false,
    preserve = false,
  ) => {
    let requeue = false;
    if (nested && !deep.has(expr)) {
      deep.add(expr);
      // A later path can reach an element of a previously visited container.
      requeue = true;
    }
    if (!preserve && keep.delete(expr)) requeue = true;
    else if (preserve && !work.has(expr) && !deep.has(expr)) keep.add(expr);
    if (requeue) work.delete(expr);
    if (!work.has(expr)) work.set(expr, site);
  };
  // Everything that the scan of a file does to the state above goes through
  // one of these effects, so that it can be repeated for an unchanged file.
  // A node is given as itself, a place as the place that `at` returned.
  const effects = {
    global: (name: string) => lang.globalWrites.add(name),
    prototype: (name: string) => lang.prototypeWrites.add(name),
    import: (name: string) => lang.importWrites.add(name),
    assign: (d: ts.Node, n: ts.Node) =>
      add(assigned, d as ts.Declaration, n as ts.BinaryExpression),
    mark: (e: ts.Node, site: Place) => mark(e as ts.Expression, site),
    markDeep: (e: ts.Node, site: Place) => mark(e as ts.Expression, site, true),
    store: (root: ts.Node, n: ts.Node, site: Place) => {
      const { right } = n as ts.BinaryExpression;
      add(stored, root as ts.Declaration, right);
      stores.set(site, [root as ts.Declaration, unbox(right)]);
    },
    hand: (d: ts.Node, site: ts.Node) => {
      const param = d as ts.ParameterDeclaration;
      if (!handed.has(param)) handed.set(param, site);
    },
    handLiteral: (d: ts.Node, site: ts.Node) => {
      const decl = d as ts.Declaration;
      const sites = lang.handovers.get(decl) ?? new Set();
      lang.handovers.set(decl, sites.add(site));
    },
    element: (cb: ts.Node, array: ts.Node) =>
      add(elements, cb as Helper, array as ts.Expression),
    input: (input: ts.Node, site: Place) =>
      add(directInputs, site, input as ts.Identifier),
    dispatch: (param: ts.Node, call: ts.Node) =>
      dispatches.push([
        param as ts.ParameterDeclaration,
        call as ts.CallExpression,
      ]),
    call: (target: ts.Node, call: ts.Node) =>
      add(
        callers,
        target as Helper,
        (call as ts.CallExpression | ts.NewExpression).arguments ?? [],
      ),
  };
  type Effects = typeof effects;
  const order = Object.keys(effects) as (keyof Effects)[];
  // The recording of the file that is scanned now.
  let scan: Scan | undefined;
  let current: ts.SourceFile;
  const places = new Map<Place, number>();
  const at = (n: ts.Node) => {
    const site = place(n);
    if (scan) {
      places.set(site, scan.lines.length);
      scan.lines.push(site.line);
    }
    return site;
  };
  const record = (values: readonly (ts.Node | Place | string)[]) => {
    if (!scan) return;
    for (const value of values)
      if (typeof value === "string") {
        let i = scan.names.indexOf(value);
        if (i < 0) i = scan.names.push(value) - 1;
        scan.ops.push(i);
      } else if ("kind" in value) {
        const sf = value.getSourceFile();
        const file = sf === current ? scan.files[0] : relative(sf);
        const number = numberOf(sf, value);
        // Without a number the file is scanned again next time.
        if (number === undefined) return void (scan = undefined);
        let i = scan.files.indexOf(file);
        if (i < 0) i = scan.files.push(file) - 1;
        scan.ops.push(i, number);
      } else scan.ops.push(places.get(value)!);
  };
  const does = <K extends keyof Effects>(
    effect: K,
    ...values: Parameters<Effects[K]>
  ) => {
    scan?.ops.push(order.indexOf(effect));
    record(values);
    (effects[effect] as (...values: Parameters<Effects[K]>) => unknown)(
      ...values,
    );
  };
  // Must match the parameters of the effects: a name, nodes, a place.
  const shape: Record<keyof Effects, string> = {
    global: "s",
    prototype: "s",
    import: "s",
    assign: "nn",
    mark: "np",
    markDeep: "np",
    store: "nnp",
    hand: "nn",
    handLiteral: "nn",
    element: "nn",
    input: "np",
    dispatch: "nn",
    call: "nn",
  };
  const repeat = (sf: ts.SourceFile, known: Scan) => {
    const { files, names, ops } = known;
    const nodes = files.map((file) =>
      nodesOf(lang.program.getSourceFile(virtual(file))!),
    );
    const sites = known.lines.map((line) => ({ file: files[0], line }));
    for (let i = 0; i < ops.length;) {
      const effect = order[ops[i++]];
      const values: (ts.Node | Place | string)[] = [];
      for (const kind of shape[effect])
        if (kind === "s") values.push(names[ops[i++]]);
        else if (kind === "p") values.push(sites[ops[i++]]);
        else values.push(nodes[ops[i++]][ops[i++]]);
      (effects[effect] as (...values: unknown[]) => unknown)(...values);
    }
  };
  for (const sf of sources) {
    const file = relative(sf);
    const before = lang.steps;
    const known = lang.reused[file]?.scan;
    if (known) {
      lang.scanSource(sf);
      repeat(sf, known);
      lang.repeat(known.steps - (lang.steps - before));
      lang.kept[file].scan = known;
      continue;
    }
    current = sf;
    places.clear();
    scan = { files: [file], names: [], lines: [], ops: [], steps: 0 };
    lang.scanSource(sf, (n) => {
      if (!relevant.has(n.kind)) return;
      if (
        ts.isBinaryExpression(n) &&
        n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        n.operatorToken.kind <= ts.SyntaxKind.LastAssignment
      ) {
        const left = unbox(n.left);
        if (ts.isIdentifier(left) && !lang.checker.getSymbolAtLocation(left))
          does("global", left.text);
        if (
          (ts.isPropertyAccessExpression(left) ||
            ts.isElementAccessExpression(left)) &&
          ts.isIdentifier(left.expression) &&
          globals.has(left.expression.text)
        ) {
          if (ts.isPropertyAccessExpression(left))
            does("global", left.name.text);
          else if (ts.isStringLiteralLike(left.argumentExpression))
            does("global", left.argumentExpression.text);
        }
        if (ts.isPropertyAccessExpression(left))
          prototypeWrite(left.expression, left.name.text);
        else if (
          ts.isElementAccessExpression(left) &&
          ts.isStringLiteralLike(left.argumentExpression)
        )
          prototypeWrite(left.expression, left.argumentExpression.text);
        if (
          ts.isIdentifier(left) &&
          n.operatorToken.kind === ts.SyntaxKind.EqualsToken
        ) {
          const d = lang.declaration(left);
          if (d) does("assign", d, n);
        } else {
          const site = at(n);
          // `module.exports = value` replaces the export and leaves the value
          // alone. A later write to the export still reaches it through "store".
          const names =
            n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
            ts.isPropertyAccessExpression(left) &&
            left.name.text === "exports" &&
            ts.isIdentifier(left.expression) &&
            left.expression.text === "module" &&
            !declared(left.expression);
          if (!names) does("mark", n.left, site);
          if (
            (ts.isPropertyAccessExpression(left) ||
              ts.isElementAccessExpression(left)) &&
            n.operatorToken.kind === ts.SyntaxKind.EqualsToken
          ) {
            const root = lang.declaration(left.expression);
            if (root) {
              does("store", root, n, site);
            }
            // module.exports = list only names it for other files.
            let holder = unbox(left);
            while (ts.isPropertyAccessExpression(holder))
              holder = unbox(holder.expression);
            if (
              !ts.isIdentifier(holder) ||
              !["module", "exports"].includes(holder.text) ||
              declared(holder)
            )
              handOver(n.right, n);
          }
        }
      } else if (ts.isDeleteExpression(n)) does("mark", n.expression, at(n));
      else if (
        ts.isPostfixUnaryExpression(n) ||
        (ts.isPrefixUnaryExpression(n) &&
          (n.operator === ts.SyntaxKind.PlusPlusToken ||
            n.operator === ts.SyntaxKind.MinusMinusToken))
      )
        does("mark", n.operand, at(n));
      else if (ts.isCallExpression(n)) {
        const fn = unbox(n.expression);
        if (
          ts.isPropertyAccessExpression(fn) ||
          ts.isElementAccessExpression(fn)
        ) {
          const name = ts.isPropertyAccessExpression(fn)
            ? fn.name.text
            : ts.isStringLiteralLike(fn.argumentExpression)
              ? fn.argumentExpression.text
              : undefined;
          if (name && visitors.has(name) && n.arguments[0]) {
            const cb = callee(lang, n.arguments[0]);
            if (cb) does("element", cb, fn.expression);
          }
          if (name === undefined || arrayMutators.has(name))
            does("mark", fn.expression, at(n));
          // list.push.apply(list, more)
          const inner = unbox(fn.expression);
          if (
            (name === "apply" || name === "call") &&
            ((ts.isPropertyAccessExpression(inner) &&
              arrayMutators.has(inner.name.text)) ||
              ts.isElementAccessExpression(inner))
          ) {
            does("mark", inner.expression, at(n));
            if (n.arguments[0]) does("mark", n.arguments[0], at(n));
          }
          if (
            name &&
            ts.isIdentifier(fn.expression) &&
            ["Object", "Reflect"].includes(fn.expression.text) &&
            objectWriters.has(name) &&
            n.arguments.length
          ) {
            does("mark", n.arguments[0], at(n));
            const key = n.arguments[1];
            if (name === "defineProperty" && key && ts.isStringLiteralLike(key))
              prototypeWrite(n.arguments[0], key.text);
            for (const added of n.arguments.slice(1).map(unbox))
              if (
                ["assign", "defineProperties"].includes(name) &&
                ts.isObjectLiteralExpression(added)
              )
                for (const { name: item } of added.properties)
                  if (item && ts.isIdentifier(item))
                    prototypeWrite(n.arguments[0], item.text);
          }
        }
        // External functions may modify an object supplied by the caller.
        // Capturing the result of the call does not prevent a write.
        // Do not invalidate primitive keys, classes or callback declarations.
        if (
          !ts.isDecorator(n.parent) &&
          (ts.isIdentifier(fn) || ts.isPropertyAccessExpression(fn)) &&
          lang.origin(fn)
        ) {
          for (const arg of n.arguments) {
            let source = unbox(arg);
            for (let depth = 0; depth < 24; depth++) {
              lang.tick();
              if (
                ts.isPropertyAccessExpression(source) ||
                ts.isElementAccessExpression(source)
              ) {
                source = unbox(source.expression);
                continue;
              }
              if (!ts.isIdentifier(source)) break;
              const d = lang.declaration(source);
              if (!d || !ts.isVariableDeclaration(d) || !d.initializer) break;
              source = unbox(d.initializer);
            }
            if (
              ts.isObjectLiteralExpression(source) ||
              ts.isArrayLiteralExpression(source)
            ) {
              const site = at(n);
              // An external call can change a literal only after receiving it.
              // When nothing else writes to it, the first call gets it as written.
              const input = unbox(arg);
              if (ts.isIdentifier(input)) does("input", input, site);
              does("markDeep", arg, site);
            }
          }
        }
        const target = resolveCallee(lang, fn);
        if (target && ts.isParameter(target)) does("dispatch", target, n);
        else if (target) does("call", target, n);
        if (
          !target &&
          !ts.isDecorator(n.parent) &&
          !lang.origin(fn) &&
          !readsOnly(lang, n)
        )
          for (const arg of n.arguments) handOver(arg, n);
      } else if (ts.isNewExpression(n)) {
        const d = lang.declaration(unbox(n.expression));
        const built =
          d && ts.isClassDeclaration(d)
            ? d.members.find(
                (m): m is ts.ConstructorDeclaration =>
                  ts.isConstructorDeclaration(m) && !!m.body,
              )
            : undefined;
        if (built) does("call", built, n);
        else if (!readsOnly(lang, n))
          for (const arg of n.arguments ?? []) handOver(arg, n);
      } else if (
        (ts.isMethodDeclaration(n) || ts.isPropertyDeclaration(n)) &&
        ts.isClassLike(n.parent) &&
        ts.isIdentifier(n.name)
      ) {
        // A subclass can be registered as the implementation of its base.
        const base = n.parent.heritageClauses?.find(
          (h) => h.token === ts.SyntaxKind.ExtendsKeyword,
        )?.types[0];
        if (base && imported(unbox(base.expression)))
          does("prototype", n.name.text);
      } else if (
        ts.isTypeElement(n) &&
        n.name &&
        ts.isIdentifier(n.name) &&
        ts.isInterfaceDeclaration(n.parent) &&
        ts.isModuleBlock(n.parent.parent) &&
        ts.isStringLiteral(n.parent.parent.parent.name)
      )
        // The project tells the compiler that something adds this member.
        does("prototype", n.name.text);
    });
    if (scan) lang.kept[file].scan = { ...scan, steps: lang.steps - before };
    scan = undefined;
  }
  scanned();
  // Substitute arguments per dispatch. Unioning every caller's arguments
  // would attribute writes by one callback to unrelated invocations.
  for (const [formal, dispatch] of dispatches) {
    const seen = new Set<ts.ParameterDeclaration>();
    function connect(param: ts.ParameterDeclaration, inputs: Inputs) {
      lang.tick();
      if (seen.has(param)) return;
      if (seen.size >= 32) throw Error("Callback resolution depth exceeded");
      seen.add(param);
      const owner = param.parent as Helper;
      const index = owner.parameters.indexOf(param);
      const sites = callers.get(owner);
      // Without a visible caller, the callback can be any function.
      if (!sites) for (const x of inputs) handOver(x, dispatch);
      // A callback may refer back to an earlier dispatcher. Only walk the
      // call sites present on entry, even if recursion discovers more.
      for (let i = 0, count = sites?.length ?? 0; i < count; i++) {
        const args = sites![i];
        lang.tick();
        const arg = args[index] ?? param.initializer;
        const target = arg && resolveCallee(lang, arg);
        const actual = inputs.map((x) => {
          lang.tick();
          const d = resolveCallee(lang, x);
          if (!d || !ts.isParameter(d) || d.parent !== owner) return x;
          return args[owner.parameters.indexOf(d)] ?? d.initializer ?? x;
        });
        if (!target) for (const x of actual) handOver(x, dispatch);
        else if (ts.isParameter(target)) connect(target, actual);
        else if (target !== owner) add(callers, target, actual);
      }
      seen.delete(param);
    }
    connect(formal, dispatch.arguments);
  }
  // A followed function can pass its own parameter on.
  for (const [param] of handed) {
    lang.tick();
    const fn = param.parent as Helper;
    const index = fn.parameters.indexOf(param);
    for (const args of callers.get(fn) ?? []) {
      const given = param.dotDotDotToken ? args.slice(index) : [args[index]];
      for (const arg of given) {
        if (!arg) continue;
        let call: ts.Node = arg;
        // A default value belongs to its parameter, not to a call.
        while (
          !ts.isCallExpression(call) &&
          !ts.isNewExpression(call) &&
          !ts.isParameter(call)
        )
          call = call.parent;
        handOver(arg, call);
      }
    }
  }
  function invalidate(
    d: ts.Declaration,
    site: Place,
    nested = false,
    preserve = false,
  ) {
    lang.tick();
    if (preserve && (ts.isClassDeclaration(d) || ts.isFunctionDeclaration(d)))
      return;
    if (origins.has(d) && origins.get(d) !== site) multipleWrites.add(d);
    const downgrading = !preserve && propagatedKeep.has(d);
    if (origins.has(d) && (!nested || propagated.has(d)) && !downgrading)
      return;
    if (nested) propagated.add(d);
    if (preserve) propagatedKeep.add(d);
    else propagatedKeep.delete(d);
    if (
      ts.isVariableDeclaration(d) &&
      d.initializer &&
      ts.isLiteralExpression(unbox(d.initializer)) &&
      d.parent.flags & ts.NodeFlags.Const
    )
      return;
    origins.set(d, site);
    if (nested)
      for (const source of stored.get(d) ?? [])
        mark(source, site, true, preserve);
    if (ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d)) {
      if (d.initializer) mark(d.initializer, site, nested, preserve);
    } else if (ts.isShorthandPropertyAssignment(d)) {
      const value =
        lang.checker.getShorthandAssignmentValueSymbol(d)?.valueDeclaration;
      if (value) invalidate(value, site, false, preserve);
    } else if (ts.isBindingElement(d)) {
      if (d.initializer) mark(d.initializer, site, nested, preserve);
      const owner = d.parent.parent;
      if (
        ts.isVariableDeclaration(owner) ||
        ts.isParameter(owner) ||
        ts.isBindingElement(owner)
      )
        invalidate(owner, site, true, preserve);
    } else if (ts.isParameter(d)) {
      const fn = d.parent as Helper;
      const index = fn.parameters.indexOf(d);
      for (const array of elements.get(fn) ?? []) {
        if (index === 0 || index === 2)
          mark(array, site, index === 0 || nested, preserve);
      }
      for (const args of callers.get(fn) ?? []) {
        lang.tick();
        const arg = args[index];
        if (
          d.initializer &&
          (!arg ||
            !(
              ts.isArrayLiteralExpression(arg) ||
              ts.isObjectLiteralExpression(arg) ||
              ts.isLiteralExpression(arg)
            ))
        )
          mark(d.initializer, site, nested, preserve);
        if (args.some(ts.isSpreadElement) || d.dotDotDotToken) {
          for (const x of args)
            mark(
              ts.isSpreadElement(x) ? x.expression : x,
              site,
              false,
              preserve,
            );
        } else if (args[index]) mark(args[index], site, nested, preserve);
      }
    }
  }
  function nested(expr: ts.Expression, site: Place) {
    const x = unbox(expr);
    const d = ts.isIdentifier(x) ? lang.declaration(x) : undefined;
    if (d && (ts.isClassDeclaration(d) || ts.isFunctionDeclaration(d))) return;
    mark(x, site, false, true);
  }
  for (const [input, site] of work) {
    lang.tick();
    const x = unbox(input);
    const through = deep.has(input);
    const preserve = keep.has(input);
    if (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) {
      mark(x.expression, site, true);
      const member = lang.declaration(x);
      if (
        member &&
        (ts.isPropertyAssignment(member) ||
          ts.isShorthandPropertyAssignment(member) ||
          ts.isPropertyDeclaration(member) ||
          // constructor(private readonly client: Client)
          ts.isParameter(member))
      )
        invalidate(member, site);
    } else if (ts.isIdentifier(x)) {
      const d = lang.declaration(x);
      if (!d) continue;
      // A direct assignment to a fresh value rebinds a parameter. It does
      // not mutate its caller's object. Other paths retain both aliases.
      let rebound = false;
      for (const change of assigned.get(d) ?? []) {
        lang.tick();
        mark(change.right, site, through, preserve);
        if (
          ts.isParameter(d) &&
          ts.isExpressionStatement(change.parent) &&
          ts.isBlock(change.parent.parent) &&
          change.parent.parent.parent === d.parent &&
          x.pos > change.end &&
          x.getSourceFile() === change.getSourceFile() &&
          (ts.isArrayLiteralExpression(change.right) ||
            ts.isObjectLiteralExpression(change.right))
        )
          rebound = true;
      }
      if (!rebound) invalidate(d, site, through, preserve);
    } else if (ts.isObjectLiteralExpression(x)) {
      for (const field of x.properties) {
        lang.tick();
        if (ts.isSpreadAssignment(field)) {
          if (through) mark(field.expression, site, true, preserve);
        } else if (ts.isPropertyAssignment(field))
          nested(field.initializer, site);
        else if (ts.isShorthandPropertyAssignment(field))
          invalidate(field, site, false, true);
      }
    } else if (ts.isArrayLiteralExpression(x)) {
      for (const item of x.elements) {
        lang.tick();
        if (ts.isSpreadElement(item)) {
          if (through) mark(item.expression, site, true, preserve);
        } else nested(item, site);
      }
    } else if (
      ts.isBinaryExpression(x) &&
      [
        ts.SyntaxKind.AmpersandAmpersandToken,
        ts.SyntaxKind.BarBarToken,
        ts.SyntaxKind.QuestionQuestionToken,
      ].includes(x.operatorToken.kind)
    ) {
      mark(x.left, site);
      mark(x.right, site);
    } else if (ts.isConditionalExpression(x)) {
      mark(x.whenTrue, site);
      mark(x.whenFalse, site);
    } else if (ts.isAwaitExpression(x)) mark(x.expression, site);
    else if (ts.isCallExpression(x)) {
      const method = unbox(x.expression);
      if (
        ts.isPropertyAccessExpression(method) &&
        method.name.text === "assign" &&
        ts.isIdentifier(method.expression) &&
        method.expression.text === "Object"
      ) {
        for (const [i, arg] of x.arguments.entries())
          if (i === 0 || through) mark(arg, site, through);
      }
      const mapped =
        through &&
        ts.isPropertyAccessExpression(method) &&
        method.name.text === "map" &&
        x.arguments[0];
      const target = callee(lang, mapped || x.expression);
      if (!target?.body) continue;
      if (!ts.isBlock(target.body)) mark(target.body, site);
      else {
        const returns = (node: ts.Node) => {
          lang.tick();
          if (ts.isFunctionLike(node)) return;
          if (ts.isReturnStatement(node) && node.expression)
            mark(node.expression, site);
          else ts.forEachChild(node, returns);
        };
        returns(target.body);
      }
    }
  }
  for (const [d, changes] of assigned)
    if (!origins.has(d)) origins.set(d, place(changes[0]));
  for (const [site, inputs] of directInputs)
    for (const input of inputs) {
      const d = lang.declaration(input);
      if (
        d &&
        origins.get(d) === site &&
        !multipleWrites.has(d) &&
        !assigned.has(d)
      )
        lang.beforeCall.add(input);
    }
  // Caching an instance elsewhere leaves its members alone unless that holder
  // is written again.
  for (const [site, [root, value]] of stores) {
    const d = ts.isIdentifier(value) ? lang.declaration(value) : undefined;
    if (
      d &&
      origins.get(d) === site &&
      !multipleWrites.has(d) &&
      !multipleWrites.has(root) &&
      !assigned.has(d)
    )
      lang.onlyStored.add(d);
  }
  return origins;
}
