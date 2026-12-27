import ts from "typescript";
import {
  Failure,
  settled,
  Fields,
  Language,
  Value,
  relative,
  identity,
} from "../language";
import { Pack } from "../pack";

type Spec = NonNullable<Pack["participants"]>;
type Contract = Spec["contracts"][number];
const isClass = (v: Value): v is ts.ClassDeclaration =>
  !!v && typeof v === "object" && "kind" in v && ts.isClassDeclaration(v);
type RecordSite = { owner: ts.ClassDeclaration; site: ts.Node; unit: string };
type Activation = { origin: string; call: ts.CallExpression };
const origin = (v: { from: string; name: string }) => v.from + "#" + v.name;

function collect(
  lang: Language,
  s: Spec,
  boot: ts.CallExpression,
  gap: (node: ts.Node) => void,
) {
  const pending = new Set<Fields | ts.ClassDeclaration>();
  const entries: RecordSite[] = [];
  const handlers = new Set<ts.ClassDeclaration>();
  const activations: Activation[] = [];
  let open = false;
  const unresolved = (node: ts.Node) => {
    open = true;
    gap(node);
  };
  function enqueue(value: Value, site: ts.Node, root = false) {
    const v = s.dynamic?.await ? settled(value) : value;
    if (isClass(v) || v instanceof Fields) {
      pending.add(v);
      return;
    }
    if (
      !root &&
      v instanceof Failure &&
      v.call &&
      ts.isPropertyAccessExpression(v.call.expression)
    ) {
      const fn = v.call.expression;
      const name = lang.origin(fn.expression) + "." + fn.name.text;
      if (
        s.contracts.some(
          (x) =>
            (x.kind === "uniqueName" || x.kind === "numericOptions") &&
            origin(x.activate) === name,
        )
      ) {
        activations.push({ origin: name, call: v.call });
        return;
      }
    }
    unresolved(site);
  }
  const first = boot.arguments[0];
  if (first) enqueue(lang.value(first), first, true);
  const root = pending.values().next().value;
  for (const ref of pending) {
    lang.tick();
    const layers: Fields[] = [];
    const target =
      ref instanceof Fields && s.dynamic ? ref.read(s.dynamic.target) : ref;
    let site: ts.Node = boot;
    if (isClass(target)) {
      site = target;
      const arg = lang.decorator(target, s.decorator)?.arguments[0];
      const data = arg && lang.value(arg);
      if (
        !(data instanceof Fields) ||
        data.opaque ||
        lang.modified(target) ||
        ts.getDecorators(target)?.length !== 1
      ) {
        unresolved(site);
        continue;
      }
      layers.push(data);
    } else if (!(
      s.dynamic?.inline &&
      ref === root &&
      ref instanceof Fields &&
      !ref.has(s.dynamic.target) &&
      !s.dynamic.exclude.some((k) => ref.has(k))
    )) {
      unresolved(site);
      continue;
    }
    if (ref instanceof Fields) layers.push(ref);
    const owners = new Set<ts.ClassDeclaration>();
    let closed = true;
    for (const layer of layers) {
      if (layer.opaque) {
        closed = false;
        continue;
      }
      const imports = layer.read(s.imports);
      if (Array.isArray(imports))
        for (const child of imports) {
          lang.tick();
          enqueue(child, site);
        }
      else if (imports !== undefined) unresolved(site);
      const list = s.handlers && layer.read(s.handlers);
      if (Array.isArray(list))
        for (const item of list) {
          lang.tick();
          if (isClass(item)) handlers.add(item);
          else unresolved(site);
        }
      else if (list !== undefined) unresolved(site);
      const members = layer.read(s.members);
      if (members === undefined) continue;
      if (!Array.isArray(members)) {
        closed = false;
        continue;
      }
      for (const v of members) {
        lang.tick();
        if (!isClass(v) || owners.has(v)) {
          closed = false;
          continue;
        }
        owners.add(v);
      }
    }
    if (!closed) {
      unresolved(site);
      continue;
    }
    const unit = identity(target) ?? relative(site);
    for (const owner of owners) entries.push({ owner, site, unit });
  }
  return { entries, activations, open, handlers };
}

export { type Spec, type Contract, isClass, origin, collect };
