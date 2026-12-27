import ts from "typescript";
import { attributes } from "./fields";
import { callable } from "./flows";
import {
  Failure,
  Fields,
  Language,
  Value,
  Place,
  place,
  unbox,
} from "./language";
import { Context } from "./model";
import { Rule } from "./pack";
import { prologue } from "./sites";
import {
  type View,
  type Report,
  refused,
  dropped,
  ending,
  refusedUses,
} from "./views-server";
export {
  ending,
  serverComponents,
  refusedUses,
  checkServerModules,
} from "./views-server";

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
