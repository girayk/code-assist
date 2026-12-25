import ts from "typescript";
import ignore from "ignore";
import { satisfies } from "semver";
import {
  Closure,
  Language,
  place,
  relative,
  unbox,
  walk,
  Fields,
  Failure,
} from "./language";
import { links } from "./links";
import { describe, surroundings, describeOptions } from "./shape";
import { checkCompiled } from "./application";
import { evaluateCandidates } from "./coverage";
import { checkItems } from "./items";
import { checkFields, checkArgument, receiverModified } from "./fields";
import {
  compatibilityGuarded,
  redirectedImport,
  typeOnlyImport,
} from "./guards";
import { checkPayload, construction } from "./participants";
import {
  LifecycleCalls,
  State,
  functionScope,
  instanceDeclaration,
  lifecycleStates,
} from "./lifecycle";
import { Pack, Selector, matchMemberPattern } from "./pack";
import { Context, Facts } from "./model";

type Target = NonNullable<Selector["targets"]>[number];
type Site = {
  node: ts.Node;
  target?: Target;
  facts: Facts;
  member?: string;
  steps?: readonly string[];
  callbackMethod?: string;
  callbackParam?: number;
  callbackArity?: number;
};
type Sites = Map<string, Site[]>;
const slot = (
  kind: Selector["kind"] | "instance-chain" | "instance-callback",
  origin: string,
) => kind + "\0" + origin;

function owner(node: ts.Node) {
  for (let n: ts.Node | undefined = node; n; n = n.parent) {
    if (
      (ts.isClassDeclaration(n) ||
        ts.isMethodDeclaration(n) ||
        ts.isFunctionDeclaration(n) ||
        ts.isVariableDeclaration(n) ||
        ts.isPropertyDeclaration(n)) &&
      n.name &&
      ts.isIdentifier(n.name)
    )
      return n.name.text;
  }
  return "";
}
function target(n: ts.Node): Target | undefined {
  if (ts.isClassDeclaration(n)) return "class";
  if (ts.isMethodDeclaration(n)) return "method";
  if (ts.isParameter(n)) return "parameter";
  if (ts.isPropertyDeclaration(n)) return "property";
  if (ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n))
    return "accessor";
}
function callFacts(args: readonly ts.Expression[]): Facts {
  return {
    arity: args.length,
    argumentKinds: args.slice(0, 20).map((e) => ts.SyntaxKind[unbox(e).kind]),
  };
}
type ReceiverInfo = {
  via: string;
  origin?: string;
  doubt?: string;
  base?: string;
  path?: string[];
  steps?: string[];
  callbackMethod?: string;
  callbackParam?: number;
  callbackArity?: number;
};
function destructuredSource(
  d: ts.BindingElement,
): { init: ts.Expression | ts.ParameterDeclaration; path: string[] } | undefined {
  const path: string[] = [];
  let cur: ts.BindingElement = d;
  for (let i = 0; i < 8; i++) {
    if (cur.dotDotDotToken || cur.initializer) return;
    const keyNode = cur.propertyName ?? cur.name;
    const key =
      ts.isIdentifier(keyNode) || ts.isStringLiteral(keyNode)
        ? keyNode.text
        : undefined;
    if (!key) return;
    path.unshift(key);
    if (!ts.isObjectBindingPattern(cur.parent)) return;
    const owner = cur.parent.parent;
    if (ts.isVariableDeclaration(owner)) {
      if (!owner.initializer || !(owner.parent.flags & ts.NodeFlags.Const))
        return;
      return { init: owner.initializer, path };
    }
    if (ts.isParameter(owner))
      return owner.initializer ? undefined : { init: owner, path };
    if (ts.isBindingElement(owner)) {
      cur = owner;
      continue;
    }
    return;
  }
}
// What require() returns has the members of the default export and those of a
// namespace import. Rules may name either.
const REQUIRED = "require";
function sitesOf(
  sites: Sites,
  kind: Parameters<typeof slot>[0],
  origin: string,
) {
  const [from, name] = origin.split("#");
  const members = name?.replace(/^default(\.|$)/, "");
  return [
    ...(sites.get(slot(kind, origin)) ?? []),
    ...(name === undefined
      ? []
      : (sites.get(
          slot(kind, from + "#" + REQUIRED + (members ? "." + members : "")),
        ) ?? [])),
  ];
}
function callOrigin(
  lang: Language,
  expr: ts.Expression,
  depth = 0,
): string | undefined {
  if (depth > 4) return;
  const e = unbox(expr);
  const direct = lang.origin(e);
  if (direct?.endsWith("#default") && lang.required(e))
    return direct.replace(/default$/, REQUIRED);
  if (direct) return direct;
  if (ts.isPropertyAccessExpression(e) && !ts.isOptionalChain(e)) {
    const base = callOrigin(lang, e.expression, depth + 1);
    if (base) return base + "." + e.name.text;
  }
}

function isGlobalCacheAccess(
  lang: Language,
  expr: ts.Expression,
  depth = 0,
): boolean {
  if (depth > 6) return false;
  const u = unbox(expr);
  if (ts.isPropertyAccessExpression(u) || ts.isElementAccessExpression(u)) {
    const base = unbox(u.expression);
    if (
      ts.isIdentifier(base) &&
      (base.text === "globalThis" || base.text === "global") &&
      !lang.declaration(base)
    )
      return true;
    return isGlobalCacheAccess(lang, base, depth + 1);
  }
  if (ts.isIdentifier(u)) {
    const d = lang.declaration(u);
    if (
      d &&
      ts.isVariableDeclaration(d) &&
      d.initializer &&
      d.parent.flags & ts.NodeFlags.Const
    ) {
      const init = unbox(d.initializer);
      if (
        ts.isIdentifier(init) &&
        (init.text === "globalThis" || init.text === "global") &&
        !lang.declaration(init)
      )
        return true;
      return isGlobalCacheAccess(lang, init, depth + 1);
    }
  }
  return false;
}

// Other code decides which object arrives. Only its direct uses are checked.
const supplied = (r: ReceiverInfo) =>
  r.via === "annotation" || r.via === "injection";

