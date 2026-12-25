import ts from "typescript";
import { recordsMetadata } from "./items";
import { Failure, Language, unbox, walk } from "./language";
import { sourceFile } from "./model";
import type { Pack, Selector } from "./pack";
import { keepsValues } from "./receivers";

type Scope = NonNullable<Pack["scope"]>;
// The class that a framework passes for a declaration. `doubt` tells why
// another object can arrive there.
export type Injected = { origin: string; doubt?: string };
// Everything outside tests that can put another object into a constructor.
type Visible = {
  open: boolean;
  tokens: Set<string>;
  classes: Set<ts.Node>;
};

const text = (n: ts.Node) =>
  ts.isIdentifier(n) || ts.isStringLiteralLike(n) ? n.text : "";
const isThis = (e: ts.Expression) =>
  unbox(e).kind === ts.SyntaxKind.ThisKeyword;

function scan(
  lang: Language,
  s: Scope,
  isTest: (sf: ts.SourceFile) => boolean,
  dependency: (spec: string) => boolean,
): Visible {
  const seen: Visible = {
    open: false,
    tokens: new Set(),
    classes: new Set(),
  };
  const spec = (origin: string) => origin.slice(0, origin.lastIndexOf("#"));
  // Each visible provider object is read on its own. A list can only hide one
  // that comes from a call, a package or a value that cannot be followed.
  const readable = (expr: ts.Expression, list: boolean, depth = 0): boolean => {
    lang.tick();
    if (depth > 16) return false;
    const e = unbox(expr);
    const next = (x: ts.Expression, asList = list) =>
      readable(x, asList, depth + 1);
    if (ts.isObjectLiteralExpression(e)) return true;
    if (ts.isArrayLiteralExpression(e))
      return e.elements.every((x) =>
        ts.isSpreadElement(x) ? next(x.expression, true) : next(x, false),
      );
    if (ts.isConditionalExpression(e))
      return next(e.whenTrue) && next(e.whenFalse);
    const origin = lang.origin(e);
    if (origin) return !list && dependency(spec(origin));
    const d = lang.declaration(e);
    if (!d || lang.modified(d)) return false;
    return (
      ts.isClassDeclaration(d) ||
      (ts.isVariableDeclaration(d) &&
        !!d.initializer &&
        !!(d.parent.flags & ts.NodeFlags.Const) &&
        next(d.initializer))
    );
  };
  const named = (origin: string) =>
    seen.tokens.add(origin.slice(origin.lastIndexOf("#") + 1));
  const token = (e: ts.Expression) => {
    const origin = lang.origin(unbox(e));
    const d = lang.declaration(e);
    if (origin && dependency(spec(origin))) named(origin);
    else if (!ts.isTemplateExpression(unbox(e)) && !(d && ts.isEnumMember(d))) {
      const value = origin ? undefined : lang.value(e);
      if (value === undefined || value instanceof Failure) seen.open = true;
    }
  };
  const own = (n: ts.Node) => {
    const cls = ts.findAncestor(n, ts.isClassDeclaration);
    if (cls) seen.classes.add(cls);
  };
  // A name outside a call can test the member or add it to an object that is
  // not visible as the injected one.
  const mention = (n: ts.Node) => {
    if (ts.isStringLiteralLike(n)) lang.memberNames.add(n.text);
    else if (ts.isObjectLiteralExpression(n)) {
      for (const { name } of n.properties)
        if (name) lang.memberNames.add(text(name));
    } else if (
      ts.isPropertyAccessExpression(n) &&
      !(ts.isCallExpression(n.parent) && n.parent.expression === n)
    )
      lang.memberNames.add(n.name.text);
  };
  // Another package of the repository is not part of this program.
  const foreign = (expr: ts.Expression): boolean => {
    const list = unbox(expr);
    return (
      ts.isArrayLiteralExpression(list) &&
      list.elements.some((x) => {
        let e = unbox(x);
        while (ts.isCallExpression(e) || ts.isPropertyAccessExpression(e))
          e = unbox(e.expression);
        const origin = lang.origin(e);
        return !!origin && !dependency(spec(origin));
      })
    );
  };
  // Unknown members are written on a value of this declared type.
  const extended = (target: ts.Expression, depth = 0) => {
    if (isThis(target)) return own(target);
    const d = lang.declaration(unbox(target));
    if (
      !d ||
      !(
        ts.isVariableDeclaration(d) ||
        ts.isParameter(d) ||
        ts.isPropertyDeclaration(d)
      )
    )
      return;
    if (d.type && ts.isTypeReferenceNode(d.type)) {
      const name = d.type.typeName;
      const origin = lang.origin(name);
      if (origin) named(origin);
    } else if (d.initializer && depth < 16) extended(d.initializer, depth + 1);
  };
  const reached = (e: ts.Expression) => {
    const v = lang.value(e);
    if (v && typeof v === "object" && "kind" in v) seen.classes.add(v);
  };
  const handed = (e: ts.Expression) => {
    if (!text(e) || ts.isStringLiteralLike(e)) return;
    const origin = lang.origin(e);
    if (origin) named(origin);
    else reached(e);
  };
  const write = (left: ts.Expression) => {
    const e = unbox(left);
    if (ts.isPropertyAccessExpression(e)) {
      if ([s.registration.key, s.members].includes(e.name.text))
        seen.open = true;
      // A resolved member is already known as modified.
      if (!lang.declaration(e)) lang.memberWrites.add(e.name.text);
    } else if (ts.isElementAccessExpression(e)) {
      if (ts.isStringLiteralLike(e.argumentExpression))
        lang.memberWrites.add(e.argumentExpression.text);
      else extended(e.expression);
    }
  };
  const call = (n: ts.CallExpression) => {
    const fn = unbox(n.expression);
    // A function that receives the class can construct or change it.
    if (
      text(fn) ||
      (ts.isPropertyAccessExpression(fn) && text(fn.expression) === "Reflect")
    )
      if (!ts.isDecorator(n.parent)) n.arguments.forEach(handed);
    if (!ts.isPropertyAccessExpression(fn)) return;
    if (
      s.methods.includes(fn.name.text) &&
      lang.origin(fn.expression) === s.entry.from + "#" + s.entry.name &&
      !keepsValues(lang, n, s.lookup.constructs!.replacementOption)
    )
      seen.open = true;
    // Object.assign, Object.defineProperty and Reflect.set
    if (!["Object", "Reflect"].includes(text(fn.expression))) return;
    for (const arg of n.arguments.slice(1).map(unbox)) {
      if (ts.isStringLiteralLike(arg)) lang.memberWrites.add(arg.text);
      else if (
        ts.isObjectLiteralExpression(arg) &&
        arg.properties.every((x) => x.name && text(x.name))
      )
        for (const x of arg.properties) lang.memberWrites.add(text(x.name!));
      else extended(n.arguments[0]);
    }
  };
  for (const sf of lang.program.getSourceFiles()) {
    if (!sourceFile(sf.fileName) || isTest(sf)) continue;
    walk(sf, (n) => {
      lang.tick();
      mention(n);
      if (ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n)) {
        const value = ts.isPropertyAssignment(n) ? n.initializer : n.name;
        if (text(n.name) === s.registration.key) token(value);
        else if (
          (text(n.name) === s.members && !readable(value, true)) ||
          (text(n.name) === s.imports && foreign(value))
        )
          seen.open = true;
      } else if (ts.isNewExpression(n)) {
        const d = ts.isIdentifier(n.expression) && lang.declaration(n.expression);
        if (isThis(n.expression)) own(n);
        // new C(...) with a class that a caller passes
        else if (d && ts.isParameter(d) && n.arguments?.length) seen.open = true;
        else reached(n.expression);
      } else if (ts.isPropertyAccessExpression(n)) {
        if (n.name.text === "prototype") handed(n.expression);
      } else if (ts.isParameter(n) && n.initializer) handed(n.initializer);
      else if (
        ts.isHeritageClause(n) &&
        n.token === ts.SyntaxKind.ExtendsKeyword
      ) {
        // Includes a base that is passed to a mixin.
        walk(n, (x) => {
          if (ts.isIdentifier(x)) reached(x);
        });
      } else if (
        ts.isBinaryExpression(n) &&
        n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        n.operatorToken.kind <= ts.SyntaxKind.LastAssignment
      )
        write(n.left);
      else if (ts.isCallExpression(n)) call(n);
    });
  }
  return seen;
}

