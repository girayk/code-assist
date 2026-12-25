import ts from "typescript";
import {
  Closure,
  Failure,
  Fields,
  Language,
  Value,
  guaranteedPresent,
  type Place,
  place,
  unbox,
} from "./language";
import { Context } from "./model";
import { construction } from "./participants";
import { compatibilityGuarded } from "./guards";
import { Selector, matchMemberPattern, regexInputLimit } from "./pack";
import { isDirectMainGuard } from "./receivers";
import { sqlValuesAreBound } from "./sql-text";

// Keep only the final write for each property. A dynamic spread hides earlier writes.
export function attributes(
  lang: Language,
  node: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
  wanted?: ReadonlySet<string>,
) {
  const props = new Fields();
  for (const a of node.attributes.properties) {
    lang.tick();
    if (ts.isJsxSpreadAttribute(a)) {
      const source = lang.value(a.expression);
      if (!(source instanceof Fields) || source.opaque) {
        props.clear();
        props.expressions.clear();
        props.opaque = true;
      }
      if (source instanceof Fields) {
        for (const [k, v] of source) {
          lang.tick();
          if (wanted && !wanted.has(k)) continue;
          props.set(k, v);
          const expr = source.expressions.get(k);
          if (expr) props.expressions.set(k, expr);
          else props.expressions.delete(k);
        }
        for (const k of source.maybe) {
          lang.tick();
          if (wanted && !wanted.has(k)) continue;
          props.delete(k);
          props.expressions.delete(k);
          props.maybe.add(k);
        }
      }
    } else {
      const name = a.name.getText();
      if (wanted && !wanted.has(name)) continue;
      const x = a.initializer;
      const v = !x
        ? true
        : ts.isStringLiteral(x)
          ? x.text
          : ts.isJsxExpression(x) && x.expression
            ? lang.value(x.expression)
            : new Failure("Dynamic JSX attribute");
      props.set(name, v);
      if (x && ts.isJsxExpression(x) && x.expression)
        props.expressions.set(name, unbox(x.expression));
      else props.expressions.delete(name);
    }
  }
  return props;
}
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

type FunctionConstraints = {
  async?: boolean;
  minParams?: number;
  maxParams?: number;
};

type FunctionNode =
  | ts.ArrowFunction
  | ts.FunctionExpression
  | ts.FunctionDeclaration
  | ts.MethodDeclaration;

function resolveFunctionNode(
  lang: Language,
  v: Value,
  expr?: ts.Expression,
  depth = 0,
): FunctionNode | undefined {
  if (v instanceof Closure) return v.fn;
  if (
    v &&
    typeof v === "object" &&
    "kind" in v &&
    (ts.isFunctionDeclaration(v) ||
      ts.isFunctionExpression(v) ||
      ts.isArrowFunction(v) ||
      ts.isMethodDeclaration(v))
  )
    return v;
  if (!expr || depth > 6) return undefined;
  const u = unbox(expr);
  if (ts.isArrowFunction(u) || ts.isFunctionExpression(u)) return u;
  if (ts.isIdentifier(u)) {
    const d = lang.declaration(u);
    if (!d || lang.modified(d)) return undefined;
    if (ts.isFunctionDeclaration(d)) return d;
    if (
      ts.isVariableDeclaration(d) &&
      d.initializer &&
      d.parent.flags & ts.NodeFlags.Const
    )
      return resolveFunctionNode(
        lang,
        new Failure("follow"),
        d.initializer,
        depth + 1,
      );
  }
  return undefined;
}

// An overload signature does not describe the function that runs.
function implementation(
  lang: Language,
  fn: FunctionNode,
): FunctionNode | undefined {
  if (fn.body) return fn;
  if (!ts.isFunctionDeclaration(fn) || !fn.name) return undefined;
  return lang
    .valueSymbol(fn.name)
    ?.declarations?.find(
      (d): d is ts.FunctionDeclaration =>
        ts.isFunctionDeclaration(d) && Boolean(d.body),
    );
}

function returnsValue(fn: FunctionNode): boolean {
  if (!fn.body || !ts.isBlock(fn.body)) return true;
  const visit = (n: ts.Node): boolean =>
    ts.isReturnStatement(n)
      ? Boolean(n.expression)
      : !ts.isFunctionLike(n) && Boolean(ts.forEachChild(n, visit));
  return visit(fn.body);
}

function matchFunction(
  lang: Language,
  v: Value,
  expr: ts.Expression | undefined,
  spec: FunctionConstraints,
  allowClassWithoutConstraints: boolean,
): boolean | undefined {
  const hasConstraints =
    spec.async !== undefined ||
    spec.minParams !== undefined ||
    spec.maxParams !== undefined;
  const target = resolveFunctionNode(lang, v, expr);
  if (!hasConstraints) {
    if (target) return true;
    if (
      allowClassWithoutConstraints &&
      v &&
      typeof v === "object" &&
      "kind" in v &&
      ts.isClassDeclaration(v)
    )
      return true;
    if (v instanceof Failure) return undefined;
    if (typeof v !== "object" || v === null || !("kind" in v)) return false;
    return undefined;
  }
  if (
    !(v instanceof Failure) &&
    !(v instanceof Closure) &&
    (typeof v !== "object" || v === null || !("kind" in v))
  )
    return false;
  const fn = target && implementation(lang, target);
  if (!fn) return undefined;
  if (spec.async !== undefined) {
    const isAsync = Boolean(
      ts.canHaveModifiers(fn) &&
        ts
          .getModifiers(fn)
          ?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword),
    );
    if (isAsync !== spec.async) {
      // A plain function may still return a promise.
      if (spec.async && returnsValue(fn)) return undefined;
      return false;
    }
  }
  if (spec.minParams !== undefined || spec.maxParams !== undefined) {
    const params = fn.parameters.filter(
      (p) => !(ts.isIdentifier(p.name) && p.name.text === "this"),
    );
    let runtimeLength = 0;
    let sawStop = false;
    let totalNonRest = 0;
    let hasRest = false;
    for (const p of params) {
      if (p.dotDotDotToken) {
        hasRest = true;
        sawStop = true;
        continue;
      }
      totalNonRest++;
      if (!sawStop) {
        if (p.initializer || p.questionToken) sawStop = true;
        else runtimeLength++;
      }
    }
    if (spec.minParams !== undefined && runtimeLength < spec.minParams) {
      if (!hasRest && totalNonRest < spec.minParams) return false;
      return undefined;
    }
    if (spec.maxParams !== undefined) {
      if (runtimeLength > spec.maxParams) return false;
      if (hasRest || totalNonRest > spec.maxParams) return undefined;
    }
  }
  return true;
}

