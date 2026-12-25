import path from "node:path";
import ts from "typescript";
import { Language, place, relative, unbox, walk } from "./language";
import type { MapRecord, MethodRecord } from "./map-store";
import type { Pack } from "./pack";
import { isAllowedByGlobs, type Policy } from "./policy";
import { isEligibleMapSource } from "./project-map";

export type RawSqlSuggestion = {
  container?: string;
  name: string;
  file: string;
  line: number;
};

export type RawSqlFinding = {
  rule: "POLICY-RAW-SQL-001";
  enforce: "deny" | "ask";
  consumer: string;
  file: string;
  line: number;
  call: string;
  source: string;
  message: string;
  suggestions: RawSqlSuggestion[];
};

type CompiledRawSqlSpec = {
  source: string;
  from: string;
  receivers: Set<string>;
  repositoryBases: Set<string>;
  repositoryProps: Set<string>;
  chains: Set<string>;
  methods: Set<string>;
  calls: Set<string>;
  templates: Set<string>;
};

function compileSpecs(packs: readonly Pack[]): CompiledRawSqlSpec[] {
  const out: CompiledRawSqlSpec[] = [];
  for (const p of packs) {
    for (const r of p.rawSql ?? []) {
      out.push({
        source: p.name,
        from: r.from,
        receivers: new Set(r.receivers ?? []),
        repositoryBases: new Set(r.repositoryBases ?? []),
        repositoryProps: new Set(r.repositoryProps ?? []),
        chains: new Set(r.chains ?? []),
        methods: new Set(r.methods ?? []),
        calls: new Set(r.calls ?? []),
        templates: new Set(r.templates ?? []),
      });
    }
  }
  return out;
}

// Says when the guard is on but knows no SQL call of this project.
export function rawSqlBlindSpot(
  files: Record<string, string>,
  packs: readonly Pack[],
  policy: Policy | undefined,
): string | undefined {
  const cfg = policy?.rawSql;
  if (!cfg || cfg.enforce === "off" || cfg.methods.length || cfg.calls.length)
    return;
  const described = new Set(
    packs.flatMap((p) => (p.rawSql ?? []).map((r) => r.from)),
  );
  for (const [file, text] of Object.entries(files)) {
    if (path.posix.basename(file) !== "package.json") continue;
    try {
      const pkg = JSON.parse(text) as Record<string, object | undefined>;
      for (const field of [
        "dependencies",
        "devDependencies",
        "peerDependencies",
        "optionalDependencies",
      ])
        if (Object.keys(pkg[field] ?? {}).some((dep) => described.has(dep)))
          return;
    } catch {
      // The analysis reports a broken manifest.
    }
  }
  return (
    'POLICY-RAW-SQL-001 is set to "' +
    cfg.enforce +
    '" but checks nothing: no pack of this project describes a raw SQL call. Run init, or name the calls in rawSql.methods or rawSql.calls of .code-assist/policy.json.'
  );
}

function enclosingClass(node: ts.Node): ts.ClassDeclaration | undefined {
  let cur: ts.Node | undefined = node.parent;
  while (cur) {
    if (ts.isClassDeclaration(cur)) return cur;
    cur = cur.parent;
  }
  return undefined;
}

// `a.b`, `a?.b` and `a["b"]` read the same member.
function access(lang: Language, expr: ts.Expression) {
  const e = unbox(expr);
  if (ts.isPropertyAccessExpression(e))
    return { target: unbox(e.expression), name: e.name.text };
  if (!ts.isElementAccessExpression(e)) return;
  const name = lang.value(e.argumentExpression);
  if (typeof name === "string") return { target: unbox(e.expression), name };
}

const fromPackage = (
  origin: string | undefined,
  spec: CompiledRawSqlSpec,
  names: Set<string>,
) => {
  const [pkg, name] = origin?.split("#") ?? [];
  return pkg === spec.from && !!name && names.has(name);
};

const KEEPS_MEMBERS =
  /^(Promise|Awaited|Readonly|Partial|Required|NonNullable|Pick|Omit)$/;