// A framework that fills constructor parameters by their class passes an
// instance of that class, unless visible code says otherwise.
export function injection(
  lang: Language,
  s: Scope,
  metadata: ReadonlySet<string>,
  testing: readonly Selector[],
  dependency: (spec: string) => boolean,
  incomplete: boolean,
) {
  const { from, names } = s.lookup.constructs!;
  // Test modules replace providers on purpose. That says nothing about the
  // application, and the classes of a test file may receive the replacement.
  const packages = testing.flatMap((x) => x.from ?? []);
  const callbacks = testing.flatMap((x) => x.compiled?.callbacks ?? []);
  const isTest = (sf: ts.SourceFile) =>
    sf.statements.some((st) => {
      if (ts.isImportDeclaration(st))
        return packages.includes(text(st.moduleSpecifier));
      const e = ts.isExpressionStatement(st) && unbox(st.expression);
      return (
        !!e &&
        ts.isCallExpression(e) &&
        callbacks.includes(text(e.expression)) &&
        !lang.declaration(e.expression)
      );
    });
  let visible: Visible | undefined;
  const doubt = (
    cls: ts.ClassDeclaration,
    d: ts.ParameterDeclaration | ts.PropertyDeclaration,
    origin: string,
  ) => {
    if (
      incomplete ||
      lang.metadataDisabled ||
      isTest(cls.getSourceFile()) ||
      lang.modified(cls) ||
      cls.modifiers?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword) ||
      !recordsMetadata(lang, ts.getDecorators(cls), metadata)
    )
      return "The class may be constructed in another way";
    if (
      d.questionToken ||
      d.initializer ||
      (ts.isParameter(d) ? d.dotDotDotToken || lang.modified(d) : false) ||
      (ts.isPropertyDeclaration(d) && lang.multipleWrites.has(d)) ||
      ts.getDecorators(d)?.length
    )
      return text(d.name) + " may hold another value";
    visible ??= scan(lang, s, isTest, dependency);
    const name = origin.slice(origin.lastIndexOf("#") + 1);
    if (
      visible.open ||
      visible.classes.has(cls) ||
      lang.memberWrites.has(text(d.name)) ||
      // One class can have several names, such as Manager and SqlManager.
      [...visible.tokens].some((x) => x.endsWith(name) || name.endsWith(x))
    )
      return "The project may supply another " + name;
  };
  const parameter = (p: ts.ParameterDeclaration): Injected | undefined => {
    const cls = p.parent.parent;
    if (
      !ts.isConstructorDeclaration(p.parent) ||
      !p.parent.body ||
      !ts.isClassDeclaration(cls) ||
      !p.type ||
      !ts.isTypeReferenceNode(p.type) ||
      !names.some((name) => lang.decorator(cls, { from, name }))
    )
      return;
    const origin = lang.origin(p.type.typeName);
    return origin ? { origin, doubt: doubt(cls, p, origin) } : undefined;
  };
  // A field that the constructor sets once to one of its parameters.
  const field = (d: ts.PropertyDeclaration): Injected | undefined => {
    const cls = d.parent;
    if (!ts.isClassDeclaration(cls)) return;
    const body = cls.members.find(
      (m) => ts.isConstructorDeclaration(m) && !!m.body,
    ) as ts.ConstructorDeclaration | undefined;
    for (const st of body?.body?.statements ?? []) {
      const e = ts.isExpressionStatement(st) && unbox(st.expression);
      if (
        !e ||
        !ts.isBinaryExpression(e) ||
        e.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
        lang.declaration(unbox(e.left)) !== d
      )
        continue;
      const p = lang.declaration(unbox(e.right));
      const source = p && ts.isParameter(p) && parameter(p);
      return source
        ? { ...source, doubt: source.doubt ?? doubt(cls, d, source.origin) }
        : undefined;
    }
  };
  const known = new Map<ts.Declaration, Injected | undefined>();
  return (d: ts.Declaration) => {
    if (!known.has(d))
      known.set(
        d,
        ts.isParameter(d)
          ? parameter(d)
          : ts.isPropertyDeclaration(d)
            ? field(d)
            : undefined,
      );
    return known.get(d);
  };
}