const ERROR_BUILTINS = new Set([
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "ReferenceError",
  "URIError",
  "EvalError",
  "AggregateError",
]);
const DISJOINT_BUILTINS = new Set([
  "Date",
  "RegExp",
  "URL",
  "URLSearchParams",
  "Map",
  "Set",
  "WeakMap",
  "WeakSet",
  "Promise",
  "Array",
  "Number",
  "String",
  "Boolean",
  "AbortController",
  ...ERROR_BUILTINS,
]);
const BUFFER_FACTORIES = new Set([
  "from",
  "alloc",
  "allocUnsafe",
  "allocUnsafeSlow",
  "concat",
]);
const ABORT_SIGNAL_FACTORIES = new Set(["timeout", "abort", "any"]);
const ABORT_SIGNAL_TYPES = ["AbortSignal", "EventTarget", "Object"];
const NODE_GLOBALS =
  /^(?:node:)?(?:buffer#(Buffer)|url#(URL|URLSearchParams)|(process|console)#default)$/;

// An import without a local declaration is not the global of the same name.
export function builtinName(
  lang: Language,
  n: ts.Expression,
): string | undefined {
  if (!ts.isIdentifier(n)) return undefined;
  if (!lang.valueSymbol(n)) return n.text;
  const match = NODE_GLOBALS.exec(lang.origin(n) ?? "");
  return match?.slice(1).find(Boolean);
}

function exprInstanceOf(
  lang: Language,
  expr: ts.Expression,
  spec: { classes: readonly string[]; from?: string },
  depth = 0,
): boolean | undefined {
  if (depth > 8) return undefined;
  const u = unbox(expr);
  const accepts = (...names: string[]) =>
    !spec.from && names.some((name) => spec.classes.includes(name));
  if (ts.isRegularExpressionLiteral(u)) return accepts("RegExp", "Object");
  if (ts.isArrayLiteralExpression(u)) return accepts("Array", "Object");
  if (ts.isObjectLiteralExpression(u)) return accepts("Object");
  if (ts.isArrowFunction(u) || ts.isFunctionExpression(u))
    return accepts("Function", "Object");
  if (
    ts.isStringLiteralLike(u) ||
    ts.isTemplateExpression(u) ||
    ts.isNumericLiteral(u) ||
    (ts.isPrefixUnaryExpression(u) &&
      (u.operator === ts.SyntaxKind.MinusToken ||
        u.operator === ts.SyntaxKind.PlusToken) &&
      ts.isNumericLiteral(unbox(u.operand))) ||
    ts.isBigIntLiteral(u) ||
    u.kind === ts.SyntaxKind.TrueKeyword ||
    u.kind === ts.SyntaxKind.FalseKeyword
  )
    return false;
  if (ts.isNewExpression(u)) {
    const ctor = unbox(u.expression);
    const name = builtinName(lang, ctor);
    if (spec.from) {
      const orig = lang.origin(ctor);
      if (orig && spec.classes.some((c) => orig === spec.from + "#" + c))
        return true;
      // A module can re-export the global of the same name.
      if (name && DISJOINT_BUILTINS.has(name) && !spec.classes.includes(name))
        return false;
      return undefined;
    }
    if (name) {
      if (spec.classes.includes(name)) return true;
      if (spec.classes.includes("Error") && ERROR_BUILTINS.has(name))
        return true;
      if (spec.classes.includes("Uint8Array") && name === "Buffer") return true;
      if (spec.classes.includes("Object")) return true;
      if (DISJOINT_BUILTINS.has(name)) return false;
    }
    return undefined;
  }
  if (ts.isCallExpression(u) && !ts.isOptionalChain(u) && !spec.from) {
    const callee = unbox(u.expression);
    if (
      ts.isPropertyAccessExpression(callee) &&
      !ts.isOptionalChain(callee)
    ) {
      const host = builtinName(lang, unbox(callee.expression));
      const method = callee.name.text;
      if (host === "Buffer" && BUFFER_FACTORIES.has(method))
        return accepts("Buffer", "Uint8Array", "Object");
      if (host === "AbortSignal" && ABORT_SIGNAL_FACTORIES.has(method))
        return accepts(...ABORT_SIGNAL_TYPES);
    }
  }
  if (
    ts.isPropertyAccessExpression(u) &&
    !ts.isOptionalChain(u) &&
    !spec.from &&
    u.name.text === "signal"
  ) {
    const hostResult = exprInstanceOf(
      lang,
      u.expression,
      { classes: ["AbortController"] },
      depth + 1,
    );
    if (hostResult === true) return accepts(...ABORT_SIGNAL_TYPES);
  }
  if (ts.isIdentifier(u)) {
    const d = lang.declaration(u);
    if (
      d &&
      ts.isVariableDeclaration(d) &&
      d.initializer &&
      d.parent.flags & ts.NodeFlags.Const &&
      !lang.modified(d)
    )
      return exprInstanceOf(lang, d.initializer, spec, depth + 1);
  }
  return undefined;
}

function matchInstanceOf(
  lang: Language,
  v: Value,
  expr: ts.Expression | undefined,
  spec: { classes: readonly string[]; from?: string },
): boolean | undefined {
  if (expr) {
    const r = exprInstanceOf(lang, expr, spec);
    if (r !== undefined) return r;
  }
  if (v === null || v === undefined || typeof v !== "object") return false;
  const kind = Array.isArray(v)
    ? "Array"
    : v instanceof Fields
      ? "Object"
      : v instanceof Closure
        ? "Function"
        : undefined;
  if (!kind) return undefined;
  return (
    !spec.from &&
    (spec.classes.includes(kind) || spec.classes.includes("Object"))
  );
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
const isChoice = (n: ts.BinaryExpression) =>
  n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
  n.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
  n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken;
// The opposite of unbox: parentheses and type assertions around a value.
function outsideWrappers(node: ts.Node): ts.Node {
  let outer = node;
  while (
    ts.isExpression(outer.parent) &&
    !ts.isCallExpression(outer.parent) &&
    unbox(outer.parent) === unbox(outer as ts.Expression)
  )
    outer = outer.parent;
  return outer;
}
function unwrapExpressionParent(node: ts.Node): ts.Node {
  let cur = node;
  while (cur.parent) {
    const p = cur.parent;
    if (
      ts.isAwaitExpression(p) ||
      ts.isVoidExpression(p) ||
      ts.isParenthesizedExpression(p) ||
      ts.isAsExpression(p) ||
      ts.isSatisfiesExpression(p) ||
      ts.isNonNullExpression(p) ||
      ts.isTypeAssertionExpression(p) ||
      ts.isPropertyAssignment(p) ||
      ts.isSpreadAssignment(p) ||
      ts.isSpreadElement(p) ||
      ts.isObjectLiteralExpression(p) ||
      ts.isArrayLiteralExpression(p) ||
      (ts.isConditionalExpression(p) && cur !== p.condition) ||
      (ts.isBinaryExpression(p) && cur === p.right && isChoice(p)) ||
      (ts.isPropertyAccessExpression(p) && !ts.isOptionalChain(p)) ||
      (ts.isCallExpression(p) && !ts.isOptionalChain(p)) ||
      ts.isNewExpression(p)
    ) {
      cur = p;
      continue;
    }
    break;
  }
  return cur;
}

// The variables and members that a node reads, also through constants.
// Undefined stands for a name of the environment, such as window.
function readNames(lang: Language, node: ts.Node) {
  const names = new Set<ts.Declaration | undefined>();
  const visit = (n: ts.Node): void => {
    lang.tick();
    if (ts.isPropertyAccessExpression(n)) {
      const member = lang.declaration(n);
      if (member) names.add(member);
      visit(n.expression);
    } else if (ts.isPropertyAssignment(n)) visit(n.initializer);
    else if (ts.isIdentifier(n)) {
      let d = lang.declaration(n) ?? lang.valueSymbol(n)?.declarations?.[0];
      while (d && ts.isBindingElement(d)) {
        names.add(d);
        d = d.parent.parent;
      }
      if (names.has(d) || n.text === "undefined") return;
      names.add(d);
      if (
        d &&
        ts.isVariableDeclaration(d) &&
        d.initializer &&
        !ts.isFunctionLike(unbox(d.initializer))
      )
        visit(d.initializer);
    } else ts.forEachChild(n, visit);
  };
  visit(node);
  return names;
}
// A call in a branch fails whenever the branch runs. The condition only matters
// when it is about the call itself or the environment, or is always the same.
function decidesCall(
  lang: Language,
  condition: ts.Expression,
  node: ts.CallExpression | ts.NewExpression,
) {
  if (!(lang.value(condition) instanceof Failure)) return true;
  const used = readNames(lang, node);
  return [...readNames(lang, condition)].some((d) => !d || used.has(d));
}
// Returns the condition that decides whether the call runs, or the decorator.
function insideBranchOrDecorator(
  lang: Language,
  node: ts.CallExpression | ts.NewExpression,
): ts.Node | undefined {
  let cur: ts.Node | undefined = node;
  while (cur?.parent) {
    const p: ts.Node = cur.parent;
    if (ts.isDecorator(p)) return p;
    if (ts.isIfStatement(p)) {
      const cond = unbox(p.expression);
      const guaranteed =
        (cond.kind === ts.SyntaxKind.TrueKeyword && p.thenStatement === cur) ||
        (cond.kind === ts.SyntaxKind.FalseKeyword && p.elseStatement === cur) ||
        (ts.isSourceFile(p.parent) &&
          !p.elseStatement &&
          p.thenStatement === cur &&
          isDirectMainGuard(cond));
      if (!guaranteed && cur !== cond && decidesCall(lang, cond, node))
        return cond;
    }
    if (
      ts.isConditionalExpression(p) &&
      cur !== p.condition &&
      decidesCall(lang, p.condition, node)
    )
      return p.condition;
    if (
      ts.isBinaryExpression(p) &&
      p.right === cur &&
      isChoice(p) &&
      decidesCall(lang, p.left, node)
    )
      return p.left;
    cur = p;
  }
}

function isEvaluableCall(
  lang: Language,
  node: ts.CallExpression | ts.NewExpression,
): boolean {
  if (ts.isCallExpression(node) && ts.isOptionalChain(node)) return false;
  const decider = insideBranchOrDecorator(lang, node);
  if (decider) {
    if (!ts.isDecorator(decider)) lang.deciders.set(node, decider);
    return false;
  }
  const wrapped = unwrapExpressionParent(node);
  const parent = wrapped.parent;
  if (!parent) return false;
  return (
    ts.isExpressionStatement(parent) ||
    (ts.isVariableDeclaration(parent) && parent.initializer === wrapped) ||
    ts.isReturnStatement(parent) ||
    ts.isThrowStatement(parent) ||
    (ts.isArrowFunction(parent) && parent.body === wrapped) ||
    ts.isExportAssignment(parent) ||
    (ts.isBinaryExpression(parent) &&
      parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      parent.right === wrapped) ||
    (ts.isPropertyDeclaration(parent) && parent.initializer === wrapped)
  );
}

// The project can define the called member on a subclass or a prototype.
const projectMember = (lang: Language, callee: ts.Expression) =>
  ts.isPropertyAccessExpression(callee) &&
  lang.prototypeWrites.has(callee.name.text);
// A write to the instance may replace the called member.
export function receiverModified(lang: Language, expr: ts.Expression): boolean {
  let n = unbox(expr);
  for (let i = 0; i < 16; i++) {
    lang.tick();
    let d = lang.declaration(n);
    if (d && ts.isBindingElement(d)) {
      while (ts.isBindingElement(d)) {
        if (lang.modified(d)) return true;
        d = d.parent.parent;
      }
    }
    if (d && ts.isExportAssignment(d)) {
      n = unbox(d.expression);
      continue;
    }
    if (d && (ts.isVariableDeclaration(d) || ts.isPropertyDeclaration(d))) {
      const init = d.initializer && unbox(d.initializer);
      if (lang.modified(d) && !lang.onlyStored.has(d)) return true;
      if (!init) return false;
      n = init;
    } else if (ts.isPropertyAccessExpression(n)) n = unbox(n.expression);
    else if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression))
      n = unbox(n.expression.expression);
    else return false;
  }
  return false;
}

