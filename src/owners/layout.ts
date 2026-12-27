import ts from "typescript";
import path from "node:path";
import { Language, Fields, unbox } from "../language";
import { FileMap } from "../pack";

function layoutSettings(
  lang: Language,
  expr: ts.Expression,
  spec: NonNullable<FileMap["pluginLayout"]>,
) {
  let config = unbox(expr);
  for (let depth = 0; ts.isIdentifier(config); depth++) {
    const d = lang.declaration(config);
    if (
      depth >= 16 ||
      !d ||
      !ts.isVariableDeclaration(d) ||
      !ts.isIdentifier(d.name) ||
      !d.initializer ||
      !(d.parent.flags & ts.NodeFlags.Const) ||
      lang.modified(d)
    )
      return;
    config = unbox(d.initializer);
  }
  if (
    ts.isCallExpression(config) &&
    !ts.isOptionalChain(config) &&
    lang.origin(config.expression) ===
      spec.wrapper.from + "#" + spec.wrapper.name &&
    config.arguments.length === 1
  )
    config = unbox(config.arguments[0]);
  return lang.value(config);
}

// Accept only a single statically identified plugin in the exported list.
// A second plugin can change the project root or file conventions.
function layoutTrees(
  lang: Language,
  expr: ts.Expression | Fields,
  s: NonNullable<FileMap["pluginLayout"]>,
  trees: FileMap["trees"],
) {
  const matches = (e: ts.Expression, o: typeof s.plugin) =>
    ts.isCallExpression(e) &&
    !ts.isOptionalChain(e) &&
    lang.origin(e.expression) === o.from + "#" + o.name;
  const outer = expr instanceof Fields ? expr : layoutSettings(lang, expr, s);
  if (!(outer instanceof Fields) || outer.opaque || outer.has(s.root)) return;
  const list = outer.expressions.get(s.list);
  if (!list || !ts.isArrayLiteralExpression(list) || list.elements.length !== 1)
    return;
  const plugin = unbox(list.elements[0]);
  if (
    !ts.isCallExpression(plugin) ||
    !matches(plugin, s.plugin) ||
    plugin.arguments.length > 1
  )
    return;
  const opts = plugin.arguments.length
    ? lang.value(plugin.arguments[0])
    : new Fields();
  if (
    !(opts instanceof Fields) ||
    opts.opaque ||
    s.reject.some((k) => opts.has(k))
  )
    return;
  const paths = opts.has(s.paths) ? opts.read(s.paths) : new Fields();
  if (!(paths instanceof Fields) || paths.opaque) return;
  const base = paths.read(s.base) ?? s.baseDefault;
  const dir =
    paths.read(s.folder) ??
    (typeof base === "string" ? base + "/" + s.nested : undefined);
  if (
    typeof dir !== "string" ||
    !dir ||
    dir.includes("\\") ||
    path.posix.isAbsolute(dir) ||
    dir.split("/").includes("..")
  )
    return;
  const roots: [string] = [path.posix.normalize(dir).replace(/\/$/, "")];
  const result: typeof trees = [];
  for (const tree of trees) {
    const ext = tree.extensionSetting && opts.read(tree.extensionSetting);
    if (ext === undefined) {
      result.push({ ...tree, roots });
      continue;
    }
    if (
      !Array.isArray(ext) ||
      !ext.every(
        (v) =>
          typeof v === "string" &&
          v.startsWith(".") &&
          tree.extensions?.includes(v.slice(1)),
      )
    )
      return;
    const [first, ...rest] = ext.map((v) => (v as string).slice(1));
    if (first) result.push({ ...tree, roots, extensions: [first, ...rest] });
  }
  return result;
}

export { layoutTrees };
