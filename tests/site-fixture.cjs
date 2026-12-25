function fixture(s, name, origin) {
  const from = Array.isArray(origin) ? origin[0] : origin;
  const [base, method] = name.split(".");
  const spec = base === "default" ? "Alias" : "{" + base + " as Alias}";
  const intro = "import " + spec + " from '" + from + "';\n";
  const call = "Alias" + (method ? "." + method : "") + "()";
  if (s.kind === "decorator") {
    const target = s.targets[0];
    const decl = {
      class: "@Alias() class C{}",
      property: "class C{@Alias() x:unknown}",
      accessor: "class C{@Alias() get x(){return 1}}",
      parameter: "class C{fn(@Alias() a:string){}}",
      method: "class C{@Alias() fn(){}}",
    };
    return intro + decl[target];
  }
  if (s.kind === "call") return intro + call;
  if (s.kind === "new")
    return (
      intro +
      (s.argumentContract?.test.kind === "requiredTruthy"
        ? "new Alias({})"
        : "new Alias()")
    );
  if (s.kind === "jsx")
    return intro + "export const node=<Alias a={1} {...props}/>";
  if (s.kind === "reference") return intro + "export const p={provide:Alias}";
  if (s.kind === "directive")
    return "'" + name + "';export async function fn(){}";
  // An import rule covers the whole module. Use the binding, because an import
  // that only serves types is erased.
  if (s.kind === "import")
    return "import * as Alias from '" + from + "';\nconsole.log(Alias)";
  if (s.kind === "member") return intro + "const x=new Alias(); x." + method;
  if (s.kind === "implements")
    return intro + "class C implements Alias{" + s.members[0] + "(){}}";
  if (s.kind === "instance")
    return (
      intro +
      "async function boot(){const x=" +
      (method ? "await " + call : "new Alias()") +
      ";x." +
      s.members[0] +
      "()}"
    );
  throw Error(s.kind);
}
module.exports = fixture;
