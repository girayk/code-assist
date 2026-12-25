import ts from "typescript";
import { Language, Place, relative, unbox, walk } from "./language";
import { moduleFile } from "./exports";

const failure = /^(toThrow\w*|throws?|rejects|rejected\w*|fails|failing)$/;
// Names can resolve differently in another program that shares the file.
function perLanguage<T>(create: (lang: Language, sf: ts.SourceFile) => T) {
  const known = new WeakMap<Language, Map<ts.SourceFile, T>>();
  return (lang: Language, sf: ts.SourceFile): T => {
    const files = known.get(lang) ?? new Map<ts.SourceFile, T>();
    known.set(lang, files);
    if (!files.has(sf)) files.set(sf, create(lang, sf));
    return files.get(sf)!;
  };
}
// expect(callback).toThrow(), expect(promise).rejects and assert.throws(callback)
function expectsError(call: ts.CallExpression): boolean {
  if (!call.arguments.length) return false;
  const names = ts.isPropertyAccessExpression(call.expression)
    ? [call.expression.name.text]
    : [];
  let n: ts.Node = call;
  while (
    (ts.isPropertyAccessExpression(n.parent) || ts.isCallExpression(n.parent)) &&
    n.parent.expression === n
  ) {
    n = n.parent;
    if (ts.isPropertyAccessExpression(n)) names.push(n.name.text);
  }
  return !names.includes("not") && names.some((name) => failure.test(name));
}
const checker = /^(expect|assert|should|t)$/;
// Whether a test checks the error itself: expect(error).toBeDefined()
function checksError(lang: Language, body: ts.Node, error: ts.Declaration) {
  let hit = false;
  walk(body, (n) => {
    lang.tick();
    if (hit || !ts.isIdentifier(n) || lang.declaration(n) !== error) return;
    let e: ts.Node = n;
    while (
      ts.isPropertyAccessExpression(e.parent) ||
      ts.isAsExpression(e.parent)
    )
      e = e.parent;
    const call = e.parent;
    if (!ts.isCallExpression(call) || e === call.expression) return;
    let root: ts.Expression = call.expression;
    const names: string[] = [];
    while (ts.isPropertyAccessExpression(root)) {
      names.push(root.name.text);
      root = unbox(root.expression);
    }
    if (!ts.isIdentifier(root) || !checker.test(root.text)) return;
    for (
      let up: ts.Node = call;
      (ts.isPropertyAccessExpression(up.parent) ||
        ts.isCallExpression(up.parent)) &&
      up.parent.expression === up;
    ) {
      up = up.parent;
      if (ts.isPropertyAccessExpression(up)) names.push(up.name.text);
    }
    const none = names.some((x) =>
      /^(toBeNull|toBeUndefined|toBeFalsy|toBeNil|ifError|null|undefined|isNull|isUndefined|isNotOk|notOk|falsy)$/.test(
        x,
      ),
    );
    hit = none === names.includes("not");
  });
  return hit;
}
// try { call() } catch (error) { expect(error)… } and call((error) => expect(error)…)
function handlesError(lang: Language, n: ts.Node): ts.Node | undefined {
  if (ts.isTryStatement(n)) {
    const { catchClause: c } = n;
    const d = c?.variableDeclaration;
    return c && d && checksError(lang, c.block, d) ? n.tryBlock : undefined;
  }
  if (!ts.isCallExpression(n)) return;
  const cb = n.arguments.at(-1);
  const fn = cb && unbox(cb);
  return fn &&
    (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) &&
    fn.parameters.length &&
    checksError(lang, fn.body, fn.parameters[0])
    ? n
    : undefined;
}
const expected = perLanguage((lang, sf) => {
  const found: [number, number][] = [];
  const line = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  walk(sf, (n) => {
    lang.tick();
    const range =
      ts.isCallExpression(n) && expectsError(n) ? n : handlesError(lang, n);
    if (range) found.push([line(range.getStart()), line(range.end)]);
  });
  return found;
});
// A test that expects the error passes because the code fails.
export function inExpectedError(lang: Language, site: Place): boolean {
  const sf = lang.sources.find((f) => relative(f) === site.file);
  return (
    !!sf &&
    expected(lang, sf).some(([from, to]) => from <= site.line && site.line <= to)
  );
}

