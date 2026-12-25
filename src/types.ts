import ts from "typescript";
import type { ParamShape, ReturnShape } from "./map-store";

const MAX_FIELDS = 64;
const MAX_TYPE_LEN = 80;

const PROMISE_WRAPPERS = new Set(["Promise", "PromiseLike", "Awaited"]);
const SINGLE_WRAPPERS = new Set([
  "Readonly",
  "NonNullable",
  "Required",
  "Partial",
]);
const ARRAY_WRAPPERS = new Set(["Array", "ReadonlyArray", "Set"]);
const SCALAR_NAMES = new Set([
  "string",
  "number",
  "boolean",
  "bigint",
  "symbol",
  "Date",
  "RegExp",
  "Buffer",
  "Uint8Array",
  "URL",
]);
const NON_ENTITY_NAMES = new Set([
  ...PROMISE_WRAPPERS,
  ...SINGLE_WRAPPERS,
  ...ARRAY_WRAPPERS,
  ...SCALAR_NAMES,
  "Record",
  "Map",
  "WeakMap",
  "WeakSet",
  "Object",
  "object",
  "Function",
  "Pick",
  "Omit",
  "Exclude",
  "Extract",
  "ReturnType",
  "Parameters",
  "Error",
  "unknown",
  "any",
  "never",
  "void",
  "null",
  "undefined",
]);
// Types that stand for the type in their first argument. The project names its
// own; a pack names those of its package, which count only when imported from it.
export type TypeWrappers = {
  names: ReadonlySet<string>;
  imported: ReadonlyMap<string, "single" | "list">;
  // Properties that hold the list of a page, such as "items" in { items, total }
  listKeys: ReadonlySet<string>;
};
const declaredWrappers = new WeakMap<ts.TypeChecker, TypeWrappers>();
export const declareWrappers = (
  checker: ts.TypeChecker,
  wrappers: TypeWrappers,
) => void declaredWrappers.set(checker, wrappers);
const holdsList = (checker: ts.TypeChecker, name: string | undefined) =>
  !!name && !!declaredWrappers.get(checker)?.listKeys.has(name);

function capFields(names: Iterable<string>): { fields: string[]; truncated?: boolean } {
  const unique = [...new Set(names)].filter((n) => n && !n.startsWith("#")).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (unique.length > MAX_FIELDS) {
    return { fields: unique.slice(0, MAX_FIELDS), truncated: true };
  }
  return { fields: unique };
}

function entityNameText(name: ts.EntityName): string {
  return ts.isIdentifier(name) ? name.text : name.right.text;
}

function isPublicMember(member: ts.Node): boolean {
  if (!ts.canHaveModifiers(member)) return true;
  const mods = ts.getModifiers(member);
  if (!mods) return true;
  return !mods.some(
    (m) =>
      m.kind === ts.SyntaxKind.PrivateKeyword ||
      m.kind === ts.SyntaxKind.ProtectedKeyword ||
      m.kind === ts.SyntaxKind.StaticKeyword,
  );
}

function propNameText(name: ts.PropertyName | undefined): string | undefined {
  if (!name) return undefined;
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  return undefined;
}

function extractStringUnion(node: ts.TypeNode | undefined): Set<string> | undefined {
  if (!node) return undefined;
  if (ts.isParenthesizedTypeNode(node)) return extractStringUnion(node.type);
  if (ts.isLiteralTypeNode(node) && ts.isStringLiteralLike(node.literal)) {
    return new Set([node.literal.text]);
  }
  if (ts.isUnionTypeNode(node)) {
    const out = new Set<string>();
    for (const part of node.types) {
      const sub = extractStringUnion(part);
      if (!sub) return undefined;
      for (const s of sub) out.add(s);
    }
    return out;
  }
  return undefined;
}

function resolveTypeSymbol(
  checker: ts.TypeChecker,
  node: ts.EntityName,
): ts.Symbol | undefined {
  let sym = checker.getSymbolAtLocation(node);
  if (!sym) return undefined;
  if (sym.flags & ts.SymbolFlags.Alias) {
    try {
      sym = checker.getAliasedSymbol(sym);
    } catch {
      return sym;
    }
  }
  return sym;
}