function helperReturnReceiver(
  lang: Language,
  call: ts.CallExpression,
  depth: number,
): ReceiverInfo | undefined {
  const callee = unbox(call.expression);
  let fn:
    | ts.FunctionDeclaration
    | ts.ArrowFunction
    | ts.FunctionExpression
    | undefined;
  if (ts.isArrowFunction(callee) || ts.isFunctionExpression(callee)) {
    fn = callee;
  } else {
    const d = lang.declaration(callee);
    if (!d || lang.modified(d)) return;
    if (ts.isFunctionDeclaration(d)) fn = d;
    else if (
      ts.isVariableDeclaration(d) &&
      d.initializer &&
      d.parent.flags & ts.NodeFlags.Const
    ) {
      const init = unbox(d.initializer);
      if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) fn = init;
    } else if (ts.isExportAssignment(d) && !d.isExportEquals) {
      const init = unbox(d.expression);
      if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) fn = init;
    }
  }
  if (!fn || !fn.body || fn.asteriskToken) return;
  if (fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) {
    let parent = call.parent;
    while (ts.isExpression(parent) && unbox(parent) === call)
      parent = parent.parent;
    if (!ts.isAwaitExpression(parent)) return;
  }
  const returned = (expr: ts.Expression) => {
    const r = receiver(lang, expr, depth + 1);
    if (r?.origin && !supplied(r) && !receiverModified(lang, expr)) return r;
  };
  if (!ts.isBlock(fn.body)) return returned(fn.body);
  const returns: ts.ReturnStatement[] = [];
  const walk = (node: ts.Node) => {
    if (
      ts.isFunctionLike(node) ||
      ts.isClassLike(node) ||
      ts.isModuleDeclaration(node)
    )
      return;
    if (ts.isReturnStatement(node)) {
      returns.push(node);
      return;
    }
    ts.forEachChild(node, walk);
  };
  for (const st of fn.body.statements) walk(st);
  if (!returns.length) return;
  let agreed: ReceiverInfo | undefined;
  for (const ret of returns) {
    if (!ret.expression) return;
    const r = returned(ret.expression);
    if (!r) return;
    if (!agreed) {
      agreed = r;
    } else if (
      agreed.origin !== r.origin ||
      (agreed.path ?? []).join(".") !== (r.path ?? []).join(".") ||
      (agreed.steps ?? []).join(".") !== (r.steps ?? []).join(".")
    ) {
      return;
    }
  }
  return agreed;
}

