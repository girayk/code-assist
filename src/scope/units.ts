import ts from "typescript";
import { Pack } from "../pack";
import { Language, Value, Fields, unbox } from "../language";

type Scope = NonNullable<Pack["scope"]>;
type Class = ts.ClassDeclaration;
type Owner = Class | ts.CallExpression;
const cls = (v: Value): v is Class =>
  !!v && typeof v === "object" && "kind" in v && ts.isClassDeclaration(v);
type Registration = {
  unit: Unit;
  key: string;
  owner?: Class;
  alias?: string;
  aliasInput?: Value;
  site: ts.Node;
  inputs?: Value[];
  metadata?: Fields;
  comparisonKey?: string;
};
type Ref = Class | Fields;
type Unit = {
  id: string;
  group: string;
  node: Owner;
  imports: Ref[];
  importSlots: (Ref | undefined)[];
  exports: Set<string>;
  entries: Map<string, Registration>;
  handlers: Class[];
  open: boolean;
  openMembers: boolean;
  serviceImports: Set<string>;
  opaqueServices: boolean;
  // Inputs of imported dependency modules, and gaps of any other kind.
  external: ts.Expression[];
  // Calls to a module that is known to provide only one service.
  services: ts.Expression[];
  incomplete: boolean;
  // A registration whose key cannot be read may be any class. An unsure one
  // has an implementation that cannot be read, but answers only for its key.
  hidden: boolean;
  unsure: Set<string>;
  global: boolean;
  conditionalGlobal: boolean;
  lists: Map<string, Value[]>;
};
const sharedKey = (name: string, slot: number) => "multi:" + name + "#" + slot;
function isShared(
  lang: Language,
  item: Fields,
  field: string,
  token: { from: string; name: string },
) {
  const expr = item.expressions.get(field);
  return (
    item.read(field) === token.name ||
    (!!expr && lang.origin(unbox(expr)) === token.from + "#" + token.name)
  );
}

export {
  type Scope,
  type Class,
  type Owner,
  cls,
  type Registration,
  type Ref,
  type Unit,
  sharedKey,
  isShared,
};