function wrapperKind(
  checker: ts.TypeChecker,
  node: ts.EntityName,
): "single" | "list" | undefined {
  const wrappers = declaredWrappers.get(checker);
  if (!wrappers) return undefined;
  if (wrappers.names.has(entityNameText(node))) return "single";
  if (!wrappers.imported.size) return undefined;
  const [root, member] = ts.isQualifiedName(node)
    ? [node.left, node.right.text]
    : [node, undefined];
  for (const d of checker.getSymbolAtLocation(root)?.declarations ?? []) {
    let clause: ts.Node = d;
    while (clause && !ts.isImportDeclaration(clause)) clause = clause.parent;
    if (!clause || !ts.isStringLiteral(clause.moduleSpecifier)) continue;
    const name = ts.isImportSpecifier(d)
      ? !member && (d.propertyName ?? d.name).text
      : ts.isNamespaceImport(d) && member;
    const kind =
      name && wrappers.imported.get(clause.moduleSpecifier.text + "#" + name);
    if (kind) return kind;
  }
  return undefined;
}

export function extractObjectKeysFromExpr(
  expr: ts.Expression | undefined,
): string[] {
  if (!expr) return [];
  let cur = expr;
  while (
    ts.isParenthesizedExpression(cur) ||
    ts.isAsExpression(cur) ||
    ts.isSatisfiesExpression(cur) ||
    ts.isNonNullExpression(cur)
  ) {
    cur = cur.expression;
  }
  if (ts.isArrowFunction(cur) || ts.isFunctionExpression(cur)) {
    if (ts.isBlock(cur.body)) {
      const ret = cur.body.statements.find(ts.isReturnStatement);
      return extractObjectKeysFromExpr(ret?.expression);
    }
    return extractObjectKeysFromExpr(cur.body);
  }
  if (!ts.isObjectLiteralExpression(cur)) return [];
  const keys: string[] = [];
  for (const prop of cur.properties) {
    if (
      ts.isPropertyAssignment(prop) ||
      ts.isShorthandPropertyAssignment(prop)
    ) {
      const name = propNameText(prop.name);
      if (name) keys.push(name);
    }
  }
  return keys;
}

export function extractFieldsFromFactoryCall(
  expr: ts.Expression | undefined,
  fieldsField = "properties",
): string[] {
  if (!expr) return [];
  let cur = expr;
  while (
    ts.isParenthesizedExpression(cur) ||
    ts.isAsExpression(cur) ||
    ts.isSatisfiesExpression(cur)
  ) {
    cur = cur.expression;
  }
  if (!ts.isCallExpression(cur) && !ts.isNewExpression(cur)) return [];
  const arg = cur.arguments?.[0];
  if (!arg || !ts.isObjectLiteralExpression(arg)) return [];
  const prop = arg.properties.find(
    (p): p is ts.PropertyAssignment | ts.ShorthandPropertyAssignment =>
      (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) &&
      propNameText(p.name) === fieldsField,
  );
  if (!prop) return [];
  return extractObjectKeysFromExpr(
    ts.isPropertyAssignment(prop) ? prop.initializer : prop.name,
  );
}

export function extractFieldsFromDeclaration(
  checker: ts.TypeChecker,
  decl: ts.Declaration,
  seen = new Set<ts.Node>(),
): string[] {
  if (seen.has(decl) || seen.size > 32) return [];
  seen.add(decl);
  const fields: string[] = [];
  if (ts.isClassDeclaration(decl) || ts.isInterfaceDeclaration(decl)) {
    for (const clause of decl.heritageClauses ?? []) {
      if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue;
      for (const expr of clause.types) {
        if (ts.isIdentifier(expr.expression)) {
          const sym = resolveTypeSymbol(checker, expr.expression);
          for (const baseDecl of sym?.declarations ?? []) {
            fields.push(...extractFieldsFromDeclaration(checker, baseDecl, seen));
          }
        }
      }
    }
    for (const member of decl.members) {
      if (ts.isConstructorDeclaration(member)) {
        for (const param of member.parameters) {
          if (
            ts.isIdentifier(param.name) &&
            ts.canHaveModifiers(param) &&
            ts.getModifiers(param)?.some(
              (m) =>
                m.kind === ts.SyntaxKind.PublicKeyword ||
                m.kind === ts.SyntaxKind.ReadonlyKeyword,
            ) &&
            isPublicMember(param)
          ) {
            fields.push(param.name.text);
          }
        }
        continue;
      }
      if (
        (ts.isPropertyDeclaration(member) || ts.isPropertySignature(member)) &&
        isPublicMember(member)
      ) {
        const name = propNameText(member.name);
        if (name) fields.push(name);
      }
    }
    return fields;
  }
  if (ts.isTypeAliasDeclaration(decl)) {
    return extractFieldsFromTypeNode(checker, decl.type, seen);
  }
  if (ts.isVariableDeclaration(decl) && decl.initializer) {
    return extractFieldsFromFactoryCall(decl.initializer);
  }
  return fields;
}

