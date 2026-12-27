import { Language, Place } from "../language";
import { Context, Facts } from "../model";
import { FileMap } from "../pack";

type Parameter = {
  index: number;
  name: string;
  optional: boolean;
  rest: boolean;
};
type Names = Map<string, Map<string, Place>>;
function constraints(
  c: Context,
  lang: Language,
  tree: FileMap["trees"][number],
  site: Place,
  segments: string[],
  params: Parameter[],
  nodes: Names,
  candidates: (() => void)[],
) {
  const checks = tree.constraints!;
  const firstIndex = new Map<string, number>();
  const shape = segments.map((s) => "literal:" + s);
  for (const { index, name, rest, optional } of params) {
    lang.tick();
    const subject = JSON.stringify([site.file, index, name]);
    const key = JSON.stringify(["parameter", subject]);
    c.plan.expect(key, [checks.terminal, checks.unique]);
    const scoped = c.candidate(key);
    if (!firstIndex.has(name)) firstIndex.set(name, index);
    candidates.push(() => {
      scoped.check(
        checks.terminal,
        subject,
        site,
        rest && index < segments.length - 1,
        "Non-terminal catch-all " + name,
      );
      scoped.check(
        checks.unique,
        subject,
        site,
        firstIndex.get(name) !== index,
        "Repeated route parameter " + name,
      );
    });
    shape[index] = optional ? "optional" : rest ? "rest" : "one";
    const node = JSON.stringify(shape.slice(0, index + 1));
    const known = nodes.get(node) ?? new Map<string, Place>();
    if (!known.has(name)) known.set(name, site);
    nodes.set(node, known);
  }
}
function planConsistentNames(
  c: Context,
  lang: Language,
  rule: NonNullable<FileMap["trees"][number]["constraints"]>["consistent"],
  nodes: Names,
) {
  return Array.from(nodes, ([node, names]) => {
    const candidate = JSON.stringify(["parameter names", node]);
    c.plan.expect(candidate, [rule]);
    const scoped = c.candidate(candidate);
    return () => {
      const earlier: [string, Place][] = [];
      for (const [name, site] of names) {
        for (const [other, otherSite] of earlier) {
          lang.tick();
          const subject = JSON.stringify([node, ...[other, name].sort()]);
          const message = "Different parameter names " + name + " and " + other;
          if (earlier.length === 1)
            scoped.check(rule, subject, site, true, message, [otherSite]);
          else scoped.finding(rule, subject, site, message, [otherSite]);
        }
        earlier.push([name, site]);
      }
      if (earlier.length === 1)
        scoped.check(rule, node, earlier[0][1], false, "");
    };
  });
}
function segmentFacts(
  parts: string[],
  tree: FileMap["trees"][number],
  parsed: Parameter[],
): Facts {
  const groups: string[] = [],
    slots: string[] = [],
    params: string[] = [],
    matchers: string[] = [],
    markers: string[] = [],
    visible: string[] = [];
  for (const [index, part] of parts.entries()) {
    if (tree.slot && part.startsWith(tree.slot)) {
      slots.push(part);
      continue;
    }
    const marker = tree.markers?.find((x) => part.startsWith(x));
    if (marker) markers.push(marker);
    if (
      !marker &&
      tree.group &&
      part.startsWith(tree.group[0]) &&
      part.endsWith(tree.group[1])
    ) {
      groups.push(part);
      continue;
    }
    visible.push(part);
    if (!tree.params) continue;
    const [left, right] = tree.params;
    let atom = part.slice(marker?.length ?? 0);
    if (!atom.startsWith(left) || !atom.endsWith(right)) continue;
    atom = atom.slice(left.length, -right.length);
    const optional = atom.startsWith(left) && atom.endsWith(right);
    if (optional) atom = atom.slice(left.length, -right.length);
    const catchAll = !!tree.catchAll && atom.startsWith(tree.catchAll);
    if (catchAll) atom = atom.slice(tree.catchAll!.length);
    if (tree.matcher && atom.includes(tree.matcher)) {
      const [name, matcher] = atom.split(tree.matcher);
      atom = name;
      matchers.push([index, name, matcher].join(":"));
    }
    if (
      atom &&
      !atom.includes(left) &&
      !atom.includes(right) &&
      (!optional || catchAll)
    )
      parsed.push({ index, name: atom, optional, rest: catchAll });
    params.push(
      [
        index,
        atom,
        optional ? "optional" : "required",
        catchAll ? "rest" : "one",
      ].join(":"),
    );
  }
  return {
    groups,
    slots,
    params,
    markers,
    ...(tree.matcher ? { matchers } : {}),
    physical: parts,
    pattern: markers.length ? "unresolved" : "/" + visible.join("/"),
  };
}

export {
  type Parameter,
  type Names,
  constraints,
  planConsistentNames,
  segmentFacts,
};
