import ts from "typescript";
import { Fields, Language, unbox, type Value } from "./language";

// A piece of a text that is built in parts: fixed text, or an open expression.
type Piece = string | ts.Expression;

// A word after which SQL takes a value, so a parameter can stand there.
const VALUE_WORDS = new Set([
  "LIKE",
  "ILIKE",
  "RLIKE",
  "REGEXP",
  "GLOB",
  "MATCH",
  "BETWEEN",
  "LIMIT",
  "OFFSET",
]);
// A word after which SQL takes a name, so no parameter can stand there.
const NAME_WORDS = new Set(["FROM", "JOIN", "INTO", "UPDATE", "TABLE", "BY"]);
// Methods whose result only depends on the text and the arguments.
const TEXT_METHODS = new Set([
  "replace",
  "replaceAll",
  "slice",
  "toLowerCase",
  "toUpperCase",
  "trim",
]);
const QUERY = /^\s*(?:SELECT|INSERT|UPDATE|DELETE|MERGE|REPLACE|WITH)\b/i;
// Statements that take no parameters at all.
const UTILITY_WORDS = new Set([
  "ALTER",
  "ANALYZE",
  "ATTACH",
  "BEGIN",
  "CLUSTER",
  "COMMENT",
  "COMMIT",
  "COPY",
  "CREATE",
  "DETACH",
  "DO",
  "DROP",
  "GRANT",
  "KILL",
  "LISTEN",
  "LOCK",
  "OPTIMIZE",
  "PRAGMA",
  "REFRESH",
  "REINDEX",
  "RELEASE",
  "RENAME",
  "REVOKE",
  "ROLLBACK",
  "SAVEPOINT",
  "SET",
  "SHOW",
  "TRUNCATE",
  "UNLISTEN",
  "USE",
  "VACUUM",
]);

// [...] as const: a call that gets the list cannot change it.
const isReadonly = (e: ts.Expression) =>
  ts.isAsExpression(e) && ts.isConstTypeReference(e.type);

function constInitializer(
  lang: Language,
  id: ts.Identifier,
): ts.Expression | undefined {
  const d = lang.declaration(id);
  if (
    d &&
    ts.isVariableDeclaration(d) &&
    d.initializer &&
    d.parent.flags & ts.NodeFlags.Const &&
    (!lang.modified(d) || isReadonly(d.initializer))
  )
    return d.initializer;
  return undefined;
}

type Fn = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration;
type Given = {
  // What the parameters of the functions stand for that are being read.
  args: ReadonlyMap<ts.Declaration, ts.Expression>;
  // The text is a query or a write, so a value in it can always be bound.
  // A part of a text can belong to a statement that takes no parameters.
  query: boolean;
};

function functionOf(fn: ts.Node | undefined): Fn | undefined {
  if (fn && ts.isVariableDeclaration(fn))
    fn = fn.initializer && unbox(fn.initializer);
  return fn &&
    (ts.isArrowFunction(fn) ||
      ts.isFunctionExpression(fn) ||
      ts.isFunctionDeclaration(fn))
    ? fn
    : undefined;
}

// Every expression that the function returns, without those of inner functions.
function returned(lang: Language, fn: Fn | undefined): ts.Expression[] {
  if (!fn?.body) return [];
  if (!ts.isBlock(fn.body)) return [fn.body];
  const found: ts.Expression[] = [];
  const visit = (n: ts.Node) => {
    lang.tick();
    if (ts.isReturnStatement(n) && n.expression) found.push(n.expression);
    else if (!ts.isFunctionLike(n)) ts.forEachChild(n, visit);
  };
  visit(fn.body);
  return found;
}

const open = (list: Piece[]) =>
  list.filter((x) => typeof x !== "string").length;

// The text that a function returns. Of several, the one with more open parts.
function resultPieces(
  lang: Language,
  fn: Fn | undefined,
  given: Given,
  depth: number,
): Piece[] {
  let best: Piece[] = [];
  for (const expr of returned(lang, fn)) {
    const next = pieces(lang, expr, given, depth + 1);
    const more = open(next) - open(best);
    if (!best.length || more > 0 || (!more && next.length > best.length))
      best = next;
  }
  return best;
}