function extractFieldsFromTypeNode(
  checker: ts.TypeChecker,
  node: ts.TypeNode,
  seen = new Set<ts.Node>(),
): string[] {
  if (seen.has(node) || seen.size > 32) return [];
  seen.add(node);
  if (ts.isParenthesizedTypeNode(node)) {
    return extractFieldsFromTypeNode(checker, node.type, seen);
  }
  if (ts.isTypeLiteralNode(node)) {
    const out: string[] = [];
    for (const m of node.members) {
      if (ts.isPropertySignature(m)) {
        const name = propNameText(m.name);
        if (name) out.push(name);
      }
    }
    return out;
  }
  if (ts.isIntersectionTypeNode(node)) {
    return node.types.flatMap((t) =>
      extractFieldsFromTypeNode(checker, t, seen),
    );
  }
  if (ts.isTypeQueryNode(node)) {
    const sym = resolveTypeSymbol(checker, node.exprName);
    if (sym?.declarations?.length) {
      return sym.declarations.flatMap((d) =>
        extractFieldsFromDeclaration(checker, d, seen),
      );
    }
    return [];
  }
  if (ts.isTypeReferenceNode(node)) {
    const name = entityNameText(node.typeName);
    const args = node.typeArguments ?? [];
    if (name === "Pick" && args.length >= 2) {
      const keys = extractStringUnion(args[1]);
      if (keys) return [...keys];
    }
    if (name === "Omit" && args.length >= 2) {
      const keys = extractStringUnion(args[1]);
      const base = extractFieldsFromTypeNode(checker, args[0], seen);
      if (keys) return base.filter((f) => !keys.has(f));
    }
    if (
      (SINGLE_WRAPPERS.has(name) ||
        wrapperKind(checker, node.typeName) === "single") &&
      args.length >= 1
    ) {
      return extractFieldsFromTypeNode(checker, args[0], seen);
    }
    const sym = resolveTypeSymbol(checker, node.typeName);
    if (sym?.declarations?.length) {
      return sym.declarations.flatMap((d) =>
        extractFieldsFromDeclaration(checker, d, seen),
      );
    }
  }
  return [];
}

function unwrapNullishTypeNode(node: ts.TypeNode): ts.TypeNode | undefined {
  if (ts.isParenthesizedTypeNode(node)) return unwrapNullishTypeNode(node.type);
  if (ts.isUnionTypeNode(node)) {
    const nonNull = node.types.filter((t) => {
      if (t.kind === ts.SyntaxKind.UndefinedKeyword || t.kind === ts.SyntaxKind.VoidKeyword)
        return false;
      if (ts.isLiteralTypeNode(t) && t.literal.kind === ts.SyntaxKind.NullKeyword)
        return false;
      if (t.kind === ts.SyntaxKind.NullKeyword) return false;
      return true;
    });
    if (nonNull.length === 1) return unwrapNullishTypeNode(nonNull[0]);
    if (nonNull.length === 0) return undefined;
  }
  return node;
}

