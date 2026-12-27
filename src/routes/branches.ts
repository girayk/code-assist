import { commandModes, type Project } from "../manifest";
import { Language, Place } from "../language";
import { Context } from "../model";
import { FileMap } from "../pack";

type Branch = { site: Place; role: string; parts: string[] };
function planBranches(
  c: Context,
  lang: Language,
  tree: FileMap["trees"][number],
  index: number,
  entries: Branch[],
  project: Project,
  candidates: (() => void)[],
) {
  const spec = tree.branches!;
  const literal = (x: string) => /^[a-zA-Z0-9_-]+$/.test(x);
  const group = (x: string) =>
    tree.group && x.startsWith(tree.group[0]) && x.endsWith(tree.group[1]);
  const layouts = new Map<string, Place>();
  const pages = new Map<string, Map<string, Place>>();
  const slotSegment = (x: string) => literal(x) || group(x);
  const pageSegment = (x: string) =>
    /^\.?[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/.test(x) || group(x);
  const visible = (parts: string[]) => parts.filter((x) => !group(x)).join("/");
  function child(parent: string, parts: string[], site: Place) {
    const name = visible(parts);
    if (!name) return;
    if (!pages.has(parent)) pages.set(parent, new Map());
    pages.get(parent)!.set(name, site);
  }
  // A folder that is only a parameter. The name must be equal to be one path.
  const segment = (x: string) => {
    if (pageSegment(x)) return "literal";
    if (!tree.params) return;
    const [left, right] = tree.params;
    let name = x;
    for (let i = 0; i < 2 && name.startsWith(left) && name.endsWith(right); i++)
      name = name.slice(left.length, -right.length);
    if (tree.catchAll && name.startsWith(tree.catchAll))
      return literal(name.slice(tree.catchAll.length)) ? "rest" : undefined;
    return literal(name) && left + name + right === x ? "one" : undefined;
  };
  const { builds } = spec;
  const modes =
    builds && commandModes(project.scripts, builds.tokens, builds.flags);
  type Conflict = "nested" | "rest" | "names" | "restNames" | "optional";
  const fails = (conflict: Conflict) =>
    !!builds?.failures.some(
      (x) =>
        x.conflict === conflict &&
        x.version === project.release &&
        modes!.has(x.mode),
    );
  // Next to each other, `[id]` and `[slug]` can also be one path.
  const anyName = fails("names");
  const anyRest = fails("restNames");
  const sameRest = fails("rest");
  // The path without the names of its parameters.
  const unnamed = (parts: string[]) =>
    parts.map((x) => {
      const kind = segment(x);
      if (kind !== "one" && kind !== "rest") return x;
      const [left, right] = tree.params!;
      const outer = x.startsWith(left + left) ? [left + left, right + right] : [left, right];
      return outer.join(kind === "rest" ? tree.catchAll! : "");
    });
  const urls = new Map<string, Branch[]>();
  const singles: typeof urls = new Map();
  const rests: typeof urls = new Map();
  const slots = new Map<
    string,
    {
      parent: string;
      page?: Place;
      fallback?: Place;
      covered: Set<string>;
      opaque: boolean;
    }
  >();
  for (const entry of entries) {
    lang.tick();
    const { site, role, parts } = entry;
    const slot = tree.slot
      ? parts.findIndex((x) => x.startsWith(tree.slot!))
      : -1;
    if (slot !== -1) {
      const name = parts[slot].slice(tree.slot!.length);
      if (
        !literal(name) ||
        name === spec.reserved ||
        !parts.slice(0, slot).every(slotSegment)
      )
        continue;
      const parent = parts.slice(0, slot).join("/"),
        key = parts.slice(0, slot + 1).join("/");
      if (!slots.has(key))
        slots.set(key, { parent, opaque: false, covered: new Set() });
      const s = slots.get(key)!;
      const rest = parts.slice(slot + 1);
      if (role === spec.fallback) {
        if (!rest.length) s.fallback = site;
        else s.opaque = true;
      }
      if (role !== spec.page) continue;
      if (!rest.length) s.page = site;
      else if (rest.every(slotSegment)) {
        const route = visible(rest);
        s.covered.add(route);
        child(parent, rest, site);
      } else s.opaque = true;
      continue;
    }
    const physical = parts.join("/");
    if (role === spec.layout) layouts.set(physical, site);
    if (role !== spec.page) continue;
    const kinds = new Set(parts.map(segment));
    if (kinds.has(undefined)) continue;
    const routes = kinds.has("rest") ? rests : kinds.has("one") ? singles : urls;
    const url =
      "/" +
      visible(
        (routes === singles && anyName) || (routes === rests && anyRest)
          ? unnamed(parts)
          : parts,
      );
    const occurrences = routes.get(url) ?? [];
    occurrences.push(entry);
    routes.set(url, occurrences);
  }
  // A page in a group below another page of the same path is no second branch:
  // the page of the outer folder answers.
  const nested = (a: Branch, b: Branch) => {
    lang.tick();
    const [outer, inner] =
      a.parts.length <= b.parts.length ? [a.parts, b.parts] : [b.parts, a.parts];
    return outer.every((part, i) => part === inner[i]);
  };
  const nestedFails = fails("nested");
  // A parameter page alone has no neighbor to compare.
  const shared = [
    ...singles,
    ...(sameRest || anyRest ? rests : []),
  ].filter(([, occurrences]) => occurrences.length > 1);
  for (const [url, occurrences] of [...urls, ...shared]) {
    const key = JSON.stringify(["public route", index, url]);
    c.plan.expect(key, [spec.groupRule]);
    const scoped = c.candidate(key);
    const conflict = (a: Branch, b: Branch) =>
      rests.has(url) && visible(a.parts) !== visible(b.parts)
        ? anyRest
        : (nestedFails && urls.has(url)) ||
          (!nested(a, b) && (!rests.has(url) || sameRest));
    candidates.push(() => {
      const seen: Branch[] = [];
      let violation = false;
      for (const entry of occurrences) {
        lang.tick();
        const other = seen.find((x) => conflict(x, entry));
        seen.push(entry);
        if (!other) continue;
        const message = "Multiple pages publish " + url;
        if (violation)
          scoped.finding(spec.groupRule, url, entry.site, message, [
            other.site,
          ]);
        else
          scoped.check(spec.groupRule, url, entry.site, true, message, [
            other.site,
          ]);
        violation = true;
      }
      if (!violation)
        scoped.check(spec.groupRule, url, occurrences.at(-1)!.site, false, "");
    });
  }
  // `[[...rest]]` also answers the path of its parent folder.
  if (fails("optional")) {
    const optional = tree.params![0] + tree.params![0] + tree.catchAll;
    const pages = new Map<string, Branch>();
    const all = [urls, singles, rests].flatMap((x) => [...x.values()].flat());
    for (const entry of all) {
      const url = visible(unnamed(entry.parts));
      if (!pages.has(url)) pages.set(url, entry);
    }
    for (const entry of all) {
      lang.tick();
      const parts = entry.parts.filter((x) => !group(x));
      if (!parts.at(-1)?.startsWith(optional)) continue;
      const url = "/" + parts.slice(0, -1).join("/");
      const key = JSON.stringify(["optional route", index, entry.site.file]);
      c.plan.expect(key, [spec.groupRule]);
      const other = pages.get(visible(unnamed(parts.slice(0, -1))));
      candidates.push(() =>
        c
          .candidate(key)
          .check(
            spec.groupRule,
            entry.site.file,
            entry.site,
            !!other,
            "An optional catch-all and another page publish " + url,
            other ? [other.site] : [],
          ),
      );
    }
  }
  // The layout belongs to the physical branch. Compare the full relative
  // page paths below it, omitting groups only from the public path.
  const parents = new Set([...slots.values()].map((s) => s.parent));
  for (const occurrences of urls.values()) {
    const first = occurrences[0].parts.join("/");
    const { parts, site } = occurrences.findLast(
      (entry) => entry.parts.join("/") === first,
    )!;
    if (!parts.every(slotSegment)) continue;
    let parent = "";
    for (let i = 0; i < parts.length; i++) {
      lang.tick();
      if (parents.has(parent)) child(parent, parts.slice(i), site);
      parent = parent ? parent + "/" + parts[i] : parts[i];
    }
  }
  for (const [key, s] of slots) {
    lang.tick();
    if (!s.page) continue;
    const page = s.page;
    const id = JSON.stringify(["named slot", index, key]);
    c.plan.expect(id, [spec.slotRule]);
    const scoped = c.partition(key).candidate(id);
    candidates.push(() => {
      const layout = layouts.get(s.parent);
      let witness: Place | undefined;
      if (layout && !s.opaque)
        for (const [name, site] of pages.get(s.parent) ?? []) {
          lang.tick();
          if (!s.covered.has(name)) {
            witness = site;
            break;
          }
        }
      const related = [layout, witness, s.fallback].filter(
        (x): x is Place => !!x,
      );
      c.observe(
        page,
        "slotFallback",
        key,
        s.fallback
          ? "present"
          : witness
            ? "missing"
            : s.opaque
              ? "unknown"
              : "unproven",
        undefined,
        related,
      );
      if (s.opaque && !s.fallback)
        scoped.gap("Unresolved named slot alternatives", page, [
          spec.slotRule.id,
        ]);
      scoped.check(
        spec.slotRule,
        key,
        page,
        !!witness && !s.fallback,
        "Named slot has no fallback for a sibling page",
        related,
      );
    });
  }
}

export { type Branch, planBranches };