type Replaced = { members: Set<string>; packages: Set<string> };
// spyOn(object, "member"), mock.method(object, "member") and mock("package")
const replacements = perLanguage((lang, sf): Replaced => {
  const found: Replaced = { members: new Set(), packages: new Set() };
  walk(sf, (n) => {
    lang.tick();
    if (!ts.isCallExpression(n) || !n.arguments.length) return;
    const [target, member] = n.arguments.map(unbox);
    const replaced = member && lang.value(member);
    if (ts.isStringLiteralLike(target)) {
      if (/mock/i.test(n.expression.getText())) found.packages.add(target.text);
    } else if (typeof replaced === "string") {
      found.members.add(replaced);
      const origin =
        ts.isPropertyAccessExpression(target) &&
        target.name.text === "prototype" &&
        lang.origin(target.expression);
      // Other parts of the package call the replaced member. Object.defineProperty
      // can add a new one, which they do not call.
      if (origin && !/^Object\b/.test(n.expression.getText()))
        found.packages.add(origin.slice(0, origin.lastIndexOf("#")));
    }
  });
  return found;
});
// A test runs its own code instead of the checked one.
export function replacedInTest(
  lang: Language,
  site: Place,
  packages: readonly string[],
): boolean {
  const sf = lang.sources.find((f) => relative(f) === site.file);
  if (!sf) return false;
  const found = replacements(lang, sf);
  const { members } = found;
  if (packages.some((name) => found.packages.has(name))) return true;
  if (!members.size) return false;
  const line = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  let hit = false;
  walk(sf, (n) => {
    const name =
      ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)
        ? n.expression.name
        : ts.isMethodDeclaration(n)
          ? n.name
          : undefined;
    // A decorator above a method belongs to the method.
    hit ||=
      !!name &&
      members.has(name.getText()) &&
      line(n.getStart()) <= site.line &&
      site.line <= line(name.end);
  });
  return hit;
}

const moduleObject = (lang: Language, e: ts.Expression) =>
  !!lang.origin(e)?.endsWith("#default") ||
  !!lang.valueSymbol(e)?.declarations?.some(ts.isNamespaceImport);

function isVersion(lang: Language, e: ts.Expression): boolean {
  if (lang.origin(e)?.endsWith("#version")) return true;
  if (ts.isPropertyAccessExpression(e))
    return e.name.text === "version" && moduleObject(lang, unbox(e.expression));
  const d = lang.declaration(e);
  return (
    !!d &&
    ts.isBindingElement(d) &&
    (d.propertyName ?? d.name).getText() === "version" &&
    ts.isVariableDeclaration(d.parent.parent) &&
    !!d.parent.parent.initializer &&
    moduleObject(lang, unbox(d.parent.parent.initializer))
  );
}

function sameReference(
  lang: Language,
  left: ts.Expression,
  right: ts.Expression,
): boolean {
  const a = unbox(left),
    b = unbox(right);
  const origin = lang.origin(a);
  if (origin && origin === lang.origin(b)) return true;
  if (ts.isPropertyAccessExpression(a) && ts.isPropertyAccessExpression(b))
    return (
      a.name.text === b.name.text &&
      sameReference(lang, a.expression, b.expression)
    );
  if (ts.isIdentifier(a) && ts.isIdentifier(b)) {
    const symbol = lang.valueSymbol(a);
    return !!symbol && symbol === lang.valueSymbol(b);
  }
  return a.kind === b.kind && a.getText() === b.getText();
}

// Whether a condition reads a package version or tests the removed API itself.
function testsCompatibility(
  lang: Language,
  condition: ts.Node,
  apis: readonly ts.Expression[],
): boolean {
  const seen = new Set<ts.Node>();
  const visit = (n: ts.Node): boolean => {
    lang.tick();
    if (
      ts.isFunctionLike(n) ||
      ts.isClassLike(n) ||
      ts.isObjectLiteralExpression(n)
    )
      return false;
    if (ts.isIdentifier(n) || ts.isPropertyAccessExpression(n)) {
      if (isVersion(lang, n)) return true;
      // Calling the API or reading another member does not test whether it exists.
      const used =
        (ts.isCallExpression(n.parent) ||
          ts.isPropertyAccessExpression(n.parent)) &&
        n.parent.expression === n;
      if (!used && apis.some((api) => sameReference(lang, n, api))) return true;
    }
    if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind === ts.SyntaxKind.InKeyword
    ) {
      const key = unbox(n.left);
      return apis.some(
        (api) =>
          ts.isStringLiteralLike(key) &&
          ts.isPropertyAccessExpression(api) &&
          api.name.text === key.text &&
          sameReference(lang, n.right, api.expression),
      );
    }
    if (ts.isIdentifier(n)) {
      let d = lang.declaration(n);
      while (d && ts.isBindingElement(d)) d = d.parent.parent;
      if (
        d &&
        ts.isVariableDeclaration(d) &&
        d.initializer &&
        d.parent.flags & ts.NodeFlags.Const &&
        !seen.has(d)
      ) {
        seen.add(d);
        if (visit(d.initializer)) return true;
      }
    }
    return !!ts.forEachChild(n, visit);
  };
  return visit(condition);
}

