import ts from "typescript";
import { Language, Fields, Failure, walk, unbox } from "../language";
import { FileMap } from "../pack";

// Project only unconditional top-level assignments to the export or its own
// fields. Keep the original expression when a pack needs to inspect a wrapper.
function configExport(lang: Language, sf: ts.SourceFile, packageType: unknown) {
  let expression: ts.Expression | undefined;
  const handled = new Set<ts.Identifier>();
  const writes = new Map<string, ts.Expression>();
  const exports = sf.statements.filter(ts.isExportAssignment);
  const access = (n: ts.Expression) =>
    ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n);
  const field = (
    n: ts.PropertyAccessExpression | ts.ElementAccessExpression,
  ) =>
    ts.isPropertyAccessExpression(n)
      ? n.name.text
      : lang.value(n.argumentExpression);
  for (const st of sf.statements) {
    if (!ts.isExpressionStatement(st)) continue;
    const assign = unbox(st.expression);
    if (
      !ts.isBinaryExpression(assign) ||
      assign.operatorToken.kind !== ts.SyntaxKind.EqualsToken
    )
      continue;
    const left = unbox(assign.left);
    if (!access(left)) continue;
    const receiver = unbox(left.expression);
    // The CommonJS exports binding initially points to module.exports.
    // Replacing module.exports detaches that binding for subsequent writes.
    if (ts.isIdentifier(receiver) && receiver.text === "exports") {
      if (
        !sf.fileName.endsWith(".js") ||
        (packageType !== undefined && packageType !== "commonjs") ||
        ts.isExternalModule(sf)
      )
        return new Failure("Unresolved configuration module format");
      handled.add(receiver);
      const key = field(left);
      if (typeof key !== "string" || key === "__proto__")
        return new Failure("Unresolved CommonJS configuration mutation");
      if (!expression) writes.set(key, unbox(assign.right));
      continue;
    }
    const target = access(receiver) ? receiver : left;
    const module = unbox(target.expression);
    if (
      !ts.isIdentifier(module) ||
      module.text !== "module" ||
      field(target) !== "exports"
    )
      continue;
    handled.add(module);
    if (target === left) {
      expression = unbox(assign.right);
      writes.clear();
    } else {
      const key = field(left);
      if (typeof key !== "string" || key === "__proto__")
        return new Failure("Unresolved CommonJS configuration mutation");
      writes.set(key, unbox(assign.right));
    }
  }
  if (exports.length > 1 || (handled.size && exports.length))
    return new Failure("Ambiguous configuration assignments");
  if (!handled.size) return exports[0]?.expression;

  let escaped = false;
  walk(sf, (n) => {
    lang.tick();
    if (
      ts.isIdentifier(n) &&
      (n.text === "module" || n.text === "exports") &&
      !handled.has(n) &&
      !(
        (ts.isPropertyAccessExpression(n.parent) ||
          ts.isPropertyAssignment(n.parent)) &&
        n.parent.name === n
      )
    )
      escaped = true;
    // Top-level CommonJS `this` aliases the initial exports object.
    if (!expression && n.kind === ts.SyntaxKind.ThisKeyword) escaped = true;
  });
  if (escaped) return new Failure("Unresolved CommonJS configuration mutation");
  if (!writes.size) return expression;
  // Applying assignments to an alias, accessor or custom prototype can run
  // code. Only a plain object with data properties has known write semantics.
  if (
    expression &&
    (!ts.isObjectLiteralExpression(expression) ||
      expression.properties.some(
        (p) => ts.isSetAccessorDeclaration(p) || ts.isGetAccessorDeclaration(p),
      ))
  )
    return new Failure("Unresolved CommonJS configuration mutation");
  const obj = expression ? lang.value(expression) : new Fields();
  if (!(obj instanceof Fields) || obj.opaque)
    return new Failure("Unresolved CommonJS configuration mutation");
  for (const [name, rhs] of writes) {
    obj.set(name, lang.value(rhs));
    obj.expressions.set(name, rhs);
  }
  return obj;
}

function unwrapConfig(
  lang: Language,
  expr: ts.Expression,
  wrappers: NonNullable<FileMap["configWrappers"]>,
  resolveVersion?: (dep: string) => string | undefined,
) {
  const follow = (node: ts.Expression) => {
    let cur = unbox(node);
    for (let depth = 0; ts.isIdentifier(cur) && depth < 16; depth++) {
      const d = lang.declaration(cur);
      if (
        !d ||
        !ts.isVariableDeclaration(d) ||
        !ts.isIdentifier(d.name) ||
        !d.initializer ||
        !(d.parent.flags & ts.NodeFlags.Const) ||
        lang.modified(d)
      )
        break;
      cur = unbox(d.initializer);
    }
    return cur;
  };
  let current = unbox(expr);
  const modified = new Set<string>();
  const seen = new Set<ts.Node>();
  while (!seen.has(current) && seen.size < 16) {
    seen.add(current);
    const resolved = follow(current);
    if (!ts.isCallExpression(resolved) || ts.isOptionalChain(resolved)) break;
    const match = wrappers.find((w) => {
      if (resolveVersion?.(w.package) !== w.version) return false;
      const target = w.factory.from + "#" + w.factory.name;
      if (w.curried) {
        const inner = follow(resolved.expression);
        return (
          ts.isCallExpression(inner) &&
          !ts.isOptionalChain(inner) &&
          lang.origin(inner.expression) === target
        );
      }
      return lang.origin(resolved.expression) === target;
    });
    if (!match) break;
    const argIndex = match.argument ?? 0;
    if (
      resolved.arguments.length <= argIndex ||
      resolved.arguments.slice(0, argIndex + 1).some(ts.isSpreadElement)
    )
      break;
    for (const key of match.modifies) modified.add(key);
    current = unbox(resolved.arguments[argIndex]);
  }
  return { expr: current, modified };
}

export { configExport, unwrapConfig };
