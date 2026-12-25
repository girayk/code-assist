import ts from "typescript";
import {
  Language,
  place,
  Place,
  Fields,
  Failure,
  Value,
  unbox,
  functionValue,
} from "./language";
import type { Facts } from "./model";
import type { Selector } from "./pack";

export function describe(input: Value): string {
  const v = functionValue(input);
  if (v instanceof Failure) return "unknown";
  if (v === undefined) return "absent";
  if (v === null) return "null";
  if (Array.isArray(v)) return "list";
  if (v instanceof Fields) return v.opaque ? "partial" : "object";
  if (typeof v === "object" && "kind" in v) {
    if (ts.isClassDeclaration(v)) return "class";
    if (ts.isFunctionLike(v)) return "function";
  }
  return typeof v === "boolean" ? String(v) : typeof v;
}

export function describeOptions(
  lang: Language,
  projection: NonNullable<Selector["project"]>,
  args: readonly ts.Expression[],
  value: Value,
  facts: Facts,
  related: Place[],
) {
  // Only expose shapes and fields explicitly selected by this pack.
  facts.inputs = args.slice(0, 8).map((arg) => {
    if (ts.isSpreadElement(arg)) return "spread";
    const expr = unbox(arg);
    if (ts.isNewExpression(expr)) return "construction";
    return describe(lang.value(expr));
  });
  if (!(value instanceof Fields)) return;
  const shapes: string[] = [];
  function fields(container: Fields, names: string[], prefix = "") {
    for (const name of names) {
      lang.tick();
      if (!container.has(name)) continue;
      const item = container.read(name);
      shapes.push(prefix + name + "=" + describe(item));
      if (
        item &&
        typeof item === "object" &&
        "kind" in item &&
        ts.isClassDeclaration(item)
      )
        related.push(place(item));
    }
  }
  fields(value, projection.fields ?? []);
  for (const [key, names] of Object.entries(projection.nested ?? {})) {
    const item = value.read(key);
    if (item instanceof Fields) fields(item, names, key + ".");
    else if (item instanceof Failure) shapes.push(key + "=unknown");
  }
  if (shapes.length) facts.options = shapes;
}

export function surroundings(
  lang: Language,
  node: ts.Node,
  s: Selector,
  member: string | undefined,
  facts: Facts,
) {
  const related: Place[] = [];
  if (ts.isDecorator(node)) {
    const target = node.parent;
    if (ts.isMethodDeclaration(target)) {
      facts.parameters = target.parameters.length;
      facts.async = !!target.modifiers?.some(
        (m) => m.kind === ts.SyntaxKind.AsyncKeyword,
      );
    }
    if (ts.isParameter(target) && target.type)
      facts.parameterType = ts.SyntaxKind[target.type.kind];
  }
  if (
    ts.isJsxSelfClosingElement(node) ||
    (ts.isJsxOpeningElement(node) && ts.isJsxElement(node.parent))
  ) {
    const element = ts.isJsxSelfClosingElement(node) ? node : node.parent;
    const children = ts.isJsxElement(element)
      ? element.children.filter((n) => !ts.isJsxText(n) || n.text.trim())
      : [];
    facts.children = children.length;
    facts.childElements = children.filter(
      (n) => ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n),
    ).length;
    const ancestors: Place[] = [];
    let returned = false;
    for (let n: ts.Node | undefined = element.parent; n; n = n.parent) {
      lang.tick();
      if (ts.isReturnStatement(n)) returned = true;
      if (ts.isFunctionLike(n)) {
        if (
          !(ts.isArrowFunction(n) || ts.isFunctionExpression(n)) ||
          n.asteriskToken ||
          (ts.isBlock(n.body) && !returned)
        )
          break;
        returned = false;
        let expression: ts.Node = n;
        while (
          expression.parent &&
          ts.isParenthesizedExpression(expression.parent)
        )
          expression = expression.parent;
        const call = expression.parent;
        // An immediately invoked function still contributes its returned JSX
        // to this render tree. Deferred callbacks do not.
        if (!ts.isCallExpression(call) || unbox(call.expression) !== n) break;
      }
      if (
        ts.isJsxElement(n) &&
        lang.origin(n.openingElement.tagName as ts.Expression) === facts.origin
      )
        ancestors.push(place(n));
    }
    facts.depth = ancestors.length;
    related.push(...ancestors.slice(0, 4));
  }
  if (!ts.isCallExpression(node)) return related;
  if (s.implementation && ts.isExpressionWithTypeArguments(node.parent)) {
    const clause = node.parent.parent;
    if (
      ts.isHeritageClause(clause) &&
      clause.token === ts.SyntaxKind.ExtendsKeyword &&
      ts.isClassDeclaration(clause.parent)
    ) {
      const matches = clause.parent.members.filter(
        (m) =>
          ts.isMethodDeclaration(m) &&
          ts.isIdentifier(m.name) &&
          m.name.text === s.implementation &&
          m.body &&
          !m.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.StaticKeyword),
      );
      const m = matches[0];
      if (matches.length === 1 && m && ts.isMethodDeclaration(m)) {
        facts.method = m.name.getText();
        facts.parameters = m.parameters.length;
        related.push(place(m));
      }
    }
  }
  const next = node.parent;
  if (
    s.chain &&
    ts.isPropertyAccessExpression(next) &&
    ts.isCallExpression(next.parent) &&
    next.parent.expression === next &&
    s.chain.includes(next.name.text)
  )
    facts.next = next.name.text;
  const scope = s.enclosing;
  if (
    scope &&
    member === scope.read &&
    ts.isPropertyAccessExpression(node.expression)
  ) {
    facts.enclosed = false;
    const obj = node.expression.expression;
    const d = ts.isIdentifier(obj) && lang.declaration(obj);
    if (d && !lang.modified(d))
      for (let n: ts.Node | undefined = node.parent; n; n = n.parent) {
        lang.tick();
        if (!ts.isFunctionLike(n)) continue;
        const call = n.parent;
        if (
          ts.isCallExpression(call) &&
          call.arguments[scope.argument] === n &&
          ts.isPropertyAccessExpression(call.expression) &&
          call.expression.name.text === scope.method &&
          ts.isIdentifier(call.expression.expression) &&
          lang.declaration(call.expression.expression) === d
        ) {
          facts.enclosed = true;
          related.push(place(call));
        }
        break;
      }
  }
  return related;
}