// The function that writes each item of items.map((item) => ...) and the items.
function itemWriter(
  lang: Language,
  expr: ts.Expression,
  depth = 0,
): { write: Fn; items: ts.Expression } | undefined {
  let e = unbox(expr);
  if (ts.isIdentifier(e)) e = unbox(constInitializer(lang, e) ?? e);
  if (depth > 8 || !ts.isCallExpression(e)) return undefined;
  const callee = unbox(e.expression);
  if (!ts.isPropertyAccessExpression(callee)) return undefined;
  const name = callee.name.text;
  const isFrom =
    name === "from" &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === "Array";
  if (isFrom || name === "map" || name === "flatMap") {
    const at = e.arguments[isFrom ? 1 : 0];
    const write = at && functionOf(unbox(at));
    return write
      ? { write, items: isFrom ? e.arguments[0] : callee.expression }
      : undefined;
  }
  return ["filter", "slice", "sort", "concat", "reverse"].includes(name)
    ? itemWriter(lang, callee.expression, depth + 1)
    : undefined;
}

// number[], readonly number[], Array<number>: the items cannot be names.
function numbers(lang: Language, expr: ts.Expression): boolean {
  const e = unbox(expr);
  const d = ts.isIdentifier(e)
    ? lang.declaration(e)
    : ts.isPropertyAccessExpression(e)
      ? lang.checker.getSymbolAtLocation(e.name)?.valueDeclaration
      : undefined;
  let type =
    d &&
    (ts.isParameter(d) ||
      ts.isVariableDeclaration(d) ||
      ts.isPropertySignature(d) ||
      ts.isPropertyDeclaration(d))
      ? d.type
      : undefined;
  if (type && ts.isTypeOperatorNode(type)) type = type.type;
  const item =
    type && ts.isArrayTypeNode(type)
      ? type.elementType
      : type &&
          ts.isTypeReferenceNode(type) &&
          /^(Readonly)?Array$/.test(type.typeName.getText())
        ? type.typeArguments?.[0]
        : undefined;
  return item?.kind === ts.SyntaxKind.NumberKeyword;
}

// const now = Math.floor(Date.now() / 1000): a number, not a part of the SQL.
function computedNumber(
  lang: Language,
  expr: ts.Expression,
  depth = 0,
): boolean {
  const e = unbox(expr);
  if (depth > 8) return false;
  if (ts.isIdentifier(e)) {
    const init = constInitializer(lang, e);
    return !!init && computedNumber(lang, init, depth + 1);
  }
  if (ts.isBinaryExpression(e))
    return [
      ts.SyntaxKind.MinusToken,
      ts.SyntaxKind.AsteriskToken,
      ts.SyntaxKind.SlashToken,
      ts.SyntaxKind.PercentToken,
    ].includes(e.operatorToken.kind);
  if (!ts.isCallExpression(e)) return false;
  const callee = e.expression;
  return ts.isIdentifier(callee)
    ? ["Number", "parseInt", "parseFloat"].includes(callee.text)
    : ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        (callee.expression.text === "Math" ||
          (callee.expression.text === "Date" && callee.name.text === "now"));
}

// An import that the project's files do not show. It is a constant of a module.
function imported(lang: Language, expr: ts.Expression): boolean {
  const e = unbox(expr);
  if (!ts.isIdentifier(e)) return false;
  const d = lang.checker.getSymbolAtLocation(e)?.declarations?.[0];
  if (!d || !ts.isImportSpecifier(d)) return false;
  const target = lang.declaration(e);
  return !target || target === d;
}

// "a" | "b": the parameter takes nothing else than these texts.
function literalType(lang: Language, node: ts.TypeNode | undefined): boolean {
  if (!node) return false;
  const type = lang.checker.getTypeFromTypeNode(node);
  return (type.isUnion() ? type.types : [type]).every((x) =>
    x.isStringLiteral(),
  );
}

