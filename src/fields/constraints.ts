import ts from "typescript";
import { Closure, Failure, Fields, Language, Value, unbox } from "../language";
import { regexInputLimit } from "../pack";

const regexCache = new Map<string, { re: RegExp; limit: number }>();
function testRegex(pattern: string, input: string): boolean | undefined {
  let entry = regexCache.get(pattern);
  if (!entry) {
    entry = { re: new RegExp(pattern), limit: regexInputLimit(pattern) };
    regexCache.set(pattern, entry);
  }
  return input.length > entry.limit ? undefined : entry.re.test(input);
}

type StringConstraints = {
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  notPattern?: string;
  notContains?: readonly string[];
  startsWith?: readonly string[];
  endsWith?: readonly string[];
};

function matchString(
  v: Value,
  spec: StringConstraints,
  requireNonEmpty: boolean,
): boolean | undefined {
  if (typeof v === "string") {
    if (requireNonEmpty && v.length === 0) return false;
    if (spec.minLength !== undefined && v.length < spec.minLength) return false;
    if (spec.maxLength !== undefined && v.length > spec.maxLength) return false;
    if (spec.notContains?.some((sub) => v.includes(sub))) return false;
    if (spec.startsWith && !spec.startsWith.some((p) => v.startsWith(p)))
      return false;
    if (spec.endsWith && !spec.endsWith.some((s) => v.endsWith(s)))
      return false;
    const wanted =
      spec.pattern === undefined ? true : testRegex(spec.pattern, v);
    const banned =
      spec.notPattern === undefined ? false : testRegex(spec.notPattern, v);
    if (wanted === false || banned === true) return false;
    return wanted === undefined || banned === undefined ? undefined : true;
  }
  if (
    v === null ||
    v === undefined ||
    Array.isArray(v) ||
    v instanceof Fields ||
    v instanceof Closure ||
    typeof v !== "object" ||
    isFunctionNode(v)
  )
    return false;
  return undefined;
}
const isFunctionNode = (v: Value) =>
  !!v &&
  typeof v === "object" &&
  "kind" in v &&
  (ts.isFunctionDeclaration(v) ||
    ts.isMethodDeclaration(v) ||
    ts.isFunctionExpression(v) ||
    ts.isArrowFunction(v) ||
    ts.isClassDeclaration(v));

type ObjectBounds = {
  nonEmpty?: boolean;
  maxKeys?: number;
  keyMaxLength?: number;
  keyPattern?: string;
  valueMaxLength?: number;
};

function definiteLiteralKeys(expr?: ts.Expression): Set<string> | undefined {
  if (!expr) return undefined;
  const u = unbox(expr);
  if (!ts.isObjectLiteralExpression(u)) return undefined;
  const keys = new Set<string>();
  for (const p of u.properties) {
    if (ts.isSpreadAssignment(p)) continue;
    if (
      (ts.isPropertyAssignment(p) ||
        ts.isShorthandPropertyAssignment(p) ||
        ts.isMethodDeclaration(p) ||
        ts.isGetAccessorDeclaration(p) ||
        ts.isSetAccessorDeclaration(p)) &&
      (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name))
    ) {
      if (p.name.text === "__proto__" && ts.isPropertyAssignment(p)) continue;
      keys.add(p.name.text);
    }
  }
  return keys;
}

function matchPlainObject(
  v: Value,
  spec: ObjectBounds,
  expr?: ts.Expression,
): boolean | undefined {
  if (v instanceof Fields) {
    let sawUnknown = false;
    const allDefiniteKeys = new Set<string>(v.keys());
    const litKeys = definiteLiteralKeys(expr);
    if (litKeys) for (const k of litKeys) allDefiniteKeys.add(k);
    if (spec.nonEmpty) {
      if (allDefiniteKeys.size === 0) {
        if (v.opaque || v.maybe.size > 0) sawUnknown = true;
        else return false;
      }
    }
    if (spec.maxKeys !== undefined) {
      if (allDefiniteKeys.size > spec.maxKeys) return false;
      if (v.opaque || allDefiniteKeys.size + v.maybe.size > spec.maxKeys)
        sawUnknown = true;
    }
    if (spec.keyMaxLength !== undefined || spec.keyPattern !== undefined) {
      for (const k of allDefiniteKeys) {
        if (spec.keyMaxLength !== undefined && k.length > spec.keyMaxLength)
          return false;
        if (spec.keyPattern !== undefined) {
          const matched = testRegex(spec.keyPattern, k);
          if (matched === false) return false;
          if (matched === undefined) sawUnknown = true;
        }
      }
      for (const k of v.maybe) {
        if (spec.keyMaxLength !== undefined && k.length > spec.keyMaxLength)
          sawUnknown = true;
        if (spec.keyPattern !== undefined && !testRegex(spec.keyPattern, k))
          sawUnknown = true;
      }
      if (v.opaque) sawUnknown = true;
    }
    if (spec.valueMaxLength !== undefined) {
      for (const [, val] of v) {
        if (typeof val === "string" && val.length > spec.valueMaxLength)
          return false;
        if (val instanceof Failure) sawUnknown = true;
      }
      if (v.opaque || v.maybe.size > 0) sawUnknown = true;
    }
    return sawUnknown ? undefined : true;
  }
  if (
    v === null ||
    v === undefined ||
    Array.isArray(v) ||
    v instanceof Closure ||
    typeof v !== "object"
  )
    return false;
  return undefined;
}

function matchArrayBounds(
  lang: Language,
  v: Value[],
  spec: { nonEmpty?: boolean; minItems?: number; maxItems?: number },
): boolean | undefined {
  const elSites = lang.sites.get(v);
  let hasSpread = false;
  let nonSpreadCount = 0;
  for (let i = 0; i < v.length; i++) {
    if (elSites?.[i] && ts.isSpreadElement(elSites[i])) hasSpread = true;
    else nonSpreadCount++;
  }
  let sawUnknown = false;
  if (spec.nonEmpty) {
    if (v.length === 0) return false;
    if (nonSpreadCount === 0) sawUnknown = true;
  }
  if (spec.maxItems !== undefined) {
    if (nonSpreadCount > spec.maxItems) return false;
    if (hasSpread) sawUnknown = true;
  }
  if (spec.minItems !== undefined) {
    if (nonSpreadCount < spec.minItems) {
      if (hasSpread) sawUnknown = true;
      else return false;
    }
  }
  return sawUnknown ? undefined : true;
}

function matchNumber(
  v: Value,
  spec: { min?: number; max?: number; integer?: boolean },
): boolean | undefined {
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return false;
    if (spec.integer && !Number.isInteger(v)) return false;
    if (spec.min !== undefined && v < spec.min) return false;
    if (spec.max !== undefined && v > spec.max) return false;
    return true;
  }
  if (
    v === null ||
    v === undefined ||
    typeof v !== "object" ||
    Array.isArray(v) ||
    v instanceof Fields ||
    v instanceof Closure
  )
    return false;
  return undefined;
}

export {
  matchString,
  isFunctionNode,
  matchPlainObject,
  matchArrayBounds,
  matchNumber,
};
