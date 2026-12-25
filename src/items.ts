import ts from "typescript";
import {
  Closure,
  Failure,
  Fields,
  Language,
  Value,
  place,
  unbox,
} from "./language";
import { Context } from "./model";
import { Selector } from "./pack";
import { keepsValues, reachedEntry } from "./receivers";

type Items = NonNullable<Selector["items"]>;
const isStatic = (m: ts.Node) =>
  ts.canHaveModifiers(m) &&
  !!ts.getModifiers(m)?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword);
function callable(v: Value) {
  if (v instanceof Closure) return true;
  return (
    !!v &&
    typeof v === "object" &&
    "kind" in v &&
    (ts.isFunctionDeclaration(v) ||
      ts.isFunctionExpression(v) ||
      ts.isArrowFunction(v) ||
      ts.isClassDeclaration(v) ||
      ts.isMethodDeclaration(v))
  );
}
// Any other decorator can replace the class or add the checked member.
export function recordsMetadata(
  lang: Language,
  decorators: readonly ts.Decorator[] | undefined,
  metadata: ReadonlySet<string>,
) {
  return (decorators ?? []).every((d) => {
    const call = unbox(d.expression);
    return (
      ts.isCallExpression(call) &&
      metadata.has(lang.origin(call.expression) ?? "")
    );
  });
}
export function accepts(
  lang: Language,
  v: Value,
  s: Pick<Items, "member" | "acceptFunction" | "skipNullish">,
  metadata: ReadonlySet<string>,
): boolean | undefined {
  if (v instanceof Failure) return;
  if (v == null) return s.skipNullish;
  if (s.acceptFunction && callable(v)) return true;
  if (v instanceof Fields) {
    const method = v.read(s.member);
    if (method === undefined && v.has("__proto__")) return;
    return method instanceof Failure ? undefined : callable(method);
  }
  if (typeof v === "object" && "kind" in v) {
    if (
      !ts.isClassDeclaration(v) ||
      v.heritageClauses?.some(
        (x) => x.token === ts.SyntaxKind.ExtendsKeyword,
      ) ||
      !recordsMetadata(lang, ts.getDecorators(v), metadata) ||
      // A merged namespace can export the member.
      (v.name &&
        lang.checker
          .getSymbolAtLocation(v.name)
          ?.declarations?.some(ts.isModuleDeclaration))
    )
      return;
    for (const m of v.members) {
      if (ts.isClassStaticBlockDeclaration(m)) return;
      if (!isStatic(m)) continue;
      if (!m.name || ts.isComputedPropertyName(m.name)) return;
      if (
        (ts.isIdentifier(m.name) || ts.isStringLiteralLike(m.name)) &&
        m.name.text === s.member
      )
        return ts.isMethodDeclaration(m) && m.body ? true : undefined;
    }
  }
  return false;
}
// The decorator validator skips contexts without a runtime name. Avoid
// inferring that name through static initialization or a decorator that ran
// before the marker. Member decorators run first, the lowest one of each first.
function stableTarget(
  lang: Language,
  cls: ts.ClassDeclaration,
  marker: ts.Decorator,
  metadata: ReadonlySet<string>,
) {
  if (lang.modified(cls)) return false;
  let applied = false;
  for (const member of [...cls.members, cls]) {
    lang.tick();
    const decorators = ts.canHaveDecorators(member)
      ? ts.getDecorators(member)
      : undefined;
    const index = decorators?.indexOf(marker) ?? -1;
    if (
      !applied &&
      !recordsMetadata(lang, decorators?.slice(index + 1), metadata)
    )
      return false;
    if (member === cls) continue;
    // Static members are decorated after all instance members.
    applied ||= index >= 0 && !isStatic(member);
    if (
      ts.isClassStaticBlockDeclaration(member) ||
      (member.name && ts.isComputedPropertyName(member.name))
    )
      return false;
    if (
      isStatic(member) &&
      (ts.isPropertyDeclaration(member) ||
        member.name?.getText().replace(/['"]/g, "") === "name")
    )
      return false;
  }
  return true;
}

export function checkItems(
  c: Context,
  lang: Language,
  node: ts.Node,
  s: Items,
  origin: string,
  metadata: ReadonlySet<string>,
  member?: string,
) {
  const call = ts.isDecorator(node) ? node.expression : node;
  if (!ts.isCallExpression(call)) {
    c.inapplicable(s.rule, place(node));
    return;
  }
  let owner: string | undefined;
  if (ts.isDecorator(node)) {
    const target = node.parent;
    const cls = ts.isClassDeclaration(target) ? target : target.parent;
    if (
      ts.isClassDeclaration(cls) &&
      cls.name &&
      ts.isSourceFile(cls.parent) &&
      (!s.requireDirectEvidence || stableTarget(lang, cls, node, metadata))
    )
      owner =
        cls.name.text +
        (ts.isMethodDeclaration(target) ? "." + target.name.getText() : "");
  } else if (
    ts.isPropertyAccessExpression(call.expression) &&
    ts.isExpressionStatement(call.parent) &&
    (ts.isSourceFile(call.parent.parent) || reachedEntry(lang, call))
  ) {
    const d = lang.declaration(call.expression.expression);
    if (
      d &&
      ts.isVariableDeclaration(d) &&
      ts.isIdentifier(d.name) &&
      d.parent.flags & ts.NodeFlags.Const &&
      d.initializer &&
      !lang.modified(d) &&
      d.parent.parent.parent === call.parent.parent &&
      d.end < call.pos
    ) {
      const init = unbox(d.initializer);
      if (
        ts.isAwaitExpression(init) &&
        ts.isCallExpression(init.expression) &&
        ts.isPropertyAccessExpression(init.expression.expression)
      ) {
        const fn = init.expression.expression;
        if (
          lang.origin(fn.expression) + "." + fn.name.text === origin &&
          keepsValues(lang, init.expression, s.replacementOption)
        )
          owner = d.name.text;
      }
    }
  }
  const file = place(node).file,
    subject = JSON.stringify([file, owner, origin, member]);
  const scoped = c.partition(file, subject);
  if (!owner) {
    scoped.gap("Unproven argument context", place(node), [s.rule.id]);
    scoped.check(
      s.rule,
      subject,
      place(node),
      false,
      "Unproven argument context",
    );
    return;
  }
  let invalid = false;
  let direct = false;
  let unresolved = false;
  let visited = false;
  function check(v: Value, site: ts.Node) {
    lang.tick();
    visited = true;
    const result = accepts(lang, v, s, metadata);
    if (result === undefined)
      scoped.gap("Unresolved callable member " + s.member, place(site), [
        s.rule.id,
      ]);
    if (result === undefined) unresolved = true;
    if (result === false) {
      invalid = true;
      // An absent member could be inherited. Only an explicit noncallable
      // value, a list, a primitive or a nullish item proves this branch.
      if (
        v == null ||
        typeof v !== "object" ||
        Array.isArray(v) ||
        (v instanceof Fields && v.has(s.member))
      )
        direct = true;
    }
  }
  for (const arg of call.arguments) {
    if (!ts.isSpreadElement(arg)) {
      check(lang.value(arg), arg);
      continue;
    }
    const spread = lang.value(arg.expression);
    if (Array.isArray(spread))
      for (const [i, v] of spread.entries())
        check(v, lang.sites.get(spread)?.[i] ?? arg);
    else {
      unresolved = true;
      scoped.gap("Unknown argument spread", place(arg), [s.rule.id]);
    }
  }
  if (!visited && !unresolved) {
    scoped.inapplicable(s.rule, place(node));
    return;
  }
  const advisory = s.requireDirectEvidence && invalid && !direct;
  scoped.check(
    advisory ? { ...s.rule, advisory: true } : s.rule,
    advisory ? JSON.stringify([subject, "indirect"]) : subject,
    place(node),
    invalid,
    "Invalid argument for " + (member ?? origin),
  );
}