// A type of the package, also behind an alias, a union, a promise or a subclass.
function namesReceiver(
  lang: Language,
  type: ts.TypeNode | undefined,
  spec: CompiledRawSqlSpec,
  depth: number,
): boolean {
  if (!type || depth > 8) return false;
  const again = (t: ts.TypeNode | undefined) =>
    namesReceiver(lang, t, spec, depth + 1);
  if (ts.isParenthesizedTypeNode(type)) return again(type.type);
  if (ts.isUnionTypeNode(type) || ts.isIntersectionTypeNode(type))
    return type.types.some(again);
  if (!ts.isTypeReferenceNode(type) && !ts.isExpressionWithTypeArguments(type))
    return false;
  const name = ts.isTypeReferenceNode(type) ? type.typeName : type.expression;
  if (ts.isIdentifier(name) && KEEPS_MEMBERS.test(name.text))
    return again(type.typeArguments?.[0]);
  const origin =
    lang.origin(name, true) ??
    (ts.isQualifiedName(name)
      ? lang.origin(name.left as ts.Expression, true)?.replace(/#.*/, "") +
        "#" +
        name.right.text
      : undefined);
  if (fromPackage(origin, spec, spec.receivers)) return true;
  let symbol = lang.checker.getSymbolAtLocation(name);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias)
    symbol = lang.checker.getAliasedSymbol(symbol);
  return !!symbol?.declarations?.some((d) =>
    ts.isTypeAliasDeclaration(d)
      ? again(d.type)
      : (ts.isClassLike(d) || ts.isInterfaceDeclaration(d)) &&
        d.heritageClauses?.some(
          (h) =>
            h.token === ts.SyntaxKind.ExtendsKeyword && h.types.some(again),
        ),
  );
}

function returned(fn: ts.Node): ts.Expression[] {
  const body = (fn as ts.FunctionLikeDeclaration).body;
  if (!body) return [];
  if (!ts.isBlock(body)) return [body];
  const out: ts.Expression[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isReturnStatement(n) && n.expression) out.push(n.expression);
    if (!ts.isFunctionLike(n)) ts.forEachChild(n, visit);
  };
  visit(body);
  return out;
}

