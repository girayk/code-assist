import { evaluateCandidates } from "./coverage";
import ts from "typescript";
import { Language, Failure, Fields, Value, place } from "./language";
import { FileMap } from "./pack";
import { Context } from "./model";

type Specs = NonNullable<FileMap["collections"]>;
type Requirement = Specs[number]["requirements"][number];
function satisfies(
  lang: Language,
  row: Fields,
  test: Requirement,
): boolean | undefined {
  const val = row.read(test.field);
  if (val instanceof Failure) return;
  switch (test.expect) {
    case "text":
      return (
        typeof val === "string" &&
        !!val &&
        (!test.prefixes || test.prefixes.some((p) => val.startsWith(p)))
      );
    case "oneOf": {
      if (val) return typeof val === "number" && test.values.includes(val);
      const flag = row.read(test.fallbackBoolean);
      if (flag instanceof Failure) return;
      return typeof flag === "boolean";
    }
    case "nonemptyList": {
      if (!Array.isArray(val) || !val.length) return false;
      let complete = true;
      for (const item of val) {
        lang.tick();
        if (item instanceof Failure) {
          complete = false;
          continue;
        }
        if (!(item instanceof Fields)) return false;
        for (const name of test.strings) {
          const x = item.read(name);
          if (x instanceof Failure) complete = false;
          else if (typeof x !== "string") return false;
        }
      }
      return complete ? true : undefined;
    }
  }
}
export function collections(
  c: Context,
  lang: Language,
  sf: ts.SourceFile,
  obj: Fields,
  specs: Specs,
) {
  for (const spec of specs) {
    const fn = obj.read(spec.field);
    if (fn === undefined) continue;
    const result = lang.project(fn);
    const domain = JSON.stringify(["collection", place(sf).file, spec.field]);
    const inputs: string[] = [];
    const tasks: (() => void)[] = [];
    let complete = true;
    function incomplete() {
      complete = false;
      c.gap("Unresolved collection " + spec.field, place(sf), [spec.rule.id]);
    }
    const lists: Array<[string, Value]> = [];
    if (Array.isArray(result)) lists.push(["", result]);
    else if (result instanceof Fields && spec.phases) {
      for (const phase of spec.phases) {
        const list = result.read(phase);
        if (list !== undefined) lists.push([phase, list]);
      }
    } else {
      incomplete();
    }
    for (const [phase, list] of lists) {
      if (!Array.isArray(list)) {
        incomplete();
        continue;
      }
      for (const [index, row] of list.entries()) {
        lang.tick();
        const at = place(lang.sites.get(list)?.[index] ?? sf);
        const key = JSON.stringify([domain, phase, index]);
        inputs.push(key);
        c.plan.expect(key, [spec.rule]);
        tasks.push(() => {
          c.plan.scanned(domain, key);
          const scoped = c.candidate(key);
          const gap = () =>
            scoped.gap("Unresolved collection " + spec.field, at, [
              spec.rule.id,
            ]);
          if (!(row instanceof Fields)) {
            gap();
            scoped.check(spec.rule, key, at, false, "Unresolved row");
            return;
          }
          const results = spec.requirements.map((t) => satisfies(lang, row, t));
          const invalid = results.indexOf(false);
          const unsure = invalid < 0 && results.includes(undefined);
          if (unsure) gap();
          const field = spec.requirements[invalid]?.field;
          c.observe(
            at,
            "feature",
            spec.feature,
            unsure ? "unknown" : invalid < 0 ? "observed" : "invalid",
            spec.field,
            undefined,
            { phase, index },
          );
          scoped.check(
            spec.rule,
            JSON.stringify([at.file, spec.field, phase, field]),
            at,
            invalid >= 0,
            [spec.field, phase].filter(Boolean).join(".") +
              "[" +
              index +
              "] requires valid " +
              field,
          );
        });
      }
    }
    c.plan.domain(domain, inputs);
    if (!complete) c.plan.partial(domain);
    evaluateCandidates(tasks, "collections");
  }
}
