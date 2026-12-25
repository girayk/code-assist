import ts from "typescript";
import { Language, lexicalSite, place, relative, walk } from "./language";
import { append, hash, Method, Observation } from "./model";

// Local imports and barrel aliases can point to the same top-level value.
// Offsets move with unrelated edits. Nested bindings keep their lexical site.
function stableBinding(d: ts.Declaration) {
  if (
    (ts.isVariableDeclaration(d) &&
      ts.isSourceFile(d.parent.parent.parent) &&
      ts.isVariableStatement(d.parent.parent)) ||
    ((ts.isClassDeclaration(d) || ts.isFunctionDeclaration(d)) &&
      ts.isSourceFile(d.parent))
  ) {
    if (d.name && ts.isIdentifier(d.name))
      return JSON.stringify([relative(d), d.kind, d.name.text]);
  }
}

type Callable = ReturnType<Language["syntax"]>["functions"][number];
const nameOf = (fn: Callable) =>
  fn.name?.getText() ??
  (ts.isVariableDeclaration(fn.parent) || ts.isPropertyDeclaration(fn.parent)
    ? fn.parent.name.getText()
    : undefined);
const keyOf = (fn: Callable, name: string) => {
  const owner = ts.isPropertyDeclaration(fn.parent)
    ? fn.parent.parent
    : fn.parent;
  return ts.isClassDeclaration(owner) ? owner.name?.text + "." + name : name;
};

// Preserve all external names, member accesses, argument order, literals and operators.
// Only bindings local to this function may be renamed.
export function implementations(
  lang: Language,
  consumer: string,
  files: Set<string>,
  // Rows of an earlier report, for the files whose results still hold.
  known: readonly Observation[] = [],
) {
  const items: Observation[] = [];
  const kept = new Map<string, Observation[]>();
  for (const row of known) {
    if (row.kind !== "implementation" || row.consumer !== consumer) continue;
    const list = kept.get(row.file);
    if (list) list.push(row);
    else kept.set(row.file, [row]);
  }
  for (const sf of lang.sources) {
    const file = relative(sf);
    if (!files.has(file) || /\.generated\./.test(sf.fileName)) continue;
    const steps = lang.reused[file]?.rows;
    if (steps !== undefined) {
      items.push(...(kept.get(file) ?? []));
      lang.repeat(steps);
      lang.kept[file].rows = steps;
      continue;
    }
    const before = lang.steps;
    lang.syntax(sf).functions.forEach((fn) => {
      lang.tick();
      const parent = fn.parent;
      const name = nameOf(fn);
      if (!name) return;
      const locals = new Map<ts.Declaration, number>();
      const nodes: string[] = [];
      function record(kind: string, text: string) {
        nodes.push(kind, text);
        return true;
      }
      function recordIdentifier(n: ts.Identifier): boolean {
        const prop =
          (ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) ||
          (ts.isPropertyAssignment(n.parent) && n.parent.name === n);
        if (prop) return record("member", n.text);
        // A shorthand supplies both a literal key and a value binding.
        if (ts.isShorthandPropertyAssignment(n.parent))
          nodes.push("key", n.text);
        const d = lang.declaration(n);
        if (d && locals.has(d)) return record("local", String(locals.get(d)));
        const origin = lang.origin(n);
        if (origin) return record("origin", origin);
        if (d) return record("binding", stableBinding(d) ?? lexicalSite(d));
        const source = lang.valueSymbol(n)?.declarations?.[0];
        if (source && ts.isNamespaceImport(source)) {
          const spec = source.parent.parent.moduleSpecifier;
          if (!ts.isStringLiteral(spec) || spec.text.startsWith("."))
            return false;
          return record("namespace", spec.text);
        }
        if (
          source &&
          (ts.isImportClause(source) || ts.isImportSpecifier(source))
        )
          return false;
        return record("name", n.text);
      }
      // Stop at the first unsafe binding. Nested functions have their own entries.
      function visit(n: ts.Node): true | undefined {
        lang.tick();
        if (
          (ts.isParameter(n) || ts.isVariableDeclaration(n)) &&
          ts.isIdentifier(n.name)
        )
          locals.set(n, locals.size);
        if (n === fn.name) return ts.forEachChild(n, visit);
        if (ts.isIdentifier(n)) {
          if (!recordIdentifier(n)) return true;
        } else if (ts.isLiteralExpression(n) || ts.isPrivateIdentifier(n))
          nodes.push("literal", n.getText());
        else if (
          ts.isPrefixUnaryExpression(n) ||
          ts.isPostfixUnaryExpression(n)
        )
          nodes.push(String(n.kind), String(n.operator));
        else if (ts.isVariableDeclarationList(n))
          nodes.push(
            String(n.kind),
            String(n.flags & ts.NodeFlags.BlockScoped),
          );
        else if (n.kind === ts.SyntaxKind.ThisKeyword) {
          if (
            ts.isMethodDeclaration(fn) &&
            ts.isClassDeclaration(parent) &&
            parent.name &&
            ts.isSourceFile(parent.parent)
          ) {
            nodes.push(
              "this",
              relative(parent),
              parent.name.text,
              fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)
                ? "static"
                : "instance",
            );
          } else return true;
        } else nodes.push(String(n.kind));
        nodes.push("children=" + n.getChildCount());
        return ts.forEachChild(n, visit);
      }
      const eligible = !visit(fn);
      items.push({
        ...place(fn),
        consumer,
        kind: "implementation",
        key: keyOf(fn, name),
        detail:
          eligible && nodes.length >= 36
            ? hash(JSON.stringify(nodes))
            : undefined,
      });
    });
    if (lang.kept[file]) lang.kept[file].rows = lang.steps - before;
  }
  return items;
}

