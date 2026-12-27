import ts from "typescript";
import {
  Closure,
  Failure,
  Fields,
  Language,
  Value,
  guaranteedPresent,
} from "./language";
import {
  matchString,
  matchPlainObject,
  matchArrayBounds,
  matchNumber,
} from "./fields-constraints";
import { matchFunction } from "./fields-function";
import { matchInstanceOf } from "./fields-instance-of";
import {
  mayBeEmptyList,
  isGuaranteedTruthy,
  exprNotString,
} from "./fields-expression";
import { type Check, readFieldPath } from "./fields-condition";

function matchFieldKind(
  lang: Language,
  kind:
    | "string"
    | "nonEmptyString"
    | "notString"
    | "function"
    | "array"
    | "plainObject"
    | "number"
    | "boolean"
    | "instanceOf"
    | "oneOf",
  v: Value,
  check: Check,
  expr?: ts.Expression,
): boolean | undefined {
  if (kind === "oneOf") {
    if (
      typeof v === "string" ||
      typeof v === "number" ||
      typeof v === "boolean"
    )
      return check.values!.includes(v);
    if (Array.isArray(v) && check.allowArray) {
      if (v.length === 0) return false;
      let sawUnknown = false;
      for (const el of v) {
        if (el instanceof Failure) {
          sawUnknown = true;
          continue;
        }
        if (
          typeof el === "string" ||
          typeof el === "number" ||
          typeof el === "boolean"
        ) {
          if (!check.values!.includes(el)) return false;
        } else {
          return false;
        }
      }
      return sawUnknown ? undefined : true;
    }
    return false;
  }
  if (kind === "string") return matchString(v, check, false);
  if (kind === "nonEmptyString") return matchString(v, check, true);
  if (kind === "notString") {
    if (typeof v === "string") return false;
    if (
      v === null ||
      v === undefined ||
      typeof v === "number" ||
      typeof v === "boolean" ||
      Array.isArray(v) ||
      v instanceof Fields ||
      v instanceof Closure ||
      (typeof v === "object" && "kind" in v)
    )
      return true;
    return undefined;
  }
  if (kind === "number") return matchNumber(v, check);
  if (kind === "boolean") {
    if (typeof v === "boolean") return true;
    if (
      v === null ||
      v === undefined ||
      Array.isArray(v) ||
      v instanceof Fields ||
      v instanceof Closure ||
      typeof v !== "object"
    )
      return false;
    return undefined;
  }
  if (kind === "instanceOf") {
    return matchInstanceOf(lang, v, expr, {
      classes: check.classes!,
      from: check.instanceFrom,
    });
  }
  if (kind === "array") {
    if (Array.isArray(v)) {
      const boundsOk = matchArrayBounds(lang, v, check);
      if (boundsOk === false) return false;
      let sawUnknown = boundsOk === undefined;
      if (check.itemExpect) {
        const elSites = lang.sites.get(v);
        const itemCheck: Check = {
          ...check,
          nonEmpty: false,
          minItems: undefined,
          maxItems: undefined,
        };
        for (let i = 0; i < v.length; i++) {
          const elSite = elSites?.[i];
          if (elSite && ts.isSpreadElement(elSite)) {
            sawUnknown = true;
            continue;
          }
          const el = v[i];
          const elExpr =
            elSite && ts.isExpression(elSite) && !lang.derived.has(v)
              ? elSite
              : undefined;
          let matched = false;
          let itemUnknown = false;
          for (const sub of check.itemExpect) {
            if (
              el instanceof Failure &&
              sub !== "instanceOf" &&
              sub !== "function"
            ) {
              itemUnknown = true;
              continue;
            }
            const r = matchFieldKind(lang, sub, el, itemCheck, elExpr);
            if (r === true) {
              matched = true;
              break;
            }
            if (r === undefined) itemUnknown = true;
          }
          if (!matched) {
            if (itemUnknown) sawUnknown = true;
            else return false;
          }
        }
      }
      return sawUnknown ? undefined : true;
    }
    if (v instanceof Fields || v instanceof Closure || typeof v !== "object")
      return false;
    return undefined;
  }
  if (kind === "plainObject") return matchPlainObject(v, check, expr);
  if (kind === "function") return matchFunction(lang, v, expr, check, true);
  return undefined;
}
function predicate(
  lang: Language,
  input: Value,
  check: Check,
): boolean | "inactive" | undefined {
  if (input instanceof Failure) return;
  if (!(input instanceof Fields)) {
    if (check.objectOnly) {
      if (
        input === undefined ||
        input === null ||
        Array.isArray(input) ||
        input instanceof Closure ||
        typeof input !== "object"
      )
        return "inactive";
      return;
    }
    if (
      check.expect === "absent" ||
      check.expect === "falsy" ||
      check.expect === "allowedKeys" ||
      check.expect === "exclusiveKeys"
    ) {
      if (input === undefined || input === null) return true;
      if (Array.isArray(input) || typeof input !== "object") return "inactive";
      return;
    }
    if (check.when && (input === undefined || input === null))
      return "inactive";
    if (check.allowMissing && input === undefined) return true;
    if (input && typeof input === "object") return;
    return false;
  }
  // A known exemption wins even when another prop is supplied at runtime.
  const exempt = [check.unlessTrue ?? []]
    .flat()
    .map((field) => readFieldPath(input, field).value);
  const match = check.unlessEquals;
  const alternative = match && readFieldPath(input, match.field).value;
  if (exempt.includes(true) || (match && alternative === match.value))
    return "inactive";
  if (check.when) {
    const whenRead = readFieldPath(input, check.when.field);
    const value = whenRead.value;
    if (check.when.present) {
      if (value instanceof Failure) {
        if (!(whenRead.expr && guaranteedPresent(lang, whenRead.expr))) return;
      } else if (value === undefined || value === null) {
        return "inactive";
      }
    } else if (check.when.truthy) {
      if (value instanceof Failure) {
        if (!(whenRead.expr && isGuaranteedTruthy(lang, whenRead.expr))) return;
      } else if (!value) {
        return "inactive";
      }
    } else if (check.when.startsWith) {
      if (value instanceof Failure) return;
      if (
        typeof value !== "string" ||
        !check.when.startsWith.some((prefix) => value.startsWith(prefix))
      )
        return "inactive";
    }
  }
  if (
    alternative instanceof Failure ||
    exempt.some((v) => v !== undefined && v !== false && v !== null)
  )
    return;
  if (check.expect === "atLeastOnePresent") {
    let sawUnknown = false;
    for (const key of check.fields) {
      const { value: v, expr } = readFieldPath(input, key);
      if (v instanceof Failure) {
        if (expr && guaranteedPresent(lang, expr)) return true;
        sawUnknown = true;
        continue;
      }
      if (v !== undefined && v !== null) return true;
    }
    if (
      sawUnknown ||
      input.opaque ||
      check.fields.some((key) => input.maybe.has(key))
    )
      return;
    return false;
  }
  if (check.expect === "allowedKeys") {
    const allowed = new Set(check.fields);
    for (const [k] of input) {
      if (!allowed.has(k)) return false;
    }
    if (input.opaque) return;
    for (const k of input.maybe) {
      if (!allowed.has(k)) return;
    }
    return true;
  }
  if (check.expect === "exclusiveKeys") {
    let presentCount = 0;
    let uncertainCount = 0;
    for (const key of check.fields) {
      const { value: v, expr } = readFieldPath(input, key);
      if (v === undefined || v === null) continue;
      // An empty list usually means that the option is not in effect.
      if (expr && mayBeEmptyList(lang, expr)) uncertainCount++;
      else if (v instanceof Failure && !(expr && guaranteedPresent(lang, expr)))
        uncertainCount++;
      else presentCount++;
    }
    if (presentCount >= 2) return false;
    if (presentCount + uncertainCount >= 2) return;
    return true;
  }
  let unknown = false;
  for (const key of check.fields) {
    const { value: v, expr, presentOwn } = readFieldPath(input, key);
    if (check.expect === "absent") {
      if (v instanceof Failure) {
        if (presentOwn && expr && guaranteedPresent(lang, expr)) return false;
        unknown = true;
        continue;
      }
      if (v === undefined) continue;
      return false;
    }
    if (check.expect === "falsy") {
      if (v instanceof Failure) {
        if (expr && isGuaranteedTruthy(lang, expr)) return false;
        unknown = true;
        continue;
      }
      if (
        v === undefined ||
        v === null ||
        v === false ||
        v === 0 ||
        v === ""
      )
        continue;
      return false;
    }
    if (check.expect === "notEquals") {
      if (v instanceof Failure) {
        unknown = true;
        continue;
      }
      if (v === undefined) {
        if (check.allowMissing) continue;
        return false;
      }
      if (v === null) {
        if (check.allowNull) continue;
        return false;
      }
      if (
        typeof v === "string" ||
        typeof v === "number" ||
        typeof v === "boolean"
      ) {
        if (check.values!.includes(v)) return false;
        continue;
      }
      continue;
    }
    if (v instanceof Failure) {
      if (check.expect === "present") {
        if (expr && guaranteedPresent(lang, expr)) continue;
      }
      if (check.expect === "notString") {
        if (expr) {
          const r = exprNotString(lang, expr);
          if (r === true) continue;
          if (r === false) return false;
        }
      }
      if (check.expect === "instanceOf" && expr) {
        const r = matchInstanceOf(lang, v, expr, {
          classes: check.classes!,
          from: check.instanceFrom,
        });
        if (r === true) continue;
        if (r === false) return false;
      }
      if (check.expect === "function" && expr) {
        const r = matchFunction(lang, v, expr, check, true);
        if (r === true) continue;
        if (r === false) return false;
      }
      if (check.expect === "anyOf" && expr) {
        let matched = false;
        let sawUnknown = false;
        for (const sub of check.anyOf!) {
          if (sub !== "instanceOf" && sub !== "function") {
            sawUnknown = true;
            continue;
          }
          const r = matchFieldKind(lang, sub, v, check, expr);
          if (r === true) {
            matched = true;
            break;
          }
          if (r === undefined) sawUnknown = true;
        }
        if (matched) continue;
        if (!sawUnknown) return false;
      }
      unknown = true;
      continue;
    }
    if (v === undefined) {
      if (check.allowMissing) continue;
      return false;
    }
    if (v === null) {
      if (check.allowNull) continue;
      return false;
    }
    if (check.expect === "present") continue;
    if (check.expect === "anyOf") {
      let matched = false;
      let sawUnknown = false;
      for (const sub of check.anyOf!) {
        const r = matchFieldKind(lang, sub, v, check, expr);
        if (r === true) {
          matched = true;
          break;
        }
        if (r === undefined) sawUnknown = true;
      }
      if (matched) continue;
      if (sawUnknown) {
        unknown = true;
        continue;
      }
      return false;
    }
    const matched = matchFieldKind(lang, check.expect, v, check, expr);
    if (matched === false) return false;
    if (matched === undefined) unknown = true;
  }
  return unknown ? undefined : true;
}

export { predicate };
