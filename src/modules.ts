import { satisfies } from "semver";
import ts from "typescript";
import {
  Language,
  Place,
  place,
  relative,
  unbox,
  Fields,
  virtual,
} from "./language";
import { Context } from "./model";
import { FileMap } from "./pack";
import { prologue } from "./sites";
import { moduleFile, runtimeExports } from "./exports";
import { evaluateCandidates } from "./coverage";
type Exports = ReturnType<typeof runtimeExports>;
type Shape = "async" | "sync" | "value" | "unknown";
const marked = (sf: ts.SourceFile, directive: string) =>
  prologue(sf.statements).some((x) => x.text === directive);
function shape(decl: ts.Declaration): Shape {
  let node: ts.Node = decl;
  if (ts.isVariableDeclaration(node)) {
    if (!node.initializer || !(node.parent.flags & ts.NodeFlags.Const))
      return "unknown";
    node = unbox(node.initializer);
  } else if (ts.isExportAssignment(node)) node = unbox(node.expression);
  if (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node)
  ) {
    if (!node.body || node.asteriskToken) return "unknown";
    return node.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
      ? "async"
      : "sync";
  }
  if (
    ts.isStringLiteralLike(node) ||
    ts.isNumericLiteral(node) ||
    ts.isObjectLiteralExpression(node) ||
    ts.isArrayLiteralExpression(node) ||
    [
      ts.SyntaxKind.TrueKeyword,
      ts.SyntaxKind.FalseKeyword,
      ts.SyntaxKind.NullKeyword,
    ].includes(node.kind)
  )
    return "value";
  return "unknown";
}
// Build tools look for the function keyword in the syntax. Parentheses, a type
// assertion or a separate export can hide a plain function from them.
function hiddenFunction(decl: ts.Declaration, list: boolean): boolean {
  if (ts.isExportAssignment(decl)) return false;
  if (
    ts.isVariableDeclaration(decl) &&
    decl.initializer &&
    unbox(decl.initializer) !== decl.initializer
  )
    return true;
  const st = ts.isVariableDeclaration(decl) ? decl.parent.parent : decl;
  return (
    !list &&
    !(
      ts.canHaveModifiers(st) &&
      ts.getModifiers(st)?.some((x) => x.kind === ts.SyntaxKind.ExportKeyword)
    )
  );
}
export function boundaries(
  c: Context,
  sf: ts.SourceFile,
  role: string,
  info: Exports,
  checks: FileMap["boundaries"],
) {
  const planned: {
    check: NonNullable<FileMap["boundaries"]>[number];
    name: string;
    key: string;
  }[] = [];
  for (const [index, check] of (checks ?? []).entries()) {
    if (!check.roles.includes(role)) continue;
    const names = check.mode === "requires" ? [check.name] : check.names;
    for (const name of names) {
      const key = JSON.stringify([relative(sf), role, index, name]);
      planned.push({ check, name, key });
      c.plan.expect(key, [check.rule]);
    }
  }
  const candidates = planned.map(({ check, name, key }) => () => {
    const scoped = c.candidate(key);
    const site = info.values.get(name) ?? place(sf);
    const directive = marked(sf, check.directive);
    const affected = check.mode === "requires" ? !directive : directive;
    if (!affected) {
      scoped.inapplicable(check.rule, site);
      return;
    }
    const where = info.values.get(name);
    const target = info.targets.get(name);
    const local = target?.getSourceFile() === sf;
    const resolved = target && shape(target);
    const validBoundary =
      target && marked(target.getSourceFile(), check.directive);
    // A wrapper or an intermediate barrel may install a client boundary.
    // Only a direct local function proves the missing directive here.
    const unsure =
      check.mode === "requires"
        ? !validBoundary &&
          (!local || !(resolved === "async" || resolved === "sync"))
        : !where && info.opaque;
    if (unsure)
      scoped.gap("Unresolved boundary export " + name, where ?? place(sf), [
        check.rule.id,
      ]);
    const violation =
      !!where && !unsure && (check.mode === "excludes" || !validBoundary);
    scoped.check(
      check.rule,
      JSON.stringify([relative(sf), role, name]),
      where ?? place(sf),
      violation,
      check.mode === "requires"
        ? role + " requires " + check.directive
        : name + " conflicts with " + check.directive,
      target && !local ? [place(target)] : [],
    );
  });
  evaluateCandidates(candidates);
}