// What keeps a call open besides its values. Without this, the report would
// blame an argument that can be read.
function callCause(
  lang: Language,
  origin: string,
  guarded: boolean,
  calls: readonly ts.Node[],
): { reason: string; at?: Place } | undefined {
  if (guarded)
    return { reason: "A compatibility check guards " + origin };
  for (const call of calls) {
    const decider = lang.deciders.get(call);
    if (decider)
      return {
        reason: "A condition decides whether " + origin + " runs",
        at: place(decider),
      };
  }
}

export function checkFields(
  c: Context,
  lang: Language,
  node: ts.Node,
  checks: Check[],
  origin: string,
  owner: string,
  instance = false,
  via?: string,
  chained = false,
  member?: string,
  allowDeferred = true,
  sequential = false,
) {
  const p = place(node);
  const scoped = c.partition(p.file, JSON.stringify([owner, origin]));
  let enabled: boolean | undefined = true;
  const wanted =
    (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
    !checks.some((check) => check.expect === "allowedKeys")
      ? new Set(
          checks.flatMap((check) => [
            ...check.fields,
            ...(check.when ? [check.when.field] : []),
            ...[check.unlessTrue ?? []].flat(),
            ...(check.unlessEquals ? [check.unlessEquals.field] : []),
          ]),
        )
      : undefined;
  let jsxProps: Fields | undefined;
  for (const check of checks) {
    if (
      check.member &&
      (!member || !matchMemberPattern(check.member, member))
    )
      continue;
    if (enabled === false) {
      scoped.inapplicable(check.rule, p);
      continue;
    }
    let input: Value;
    let callArgs: readonly ts.Expression[] | undefined;
    if (ts.isCallExpression(node)) {
      const ok = instance
        ? via === "construction" && !chained && !allowDeferred
          ? Boolean(construction(lang, node, origin))
          : (via === "result" ||
              via === "callback" ||
              (via === "construction" &&
                !receiverModified(lang, node.expression))) &&
            !projectMember(lang, node.expression) &&
            isEvaluableCall(lang, node)
        : isEvaluableCall(lang, node);
      if (ok) callArgs = node.arguments;
      input =
        !ok ||
        node.arguments.slice(0, check.argument! + 1).some(ts.isSpreadElement)
          ? new Failure("Unproven invocation")
          : node.arguments[check.argument!]
            ? lang.value(node.arguments[check.argument!])
            : undefined;
    } else if (ts.isNewExpression(node)) {
      const args = node.arguments ?? [];
      if (isEvaluableCall(lang, node)) callArgs = args;
      input =
        !isEvaluableCall(lang, node) ||
        args.slice(0, check.argument! + 1).some(ts.isSpreadElement)
          ? new Failure("Unproven invocation")
          : args[check.argument!]
            ? lang.value(args[check.argument!])
            : undefined;
    } else if (ts.isDecorator(node)) {
      const call = node.expression;
      if (!applicationSite(lang, node, undefined)) {
        input = new Failure("Unproven decorator");
      } else if (!ts.isCallExpression(call)) {
        input = undefined;
      } else if (
        call.arguments.slice(0, check.argument! + 1).some(ts.isSpreadElement)
      ) {
        input = new Failure("Unproven decorator arguments");
      } else {
        callArgs = call.arguments;
        input = call.arguments[check.argument!]
          ? lang.value(call.arguments[check.argument!])
          : undefined;
      }
    } else if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))
      input = jsxProps ??= attributes(lang, node, wanted);
    else throw Error("Unsupported field site");
    if (check.whenArg) {
      const guard = callArgs
        ? checkWhenArg(lang, callArgs, check.whenArg)
        : undefined;
      if (guard === false) {
        scoped.inapplicable(check.rule, p);
        continue;
      }
      if (guard === undefined) input = new Failure("Unresolved condition arg");
    }
    let result: ReturnType<typeof predicate> = enabled
      ? predicate(lang, input, check)
      : undefined;
    const guarded = result === false && compatibilityGuarded(lang, node);
    if (guarded) result = undefined;
    if (result === "inactive") {
      scoped.inapplicable(check.rule, p);
      continue;
    }
    if (result === undefined) {
      const cause = callCause(lang, origin, guarded, callArgs ? [] : [node]);
      scoped.gap(
        cause?.reason ??
          "Cannot verify " + origin + " " + check.fields.join(", "),
        p,
        [check.rule.id],
        cause?.at,
      );
    }
    const message =
      check.expect === "absent"
        ? (check.rule.requirement ??
          origin + " disallows " + check.fields.join(", "))
        : check.expect === "allowedKeys"
          ? (check.rule.requirement ??
            origin + " allows only " + check.fields.join(", "))
          : check.expect === "exclusiveKeys"
            ? (check.rule.requirement ??
              origin + " disallows combining " + check.fields.join(", "))
            : check.expect === "oneOf"
              ? (check.rule.requirement ??
                origin + " requires valid " + check.fields.join(", "))
              : origin + " requires " + check.fields.join(" and ");
    scoped.check(
      check.rule,
      JSON.stringify([p.file, owner, origin]),
      p,
      result === false,
      message,
    );
    if (sequential) enabled = result;
  }
}