function unwrapTypeNodeShape(
  checker: ts.TypeChecker,
  raw: ts.TypeNode,
  depth = 0,
): ReturnShape {
  if (depth > 8) return { kind: "unknown", unknown: true };
  const node = unwrapNullishTypeNode(raw);
  if (!node) return { kind: "void", unknown: false };
  if (node.kind === ts.SyntaxKind.VoidKeyword) return { kind: "void", unknown: false };
  if (
    node.kind === ts.SyntaxKind.AnyKeyword ||
    node.kind === ts.SyntaxKind.UnknownKeyword
  ) {
    return { kind: "unknown", unknown: true };
  }
  if (
    node.kind === ts.SyntaxKind.StringKeyword ||
    node.kind === ts.SyntaxKind.NumberKeyword ||
    node.kind === ts.SyntaxKind.BooleanKeyword ||
    node.kind === ts.SyntaxKind.BigIntKeyword ||
    node.kind === ts.SyntaxKind.SymbolKeyword ||
    node.kind === ts.SyntaxKind.NeverKeyword ||
    ts.isLiteralTypeNode(node)
  ) {
    return { kind: "scalar", unknown: false };
  }
  if (ts.isArrayTypeNode(node)) {
    const inner = unwrapTypeNodeShape(checker, node.elementType, depth + 1);
    return {
      kind: "array",
      ...(inner.entity ? { entity: inner.entity } : {}),
      ...(inner.fields?.length ? { fields: inner.fields } : {}),
      ...(inner.truncated ? { truncated: true } : {}),
      unknown: inner.unknown,
    };
  }
  if (ts.isTupleTypeNode(node)) {
    if (node.elements.length === 2) {
      const first = ts.isNamedTupleMember(node.elements[0])
        ? node.elements[0].type
        : node.elements[0];
      const second = ts.isNamedTupleMember(node.elements[1])
        ? node.elements[1].type
        : node.elements[1];
      if (second.kind === ts.SyntaxKind.NumberKeyword) {
        const inner = unwrapTypeNodeShape(checker, first, depth + 1);
        if (inner.kind === "array") {
          return {
            kind: "array",
            ...(inner.entity ? { entity: inner.entity } : {}),
            ...(inner.fields?.length ? { fields: inner.fields } : {}),
            ...(inner.truncated ? { truncated: true } : {}),
            unknown: inner.unknown,
          };
        }
      }
    }
    return { kind: "tuple", unknown: false };
  }
  if (ts.isTypeLiteralNode(node)) {
    let listMember: ts.PropertySignature | undefined;
    for (const m of node.members) {
      if (ts.isPropertySignature(m)) {
        const name = propNameText(m.name);
        if (holdsList(checker, name) && m.type) {
          listMember = m;
          break;
        }
      }
    }
    if (listMember?.type) {
      const inner = unwrapTypeNodeShape(checker, listMember.type, depth + 1);
      if (inner.kind === "array") return inner;
    }
    const { fields, truncated } = capFields(extractFieldsFromTypeNode(checker, node));
    return {
      kind: "object",
      ...(fields.length ? { fields } : {}),
      ...(truncated ? { truncated: true } : {}),
      unknown: false,
    };
  }
  if (ts.isTypeQueryNode(node)) {
    const name = entityNameText(node.exprName);
    const { fields, truncated } = capFields(extractFieldsFromTypeNode(checker, node));
    return {
      kind: "object",
      ...(!NON_ENTITY_NAMES.has(name) ? { entity: name } : {}),
      ...(fields.length ? { fields } : {}),
      ...(truncated ? { truncated: true } : {}),
      unknown: !fields.length && NON_ENTITY_NAMES.has(name),
    };
  }
  if (ts.isTypeReferenceNode(node)) {
    const name = entityNameText(node.typeName);
    const args = node.typeArguments ?? [];
    const wrapper = wrapperKind(checker, node.typeName);
    if (
      PROMISE_WRAPPERS.has(name) ||
      SINGLE_WRAPPERS.has(name) ||
      wrapper === "single"
    ) {
      if (args.length >= 1)
        return unwrapTypeNodeShape(checker, args[0], depth + 1);
      return { kind: "unknown", unknown: true };
    }
    if (ARRAY_WRAPPERS.has(name) || wrapper === "list") {
      if (args.length >= 1) {
        const inner = unwrapTypeNodeShape(checker, args[0], depth + 1);
        return {
          kind: "array",
          ...(inner.entity ? { entity: inner.entity } : {}),
          ...(inner.fields?.length ? { fields: inner.fields } : {}),
          ...(inner.truncated ? { truncated: true } : {}),
          unknown: inner.unknown,
        };
      }
      return { kind: "array", unknown: true };
    }
    if (name === "Pick" || name === "Omit") {
      const base = args[0] ? unwrapTypeNodeShape(checker, args[0], depth + 1) : undefined;
      const { fields, truncated } = capFields(extractFieldsFromTypeNode(checker, node));
      return {
        kind: "object",
        ...(base?.entity ? { entity: base.entity } : {}),
        ...(fields.length ? { fields } : {}),
        ...(truncated ? { truncated: true } : {}),
        unknown: false,
      };
    }
    if (SCALAR_NAMES.has(name)) return { kind: "scalar", unknown: false };
    if (name === "Record" || name === "Map") return { kind: "object", unknown: false };
    if (name === "object" || name === "Object") return { kind: "object", unknown: true };

    const sym = resolveTypeSymbol(checker, node.typeName);
    // The caller decides what T is.
    if (sym?.declarations?.some(ts.isTypeParameterDeclaration))
      return { kind: "unknown", unknown: true };
    const aliasDecl = sym?.declarations?.find(ts.isTypeAliasDeclaration);
    if (aliasDecl) {
      const inner = unwrapTypeNodeShape(checker, aliasDecl.type, depth + 1);
      if (
        inner.kind === "object" &&
        !inner.entity &&
        !NON_ENTITY_NAMES.has(name)
      ) {
        return { ...inner, entity: name };
      }
      return inner;
    }
    const { fields, truncated } = capFields(extractFieldsFromTypeNode(checker, node));
    return {
      kind: "object",
      ...(!NON_ENTITY_NAMES.has(name) ? { entity: name } : {}),
      ...(fields.length ? { fields } : {}),
      ...(truncated ? { truncated: true } : {}),
      unknown: false,
    };
  }
  if (ts.isUnionTypeNode(node)) {
    const shapes = node.types.map((t) => unwrapTypeNodeShape(checker, t, depth + 1));
    if (shapes.every((s) => s.kind === "scalar")) return { kind: "scalar", unknown: false };
    return { kind: "unknown", unknown: true };
  }
  if (ts.isIntersectionTypeNode(node)) {
    const { fields, truncated } = capFields(extractFieldsFromTypeNode(checker, node));
    return {
      kind: "object",
      ...(fields.length ? { fields } : {}),
      ...(truncated ? { truncated: true } : {}),
      unknown: fields.length === 0,
    };
  }
  return { kind: "unknown", unknown: true };
}

