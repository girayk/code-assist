import { writes } from "./writes";
import { SourceIndex } from "./syntax";
import ts from "typescript";
import { moduleFile, runtimeExports } from "./exports";
import type { Injected } from "./injection";
import { generatedBy, type Generated } from "./generated";
import { parent, StopError } from "./packages";
import path from "node:path";
import {
  type Answers,
  KeptFiles,
  nodesOf,
  numberOf,
  reachesAll,
  unchanged,
} from "./kept";
export type Files = Record<string, string>;
export type Place = { file: string; line: number };
export const virtual = (file: string) => "/v/" + file;
export const relative = (node: ts.Node) =>
  node.getSourceFile().fileName.slice(3);
export const place = (n: ts.Node): Place => ({
  file: relative(n),
  line: n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1,
});
import { hash, sourceFile } from "./model";
export function walk(n: ts.Node, fn: (node: ts.Node) => void) {
  if (ts.isSourceFile(n)) {
    for (const node of nodesOf(n)) fn(node);
    return;
  }
  const visit = (node: ts.Node) => {
    fn(node);
    ts.forEachChild(node, visit);
  };
  visit(n);
}
export type Value =
  | string
  | number
  | boolean
  | null
  | undefined
  | ts.Node
  | Value[]
  | Fields
  | Closure
  | RegisteredSymbol
  | Failure;
export class RegisteredSymbol {
  constructor(readonly key: string) {}
}
export class Failure {
  constructor(
    readonly reason: string,
    readonly call?: ts.CallExpression,
  ) {}
}
// A pending value is deliberately opaque to ordinary expression consumers.
class Pending extends Failure {
  constructor(readonly result: Value) {
    super("unawaited result");
  }
}
export function settled(value: Value): Value {
  if (value instanceof Pending) value = value.result;
  if (value instanceof Fields && (value.opaque || value.has("then")))
    return new Failure("unproven thenable");
  return value;
}
export class Choice extends Failure {
  constructor(readonly declaration: ts.VariableDeclaration) {
    super("conditional binding");
  }
}
export class Fields extends Map<string, Value> {
  readonly expressions = new Map<string, ts.Expression>();
  readonly maybe = new Set<string>();
  opaque = false;
  override set(k: string, v: Value) {
    this.maybe?.delete(k);
    return super.set(k, v);
  }
  override clear() {
    this.maybe?.clear();
    super.clear();
  }
  read(k: string) {
    return this.has(k)
      ? this.get(k)
      : this.maybe.has(k) || this.opaque
        ? new Failure("dynamic field " + k)
        : undefined;
  }
}
// A declaration or allocation site moves with its owner. Count only siblings
// with the same kind and name, never byte offsets or literal descriptions.
const parts = new WeakMap<ts.Node, string>();
export function lexicalSite(node: ts.Node) {
  const path: string[] = [];
  for (let n = node; !ts.isSourceFile(n); n = n.parent) {
    // A named variable is scoped to the containing block, independent of
    // how its declaration is grouped with neighboring statements.
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      ts.isVariableStatement(n.parent.parent)
    ) {
      path.push("variable:" + n.name.text);
      n = n.parent.parent;
      continue;
    }
    if (!parts.has(n)) {
      const count = new Map<string, number>();
      ts.forEachChild(n.parent, (child) => {
        const name = (child as ts.NamedDeclaration).name;
        const key =
          child.kind + ":" + (name && ts.isIdentifier(name) ? name.text : "");
        const index = count.get(key) ?? 0;
        count.set(key, index + 1);
        parts.set(child, key + ":" + index);
      });
    }
    path.push(parts.get(n)!);
  }
  return relative(node) + "@" + hash(JSON.stringify(path));
}
function symbolBinding(call: ts.CallExpression) {
  let parent = call.parent;
  while (ts.isExpression(parent) && unbox(parent) === call)
    parent = parent.parent;
  if (
    ts.isVariableDeclaration(parent) &&
    ts.isIdentifier(parent.name) &&
    ts.isVariableStatement(parent.parent.parent) &&
    ts.isSourceFile(parent.parent.parent.parent)
  )
    return relative(parent) + "#" + parent.name.text;
}
export function identity(v: Value): string | undefined {
  if (v instanceof RegisteredSymbol) return "registry:" + v.key;
  if (v instanceof Choice)
    return (
      "choice:" + relative(v.declaration) + "#" + v.declaration.name.getText()
    );
  if (typeof v === "string" && v) return "string:" + v;
  if (v && typeof v === "object" && "kind" in v) {
    if (ts.isClassDeclaration(v) || ts.isFunctionDeclaration(v))
      return (
        "declaration:" +
        (ts.isSourceFile(v.parent) && v.name
          ? relative(v) + "#" + v.name.text
          : lexicalSite(v))
      );
    if (ts.isCallExpression(v))
      return "symbol:" + (symbolBinding(v) ?? lexicalSite(v));
  }
}
export function unbox(e: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(e) ||
    ts.isNonNullExpression(e) ||
    ts.isAsExpression(e) ||
    ts.isTypeAssertionExpression(e) ||
    ts.isSatisfiesExpression(e)
  )
    e = e.expression;
  return e;
}
// True only when syntax guarantees a non-nullish runtime value (if evaluation
// completes). Does not claim a specific value or type beyond non-nullishness.
export function guaranteedPresent(
  lang: Language,
  expr: ts.Expression,
  depth = 0,
  seen = new Set<ts.Node>(),
): boolean {
  if (depth > 16 || seen.has(expr)) return false;
  seen.add(expr);
  try {
    return guaranteedPresentInner(lang, expr, depth, seen);
  } finally {
    seen.delete(expr);
  }
}
function guaranteedPresentInner(
  lang: Language,
  expr: ts.Expression,
  depth: number,
  seen: Set<ts.Node>,
): boolean {
  lang.tick();
  const e = unbox(expr);
  if (
    ts.isStringLiteralLike(e) ||
    ts.isNumericLiteral(e) ||
    (ts.isPrefixUnaryExpression(e) &&
      (e.operator === ts.SyntaxKind.MinusToken ||
        e.operator === ts.SyntaxKind.PlusToken) &&
      ts.isNumericLiteral(unbox(e.operand))) ||
    ts.isBigIntLiteral(e) ||
    ts.isRegularExpressionLiteral(e) ||
    e.kind === ts.SyntaxKind.TrueKeyword ||
    e.kind === ts.SyntaxKind.FalseKeyword ||
    ts.isTemplateExpression(e) ||
    ts.isObjectLiteralExpression(e) ||
    ts.isArrayLiteralExpression(e) ||
    ts.isArrowFunction(e) ||
    ts.isFunctionExpression(e) ||
    ts.isClassExpression(e) ||
    ts.isNewExpression(e)
  )
    return true;
  if (ts.isBinaryExpression(e)) {
    const op = e.operatorToken.kind;
    if (op === ts.SyntaxKind.PlusToken) {
      const isStr = (n: ts.Expression) => {
        const u = unbox(n);
        return ts.isStringLiteralLike(u) || ts.isTemplateExpression(u);
      };
      return isStr(e.left) || isStr(e.right);
    }
    if (
      op === ts.SyntaxKind.QuestionQuestionToken ||
      op === ts.SyntaxKind.BarBarToken
    )
      return guaranteedPresent(lang, e.right, depth + 1, seen);
  }
  if (ts.isConditionalExpression(e))
    return (
      guaranteedPresent(lang, e.whenTrue, depth + 1, seen) &&
      guaranteedPresent(lang, e.whenFalse, depth + 1, seen)
    );
  if (ts.isCallExpression(e) && !ts.isOptionalChain(e)) {
    const calleeExpr = unbox(e.expression);
    let fn:
      | ts.FunctionDeclaration
      | ts.ArrowFunction
      | ts.FunctionExpression
      | undefined;
    if (ts.isArrowFunction(calleeExpr) || ts.isFunctionExpression(calleeExpr))
      fn = calleeExpr;
    else {
      const d = lang.declaration(calleeExpr);
      if (d && !lang.modified(d)) {
        if (ts.isFunctionDeclaration(d)) fn = d;
        else if (
          ts.isVariableDeclaration(d) &&
          d.initializer &&
          d.parent.flags & ts.NodeFlags.Const
        ) {
          const init = unbox(d.initializer);
          if (ts.isArrowFunction(init) || ts.isFunctionExpression(init))
            fn = init;
        }
      }
    }
    if (
      fn &&
      fn.body &&
      !fn.asteriskToken &&
      !fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) &&
      !seen.has(fn)
    ) {
      seen.add(fn);
      try {
        if (!ts.isBlock(fn.body))
          return guaranteedPresent(lang, fn.body, depth + 1, seen);
        const alwaysReturns = (stmts: readonly ts.Statement[]): boolean => {
          for (const st of stmts) {
            if (ts.isReturnStatement(st) || ts.isThrowStatement(st))
              return true;
            if (ts.isIfStatement(st) && st.elseStatement) {
              const branch = (b: ts.Statement) =>
                ts.isBlock(b)
                  ? alwaysReturns(b.statements)
                  : alwaysReturns([b]);
              if (branch(st.thenStatement) && branch(st.elseStatement))
                return true;
            }
            if (ts.isBlock(st) && alwaysReturns(st.statements)) return true;
          }
          return false;
        };
        if (!alwaysReturns(fn.body.statements)) return false;
        let hasReturn = false;
        let allPresent = true;
        const checkReturns = (n: ts.Node) => {
          if (!allPresent || ts.isFunctionLike(n)) return;
          lang.tick();
          if (ts.isReturnStatement(n)) {
            hasReturn = true;
            if (
              !n.expression ||
              !guaranteedPresent(lang, n.expression, depth + 1, seen)
            )
              allPresent = false;
            return;
          }
          ts.forEachChild(n, checkReturns);
        };
        for (const st of fn.body.statements) checkReturns(st);
        return hasReturn && allPresent;
      } finally {
        seen.delete(fn);
      }
    }
  }
  if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e)) {
    const d = lang.declaration(e);
    if (!d || lang.modified(d)) return false;
    if (ts.isClassDeclaration(d) || ts.isFunctionDeclaration(d)) return true;
    if (
      ts.isVariableDeclaration(d) &&
      d.initializer &&
      d.parent.flags & ts.NodeFlags.Const
    )
      return guaranteedPresent(lang, d.initializer, depth + 1, seen);
  }
  return false;
}
// True only when syntax guarantees a callable or constructor value on every branch.
export function guaranteedCallable(
  lang: Language,
  expr: ts.Expression,
  depth = 0,
): boolean {
  if (depth > 16) return false;
  lang.tick();
  const e = unbox(expr);
  if (
    ts.isArrowFunction(e) ||
    ts.isFunctionExpression(e) ||
    ts.isClassExpression(e)
  )
    return true;
  if (ts.isConditionalExpression(e))
    return (
      guaranteedCallable(lang, e.whenTrue, depth + 1) &&
      guaranteedCallable(lang, e.whenFalse, depth + 1)
    );
  if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e)) {
    const d = lang.declaration(e);
    if (!d || lang.modified(d)) return false;
    if (ts.isClassDeclaration(d) || ts.isFunctionDeclaration(d)) return true;
    if (
      ts.isVariableDeclaration(d) &&
      d.initializer &&
      d.parent.flags & ts.NodeFlags.Const
    )
      return guaranteedCallable(lang, d.initializer, depth + 1);
  }
  return false;
}
type Env = Map<ts.Declaration, Value>;
// Each returned function owns its lexical frame. Never cache a frame by
// syntax node, since a single declaration can create unrelated functions.
export class Closure {
  constructor(
    readonly fn: ts.ArrowFunction | ts.FunctionExpression,
    readonly frame: Env,
  ) {}
}
export const functionValue = (v: Value) => (v instanceof Closure ? v.fn : v);