// The parameter of a function that is passed to the package.
function callbackReceiver(
  lang: Language,
  d: ts.ParameterDeclaration,
  depth: number,
): ReceiverInfo | undefined {
  if (!ts.isArrowFunction(d.parent) && !ts.isFunctionExpression(d.parent)) return;
  const fn = d.parent;
  const paramIndex = fn.parameters.indexOf(d);
  let wrap: ts.Node = fn;
  while (
    wrap.parent &&
    (ts.isParenthesizedExpression(wrap.parent) ||
      ts.isAsExpression(wrap.parent) ||
      ts.isSatisfiesExpression(wrap.parent) ||
      ts.isTypeAssertionExpression(wrap.parent))
  )
    wrap = wrap.parent;
  if (
    wrap.parent &&
    ts.isCallExpression(wrap.parent) &&
    !ts.isOptionalChain(wrap.parent) &&
    wrap.parent.arguments.some((a) => a === wrap)
  ) {
    const outer = wrap.parent;
    const oe = unbox(outer.expression);
    const direct = callOrigin(lang, oe);
    if (direct) {
      return {
        via: "callback",
        origin: direct,
        callbackParam: paramIndex,
        callbackArity: fn.parameters.length,
      };
    }
    if (ts.isPropertyAccessExpression(oe) && !ts.isOptionalChain(oe)) {
      const outerRec = receiver(lang, oe.expression, depth + 1);
      // The parameter of a callback has its own events, and so does a
      // member of the object. Only the member name tells them apart.
      if (
        outerRec?.origin &&
        !supplied(outerRec) &&
        outerRec.via !== "callback"
      ) {
        return {
          via: "callback",
          origin: outerRec.base ?? outerRec.origin,
          callbackMethod: [...(outerRec.path ?? []), oe.name.text].join("."),
          callbackParam: paramIndex,
          callbackArity: fn.parameters.length,
          steps: outerRec.steps,
        };
      }
    }
  }
}
// A type annotation describes a candidate receiver. It cannot authorize a finding.
function receiver(
  lang: Language,
  node: ts.Expression,
  depth = 0,
): ReceiverInfo | undefined {
  if (depth > 12) return;
  lang.tick();
  const n = unbox(node);
  if (ts.isAwaitExpression(n)) return receiver(lang, n.expression, depth + 1);
  if (
    ts.isBinaryExpression(n) &&
    (n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
      n.operatorToken.kind === ts.SyntaxKind.BarBarToken)
  ) {
    const right = receiver(lang, n.right, depth + 1);
    if (right?.origin && right.via !== "annotation") {
      const left = receiver(lang, n.left, depth + 1);
      const same =
        left?.origin === right.origin &&
        (left.path ?? []).join(".") === (right.path ?? []).join(".") &&
        (left.steps ?? []).join(".") === (right.steps ?? []).join(".");
      if (isGlobalCacheAccess(lang, n.left)) {
        if (!left || same) return right;
      } else if (same) return left.via === "annotation" ? left : right;
    }
  }
  if (ts.isNewExpression(n))
    return { via: "construction", origin: callOrigin(lang, n.expression) };
  if (ts.isPropertyAccessExpression(n) && !ts.isOptionalChain(n)) {
    const inner = receiver(lang, n.expression, depth + 1);
    if (inner?.origin) {
      return {
        ...inner,
        path: [...(inner.path ?? []), n.name.text],
      };
    }
  }
  if (ts.isCallExpression(n) && !ts.isOptionalChain(n)) {
    const callee = unbox(n.expression);
    const direct = callOrigin(lang, callee);
    if (direct) return { via: "result", origin: direct };
    if (ts.isPropertyAccessExpression(callee)) {
      const inner = receiver(lang, callee.expression, depth + 1);
      if (inner?.origin) {
        const step = inner.path?.length
          ? [...inner.path, callee.name.text].join(".")
          : callee.name.text;
        return {
          via: inner.via,
          doubt: inner.doubt,
          origin: inner.origin + "." + step,
          base: inner.base ?? inner.origin,
          steps: [...(inner.steps ?? []), step],
          callbackMethod: inner.callbackMethod,
          callbackParam: inner.callbackParam,
          callbackArity: inner.callbackArity,
        };
      }
    }
    const helper = helperReturnReceiver(lang, n, depth);
    if (helper) return helper;
  }
  const d = lang.declaration(n);
  if (d && ts.isExportAssignment(d) && !d.isExportEquals)
    return receiver(lang, d.expression, depth + 1);
  if (d && ts.isBindingElement(d)) {
    const src = destructuredSource(d);
    if (src) {
      const inner = ts.isParameter(src.init)
        ? callbackReceiver(lang, src.init, depth)
        : receiver(lang, src.init, depth + 1);
      if (inner?.origin) {
        return {
          ...inner,
          path: [...(inner.path ?? []), ...src.path],
        };
      }
    }
  }
  if (
    d &&
    (ts.isParameter(d) ||
      ts.isPropertyDeclaration(d) ||
      ts.isVariableDeclaration(d))
  ) {
    const given = ts.isParameter(d) && callbackReceiver(lang, d, depth);
    if (given) return given;
    if (
      ts.isVariableDeclaration(d) &&
      d.initializer &&
      d.parent.flags & ts.NodeFlags.Const
    ) {
      const initRec = receiver(lang, d.initializer, depth + 1);
      if (initRec?.origin) return initRec;
    }
    // A subclass can override any other field and a decorator can replace it.
    if (
      ts.isPropertyDeclaration(d) &&
      d.initializer &&
      d.modifiers?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword) &&
      d.modifiers.some((m) => m.kind === ts.SyntaxKind.PrivateKeyword) &&
      !ts.getDecorators(d)?.length &&
      !lang.modified(d)
    ) {
      const initRec = receiver(lang, d.initializer, depth + 1);
      if (initRec?.origin) return initRec;
    }
    const injected = lang.injected(d);
    if (injected)
      return { via: injected.doubt ? "annotation" : "injection", ...injected };
    if (d.type && ts.isTypeReferenceNode(d.type))
      return { via: "annotation", origin: lang.origin(d.type.typeName) };
  }
}
export function prologue(statements: readonly ts.Statement[]) {
  const result: ts.StringLiteral[] = [];
  for (const st of statements) {
    if (!ts.isExpressionStatement(st) || !ts.isStringLiteral(st.expression))
      break;
    if (!st.expression.getText().includes("\\")) result.push(st.expression);
  }
  return result;
}
export function collectSites(
  lang: Language,
  kinds?: ReadonlySet<Selector["kind"]>,
) {
  const want = (kind: Selector["kind"]) => !kinds || kinds.has(kind);
  const wantDirective = want("directive");
  const wantImplements = want("implements");
  const wantDecorator = want("decorator");
  const wantCall = want("call");
  const wantInstance = want("instance");
  const wantNew = want("new");
  const wantMember = want("member");
  const wantReference = want("reference");
  const wantJsx = want("jsx");
  const wantImport = want("import");
  const sites: Sites = new Map();
  const files: string[] = [];
  function add(
    kind: Selector["kind"] | "instance-chain" | "instance-callback",
    origin: string | undefined,
    node: ts.Node,
    facts: Facts,
    domain?: Target,
    member?: string,
    steps?: readonly string[],
    callbackMethod?: string,
    callbackParam?: number,
    callbackArity?: number,
  ) {
    if (!origin) return;
    const key = slot(kind, origin);
    let list = sites.get(key);
    if (!list) sites.set(key, (list = []));
    list.push({
      node,
      target: domain,
      member,
      facts,
      ...(steps ? { steps } : {}),
      ...(callbackMethod !== undefined ? { callbackMethod } : {}),
      ...(callbackParam !== undefined ? { callbackParam } : {}),
      ...(callbackArity !== undefined ? { callbackArity } : {}),
    });
  }
  for (const sf of lang.sources) {
    if (wantImport) {
      for (const st of sf.statements) {
        if (
          (ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) &&
          st.moduleSpecifier &&
          ts.isStringLiteral(st.moduleSpecifier)
        ) {
          add("import", st.moduleSpecifier.text + "#*", st, {
            specifier: st.moduleSpecifier.text,
          });
        }
      }
    }
    lang.syntax(sf).sites.forEach((n) => {
      lang.tick();
      if (wantImport && ts.isCallExpression(n) && n.arguments.length >= 1) {
        const arg0 = unbox(n.arguments[0]);
        if (
          ts.isStringLiteralLike(arg0) &&
          (n.expression.kind === ts.SyntaxKind.ImportKeyword ||
            (ts.isIdentifier(n.expression) &&
              n.expression.text === "require" &&
              !lang.declaration(n.expression)))
        ) {
          add("import", arg0.text + "#*", n, { specifier: arg0.text });
        }
      }
      if (
        wantDirective &&
        (ts.isSourceFile(n) ||
          (ts.isBlock(n) &&
            ts.isFunctionLike(n.parent) &&
            "body" in n.parent &&
            n.parent.body === n))
      ) {
        const module = ts.isSourceFile(n);
        for (const item of prologue(n.statements))
          add(
            "directive",
            item.text,
            item,
            {
              async:
                !module &&
                ts.canHaveModifiers(n.parent) &&
                !!ts
                  .getModifiers(n.parent)
                  ?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword),
            },
            module ? "module" : "function",
          );
      }
      if (wantImplements && ts.isClassDeclaration(n)) {
        for (const clause of n.heritageClauses ?? []) {
          if (clause.token !== ts.SyntaxKind.ImplementsKeyword) continue;
          for (const type of clause.types) {
            const origin = lang.origin(type.expression, true);
            if (!origin) continue;
            for (const method of n.members) {
              lang.tick();
              if (
                ts.isMethodDeclaration(method) &&
                ts.isIdentifier(method.name) &&
                method.body &&
                !method.modifiers?.some(
                  (m) => m.kind === ts.SyntaxKind.StaticKeyword,
                )
              ) {
                add(
                  "implements",
                  origin,
                  method,
                  {
                    via: "interface",
                    className: n.name?.text ?? "",
                    async: !!method.modifiers?.some(
                      (m) => m.kind === ts.SyntaxKind.AsyncKeyword,
                    ),
                    arity: method.parameters.length,
                  },
                  undefined,
                  method.name.text,
                );
              }
            }
          }
        }
      }
      if (wantDecorator && ts.isDecorator(n)) {
        const expr = n.expression,
          call = ts.isCallExpression(expr) ? expr : undefined;
        const t = target(n.parent);
        const facts = callFacts(call?.arguments ?? []);
        if (ts.isParameter(n.parent))
          facts.index = n.parent.parent.parameters.indexOf(n.parent);
        add("decorator", lang.origin(call?.expression ?? expr), n, facts, t);
      }
      if (
        (wantCall || wantInstance) &&
        ts.isCallExpression(n) &&
        !ts.isDecorator(n.parent)
      ) {
        const e = unbox(n.expression);
        const origin = wantCall ? callOrigin(lang, e) : undefined;
        if (ts.isPropertyAccessExpression(e)) {
          if (wantInstance) {
            const r = receiver(lang, e.expression);
            if (r?.origin) {
              const instFacts = {
                ...callFacts(n.arguments),
                via: r.via,
                ...(r.doubt ? { doubt: r.doubt } : {}),
              };
              const memberName = r.path?.length
                ? [...r.path, e.name.text].join(".")
                : e.name.text;
              if (r.via === "callback") {
                add(
                  "instance-callback",
                  r.base ?? r.origin,
                  n,
                  instFacts,
                  undefined,
                  memberName,
                  r.steps,
                  r.callbackMethod,
                  r.callbackParam,
                  r.callbackArity,
                );
              } else {
                add(
                  "instance",
                  r.origin,
                  n,
                  instFacts,
                  undefined,
                  memberName,
                  r.steps,
                );
                if (r.base && r.steps?.length)
                  add(
                    "instance-chain",
                    r.base,
                    n,
                    instFacts,
                    undefined,
                    memberName,
                    r.steps,
                  );
              }
            }
          }
        }
        if (origin) add("call", origin, n, callFacts(n.arguments));
      }
      if (wantNew && ts.isNewExpression(n))
        add("new", callOrigin(lang, n.expression), n, callFacts(n.arguments ?? []));
      if (
        wantMember &&
        ts.isPropertyAccessExpression(n) &&
        !ts.isCallExpression(n.parent)
      ) {
        const r = receiver(lang, n.expression);
        if (r?.origin)
          add("member", r.origin + "." + n.name.text, n, { via: r.via });
      }
      if (wantReference && ts.isPropertyAssignment(n)) {
        const init = unbox(n.initializer);
        if (ts.isIdentifier(init) || ts.isPropertyAccessExpression(init))
          add("reference", lang.origin(init), n, {
            field: ts.isIdentifier(n.name) ? n.name.text : "",
          });
      }
      if (
        wantJsx &&
        (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n))
      ) {
        const name = n.tagName;
        if (ts.isIdentifier(name) && /^[a-z]/.test(name.text)) return;
        if (ts.isIdentifier(name) || ts.isPropertyAccessExpression(name)) {
          const props = n.attributes.properties;
          add("jsx", lang.origin(name), n, {
            props: props.filter(ts.isJsxAttribute).map((x) => x.name.getText()),
            spreads: props.filter(ts.isJsxSpreadAttribute).length,
          });
        }
      }
    });
    files.push(relative(sf));
  }
  return { sites, files };
}
export function planParticipantSites(
  c: Context,
  s: NonNullable<Pack["participants"]>,
  sites: Sites,
) {
  const calls = s.methods.flatMap(
    (m) =>
      sitesOf(sites, "call", s.entry.from + "#" + s.entry.name + "." + m),
  );
  const inputs = calls.map(({ node }, index) => {
    if (!ts.isCallExpression(node))
      throw Error("Invalid participant boot site");
    return {
      boot: node,
      key: JSON.stringify([
        "participant boot",
        relative(node),
        node.getStart(),
        index,
      ]),
    };
  });
  c.plan.declare(s.contracts.map((x) => x.rule));
  c.plan.domain(
    "participant boots",
    inputs.map((x) => x.key),
  );
  return inputs;
}
type Selection = {
  selector: Selector;
  origin: string;
  matches: { site: Site; key: string }[];
};