type ArgumentContract = NonNullable<Selector["argumentContract"]>;
function applicationSite(
  lang: Language,
  node: ts.Node,
  within: ArgumentContract["within"],
) {
  if (ts.isDecorator(node)) {
    const owner = node.parent;
    const cls = ts.isClassDeclaration(owner)
      ? owner
      : ts.isParameter(owner)
        ? owner.parent.parent
        : owner.parent;
    return ts.isClassDeclaration(cls) && ts.isSourceFile(cls.parent);
  }
  if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return false;
  const parent = node.parent;
  if (ts.isCallExpression(node) && ts.isOptionalChain(node)) return false;
  if (
    ts.isExpressionWithTypeArguments(parent) &&
    ts.isHeritageClause(parent.parent) &&
    parent.parent.token === ts.SyntaxKind.ExtendsKeyword &&
    ts.isClassDeclaration(parent.parent.parent) &&
    ts.isSourceFile(parent.parent.parent.parent)
  )
    return true;
  if (
    ts.isNewExpression(node) &&
    ts.isCallExpression(parent) &&
    !ts.isOptionalChain(parent) &&
    parent.arguments.some((arg) => arg === node) &&
    ts.isDecorator(parent.parent)
  ) {
    const parameter = parent.parent.parent;
    return (
      ts.isParameter(parameter) &&
      ts.isMethodDeclaration(parameter.parent) &&
      !!parameter.parent.body &&
      ts.isClassDeclaration(parameter.parent.parent) &&
      ts.isSourceFile(parameter.parent.parent.parent)
    );
  }
  if (isEvaluableCall(lang, node)) return true;
  const list = outsideWrappers(node).parent;
  if (!within || !ts.isArrayLiteralExpression(list)) return false;
  const field = outsideWrappers(list).parent;
  if (
    !ts.isPropertyAssignment(field) ||
    !(ts.isIdentifier(field.name) || ts.isStringLiteralLike(field.name)) ||
    field.name.text !== within.field
  )
    return false;
  const call = outsideWrappers(field.parent).parent;
  if (
    !ts.isCallExpression(call) ||
    !ts.isDecorator(call.parent) ||
    !ts.isClassDeclaration(call.parent.parent) ||
    !ts.isSourceFile(call.parent.parent.parent)
  )
    return false;
  return lang.decorator(call.parent.parent, within.decorator) === call;
}
// `undefined` itself, `void 0`, or a constant of the same file that holds it.
function holdsUndefined(lang: Language, expr: ts.Expression, depth = 0): boolean {
  const e = unbox(expr);
  if (ts.isVoidExpression(e)) return ts.isNumericLiteral(unbox(e.expression));
  if (!ts.isIdentifier(e) || depth > 8) return false;
  const d = lang.declaration(e);
  if (!d) return e.text === "undefined";
  return (
    ts.isVariableDeclaration(d) &&
    ts.isIdentifier(d.name) &&
    !!d.initializer &&
    !!(d.parent.flags & ts.NodeFlags.Const) &&
    d.getSourceFile() === e.getSourceFile() &&
    holdsUndefined(lang, d.initializer, depth + 1)
  );
}
function argumentTruth(
  lang: Language,
  arg: ts.Expression | undefined,
  value: Value,
) {
  if (!arg) return false;
  const expr = unbox(arg);
  // An absent own field can still resolve through the runtime prototype.
  if (value === undefined)
    return holdsUndefined(lang, expr) ? false : undefined;
  if (!(value instanceof Failure)) return !!value;
  if (!ts.isIdentifier(expr)) return;
  const decl = lang.declaration(expr);
  if (
    decl &&
    ts.isEnumDeclaration(decl) &&
    ts.isSourceFile(decl.parent) &&
    decl.parent === expr.getSourceFile() &&
    decl.end <= expr.pos &&
    !decl.modifiers?.some(
      (m) =>
        m.kind === ts.SyntaxKind.DeclareKeyword ||
        m.kind === ts.SyntaxKind.ConstKeyword,
    ) &&
    !lang.modified(decl)
  )
    return true;
}