// Every call of a function that only this file can call.
function callsInFile(
  lang: Language,
  fn: ts.Node,
): ts.CallExpression[] | undefined {
  const d = ts.isFunctionDeclaration(fn)
    ? fn
    : ts.isVariableDeclaration(fn.parent)
      ? fn.parent
      : undefined;
  if (!d?.name || !ts.isIdentifier(d.name)) return undefined;
  const name = d.name;
  const holder = ts.isVariableDeclaration(d) ? d.parent.parent : d;
  if (
    !ts.isSourceFile(holder.parent) ||
    !ts.isStatement(holder) ||
    ts.getCombinedModifierFlags(d) & ts.ModifierFlags.Export
  )
    return undefined;
  const calls: ts.CallExpression[] = [];
  let other = false;
  const visit = (n: ts.Node) => {
    lang.tick();
    if (
      ts.isIdentifier(n) &&
      n !== name &&
      n.text === name.text &&
      lang.declaration(n) === d
    ) {
      if (ts.isCallExpression(n.parent) && n.parent.expression === n)
        calls.push(n.parent);
      else other = true;
    }
    ts.forEachChild(n, visit);
  };
  visit(d.getSourceFile());
  return other || !calls.length ? undefined : calls;
}

function known(v: Value): boolean {
  if (Array.isArray(v)) return v.every(known);
  if (v instanceof Fields)
    return !v.opaque && !v.maybe.size && [...v.values()].every(known);
  return v === null || typeof v !== "object";
}

// The value is written in the program: a literal, an item of a fixed list, or
// a parameter that gets nothing else.
function isFixed(
  lang: Language,
  expr: ts.Expression,
  given: Given,
  depth = 0,
): boolean {
  lang.tick();
  const e = unbox(expr);
  if (depth > 8) return false;
  if (known(lang.value(e))) return true;
  if (ts.isArrayLiteralExpression(e))
    return e.elements.every((x) =>
      isFixed(lang, ts.isSpreadElement(x) ? x.expression : x, given, depth + 1),
    );
  if (ts.isBinaryExpression(e))
    return (
      !!computedNumber(lang, e) &&
      isFixed(lang, e.left, given, depth + 1) &&
      isFixed(lang, e.right, given, depth + 1)
    );
  if (ts.isCallExpression(e) && !ts.isOptionalChain(e)) {
    const callee = unbox(e.expression);
    // "a b".replaceAll(" ", "_")
    if (ts.isPropertyAccessExpression(callee))
      return (
        TEXT_METHODS.has(callee.name.text) &&
        [callee.expression, ...e.arguments].every((x) =>
          isFixed(lang, x, given, depth + 1),
        )
      );
    const fn = ts.isIdentifier(callee)
      ? functionOf(lang.declaration(callee))
      : undefined;
    const results = returned(lang, fn);
    const inner = withArguments(given, fn, e);
    return (
      !!results.length &&
      results.every((x) => isFixed(lang, x, inner, depth + 1))
    );
  }
  if (ts.isPropertyAccessExpression(e))
    return (
      !imported(lang, e.expression) &&
      isFixed(lang, e.expression, given, depth + 1)
    );
  if (!ts.isIdentifier(e)) return false;
  if (imported(lang, e)) return true;
  const p = lang.declaration(e);
  if (!p) return false;
  const argument = given.args.get(p);
  if (argument) return isFixed(lang, argument, given, depth + 1);
  const init = constInitializer(lang, e);
  if (init) return isFixed(lang, init, given, depth + 1);
  let root: ts.Declaration = p;
  // ([name, column]) => ..., ({ name }) => ...
  while (ts.isBindingElement(root) && !root.initializer)
    root = root.parent.parent;
  if (!ts.isParameter(root) || root.dotDotDotToken || root.initializer)
    return false;
  if (root === p && literalType(lang, root.type)) return true;
  const fn = root.parent;
  const at = fn.parameters.indexOf(root);
  const call = fn.parent;
  // items.map((item) => ...)
  if (
    ts.isCallExpression(call) &&
    call.arguments[0] === fn &&
    ts.isPropertyAccessExpression(call.expression)
  )
    return (
      at === 0 && isFixed(lang, call.expression.expression, given, depth + 1)
    );
  const calls = given.query ? undefined : callsInFile(lang, fn);
  return (
    !!calls &&
    calls.every(
      (x) =>
        x.arguments[at] &&
        !x.arguments.slice(0, at + 1).some(ts.isSpreadElement) &&
        isFixed(lang, x.arguments[at], given, depth + 1),
    )
  );
}