function unwrapCheckerType(
  checker: ts.TypeChecker,
  raw: ts.Type,
  depth = 0,
): ReturnShape {
  if (depth > 8) return { kind: "unknown", unknown: true };
  const t = checker.getNonNullableType(raw);
  if (t.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)) {
    return { kind: "void", unknown: false };
  }
  if (
    t.flags &
    (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter)
  ) {
    return { kind: "unknown", unknown: true };
  }
  if (
    t.flags &
    (ts.TypeFlags.StringLike |
      ts.TypeFlags.NumberLike |
      ts.TypeFlags.BooleanLike |
      ts.TypeFlags.BigIntLike |
      ts.TypeFlags.ESSymbolLike |
      ts.TypeFlags.Never)
  ) {
    return { kind: "scalar", unknown: false };
  }
  const symName = t.getSymbol()?.getName();
  if (
    symName &&
    (PROMISE_WRAPPERS.has(symName) ||
      SINGLE_WRAPPERS.has(symName) ||
      declaredWrappers.get(checker)?.names.has(symName))
  ) {
    const typeArgs = checker.getTypeArguments(t as ts.TypeReference);
    if (typeArgs.length >= 1)
      return unwrapCheckerType(checker, typeArgs[0], depth + 1);
    return { kind: "unknown", unknown: true };
  }
  if (
    checker.isArrayType(t) ||
    (symName && ARRAY_WRAPPERS.has(symName))
  ) {
    const typeArgs = checker.getTypeArguments(t as ts.TypeReference);
    if (typeArgs.length >= 1) {
      const inner = unwrapCheckerType(checker, typeArgs[0], depth + 1);
      return {
        kind: "array",
        ...(inner.entity ? { entity: inner.entity } : {}),
        ...(inner.fields?.length ? { fields: inner.fields } : {}),
        ...(inner.truncated ? { truncated: true } : {}),
        unknown: inner.unknown,
      };
    }
    return { kind: "array", unknown: true };
  }
  if (checker.isTupleType(t)) {
    return { kind: "tuple", unknown: false };
  }
  if (t.flags & ts.TypeFlags.Object) {
    const props = checker
      .getPropertiesOfType(t)
      .filter((p) => {
        const decl = p.valueDeclaration ?? p.declarations?.[0];
        if (!decl) return true;
        if (ts.isMethodDeclaration(decl) || ts.isMethodSignature(decl)) return false;
        return isPublicMember(decl);
      })
      .map((p) => p.getName());
    const { fields, truncated } = capFields(props);
    const entity =
      symName && symName !== "__type" && symName !== "__object" && !NON_ENTITY_NAMES.has(symName)
        ? symName
        : undefined;
    if (!entity && !fields.length) return { kind: "unknown", unknown: true };
    return {
      kind: "object",
      ...(entity ? { entity } : {}),
      ...(fields.length ? { fields } : {}),
      ...(truncated ? { truncated: true } : {}),
      unknown: false,
    };
  }
  return { kind: "unknown", unknown: true };
}

function findEnclosingClass(node: ts.Node): ts.ClassDeclaration | undefined {
  let cur: ts.Node | undefined = node.parent;
  while (cur) {
    if (ts.isClassDeclaration(cur)) return cur;
    cur = cur.parent;
  }
  return undefined;
}

function findMemberMethod(
  decl: ts.ClassDeclaration | ts.InterfaceDeclaration,
  methodName: string,
): ts.SignatureDeclaration | undefined {
  for (const m of decl.members) {
    if (
      (ts.isMethodDeclaration(m) || ts.isMethodSignature(m)) &&
      propNameText(m.name) === methodName
    ) {
      return m;
    }
  }
  return undefined;
}

