import ts from "typescript";
import { Failure, Language, unbox } from "../language";
import { sqlValuesAreBound } from "../sql-text";

function mayBeEmptyList(
  lang: Language,
  expr: ts.Expression,
  depth = 0,
): boolean {
  const e = unbox(expr);
  if (ts.isArrayLiteralExpression(e))
    return e.elements.every((item) => {
      if (!ts.isSpreadElement(item)) return false;
      const v = lang.value(item.expression);
      return !Array.isArray(v) || !v.length;
    });
  if (ts.isConditionalExpression(e))
    return [e.whenTrue, e.whenFalse].some((x) => mayBeEmptyList(lang, x, depth));
  if (ts.isBinaryExpression(e)) return mayBeEmptyList(lang, e.right, depth);
  const d = depth < 8 && ts.isIdentifier(e) && lang.declaration(e);
  return Boolean(
    d &&
      ts.isVariableDeclaration(d) &&
      d.initializer &&
      mayBeEmptyList(lang, d.initializer, depth + 1),
  );
}
function isGuaranteedNonNullishExpression(expr: ts.Expression): boolean {
  const u = unbox(expr);
  return (
    ts.isObjectLiteralExpression(u) ||
    ts.isArrayLiteralExpression(u) ||
    ts.isFunctionExpression(u) ||
    ts.isArrowFunction(u) ||
    ts.isClassExpression(u) ||
    ts.isNewExpression(u) ||
    ts.isStringLiteral(u) ||
    ts.isNoSubstitutionTemplateLiteral(u) ||
    ts.isTemplateExpression(u) ||
    ts.isNumericLiteral(u) ||
    ts.isBigIntLiteral(u) ||
    ts.isRegularExpressionLiteral(u) ||
    u.kind === ts.SyntaxKind.TrueKeyword ||
    u.kind === ts.SyntaxKind.FalseKeyword
  );
}

function isStringishExpr(
  lang: Language,
  expr: ts.Expression,
  depth = 0,
): boolean {
  if (depth > 8) return false;
  const e = unbox(expr);
  if (
    ts.isStringLiteral(e) ||
    ts.isNoSubstitutionTemplateLiteral(e) ||
    ts.isTemplateExpression(e)
  )
    return true;
  if (
    ts.isBinaryExpression(e) &&
    e.operatorToken.kind === ts.SyntaxKind.PlusToken
  )
    return (
      isStringishExpr(lang, e.left, depth + 1) ||
      isStringishExpr(lang, e.right, depth + 1)
    );
  const v = lang.value(e);
  return typeof v === "string";
}

function isGuaranteedTruthy(
  lang: Language,
  expr: ts.Expression,
  depth = 0,
  seen = new Set<ts.Node>(),
): boolean {
  if (depth > 8 || seen.has(expr)) return false;
  seen.add(expr);
  try {
    const e = unbox(expr);
    if (
      ts.isObjectLiteralExpression(e) ||
      ts.isArrayLiteralExpression(e) ||
      ts.isArrowFunction(e) ||
      ts.isFunctionExpression(e) ||
      ts.isClassExpression(e) ||
      ts.isNewExpression(e) ||
      ts.isRegularExpressionLiteral(e) ||
      e.kind === ts.SyntaxKind.TrueKeyword
    )
      return true;
    if (ts.isStringLiteralLike(e)) return e.text.length > 0;
    if (ts.isNumericLiteral(e)) return Number(e.text) !== 0;
    if (ts.isIdentifier(e)) {
      const d = lang.declaration(e);
      if (
        d &&
        ts.isVariableDeclaration(d) &&
        d.initializer &&
        d.parent.flags & ts.NodeFlags.Const &&
        d.getSourceFile() === e.getSourceFile() &&
        !lang.modified(d)
      )
        return isGuaranteedTruthy(lang, d.initializer, depth + 1, seen);
    }
    return false;
  } finally {
    seen.delete(expr);
  }
}