function withArguments(
  given: Given,
  fn: Fn | undefined,
  call: ts.CallExpression,
): Given {
  const args = call.arguments.some(ts.isSpreadElement) ? [] : call.arguments;
  return {
    ...given,
    args: new Map([
      ...given.args,
      ...(fn?.parameters ?? []).flatMap((p, i) =>
        args[i] && !p.dotDotDotToken ? [[p, args[i]] as const] : [],
      ),
    ]),
  };
}

function pieces(
  lang: Language,
  expr: ts.Expression,
  given: Given,
  depth = 0,
): Piece[] {
  lang.tick();
  const e = unbox(expr);
  if (depth > 8) return [e];
  if (ts.isTemplateExpression(e))
    return [
      e.head.text,
      ...e.templateSpans.flatMap((span) => [
        ...pieces(lang, span.expression, given, depth + 1),
        span.literal.text,
      ]),
    ];
  if (
    ts.isBinaryExpression(e) &&
    e.operatorToken.kind === ts.SyntaxKind.PlusToken
  )
    return [
      ...pieces(lang, e.left, given, depth + 1),
      ...pieces(lang, e.right, given, depth + 1),
    ];
  const v = lang.value(e);
  if (v === null || typeof v !== "object") return [String(v)];
  if (ts.isConditionalExpression(e)) {
    // Read the branch with more open parts. The other one is not worse.
    const yes = pieces(lang, e.whenTrue, given, depth + 1);
    const no = pieces(lang, e.whenFalse, given, depth + 1);
    return open(no) > open(yes) || !yes.join("") ? no : yes;
  }
  if (ts.isIdentifier(e)) {
    const init = constInitializer(lang, e);
    if (init) {
      const inner = pieces(lang, init, given, depth + 1);
      // A plain open value keeps its name: const id = read(); `id = ${id}`.
      return inner.length > 1 || typeof inner[0] === "string" ? inner : [e];
    }
  }
  if (ts.isCallExpression(e) && !ts.isOptionalChain(e)) {
    const callee = unbox(e.expression);
    if (ts.isIdentifier(callee)) {
      const fn = functionOf(lang.declaration(callee));
      const inner = resultPieces(lang, fn, withArguments(given, fn, e), depth);
      if (inner.length > 1) return inner;
    }
    // items.map((x) => `...`).join(", ")
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === "join") {
      const list = itemWriter(lang, callee.expression);
      if (list) {
        const inner = resultPieces(lang, list.write, given, depth);
        if (inner.length > 1) return inner;
      } else if (isFixed(lang, callee.expression, given)) return ["x"];
    }
  }
  return isFixed(lang, e, given) ? ["x"] : [e];
}

// A single value, not a list or a part of a statement that a call returns.
function singleValue(expr: ts.Expression): boolean {
  const e = unbox(expr);
  if (
    ts.isIdentifier(e) ||
    ts.isPropertyAccessExpression(e) ||
    ts.isElementAccessExpression(e)
  )
    return true;
  if (ts.isBinaryExpression(e))
    return singleValue(e.left) || singleValue(e.right);
  return (
    ts.isCallExpression(e) &&
    ((ts.isIdentifier(e.expression) &&
      ["Number", "String", "parseInt", "parseFloat"].includes(
        e.expression.text,
      )) ||
      (ts.isPropertyAccessExpression(e.expression) &&
        ["toString", "toFixed", "toISOString", "stringify"].includes(
          e.expression.name.text,
        )))
  );
}

/**
 * Does the text put a value into SQL where a bound parameter could stand?
 * true: no. false: yes. undefined: this text does not tell, for example because
 * an open value is the name of a table, which no parameter can stand for.
 */