function matchesFileGlobs(file: string, globs: readonly string[]): boolean {
  const clean = file.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!clean) return false;
  return ignore().add([...globs]).ignores(clean);
}

function selectorMatchesContext(
  selector: Selector,
  file: string,
  consumerDeps?: ReadonlySet<string>,
  resolveDepVersion?: (dep: string) => string | undefined,
): boolean {
  if (selector.notIn && matchesFileGlobs(file, selector.notIn)) return false;
  if (selector.when) {
    if (selector.when.files && !matchesFileGlobs(file, selector.when.files)) {
      return false;
    }
    if (selector.when.dependencies && consumerDeps) {
      if (!selector.when.dependencies.every((d) => consumerDeps.has(d))) {
        return false;
      }
    }
    if (selector.when.missingDependencies && consumerDeps) {
      if (selector.when.missingDependencies.some((d) => consumerDeps.has(d))) {
        return false;
      }
    }
    if (selector.when.dependencyRanges) {
      for (const [dep, range] of Object.entries(
        selector.when.dependencyRanges,
      )) {
        const ver = resolveDepVersion?.(dep);
        if (!ver || !satisfies(ver, range, { includePrerelease: true })) {
          return false;
        }
      }
    }
  }
  return true;
}

function isUnhandledCallStatement(node: ts.Node): boolean {
  let cur: ts.Node = node;
  while (
    cur.parent &&
    (ts.isParenthesizedExpression(cur.parent) ||
      ts.isAsExpression(cur.parent) ||
      ts.isSatisfiesExpression(cur.parent) ||
      ts.isNonNullExpression(cur.parent) ||
      ts.isTypeAssertionExpression(cur.parent))
  ) {
    cur = cur.parent;
  }
  return Boolean(
    cur.parent &&
      ts.isExpressionStatement(cur.parent) &&
      cur.parent.expression === cur,
  );
}

// const request = build().add(1); request.add(2); await request;
// A step of a mutable builder is not lost when the stored builder is used.
function continuesStoredChain(
  lang: Language,
  call: ts.CallExpression,
  isStep: (name: string) => boolean,
): boolean {
  const rootOf = (e: ts.Expression) => {
    let root = unbox(e);
    while (ts.isCallExpression(root) || ts.isPropertyAccessExpression(root))
      root = unbox(root.expression);
    return root;
  };
  const root = rootOf(call);
  const d = ts.isIdentifier(root) && lang.declaration(root);
  if (!d || !ts.isVariableDeclaration(d) || !d.initializer) return false;
  const init = unbox(d.initializer);
  if (
    !ts.isCallExpression(init) ||
    !ts.isPropertyAccessExpression(init.expression) ||
    !isStep(init.expression.name.text)
  )
    return false;
  let used = false;
  walk(d.getSourceFile(), (n) => {
    lang.tick();
    if (
      used ||
      !ts.isIdentifier(n) ||
      n === root ||
      n === d.name ||
      n.text !== root.text ||
      lang.declaration(n) !== d
    )
      return;
    let end: ts.Node = n;
    while (
      (ts.isPropertyAccessExpression(end.parent) ||
        ts.isCallExpression(end.parent)) &&
      end.parent.expression === end
    )
      end = end.parent;
    // request.buffer().end(done) sends the request without a promise.
    let last: ts.Node = end;
    while (ts.isCallExpression(last) || ts.isPropertyAccessExpression(last)) {
      if (
        ts.isCallExpression(last) &&
        ts.isPropertyAccessExpression(last.expression) &&
        (!isStep(last.expression.name.text) || isLastArgCallback(lang, last))
      )
        break;
      last = unbox(last.expression);
    }
    used = !isUnhandledCallStatement(end) || ts.isCallExpression(last);
  });
  return used;
}

// load().id and const { id } = load() read the promise, not its result.
function readsPromise(call: ts.Node): boolean {
  let cur = call;
  while (ts.isExpression(cur.parent) && unbox(cur.parent) === call)
    cur = cur.parent;
  const p = cur.parent;
  const foreign = (name: ts.Node) =>
    ts.isIdentifier(name) && !["then", "catch", "finally"].includes(name.text);
  return ts.isPropertyAccessExpression(p)
    ? foreign(p.name)
    : ts.isVariableDeclaration(p) &&
        ts.isObjectBindingPattern(p.name) &&
        p.name.elements.some(
          (e) => !e.dotDotDotToken && foreign(e.propertyName ?? e.name),
        );
}
// load({ data }) has nothing to wait for when the options hold the data.
function setsField(
  lang: Language,
  arg: ts.Expression | undefined,
  names: readonly string[],
): boolean | undefined {
  if (!arg) return false;
  if (ts.isSpreadElement(arg)) return undefined;
  const e = unbox(arg);
  let open = false;
  if (ts.isObjectLiteralExpression(e))
    for (const prop of e.properties) {
      if (ts.isSpreadAssignment(prop)) {
        const inner = setsField(lang, prop.expression, names);
        if (inner) return true;
        if (inner === undefined) open = true;
      } else if (prop.name && ts.isComputedPropertyName(prop.name)) open = true;
      else if (
        prop.name &&
        !ts.isPrivateIdentifier(prop.name) &&
        names.includes(prop.name.text)
      ) {
        if (!ts.isPropertyAssignment(prop)) return true;
        const v = lang.value(prop.initializer);
        if (v !== null && v !== undefined) return true;
      }
    }
  else {
    const v = lang.value(e);
    if (v instanceof Fields) {
      if (names.some((name) => v.has(name))) return true;
      open = !!v.opaque;
    } else open = v instanceof Failure;
  }
  return open ? undefined : false;
}
function isLastArgCallback(
  lang: Language,
  call: ts.CallExpression,
): boolean | undefined {
  if (call.arguments.length === 0) return false;
  const last = call.arguments[call.arguments.length - 1];
  if (ts.isSpreadElement(last)) return undefined;
  const u = unbox(last);
  if (ts.isArrowFunction(u) || ts.isFunctionExpression(u)) return true;
  if (
    ts.isStringLiteralLike(u) ||
    ts.isTemplateExpression(u) ||
    ts.isNumericLiteral(u) ||
    ts.isBigIntLiteral(u) ||
    ts.isArrayLiteralExpression(u) ||
    ts.isObjectLiteralExpression(u) ||
    ts.isNewExpression(u) ||
    ts.isRegularExpressionLiteral(u) ||
    u.kind === ts.SyntaxKind.TrueKeyword ||
    u.kind === ts.SyntaxKind.FalseKeyword ||
    u.kind === ts.SyntaxKind.NullKeyword
  )
    return false;
  if (ts.isIdentifier(u)) {
    const d = lang.declaration(u);
    if (
      d &&
      ts.isVariableDeclaration(d) &&
      d.initializer &&
      ts.isVariableDeclarationList(d.parent) &&
      d.parent.flags & ts.NodeFlags.Const &&
      ts.isNewExpression(unbox(d.initializer))
    )
      return false;
  }
  const v = lang.value(u);
  if (v instanceof Failure) return undefined;
  if (v instanceof Closure) return true;
  if (
    v &&
    typeof v === "object" &&
    "kind" in v &&
    (ts.isFunctionDeclaration(v) ||
      ts.isFunctionExpression(v) ||
      ts.isArrowFunction(v) ||
      ts.isMethodDeclaration(v))
  )
    return true;
  if (
    v === undefined ||
    v === null ||
    typeof v !== "object" ||
    Array.isArray(v) ||
    v instanceof Fields
  )
    return false;
  return undefined;
}

