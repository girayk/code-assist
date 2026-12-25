import ts from "typescript";
import { attributes } from "./fields";
import { callable } from "./flows";
import { usedAsValue } from "./guards";
import {
  Failure,
  Fields,
  Language,
  Value,
  Place,
  place,
  relative,
  unbox,
} from "./language";
import { Context } from "./model";
import { FileMap, Rule } from "./pack";
import { prologue } from "./sites";

type View = NonNullable<FileMap["views"]>;
export function planView(
  c: Context,
  lang: Language,
  site: Place,
  sf: ts.SourceFile | undefined,
  tree: number,
  decl: ts.Declaration | undefined,
  exported: boolean,
  incompleteExports: boolean,
  spec: View,
  role: string,
  root: boolean,
  standalone: boolean,
  // Components that run on the server. Complete when the check starts.
  running: ReadonlySet<ts.FunctionLikeDeclaration>,
) {
  const markup = standalone ? spec.document : root ? spec.markup : undefined;
  const placement = !standalone && !root ? spec.placement : undefined;
  const server = spec.serverRoles.includes(role);
  const exclude = server ? spec.excludeCall : undefined;
  const conflict = server ? spec.conflict : undefined;
  const rules = [markup, placement, exclude, conflict].flatMap((x) =>
    x ? [x.rule] : [],
  );
  const key = JSON.stringify(["view", tree, site.file, role, spec.name]);
  c.plan.expect(key, rules);
  return () =>
    checkView(
      c.partition(site.file).candidate(key),
      lang,
      site,
      sf,
      decl,
      exported,
      incompleteExports,
      spec,
      role,
      standalone,
      rules,
      markup,
      placement,
      exclude,
      conflict,
      running,
    );
}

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

