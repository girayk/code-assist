import { satisfies } from "semver";
import ts from "typescript";
import { Language, Place, place, relative, unbox, Fields } from "./language";
import { Context } from "./model";
import { FileMap } from "./pack";
import { prologue } from "./sites";
import {
  type Exports,
  type Shape,
  marked,
  shape,
  hiddenFunction,
} from "./modules-exports";

type Contract = NonNullable<FileMap["graph"]>["contracts"][number];
function inspect(
  c: Context,
  lang: Language,
  sf: ts.SourceFile,
  spec: Contract,
  info: Exports,
  settings: Fields | undefined,
  release: string,
  candidates?: GraphCandidate[],
) {
  const enabled = spec.enabledBy ? settings?.read(spec.enabledBy) : true;
  if (enabled === false || enabled === undefined) {
    for (const item of candidates ?? [])
      c.candidate(item.key).inapplicable(spec.rule, item.site);
    return;
  }
  const gap = (p: Place) =>
    c.gap("Unresolved " + spec.directive + " contract", p, [spec.rule.id]);
  const check = (
    candidate: string,
    name: string,
    p: Place,
    result: Shape,
    extra: Place[] = [],
  ) => {
    const scoped = c.candidate(candidate);
    const unknown = enabled !== true || result === "unknown";
    if (unknown)
      scoped.gap("Unresolved " + spec.directive + " contract", p, [
        spec.rule.id,
      ]);
    const invalid =
      result === "sync" ||
      (result === "value" && spec.expect === "asyncExports");
    scoped.check(
      spec.rule,
      JSON.stringify([relative(sf), spec.directive, name]),
      p,
      !unknown && invalid,
      name + " violates " + spec.directive,
      extra,
    );
  };
  const module = marked(sf, spec.directive);
  const covered = new Set<ts.Node>();
  if (module) {
    if (info.opaque) gap(place(sf));
    for (const [name, declaration] of info.targets) {
      const where = info.values.get(name)!;
      const local = declaration.getSourceFile() === sf;
      const found = info.opaque && !local ? "unknown" : shape(declaration);
      const kind =
        found === "sync" &&
        local &&
        spec.expect === "asyncExports" &&
        hiddenFunction(
          declaration,
          !!spec.exportList && satisfies(release, spec.exportList),
        )
          ? "unknown"
          : found;
      const target =
        ts.isVariableDeclaration(declaration) && declaration.initializer
          ? unbox(declaration.initializer)
          : declaration;
      covered.add(target);
      c.observe(
        where,
        "export",
        name,
        kind,
        spec.directive,
        local ? [] : [place(declaration)],
        { origin: relative(declaration) },
      );
      const candidate = candidates?.find(
        (x) => x.kind === "export" && x.name === name,
      );
      if (candidate)
        check(
          candidate.key,
          name,
          where,
          kind,
          local ? [] : [place(declaration)],
        );
    }
  } else {
    for (const item of candidates ?? [])
      if (item.kind === "export")
        c.candidate(item.key).inapplicable(spec.rule, item.site);
  }
  if (!spec.inline) {
    for (const item of candidates ?? [])
      if (item.kind === "inline")
        c.candidate(item.key).inapplicable(spec.rule, item.site);
    return;
  }
  lang.syntax(sf).bodies.forEach((n) => {
    lang.tick();
    if (
      !ts.isFunctionLike(n.parent) ||
      !("body" in n.parent) ||
      n.parent.body !== n ||
      covered.has(n.parent)
    )
      return;
    const marker = prologue(n.statements).find(
      (x) => x.text === spec.directive,
    );
    if (!marker) return;
    const fn = n.parent;
    const owner =
      fn.name?.getText() ??
      (ts.isVariableDeclaration(fn.parent)
        ? fn.parent.name.getText()
        : "anonymous");
    const async =
      ts.canHaveModifiers(fn) &&
      ts.getModifiers(fn)?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
    const item = candidates?.find((x) => x.kind === "inline" && x.node === fn);
    if (item)
      check(
        item.key,
        "function " + owner,
        place(marker),
        async ? "async" : "sync",
      );
  });
  for (const item of candidates ?? [])
    if (item.kind === "inline" && !item.node)
      c.candidate(item.key).inapplicable(spec.rule, item.site);
}

type GraphCandidate = {
  key: string;
  kind: "export" | "inline";
  name?: string;
  site: Place;
  node?: ts.FunctionLikeDeclaration;
};

function graphCandidates(
  lang: Language,
  sf: ts.SourceFile,
  spec: Contract,
  info: Exports,
): GraphCandidate[] {
  const module = marked(sf, spec.directive);
  const covered = new Set<ts.Node>();
  if (module)
    for (const declaration of info.targets.values()) {
      const target =
        ts.isVariableDeclaration(declaration) && declaration.initializer
          ? unbox(declaration.initializer)
          : declaration;
      covered.add(target);
    }
  const out: GraphCandidate[] = [...info.values].map(([name, site]) => ({
    key: JSON.stringify([relative(sf), spec.directive, "export", name]),
    kind: "export",
    name,
    site,
  }));
  if (spec.inline)
    lang.syntax(sf).bodies.forEach((n) => {
      lang.tick();
      if (
        !ts.isFunctionLike(n.parent) ||
        !("body" in n.parent) ||
        n.parent.body !== n ||
        covered.has(n.parent)
      )
        return;
      const marker = prologue(n.statements).find(
        (x) => x.text === spec.directive,
      );
      if (marker)
        out.push({
          key: JSON.stringify([
            relative(sf),
            spec.directive,
            "inline",
            n.parent.getStart(sf),
          ]),
          kind: "inline",
          site: place(marker),
          node: n.parent as ts.FunctionLikeDeclaration,
        });
    });
  return out;
}

export { type Contract, inspect, type GraphCandidate, graphCandidates };