function walkFluentChain(
  start: ts.Node,
  mustCall: readonly string[],
): { end: ts.Node; matched: boolean; invokedPromiseMethod: boolean } {
  let cur: ts.Node = start;
  let invokedPromiseMethod = false;
  while (cur.parent) {
    const p = cur.parent;
    if (
      ts.isParenthesizedExpression(p) ||
      ts.isAsExpression(p) ||
      ts.isSatisfiesExpression(p) ||
      ts.isNonNullExpression(p) ||
      ts.isTypeAssertionExpression(p)
    ) {
      cur = p;
      continue;
    }
    if (
      ts.isPropertyAccessExpression(p) &&
      p.expression === cur &&
      !ts.isOptionalChain(p) &&
      ts.isCallExpression(p.parent) &&
      p.parent.expression === p
    ) {
      const name = p.name.text;
      if (mustCall.includes(name))
        return { end: p.parent, matched: true, invokedPromiseMethod };
      if (name === "then" || name === "catch" || name === "finally")
        invokedPromiseMethod = true;
      cur = p.parent;
      continue;
    }
    break;
  }
  return { end: cur, matched: false, invokedPromiseMethod };
}

function enclosingBlock(node: ts.Node): ts.Node | undefined {
  let cur: ts.Node | undefined = node.parent;
  while (cur) {
    if (
      ts.isBlock(cur) ||
      ts.isSourceFile(cur) ||
      ts.isModuleBlock(cur) ||
      ts.isCaseClause(cur) ||
      ts.isDefaultClause(cur)
    )
      return cur;
    cur = cur.parent;
  }
  return undefined;
}

function evaluateRequireChain(
  lang: Language,
  callNode: ts.CallExpression,
  mustCall: readonly string[],
  awaitedResult = false,
): boolean | undefined {
  const inline = walkFluentChain(callNode, mustCall);
  if (inline.matched) return true;
  // connect().then((c) => c.release()): the callback gets the awaited value.
  const then = callNode.parent;
  if (
    awaitedResult &&
    ts.isPropertyAccessExpression(then) &&
    then.expression === callNode &&
    then.name.text === "then" &&
    ts.isCallExpression(then.parent) &&
    then.parent.expression === then
  ) {
    const fn = then.parent.arguments[0] && unbox(then.parent.arguments[0]);
    if (!fn || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)))
      return undefined;
    const [param] = fn.parameters;
    if (!param) return false;
    return ts.isIdentifier(param.name) && fn.body
      ? callsOneOf(lang, param, fn.body, mustCall)
      : undefined;
  }
  let end = inline.end;
  let parent = end.parent;
  if (!parent) return undefined;
  if (awaitedResult && ts.isAwaitExpression(parent)) {
    end = parent;
    parent = end.parent;
    if (!parent) return undefined;
  }
  if (
    (ts.isExpressionStatement(parent) && parent.expression === end) ||
    ts.isAwaitExpression(parent) ||
    ts.isVoidExpression(parent) ||
    inline.invokedPromiseMethod
  )
    return false;
  if (
    ts.isVariableDeclaration(parent) &&
    parent.initializer === end &&
    ts.isIdentifier(parent.name)
  ) {
    const decl = parent;
    const stmt = decl.parent?.parent;
    if (
      stmt &&
      ts.isVariableStatement(stmt) &&
      stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    )
      return undefined;
    const scope = enclosingBlock(decl);
    if (!scope) return undefined;
    return callsOneOf(lang, decl, scope, mustCall);
  }
  return undefined;
}

