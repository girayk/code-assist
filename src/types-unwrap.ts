import ts from "typescript";
import type { ReturnShape } from "./map-store";
import {
  PROMISE_WRAPPERS,
  SINGLE_WRAPPERS,
  ARRAY_WRAPPERS,
  SCALAR_NAMES,
  NON_ENTITY_NAMES,
  declaredWrappers,
  holdsList,
  entityNameText,
  wrapperKind,
} from "./types-wrappers";
import {
  capFields,
  isPublicMember,
  propNameText,
  resolveTypeSymbol,
  extractFieldsFromTypeNode,
} from "./types-fields";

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

export { unwrapTypeNodeShape, unwrapCheckerType };