function findPropertyTypeNode(
  cls: ts.ClassDeclaration,
  propName: string,
): ts.TypeNode | undefined {
  for (const m of cls.members) {
    if (ts.isPropertyDeclaration(m) && propNameText(m.name) === propName) {
      return m.type;
    }
    if (ts.isConstructorDeclaration(m)) {
      for (const p of m.parameters) {
        if (ts.isIdentifier(p.name) && p.name.text === propName) return p.type;
      }
    }
  }
  return undefined;
}

function isNullishExpr(expr: ts.Expression): boolean {
  if (expr.kind === ts.SyntaxKind.NullKeyword) return true;
  if (ts.isIdentifier(expr) && expr.text === "undefined") return true;
  if (ts.isVoidExpression(expr)) return true;
  return false;
}

function inferExpressionShape(
  checker: ts.TypeChecker,
  raw: ts.Expression,
  cls: ts.ClassDeclaration | undefined,
  seen: Set<ts.Node>,
  depth = 0,
): ReturnShape | "nullish" {
  if (depth > 8 || seen.has(raw)) return { kind: "unknown", unknown: true };
  let expr = raw;
  while (
    ts.isParenthesizedExpression(expr) ||
    ts.isAwaitExpression(expr) ||
    ts.isNonNullExpression(expr)
  ) {
    expr = expr.expression;
  }
  if (ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr)) {
    const typed = unwrapTypeNodeShape(checker, expr.type);
    if (!typed.unknown) return typed;
    return inferExpressionShape(checker, expr.expression, cls, seen, depth + 1);
  }
  if (isNullishExpr(expr)) return "nullish";
  if (
    ts.isStringLiteralLike(expr) ||
    ts.isTemplateExpression(expr) ||
    ts.isNumericLiteral(expr) ||
    ts.isBigIntLiteral(expr) ||
    expr.kind === ts.SyntaxKind.TrueKeyword ||
    expr.kind === ts.SyntaxKind.FalseKeyword
  ) {
    return { kind: "scalar", unknown: false };
  }
  if (ts.isPrefixUnaryExpression(expr)) {
    return { kind: "scalar", unknown: false };
  }
  if (ts.isBinaryExpression(expr)) {
    const op = expr.operatorToken.kind;
    if (
      op === ts.SyntaxKind.QuestionQuestionToken ||
      op === ts.SyntaxKind.BarBarToken
    ) {
      const left = inferExpressionShape(checker, expr.left, cls, seen, depth + 1);
      const right = inferExpressionShape(checker, expr.right, cls, seen, depth + 1);
      if (left === "nullish") return right;
      if (right === "nullish") return left;
      if (!left.unknown) return left;
      return right;
    }
    if (
      op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
      op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
      op === ts.SyntaxKind.EqualsEqualsToken ||
      op === ts.SyntaxKind.ExclamationEqualsToken ||
      op === ts.SyntaxKind.LessThanToken ||
      op === ts.SyntaxKind.LessThanEqualsToken ||
      op === ts.SyntaxKind.GreaterThanToken ||
      op === ts.SyntaxKind.GreaterThanEqualsToken ||
      op === ts.SyntaxKind.PlusToken ||
      op === ts.SyntaxKind.MinusToken ||
      op === ts.SyntaxKind.AsteriskToken ||
      op === ts.SyntaxKind.SlashToken
    ) {
      return { kind: "scalar", unknown: false };
    }
    return { kind: "unknown", unknown: true };
  }
  if (ts.isConditionalExpression(expr)) {
    const a = inferExpressionShape(checker, expr.whenTrue, cls, seen, depth + 1);
    const b = inferExpressionShape(checker, expr.whenFalse, cls, seen, depth + 1);
    if (a === "nullish") return b;
    if (b === "nullish") return a;
    if (!a.unknown && !b.unknown && a.kind === b.kind && a.entity === b.entity) {
      return a;
    }
    return { kind: "unknown", unknown: true };
  }
  if (ts.isObjectLiteralExpression(expr)) {
    for (const p of expr.properties) {
      if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) {
        const name = propNameText(p.name);
        if (holdsList(checker, name)) {
          const valExpr = ts.isPropertyAssignment(p) ? p.initializer : p.name;
          const inner = inferExpressionShape(checker, valExpr, cls, seen, depth + 1);
          if (inner !== "nullish" && inner.kind === "array" && !inner.unknown) {
            return inner;
          }
        }
      }
    }
    const keys: string[] = [];
    let hasSpread = false;
    for (const p of expr.properties) {
      if (ts.isSpreadAssignment(p)) {
        hasSpread = true;
        const spreadShape = inferExpressionShape(
          checker,
          p.expression,
          cls,
          seen,
          depth + 1,
        );
        if (spreadShape !== "nullish" && spreadShape.fields?.length) {
          keys.push(...spreadShape.fields);
        }
      } else if (
        ts.isPropertyAssignment(p) ||
        ts.isShorthandPropertyAssignment(p)
      ) {
        const name = propNameText(p.name);
        if (name) keys.push(name);
      }
    }
    if (!keys.length && hasSpread) return { kind: "unknown", unknown: true };
    const { fields, truncated } = capFields(keys);
    return {
      kind: "object",
      ...(fields.length ? { fields } : {}),
      ...(truncated ? { truncated: true } : {}),
      unknown: false,
    };
  }
  if (ts.isArrayLiteralExpression(expr)) {
    if (!expr.elements.length) return { kind: "array", unknown: false };
    const first = expr.elements[0];
    if (ts.isSpreadElement(first)) {
      const inner = inferExpressionShape(
        checker,
        first.expression,
        cls,
        seen,
        depth + 1,
      );
      if (inner !== "nullish" && inner.kind === "array") return inner;
      return { kind: "array", unknown: false };
    }
    const elem = inferExpressionShape(checker, first, cls, seen, depth + 1);
    if (elem !== "nullish" && !elem.unknown) {
      return {
        kind: "array",
        ...(elem.entity ? { entity: elem.entity } : {}),
        ...(elem.fields?.length ? { fields: elem.fields } : {}),
        ...(elem.truncated ? { truncated: true } : {}),
        unknown: false,
      };
    }
    return { kind: "array", unknown: false };
  }
  if (ts.isNewExpression(expr)) {
    const target = expr.expression;
    const name = ts.isIdentifier(target)
      ? target.text
      : ts.isPropertyAccessExpression(target)
        ? target.name.text
        : undefined;
    if (name && SCALAR_NAMES.has(name)) return { kind: "scalar", unknown: false };
    if (name && ts.isIdentifier(target)) {
      const sym = resolveTypeSymbol(checker, target);
      const declFields = sym?.declarations?.flatMap((d) =>
        extractFieldsFromDeclaration(checker, d),
      );
      const { fields, truncated } = capFields(declFields ?? []);
      return {
        kind: "object",
        ...(!NON_ENTITY_NAMES.has(name) ? { entity: name } : {}),
        ...(fields.length ? { fields } : {}),
        ...(truncated ? { truncated: true } : {}),
        unknown: false,
      };
    }
    return { kind: "object", unknown: false };
  }
  if (ts.isIdentifier(expr)) {
    const sym = resolveTypeSymbol(checker, expr);
    const decl = sym?.valueDeclaration ?? sym?.declarations?.[0];
    if (decl && !seen.has(decl)) {
      seen.add(decl);
      if ((ts.isVariableDeclaration(decl) || ts.isParameter(decl)) && decl.type) {
        const typed = unwrapTypeNodeShape(checker, decl.type);
        if (!typed.unknown) return typed;
      }
      if (ts.isVariableDeclaration(decl) && decl.initializer) {
        return inferExpressionShape(
          checker,
          decl.initializer,
          cls,
          seen,
          depth + 1,
        );
      }
    }
    const cType = checker.getTypeAtLocation(expr);
    return unwrapCheckerType(checker, cType);
  }
  if (ts.isCallExpression(expr)) {
    const callee = expr.expression;
    if (ts.isPropertyAccessExpression(callee)) {
      const mName = callee.name.text;
      if (callee.expression.kind === ts.SyntaxKind.ThisKeyword && cls) {
        const target = findMemberMethod(cls, mName);
        if (target) return extractReturnShape(checker, target, seen);
      }
      if (
        ts.isPropertyAccessExpression(callee.expression) &&
        callee.expression.expression.kind === ts.SyntaxKind.ThisKeyword &&
        cls
      ) {
        const propType = findPropertyTypeNode(cls, callee.expression.name.text);
        if (propType && ts.isTypeReferenceNode(propType)) {
          const sym = resolveTypeSymbol(checker, propType.typeName);
          for (const d of sym?.declarations ?? []) {
            if (ts.isClassDeclaration(d) || ts.isInterfaceDeclaration(d)) {
              const target = findMemberMethod(d, mName);
              if (target) return extractReturnShape(checker, target, seen);
            }
          }
        }
      }
    } else if (ts.isIdentifier(callee)) {
      const sym = resolveTypeSymbol(checker, callee);
      const decl = sym?.valueDeclaration ?? sym?.declarations?.[0];
      if (decl && ts.isFunctionDeclaration(decl)) {
        return extractReturnShape(checker, decl, seen);
      }
      if (
        decl &&
        ts.isVariableDeclaration(decl) &&
        decl.initializer &&
        (ts.isArrowFunction(decl.initializer) ||
          ts.isFunctionExpression(decl.initializer))
      ) {
        return extractReturnShape(checker, decl.initializer, seen);
      }
    }
    const cType = checker.getTypeAtLocation(expr);
    return unwrapCheckerType(checker, cType);
  }
  const cType = checker.getTypeAtLocation(expr);
  return unwrapCheckerType(checker, cType);
}