function atPath(value: Value, path: string[]) {
  for (const key of path) {
    if (value == null) return undefined;
    if (!(value instanceof Fields)) return new Failure("unknown option owner");
    value = value.read(key);
  }
  return value;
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

function argumentPresent(
  lang: Language,
  arg: ts.Expression | undefined,
  depth = 0,
): boolean | undefined {
  if (!arg) return false;
  if (depth > 8) return undefined;
  const u = unbox(arg);
  if (u.kind === ts.SyntaxKind.NullKeyword || ts.isVoidExpression(u))
    return false;
  if (ts.isIdentifier(u) && u.text === "undefined" && !lang.declaration(u))
    return false;
  if (ts.isConditionalExpression(u)) {
    const t = argumentPresent(lang, u.whenTrue, depth + 1);
    const f = argumentPresent(lang, u.whenFalse, depth + 1);
    if (t === true && f === true) return true;
    if (t === false && f === false) return false;
    return undefined;
  }
  const value = lang.value(arg);
  if (!(value instanceof Failure)) {
    return value != null;
  }
  return true;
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

function argumentResult(
  lang: Language,
  test: ArgumentContract["test"],
  arg: ts.Expression | undefined,
  target?: string,
): boolean | undefined {
  if (test.kind === "anyOf") {
    let sawUnknown = false;
    for (const sub of test.tests) {
      const r = argumentResult(lang, sub, arg, target);
      if (r === true) return true;
      if (r === undefined) sawUnknown = true;
    }
    return sawUnknown ? undefined : false;
  }
  if (test.kind === "present") return argumentPresent(lang, arg);
  if (test.kind === "noInterpolatedString") {
    if (!arg) return test.allowMissing ? true : undefined;
    const result = exprNoInterpolatedString(
      lang,
      arg,
      Boolean(test.allowObject),
    );
    return test.sqlValues && result === false
      ? sqlTextIsBound(
          lang,
          arg,
          Boolean(test.allowObject),
          test.sqlValues === "everyStatement",
        )
      : result;
  }
  if (test.kind === "notString") {
    if (!arg) return test.allowMissing ? true : undefined;
    return exprNotString(lang, arg);
  }
  if (test.kind === "decoratorTarget")
    return target ? !test.reject.some((t) => t === target) : undefined;
  if (test.kind === "rejectDerived") {
    const init = arg && unbox(arg);
    if (!init || !ts.isNewExpression(init)) return;
    const direct = lang.origin(init.expression);
    const base = test.base.from + "#" + test.base.name;
    if (direct === base) return true;
    const d = lang.declaration(init.expression);
    if (
      !d ||
      !ts.isClassDeclaration(d) ||
      lang.modified(d) ||
      ts.getDecorators(d)?.length ||
      d.members.length ||
      !ts.isSourceFile(d.parent)
    )
      return;
    const ext = d.heritageClauses?.find(
      (h) => h.token === ts.SyntaxKind.ExtendsKeyword,
    )?.types[0];
    if (ext && lang.origin(ext.expression) === base) return false;
    return;
  }
  const value =
    arg && !holdsUndefined(lang, arg) ? lang.value(arg) : undefined;
  if (test.kind === "requiredTruthy") return argumentTruth(lang, arg, value);
  if (value instanceof Failure) {
    if (test.kind === "instanceOf" && arg)
      return matchInstanceOf(lang, value, arg, test);
    if (test.kind === "function" && !test.path?.length && !test.whenTruthy && arg)
      return matchFunction(lang, value, arg, test, false);
    if (
      test.kind === "nonNullish" &&
      arg &&
      isGuaranteedNonNullishExpression(arg)
    )
      return true;
    if (test.kind === "notFunction" && arg) {
      const u = unbox(arg);
      if (
        ts.isStringLiteralLike(u) ||
        ts.isTemplateExpression(u) ||
        ts.isNumericLiteral(u) ||
        ts.isBigIntLiteral(u) ||
        ts.isArrayLiteralExpression(u) ||
        ts.isObjectLiteralExpression(u) ||
        ts.isNewExpression(u) ||
        ts.isRegularExpressionLiteral(u) ||
        u.kind === ts.SyntaxKind.TrueKeyword ||
        u.kind === ts.SyntaxKind.FalseKeyword ||
        u.kind === ts.SyntaxKind.NullKeyword
      )
        return true;
    }
    if (test.kind === "notPlainObject" && arg) {
      const u = unbox(arg);
      if (ts.isObjectLiteralExpression(u)) return false;
      if (
        ts.isStringLiteralLike(u) ||
        ts.isTemplateExpression(u) ||
        ts.isNumericLiteral(u) ||
        ts.isBigIntLiteral(u) ||
        ts.isArrayLiteralExpression(u) ||
        ts.isArrowFunction(u) ||
        ts.isFunctionExpression(u) ||
        ts.isRegularExpressionLiteral(u) ||
        u.kind === ts.SyntaxKind.TrueKeyword ||
        u.kind === ts.SyntaxKind.FalseKeyword ||
        u.kind === ts.SyntaxKind.NullKeyword
      )
        return true;
    }
    return;
  }
  if (
    value === undefined &&
    arg &&
    argumentTruth(lang, arg, value) === undefined
  )
    return;
  switch (test.kind) {
    case "prefix":
      return typeof value === "string"
        ? value.startsWith(test.prefix)
        : undefined;
    case "nonNullish":
      return value != null;
    case "array":
      if (value === undefined && test.allowMissing) return true;
      if (value === null && test.allowNull) return true;
      if (Array.isArray(value)) {
        const boundsOk = matchArrayBounds(lang, value, test);
        if (boundsOk === false) return false;
        let sawUnknown = boundsOk === undefined;
        const elSites = lang.sites.get(value);
        if (test.element) {
          for (let i = 0; i < value.length; i++) {
            const elSite = elSites?.[i];
            if (elSite && ts.isSpreadElement(elSite)) {
              sawUnknown = true;
              continue;
            }
            const elExpr =
              elSite && ts.isExpression(elSite) && !lang.derived.has(value)
                ? elSite
                : undefined;
            if (test.element.kind === "notAwaited") {
              if (elExpr && ts.isAwaitExpression(unbox(elExpr))) return false;
              continue;
            }
            const el = value[i];
            if (test.element.kind === "instanceOf") {
              const r = matchInstanceOf(lang, el, elExpr, test.element);
              if (r === false) return false;
              if (r === undefined) sawUnknown = true;
              continue;
            }
            if (test.element.kind === "function") {
              const r = matchFunction(lang, el, elExpr, test.element, false);
              if (r === false) return false;
              if (r === undefined) sawUnknown = true;
              continue;
            }
            if (el instanceof Failure) {
              sawUnknown = true;
              continue;
            }
            if (
              test.element.kind === "string" ||
              test.element.kind === "nonEmptyString"
            ) {
              const r = matchString(
                el,
                test.element,
                test.element.kind === "nonEmptyString",
              );
              if (r === false) return false;
              if (r === undefined) sawUnknown = true;
              continue;
            }
            if (test.element.kind === "plainObject") {
              const r = matchPlainObject(el, test.element, elExpr);
              if (r === false) return false;
              if (r === undefined) sawUnknown = true;
              continue;
            }
            if (test.element.kind === "number") {
              const r = matchNumber(el, test.element);
              if (r === false) return false;
              if (r === undefined) sawUnknown = true;
              continue;
            }
            if (test.element.kind === "oneOf") {
              if (
                typeof el === "string" ||
                typeof el === "number" ||
                typeof el === "boolean"
              ) {
                if (!test.element.values.includes(el)) return false;
                continue;
              }
              return false;
            }
          }
        }
        return sawUnknown ? undefined : true;
      }
      if (
        value === null ||
        value === undefined ||
        value instanceof Fields ||
        value instanceof Closure ||
        typeof value !== "object"
      )
        return false;
      return;
    case "plainObject":
      if (value === undefined && test.allowMissing) return true;
      if (value === null && test.allowNull) return true;
      return matchPlainObject(value, test, arg);
    case "string":
      if (value === undefined && test.allowMissing) return true;
      if (value === null && test.allowNull) return true;
      return matchString(value, test, false);
    case "nonEmptyString":
      if (value === undefined && test.allowMissing) return true;
      if (value === null && test.allowNull) return true;
      return matchString(value, test, true);
    case "instanceOf":
      if (value === undefined && test.allowMissing) return true;
      if (value === null && test.allowNull) return true;
      return matchInstanceOf(lang, value, arg, test);
    case "number":
      if (value === undefined && test.allowMissing) return true;
      if (value === null && test.allowNull) return true;
      return matchNumber(value, test);
    case "oneOf":
      if (value === undefined && test.allowMissing) return true;
      if (value === null && test.allowNull) return true;
      if (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
      )
        return test.values.includes(value);
      if (
        value === null ||
        value === undefined ||
        Array.isArray(value) ||
        value instanceof Fields ||
        value instanceof Closure
      )
        return false;
      return;
    case "notEquals":
      if (value === undefined) return test.allowMissing ? true : true;
      if (value === null) return test.allowNull === false ? false : true;
      if (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
      )
        return !test.values.includes(value);
      if (
        Array.isArray(value) ||
        value instanceof Fields ||
        value instanceof Closure
      )
        return true;
      return;
    case "notFunction":
      if (value === undefined) return test.allowMissing ? true : undefined;
      if (value instanceof Closure) return false;
      if (isFunctionNode(value)) return false;
      if (
        value === null ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        value instanceof Fields
      )
        return true;
      return;
    case "notPlainObject":
      if (value === undefined) return test.allowMissing ? true : undefined;
      if (value instanceof Fields) return false;
      if (
        value === null ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        value instanceof Closure ||
        (typeof value === "object" && "kind" in value)
      )
        return true;
      return;
    case "atLeastOnePresent": {
      if (value === undefined) return test.allowMissing ? true : false;
      if (value === null) return false;
      if (!(value instanceof Fields)) {
        if (
          Array.isArray(value) ||
          value instanceof Closure ||
          typeof value !== "object"
        )
          return false;
        return;
      }
      let sawUnknown = false;
      for (const k of test.fields) {
        const v = value.read(k);
        if (v instanceof Failure) {
          const expr = value.expressions.get(k);
          if (expr && guaranteedPresent(lang, expr)) return true;
          sawUnknown = true;
          continue;
        }
        if (v !== undefined && v !== null) return true;
      }
      if (
        sawUnknown ||
        value.opaque ||
        test.fields.some((k) => value.maybe.has(k))
      )
        return;
      return false;
    }
    case "constructor":
      if (value === null) return true;
      if (
        Array.isArray(value) ||
        value instanceof Fields ||
        typeof value !== "object"
      )
        return false;
      if ("kind" in value) {
        if (ts.isArrowFunction(value)) return false;
        if (ts.isClassDeclaration(value)) return true;
      }
      return;
    case "function": {
      if (test.whenTruthy) {
        const guard = atPath(value, test.whenTruthy);
        if (guard instanceof Failure) return;
        if (!guard) return true;
      }
      const fn = atPath(value, test.path ?? []);
      if (fn instanceof Failure) {
        if (!test.path?.length && arg)
          return matchFunction(lang, fn, arg, test, false);
        return;
      }
      if (fn === undefined && test.allowMissing) return true;
      if (fn === null && test.allowNull) return true;
      return matchFunction(
        lang,
        fn,
        !test.path?.length ? arg : undefined,
        test,
        false,
      );
    }
    case "nonNullFields":
      if (value == null) return true;
      if (!(value instanceof Fields)) return;
      const options = test.fields.map((k) => value.read(k));
      if (options.includes(null)) return false;
      return options.some((v) => v instanceof Failure) ? undefined : true;
    case "exactlyOneTruthy":
    case "exclusiveTruthy": {
      if (value == null) return test.kind === "exclusiveTruthy";
      if (!(value instanceof Fields)) return;
      const resolved = test.fields.map((k): boolean | undefined => {
        const v = value.read(k);
        if (v instanceof Failure) {
          const expr = value.expressions.get(k);
          if (expr && isGuaranteedTruthy(lang, expr)) return true;
          return undefined;
        }
        return Boolean(v);
      });
      if (test.kind === "exclusiveTruthy" && resolved.some((v) => v === false))
        return true;
      if (resolved.filter((v) => v === true).length > 1) return false;
      if (resolved.some((v) => v === undefined)) return;
      return test.kind === "exactlyOneTruthy"
        ? resolved.filter((v) => v === true).length === 1
        : !resolved.every((v) => v === true);
    }
  }
}
function chainedSite(node: ts.Node, chain: string[]) {
  for (const method of chain) {
    const access: ts.Node = node.parent;
    if (
      !ts.isPropertyAccessExpression(access) ||
      access.expression !== node ||
      access.name.text !== method ||
      !ts.isCallExpression(access.parent) ||
      access.parent.expression !== access ||
      ts.isOptionalChain(access.parent)
    )
      return;
    node = access.parent;
  }
  return node;
}
// Is the call written in an argument of one of these functions?
function isInside(
  lang: Language,
  node: ts.Node,
  names: NonNullable<ArgumentContract["notInside"]>,
): boolean {
  for (
    let n = node;
    n.parent && !ts.isStatement(n) && !ts.isFunctionLike(n);
    n = n.parent
  ) {
    const call = n.parent;
    if (!ts.isCallExpression(call) || call.expression === n) continue;
    const origin = lang.origin(call.expression);
    if (names.some((x) => origin === x.from + "#" + x.name)) return true;
  }
  return false;
}
export function checkArgument(
  c: Context,
  lang: Language,
  node: ts.Node,
  spec: ArgumentContract,
  origin: string,
  owner: string,
  target?: string,
  instance = false,
  via?: string,
  chained = false,
  allowDeferred = true,
) {
  const call = ts.isDecorator(node) ? node.expression : node;
  const p = place(node);
  let result: boolean | undefined;
  let reached = false;
  const site = chainedSite(node, spec.chain ?? []);
  const scoped = c.partition(p.file, JSON.stringify([owner, origin]));
  if (!site || (spec.notInside && isInside(lang, node, spec.notInside))) {
    scoped.inapplicable(spec.rule, p);
    return;
  }
  if (
    (ts.isCallExpression(call) || ts.isNewExpression(call)) &&
    (instance
      ? ts.isCallExpression(call) &&
        (via === "construction" && !chained && !allowDeferred
          ? Boolean(construction(lang, call, origin))
          : (via === "result" ||
              via === "callback" ||
              (via === "construction" &&
                !receiverModified(lang, call.expression))) &&
            !projectMember(lang, call.expression) &&
            isEvaluableCall(lang, call))
      : applicationSite(lang, site, spec.within)) &&
    (spec.test.kind === "decoratorTarget" ||
      !call.arguments?.slice(0, spec.argument + 1).some(ts.isSpreadElement))
  ) {
    reached = true;
    if (spec.whenArg) {
      const guard = checkWhenArg(lang, call.arguments ?? [], spec.whenArg);
      if (guard === false) {
        scoped.inapplicable(spec.rule, p);
        return;
      }
      if (guard === undefined) {
        scoped.gap("Unresolved condition argument of " + origin, p, [
          spec.rule.id,
        ]);
        scoped.check(
          spec.rule,
          JSON.stringify([p.file, owner, origin]),
          p,
          false,
          spec.rule.requirement ??
            origin + " has an invalid argument at index " + spec.argument,
        );
        return;
      }
    }
    const stacked =
      spec.test.kind === "decoratorTarget" &&
      target === "accessor" &&
      ts.isDecorator(node) &&
      ts.canHaveDecorators(node.parent) &&
      ts.getDecorators(node.parent)?.at(-1) !== node;
    if (!stacked)
      result = argumentResult(
        lang,
        spec.test,
        call.arguments?.[spec.argument],
        target,
      );
  }
  const guarded = result === false && compatibilityGuarded(lang, node);
  if (guarded) result = undefined;
  if (result === undefined) {
    const cause = callCause(lang, origin, guarded, reached ? [] : [call, site]);
    scoped.gap(
      cause?.reason ?? "Unresolved argument of " + origin,
      p,
      [spec.rule.id],
      cause?.at,
    );
  }
  const test = spec.test;
  scoped.check(
    spec.rule,
    JSON.stringify([p.file, owner, origin]),
    p,
    result === false,
    test.kind === "prefix"
      ? origin + " requires prefix " + test.prefix
      : test.kind === "exclusiveTruthy"
        ? origin + " cannot combine " + test.fields.join(" and ")
        : (spec.rule.requirement ??
          origin + " has an invalid argument at index " + spec.argument),
  );
}