// The compiler drops an import whose names appear only in types. Undefined when
// only decorator metadata needs a name, because some compilers do not emit it.
// `only` asks for one name of the import.
export function usedAsValue(
  lang: Language,
  node: ts.ImportDeclaration,
  only?: ts.ImportSpecifier,
): boolean | undefined {
  const clause = node.importClause!;
  const bindings = clause.namedBindings;
  const names = (
    only
      ? [only]
      : [
          clause,
          ...(!bindings
            ? []
            : ts.isNamespaceImport(bindings)
              ? [bindings]
              : bindings.elements.filter((x) => !x.isTypeOnly)),
        ]
  ).flatMap((x) => (x.name ? [x.name] : []));
  const whole =
    !only && (clause.name ?? (bindings && ts.isNamespaceImport(bindings)));
  const symbols = new Set(
    names.map((x) => lang.checker.getSymbolAtLocation(x)),
  );
  let used = false,
    metadata = false;
  walk(node.getSourceFile(), (n) => {
    lang.tick();
    // Markup can need a default or namespace import that it does not name.
    if (whole && (ts.isJsxOpeningLikeElement(n) || ts.isJsxFragment(n)))
      used = true;
    if (used || !ts.isIdentifier(n) || !names.some((x) => x.text === n.text))
      return;
    if (names.includes(n) || ts.isImportSpecifier(n.parent)) return;
    if (ts.isExportSpecifier(n.parent)) {
      used ||= !n.parent.isTypeOnly && !n.parent.parent.parent.isTypeOnly;
      return;
    }
    if (!symbols.has(lang.valueSymbol(n))) return;
    let e: ts.Node = n;
    while (ts.isQualifiedName(e.parent)) e = e.parent;
    if (!ts.isPartOfTypeNode(e) && !ts.isTypeQueryNode(e.parent)) used = true;
    // Decorator metadata reads the classes that annotate parameters and fields.
    if (lang.metadata)
      for (let p: ts.Node = e; !ts.isSourceFile(p); p = p.parent)
        metadata ||= ts.canHaveDecorators(p) && !!ts.getDecorators(p)?.length;
  });
  return used || (metadata ? undefined : false);
}

// Every name that a property of the file can give an alias. Read once per file:
// a large project asks for each of its package imports.
const aliasNames = perLanguage((lang, sf) => {
  const names = new Set<string>();
  walk(sf, (n) => {
    lang.tick();
    if (!ts.isPropertyAssignment(n)) return;
    const value = unbox(n.initializer);
    if (ts.isStringLiteralLike(n.name)) names.add(n.name.text);
    if (n.name.getText() === "find" && ts.isStringLiteralLike(value))
      names.add(value.text);
  });
  return names;
});

// A path alias of the project can lead to another file than the package.
export function redirectedImport(lang: Language, node: ts.Node): boolean {
  const spec =
    ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
      ? node.moduleSpecifier
      : ts.isCallExpression(node)
        ? unbox(node.arguments[0])
        : undefined;
  if (!spec || !ts.isStringLiteralLike(spec)) return false;
  if (moduleFile(lang, spec) || lang.mapped(spec.text)) return true;
  // { alias: { "package/file": "./file" } } or { find: "package/file" }
  return lang.sources.some(
    (sf) => sf.text.includes(spec.text) && aliasNames(lang, sf).has(spec.text),
  );
}