const split = (text: string) =>
  text
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 1)
    .map((word) =>
      word.length < 4 || word.endsWith("ss")
        ? word
        : word.replace(/ies$/, "y").replace(/s$/, ""),
    );
const mirrored: Record<string, string> = {
  ">": "<",
  ">=": "<=",
  "!==": "===",
  "!=": "===",
  "==": "===",
};
// What a method works with: the members, names, types, literals and operators
// of its code, and the words in its names. Names of local values count only as
// words, so that a copy with other names stays close to its original.
function vocabulary(fn: Callable, name: string) {
  const found: string[] = split(name);
  const local = new Set<string>();
  const declare = (n: ts.BindingName) => {
    if (ts.isIdentifier(n)) local.add(n.text);
    else
      for (const item of n.elements)
        if (ts.isBindingElement(item)) declare(item.name);
  };
  walk(fn, (n) => {
    if (ts.isParameter(n) || ts.isVariableDeclaration(n)) declare(n.name);
    else if (ts.isFunctionDeclaration(n) && n !== fn && n.name) declare(n.name);
  });
  walk(fn, (n) => {
    if (n === fn.name) return;
    if (ts.isIdentifier(n)) {
      const { parent } = n;
      const role =
        ts.isPropertyAccessExpression(parent) && parent.name === n
          ? "member"
          : ((ts.isPropertyAssignment(parent) ||
                ts.isPropertySignature(parent) ||
                ts.isShorthandPropertyAssignment(parent)) &&
                parent.name === n) ||
              (ts.isBindingElement(parent) && parent.propertyName === n)
            ? "key"
            : ts.isTypeReferenceNode(parent)
              ? "type"
              : local.has(n.text)
                ? undefined
                : "name";
      if (role) found.push(role + ":" + n.text);
      // A local name says something once, where it is declared.
      if (role || (parent as ts.NamedDeclaration).name === n)
        append(found, split(n.text));
    } else if (
      ts.isStringLiteralLike(n) ||
      ts.isTemplateHead(n) ||
      ts.isTemplateMiddleOrTemplateTail(n)
    ) {
      const text = n.text.trim();
      if (text) {
        found.push("text:" + text);
        append(found, split(text));
      }
    } else if (ts.isNumericLiteral(n)) found.push("number:" + n.text);
    else if (ts.isRegularExpressionLiteral(n))
      found.push(
        "pattern:" + n.text,
        ...(n.text.match(/\\[a-zA-Z]|\[[^\]\s]*\]/g) ?? []),
      );
    else if (ts.isBinaryExpression(n)) {
      const operator = ts.tokenToString(n.operatorToken.kind)!;
      found.push("operator:" + (mirrored[operator] ?? operator));
    } else if (ts.isPrefixUnaryExpression(n))
      found.push("operator:" + ts.tokenToString(n.operator) + "x");
    else if (
      ts.isAwaitExpression(n) ||
      ts.isForOfStatement(n) ||
      ts.isForStatement(n) ||
      ts.isWhileStatement(n) ||
      ts.isTryStatement(n) ||
      ts.isConditionalExpression(n) ||
      ts.isSpreadElement(n) ||
      ts.isNewExpression(n)
    )
      found.push("syntax:" + n.kind);
    else if (
      n.kind === ts.SyntaxKind.StringKeyword ||
      n.kind === ts.SyntaxKind.NumberKeyword ||
      n.kind === ts.SyntaxKind.BooleanKeyword
    )
      found.push("type:" + n.kind);
  });
  return found;
}
// Tests repeat code on purpose.
const testFile = (file: string) =>
  /\.(spec|test)\.|(^|\/)(tests?|e2e|__tests__|__mocks__)\//.test(file);
// Every method and module function that other code could call.
export function methods(
  lang: Language,
  consumer: string,
  files: Set<string>,
  // Rows of an earlier report for files that have not changed. A row depends
  // only on the text and the path of its file.
  known?: { rows: readonly Method[]; changed: ReadonlySet<string> },
): Method[] {
  const rows: Method[] = [];
  const kept = new Map<string, Method[]>();
  for (const row of known?.rows ?? []) {
    const list = kept.get(row.file);
    if (list) list.push(row);
    else kept.set(row.file, [row]);
  }
  // A report must not show text of the source, such as a secret in a string.
  const digests = new Map<string, string>();
  const digest = (word: string) => {
    let short = digests.get(word);
    if (!short) digests.set(word, (short = hash(word).slice(0, 8)));
    return short;
  };
  for (const sf of lang.sources) {
    const file = relative(sf);
    if (!files.has(file) || testFile(file) || /\.generated\./.test(file))
      continue;
    if (known && !known.changed.has(file)) {
      append(rows, kept.get(file) ?? []);
      continue;
    }
    for (const fn of lang.syntax(sf).functions) {
      const name = nameOf(fn);
      const { parent } = fn;
      const shared =
        ts.isClassLike(parent) ||
        ts.isPropertyDeclaration(parent) ||
        ts.isSourceFile(parent) ||
        (ts.isVariableDeclaration(parent) &&
          ts.isSourceFile(parent.parent.parent.parent));
      if (!name || !shared) continue;
      const count = new Map<string, number>();
      for (const word of vocabulary(fn, name))
        count.set(word, (count.get(word) ?? 0) + 1);
      if (count.size < 8) continue;
      const { line } = place(fn);
      rows.push({
        consumer,
        file,
        line,
        key: keyOf(fn, name),
        words: [...count]
          .map(([word, n]) => (n > 1 ? n + "*" + digest(word) : digest(word)))
          .join(" "),
      });
    }
  }
  return rows;
}