function checkView(
  c: Context,
  lang: Language,
  site: Place,
  sf: ts.SourceFile | undefined,
  decl: ts.Declaration | undefined,
  exported: boolean,
  incompleteExports: boolean,
  spec: View,
  role: string,
  standalone: boolean,
  rules: Rule[],
  markup: View["markup"],
  placement: View["placement"],
  exclude: View["excludeCall"],
  conflict: View["conflict"],
  running: ReadonlySet<ts.FunctionLikeDeclaration>,
) {
  const key = site.file;
  const inactive = new Set<Rule>();
  if (
    sf &&
    prologue(sf.statements).some((x) => spec.exclude.includes(x.text))
  ) {
    if (exclude) inactive.add(exclude.rule);
    if (conflict) inactive.add(conflict.rule);
    exclude = conflict = undefined;
  }
  const active = rules.filter((rule) => !inactive.has(rule));
  const gap = (reason: string, at: Place, rules = active) => {
    if (rules.length)
      c.gap(
        reason,
        at,
        rules.map((r) => r.id),
      );
  };
  const witnesses = new Map<Rule, { at: Place; message: string }>();
  const violation = (rule: Rule, at: Place, message: string) => {
    if (witnesses.has(rule)) c.finding(rule, key, at, message);
    else witnesses.set(rule, { at, message });
  };
  const calls = new Set<string>();
  const seenCalls = new Set<ts.Node>();
  function finish() {
    if (exclude && sf) {
      const { rule } = exclude;
      const report: Report = (name, at, certain) =>
        certain
          ? violation(rule, at, name + " in " + role)
          : gap("Client export that may not run", at, [rule]);
      refusedUses(
        lang,
        sf,
        exclude,
        report,
        fn ? [fn, ...running] : running,
        seenCalls,
        calls,
      );
    }
    for (const rule of inactive) c.inapplicable(rule, site);
    for (const rule of active) {
      const witness = witnesses.get(rule);
      c.check(
        rule,
        key,
        witness?.at ?? site,
        !!witness,
        witness?.message ?? "",
      );
    }
  }
  const fn = callable(lang, decl);
  if (!fn?.body || (!standalone && fn.getSourceFile() !== sf)) {
    if (exported || incompleteExports || !sf)
      gap("Unresolved view entry", site);
    else {
      for (const rule of rules) c.inapplicable(rule, site);
      return;
    }
    return finish();
  }
  // After a branch that can end the function, the rest may not run.
  let branched = false;
  const ends = ending(lang, exclude);
  function inspect(expr: ts.Expression) {
    lang.tick();
    const e = unbox(expr);
    if (ts.isAwaitExpression(e)) return inspect(e.expression);
    if (!exclude && !conflict) return;
    const direct = ts.isCallExpression(e) && !ts.isOptionalChain(e);
    let nestedCall = false;
    const visit = (n: ts.Node) => {
      lang.tick();
      if (ts.isFunctionLike(n)) return;
      if (ts.isCallExpression(n)) nestedCall = true;
      else if (!nestedCall) ts.forEachChild(n, visit);
    };
    if (direct) ts.forEachChild(e, visit);
    else visit(e);
    if (nestedCall) {
      const effects = [exclude, conflict].flatMap((x) => (x ? [x.rule] : []));
      gap("Unresolved nested view calls", place(e), effects);
    }
    if (!direct) return;
    const target = unbox(e.expression);
    if (exclude) {
      const name = refused(lang, exclude, target);
      // The import alone decides, or the call may not run.
      if (
        name &&
        !(exclude.imports && (branched || dropped(lang, exclude, e)))
      ) {
        calls.add(name);
        seenCalls.add(e);
        violation(exclude.rule, place(e), name + " in " + role);
      }
    }
    if (
      !conflict ||
      !ts.isIdentifier(target) ||
      target.text !== conflict.callee ||
      lang.checker.getSymbolAtLocation(target)
    )
      return;
    if (lang.globalWrites.has(target.text)) {
      gap("Replaced global callee", place(e), [conflict.rule]);
      return;
    }
    const args = e.arguments;
    const arg = args[conflict.argument];
    if (!arg) {
      if (args.some(ts.isSpreadElement))
        gap("Unresolved call options", place(e), [conflict.rule]);
      return;
    }
    const options = args
      .slice(0, conflict.argument + 1)
      .some(ts.isSpreadElement)
      ? new Failure("spread arguments")
      : lang.value(arg);
    const mode =
      options instanceof Fields ? options.read(conflict.field) : options;
    let value: Value = options;
    for (const field of conflict.positive)
      value =
        value instanceof Fields
          ? value.read(field)
          : value instanceof Failure
            ? value
            : undefined;
    if (mode instanceof Failure || value instanceof Failure)
      gap("Unresolved call options", place(e), [conflict.rule]);
    if (mode === conflict.equals && typeof value === "number" && value > 0)
      violation(
        conflict.rule,
        place(e),
        "Conflicting options for " + target.text,
      );
  }
  const results: ts.Expression[] = [];
  let emptyReturn = false;
  let unsupportedFlow = false;
  function walkStatements(stmts: readonly ts.Statement[], depth: number) {
    if (depth > 8) {
      unsupportedFlow = true;
      gap("Unsupported view flow", place(stmts[0] ?? fn));
      return;
    }
    for (const st of stmts) {
      if (unsupportedFlow) return;
      lang.tick();
      if (ts.isReturnStatement(st)) {
        if (st.expression) results.push(st.expression);
        else emptyReturn = true;
        return;
      }
      if (ts.isThrowStatement(st)) {
        if (st.expression) inspect(st.expression);
        return;
      }
      if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations)
          if (d.initializer) inspect(d.initializer);
        branched ||= ends(st);
      } else if (ts.isExpressionStatement(st)) {
        inspect(st.expression);
        branched ||= ends(st);
      } else if (ts.isIfStatement(st)) {
        inspect(st.expression);
        const before = branched;
        branched = true;
        const branch = (b: ts.Statement) =>
          ts.isBlock(b)
            ? walkStatements(b.statements, depth + 1)
            : walkStatements([b], depth + 1);
        branch(st.thenStatement);
        if (st.elseStatement) branch(st.elseStatement);
        branched = before || ends(st);
      } else if (ts.isBlock(st)) walkStatements(st.statements, depth + 1);
      else if (!ts.isFunctionDeclaration(st) && !ts.isEmptyStatement(st)) {
        unsupportedFlow = true;
        gap("Unsupported view flow", place(st));
        return;
      }
    }
  }
  if (ts.isBlock(fn.body)) walkStatements(fn.body.statements, 0);
  else results.push(fn.body);
  if (unsupportedFlow) return finish();
  if (!results.length || emptyReturn) {
    if (markup) gap("Unresolved document markup", place(fn), [markup.rule]);
    if (!results.length) return finish();
  }
  if (
    results.length === 1 &&
    !emptyReturn &&
    unbox(results[0]).kind === ts.SyntaxKind.NullKeyword
  ) {
    if (standalone && markup) {
      c.inapplicable(markup.rule, place(results[0]));
      active.splice(active.indexOf(markup.rule), 1);
    } else if (markup)
      gap("Opaque document markup", place(results[0]), [markup.rule]);
    return finish();
  }
  for (const r of results) inspect(r);
  const seen = new Set<string>();
  const seenComponents = new Set<ts.Node>([fn]);
  let opaque = false;
  let opaquePlacement = false;
  function visitMarkupTags(n: ts.Node, depth: number) {
    if (depth > 4) return;
    lang.tick();
    if (ts.isJsxText(n)) return;
    if (ts.isJsxFragment(n)) {
      for (const child of n.children) visitMarkupTags(child, depth);
      return;
    }
    if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) {
      const tag = ts.isJsxElement(n) ? n.openingElement : n;
      const t = tag.tagName;
      if (ts.isIdentifier(t) && /^[a-z]/.test(t.text)) seen.add(t.text);
      else if (ts.isIdentifier(t) || ts.isPropertyAccessExpression(t)) {
        const comp = callable(lang, lang.declaration(t));
        if (comp?.body && !seenComponents.has(comp)) {
          seenComponents.add(comp);
          try {
            if (!ts.isBlock(comp.body))
              visitMarkupTags(unbox(comp.body), depth + 1);
            else {
              let ret: ts.Expression | undefined;
              let linear = true;
              for (const st of comp.body.statements) {
                if (ts.isReturnStatement(st)) {
                  ret = st.expression;
                  break;
                }
                if (
                  !ts.isVariableStatement(st) &&
                  !ts.isExpressionStatement(st) &&
                  !ts.isFunctionDeclaration(st) &&
                  !ts.isEmptyStatement(st)
                ) {
                  linear = false;
                  break;
                }
              }
              if (linear && ret) visitMarkupTags(unbox(ret), depth + 1);
            }
          } finally {
            seenComponents.delete(comp);
          }
        }
      }
      if (ts.isJsxElement(n))
        for (const child of n.children) visitMarkupTags(child, depth);
    }
  }
  // The document tags stand at the top. What an ordinary tag such as <main>
  // contains cannot supply them, so it is not opaque for the markup.
  function visit(n: ts.Node, enclosed = false) {
    lang.tick();
    if (ts.isJsxText(n)) return;
    if (ts.isJsxFragment(n)) {
      for (const child of n.children) visit(child, enclosed);
      return;
    }
    if (ts.isJsxExpression(n) && !n.expression) return;
    if (!ts.isJsxElement(n) && !ts.isJsxSelfClosingElement(n)) {
      opaque ||= !enclosed;
      opaquePlacement = true;
      return;
    }
    const tag = ts.isJsxElement(n) ? n.openingElement : n;
    const t = tag.tagName;
    if (ts.isIdentifier(t) && /^[a-z]/.test(t.text)) {
      seen.add(t.text);
      enclosed ||= !markup?.tags.includes(t.text);
      if (
        tag.attributes.properties.some(
          (a) =>
            ts.isJsxSpreadAttribute(a) ||
            a.name.getText() === "children" ||
            a.name.getText() === "dangerouslySetInnerHTML",
        )
      ) {
        opaque ||= !enclosed;
        opaquePlacement = true;
      }
    } else {
      opaque ||= !enclosed;
      const boundary = spec.boundary;
      if (
        boundary &&
        (ts.isIdentifier(t) || ts.isPropertyAccessExpression(t)) &&
        lang.origin(t) === boundary.origin.from + "#" + boundary.origin.name
      ) {
        const attrs = attributes(lang, tag, new Set([boundary.field]));
        c.observe(
          place(tag),
          "renderBoundary",
          boundary.origin.name,
          attrs.has(boundary.field)
            ? "specified"
            : attrs.opaque
              ? "unknown"
              : "absent",
          role,
          undefined,
          {
            children:
              ts.isJsxElement(n) &&
              n.children.some(
                (child) => !ts.isJsxText(child) || !!child.text.trim(),
              ),
          },
        );
      }
      if (
        placement &&
        (ts.isIdentifier(t) || ts.isPropertyAccessExpression(t)) &&
        lang.origin(t) === placement.origin.from + "#" + placement.origin.name
      ) {
        const value = attributes(lang, tag, new Set([placement.field])).read(
          placement.field,
        );
        if (value instanceof Failure)
          gap("Unresolved element options", place(tag), [placement.rule]);
        if (value === placement.equals)
          violation(
            placement.rule,
            place(tag),
            placement.equals + " outside a root",
          );
        if (
          ts.isJsxElement(n) &&
          n.children.some(
            (child) => !ts.isJsxText(child) || !!child.text.trim(),
          )
        )
          opaquePlacement = true;
      } else opaquePlacement = true;
      if (markup) visitMarkupTags(n, 0);
      return;
    }
    if (ts.isJsxElement(n))
      for (const child of n.children) visit(child, enclosed);
  }
  for (const r of results) {
    seen.clear();
    opaque = false;
    visit(unbox(r));
    if (markup && !emptyReturn) {
      const missing = markup.tags.filter((t) => !seen.has(t));
      if (missing.length && opaque)
        gap("Opaque document markup", place(r), [markup.rule]);
      if (missing.length && !opaque)
        violation(
          markup.rule,
          place(r),
          "Missing root tags " + missing.join(", "),
        );
    }
  }
  // Placement covers direct JSX uses of the selected import. An unrelated
  // opaque expression alone is not evidence of an unresolved script.
  if (placement && opaquePlacement) {
    const origin = placement.origin.from + "#" + placement.origin.name;
    const containsTag = (n: ts.Node): boolean => {
      lang.tick();
      if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
        const tag = n.tagName;
        if (
          (ts.isIdentifier(tag) || ts.isPropertyAccessExpression(tag)) &&
          lang.origin(tag) === origin
        )
          return true;
      }
      return !!ts.forEachChild(n, containsTag);
    };
    const hit = results.find((r) => containsTag(r));
    if (hit) gap("Opaque rendered elements", place(hit), [placement.rule]);
    else {
      c.inapplicable(placement.rule, site);
      active.splice(active.indexOf(placement.rule), 1);
    }
  }
  finish();
}
