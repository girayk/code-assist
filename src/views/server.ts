import ts from "typescript";
import { callable } from "../flows";
import { usedAsValue } from "../guards";
import { Language, Place, place, relative, unbox } from "../language";
import { Context } from "../model";
import { FileMap } from "../pack";
import { prologue } from "../sites";

type View = NonNullable<FileMap["views"]>;

// Named imports of the listed exports that the compiled file still contains.
function importedNames(
  lang: Language,
  sf: ts.SourceFile,
  origins: { from: string; name: string }[],
) {
  return sf.statements.flatMap((st) => {
    if (!ts.isImportDeclaration(st) || st.importClause?.isTypeOnly) return [];
    const from = (st.moduleSpecifier as ts.StringLiteral).text;
    const bindings = st.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) return [];
    return bindings.elements.filter(
      (x) =>
        !x.isTypeOnly &&
        origins.some(
          (o) => o.from === from && o.name === (x.propertyName ?? x.name).text,
        ) &&
        !lang.mapped(from) &&
        usedAsValue(lang, st, x),
    );
  });
}

type Exclude = NonNullable<View["excludeCall"]>;
type Report = (name: string, at: Place, certain: boolean) => void;
// The refused export that an expression names.
function refused(lang: Language, spec: Exclude, expr: ts.Expression) {
  const listed = [spec.origin, ...(spec.imports ?? [])];
  const find = (origin: string | undefined) =>
    listed.find((o) => origin === o.from + "#" + o.name)?.name;
  // A module object: a namespace, require(), or a default import of a module
  // whose default export is the module itself.
  const member = (object: ts.Expression, name: string) => {
    const e = unbox(object);
    const whole = (spec.defaults ?? []).find(
      (from) => lang.origin(e) === from + "#default",
    );
    if (whole) return find(whole + "#" + name);
    const d = ts.isIdentifier(e)
      ? lang.valueSymbol(e)?.declarations?.[0]
      : undefined;
    return d && ts.isNamespaceImport(d) && !d.parent.isTypeOnly
      ? find(
          (d.parent.parent.moduleSpecifier as ts.StringLiteral).text +
            "#" +
            name,
        )
      : undefined;
  };
  const target = unbox(expr);
  const direct = find(lang.origin(target));
  if (direct) return direct;
  if (ts.isPropertyAccessExpression(target))
    return member(target.expression, target.name.text);
  const d = ts.isIdentifier(target) ? lang.declaration(target) : undefined;
  const key = d && ts.isBindingElement(d) && (d.propertyName ?? d.name);
  return key &&
    ts.isIdentifier(key) &&
    ts.isObjectBindingPattern(d.parent) &&
    ts.isVariableDeclaration(d.parent.parent) &&
    d.parent.parent.parent.flags & ts.NodeFlags.Const &&
    d.parent.parent.initializer
    ? member(d.parent.parent.initializer, key.text)
    : undefined;
}
// A call that some bundlers remove, because nothing uses its result. A result
// that the function only returns does not count as used.
function dropped(lang: Language, spec: Exclude, call: ts.CallExpression) {
  const target = unbox(call.expression);
  let at: ts.Node = call;
  while (ts.isExpression(at.parent) && unbox(at.parent) === call)
    at = at.parent;
  if (
    !(
      ts.isExpressionStatement(at.parent) ||
      ts.isReturnStatement(at.parent) ||
      ts.isArrowFunction(at.parent)
    ) ||
    !ts.isPropertyAccessExpression(target)
  )
    return false;
  const name = refused(lang, spec, target);
  const whole = (spec.defaults ?? []).some(
    (from) => lang.origin(unbox(target.expression)) === from + "#default",
  );
  return !!spec.dropped?.[whole ? "default" : "namespace"]?.includes(
    name ?? "",
  );
}
type Ends = (n: ts.Node) => boolean;
// Whether a statement can end its function: with return, throw, or a call that
// never returns, directly or in a local function.
export function ending(lang: Language, spec: Exclude | undefined): Ends {
  const names = new Set(spec?.noReturn?.map((o) => o.from + "#" + o.name));
  const known = new Map<ts.Node, boolean>();
  const stops = (call: ts.CallExpression): boolean => {
    if (!names.size) return false;
    lang.tick();
    if (names.has(lang.origin(call.expression) ?? "")) return true;
    const fn = callable(lang, lang.declaration(unbox(call.expression)));
    if (!fn?.body) return false;
    if (!known.has(fn)) {
      known.set(fn, false);
      known.set(fn, contains(fn.body));
    }
    return known.get(fn)!;
  };
  const contains = (n: ts.Node): boolean =>
    (ts.isCallExpression(n) && stops(n)) ||
    (!ts.isFunctionLike(n) && !!ts.forEachChild(n, contains));
  return (n) => leaves(n) || (names.size > 0 && contains(n));
}
const leaves = (n: ts.Node): boolean =>
  ts.isReturnStatement(n) ||
  ts.isThrowStatement(n) ||
  (!ts.isFunctionLike(n) && !!ts.forEachChild(n, leaves));
