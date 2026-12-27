import ts from "typescript";
import { SINGLE_WRAPPERS, entityNameText, wrapperKind } from "./types-wrappers";

const MAX_FIELDS = 64;

function capFields(names: Iterable<string>): { fields: string[]; truncated?: boolean } {
  const unique = [...new Set(names)].filter((n) => n && !n.startsWith("#")).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (unique.length > MAX_FIELDS) {
    return { fields: unique.slice(0, MAX_FIELDS), truncated: true };
  }
  return { fields: unique };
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

export {
  capFields,
  isPublicMember,
  propNameText,
  resolveTypeSymbol,
  extractFieldsFromTypeNode,
};
