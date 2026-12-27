import ts from "typescript";
import type { ParamShape, ReturnShape } from "./map-store";
import { SCALAR_NAMES, NON_ENTITY_NAMES, holdsList } from "./types/wrappers";
import {
  capFields,
  propNameText,
  resolveTypeSymbol,
  extractFieldsFromDeclaration,
} from "./types/fields";
import { unwrapTypeNodeShape, unwrapCheckerType } from "./types/unwrap";
export { declareWrappers } from "./types/wrappers";
export type { TypeWrappers } from "./types/wrappers";
export {
  extractObjectKeysFromExpr,
  extractFieldsFromFactoryCall,
  extractFieldsFromDeclaration,
} from "./types/fields";

const MAX_TYPE_LEN = 80;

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