// Keep only imports with runtime use and explicit value re-exports. Type
// references, unused imports and erased re-exports do not create a path.
function imports(lang: Language, sf: ts.SourceFile) {
  const read = new Set<ts.Symbol>();
  // Read by code that no bundler removes.
  const kept = new Set<ts.Symbol>();
  const exported = new Set<ts.Symbol>();
  const result: {
    target?: ts.SourceFile;
    site: Place;
    dynamic?: boolean;
    conditional?: boolean;
    guarded?: boolean;
    // The exports that the code of this file certainly reads by name.
    names?: string[];
  }[] = [];
  // Keep unresolved relative script edges visible. Bare external packages
  // and explicit assets cannot supply local script contracts.
  const unresolved = (spec: ts.Expression) =>
    !ts.isStringLiteralLike(spec) ||
    (/^\.\.?\//.test(spec.text) &&
      (!/\.[^/]+$/.test(spec.text) ||
        /\.([cm]?[jt]s|[jt]sx)$/.test(spec.text)));
  function edge(
    spec: ts.Expression,
    site: Place,
    dynamic = false,
    conditional = false,
    guarded = false,
    names?: string[],
  ) {
    const target = moduleFile(lang, spec);
    if (target || unresolved(spec))
      result.push({ site, target, dynamic, conditional, guarded, names });
  }
  function direct(n: ts.Node): boolean {
    let current = n;
    for (;;) {
      const parent = current.parent;
      if (!parent) return false;
      if (ts.isSourceFile(parent)) return true;
      if (ts.isFunctionLike(parent)) {
        if (
          !(
            ts.isFunctionDeclaration(parent) ||
            ts.isFunctionExpression(parent) ||
            ts.isArrowFunction(parent)
          ) ||
          parent.asteriskToken
        )
          return false;
        if (ts.isExportAssignment(parent.parent)) return true;
        const st = ts.isVariableDeclaration(parent.parent)
          ? parent.parent.parent.parent
          : parent;
        return (
          ts.isSourceFile(st.parent) &&
          ts.canHaveModifiers(st) &&
          !!ts
            .getModifiers(st)
            ?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
        );
      }
      if (ts.isBlock(parent)) {
        if (!ts.isFunctionLike(parent.parent)) return false;
        for (const st of parent.statements) {
          if (st === current) break;
          if (!ts.isVariableStatement(st) && !ts.isExpressionStatement(st))
            return false;
        }
      } else if (
        !ts.isAwaitExpression(parent) &&
        !ts.isParenthesizedExpression(parent) &&
        !ts.isVariableDeclaration(parent) &&
        !ts.isVariableDeclarationList(parent) &&
        !ts.isVariableStatement(parent) &&
        !ts.isExpressionStatement(parent) &&
        !ts.isReturnStatement(parent) &&
        !ts.isPropertyAccessExpression(parent) &&
        !(ts.isCallExpression(parent) && parent.expression === current)
      )
        return false;
      current = parent;
    }
  }
  const scan = (n: ts.Node) => {
    lang.tick();
    if (
      ts.isTypeNode(n) ||
      ts.isImportDeclaration(n) ||
      ts.isInterfaceDeclaration(n) ||
      ts.isTypeAliasDeclaration(n)
    )
      return;
    if (
      (ts.isExportDeclaration(n) && n.isTypeOnly) ||
      (ts.isExportSpecifier(n) && n.isTypeOnly)
    )
      return;
    if (
      ts.isCallExpression(n) &&
      n.expression.kind === ts.SyntaxKind.ImportKeyword &&
      n.arguments.length
    ) {
      edge(n.arguments[0], place(n), true, !direct(n), guarded(n));
    }
    if (ts.isExportSpecifier(n) && !n.parent.parent.moduleSpecifier) {
      const target = lang.checker.getExportSpecifierLocalTargetSymbol(n);
      if (target) exported.add(target);
    }
    if (ts.isIdentifier(n)) {
      const sym = ts.isShorthandPropertyAssignment(n.parent)
        ? lang.checker.getShorthandAssignmentValueSymbol(n.parent)
        : lang.checker.getSymbolAtLocation(n);
      if (sym) {
        read.add(sym);
        // Only the names of imports count below.
        if (
          sym.flags & ts.SymbolFlags.Alias &&
          !kept.has(sym) &&
          !removable(lang, n)
        )
          kept.add(sym);
      }
    }
    ts.forEachChild(n, scan);
  };
  scan(sf);
  const live = (name: ts.Identifier) => {
    const symbol = lang.checker.getSymbolAtLocation(name);
    return !!symbol && (read.has(symbol) || exported.has(symbol));
  };
  const reads = (name: ts.Identifier) =>
    kept.has(lang.checker.getSymbolAtLocation(name)!);

  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) && !ts.isExportDeclaration(st)) continue;
    if (!st.moduleSpecifier) continue;
    const names: string[] = [];
    if (ts.isImportDeclaration(st)) {
      const clause = st.importClause;
      if (clause?.isTypeOnly) continue;
      if (clause) {
        const bindings = clause.namedBindings;
        const active =
          (clause.name && live(clause.name)) ||
          (bindings &&
            (ts.isNamespaceImport(bindings)
              ? live(bindings.name)
              : bindings.elements.some((e) => !e.isTypeOnly && live(e.name))));
        if (!active) continue;
        if (clause.name && reads(clause.name)) names.push("default");
        if (bindings && ts.isNamedImports(bindings))
          for (const e of bindings.elements)
            if (!e.isTypeOnly && reads(e.name))
              names.push((e.propertyName ?? e.name).text);
      }
    } else if (
      st.isTypeOnly ||
      (st.exportClause &&
        ts.isNamedExports(st.exportClause) &&
        st.exportClause.elements.every((e) => e.isTypeOnly))
    )
      continue;
    edge(st.moduleSpecifier, place(st), false, false, false, names);
  }
  return result;
}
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
type Contract = NonNullable<FileMap["graph"]>["contracts"][number];
function inspect(
  c: Context,
  lang: Language,
  sf: ts.SourceFile,
  spec: Contract,
  info: Exports,
  settings: Fields | undefined,
  release: string,
  candidates?: GraphCandidate[],
) {
  const enabled = spec.enabledBy ? settings?.read(spec.enabledBy) : true;
  if (enabled === false || enabled === undefined) {
    for (const item of candidates ?? [])
      c.candidate(item.key).inapplicable(spec.rule, item.site);
    return;
  }
  const gap = (p: Place) =>
    c.gap("Unresolved " + spec.directive + " contract", p, [spec.rule.id]);
  const check = (
    candidate: string,
    name: string,
    p: Place,
    result: Shape,
    extra: Place[] = [],
  ) => {
    const scoped = c.candidate(candidate);
    const unknown = enabled !== true || result === "unknown";
    if (unknown)
      scoped.gap("Unresolved " + spec.directive + " contract", p, [
        spec.rule.id,
      ]);
    const invalid =
      result === "sync" ||
      (result === "value" && spec.expect === "asyncExports");
    scoped.check(
      spec.rule,
      JSON.stringify([relative(sf), spec.directive, name]),
      p,
      !unknown && invalid,
      name + " violates " + spec.directive,
      extra,
    );
  };
  const module = marked(sf, spec.directive);
  const covered = new Set<ts.Node>();
  if (module) {
    if (info.opaque) gap(place(sf));
    for (const [name, declaration] of info.targets) {
      const where = info.values.get(name)!;
      const local = declaration.getSourceFile() === sf;
      const found = info.opaque && !local ? "unknown" : shape(declaration);
      const kind =
        found === "sync" &&
        local &&
        spec.expect === "asyncExports" &&
        hiddenFunction(
          declaration,
          !!spec.exportList && satisfies(release, spec.exportList),
        )
          ? "unknown"
          : found;
      const target =
        ts.isVariableDeclaration(declaration) && declaration.initializer
          ? unbox(declaration.initializer)
          : declaration;
      covered.add(target);
      c.observe(
        where,
        "export",
        name,
        kind,
        spec.directive,
        local ? [] : [place(declaration)],
        { origin: relative(declaration) },
      );
      const candidate = candidates?.find(
        (x) => x.kind === "export" && x.name === name,
      );
      if (candidate)
        check(
          candidate.key,
          name,
          where,
          kind,
          local ? [] : [place(declaration)],
        );
    }
  } else {
    for (const item of candidates ?? [])
      if (item.kind === "export")
        c.candidate(item.key).inapplicable(spec.rule, item.site);
  }
  if (!spec.inline) {
    for (const item of candidates ?? [])
      if (item.kind === "inline")
        c.candidate(item.key).inapplicable(spec.rule, item.site);
    return;
  }
  lang.syntax(sf).bodies.forEach((n) => {
    lang.tick();
    if (
      !ts.isFunctionLike(n.parent) ||
      !("body" in n.parent) ||
      n.parent.body !== n ||
      covered.has(n.parent)
    )
      return;
    const marker = prologue(n.statements).find(
      (x) => x.text === spec.directive,
    );
    if (!marker) return;
    const fn = n.parent;
    const owner =
      fn.name?.getText() ??
      (ts.isVariableDeclaration(fn.parent)
        ? fn.parent.name.getText()
        : "anonymous");
    const async =
      ts.canHaveModifiers(fn) &&
      ts.getModifiers(fn)?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
    const item = candidates?.find((x) => x.kind === "inline" && x.node === fn);
    if (item)
      check(
        item.key,
        "function " + owner,
        place(marker),
        async ? "async" : "sync",
      );
  });
  for (const item of candidates ?? [])
    if (item.kind === "inline" && !item.node)
      c.candidate(item.key).inapplicable(spec.rule, item.site);
}