// The expressions that a function certainly evaluates when it is called.
function evaluated(
  fn: ts.FunctionLikeDeclaration,
  ends: Ends,
): ts.Expression[] {
  if (!fn.body) return [];
  if (!ts.isBlock(fn.body)) return [unbox(fn.body)];
  const found: ts.Expression[] = [];
  const add = (e: ts.Expression) => {
    const x = unbox(e);
    found.push(ts.isAwaitExpression(x) ? unbox(x.expression) : x);
  };
  for (const st of fn.body.statements) {
    if (ts.isVariableStatement(st))
      for (const d of st.declarationList.declarations)
        if (d.initializer) add(d.initializer);
    if (ts.isExpressionStatement(st)) add(st.expression);
    if (ts.isReturnStatement(st) && st.expression) add(st.expression);
    if (ends(st)) break;
  }
  return found;
}
// The entry components and the components that they certainly render on the
// server. An element inside another component may never be rendered.
export function serverComponents(
  lang: Language,
  entries: Iterable<ts.Declaration | undefined>,
  stop: readonly string[],
  ends: Ends,
): Set<ts.FunctionLikeDeclaration> {
  const found = new Set<ts.FunctionLikeDeclaration>();
  const add = (decl: ts.Declaration | undefined) => {
    const fn = callable(lang, decl);
    if (
      fn &&
      !prologue(fn.getSourceFile().statements).some((x) =>
        stop.includes(x.text),
      )
    )
      found.add(fn);
  };
  for (const entry of entries) add(entry);
  const visit = (n: ts.Node) => {
    lang.tick();
    if (ts.isJsxFragment(n)) n.children.forEach(visit);
    if (!ts.isJsxElement(n) && !ts.isJsxSelfClosingElement(n)) return;
    const { tagName } = ts.isJsxElement(n) ? n.openingElement : n;
    if (ts.isIdentifier(tagName) && /^[a-z]/.test(tagName.text)) {
      if (ts.isJsxElement(n)) n.children.forEach(visit);
    } else add(lang.declaration(tagName));
  };
  for (const fn of found) {
    const last =
      fn.body && ts.isBlock(fn.body) ? fn.body.statements.find(ends) : fn.body;
    const result = last && ts.isReturnStatement(last) ? last.expression : last;
    if (result && !ts.isStatement(result))
      visit(unbox(result as ts.Expression));
  }
  return found;
}
// The other ways to reach such a name, such as a namespace import: code that
// runs when the file loads fails, code in another function may never run.
function reached(
  lang: Language,
  sf: ts.SourceFile,
  spec: Exclude,
  running: Iterable<ts.FunctionLikeDeclaration>,
  known: ReadonlySet<ts.Node>,
  calls: Set<string>,
  report: Report,
  entry: boolean,
) {
  const loads = new Set<ts.Node>();
  const names = new Map<ts.Symbol | undefined, ts.Node>();
  // A bundler can drop a declaration that nothing uses. It keeps the exports of
  // an entry.
  for (const st of sf.statements) {
    if (ts.isVariableStatement(st))
      for (const d of st.declarationList.declarations)
        if (d.initializer && ts.isIdentifier(d.name))
          if (
            entry &&
            st.modifiers?.some((x) => x.kind === ts.SyntaxKind.ExportKeyword)
          )
            loads.add(unbox(d.initializer));
          else
            names.set(
              lang.checker.getSymbolAtLocation(d.name),
              unbox(d.initializer),
            );
    if (entry && ts.isExportAssignment(st)) loads.add(unbox(st.expression));
    if (
      entry &&
      ts.isClassDeclaration(st) &&
      st.modifiers?.some((x) => x.kind === ts.SyntaxKind.DefaultKeyword)
    )
      loads.add(st);
  }
  const uses = (n: ts.Node, kept: boolean) => {
    if (ts.isFunctionLike(n)) return;
    const value =
      kept && ts.isIdentifier(n)
        ? names.get(lang.checker.getSymbolAtLocation(n))
        : undefined;
    if (value) loads.add(value);
    const keeps =
      kept ||
      ts.isReturnStatement(n) ||
      ts.isCallExpression(n) ||
      ts.isJsxOpeningLikeElement(n);
    ts.forEachChild(n, (x) => uses(x, keeps));
  };
  const ends = ending(lang, spec);
  for (const fn of running) {
    if (!fn.body || fn.getSourceFile() !== sf) continue;
    uses(fn.body, !ts.isBlock(fn.body));
    for (const e of evaluated(fn, ends)) loads.add(e);
  }
  const visit = (n: ts.Node) => {
    lang.tick();
    if (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) return;
    const parent = ts.isClassLike(n)
      ? n.heritageClauses?.find((x) => x.token === ts.SyntaxKind.ExtendsKeyword)
          ?.types[0]
      : undefined;
    const target =
      ts.isCallExpression(n) && !known.has(n)
        ? n.expression
        : parent?.expression;
    const name = target && refused(lang, spec, target);
    if (name && !calls.has(name)) {
      const certain =
        loads.has(n) &&
        !(
          ts.isCallExpression(n) &&
          (ts.isOptionalChain(n) || dropped(lang, spec, n))
        );
      if (certain) {
        calls.add(name);
        report(name, place(n), true);
      } else report(name, place(n), false);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}
// Every use of a refused export in one file.
export function refusedUses(
  lang: Language,
  sf: ts.SourceFile,
  spec: Exclude,
  report: Report,
  running: Iterable<ts.FunctionLikeDeclaration>,
  known: ReadonlySet<ts.Node> = new Set(),
  calls = new Set<string>(),
  entry = true,
) {
  if (!spec.imports) return;
  // Some names are refused by the import alone, wherever the file uses them.
  for (const at of importedNames(lang, sf, spec.imports)) {
    const name = (at.propertyName ?? at.name).text;
    if (calls.has(name)) continue;
    calls.add(name);
    report(name, place(at), true);
  }
  reached(lang, sf, spec, running, known, calls, report, entry);
}

// The build refuses client exports in every file that it puts on the server.
export function checkServerModules(
  c: Context,
  lang: Language,
  files: ReadonlyMap<ts.SourceFile, boolean>,
  entries: { has(sf: ts.SourceFile): boolean },
  running: ReadonlySet<ts.FunctionLikeDeclaration>,
  spec: Exclude,
) {
  for (const [sf, included] of files) {
    const file = relative(sf);
    const key = JSON.stringify(["server module", file]);
    c.plan.expect(key, [spec.rule]);
    const scoped = c.partition(file).candidate(key);
    let witness: Place | undefined;
    let message = "";
    const report: Report = (name, at, certain) => {
      const text = name + " in a server module";
      if (!certain || !included)
        scoped.gap("Client export that may not run", at, [spec.rule.id]);
      else if (witness) scoped.finding(spec.rule, file, at, text);
      else [witness, message] = [at, text];
    };
    refusedUses(
      lang,
      sf,
      spec,
      report,
      running,
      new Set(),
      new Set(),
      entries.has(sf),
    );
    scoped.check(spec.rule, file, witness ?? place(sf), !!witness, message);
  }
}

export { type View, type Report, refused, dropped };
