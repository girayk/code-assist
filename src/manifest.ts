import path from "node:path";
import { intersects, validRange, minVersion } from "semver";
import ts from "typescript";
import { Files, Fields, Place, functionValue } from "./language";
import { Context } from "./model";
import { Pack } from "./pack";
import { evaluateCandidates } from "./coverage";

export type Project = {
  entries: { site: Place; role: string }[];
  scripts: unknown;
  release: string;
  config?: { site: Place; settings: Fields; immediate: boolean };
  // The entries rest on default settings because the configuration is unread.
  assumed?: true;
  // The expression that hides the settings.
  unread?: Place;
};
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
// The modes in which the scripts of a project run a command. Without a script
// the command runs in its default mode. An argument that a shell fills in can
// be any flag, so that call has no known mode.
export function commandModes(
  scripts: unknown,
  tokens: string[],
  flags: string[],
) {
  const modes = new Set<string>();
  let called = false;
  for (const script of record(scripts) ? Object.values(scripts) : []) {
    if (typeof script !== "string") continue;
    for (const call of script.split(/&&|\|\||[;|&\n]/)) {
      const words = call.trim().split(/\s+/);
      const at = words.findIndex((_, i) =>
        tokens.every((token, k) => words[i + k] === token),
      );
      if (at === -1) continue;
      called = true;
      const extra = words.slice(at + tokens.length);
      const flag = extra.find((x) => flags.includes(x));
      if (flag) modes.add(flag);
      else if (!extra.some((x) => /[$`%]/.test(x))) modes.add("default");
    }
  }
  return called ? modes : new Set(["default"]);
}
export function manifest(
  c: Context,
  spec: NonNullable<Pack["manifest"]>,
  files: Files,
  paths: string[],
  pkg: Record<string, unknown>,
  resolve: (name: string) => string | undefined,
  tick: () => void,
  project: Project,
) {
  const site = { file: path.posix.join(c.consumer, "package.json"), line: 1 };
  const scripts = pkg.scripts;
  const minimumCandidates: {
    index: number;
    item: NonNullable<NonNullable<Pack["manifest"]>["packages"]>[number];
    entry: Project["entries"][number];
    key: string;
  }[] = [];
  for (const [index, item] of (spec.packages ?? []).entries()) {
    const minimum = item.minimum;
    if (!minimum) continue;
    const entry = project.entries.find(
      (x) =>
        minimum.roles.includes(x.role) &&
        item.extensions?.some((ext) => x.site.file.endsWith("." + ext)),
    );
    if (!entry) continue;
    const key = JSON.stringify([
      "manifest-minimum",
      index,
      item.dependency,
      entry.site.file,
    ]);
    c.plan.expect(key, [minimum.rule]);
    minimumCandidates.push({ index, item, entry, key });
  }
  const commandCandidates: {
    specifier: NonNullable<NonNullable<Pack["manifest"]>["commands"]>[number];
    index: number;
    script: string;
    command: unknown;
    key: string;
  }[] = [];
  if (record(scripts))
    for (const [index, specifier] of (spec.commands ?? []).entries()) {
      if (!specifier.conflict) continue;
      for (const [script, command] of Object.entries(scripts)) {
        if (typeof command !== "string") continue;
        const tokens = command
          .trim()
          .split(/[ \t]+/, specifier.tokens.length + 2);
        if (!specifier.tokens.every((t, i) => tokens[i] === t)) continue;
        const key = JSON.stringify(["manifest-command", index, script]);
        c.plan.expect(key, [specifier.conflict.rule]);
        commandCandidates.push({ specifier, index, script, command, key });
      }
    }
  const plannedChecks: (() => void)[] = [];
  for (const { item, entry, key } of minimumCandidates)
    plannedChecks.push(() => {
      const scoped = c.candidate(key);
      const minimum = item.minimum!;
      const version = resolve(item.dependency);
      if (
        !version ||
        !/^\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.+-]+)?$/.test(version) ||
        !/^\d+\.\d+\.\d+$/.test(version)
      ) {
        scoped.inapplicable(minimum.rule, site);
        return;
      }
      const parts = version.split(".").map(Number);
      const index = parts.findIndex((v, i) => v !== minimum.version[i]);
      scoped.check(
        project.assumed ? { ...minimum.rule, advisory: true } : minimum.rule,
        item.dependency,
        site,
        index !== -1 && parts[index] < minimum.version[index],
        item.dependency +
          " " +
          version +
          " is below " +
          minimum.version.join("."),
        [entry.site],
      );
    });
  for (const { specifier, command, key } of commandCandidates)
    plannedChecks.push(() => {
      const scoped = c.candidate(key);
      const conflict = specifier.conflict!;
      const tokens = (command as string)
        .trim()
        .split(/[ \t]+/, specifier.tokens.length + 2);
      const extra = tokens.slice(specifier.tokens.length);
      const mode =
        extra.length === 0
          ? "default"
          : extra.length === 1 && specifier.flags?.includes(extra[0])
            ? extra[0]
            : "unknown";
      if (mode !== "default" || !project.config) {
        scoped.inapplicable(conflict.rule, site);
        return;
      }
      const { settings, site: at } = project.config;
      const v = functionValue(settings.read(conflict.field));
      const fallback =
        conflict.alternate && settings.read(conflict.alternate.field);
      if (conflict.immediate && !project.config.immediate) {
        scoped.gap("Command reads configuration before settlement", at, [
          conflict.rule.id,
        ]);
        scoped.check(
          conflict.rule,
          conflict.field,
          at,
          false,
          "Default command conflicts with " + conflict.field,
          [site],
        );
      } else if (
        conflict.alternate &&
        fallback !== undefined &&
        (!(fallback instanceof Fields) ||
          fallback.opaque ||
          [...fallback.keys()].some((k) =>
            k.startsWith(conflict.alternate!.prefix),
          ))
      ) {
        scoped.gap("Alternate command configuration", at, [conflict.rule.id]);
        scoped.check(
          conflict.rule,
          conflict.field,
          at,
          false,
          "Default command conflicts with " + conflict.field,
          [site],
        );
      } else if (
        v &&
        typeof v === "object" &&
        "kind" in v &&
        (ts.isFunctionDeclaration(v) ||
          ts.isArrowFunction(v) ||
          ts.isMethodDeclaration(v) ||
          ts.isFunctionExpression(v)) &&
        settings.read(conflict.unless) === undefined
      ) {
        scoped.check(
          conflict.rule,
          conflict.field,
          at,
          true,
          "Default command conflicts with " + conflict.field,
          [site],
        );
      } else scoped.inapplicable(conflict.rule, at);
    });
  for (const [index, item] of (spec.declarations ?? []).entries()) {
    const check = item.compatibility;
    if (!check || !Object.hasOwn(pkg, item.field)) continue;
    const key = JSON.stringify([
      "manifest-range",
      index,
      item.field,
      item.member,
    ]);
    c.plan.expect(key, [check.rule]);
    plannedChecks.push(() => {
      const scoped = c.candidate(key);
      const container = pkg[item.field];
      const raw = item.member
        ? record(container)
          ? container[item.member]
          : undefined
        : container;
      if (raw == null) {
        scoped.inapplicable(check.rule, site);
        return;
      }
      let valid: boolean | undefined;
      if (
        typeof raw === "string" &&
        raw.length <= 256 &&
        validRange(raw) &&
        validRange(check.range)
      ) {
        try {
          if (minVersion(raw)) valid = intersects(raw, check.range);
        } catch {
          /* unsupported range */
        }
      }
      if (valid === undefined)
        scoped.gap("Unresolved package compatibility range", site, [
          check.rule.id,
        ]);
      scoped.check(
        check.rule,
        key,
        site,
        valid === false,
        check.rule.requirement ?? "Incompatible package ranges",
      );
    });
  }
  if (record(scripts))
    for (const [index, item] of (spec.commands ?? []).entries()) {
      const rule = item.rejectRule;
      if (!rule) continue;
      for (const [script, command] of Object.entries(scripts)) {
        tick();
        if (typeof command !== "string") continue;
        const tokens = command.trim().split(/[ \t]+/, item.tokens.length + 1);
        if (!item.tokens.every((v, i) => tokens[i] === v)) continue;
        const key = JSON.stringify([
          "manifest-rejected-command",
          index,
          script,
        ]);
        c.plan.expect(key, [rule]);
        plannedChecks.push(() => {
          const scoped = c.candidate(key);
          if (tokens.length !== item.tokens.length)
            scoped.inapplicable(rule, site);
          else
            scoped.check(
              rule,
              key,
              site,
              true,
              rule.requirement ?? "Unsupported command",
            );
        });
      }
    }
  const doc = spec.document;
  const file = doc && path.posix.join(c.consumer, doc.file);
  if (doc?.jsonRule && file && Object.hasOwn(files, file)) {
    const rule = doc.jsonRule;
    const key = JSON.stringify(["manifest-json", file]);
    c.plan.expect(key, [rule]);
    plannedChecks.push(() => {
      let bad = false;
      try {
        bad = !!files[file] && JSON.parse(files[file]) === null;
      } catch {
        bad = true;
      }
      c.candidate(key).check(
        rule,
        file,
        { file, line: 1 },
        bad,
        rule.requirement ?? "Invalid configuration document",
      );
    });
  }
  evaluateCandidates(plannedChecks);
  for (const item of spec.declarations ?? []) {
    if (!Object.hasOwn(pkg, item.field)) continue;
    const parent = pkg[item.field];
    if (item.member && (!record(parent) || !Object.hasOwn(parent, item.member)))
      continue;
    const value = item.member && record(parent) ? parent[item.member] : parent;
    const shape =
      typeof value !== "string"
        ? "unknown"
        : item.labels?.includes(value)
          ? value
          : /^[0-9]+\.[0-9]+\.[0-9]+$/.test(value)
            ? "exact"
            : "declared";
    c.observe(
      site,
      "feature",
      item.feature,
      "manifest",
      [item.field, item.member].filter(Boolean).join("."),
      undefined,
      { shape },
    );
  }
  for (const p of spec.packages ?? []) {
    const version = resolve(p.dependency);
    if (!version || !/^\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.+-]+)?$/.test(version))
      continue;
    const matches =
      p.extensions &&
      paths.some((f) => {
        tick();
        return p.extensions!.some((ext) => f.endsWith("." + ext));
      });
    c.observe(
      site,
      "feature",
      p.feature,
      "dependency",
      p.dependency,
      undefined,
      { version, ...(matches === undefined ? {} : { matchingFiles: matches }) },
    );
  }
  if (record(scripts))
    for (const specifier of spec.commands ?? [])
      for (const command of Object.values(scripts)) {
        tick();
        if (typeof command !== "string") continue;
        const tokens = command
          .trim()
          .split(/[ \t]+/, specifier.tokens.length + 2);
        if (specifier.tokens.every((t, i) => tokens[i] === t)) {
          const extra = tokens.slice(specifier.tokens.length);
          const mode =
            extra.length === 0
              ? "default"
              : extra.length === 1 && specifier.flags?.includes(extra[0])
                ? extra[0]
                : "unknown";
          c.observe(
            site,
            "feature",
            specifier.feature,
            "script",
            specifier.tokens.join(" "),
            undefined,
            {
              mode,
              ...((spec.packages ?? []).some(
                (x) =>
                  x.feature === specifier.feature &&
                  x.dependency === specifier.tokens[0] &&
                  resolve(x.dependency),
              )
                ? { declaredRunner: true }
                : {}),
            },
          );
        }
      }
  if (!doc || !file || !Object.hasOwn(files, file)) return;
  if (doc.jsonRule && !files[file]) return;
  const at = { file, line: 1 };
  const gap = () => c.gap("Unresolved configuration document", at, []);
  let obj: unknown;
  try {
    obj = JSON.parse(files[file]);
  } catch {
    return gap();
  }
  if (!record(obj)) return gap();
  const fields = (o: Record<string, unknown>) =>
    doc.fields.filter((k) => Object.hasOwn(o, k));
  function options(o: Record<string, unknown>): Record<string, string[]> {
    const settings: string[] = [];
    for (const [key, names] of Object.entries(doc!.nested ?? {})) {
      const item = o[key];
      if (!record(item)) continue;
      for (const name of names)
        if (Object.hasOwn(item, name))
          settings.push(
            key +
              "." +
              name +
              "=" +
              (typeof item[name] === "boolean"
                ? String(item[name])
                : typeof item[name]),
          );
    }
    return settings.length ? { settings } : {};
  }
  const group = obj[doc.group];
  c.observe(at, "feature", doc.feature, "document", undefined, undefined, {
    fields: fields(obj),
    ...options(obj),
  });
  if (group === undefined) return;
  if (!record(group)) return gap();
  for (const [name, item] of Object.entries(group)) {
    tick();
    if (!record(item)) {
      gap();
      continue;
    }
    c.observe(at, "feature", doc.feature, "member", name, undefined, {
      fields: fields(item),
      ...options(item),
      rootOnly: fields(obj).filter((k) => !Object.hasOwn(item, k)),
    });
  }
}