type GraphCandidate = {
  key: string;
  kind: "export" | "inline";
  name?: string;
  site: Place;
  node?: ts.FunctionLikeDeclaration;
};

function graphCandidates(
  lang: Language,
  sf: ts.SourceFile,
  spec: Contract,
  info: Exports,
): GraphCandidate[] {
  const module = marked(sf, spec.directive);
  const covered = new Set<ts.Node>();
  if (module)
    for (const declaration of info.targets.values()) {
      const target =
        ts.isVariableDeclaration(declaration) && declaration.initializer
          ? unbox(declaration.initializer)
          : declaration;
      covered.add(target);
    }
  const out: GraphCandidate[] = [...info.values].map(([name, site]) => ({
    key: JSON.stringify([relative(sf), spec.directive, "export", name]),
    kind: "export",
    name,
    site,
  }));
  if (spec.inline)
    lang.syntax(sf).bodies.forEach((n) => {
      lang.tick();
      if (
        !ts.isFunctionLike(n.parent) ||
        !("body" in n.parent) ||
        n.parent.body !== n ||
        covered.has(n.parent)
      )
        return;
      const marker = prologue(n.statements).find(
        (x) => x.text === spec.directive,
      );
      if (marker)
        out.push({
          key: JSON.stringify([
            relative(sf),
            spec.directive,
            "inline",
            n.parent.getStart(sf),
          ]),
          kind: "inline",
          site: place(marker),
          node: n.parent as ts.FunctionLikeDeclaration,
        });
    });
  return out;
}
export function inspectGraph(
  c: Context,
  lang: Language,
  seeds: Set<ts.SourceFile>,
  paths: Set<string>,
  graph: NonNullable<FileMap["graph"]>,
  settings: Fields | undefined,
  release: string,
) {
  const queue = new Set(seeds);
  const possible = new Set<ts.SourceFile>();
  const enumerated = new Map<
    ts.SourceFile,
    { info: Exports; checks: Map<Contract, GraphCandidate[]> }
  >();
  const candidates: (() => void)[] = [];
  for (const file of paths) {
    const sf = lang.program.getSourceFile(virtual(file));
    if (!sf) continue;
    const info = runtimeExports(lang, sf);
    const checks = new Map<Contract, GraphCandidate[]>();
    for (const spec of graph.contracts) {
      const found = graphCandidates(lang, sf, spec, info);
      checks.set(spec, found);
      for (const item of found) {
        c.plan.expect(item.key, [spec.rule]);
        candidates.push(() => {
          if (!queue.has(sf)) {
            const scoped = c.candidate(item.key);
            if (possible.has(sf)) {
              scoped.gap("Conditional module reachability", item.site, [
                spec.rule.id,
              ]);
              scoped.check(
                spec.rule,
                item.name ?? item.key,
                item.site,
                false,
                "Unresolved " + spec.directive + " contract",
              );
            } else scoped.inapplicable(spec.rule, item.site);
          }
        });
      }
    }
    enumerated.set(sf, { info, checks });
  }
  for (const sf of queue) {
    lang.tick();
    const data = enumerated.get(sf);
    if (!data) continue;
    const { info, checks } = data;
    for (const spec of graph.contracts)
      inspect(
        c.partition(relative(sf)),
        lang,
        sf,
        spec,
        info,
        settings,
        release,
        checks.get(spec),
      );
    for (const { target, site, dynamic, conditional } of imports(lang, sf)) {
      if (!target || !paths.has(relative(target))) {
        c.gap(
          "Unresolved local module edge",
          site,
          graph.contracts.map((x) => x.rule.id),
        );
        continue;
      }
      c.observe(
        site,
        "import",
        relative(target),
        conditional ? "conditional" : dynamic ? "dynamic" : "static",
        undefined,
        [place(target)],
      );
      if (!conditional) queue.add(target);
      else possible.add(target);
    }
  }
  // Process possible paths only after all definite paths, so a conditional
  // edge can never weaken an independently reached module.
  for (const sf of possible) {
    lang.tick();
    if (queue.has(sf)) continue;
    c.partition(relative(sf)).gap(
      "Conditional module reachability",
      place(sf),
      graph.contracts.map((x) => x.rule.id),
    );
    for (const { target } of imports(lang, sf))
      if (target && paths.has(relative(target))) possible.add(target);
  }
  evaluateCandidates(candidates);
}