// One edit is read by several checks and packages. A file with the same text
// has the same tree, and names are resolved per program.
const parsed = new Map<string, ts.SourceFile>();
const indexed = new WeakMap<ts.SourceFile, SourceIndex>();

export class Language {
  readonly tick: () => void;
  // Steps taken so far. Finding an origin is cached, so its steps would depend
  // on who asks first. They are not counted.
  steps = 0;
  private quiet = 0;
  // What a later analysis can use again, and the files for which this one
  // uses the results of an earlier analysis.
  readonly kept: KeptFiles = {};
  readonly reused: KeptFiles = {};
  // Take the steps that a repeated result took when it was found.
  repeat(steps: number) {
    for (let i = 0; i < steps; i++) this.tick();
  }
  // Answers that a later analysis can use again. The scans of `writes` and
  // `implementations` keep their own results, so theirs are not noted.
  noting = false;
  private readonly declared = new Map<
    ts.Node,
    { to?: ts.Declaration; steps: number }
  >();
  private readonly noted = {
    declarations: new Set<ts.Node>(),
    origins: new Set<ts.Node>(),
    typeOrigins: new Set<ts.Node>(),
  };
  // The numbers of the nodes that kept answers are about.
  private readonly recalled = new Map<ts.Node, number>();
  // Load the kept answers about a file whose results still hold.
  recall(sf: ts.SourceFile) {
    const known = this.reused[sf.fileName.slice(3)]?.answers;
    if (!known) return;
    const nodes = nodesOf(sf);
    const targets = known.files.map((f) =>
      nodesOf(this.program.getSourceFile(virtual(f))!),
    );
    const { declarations: d } = known;
    for (let i = 0; i < d.length; i += 4) {
      this.recalled.set(nodes[d[i]], d[i]);
      this.declared.set(nodes[d[i]], {
        to: d[i + 1]
          ? (targets[d[i + 1] - 1][d[i + 2]] as ts.Declaration)
          : undefined,
        steps: d[i + 3],
      });
    }
    for (const [list, cache] of [
      [known.origins, this.origins],
      [known.typeOrigins, this.typeOrigins],
    ] as const)
      for (let i = 0; i < list.length; i += 2) {
        this.recalled.set(nodes[list[i]], list[i]);
        cache.set(
          nodes[list[i]],
          list[i + 1] ? known.names[list[i + 1] - 1] : undefined,
        );
      }
  }
  // Keep the answers that this analysis used, and no others: the report must
  // not depend on earlier edits.
  remember() {
    type Asked = Record<keyof Language["noted"], number[]>;
    const files = new Map<ts.SourceFile, Asked>();
    for (const kind of ["declarations", "origins", "typeOrigins"] as const)
      for (const node of this.noted[kind]) {
        const sf = node.getSourceFile();
        const number = this.recalled.get(node) ?? numberOf(sf, node);
        if (number === undefined) continue;
        let asked = files.get(sf);
        if (!asked)
          files.set(
            sf,
            (asked = { declarations: [], origins: [], typeOrigins: [] }),
          );
        asked[kind].push(number);
      }
    for (const [sf, asked] of files) {
      const file = sf.fileName.slice(3);
      if (!this.kept[file]) continue;
      for (const list of Object.values(asked)) list.sort((a, b) => a - b);
      const old = this.reused[file]?.answers;
      const same = (list: number[], known: number[], width: number) =>
        list.length * width === known.length &&
        list.every((n, i) => n === known[i * width]);
      this.kept[file].answers =
        old &&
        same(asked.declarations, old.declarations, 4) &&
        same(asked.origins, old.origins, 2) &&
        same(asked.typeOrigins, old.typeOrigins, 2)
          ? old
          : this.answers(sf, asked);
    }
  }
  private answers(
    sf: ts.SourceFile,
    asked: Record<keyof Language["noted"], number[]>,
  ): Answers {
    const nodes = nodesOf(sf);
    const files: string[] = [];
    const names: string[] = [];
    const index = (list: string[], value: string) => {
      const i = list.indexOf(value);
      return i < 0 ? list.push(value) : i + 1;
    };
    const named = (
      list: number[],
      cache: ReadonlyMap<ts.Node, string | undefined>,
    ) =>
      list.flatMap((n) => {
        const origin = cache.get(nodes[n]);
        return [n, origin === undefined ? 0 : index(names, origin)];
      });
    return {
      declarations: asked.declarations.flatMap((n) => {
        const { to, steps } = this.declared.get(nodes[n])!;
        if (!to) return [n, 0, 0, steps];
        const number = numberOf(to.getSourceFile(), to);
        // A declaration in a comment has no number. It is asked for again.
        return number === undefined
          ? []
          : [n, index(files, relative(to)), number, steps];
      }),
      origins: named(asked.origins, this.origins),
      typeOrigins: named(asked.typeOrigins, this.typeOrigins),
      files,
      names,
    };
  }
  readonly program: ts.Program;
  readonly checker: ts.TypeChecker;
  readonly globalWrites = new Set<string>();
  readonly prototypeWrites = new Set<string>();
  // Members that the project adds to an imported object.
  readonly importWrites = new Set<string>();
  readonly beforeCall = new WeakSet<ts.Expression>();
  // Calls and assignments that give a literal to code that is not followed.
  readonly handovers = new Map<ts.Declaration, Set<ts.Node>>();
  readonly onlyStored = new WeakSet<ts.Declaration>();
  // Calls that a condition can switch off, with that condition.
  readonly deciders = new WeakMap<ts.Node, ts.Node>();
  readonly multipleWrites = new Set<ts.Declaration>();
  // Members written on objects that the checker cannot resolve.
  readonly memberWrites = new Set<string>();
  // Members that the project names outside a call.
  readonly memberNames = new Set<string>();
  // Set when an active pack describes a framework that constructs classes.
  injected: (d: ts.Declaration) => Injected | undefined = () => undefined;
  readonly sources: ts.SourceFile[];
  private readonly indexes = new Map<ts.SourceFile, SourceIndex>();
  syntax(sf: ts.SourceFile) {
    // Module graphs can also reach local JSON and declaration files. They
    // have no write pass and must never seed implementation or scope scans.
    if (!this.indexes.has(sf) && this.local(sf) && !sourceFile(sf.fileName))
      this.scanSource(sf);
    const index = this.indexes.get(sf);
    if (!index) throw Error("Missing local source index");
    return index;
  }
  scanSource(sf: ts.SourceFile, visit?: (node: ts.Node) => void) {
    const known = indexed.get(sf);
    const index = known ?? new SourceIndex();
    if (this.local(sf)) this.indexes.set(sf, index);
    // The step count of a package must not depend on earlier programs.
    if (known && !visit) {
      for (let i = 0; i < nodesOf(sf).length; i++) this.tick();
      return;
    }
    walk(sf, (node) => {
      this.tick();
      if (!known) index.add(node);
      visit?.(node);
    });
    indexed.set(sf, index);
  }
  metadata = false;
  metadataDisabled = false;
  // Whether imports stay that only types use. Undefined when it is not known.
  keepsImports: boolean | undefined = false;
  private aliases: Record<string, string[]> = {};
  private aliasBase = "";
  // Whether a path pattern of the compiler settings covers this module name.
  mapped(name: string) {
    return Object.keys(this.aliases).some((pattern) => {
      const [head, tail] = pattern.split("*");
      return tail === undefined
        ? name === pattern
        : !!head &&
            name.length >= head.length + tail.length &&
            name.startsWith(head) &&
            name.endsWith(tail);
    });
  }
  // The project files that a module name can stand for, relative to the root.
  private localPaths(name: string, from: ts.Node): string[] {
    const inside = (file: string) =>
      file.startsWith("/v/") ? [file.slice(3)] : [];
    if (name.startsWith("."))
      return inside(
        path.posix.join(
          path.posix.dirname(from.getSourceFile().fileName),
          name,
        ),
      );
    return Object.entries(this.aliases).flatMap(([pattern, targets]) => {
      const [head, tail] = pattern.split("*");
      const exact = tail === undefined;
      if (
        exact ? name !== head : !name.startsWith(head) || !name.endsWith(tail)
      )
        return [];
      const rest = exact
        ? ""
        : name.slice(head.length, name.length - tail.length);
      return targets.flatMap((target) =>
        inside(
          path.posix.resolve(
            this.aliasBase,
            target.replace("*", () => rest),
          ),
        ),
      );
    });
  }
  // A class created by the runtime function of a package, also through a
  // generated helper that only returns it.
  private created(call: ts.CallExpression, depth = 0): string | undefined {
    const fn = unbox(call.expression);
    const origin = this.origin(fn);
    const known =
      origin && this.generated.find((g) => g.factories.has(origin))?.origin;
    if (known || depth > 3) return known;
    const d = this.declaration(fn);
    const st =
      d && ts.isFunctionDeclaration(d) && d.body?.statements.length === 1
        ? d.body.statements[0]
        : undefined;
    const result = st && ts.isReturnStatement(st) && st.expression;
    const next = result && unbox(result);
    return next && ts.isCallExpression(next)
      ? this.created(next, depth + 1)
      : undefined;
  }
  private readonly localFiles: Set<string>;
  local(sf: ts.SourceFile) {
    return this.localFiles.has(relative(sf));
  }
  private readonly files: Files;
  private readonly prunableDirs = new Map<string, boolean>();
  // Whether the package of a file declares files without side effects. A
  // bundler then leaves out each module from which nothing is used.
  prunable(sf: ts.SourceFile): boolean {
    const find = (dir: string): boolean => {
      const known = this.prunableDirs.get(dir);
      if (known !== undefined) return known;
      const file = path.posix.join(dir, "package.json");
      let result = false;
      if (Object.hasOwn(this.files, file))
        try {
          const { sideEffects } = JSON.parse(this.files[file]);
          result = sideEffects === false || Array.isArray(sideEffects);
        } catch {}
      else if (dir) result = find(parent(dir));
      this.prunableDirs.set(dir, result);
      return result;
    };
    return find(parent(relative(sf)));
  }
  private namespace(spec: ts.Expression, depth: number): Value {
    const sf = moduleFile(this, spec);
    if (!sf) return new Failure("unresolved dynamic import");
    const { targets, opaque } = runtimeExports(this, sf);
    if (opaque || targets.has("then"))
      return new Failure("opaque module namespace");
    const fields = new Fields();
    for (const [name, d] of targets) {
      this.tick();
      let value: Value = new Failure("unresolved export");
      if (ts.isClassDeclaration(d) || ts.isFunctionDeclaration(d)) value = d;
      else if (ts.isVariableDeclaration(d) && ts.isIdentifier(d.name))
        value = this.value(d.name, new Map(), depth + 1);
      else if (ts.isExportAssignment(d))
        value = this.value(d.expression, new Map(), depth + 1);
      fields.set(name, value);
    }
    return new Pending(fields);
  }
  private evidence?: Map<string, Place>;
  trace(expr: ts.Expression) {
    const seen = new Map<string, Place>();
    this.evidence = seen;
    try {
      return { value: this.value(expr), sites: [...seen.values()] };
    } finally {
      this.evidence = undefined;
    }
  }
  private memo = new Map<ts.Declaration, Value>();
  readonly bindings = new WeakMap<Fields, string>();
  readonly sites = new WeakMap<Value[], ts.Node[]>();
  // The sites of these arrays locate an input element, not the resulting value.
  readonly derived = new WeakSet<Value[]>();
  private typeOrigins = new Map<ts.Node, string | undefined>();
  private origins = new Map<ts.Node, string | undefined>();
  private active = new Set<ts.Node>();
  private readonly changed: Map<ts.Declaration, Place>;
  modified(declaration: ts.Declaration) {
    return this.changed.has(declaration);
  }
  // The place that may have changed the literal before this expression reads it.
  private handedOver(declaration: ts.Declaration, read: ts.Node) {
    const sites = this.handovers.get(declaration);
    if (!sites) return;
    let user = read.parent;
    while (
      ts.isPropertyAssignment(user) ||
      (ts.isExpression(user) &&
        !ts.isCallExpression(user) &&
        !ts.isNewExpression(user) &&
        !ts.isFunctionLike(user))
    )
      user = user.parent;
    const direct = ts.isCallExpression(user) || ts.isNewExpression(user);
    const inside = (outer: ts.Node, n: ts.Node) =>
      outer.getSourceFile() === n.getSourceFile() &&
      outer.pos <= n.pos &&
      n.end <= outer.end;
    for (const site of sites) {
      this.tick();
      if (inside(site, read)) continue;
      // A later statement of the same function cannot change an earlier read.
      let scope: ts.Node = site;
      while (
        !ts.isSourceFile(scope) &&
        !ts.isFunctionLike(scope) &&
        !ts.isIterationStatement(scope, false)
      )
        scope = scope.parent;
      let own: ts.Node = user;
      while (
        !ts.isSourceFile(own) &&
        !ts.isFunctionLike(own) &&
        !ts.isIterationStatement(own, false)
      )
        own = own.parent;
      if (
        direct &&
        scope === own &&
        !ts.isIterationStatement(scope, false) &&
        site.pos >= user.end
      )
        continue;
      return place(site);
    }
  }
  private mutation(declaration: ts.Declaration) {
    const site = this.changed.get(declaration)!;
    if (this.evidence) this.evidence.set(JSON.stringify(site), site);
    return new Failure("mutable binding at " + site.file + ":" + site.line);
  }
  constructor(
    files: Files,
    root: string,
    paths: string[],
    step: () => void,
    trackWrites = true,
    private readonly generated: readonly Generated[] = [],
    // Second names of one export: "module#name" to "module#name".
    private readonly secondNames: ReadonlyMap<string, string> = new Map(),
    prior?: { files: KeptFiles; changed: readonly string[] },
  ) {
    this.tick = () => {
      if (this.quiet) return;
      this.steps++;
      step();
    };
    this.localFiles = new Set(paths);
    this.files = files;
    const base = path.posix.resolve("/v", root);
    const configPath = path.posix.join(root, "tsconfig.json");
    let settings: ts.CompilerOptions = {};
    if (files[configPath] !== undefined) {
      const seenConfigs = new Set<string>();
      const readConfig = (
        relFile: string,
      ): {
        emit?: boolean;
        experimental?: boolean;
        paths?: Record<string, string[]>;
        baseUrl?: string;
        keep?: boolean;
        dir: string;
      } => {
        if (seenConfigs.has(relFile) || seenConfigs.size >= 32)
          throw new StopError("Cyclic or oversized tsconfig extends in " + root);
        seenConfigs.add(relFile);
        const text = files[relFile];
        if (text === undefined) return { dir: path.posix.dirname(relFile) };
        const parsed = ts.parseConfigFileTextToJson(relFile, text);
        if (parsed.error || !parsed.config)
          throw new StopError(relFile + " is not valid JSON");
        const cfg = parsed.config as {
          extends?: string | string[];
          compilerOptions?: {
            emitDecoratorMetadata?: unknown;
            experimentalDecorators?: unknown;
            paths?: Record<string, string[]>;
            baseUrl?: string;
            verbatimModuleSyntax?: unknown;
            preserveValueImports?: unknown;
            importsNotUsedAsValues?: unknown;
          };
        };
        const dir =
          path.posix.dirname(relFile) === "."
            ? ""
            : path.posix.dirname(relFile);
        let merged: {
          emit?: boolean;
          experimental?: boolean;
          paths?: Record<string, string[]>;
          baseUrl?: string;
          keep?: boolean;
          dir: string;
        } = { dir };
        const parents =
          typeof cfg.extends === "string"
            ? [cfg.extends]
            : Array.isArray(cfg.extends)
              ? cfg.extends.filter((x): x is string => typeof x === "string")
              : [];
        for (const spec of parents) {
          if (!spec.startsWith(".")) {
            this.keepsImports = undefined;
            continue;
          }
          const resolved = path.posix.resolve("/v", dir, spec);
          if (!resolved.startsWith("/v/")) continue;
          let target = resolved.slice(3);
          if (files[target] === undefined && !target.endsWith(".json"))
            target += ".json";
          if (files[target] === undefined) continue;
          const inherited = readConfig(target);
          merged = { ...merged, ...inherited };
        }
        const co = cfg.compilerOptions ?? {};
        if (typeof co.emitDecoratorMetadata === "boolean")
          merged.emit = co.emitDecoratorMetadata;
        if (typeof co.experimentalDecorators === "boolean")
          merged.experimental = co.experimentalDecorators;
        if (
          co.verbatimModuleSyntax === true ||
          co.preserveValueImports === true ||
          (typeof co.importsNotUsedAsValues === "string" &&
            co.importsNotUsedAsValues !== "remove")
        )
          merged.keep = true;
        else if (co.verbatimModuleSyntax === false) merged.keep = false;
        if (co.paths !== undefined) {
          merged.paths = co.paths;
          merged.dir = dir;
        }
        if (co.baseUrl !== undefined) {
          merged.baseUrl = co.baseUrl;
          merged.dir = dir;
        }
        return merged;
      };
      const merged = readConfig(configPath);
      if (merged.keep !== undefined) this.keepsImports = merged.keep;
      this.aliases = merged.paths ?? {};
      this.aliasBase = path.posix.resolve(
        "/v",
        merged.dir,
        merged.baseUrl ?? ".",
      );
      this.metadataDisabled = merged.emit === false;
      this.metadata = merged.emit === true && merged.experimental === true;
      const optBase = path.posix.resolve("/v", merged.dir);
      const parsedOpts = ts.convertCompilerOptionsFromJson(
        {
          ...(merged.paths ? { paths: merged.paths } : {}),
          ...(merged.baseUrl ? { baseUrl: merged.baseUrl } : {}),
        },
        optBase,
      );
      if (parsedOpts.errors.length) throw new StopError("Invalid path settings");
      settings = parsedOpts.options;
      if (merged.paths && !merged.baseUrl) settings.baseUrl = optBase;
    }
    // Another configuration of the package can compile a part of its files.
    if (
      this.keepsImports === false &&
      paths.some(
        (f) =>
          f !== configPath &&
          path.posix.dirname(f) === path.posix.dirname(configPath) &&
          /^tsconfig\..*json$/.test(path.posix.basename(f)) &&
          /"verbatimModuleSyntax"\s*:\s*true/.test(files[f]),
      )
    )
      this.keepsImports = undefined;
    const options: ts.CompilerOptions = {
      ...settings,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      noEmit: true,
      noLib: true,
      types: [],
      allowJs: true,
      // Without this, the checker throws for an alias to a file such as "x.tsx".
      allowImportingTsExtensions: true,
      jsx: ts.JsxEmit.Preserve,
      experimentalDecorators: true,
      target: ts.ScriptTarget.Latest,
    };
    const read = (p: string) =>
      p.startsWith("/v/") && Object.hasOwn(files, p.slice(3))
        ? files[p.slice(3)]
        : undefined;
    const host: ts.CompilerHost = {
      readFile: read,
      fileExists: (p) => read(p) !== undefined,
      getSourceFile: (p, v) => {
        const text = read(p);
        if (text === undefined) return;
        step();
        const known = parsed.get(p);
        if (known?.text === text) return known;
        const sf = ts.createSourceFile(p, text, v, true);
        parsed.set(p, sf);
        return sf;
      },
      directoryExists: (p) => p === "/v" || p.startsWith("/v/"),
      getDirectories: () => [],
      getCurrentDirectory: () => base,
      getDefaultLibFileName: () => "/v/lib.d.ts",
      getCanonicalFileName: (p) => p,
      getNewLine: () => "\n",
      useCaseSensitiveFileNames: () => true,
      writeFile() {
        throw Error("Emit disabled");
      },
    };
    const edges = new Map<string, string[]>();
    const cache = ts.createModuleResolutionCache(base, (p) => p, options);
    // As the compiler does it, but noting which files each file loads.
    host.resolveModuleNameLiterals = (names, from, redirect, opts, sf) => {
      const found = names.map((x) =>
        ts.resolveModuleName(
          x.text,
          from,
          opts,
          host,
          cache,
          redirect,
          ts.getModeForUsageLocation(sf, x, opts),
        ),
      );
      edges.set(
        from.slice(3),
        found.map((x) => x.resolvedModule?.resolvedFileName.slice(3) ?? ""),
      );
      return found;
    };
    this.program = ts.createProgram(
      paths.filter(sourceFile).map(virtual),
      options,
      host,
    );
    this.checker = this.program.getTypeChecker();
    const resolved = this.program
      .getSourceFiles()
      .filter((f) => sourceFile(f.fileName));
    // Imported modules can supply values and mutations to the current consumer.
    // Only its own source files can seed pack-wide scans.
    this.sources = resolved.filter((f) => this.local(f));
    const all = this.program.getSourceFiles();
    const name = (sf: ts.SourceFile) => sf.fileName.slice(3);
    const valid =
      prior && unchanged(all, name, edges, prior.files, prior.changed);
    let globals = 0;
    for (const sf of all) {
      const file = name(sf);
      this.kept[file] = {
        edges: edges.get(file) ?? [],
        ...(reachesAll(sf) ? { global: globals++ } : {}),
      };
      if (valid?.has(file)) this.reused[file] = prior!.files[file];
    }
    if (trackWrites) {
      this.changed = writes(this, resolved, () => {
        for (const sf of all) this.recall(sf);
        this.noting = true;
      });
      this.noting = false;
    } else {
      this.changed = new Map();
      for (const sf of this.sources) this.scanSource(sf);
    }
  }
  private readonly symbols = new Map<ts.Node, ts.Symbol | undefined>();
  // The compiler sees no types of dependencies. A member of an untyped value
  // has no symbol, and asking for it checks every argument on the way.
  private readonly untypedValues = new Map<ts.Expression, boolean>();
  private untyped(e: ts.Expression): boolean {
    let known = this.untypedValues.get(e);
    if (known !== undefined) return known;
    if (
      ts.isCallExpression(e) ||
      ts.isElementAccessExpression(e) ||
      ts.isParenthesizedExpression(e) ||
      ts.isNonNullExpression(e) ||
      ts.isAwaitExpression(e)
    )
      known = this.untyped(e.expression);
    else
      known =
        (ts.isPropertyAccessExpression(e) && this.untyped(e.expression)) ||
        ((ts.isPropertyAccessExpression(e) || ts.isIdentifier(e)) &&
          !!(this.checker.getTypeAtLocation(e).flags & ts.TypeFlags.Any));
    this.untypedValues.set(e, known);
    return known;
  }
  // The compiler resolves "extends lib.Base" and "export default lib.value" as
  // names, also when it knows no type for them.
  private entityName(n: ts.Node): boolean {
    while (ts.isPropertyAccessExpression(n.parent)) n = n.parent;
    return (
      ts.isExpressionWithTypeArguments(n.parent) ||
      ts.isExportAssignment(n.parent)
    );
  }
  valueSymbol(n: ts.Node): ts.Symbol | undefined {
    const known = this.symbols.get(n);
    if (known || this.symbols.has(n)) return known;
    // The checker throws for the callee of `import.defer(...)`. It has no symbol.
    if (ts.isMetaProperty(n)) return;
    if (
      ts.isPropertyAccessExpression(n) &&
      !(n.flags & ts.NodeFlags.JavaScriptFile) &&
      !this.entityName(n) &&
      this.untyped(n.expression)
    ) {
      this.symbols.set(n, undefined);
      return;
    }
    const symbol =
      ts.isIdentifier(n) &&
      ts.isShorthandPropertyAssignment(n.parent) &&
      n.parent.name === n
        ? this.checker.getShorthandAssignmentValueSymbol(n.parent)
        : this.checker.getSymbolAtLocation(n);
    this.symbols.set(n, symbol);
    return symbol;
  }
  declaration(n: ts.Node): ts.Declaration | undefined {
    const known = this.declared.get(n);
    if (this.noting && !this.quiet) this.noted.declarations.add(n);
    if (known) {
      this.repeat(known.steps);
      return known.to;
    }
    const before = this.hops;
    const to = this.findDeclaration(n);
    if (this.noting) this.declared.set(n, { to, steps: this.hops - before });
    return to;
  }
  // Steps through import and export aliases, also inside `origin`.
  private hops = 0;
  private findDeclaration(n: ts.Node): ts.Declaration | undefined {
    // The checker can return the leaf class even when its namespace was
    // erased. Check the qualifier before using any value declaration.
    if (ts.isQualifiedName(n)) {
      let left = n.left;
      while (ts.isQualifiedName(left)) left = left.left;
      if (
        this.valueSymbol(left)?.declarations?.some(
          (d) =>
            (ts.isNamespaceImport(d) && d.parent.isTypeOnly) ||
            (ts.isImportSpecifier(d) &&
              (d.isTypeOnly || d.parent.parent.isTypeOnly)) ||
            (ts.isImportClause(d) && d.isTypeOnly),
        )
      )
        return;
    }
    let s = this.valueSymbol(n);
    const seen = new Set<ts.Symbol>();
    while (s && s.flags & ts.SymbolFlags.Alias) {
      this.tick();
      this.hops++;
      if (seen.has(s)) return;
      seen.add(s);
      for (const d of s.declarations ?? []) {
        if (
          ts.isImportSpecifier(d) &&
          (d.isTypeOnly || d.parent.parent.isTypeOnly)
        )
          return;
        if (ts.isImportClause(d) && d.isTypeOnly) return;
        if (
          ts.isExportSpecifier(d) &&
          (d.isTypeOnly || d.parent.parent.isTypeOnly)
        )
          return;
      }
      // The "default" that the checker adds to a CommonJS module is declared
      // nowhere, and the checker throws when asked what it stands for.
      if (!s.declarations?.length) return;
      s = this.checker.getImmediateAliasedSymbol(s);
    }
    return s?.valueDeclaration;
  }
  private requireSpec(expr: ts.Expression): ts.StringLiteralLike | undefined {
    const u = unbox(expr);
    if (
      ts.isCallExpression(u) &&
      !ts.isOptionalChain(u) &&
      ts.isIdentifier(u.expression) &&
      u.expression.text === "require" &&
      !this.declaration(u.expression) &&
      u.arguments.length === 1
    ) {
      const arg0 = unbox(u.arguments[0]);
      if (ts.isStringLiteralLike(arg0)) return arg0;
    }
  }
  // Whether this is what require() returns for a package.
  required(n: ts.Expression): boolean {
    let e = unbox(n);
    for (let i = 0; i < 16; i++) {
      if (this.requireSpec(e)) return true;
      const d = ts.isIdentifier(e) ? this.declaration(e) : undefined;
      if (
        !d ||
        !ts.isVariableDeclaration(d) ||
        !ts.isIdentifier(d.name) ||
        !d.initializer
      )
        return false;
      e = unbox(d.initializer);
    }
    return false;
  }
  private named(module: string, name: string) {
    const [first, ...members] = name.split(".");
    const origin = module + "#" + first;
    return [this.secondNames.get(origin) ?? origin, ...members].join(".");
  }
  // A local barrel may rename a value more than once. An erased edge never
  // provides a runtime origin, even when the terminal declaration exists.
  origin(
    n: ts.Expression | ts.EntityName,
    typePosition = false,
  ): string | undefined {
    const cache = typePosition ? this.typeOrigins : this.origins;
    if (this.noting && !this.quiet)
      this.noted[typePosition ? "typeOrigins" : "origins"].add(n);
    if (cache.has(n)) return cache.get(n);
    this.quiet++;
    try {
      return this.findOrigin(n, typePosition, cache);
    } finally {
      this.quiet--;
    }
  }
  private findOrigin(
    n: ts.Expression | ts.EntityName,
    typePosition: boolean,
    cache: Map<ts.Node, string | undefined>,
  ): string | undefined {
    cache.set(n, undefined);
    const seen = new Set<ts.Symbol>();
    const requireSpec = (expr: ts.Expression) => this.requireSpec(expr);
    const follow = (s: ts.Symbol | undefined): string | undefined => {
      if (!s || seen.has(s) || seen.size > 64) return;
      seen.add(s);
      // A generated class shares its name with a type.
      const d = (!typePosition && s.valueDeclaration) || s.declarations?.[0];
      if (!d) return;
      if (
        ts.isImportSpecifier(d) &&
        (typePosition || (!d.isTypeOnly && !d.parent.parent.isTypeOnly))
      )
        return external(
          d.parent.parent.parent.moduleSpecifier,
          (d.propertyName ?? d.name).text,
        );
      if (ts.isImportClause(d) && (typePosition || !d.isTypeOnly) && d.name)
        return external(d.parent.moduleSpecifier, "default");
      if (
        ts.isExportSpecifier(d) &&
        (typePosition || (!d.isTypeOnly && !d.parent.parent.isTypeOnly))
      ) {
        const spec = d.parent.parent.moduleSpecifier;
        if (spec) return external(spec, (d.propertyName ?? d.name).text);
        return follow(this.checker.getExportSpecifierLocalTargetSymbol(d));
      }
      if (
        ts.isBindingElement(d) &&
        !d.dotDotDotToken &&
        !d.initializer &&
        ts.isObjectBindingPattern(d.parent) &&
        ts.isVariableDeclaration(d.parent.parent) &&
        d.parent.parent.initializer &&
        d.parent.parent.parent.flags & ts.NodeFlags.Const
      ) {
        const spec = requireSpec(d.parent.parent.initializer);
        const keyNode = d.propertyName ?? d.name;
        if (
          spec &&
          (ts.isIdentifier(keyNode) || ts.isStringLiteralLike(keyNode))
        )
          return external(spec, keyNode.text);
      }
      if (
        ts.isVariableDeclaration(d) &&
        ts.isIdentifier(d.name) &&
        d.initializer &&
        d.parent.flags & ts.NodeFlags.Const
      )
        return this.origin(unbox(d.initializer));
      if (ts.isExportAssignment(d) && !d.isExportEquals)
        return this.origin(d.expression);
    };
    const external = (
      spec: ts.Expression,
      name: string,
    ): string | undefined => {
      if (!ts.isStringLiteralLike(spec)) return;
      const mod = this.checker.getSymbolAtLocation(spec);
      if (!mod)
        return (
          (this.generated.length
            ? generatedBy(
                this.generated,
                this.localPaths(spec.text, spec),
                name,
              )
            : undefined) ??
          (spec.text.startsWith(".") ? undefined : this.named(spec.text, name))
        );
      return follow(
        this.checker.getExportsOfModule(mod).find((x) => x.name === name),
      );
    };
    let result: string | undefined;
    const directReq = !ts.isQualifiedName(n) && requireSpec(n);
    if (directReq) {
      result = external(directReq, "default");
    } else if (ts.isPropertyAccessExpression(n) || ts.isQualifiedName(n)) {
      const [left, name] = ts.isQualifiedName(n)
        ? [n.left, n.right.text]
        : [n.expression, n.name.text];
      const req = !ts.isQualifiedName(left) && requireSpec(left);
      if (req) {
        result = external(req, name);
      } else {
        const d =
          ts.isIdentifier(left) && this.valueSymbol(left)?.declarations?.[0];
        if (
          d &&
          ts.isNamespaceImport(d) &&
          (typePosition || !d.parent.isTypeOnly)
        )
          result = external(d.parent.parent.moduleSpecifier, name);
      }
    } else if (ts.isCallExpression(n) && this.generated.length)
      result = this.created(n);
    else result = follow(this.valueSymbol(n));
    cache.set(n, result);
    return result;
  }
  private bind(
    pattern: ts.BindingName,
    value: Value,
    env: Env,
    depth: number,
  ): boolean {
    if (ts.isIdentifier(pattern)) return true;
    if (ts.isObjectBindingPattern(pattern) && !(value instanceof Fields))
      return false;
    if (ts.isArrayBindingPattern(pattern) && !Array.isArray(value))
      return false;
    for (const [index, item] of pattern.elements.entries()) {
      if (ts.isOmittedExpression(item)) continue;
      if (item.dotDotDotToken) return false;
      const name = item.propertyName ?? item.name;
      if (!ts.isIdentifier(name) && !ts.isStringLiteral(name)) return false;
      let next =
        value instanceof Fields
          ? value.read(name.text)
          : Array.isArray(value)
            ? value[index]
            : undefined;
      if (next === undefined && item.initializer)
        next = this.value(item.initializer, env, depth + 1);
      if (ts.isIdentifier(item.name)) env.set(item, next);
      else if (!this.bind(item.name, next, env, depth + 1)) return false;
    }
    return true;
  }
  decorator(n: ts.Node, selector: { from: string; name: string }) {
    const decorators = ts.canHaveDecorators(n)
      ? ts.getDecorators(n)
      : undefined;
    for (const dec of decorators ?? []) {
      const c = dec.expression;
      if (
        ts.isCallExpression(c) &&
        this.origin(c.expression) === selector.from + "#" + selector.name
      )
        return c;
    }
  }
  value(node: ts.Expression, env: Env = new Map(), depth = 0): Value {
    this.tick();
    const e = unbox(node);
    if (depth > 64 || this.active.has(e))
      return new Failure("cycle or depth at " + relative(e));
    this.active.add(e);
    try {
      return this.evaluate(e, env, depth);
    } finally {
      this.active.delete(e);
    }
  }
  // A wrapper is meaningful only at a pack-selected projection site.
  deferred(value: Value, selector?: { from: string; name: string }): Value {
    const call = value instanceof Failure ? value.call : undefined;
    if (
      !selector ||
      !call ||
      call.arguments.length !== 1 ||
      this.origin(call.expression) !== selector.from + "#" + selector.name
    )
      return value;
    const thunk = this.value(call.arguments[0]);
    if (
      !thunk ||
      typeof thunk !== "object" ||
      !("kind" in thunk) ||
      !(
        ts.isArrowFunction(thunk) ||
        ts.isFunctionExpression(thunk) ||
        ts.isFunctionDeclaration(thunk)
      ) ||
      thunk.parameters.length ||
      !thunk.body ||
      thunk.asteriskToken ||
      thunk.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
    )
      return value;
    if (!ts.isBlock(thunk.body)) return this.value(thunk.body);
    const [st] = thunk.body.statements;
    if (
      thunk.body.statements.length === 1 &&
      ts.isReturnStatement(st) &&
      st.expression
    )
      return this.value(st.expression);
    return value;
  }
  private safeGuard(expr: ts.Expression, depth = 0): boolean {
    this.tick();
    if (depth > 32) return false;
    const e = unbox(expr);
    if (
      ts.isPrefixUnaryExpression(e) &&
      e.operator === ts.SyntaxKind.ExclamationToken
    )
      return this.safeGuard(e.operand, depth + 1);
    if (ts.isBinaryExpression(e))
      return (
        [
          ts.SyntaxKind.EqualsEqualsEqualsToken,
          ts.SyntaxKind.ExclamationEqualsEqualsToken,
          ts.SyntaxKind.AmpersandAmpersandToken,
          ts.SyntaxKind.BarBarToken,
        ].includes(e.operatorToken.kind) &&
        this.safeGuard(e.left, depth + 1) &&
        this.safeGuard(e.right, depth + 1)
      );
    return (
      ts.isIdentifier(e) ||
      ts.isLiteralExpression(e) ||
      e.kind === ts.SyntaxKind.TrueKeyword ||
      e.kind === ts.SyntaxKind.FalseKeyword ||
      e.kind === ts.SyntaxKind.NullKeyword
    );
  }
  // Keep only facts shared by both paths. Distinct registration identities
  // and fresh symbols must never collapse just because their text matches.
  private join(a: Value, b: Value, depth: number): Value {
    this.tick();
    const unknown = new Failure("conditional alternatives");
    if (depth > 64) return unknown;
    if (a === b) return a;
    if (
      a instanceof RegisteredSymbol &&
      b instanceof RegisteredSymbol &&
      a.key === b.key
    )
      return a;
    if (a instanceof Pending && b instanceof Pending)
      return new Pending(this.join(a.result, b.result, depth + 1));
    if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
      const result = a.map((v, i) => this.join(v, b[i], depth + 1));
      this.sites.set(result, this.sites.get(a) ?? []);
      this.derived.add(result);
      return result;
    }
    if (a instanceof Fields && b instanceof Fields) {
      const result = new Fields();
      result.opaque = a.opaque || b.opaque;
      for (const k of new Set([
        ...a.keys(),
        ...b.keys(),
        ...a.maybe,
        ...b.maybe,
      ])) {
        if (a.has(k) !== b.has(k) && !a.maybe.has(k) && !b.maybe.has(k))
          return unknown;
        if (a.maybe.has(k) || b.maybe.has(k)) result.maybe.add(k);
        else result.set(k, this.join(a.read(k), b.read(k), depth + 1));
      }
      return result;
    }
    return unknown;
  }
  private evaluate(e: ts.Expression, env: Env, depth: number): Value {
    const val = (n: ts.Expression) => this.value(n, env, depth + 1);
    const fail = (why: string) =>
      new Failure(why + " at " + place(e).file + ":" + place(e).line);
    if (e.kind === ts.SyntaxKind.ThisKeyword) {
      for (let n: ts.Node | undefined = e.parent; n; n = n.parent) {
        if (ts.isArrowFunction(n)) continue;
        if (ts.isFunctionLike(n))
          return ts.isMethodDeclaration(n) && env.has(n)
            ? env.get(n)
            : fail("unknown receiver");
        if (ts.isClassLike(n)) break;
      }
      return fail("unknown receiver");
    }
    if (ts.isStringLiteralLike(e)) return e.text;
    if (ts.isNumericLiteral(e)) return Number(e.text);
    if (
      ts.isPrefixUnaryExpression(e) &&
      (e.operator === ts.SyntaxKind.MinusToken ||
        e.operator === ts.SyntaxKind.PlusToken)
    ) {
      const inner = unbox(e.operand);
      if (ts.isNumericLiteral(inner)) {
        const num = Number(inner.text);
        return e.operator === ts.SyntaxKind.MinusToken ? -num : num;
      }
    }
    if (
      e.kind === ts.SyntaxKind.TrueKeyword ||
      e.kind === ts.SyntaxKind.FalseKeyword
    )
      return e.kind === ts.SyntaxKind.TrueKeyword;
    if (e.kind === ts.SyntaxKind.NullKeyword) return null;
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) {
      if (!env.size) return e;
      const frame: Env = new Map();
      for (const [decl, v] of env) {
        this.tick();
        frame.set(decl, v);
      }
      return new Closure(e, frame);
    }
    if (ts.isElementAccessExpression(e)) {
      const base = val(e.expression),
        key = val(e.argumentExpression);
      if (
        base instanceof Fields &&
        (typeof key === "string" || typeof key === "number")
      )
        return base.read(String(key));
      if (
        Array.isArray(base) &&
        typeof key === "number" &&
        Number.isSafeInteger(key) &&
        key >= 0
      )
        return base[key];
      return fail("unresolved index");
    }
    if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e)) {
      const d = this.declaration(e);
      if (d && this.evidence) {
        const pos = place(d);
        this.evidence.set(JSON.stringify(pos), pos);
      }
      if (d && this.changed.has(d) && !this.beforeCall.has(e))
        return this.mutation(d);
      const other = d && this.handedOver(d, e);
      if (other)
        return new Failure(
          "literal passed on at " + other.file + ":" + other.line,
        );
      if (d && env.has(d)) return env.get(d);
      if (
        d &&
        ts.isMethodDeclaration(d) &&
        ts.isPropertyAccessExpression(e) &&
        ts.isClassDeclaration(d.parent) &&
        d.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword) &&
        !ts.getDecorators(d)?.length &&
        val(e.expression) === d.parent
      )
        return d;
      if (
        d &&
        ts.isPropertyDeclaration(d) &&
        ts.isPropertyAccessExpression(e) &&
        ts.isClassDeclaration(d.parent) &&
        d.initializer &&
        d.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword) &&
        d.modifiers.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword) &&
        !ts.getDecorators(d)?.length &&
        val(e.expression) === d.parent
      ) {
        const field = val(d.initializer);
        if (
          typeof field === "string" ||
          typeof field === "number" ||
          typeof field === "boolean" ||
          field instanceof RegisteredSymbol
        )
          return field;
        return fail("unsupported static field");
      }
      if (d && ts.isBindingElement(d)) {
        const decl = d.parent.parent;
        if (
          ts.isVariableDeclaration(decl) &&
          decl.initializer &&
          decl.parent.flags & ts.NodeFlags.Const
        ) {
          const bindings = new Map(env);
          if (
            this.bind(decl.name, val(decl.initializer), bindings, depth) &&
            bindings.has(d)
          )
            return bindings.get(d);
        }
      }
      if (d && (ts.isClassDeclaration(d) || ts.isFunctionDeclaration(d)))
        return d;
      if (
        d &&
        ts.isVariableDeclaration(d) &&
        ts.isIdentifier(d.name) &&
        d.initializer &&
        ts.isVariableDeclarationList(d.parent) &&
        d.parent.flags & ts.NodeFlags.Const
      ) {
        if (!this.memo.has(d) || this.evidence) {
          const value = this.value(d.initializer, new Map(), depth + 1);
          const stable = ts.isSourceFile(d.parent.parent.parent);
          // Replaying a trace must not allocate a second identity for a shared constant.
          if (this.memo.has(d)) return this.memo.get(d);
          const item = settled(value);
          if (stable && item instanceof Fields && !this.bindings.has(item))
            this.bindings.set(item, relative(d) + "#" + d.name.text);
          this.memo.set(
            d,
            stable &&
              value instanceof Failure &&
              value.reason.startsWith("conditional alternatives") &&
              ts.isConditionalExpression(d.initializer) &&
              ts.isStringLiteralLike(d.initializer.whenTrue) &&
              ts.isStringLiteralLike(d.initializer.whenFalse)
              ? new Choice(d)
              : value,
          );
        }
        return this.memo.get(d);
      }
      if (ts.isIdentifier(e)) {
        const symbol = this.checker.getSymbolAtLocation(e);
        if (
          e.text === "undefined" &&
          (!symbol || this.checker.isUndefinedSymbol(symbol))
        )
          return undefined;
        return fail("unavailable value " + e.text);
      }
      const obj = val(e.expression);
      // In a no-lib program TypeScript may erase the namespace type of a
      // dynamic import. Resolve only an own, unmodified static method.
      if (
        !d &&
        obj &&
        typeof obj === "object" &&
        "kind" in obj &&
        ts.isClassDeclaration(obj) &&
        !this.modified(obj)
      ) {
        const matches = obj.members.filter(
          (m) =>
            ts.isMethodDeclaration(m) &&
            m.body &&
            ts.isIdentifier(m.name) &&
            m.name.text === e.name.text &&
            m.modifiers?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword) &&
            !ts.getDecorators(m)?.length,
        );
        if (matches.length === 1) return matches[0];
      }
      return obj instanceof Fields
        ? obj.read(e.name.text)
        : fail("unresolved property");
    }
    if (ts.isTemplateExpression(e)) {
      let out = e.head.text;
      for (const s of e.templateSpans) {
        const x = val(s.expression);
        if (typeof x === "object") return fail("dynamic template");
        out += String(x) + s.literal.text;
        if (out.length > 32768) throw Error("Expression budget exceeded");
      }
      return out;
    }
    if (
      ts.isBinaryExpression(e) &&
      e.operatorToken.kind === ts.SyntaxKind.PlusToken
    ) {
      const l = val(e.left),
        r = val(e.right);
      if (typeof l === "number" && typeof r === "number") return l + r;
      if (
        (typeof l === "string" || typeof r === "string") &&
        typeof l !== "object" &&
        typeof r !== "object"
      ) {
        const out = String(l) + String(r);
        if (out.length > 32768) throw Error("Expression budget exceeded");
        return out;
      }
    }
    if (
      ts.isBinaryExpression(e) &&
      (e.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
        e.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken)
    ) {
      const l = val(e.left),
        r = val(e.right);
      if (
        (typeof l === "object" && l !== null) ||
        (typeof r === "object" && r !== null)
      )
        return fail("nonprimitive comparison");
      return e.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
        ? l === r
        : l !== r;
    }
    if (
      ts.isPrefixUnaryExpression(e) &&
      e.operator === ts.SyntaxKind.ExclamationToken
    ) {
      const x = val(e.operand);
      if (typeof x === "boolean") return !x;
    }
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      if (
        op === ts.SyntaxKind.AmpersandAmpersandToken ||
        op === ts.SyntaxKind.BarBarToken ||
        op === ts.SyntaxKind.QuestionQuestionToken
      ) {
        const left = val(e.left);
        if (left instanceof Failure) return fail("unknown short circuit");
        if (op === ts.SyntaxKind.QuestionQuestionToken)
          return left == null ? val(e.right) : left;
        return Boolean(left) === (op === ts.SyntaxKind.AmpersandAmpersandToken)
          ? val(e.right)
          : left;
      }
    }
    if (ts.isConditionalExpression(e)) {
      const test = val(e.condition);
      if (typeof test === "boolean")
        return val(test ? e.whenTrue : e.whenFalse);
      if (test instanceof Failure && !this.safeGuard(e.condition))
        return fail("runtime guard");
      const a = val(e.whenTrue),
        b = val(e.whenFalse);
      return this.join(a, b, depth);
    }
    if (ts.isArrayLiteralExpression(e)) {
      const out: Value[] = [];
      const sites: ts.Node[] = [];
      this.sites.set(out, sites);
      for (const el of e.elements) {
        const v = ts.isOmittedExpression(el)
          ? undefined
          : val(ts.isSpreadElement(el) ? el.expression : el);
        if (ts.isSpreadElement(el) && Array.isArray(v)) {
          if (this.derived.has(v)) this.derived.add(out);
          for (const [i, x] of v.entries()) {
            sites.push(this.sites.get(v)?.[i] ?? el);
            this.tick();
            out.push(x);
          }
        } else {
          sites.push(el);
          out.push(ts.isSpreadElement(el) ? fail("dynamic array spread") : v);
        }
      }
      return out;
    }
    if (ts.isObjectLiteralExpression(e)) {
      const fields = new Fields();
      for (const p of e.properties) {
        if (ts.isSpreadAssignment(p)) {
          const v = val(p.expression);
          if (v instanceof Failure) {
            const spread = unbox(p.expression);
            const mergeMaybe = (a: Value, b: Value) => {
              if (
                !(a instanceof Fields) ||
                !(b instanceof Fields) ||
                a.opaque ||
                b.opaque
              )
                return false;
              for (const k of new Set([
                ...a.keys(),
                ...b.keys(),
                ...a.maybe,
                ...b.maybe,
              ])) {
                this.tick();
                fields.delete(k);
                fields.expressions.delete(k);
                if (
                  a.has(k) &&
                  b.has(k) &&
                  !a.maybe.has(k) &&
                  !b.maybe.has(k) &&
                  a.get(k) === b.get(k)
                )
                  fields.set(k, a.get(k)!);
                else fields.maybe.add(k);
              }
              return true;
            };
            if (
              ts.isConditionalExpression(spread) &&
              mergeMaybe(val(spread.whenTrue), val(spread.whenFalse))
            )
              continue;
            if (
              ts.isBinaryExpression(spread) &&
              spread.operatorToken.kind ===
                ts.SyntaxKind.AmpersandAmpersandToken &&
              mergeMaybe(new Fields(), val(spread.right))
            )
              continue;
          }
          if (!(v instanceof Fields) || v.opaque) {
            fields.clear();
            fields.expressions.clear();
            fields.opaque = true;
          }
          if (v instanceof Fields) {
            for (const [k, x] of v) {
              this.tick();
              fields.set(k, x);
              const expr = v.expressions.get(k);
              if (expr) fields.expressions.set(k, expr);
              else fields.expressions.delete(k);
            }
            for (const k of v.maybe) {
              this.tick();
              fields.delete(k);
              fields.expressions.delete(k);
              fields.maybe.add(k);
            }
          }
          continue;
        }
        const name = ts.isComputedPropertyName(p.name)
          ? val(p.name.expression)
          : ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)
            ? p.name.text
            : null;
        if (
          typeof name !== "string" ||
          (name === "__proto__" && ts.isPropertyAssignment(p))
        ) {
          fields.clear();
          fields.expressions.clear();
          fields.opaque = true;
          continue;
        }
        if (ts.isPropertyAssignment(p))
          fields.expressions.set(name, unbox(p.initializer));
        else if (ts.isShorthandPropertyAssignment(p)) {
          const sd =
            this.checker.getShorthandAssignmentValueSymbol(p)?.valueDeclaration;
          if (
            sd &&
            !this.changed.has(sd) &&
            ts.isVariableDeclaration(sd) &&
            sd.initializer &&
            sd.parent.flags & ts.NodeFlags.Const &&
            sd.getSourceFile() === p.getSourceFile()
          )
            fields.expressions.set(name, unbox(sd.initializer));
          else fields.expressions.delete(name);
        } else fields.expressions.delete(name);
        if (ts.isShorthandPropertyAssignment(p)) {
          const d =
            this.checker.getShorthandAssignmentValueSymbol(p)?.valueDeclaration;
          fields.set(
            name,
            d && this.changed.has(d)
              ? this.mutation(d)
              : d && this.handedOver(d, p.name)
                ? fail("literal passed on")
                : d && env.has(d)
                  ? env.get(d)
                  : d &&
                      ts.isVariableDeclaration(d) &&
                      d.initializer &&
                      d.parent.flags & ts.NodeFlags.Const
                    ? val(d.initializer)
                    : d &&
                        (ts.isClassDeclaration(d) ||
                          ts.isFunctionDeclaration(d))
                      ? d
                      : fail("unresolved shorthand"),
          );
        } else
          fields.set(
            name,
            ts.isPropertyAssignment(p)
              ? val(p.initializer)
              : ts.isMethodDeclaration(p)
                ? p
                : fail("accessor"),
          );
      }
      return fields;
    }
    if (ts.isCallExpression(e)) {
      if (
        e.expression.kind === ts.SyntaxKind.ImportKeyword &&
        e.arguments.length === 1
      )
        return this.namespace(e.arguments[0], depth);
      if (
        ts.isPropertyAccessExpression(e.expression) &&
        ts.isIdentifier(e.expression.expression) &&
        e.expression.expression.text === "Symbol" &&
        e.expression.name.text === "for" &&
        !this.checker.getSymbolAtLocation(e.expression.expression) &&
        e.arguments.length === 1
      ) {
        const key = val(e.arguments[0]);
        return typeof key === "string"
          ? new RegisteredSymbol(key)
          : fail("dynamic symbol key");
      }
      if (
        ts.isIdentifier(e.expression) &&
        e.expression.text === "Symbol" &&
        !this.checker.getSymbolAtLocation(e.expression)
      )
        return depth === 0 || symbolBinding(e)
          ? e
          : fail("fresh symbol invocation");
      if (
        ts.isPropertyAccessExpression(e.expression) &&
        ts.isIdentifier(e.expression.expression) &&
        e.expression.expression.text === "Promise" &&
        !this.checker.getSymbolAtLocation(e.expression.expression)
      ) {
        const method = e.expression.name.text;
        if (e.arguments.length !== 1 || ts.isSpreadElement(e.arguments[0]))
          return fail("unsupported promise input");
        const arg = val(e.arguments[0]);
        if (method === "resolve") return new Pending(settled(arg));
        if (method === "all" && Array.isArray(arg)) {
          const values = arg.map((item) => {
            this.tick();
            return settled(item);
          });
          if (values.some((x) => x instanceof Failure))
            return fail("unresolved promise member");
          this.sites.set(values, this.sites.get(arg) ?? []);
          this.derived.add(values);
          return new Pending(values);
        }
        return fail("unsupported promise method");
      }
      if (
        ts.isPropertyAccessExpression(e.expression) &&
        ["map", "then"].includes(e.expression.name.text) &&
        e.arguments.length === 1
      ) {
        const receiver = val(e.expression.expression);
        const supplied = val(e.arguments[0]);
        const callback = functionValue(supplied);
        const frame = supplied instanceof Closure ? supplied.frame : env;
        if (this.callable(callback) && !ts.isMethodDeclaration(callback)) {
          if (
            receiver instanceof Pending &&
            e.expression.name.text === "then"
          ) {
            const value = settled(receiver);
            if (value instanceof Failure) return value;
            return new Pending(
              settled(
                this.invoke(callback, [value], new Map(frame), depth + 1),
              ),
            );
          }
          if (Array.isArray(receiver) && e.expression.name.text === "map") {
            const sites = this.sites.get(receiver) ?? [];
            if (sites.some(ts.isOmittedExpression))
              return fail("sparse callback input");
            const result = receiver.map((item, i) =>
              this.invoke(
                callback,
                [item, i, receiver],
                new Map(frame),
                depth + 1,
              ),
            );
            this.sites.set(result, sites);
            this.derived.add(result);
            return result;
          }
        }
      }
      const supplied = val(e.expression);
      const fn = functionValue(supplied);
      if (e.arguments.some(ts.isSpreadElement)) return fail("spread arguments");
      if (!this.callable(fn))
        return new Failure(
          "unresolved or non-value call at " +
            place(e).file +
            ":" +
            place(e).line,
          e,
        );
      const local = new Map(supplied instanceof Closure ? supplied.frame : env);
      if (ts.isMethodDeclaration(fn)) {
        const called = unbox(e.expression);
        if (
          !ts.isPropertyAccessExpression(called) ||
          !ts.isClassDeclaration(fn.parent) ||
          val(called.expression) !== fn.parent
        )
          return fail("unbound static method");
        local.set(fn, fn.parent);
      }

      return this.invoke(fn, e.arguments.map(val), local, depth + 1);
    }
    if (ts.isAwaitExpression(e)) return settled(val(e.expression));
    return fail("unsupported " + ts.SyntaxKind[e.kind]);
  }
  private callable(
    fn: Value,
  ): fn is
    | ts.FunctionDeclaration
    | ts.FunctionExpression
    | ts.ArrowFunction
    | ts.MethodDeclaration {
    return (
      !!fn &&
      typeof fn === "object" &&
      "kind" in fn &&
      (ts.isFunctionDeclaration(fn) ||
        ts.isArrowFunction(fn) ||
        ts.isFunctionExpression(fn) ||
        ts.isMethodDeclaration(fn)) &&
      !!fn.body &&
      !fn.asteriskToken
    );
  }
  // Framework projections request the settled result explicitly.
  project(
    input: Value,
    awaitResult = true,
    allowUnusedParameters = false,
  ): Value {
    const fn = functionValue(input);
    if (!this.callable(fn) || !fn.body)
      return new Failure("unsupported callback");
    if (fn.parameters.length) {
      if (!allowUnusedParameters) return new Failure("unsupported callback");
      const parameters = new Set<ts.Declaration>(fn.parameters);
      const names = new Set<string>();
      for (const p of fn.parameters) {
        if (!ts.isIdentifier(p.name) || p.initializer || p.dotDotDotToken)
          return new Failure("unsupported callback parameters");
        names.add(p.name.text);
      }
      let readsInput = false;
      // A framework supplies these arguments. Only omit bindings whose
      // values cannot be observed, including through nested closures.
      walk(fn.body, (n) => {
        this.tick();
        if (readsInput || !ts.isIdentifier(n)) return;
        if (n.text === "arguments" || n.text === "eval") readsInput = true;
        if (!names.has(n.text)) return;
        const declaration = this.declaration(n);
        if (declaration && parameters.has(declaration)) readsInput = true;
      });
      if (readsInput) return new Failure("callback uses framework inputs");
    }
    const result = this.invoke(
      fn,
      [],
      new Map(input instanceof Closure ? input.frame : []),
      0,
    );
    return awaitResult ? settled(result) : result;
  }
  private invoke(
    fn:
      | ts.FunctionDeclaration
      | ts.FunctionExpression
      | ts.ArrowFunction
      | ts.MethodDeclaration,
    args: Value[],
    local: Env,
    depth: number,
  ): Value {
    this.tick();
    const fail = (reason: string) =>
      new Failure(reason + " at " + relative(fn));
    if (depth > 64 || !fn.body) return fail("helper depth limit");
    if (args.some((x) => x instanceof Failure && !(x instanceof Pending)))
      return fail("dynamic argument");
    const inner = (n: ts.Expression) => this.value(n, local, depth + 1);
    for (const [i, p] of fn.parameters.entries()) {
      if (p.dotDotDotToken) return fail("rest parameter");
      const arg =
        args[i] === undefined && p.initializer ? inner(p.initializer) : args[i];
      if (ts.isIdentifier(p.name)) local.set(p, arg);
      else if (!this.bind(p.name, arg, local, depth))
        return fail("complex parameter");
    }

    const body = fn.body;
    // Branches have distinct environments. Stop expanding paths before
    // nested uncertain conditions can multiply the work without bound.
    let splits = 0;
    const block = (
      statements: readonly ts.Statement[],
      frame: Env,
      nesting: number,
    ): Value => {
      if (nesting > 32) return fail("branch depth limit");
      const read = (x: ts.Expression) => this.value(x, frame, depth + 1);
      for (const [index, st] of statements.entries()) {
        this.tick();
        if (ts.isIfStatement(st)) {
          const condition = read(st.expression);
          const run = (arm?: ts.Statement) => {
            const head = arm ? (ts.isBlock(arm) ? arm.statements : [arm]) : [];
            return block(
              [...head, ...statements.slice(index + 1)],
              new Map(frame),
              nesting + 1,
            );
          };
          if (!(condition instanceof Failure))
            return run(condition ? st.thenStatement : st.elseStatement);
          if (++splits > 16 || !this.safeGuard(st.expression))
            return fail("runtime guard");
          return this.join(run(st.thenStatement), run(st.elseStatement), depth);
        }
        if (ts.isReturnStatement(st))
          return st.expression ? read(st.expression) : undefined;
        if (
          !ts.isVariableStatement(st) ||
          !(st.declarationList.flags & ts.NodeFlags.Const)
        )
          return fail("unsupported helper statement");
        for (const d of st.declarationList.declarations) {
          if (!d.initializer) return fail("complex local");
          const v = read(d.initializer);
          if (v instanceof Failure && !(v instanceof Pending)) return v;
          if (ts.isIdentifier(d.name)) frame.set(d, v);
          else if (!this.bind(d.name, v, frame, depth))
            return fail("complex local");
        }
      }
      return fail("no explicit return");
    };
    const result = ts.isBlock(body)
      ? block(body.statements, local, 0)
      : inner(body);
    return fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
      ? new Pending(settled(result))
      : result;
  }
}