// Is one of the methods called on the variable? undefined: another place gets it.
function callsOneOf(
  lang: Language,
  decl: ts.VariableDeclaration | ts.ParameterDeclaration,
  scope: ts.Node,
  mustCall: readonly string[],
): boolean | undefined {
  let foundMustCall = false;
  let escaped = false;
  const visit = (n: ts.Node) => {
    if (foundMustCall) return;
    lang.tick();
    if (n.end <= decl.end) return;
    if (ts.isIdentifier(n) && lang.declaration(n) === decl) {
      const np = n.parent;
      if (
        np &&
        ((ts.isPropertyAccessExpression(np) && np.name === n) ||
          (ts.isPropertyAssignment(np) && np.name === n))
      )
        return;
      if (
        np &&
        ts.isBinaryExpression(np) &&
        np.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        np.left === n
      )
        return;
      const chained = walkFluentChain(n, mustCall);
      if (chained.matched) {
        foundMustCall = true;
        return;
      }
      const cp = chained.end.parent;
      if (
        cp &&
        ((ts.isExpressionStatement(cp) && cp.expression === chained.end) ||
          ts.isVoidExpression(cp) ||
          ts.isAwaitExpression(cp) ||
          (ts.isBinaryExpression(cp) &&
            cp.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
            cp.right === chained.end &&
            ts.isIdentifier(cp.left) &&
            lang.declaration(cp.left) === decl))
      )
        return;
      escaped = true;
      return;
    }
    ts.forEachChild(n, visit);
  };
  if (ts.isExpression(scope)) visit(scope);
  else ts.forEachChild(scope, visit);
  if (foundMustCall) return true;
  if (escaped) return undefined;
  return false;
}
export function planSelectorSites(
  c: Context,
  selectors: Selector[],
  sites: Sites,
  consumerDeps?: ReadonlySet<string>,
  resolveDepVersion?: (dep: string) => string | undefined,
) {
  const groups: Selection[] = [];
  const inputs: string[] = [];
  for (const [index, selector] of selectors.entries()) {
    const rules = [
      ...(selector.checks ?? []).map((check) => check.rule),
      ...(selector.argumentContract ? [selector.argumentContract.rule] : []),
      ...(selector.project?.unitRule ? [selector.project.unitRule] : []),
      ...(selector.payloadOptions ? [selector.payloadOptions.rule] : []),
      ...(selector.items ? [selector.items.rule] : []),
      ...(selector.prohibit ? [selector.prohibit] : []),
      ...(selector.requireAwait ? [selector.requireAwait] : []),
      ...(selector.requireChain ? [selector.requireChain.rule] : []),
      ...(selector.lifecycle?.forbidDuplicate
        ? [selector.lifecycle.forbidDuplicate]
        : []),
      ...(selector.lifecycle?.forbidAfter
        ? [selector.lifecycle.forbidAfter.rule]
        : []),
    ];
    c.plan.declare(rules);
    if (selector.compiled) c.plan.declare([selector.compiled.rule]);
    const seenNodes = new Set<ts.Node>();
    const froms = !selector.from
      ? [undefined]
      : Array.isArray(selector.from)
        ? selector.from
        : [selector.from];
    for (const [fromIndex, from] of froms.entries()) {
      const names = [...selector.names, ...(selector.fixtures?.names ?? [])];
      for (const [nameIndex, name] of names.entries()) {
        const origin = from ? from + "#" + name : name;
        const field =
          nameIndex < selector.names.length
            ? undefined
            : selector.fixtures!.field + ".";
        const group: Selection = { selector, origin, matches: [] };
        groups.push(group);
        const candidates = field
          ? sitesOf(sites, "instance-callback", origin)
              .filter(
                (site) =>
                  site.callbackParam === 0 &&
                  !site.callbackMethod &&
                  !site.steps?.length &&
                  site.member?.startsWith(field),
              )
              .map((site) => ({
                ...site,
                member: site.member!.slice(field.length),
              }))
          : selector.callback
          ? sitesOf(sites, "instance-callback", origin).filter(
              (site) => {
                const cb = selector.callback!;
                if (site.callbackParam !== cb.param) return false;
                if (
                  cb.methods &&
                  (!site.callbackMethod ||
                    !cb.methods.includes(site.callbackMethod))
                )
                  return false;
                if (
                  cb.minParams !== undefined &&
                  (site.callbackArity === undefined ||
                    site.callbackArity < cb.minParams)
                )
                  return false;
                if (
                  cb.maxParams !== undefined &&
                  (site.callbackArity === undefined ||
                    site.callbackArity > cb.maxParams)
                )
                  return false;
                if (site.steps?.length) {
                  if (
                    !selector.fluent ||
                    !site.steps.every((step) =>
                      selector.fluent!.some((p) => matchMemberPattern(p, step)),
                    )
                  )
                    return false;
                }
                return true;
              },
            )
          : [
              ...sitesOf(sites, selector.kind, origin),
              ...(selector.kind === "instance" && selector.fluent
                ? sitesOf(sites, "instance-chain", origin).filter(
                    (site) =>
                      site.steps?.every((step) =>
                        selector.fluent!.some((p) =>
                          matchMemberPattern(p, step),
                        ),
                      ),
                  )
                : []),
            ];
        for (const site of candidates) {
          if (
            selector.fluentIncludes &&
            !site.steps?.some((step) => selector.fluentIncludes!.includes(step))
          )
            continue;
          if (seenNodes.has(site.node)) continue;
          seenNodes.add(site.node);
          if (
            selector.targets &&
            (!site.target || !selector.targets.includes(site.target))
          )
            continue;
          if (
            selector.members &&
            (!site.member ||
              !selector.members.some((p) =>
                matchMemberPattern(p, site.member!),
              ))
          )
            continue;
          if (
            !selectorMatchesContext(
              selector,
              relative(site.node),
              consumerDeps,
              resolveDepVersion,
            )
          )
            continue;
          const key = JSON.stringify([
            "selector",
            index,
            fromIndex,
            nameIndex,
            relative(site.node),
            site.node.getStart(),
            group.matches.length,
          ]);
          group.matches.push({ site, key });
          inputs.push(key);
          const contract = selector.argumentContract;
          const skippedRules = new Set([
            ...(contract?.member &&
            (!site.member || !matchMemberPattern(contract.member, site.member))
              ? [contract.rule]
              : []),
            ...(selector.checks ?? [])
              .filter(
                (chk) =>
                  chk.member &&
                  (!site.member || !matchMemberPattern(chk.member, site.member)),
              )
              .map((chk) => chk.rule),
            ...(selector.requireChain &&
            (!site.member ||
              !selector.requireChain.after.some((p) =>
                matchMemberPattern(p, site.member!),
              ))
              ? [selector.requireChain.rule]
              : []),
            ...(selector.lifecycle?.forbidDuplicate &&
            (!site.member ||
              !selector.lifecycle.terminal.some((p) =>
                matchMemberPattern(p, site.member!),
              ))
              ? [selector.lifecycle.forbidDuplicate]
              : []),
            ...(selector.lifecycle?.forbidAfter &&
            (!site.member ||
              !selector.lifecycle.forbidAfter.members.some((p) =>
                matchMemberPattern(p, site.member!),
              ))
              ? [selector.lifecycle.forbidAfter.rule]
              : []),
          ]);
          c.plan.expect(
            key,
            skippedRules.size
              ? rules.filter((rule) => !skippedRules.has(rule))
              : rules,
          );
        }
      }
    }
  }
  c.plan.domain("selector sites", inputs);
  return groups;
}