// The file that defines an export, through the barrels that pass it on. Nothing
// when a barrel stands for it in a way that does not tell, or has a directive.
function definition(
  lang: Language,
  barrel: ts.SourceFile,
  name: string,
  client: (sf: ts.SourceFile) => boolean,
): ts.SourceFile | undefined {
  let sf: ts.SourceFile | undefined = barrel;
  for (let depth = 0; sf && !client(sf) && depth < 32; depth++) {
    lang.tick();
    const module = lang.checker.getSymbolAtLocation(sf);
    let d: ts.Declaration | undefined =
      module &&
      lang.checker.tryGetMemberInModuleExports(name, module)?.declarations?.[0];
    if (d && ts.isExportSpecifier(d) && !d.parent.parent.moduleSpecifier)
      d =
        lang.checker.getExportSpecifierLocalTargetSymbol(d)?.declarations?.[0];
    if (!d || d.getSourceFile() !== sf) return;
    if (ts.isNamespaceImport(d)) return;
    let from: ts.Expression | undefined;
    if (ts.isImportClause(d)) {
      from = d.parent.moduleSpecifier;
      name = "default";
    } else if (ts.isExportSpecifier(d) || ts.isImportSpecifier(d)) {
      from = ts.isExportSpecifier(d)
        ? d.parent.parent.moduleSpecifier
        : d.parent.parent.parent.moduleSpecifier;
      name = (d.propertyName ?? d.name).text;
    } else return sf;
    sf = from && moduleFile(lang, from);
  }
}
// The local modules that the build puts on the server together with an entry:
// everything it imports, until a module with one of the stop directives. The
// value tells whether the build certainly contains the module.
export function serverModules(
  lang: Language,
  seeds: Iterable<ts.SourceFile>,
  paths: ReadonlySet<string>,
  stop: readonly string[],
): Map<ts.SourceFile, boolean> {
  const client = (sf: ts.SourceFile) => stop.some((x) => marked(sf, x));
  const certain = new Set([...seeds].filter((sf) => !client(sf)));
  const possible = new Set<ts.SourceFile>();
  const local = (sf: ts.SourceFile | undefined): sf is ts.SourceFile =>
    !!sf && paths.has(relative(sf)) && !client(sf);
  for (const sf of certain)
    for (const { target, guarded, names } of imports(lang, sf)) {
      if (!local(target)) continue;
      if (!guarded && !lang.prunable(target)) {
        certain.add(target);
        continue;
      }
      possible.add(target);
      if (guarded) continue;
      for (const name of names ?? []) {
        const file = definition(lang, target, name, client);
        if (local(file)) certain.add(file);
      }
    }
  for (const sf of possible)
    if (!certain.has(sf))
      for (const { target } of imports(lang, sf))
        if (local(target)) possible.add(target);
  return new Map([
    ...[...possible].map((sf) => [sf, false] as const),
    ...[...certain].map((sf) => [sf, true] as const),
  ]);
}