function inferBodyReturnShape(
  checker: ts.TypeChecker,
  fn: ts.SignatureDeclaration,
  seen: Set<ts.Node>,
): ReturnShape {
  if (
    !ts.isMethodDeclaration(fn) &&
    !ts.isFunctionDeclaration(fn) &&
    !ts.isFunctionExpression(fn) &&
    !ts.isArrowFunction(fn)
  ) {
    return { kind: "unknown", unknown: true };
  }
  if (!fn.body) return { kind: "unknown", unknown: true };
  const cls = findEnclosingClass(fn);
  if (!ts.isBlock(fn.body)) {
    const inferred = inferExpressionShape(checker, fn.body, cls, seen);
    return inferred === "nullish" ? { kind: "void", unknown: false } : inferred;
  }
  const returns: ts.Expression[] = [];
  const collect = (node: ts.Node) => {
    if (ts.isReturnStatement(node)) {
      if (node.expression) returns.push(node.expression);
      return;
    }
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
    ts.forEachChild(node, collect);
  };
  ts.forEachChild(fn.body, collect);
  if (!returns.length) return { kind: "void", unknown: false };

  const shapes: ReturnShape[] = [];
  for (const retExpr of returns) {
    const inferred = inferExpressionShape(checker, retExpr, cls, seen);
    if (inferred === "nullish") continue;
    if (inferred.unknown) return { kind: "unknown", unknown: true };
    shapes.push(inferred);
  }
  if (!shapes.length) return { kind: "void", unknown: false };
  const first = shapes[0];
  for (let i = 1; i < shapes.length; i++) {
    if (shapes[i].kind !== first.kind) return { kind: "unknown", unknown: true };
    if (shapes[i].entity && first.entity && shapes[i].entity !== first.entity) {
      return { kind: "unknown", unknown: true };
    }
  }
  if (first.kind === "object" || first.kind === "array") {
    const entity = shapes.find((s) => s.entity)?.entity;
    const allFields = shapes.flatMap((s) => s.fields ?? []);
    const { fields, truncated } = capFields(allFields);
    return {
      kind: first.kind,
      ...(entity ? { entity } : {}),
      ...(fields.length ? { fields } : {}),
      ...(truncated ? { truncated: true } : {}),
      unknown: false,
    };
  }
  return first;
}