export function observeSites(
  c: Context,
  lang: Language,
  selections: Selection[],
  releases: Record<string, string>,
  metadata: ReadonlySet<string>,
) {
  const evidence = links(c, lang);
  for (const { selector, origin, matches: selected } of selections) {
    const name = origin.slice(origin.lastIndexOf("#") + 1);
    const matches = new Map<ts.NewExpression, Map<string, ts.Node>>();
    const lifecycles = new Map<ts.Declaration, LifecycleCalls>();
    const flows = new Map<ts.Node, Map<ts.Node, Map<ts.Node, State>>>();
    const lifecycleDeclaration = (site: Site) =>
      site.facts.via !== "annotation" &&
      ts.isCallExpression(site.node) &&
      ts.isPropertyAccessExpression(site.node.expression)
        ? instanceDeclaration(lang, site.node.expression.expression)
        : undefined;
    for (const { site } of selector.lifecycle ? selected : []) {
      const { terminal, reset } = selector.lifecycle!;
      const decl = lifecycleDeclaration(site);
      if (!decl) continue;
      const call = site.node as ts.CallExpression;
      const calls: LifecycleCalls = lifecycles.get(decl) ?? {
        terminals: new Set(),
        resets: new Set(),
        tracked: new Set(),
      };
      lifecycles.set(decl, calls);
      calls.tracked.add(call);
      if (terminal.some((p) => matchMemberPattern(p, site.member!)))
        calls.terminals.add(call);
      if (reset?.some((p) => matchMemberPattern(p, site.member!)))
        calls.resets.add(call);
    }
    for (const { site, key } of selected) {
      lang.tick();
      let unitPlanned = false;
      const facts: Facts = { ...site.facts, owner: owner(site.node), origin };
      if (site.target) facts.target = site.target;
      if (site.member) facts.member = site.member;
      const callee =
        ts.isCallExpression(site.node) || ts.isNewExpression(site.node)
          ? site.node.expression
          : undefined;
      // All classes share the injected object, so a write in any of them counts.
      if (
        facts.via === "injection" &&
        callee &&
        ts.isPropertyAccessExpression(callee) &&
        (site.member?.split(".").some((m) => lang.memberWrites.has(m)) ||
          lang.memberNames.has(callee.name.text) ||
          compatibilityGuarded(lang, site.node, callee, callee.expression))
      ) {
        facts.via = "annotation";
        facts.doubt = "The project tests or changes the injected object";
      }
      const injected = facts.via === "injection";
      // Its doubts are settled, so it counts like the result of a factory.
      const via =
        injected && selector.allowDeferred !== false ? "result" : facts.via;
      const related = surroundings(
        lang,
        site.node,
        selector,
        site.member,
        facts,
      );
      const corr = selector.correlation;
      if (corr && ts.isCallExpression(site.node)) {
        const init = construction(lang, site.node, origin);
        const arg = site.node.arguments[corr.argument],
          value = arg && lang.value(arg);
        if (init && typeof value === "string") {
          if (!matches.has(init)) matches.set(init, new Map());
          const prior = matches.get(init)!;
          if (site.member === corr.before) prior.set(value, site.node);
          if (site.member === corr.after) {
            const hit = prior.get(value);
            c.observe(
              place(site.node),
              "correlation",
              selector.feature,
              hit ? "earlier" : "unproven",
              corr.before,
              hit ? [place(hit), place(init)] : [place(init)],
            );
          }
        }
      }
      if (selector.link)
        evidence.add(selector.feature, selector.link, site.node);
      const projection = selector.project;
      const call = ts.isDecorator(site.node) ? site.node.expression : site.node;
      if (
        projection &&
        (ts.isCallExpression(call) || ts.isNewExpression(call))
      ) {
        const args = call.arguments ?? [];
        const positions = projection.positions;
        const index =
          positions && site.member && Object.hasOwn(positions, site.member)
            ? positions[site.member]
            : projection.argument;
        const arg = args[index];
        let value = args.slice(0, index + 1).some(ts.isSpreadElement)
          ? new Failure("spread")
          : arg
            ? lang.value(arg)
            : undefined;
        if (projection.field && value !== undefined)
          value =
            value instanceof Fields
              ? value.read(projection.field)
              : new Failure("unknown object");
        if (projection.result) {
          const projected = lang.project(value);
          facts.callbackResult = describe(projected);
          if (
            projected &&
            typeof projected === "object" &&
            "kind" in projected &&
            ts.isClassDeclaration(projected)
          )
            related.push(place(projected));
        }
        describeOptions(lang, projection, args, value, facts, related);
        facts.argument = index;
        if (projection.fields && value instanceof Fields) {
          facts.fields = projection.fields.filter((k) => value.has(k));
          facts.enabled = projection.fields.filter(
            (k) => value.read(k) === true,
          );
          facts.disabled = projection.fields.filter(
            (k) => value.read(k) === false,
          );
          facts.complete = !value.opaque;
        }
        facts.shape =
          value instanceof Failure
            ? "unknown"
            : value === undefined
              ? "absent"
              : value === null
                ? "null"
                : value instanceof Fields
                  ? "object"
                  : typeof value === "boolean"
                    ? String(value)
                    : typeof value;
        if (projection.units && typeof value === "string") {
          const match = /^\d+(?:\.\d+)?([a-z]+)$/.exec(value);
          facts.unit =
            match && projection.units.includes(match[1])
              ? match[1]
              : "unrecognized";
          if (projection.unitRule && ts.isCallExpression(call)) {
            unitPlanned = true;
            const unitContext = c.candidate(key);
            evaluateCandidates([
              () => {
                const init = construction(lang, call, origin);
                const subject = JSON.stringify([
                  place(call).file,
                  origin,
                  site.member,
                ]);
                if (!init && !injected) {
                  unitContext.gap("Unresolved unit construction", place(call), [
                    projection.unitRule!.id,
                  ]);
                  unitContext.check(
                    projection.unitRule!,
                    subject,
                    place(call),
                    false,
                    "Unresolved unit construction",
                  );
                  return;
                }
                unitContext.check(
                  projection.unitRule!,
                  subject,
                  place(call),
                  facts.unit === "unrecognized",
                  "Unsupported unit in " + site.member,
                  init && [place(init)],
                );
              },
            ]);
          }
        }
        if (projection.unitRule && !unitPlanned) {
          unitPlanned = true;
          const unitContext = c.candidate(key);
          evaluateCandidates([
            () => {
              if (value instanceof Failure) {
                unitContext.gap("Unresolved unit value", place(call), [
                  projection.unitRule!.id,
                ]);
                unitContext.check(
                  projection.unitRule!,
                  JSON.stringify([place(call).file, origin, site.member]),
                  place(call),
                  false,
                  "Unresolved unit value",
                );
              } else
                unitContext.inapplicable(projection.unitRule!, place(call));
            },
          ]);
        }
      }
      if (selector.compiled && ts.isCallExpression(site.node)) {
        const pin = selector.compiled.retainFactoryScope;
        checkCompiled(
          c,
          lang,
          site.node,
          selector.compiled,
          !!pin && releases[pin.dependency] === pin.version,
        );
      }
      if (selector.payloadOptions)
        checkPayload(
          c.candidate(key),
          lang,
          site.node,
          selector.payloadOptions,
          origin,
          site.member,
          injected,
        );
      if (selector.items)
        checkItems(
          c.candidate(key),
          lang,
          site.node,
          selector.items,
          origin,
          metadata,
          site.member,
        );
      if (
        selector.argumentContract &&
        (!selector.argumentContract.member ||
          (site.member !== undefined &&
            matchMemberPattern(selector.argumentContract.member, site.member)))
      )
        checkArgument(
          c.candidate(key),
          lang,
          site.node,
          selector.argumentContract,
          origin,
          String(facts.owner),
          site.target,
          selector.kind === "instance",
          typeof via === "string" ? via : undefined,
          Boolean(site.steps?.length),
          selector.allowDeferred !== false,
        );
      // Only a type describes the object, or the call may not happen.
      const untracked =
        selector.kind === "instance" &&
        ((facts.via === "annotation" && !facts.doubt) ||
          (ts.isCallExpression(site.node) && ts.isOptionalChain(site.node)));
      const uncertain = (api: string) => {
        if (facts.doubt) return String(facts.doubt);
        if (
          compatibilityGuarded(
            lang,
            site.node,
            callee,
            undefined,
            selector.kind === "instance"
              ? site.member!.split(".").length - 1
              : 0,
          ) ||
          (selector.kind === "instance" &&
            (lang.prototypeWrites.has(site.member!.split(".").at(-1)!) ||
              (!!callee && !injected && receiverModified(lang, callee))))
        )
          return api + " is guarded or defined by the project";
        if (
          selector.kind === "call" &&
          lang.importWrites.has(origin.slice(origin.search(/[^#.]*$/)))
        )
          return api + " is defined by the project";
        if (selector.kind === "import" && redirectedImport(lang, site.node))
          return api + " can lead to a file of the project";
      };
      if (selector.prohibit) {
        const p = place(site.node);
        const targetOrigin =
          selector.kind === "instance" && site.member
            ? origin + "." + site.member
            : origin;
        const scoped = c
          .candidate(key)
          .partition(
            p.file,
            JSON.stringify([String(facts.owner), targetOrigin]),
          );
        const erased =
          selector.kind === "import" && typeOnlyImport(lang, site.node);
        if (
          erased ||
          untracked ||
          // helmet.expectCt?.() does nothing when the member is missing.
          (ts.isCallExpression(site.node) && ts.isOptionalChain(site.node))
        )
          scoped.inapplicable(selector.prohibit, p);
        else {
          const unproven =
            erased === undefined
              ? targetOrigin + " is imported only for types"
              : uncertain(targetOrigin);
          if (unproven) scoped.gap(unproven, p, [selector.prohibit.id]);
          scoped.check(
            selector.prohibit,
            JSON.stringify([p.file, String(facts.owner), targetOrigin]),
            p,
            !unproven,
            selector.prohibit.requirement ??
              targetOrigin + " is not supported in this release",
          );
        }
      }
      if (selector.requireAwait) {
        const p = place(site.node);
        const targetOrigin =
          selector.kind === "instance" && site.member
            ? origin + "." + site.member
            : origin;
        const scoped = c
          .candidate(key)
          .partition(p.file, JSON.stringify([String(facts.owner), targetOrigin]));
        if (untracked) scoped.inapplicable(selector.requireAwait, p);
        else {
          let unhandled =
            isUnhandledCallStatement(site.node) ||
            (!!selector.plainPromise && readsPromise(site.node));
          if (
            unhandled &&
            selector.mutable &&
            ts.isCallExpression(site.node) &&
            continuesStoredChain(lang, site.node, (step) =>
              selector.fluent!.some((p) => matchMemberPattern(p, step)),
            )
          )
            unhandled = false;
          if (
            unhandled &&
            selector.requireAwaitUnlessCallback &&
            ts.isCallExpression(site.node)
          ) {
            const cb = isLastArgCallback(lang, site.node);
            if (cb === true) unhandled = false;
            else if (cb === undefined) {
              unhandled = false;
              scoped.gap("Unresolved callback argument of " + targetOrigin, p, [
                selector.requireAwait.id,
              ]);
            }
          }
          if (
            unhandled &&
            selector.requireAwaitUnlessFields &&
            ts.isCallExpression(site.node)
          ) {
            const set = setsField(
              lang,
              site.node.arguments[0],
              selector.requireAwaitUnlessFields,
            );
            if (set !== false) unhandled = false;
            if (set === undefined)
              scoped.gap("Unresolved options of " + targetOrigin, p, [
                selector.requireAwait.id,
              ]);
          }
          const unproven = unhandled && uncertain(targetOrigin);
          if (unproven) scoped.gap(unproven, p, [selector.requireAwait.id]);
          scoped.check(
            selector.requireAwait,
            JSON.stringify([p.file, String(facts.owner), targetOrigin]),
            p,
            unhandled && !unproven,
            selector.requireAwait.requirement ??
              targetOrigin +
                " returns a Promise that must be awaited or handled",
          );
        }
      }
      if (
        selector.requireChain &&
        site.member &&
        selector.requireChain.after.some((p) =>
          matchMemberPattern(p, site.member!),
        ) &&
        ts.isCallExpression(site.node)
      ) {
        const p = place(site.node);
        const targetOrigin = origin + "." + site.member;
        const scoped = c
          .candidate(key)
          .partition(p.file, JSON.stringify([String(facts.owner), targetOrigin]));
        if (untracked) scoped.inapplicable(selector.requireChain.rule, p);
        else {
          const res = evaluateRequireChain(
            lang,
            site.node,
            selector.requireChain.mustCall,
            Boolean(selector.requireChain.awaitedResult),
          );
          const unproven =
            res === undefined
              ? "Unresolved chain completion for " + targetOrigin
              : !res && uncertain(targetOrigin);
          if (unproven) scoped.gap(unproven, p, [selector.requireChain.rule.id]);
          scoped.check(
            selector.requireChain.rule,
            JSON.stringify([p.file, String(facts.owner), targetOrigin]),
            p,
            !unproven && !res,
            selector.requireChain.rule.requirement ??
              targetOrigin +
                " must call " +
                selector.requireChain.mustCall.join(" or "),
          );
        }
      }
      if (selector.lifecycle && site.member) {
        const lc = selector.lifecycle;
        const p = place(site.node);
        const targetOrigin = origin + "." + site.member;
        const scoped = c
          .candidate(key)
          .partition(p.file, JSON.stringify([String(facts.owner), targetOrigin]));
        const decl = ts.isOptionalChain(site.node)
          ? undefined
          : lifecycleDeclaration(site);
        const calls = decl && lifecycles.get(decl);
        let state: State = new Set();
        if (decl && calls?.terminals.size) {
          const scope = functionScope(site.node);
          let byScope = flows.get(decl);
          if (!byScope) flows.set(decl, (byScope = new Map()));
          let flow = byScope.get(scope);
          if (!flow) {
            flow = lifecycleStates(lang, decl, scope, calls, Boolean(lc.reset));
            byScope.set(scope, flow);
          }
          state = flow.get(site.node) ?? state;
        }
        const enders = [...state]
          .filter((call) => call !== undefined)
          .sort((a, b) => a.pos - b.pos);
        for (const { rule, members, message } of [
          {
            rule: lc.forbidDuplicate,
            members: lc.terminal,
            message: " cannot be called more than once on the same instance",
          },
          {
            rule: lc.forbidAfter?.rule,
            members: lc.forbidAfter?.members,
            message: " cannot be called after a terminal lifecycle call",
          },
        ]) {
          if (
            !rule ||
            !members?.some((m) => matchMemberPattern(m, site.member!))
          )
            continue;
          if (!decl) {
            scoped.inapplicable(rule, p);
            continue;
          }
          if (enders.length && state.has(undefined))
            scoped.gap(
              targetOrigin + " may run after the instance was ended",
              p,
              [rule.id],
            );
          scoped.check(
            rule,
            JSON.stringify([p.file, String(facts.owner), targetOrigin]),
            p,
            enders.length > 0 && !state.has(undefined),
            rule.requirement ?? targetOrigin + message,
            enders.length ? enders.map(place) : undefined,
          );
        }
      }
      if (selector.checks)
        checkFields(
          c.candidate(key),
          lang,
          site.node,
          selector.checks,
          origin,
          String(facts.owner),
          selector.kind === "instance",
          typeof via === "string" ? via : undefined,
          Boolean(site.steps?.length),
          site.member,
          selector.allowDeferred !== false,
          Boolean(selector.sequential),
        );
      c.observe(
        place(site.node),
        "feature",
        selector.feature,
        selector.kind,
        site.member ?? name,
        related.length ? related : undefined,
        facts,
      );
      c.plan.scanned("selector sites", key);
    }
  }
  evidence.emit();
}
