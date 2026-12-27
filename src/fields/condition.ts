import ts from "typescript";
import {
  Closure,
  Failure,
  Fields,
  Language,
  Value,
  guaranteedPresent,
} from "../language";
import { Selector } from "../pack";

type Check = NonNullable<Selector["checks"]>[number];
type WhenArg = NonNullable<Check["whenArg"]>;

function readFieldPath(
  root: Fields,
  fieldPath: string,
): { value: Value; expr?: ts.Expression; presentOwn: boolean } {
  if (!fieldPath.includes(".")) {
    return {
      value: root.read(fieldPath),
      expr: root.expressions.get(fieldPath),
      presentOwn: root.has(fieldPath),
    };
  }
  const segs = fieldPath.split(".");
  let cur: Fields = root;
  for (let i = 0; i < segs.length - 1; i++) {
    const next = cur.read(segs[i]);
    if (next instanceof Fields) {
      cur = next;
      continue;
    }
    if (next instanceof Failure) {
      return { value: next, presentOwn: false };
    }
    return { value: undefined, presentOwn: false };
  }
  const leaf = segs[segs.length - 1];
  return {
    value: cur.read(leaf),
    expr: cur.expressions.get(leaf),
    presentOwn: cur.has(leaf),
  };
}

function matchesLiteral(
  v: Value,
  lit: string | number | boolean | null,
): boolean | undefined {
  if (v === lit) return true;
  if (Array.isArray(v)) {
    if (v.includes(lit)) return true;
    if (v.some((el) => el instanceof Failure)) return undefined;
    return false;
  }
  return false;
}

function checkWhenArg(
  lang: Language,
  args: readonly ts.Expression[],
  when: WhenArg,
): boolean | undefined {
  if (args.slice(0, when.argument + 1).some(ts.isSpreadElement)) return;
  const argExpr = args[when.argument];
  let val: Value = argExpr ? lang.value(argExpr) : undefined;
  let fieldExpr: ts.Expression | undefined = argExpr;
  let fieldUncertainIfUndefined = false;
  if (when.field) {
    fieldExpr = undefined;
    if (val instanceof Failure) return;
    if (val instanceof Fields) {
      const read = readFieldPath(val, when.field);
      fieldExpr = read.expr;
      fieldUncertainIfUndefined = false;
      val = read.value;
    } else if (
      val === undefined ||
      val === null ||
      typeof val !== "object" ||
      Array.isArray(val) ||
      val instanceof Closure ||
      "kind" in val
    ) {
      val = undefined;
    } else {
      return;
    }
  }
  if (when.present) {
    if (val instanceof Failure)
      return fieldExpr && guaranteedPresent(lang, fieldExpr) ? true : undefined;
    if (val !== undefined && val !== null) return true;
    if (val === undefined && fieldUncertainIfUndefined) return;
    return false;
  }
  if (when.absent) {
    if (val instanceof Failure)
      return fieldExpr && guaranteedPresent(lang, fieldExpr)
        ? false
        : undefined;
    if (val !== undefined && val !== null) return false;
    if (val === undefined && fieldUncertainIfUndefined) return;
    return true;
  }
  if (val instanceof Failure) return;
  if (val === undefined && fieldUncertainIfUndefined) return;
  if (when.equals !== undefined) return matchesLiteral(val, when.equals);
  if (when.notEquals !== undefined) {
    const m = matchesLiteral(val, when.notEquals);
    return m === undefined ? undefined : !m;
  }
  return true;
}

export { type Check, readFieldPath, checkWhenArg };