export function sqlValuesAreBound(
  lang: Language,
  expr: ts.Expression,
  everyStatement = false,
): boolean | undefined {
  const list: Piece[] = [];
  let parts = pieces(lang, expr, { args: new Map(), query: false });
  if (typeof parts[0] === "string" && QUERY.test(parts[0]))
    parts = pieces(lang, expr, { args: new Map(), query: true });
  for (const piece of parts) {
    const end = list.length - 1;
    if (typeof piece === "string" && typeof list[end] === "string")
      list[end] += piece;
    else list.push(piece);
  }
  if (list.every((x) => typeof x === "string")) return true;
  // "'", '"' and "`" are quotes, "-" and "*" are comments, "$..$" is a body.
  let mode = "";
  let unclear = false;
  let statement = "";
  let last = "";
  let depth = 0;
  let inValues = false;
  for (const [at, piece] of list.entries()) {
    lang.tick();
    if (typeof piece !== "string") {
      const before = at ? list[at - 1] : "";
      const after = list[at + 1] ?? "";
      const left = typeof before === "string" ? before.slice(-1) : "";
      const right = typeof after === "string" ? after : "";
      const utility = UTILITY_WORDS.has(statement);
      // `$${n}` and `:${key}` are placeholders. The value itself is bound.
      if (mode || !/(?:^|[^:])[:$@]$/.test(String(before))) unclear = true;
      if (mode === "'") {
        // CREATE USER ... PASSWORD '...' takes no parameter in every database,
        // but some drivers write the values into the text themselves.
        if (!utility || everyStatement) return false;
      } else if (!mode && !utility) {
        const isCast = typeof before === "string" && before.endsWith("::");
        const join = unbox(piece);
        if (
          ts.isCallExpression(join) &&
          ts.isPropertyAccessExpression(join.expression) &&
          join.expression.name.text === "join" &&
          numbers(lang, join.expression.expression)
        )
          return false;
        if (
          !isCast &&
          !/[\w$:@.]/.test(left) &&
          !/^[\w.(]/.test(right) &&
          !NAME_WORDS.has(last)
        ) {
          if (
            ((/^[=<>]$/.test(last) || VALUE_WORDS.has(last)) &&
              singleValue(piece)) ||
            (inValues && computedNumber(lang, piece))
          )
            return false;
        }
      }
      last = "x";
      if (!statement) statement = "?";
      continue;
    }
    for (let i = 0; i < piece.length; i++) {
      const c = piece[i];
      if (mode) {
        if (mode === "-") {
          if (c === "\n") mode = "";
        } else if (mode === "*") {
          if (c === "*" && piece[i + 1] === "/") {
            mode = "";
            i++;
          }
        } else if (mode.length > 1) {
          if (piece.startsWith(mode, i)) {
            i += mode.length - 1;
            mode = "";
          }
        } else if (c === "\\" && mode === "'") i++;
        else if (c === mode) mode = "";
        continue;
      }
      const rest = piece.slice(i, i + 130);
      if (/^\s/.test(c)) continue;
      if (rest.startsWith("--")) mode = "-";
      else if (rest.startsWith("/*")) {
        mode = "*";
        i++;
      } else if (c === "'" || c === '"' || c === "`") {
        mode = c;
        last = c;
      } else if (c === "$" && /^\$(?:[A-Za-z_]\w*)?\$/.test(rest)) {
        mode = /^\$(?:[A-Za-z_]\w*)?\$/.exec(rest)![0];
        i += mode.length - 1;
        last = "$";
      } else if (c === ";" && !depth) {
        statement = "";
        last = "";
        inValues = false;
      } else if (/[A-Za-z_]/.test(c)) {
        const word = /^\w+/.exec(rest)![0];
        i += word.length - 1;
        last = word.toUpperCase();
        if (!statement) statement = last;
        if (!depth) inValues = last === "VALUES";
      } else {
        if (c === "(") depth++;
        else if (c === ")") depth--;
        last = c;
      }
    }
  }
  return unclear ? undefined : true;
}