// The compiler removes these statements, so nothing is loaded.
export function typeOnlyImport(
  lang: Language,
  node: ts.Node,
): boolean | undefined {
  const names = (list: ts.NodeArray<ts.ImportSpecifier | ts.ExportSpecifier>) =>
    list.length > 0 && list.every((x) => x.isTypeOnly);
  if (ts.isExportDeclaration(node))
    return (
      node.isTypeOnly ||
      (!!node.exportClause &&
        ts.isNamedExports(node.exportClause) &&
        names(node.exportClause.elements))
    );
  if (!ts.isImportDeclaration(node) || !node.importClause) return false;
  const clause = node.importClause;
  if (
    clause.isTypeOnly ||
    (!clause.name &&
      !!clause.namedBindings &&
      ts.isNamedImports(clause.namedBindings) &&
      names(clause.namedBindings.elements))
  )
    return true;
  if (
    lang.keepsImports === true ||
    !/\.[cm]?tsx?$/.test(node.getSourceFile().fileName)
  )
    return false;
  const used = usedAsValue(lang, node);
  if (used) return false;
  return lang.keepsImports === false && used === false ? true : undefined;
}

function exits(st: ts.Statement | undefined): boolean {
  if (st && ts.isBlock(st)) return exits(st.statements.at(-1));
  return (
    !!st &&
    (ts.isReturnStatement(st) ||
      ts.isThrowStatement(st) ||
      ts.isContinueStatement(st) ||
      ts.isBreakStatement(st))
  );
}

// Code that supports several releases reaches a node only behind a check. An
// API that is passed in may be tested directly. Otherwise only a version counts.
// A supplied object can be another one, so any test of that object counts too.
export function compatibilityGuarded(
  lang: Language,
  node: ts.Node,
  api?: ts.Expression,
  supplied?: ts.Expression,
  // How many objects between the checked instance and the member are in doubt.
  parents = 0,
): boolean {
  const apis = api ? [unbox(api)] : [];
  for (let e = apis[0]; parents > 0 && e; parents--) {
    if (!ts.isPropertyAccessExpression(e)) break;
    e = unbox(e.expression);
    apis.push(e);
  }
  // A removed export takes all its members along.
  for (let e = apis[0]; e && ts.isPropertyAccessExpression(e); ) {
    e = unbox(e.expression);
    if (
      ts.isPropertyAccessExpression(e)
        ? moduleObject(lang, unbox(e.expression))
        : lang.origin(e) && !moduleObject(lang, e)
    )
      apis.push(e);
  }
  for (let e = supplied, i = 0; e && i < 16; i++) {
    const x: ts.Expression = unbox(e);
    apis.push(x);
    const d = ts.isIdentifier(x) ? lang.declaration(x) : undefined;
    e =
      ts.isPropertyAccessExpression(x) || ts.isCallExpression(x)
        ? x.expression
        : d && ts.isVariableDeclaration(d)
          ? d.initializer
          : undefined;
  }
  const tests = (condition: ts.Node) =>
    testsCompatibility(lang, condition, apis);
  for (let cur = node; !ts.isSourceFile(cur); cur = cur.parent) {
    const p = cur.parent;
    if (
      (ts.isIfStatement(p) && cur !== p.expression && tests(p.expression)) ||
      (ts.isConditionalExpression(p) &&
        cur !== p.condition &&
        tests(p.condition)) ||
      (ts.isBinaryExpression(p) &&
        cur === p.right &&
        (p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
          p.operatorToken.kind === ts.SyntaxKind.BarBarToken) &&
        tests(p.left)) ||
      (ts.isCaseOrDefaultClause(p) &&
        [p.parent.parent, ...p.parent.clauses.filter(ts.isCaseClause)].some(
          (x) => tests(x.expression),
        )) ||
      // A test wrapper such as skipIf(condition)(name, callback).
      (ts.isCallExpression(p) &&
        ts.isFunctionLike(cur) &&
        cur !== p.expression &&
        tests(p.expression))
    )
      return true;
    if (
      (ts.isBlock(p) ||
        ts.isSourceFile(p) ||
        ts.isModuleBlock(p) ||
        ts.isCaseOrDefaultClause(p)) &&
      p.statements.some(
        (st) =>
          st.end <= cur.pos &&
          ts.isIfStatement(st) &&
          (exits(st.thenStatement) || exits(st.elseStatement)) &&
          tests(st.expression),
      )
    )
      return true;
  }
  return false;
}