export function extractReturnShape(
  checker: ts.TypeChecker,
  fn: ts.SignatureDeclaration,
  seen = new Set<ts.Node>(),
): ReturnShape {
  if (seen.has(fn) || seen.size > 32) return { kind: "unknown", unknown: true };
  seen.add(fn);
  if (fn.type) return unwrapTypeNodeShape(checker, fn.type);
  const sig = checker.getSignatureFromDeclaration(fn);
  if (sig) {
    const ret = checker.getReturnTypeOfSignature(sig);
    const fromChecker = unwrapCheckerType(checker, ret);
    if (!fromChecker.unknown) return fromChecker;
  }
  return inferBodyReturnShape(checker, fn, seen);
}

function formatTypeText(node: ts.TypeNode | undefined): string {
  if (!node) return "unknown";
  const text = node.getText().replace(/\s+/g, " ").trim();
  return text.length > MAX_TYPE_LEN ? text.slice(0, MAX_TYPE_LEN - 1) + "…" : text;
}

export function extractParams(
  checker: ts.TypeChecker,
  fn: ts.SignatureDeclaration,
): ParamShape[] {
  const params: ParamShape[] = [];
  for (let i = 0; i < fn.parameters.length; i++) {
    const p = fn.parameters[i];
    const name = ts.isIdentifier(p.name) ? p.name.text : "param" + i;
    if (name === "this") continue;
    const optional = Boolean(p.questionToken || p.initializer);
    params.push({
      name,
      type: formatTypeText(p.type),
      ...(optional ? { optional: true } : {}),
    });
  }
  return params;
}

export function extractEntityFields(
  checker: ts.TypeChecker,
  cls: ts.ClassDeclaration,
): { fields: string[]; truncated?: boolean } {
  return capFields(extractFieldsFromDeclaration(checker, cls));
}

export function capEntityFields(names: Iterable<string>): {
  fields: string[];
  truncated?: boolean;
} {
  return capFields(names);
}