function exprNoInterpolatedString(
  lang: Language,
  expr: ts.Expression,
  allowObject = false,
  depth = 0,
): boolean | undefined {
  if (depth > 8) return;
  lang.tick();
  const e = unbox(expr);
  if (
    ts.isStringLiteral(e) ||
    ts.isNoSubstitutionTemplateLiteral(e) ||
    ts.isTaggedTemplateExpression(e)
  )
    return true;
  if (allowObject && ts.isObjectLiteralExpression(e)) {
    let hasSpread = false;
    for (const prop of e.properties) {
      if (ts.isSpreadAssignment(prop)) {
        hasSpread = true;
        continue;
      }
      if (ts.isPropertyAssignment(prop)) {
        const init = unbox(prop.initializer);
        if (
          ts.isTemplateExpression(init) ||
          (ts.isBinaryExpression(init) &&
            init.operatorToken.kind === ts.SyntaxKind.PlusToken)
        ) {
          const r = exprNoInterpolatedString(lang, init, false, depth + 1);
          if (r === false) return false;
        }
      }
    }
    return hasSpread ? undefined : true;
  }
  if (ts.isTemplateExpression(e)) {
    for (const span of e.templateSpans) {
      const v = lang.value(span.expression);
      if (v instanceof Failure) return false;
    }
    return true;
  }
  if (
    ts.isBinaryExpression(e) &&
    e.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    if (!isStringishExpr(lang, e.left) && !isStringishExpr(lang, e.right))
      return;
    const lv = lang.value(e.left);
    const rv = lang.value(e.right);
    if (lv instanceof Failure || rv instanceof Failure) return false;
    return true;
  }
  if (ts.isIdentifier(e)) {
    const d = lang.declaration(e);
    if (
      d &&
      ts.isVariableDeclaration(d) &&
      d.initializer &&
      d.parent.flags & ts.NodeFlags.Const &&
      d.getSourceFile() === e.getSourceFile() &&
      !lang.modified(d)
    )
      return exprNoInterpolatedString(lang, d.initializer, allowObject, depth + 1);
    return;
  }
  return;
}

// The text has open parts. For SQL only those at the place of a value count.
function sqlTextIsBound(
  lang: Language,
  arg: ts.Expression,
  allowObject: boolean,
  everyStatement: boolean,
): boolean | undefined {
  let e = unbox(arg);
  for (let i = 0; i < 8 && ts.isIdentifier(e); i++) {
    const d = lang.declaration(e);
    if (!d || !ts.isVariableDeclaration(d) || !d.initializer) return;
    e = unbox(d.initializer);
  }
  if (!allowObject || !ts.isObjectLiteralExpression(e))
    return sqlValuesAreBound(lang, e, everyStatement);
  let result: boolean | undefined = true;
  for (const prop of e.properties) {
    if (ts.isSpreadAssignment(prop)) result = undefined;
    if (
      !ts.isPropertyAssignment(prop) ||
      exprNoInterpolatedString(lang, prop.initializer) !== false
    )
      continue;
    const own = sqlValuesAreBound(lang, prop.initializer, everyStatement);
    if (own === false) return false;
    if (own === undefined) result = undefined;
  }
  return result;
}

function exprNotString(
  lang: Language,
  expr: ts.Expression,
  depth = 0,
): boolean | undefined {
  if (depth > 8) return;
  lang.tick();
  const e = unbox(expr);
  if (
    ts.isStringLiteral(e) ||
    ts.isNoSubstitutionTemplateLiteral(e) ||
    ts.isTemplateExpression(e)
  )
    return false;
  if (
    ts.isTaggedTemplateExpression(e) ||
    ts.isObjectLiteralExpression(e) ||
    ts.isArrayLiteralExpression(e) ||
    ts.isNewExpression(e)
  )
    return true;
  if (
    ts.isBinaryExpression(e) &&
    e.operatorToken.kind === ts.SyntaxKind.PlusToken &&
    (isStringishExpr(lang, e.left) || isStringishExpr(lang, e.right))
  )
    return false;
  if (ts.isIdentifier(e)) {
    const d = lang.declaration(e);
    if (
      d &&
      ts.isVariableDeclaration(d) &&
      d.initializer &&
      d.parent.flags & ts.NodeFlags.Const &&
      d.getSourceFile() === e.getSourceFile() &&
      !lang.modified(d)
    )
      return exprNotString(lang, d.initializer, depth + 1);
  }
  const v = lang.value(e);
  if (typeof v === "string") return false;
  if (!(v instanceof Failure) && v !== undefined && v !== null) return true;
  return;
}

export {
  mayBeEmptyList,
  isGuaranteedNonNullishExpression,
  isGuaranteedTruthy,
  exprNoInterpolatedString,
  sqlTextIsBound,
  exprNotString,
};