// Is this expression a database object of the package? Follows names, members,
// calls and callbacks of the project back to where the object comes from.
function isReceiver(
  lang: Language,
  expr: ts.Expression,
  spec: CompiledRawSqlSpec,
  depth = 0,
): boolean {
  if (depth > 8) return false;
  const e = unbox(expr);
  const again = (x: ts.Expression) => isReceiver(lang, x, spec, depth + 1);
  const typed = (t: ts.TypeNode | undefined) =>
    namesReceiver(lang, t, spec, depth + 1);
  const extendsReceiver = (cls: ts.ClassLikeDeclaration | undefined) =>
    !!cls?.heritageClauses?.some(
      (h) => h.token === ts.SyntaxKind.ExtendsKeyword && h.types.some(typed),
    );
  const member = (target: ts.Expression, name: string): boolean => {
    if (spec.chains.has(name) && again(target)) return true;
    if (target.kind !== ts.SyntaxKind.ThisKeyword) return false;
    const owner = spec.repositoryProps.has(name) && enclosingClass(target);
    return (
      !!owner &&
      !!owner.heritageClauses?.some(
        (h) =>
          h.token === ts.SyntaxKind.ExtendsKeyword &&
          h.types.some((t) =>
            fromPackage(
              lang.origin(unbox(t.expression)),
              spec,
              spec.repositoryBases,
            ),
          ),
      )
    );
  };
  const callback = (p: ts.ParameterDeclaration): boolean => {
    const fn = p.parent;
    if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return false;
    const at = fn.parameters.indexOf(p);
    // db.transaction((tx) => …) hands over an object of the same kind.
    const via =
      at === 0 &&
      ts.isCallExpression(fn.parent) &&
      fn.parent.arguments.includes(fn) &&
      access(lang, fn.parent.expression);
    if (via && spec.chains.has(via.name) && again(via.target)) return true;
    const expected = lang.checker.getContextualType(fn)?.getCallSignatures()[0]
      ?.parameters[at]?.valueDeclaration;
    return !!expected && ts.isParameter(expected) && typed(expected.type);
  };
  const declared = (d: ts.Declaration | undefined): boolean => {
    if (!d) return false;
    if (ts.isBindingElement(d)) {
      const key = d.propertyName ?? d.name;
      const holder = d.parent.parent;
      if (!ts.isObjectBindingPattern(d.parent) || !ts.isIdentifier(key))
        return false;
      if (
        ts.isVariableDeclaration(holder) &&
        holder.initializer &&
        member(unbox(holder.initializer), key.text)
      )
        return true;
      const property = lang.checker
        .getTypeAtLocation(d.parent)
        .getProperty(key.text)?.valueDeclaration;
      return property !== d && declared(property);
    }
    if (ts.isFunctionLike(d))
      return typed(d.type) || (!d.type && returned(d).some(again));
    if (
      !ts.isParameter(d) &&
      !ts.isPropertyDeclaration(d) &&
      !ts.isPropertySignature(d) &&
      !ts.isPropertyAssignment(d) &&
      !ts.isVariableDeclaration(d)
    )
      return false;
    if ("type" in d && d.type) return typed(d.type as ts.TypeNode);
    if ("initializer" in d && d.initializer)
      return again(d.initializer as ts.Expression);
    return ts.isParameter(d) && callback(d);
  };

  if (e.kind === ts.SyntaxKind.ThisKeyword)
    return extendsReceiver(enclosingClass(e));
  if (ts.isAwaitExpression(e)) return again(e.expression);
  if (ts.isConditionalExpression(e))
    return again(e.whenTrue) || again(e.whenFalse);
  if (ts.isBinaryExpression(e)) return again(e.left) || again(e.right);
  if (ts.isNewExpression(e)) {
    if (matchesOriginName(lang, e.expression, spec, spec.receivers))
      return true;
    const made = lang.declaration(unbox(e.expression));
    return !!made && ts.isClassLike(made) && extendsReceiver(made);
  }
  if (ts.isCallExpression(e)) {
    if (matchesOriginName(lang, e.expression, spec, spec.receivers))
      return true;
    const via = access(lang, e.expression);
    if (via && spec.chains.has(via.name) && again(via.target)) return true;
    const made = lang.declaration(unbox(e.expression));
    if (made && ts.isVariableDeclaration(made) && made.initializer) {
      const fn = unbox(made.initializer);
      return (
        (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && declared(fn)
      );
    }
    return !!made && ts.isFunctionLike(made) && declared(made);
  }
  const read = access(lang, e);
  if (read && member(read.target, read.name)) return true;
  if (!read && !ts.isIdentifier(e)) return false;
  return (
    fromPackage(lang.origin(e), spec, spec.receivers) ||
    declared(lang.declaration(e))
  );
}

// Does this expression name one of the methods of a database object? A bound,
// renamed or destructured method is still the same method.
function isMethod(
  lang: Language,
  expr: ts.Expression,
  spec: CompiledRawSqlSpec,
  names: Set<string>,
  depth = 0,
): boolean {
  if (!names.size || depth > 4) return false;
  const e = unbox(expr);
  const read = access(lang, e);
  if (read) {
    if (names.has(read.name)) return isReceiver(lang, read.target, spec);
    return (
      /^(call|apply|bind)$/.test(read.name) &&
      isMethod(lang, read.target, spec, names, depth + 1)
    );
  }
  if (ts.isCallExpression(e))
    return (
      access(lang, e.expression)?.name === "bind" &&
      isMethod(lang, e.expression, spec, names, depth + 1)
    );
  if (!ts.isIdentifier(e)) return false;
  const d = lang.declaration(e);
  if (!d) return false;
  if (ts.isVariableDeclaration(d))
    return (
      !!d.initializer && isMethod(lang, d.initializer, spec, names, depth + 1)
    );
  if (!ts.isBindingElement(d) || !ts.isVariableDeclaration(d.parent.parent))
    return false;
  const key = d.propertyName ?? d.name;
  const { initializer } = d.parent.parent;
  return (
    ts.isIdentifier(key) &&
    names.has(key.text) &&
    !!initializer &&
    isReceiver(lang, initializer, spec)
  );
}

function matchesOriginName(
  lang: Language,
  expr: ts.Expression,
  spec: CompiledRawSqlSpec,
  names: Set<string>,
): string | undefined {
  if (!names.size) return;
  const e = unbox(expr);
  const direct = lang.origin(e);
  if (fromPackage(direct, spec, names)) return direct!.split("#")[1];
  const read = access(lang, e);
  if (!read) return;
  const [module] = lang.valueSymbol(read.target)?.declarations ?? [];
  if (
    module &&
    ts.isNamespaceImport(module) &&
    (module.parent.parent.moduleSpecifier as ts.StringLiteral).text ===
      spec.from &&
    names.has(read.name)
  )
    return read.name;
  const base = lang.origin(read.target);
  if (!base) return;
  // A member of the default export of a CommonJS package has its plain name.
  const full = (base + "." + read.name).replace("#default.", "#");
  if (fromPackage(full, spec, names)) return full.split("#")[1];
}

function normalizeEntityKey(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function singularKey(key: string): string {
  if (key.endsWith("ies") && key.length > 3) return key.slice(0, -3) + "y";
  if (key.endsWith("s") && !key.endsWith("ss") && key.length > 2)
    return key.slice(0, -1);
  return key;
}

// "UserRepository" names "User", whatever the last word is.
const withoutLastWord = (name: string) =>
  name.replace(/(?<=.)[A-Z][a-z0-9]*$/, "");

function keysMatch(a: string, bKey: string, bSingular: string): boolean {
  if (!a || !bKey) return false;
  return a === bKey || a === bSingular || singularKey(a) === bSingular;
}

function suggestMethods(
  consumer: string,
  file: string,
  mapRecords: readonly MapRecord[] | undefined,
): RawSqlSuggestion[] {
  if (!mapRecords?.length) return [];
  const dir = path.posix.dirname(file);
  const rawBase = path.posix
    .basename(file)
    .replace(/\.[a-z0-9-]+$/i, "")
    .replace(/\.[a-z0-9-]+$/i, "");
  const baseKey = normalizeEntityKey(rawBase);
  const baseSingular = singularKey(baseKey);
  const repositories = mapRecords.filter(
    (r) => r.kind === "repository" && r.consumer === consumer,
  );
  const isRepoFile = repositories.some((r) => r.file === file);
  const isRepository = (m: MethodRecord) =>
    repositories.some(
      (r) =>
        r.kind === "repository" && r.file === m.file && r.name === m.container,
    );
  const candidates = mapRecords.filter(
    (r): r is MethodRecord =>
      r.kind === "method" &&
      r.consumer === consumer &&
      r.file !== file &&
      (!isRepoFile || isRepository(r)),
  );
  const scored = candidates.map((m) => {
    let score = 0;
    const ownerKey = m.owner ? normalizeEntityKey(m.owner) : "";
    const containerKey = m.container
      ? normalizeEntityKey(withoutLastWord(m.container))
      : "";
    if (keysMatch(ownerKey, baseKey, baseSingular)) {
      score += 5;
    }
    if (keysMatch(containerKey, baseKey, baseSingular)) {
      score += 4;
    }
    if (path.posix.dirname(m.file) === dir) score += 2;
    if (isRepository(m)) score += 1;
    return { m, score };
  });
  return scored
    .filter((x) => x.score >= 4)
    .sort(
      (a, b) =>
        b.score - a.score ||
        (a.m.name < b.m.name ? -1 : a.m.name > b.m.name ? 1 : 0),
    )
    .slice(0, 3)
    .map(({ m }) => ({
      ...(m.container ? { container: m.container } : {}),
      name: m.name,
      file: m.file,
      line: m.line,
    }));
}

export function scanConsumerRawSql(
  lang: Language,
  consumer: string,
  paths: readonly string[],
  packs: readonly Pack[],
  policy: Policy,
  mapRecords?: readonly MapRecord[],
): RawSqlFinding[] {
  const cfg = policy.rawSql;
  if (!cfg || cfg.enforce === "off") return [];
  const specs = compileSpecs(packs);
  const customMethods = new Set(cfg.methods);
  const customCalls = new Set(cfg.calls);
  if (!specs.length && !customMethods.size && !customCalls.size) return [];

  const enforce = cfg.enforce;
  const eligible = new Set(
    paths.filter(
      (f) => isEligibleMapSource(f) && !isAllowedByGlobs(f, cfg.allowIn),
    ),
  );
  const findings: RawSqlFinding[] = [];

  const exemptMethods = new Set(policy.exemptions?.methods ?? []);
  const exemptRepos = new Set(policy.exemptions?.repositories ?? []);
  const isExemptSite = (node: ts.Node): boolean => {
    if (!exemptMethods.size && !exemptRepos.size) return false;
    let cur: ts.Node | undefined = node.parent;
    let methodName: string | undefined;
    let className: string | undefined;
    while (cur) {
      if (!methodName) {
        if (ts.isMethodDeclaration(cur) && ts.isIdentifier(cur.name)) {
          methodName = cur.name.text;
        } else if (ts.isFunctionDeclaration(cur) && cur.name) {
          methodName = cur.name.text;
        } else if (
          (ts.isArrowFunction(cur) || ts.isFunctionExpression(cur)) &&
          ts.isVariableDeclaration(cur.parent) &&
          ts.isIdentifier(cur.parent.name)
        ) {
          methodName = cur.parent.name.text;
        }
      }
      if (!className && ts.isClassDeclaration(cur) && cur.name) {
        className = cur.name.text;
      }
      if (methodName && className) break;
      cur = cur.parent;
    }
    if (className && exemptRepos.has(className)) return true;
    if (methodName && exemptMethods.has(methodName)) return true;
    if (
      className &&
      methodName &&
      exemptMethods.has(`${className}.${methodName}`)
    )
      return true;
    return false;
  };

  const push = (node: ts.Node, callLabel: string, source: string) => {
    if (isExemptSite(node)) return;
    const p = place(node);
    const suggestions = suggestMethods(consumer, p.file, mapRecords);
    const hint = suggestions.length
      ? " Existing methods to reuse: " +
        suggestions
          .map(
            (s) =>
              `${s.container ? s.container + "." : ""}${s.name} (${s.file}:${s.line})`,
          )
          .join(", ") +
        "."
      : " Prefer reusing or extending an existing repository or service method.";
    findings.push({
      rule: "POLICY-RAW-SQL-001",
      enforce,
      consumer,
      file: p.file,
      line: p.line,
      call: callLabel,
      source,
      message:
        `Direct raw SQL call ${callLabel} is disallowed by .code-assist/policy.json.` +
        hint,
      suggestions,
    });
  };

  for (const sf of lang.sources) {
    const file = relative(sf);
    if (!eligible.has(file)) continue;
    walk(sf, (node) => {
      lang.tick();
      const template = ts.isTaggedTemplateExpression(node);
      if (!template && !ts.isCallExpression(node)) return;
      const callee = unbox(template ? node.tag : node.expression);
      const label = (name: string) =>
        name.replace(/\s+/g, " ") + (template ? "`...`" : "()");
      for (const spec of specs) {
        const named = matchesOriginName(
          lang,
          callee,
          spec,
          template ? spec.templates : spec.calls,
        );
        const method =
          named ??
          (isMethod(
            lang,
            callee,
            spec,
            template ? spec.templates : spec.methods,
          )
            ? callee.getText()
            : undefined);
        if (method) {
          push(node, label(method), spec.source);
          return;
        }
      }
      if (template) return;
      const method = access(lang, callee)?.name;
      if (
        method
          ? customMethods.has(method)
          : ts.isIdentifier(callee) && customCalls.has(callee.text)
      )
        push(node, label(callee.getText()), "policy");
    });
  }
  return findings;
}

export function diffRawSqlFindings(
  before: readonly RawSqlFinding[],
  after: readonly RawSqlFinding[],
): RawSqlFinding[] {
  const counts = new Map<string, number>();
  const key = (f: RawSqlFinding) =>
    JSON.stringify([f.consumer, f.file, f.call]);
  for (const f of before) counts.set(key(f), (counts.get(key(f)) ?? 0) + 1);
  const added: RawSqlFinding[] = [];
  for (const f of after) {
    const k = key(f);
    const n = counts.get(k) ?? 0;
    if (n > 0) counts.set(k, n - 1);
    else added.push(f);
  }
  return added;
}
