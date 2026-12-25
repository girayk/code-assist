// Writes a failing and a working program for every rule of a selector, from the
// selector alone, and checks that the first is reported and the second is not.
// Nothing here names a package, so a new pack is covered without a change.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const semver = require("semver");
const { loadPacks, rules } = require("../../.build/pack");
const { analyze } = require("../../.build/engine");

const catalog = path.resolve(
  process.env.CODE_ASSIST_PACKS ?? ".build/code-assist-packs",
);
const packs = loadPacks(catalog);
const list = (value) => (value === undefined ? [] : [value].flat());

// Values that a test accepts and values that it reports.
const VALUES = {
  text: '"a"',
  number: "7",
  boolean: "true",
  array: '["a"]',
  object: "{ a: 1 }",
  function: "() => undefined",
};
function text(limits) {
  const start = limits.startsWith?.[0] ?? limits.prefix ?? "";
  return JSON.stringify(
    (start + "a").padEnd(limits.minLength ?? 1, "a") +
      (limits.endsWith?.[0] ?? ""),
  );
}
const types = {
  string: text,
  nonEmptyString: text,
  number: (t) => String(t.min ?? t.max ?? 7),
  boolean: () => "true",
  array: (t) =>
    t.itemExpect ? "[" + types[t.itemExpect[0]]({}) + "]" : VALUES.array,
  plainObject: () => VALUES.object,
  function: () => VALUES.function,
};
const wrongType = (kinds) =>
  [
    [VALUES.number, ["number"]],
    [VALUES.text, ["string", "nonEmptyString"]],
    [VALUES.boolean, ["boolean"]],
    [VALUES.array, ["array"]],
    [VALUES.object, ["plainObject"]],
  ].find(([, own]) => !own.some((k) => kinds.includes(k)))[0];

// undefined: the generator has no value of this kind.
function good(t) {
  const kind = t.kind;
  if (types[kind] && !t.path) return types[kind](t);
  switch (kind) {
    case "present":
    case "nonNullish":
    case "requiredTruthy":
    case "noInterpolatedString":
      return VALUES.text;
    case "oneOf":
      return JSON.stringify(t.values[0]);
    case "notString":
    case "notFunction":
      return VALUES.object;
    case "constructor":
      return "class Local {}";
    case "anyOf":
      return good(t.tests[0]);
    case "function":
      return nest(t.path, VALUES.function);
    case "exclusiveTruthy":
    case "exclusiveKeys":
    case "atLeastOnePresent":
      return "{ " + t.fields[0] + ": " + VALUES.text + " }";
  }
}
function bad(t) {
  switch (t.kind) {
    case "present":
    case "nonNullish":
    case "requiredTruthy":
      return "null";
    case "oneOf":
      return '"not one of the values"';
    case "notString":
      return VALUES.text;
    case "notFunction":
      return VALUES.function;
    case "constructor":
      return VALUES.number;
    case "noInterpolatedString":
      return "`SELECT a FROM b WHERE c = ${input}`";
    case "anyOf":
      return wrongType(t.tests.map((x) => x.kind));
    case "function":
      return t.path ? nest(t.path, VALUES.number) : VALUES.number;
    case "exclusiveTruthy":
      return (
        "{ " + t.fields.map((f) => f + ": " + VALUES.text).join(", ") + " }"
      );
    case "atLeastOnePresent":
      return "{ other: 1 }";
  }
  if (types[t.kind]) return wrongType([t.kind]);
}
const nest = (keys, value) =>
  keys.reduceRight(
    (v, key) => "{ " + JSON.stringify(key) + ": " + v + " }",
    value,
  );
function field(check) {
  const c = { ...check, kind: check.expect };
  switch (check.expect) {
    case "absent":
      return { good: undefined, bad: VALUES.text };
    case "falsy":
      return { good: "false", bad: VALUES.text };
    case "present":
      return { good: VALUES.text, bad: "null" };
    case "oneOf":
      return {
        good: JSON.stringify(check.values[0]),
        bad: '"not one of the values"',
      };
    case "notEquals":
      return {
        good: VALUES.text,
        bad:
          check.values[0] === "undefined"
            ? "undefined"
            : JSON.stringify(check.values[0]),
      };
    case "anyOf": {
      const kind = check.anyOf[0];
      return {
        good:
          kind === "oneOf"
            ? JSON.stringify(check.values[0])
            : types[kind](check),
        bad: check.anyOf.includes("oneOf")
          ? '"not one of the values"'
          : wrongType(check.anyOf),
      };
    }
    default:
      return (
        types[check.expect] && {
          good: types[check.expect](c),
          bad: wrongType([check.expect]),
        }
      );
  }
}
// { "a.b": "1", c: "2" } as the source of an object.
function object(fields) {
  const tree = {};
  for (const [name, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    const keys = name.split(".");
    let at = tree;
    for (const key of keys.slice(0, -1)) at = at[key] ??= {};
    at[keys.at(-1)] = value;
  }
  const print = (node) =>
    typeof node === "string"
      ? node
      : "{ " +
        Object.entries(node)
          .map(([k, v]) => JSON.stringify(k) + ": " + print(v))
          .join(", ") +
        " }";
  return print(tree);
}
// Pairs of field values: one program per field that can be wrong.
function options(check) {
  const base = {};
  if (check.when) {
    const { field: name, startsWith } = check.when;
    base[name] = startsWith ? JSON.stringify(startsWith[0] + "a") : VALUES.text;
    if (startsWith && !startsWith[0].endsWith("/"))
      base[name] = JSON.stringify(startsWith[0]);
    if (check.fields.includes(name)) delete base[name];
  }
  const names = check.fields;
  const all = (value) => Object.fromEntries(names.map((n) => [n, value]));
  if (check.expect === "allowedKeys")
    return [
      {
        good: { ...base, [names[0]]: VALUES.text },
        bad: { ...base, notAnOption: VALUES.text },
      },
    ];
  if (check.expect === "exclusiveKeys")
    return [
      {
        good: { ...base, [names[0]]: VALUES.text },
        bad: { ...base, ...all(VALUES.text) },
      },
    ];
  if (check.expect === "atLeastOnePresent")
    return names.map((n) => ({
      good: { ...base, [n]: VALUES.text },
      bad: { ...base, other: "1" },
    }));
  const value = field(check);
  if (!value) return [];
  return names.map((n) => ({
    good: { ...base, ...all(value.good) },
    bad: { ...base, ...all(value.good), [n]: value.bad },
  }));
}

// The arguments of a call: the checked one, and one that meets `whenArg`.
function withArguments(index, value, whenArg, own) {
  const args = [];
  const set = (at, source) => {
    while (args.length < at) args.push(VALUES.text);
    args[at] = source;
  };
  if (
    whenArg &&
    !(whenArg.argument === index && !whenArg.absent && !("equals" in whenArg))
  ) {
    const { argument, field: name } = whenArg;
    const met =
      "equals" in whenArg
        ? JSON.stringify(whenArg.equals)
        : whenArg.present
          ? VALUES.text
          : undefined;
    if (argument === index && name && own)
      return withArguments(index, object({ ...own, [name]: met }));
    if (!whenArg.absent && !("notEquals" in whenArg))
      set(argument, name ? object({ [name]: met }) : met);
  }
  set(index, value);
  return args.join(", ");
}

// How a name of a selector can be written as an object: it is a class, a
// function or a method of either, and each step may give a promise.
function receivers(root, steps, imported) {
  const first = [root, root + "()", "new " + root + "()"];
  let sources = imported.includes("*") ? [root] : first;
  for (const step of steps)
    sources = sources.flatMap((s) => [
      s + "." + step,
      s + "." + step + "()",
      "(await " + s + "." + step + "())",
      ...(/^[\w.]+$/.test(s) ? ["new " + s + "." + step + "()"] : []),
    ]);
  return [...new Set(sources)].filter((s) => /\)$/.test(s));
}
function imports(from, name) {
  const [head, ...steps] = name.split(".");
  return {
    line:
      head === "default"
        ? 'import Subject from "' + from + '";'
        : "import { " + head + ' as Subject } from "' + from + '";',
    steps,
  };
}
const inside = (statement) =>
  "export async function run(input) {\n  " + statement + "\n}\n";

// Every place where the selector finds its site, as functions of the arguments.
function* sites(selector, member) {
  for (const from of list(selector.from))
    for (const name of selector.names) {
      const label = [from, name, member].filter(Boolean).join(" ");
      const { line, steps } = imports(from, name);
      const subject = ["Subject", ...steps].join(".");
      const made = (forms) => ({ label, forms });
      if (selector.kind === "import")
        yield made([
          () =>
            'import * as all from "' +
            from +
            '";\nexport const used = all.x;\n',
        ]);
      if (selector.kind === "call" || selector.kind === "new") {
        const call = selector.kind === "new" ? "new " + subject : subject;
        yield made([(a) => ({ line, value: call + "(" + a + ")" })]);
      }
      if (selector.kind === "decorator")
        yield made([
          (a) => ({ line, decorator: "@" + subject + "(" + a + ")" }),
        ]);
      if (selector.kind === "jsx")
        yield made([
          (props) => ({ line, jsx: "<" + subject + " " + props + " />" }),
        ]);
      if (selector.kind === "instance") {
        const path = member.replaceAll("*", "anything");
        const steps2 = selector.fluentIncludes
          ? "." + selector.fluentIncludes[0] + "()"
          : "";
        yield made(
          receivers("Subject", steps, name).flatMap((object) => {
            const direct = (a) => ({
              line,
              before: "const subject = " + object + ";",
              value: "subject" + steps2 + "." + path + "(" + a + ")",
            });
            if (!selector.callback) return [direct];
            const { methods, param, minParams, maxParams } = selector.callback;
            const count = Math.max(param + 1, minParams ?? 0);
            const names = Array.from({ length: count }, (_, i) => "p" + i);
            return (methods ?? [""]).slice(0, 1).map((method) => (a) => ({
              line,
              before: "const subject = " + object + ";",
              open:
                "subject" +
                (method && "." + method) +
                '("/a", async (' +
                names.join(", ") +
                ") => {",
              value: "p" + param + steps2 + "." + path + "(" + a + ")",
              close: "});",
            }));
          }),
        );
      }
    }
}
function program(site, selector, contract, use = (v) => v + ";") {
  if (typeof site === "string") return site;
  const {
    line,
    before = "",
    open = "",
    close = "",
    value,
    decorator,
    jsx,
  } = site;
  if (jsx) return line + "\nexport const View = () => " + jsx + ";\n";
  if (decorator) {
    const target = contract?.target ?? selector.targets?.[0] ?? "class";
    const at = {
      class: decorator + "\nexport class Local {}\n",
      method: "export class Local {\n  " + decorator + "\n  run() {}\n}\n",
      property: "export class Local {\n  " + decorator + "\n  value;\n}\n",
      accessor:
        "export class Local {\n  " +
        decorator +
        "\n  get value() { return 1; }\n}\n",
      parameter:
        "export class Local {\n  constructor(" + decorator + " value) {}\n}\n",
    };
    return line + "\n" + at[target];
  }
  return (
    line +
    "\n" +
    before +
    "\n" +
    inside(open + "\n  " + use(value) + "\n  " + close)
  );
}
// [{ rule, label, bad: [programs], good: [programs] }]
function programs(selector) {
  const out = [];
  const add = (rule, label, forms) => out.push({ rule, label, forms });
  const each = (member, build) => {
    const members = selector.members
      ? selector.members.filter((m) => !member || m === member)
      : [undefined];
    for (const m of members)
      for (const site of sites(selector, m)) build(site, m);
  };
  if (selector.prohibit)
    each(undefined, ({ label, forms }) =>
      add(
        selector.prohibit,
        label,
        forms.map((f) => ({ bad: program(f(""), selector) })),
      ),
    );
  if (selector.requireAwait)
    each(undefined, ({ label, forms }) =>
      add(
        selector.requireAwait,
        label,
        forms.map((f) => ({
          bad: program(f(""), selector),
          good: program(f(""), selector, undefined, (v) => "await " + v + ";"),
        })),
      ),
    );
  if (selector.requireChain) {
    const { after, mustCall, awaitedResult, rule } = selector.requireChain;
    for (const member of after)
      each(member, ({ label, forms }) =>
        add(
          rule,
          label,
          forms.map((f) => ({
            bad: program(
              f(""),
              selector,
              undefined,
              (v) => (awaitedResult ? "await " : "") + v + ";",
            ),
            good: program(f(""), selector, undefined, (v) =>
              awaitedResult
                ? "const held = await " + v + ";\n  held." + mustCall[0] + "();"
                : "await " + v + "." + mustCall[0] + "();",
            ),
          })),
        ),
      );
  }
  for (const contract of list(selector.argumentContract)) {
    const { argument, test: t, whenArg, rule, member } = contract;
    if (t.kind === "decoratorTarget") {
      for (const target of t.reject)
        each(member, ({ label, forms }) =>
          add(
            rule,
            label + " " + target,
            forms.map((f) => ({
              bad: program(f(VALUES.text), selector, { target }),
              good: program(f(VALUES.text), selector, {
                target: selector.targets.find((x) => !t.reject.includes(x)),
              }),
            })),
          ),
        );
      continue;
    }
    const own = t.fields || t.path ? {} : undefined;
    const values = [bad(t), good(t)];
    each(member, ({ label, forms }) =>
      add(
        rule,
        label,
        values.includes(undefined)
          ? []
          : forms.map((f) => {
              const [wrong, right] = values.map((v) =>
                program(f(withArguments(argument, v, whenArg, own)), selector),
              );
              return { bad: wrong, good: right };
            }),
      ),
    );
  }
  for (const check of selector.checks ?? []) {
    const { argument, whenArg, rule, member } = check;
    for (const pair of options(check)) {
      const source = (fields) =>
        selector.kind === "jsx"
          ? Object.entries(fields)
              .filter(([, v]) => v !== undefined)
              .map(([k, v]) => k + "={" + v + "}")
              .join(" ")
          : withArguments(argument, object(fields), whenArg, fields);
      const wrong = Object.keys(pair.bad).filter(
        (k) => pair.bad[k] !== pair.good[k],
      );
      each(member, ({ label, forms }) =>
        add(
          rule,
          label + " " + (wrong[0] ?? ""),
          forms.map((f) => ({
            bad: program(f(source(pair.bad)), selector),
            good: program(f(source(pair.good)), selector),
          })),
        ),
      );
    }
  }
  return out;
}

function project(pack, files, engines) {
  // A selector can hold only for projects that declare another package.
  const needed = (pack.selectors ?? []).flatMap(
    (s) => s.when?.dependencies ?? [],
  );
  const dependencies = {
    ...Object.fromEntries(needed.map((name) => [name, "1.0.0"])),
    ...pack.requires,
    [pack.dependency]: pack.version,
  };
  return {
    "package.json": JSON.stringify({
      name: "case",
      type: "module",
      dependencies,
      engines,
    }),
    "package-lock.json": JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": { dependencies },
        ...Object.fromEntries(
          Object.entries(dependencies).map(([name, version]) => [
            "node_modules/" + name,
            { version },
          ]),
        ),
      },
    }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        experimentalDecorators: true,
        module: "esnext",
        moduleResolution: "bundler",
        target: "es2022",
        jsx: "react-jsx",
        allowJs: true,
      },
    }),
    ...files,
  };
}
const reported = (pack, files, engines) =>
  new Set(
    analyze(project(pack, files, engines), [pack], {
      budget: 1e9,
    }).findings.map((f) => f.rule + " " + f.file),
  );

const advisory = new Set(
  packs.flatMap((p) =>
    rules(p)
      .filter((r) => r.advisory)
      .map((r) => r.id),
  ),
);
const proven = new Set(
  packs.flatMap((p) => {
    const file = path.join(catalog, "tests", p.name + ".json");
    return fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file, "utf8"))
          .filter((c) => c.warns)
          .map((c) => c.rule)
      : [];
  }),
);
let programCount = 0;

for (const pack of packs)
  test("advisory rules of " + pack.name, () => {
    const files = {};
    const cases = [];
    for (const selector of pack.selectors ?? [])
      for (const { rule, label, forms } of programs(selector)) {
        if (!advisory.has(rule.id)) continue;
        const keys = forms.map((form, i) => {
          const key = "src/case" + cases.length + "form" + i;
          files[key + "bad.tsx"] = form.bad;
          if (form.good) files[key + "good.tsx"] = form.good;
          return key;
        });
        cases.push({ id: rule.id, label, keys });
      }
    const hit = reported(pack, files);
    const failures = [];
    for (const { id, label, keys } of cases) {
      // A name can be a class or a function, so one written form is enough.
      if (keys.some((k) => hit.has(id + " " + k + "bad.tsx"))) proven.add(id);
      else
        failures.push(
          id + " is silent: " + label + "\n" + files[keys[0] + "bad.tsx"],
        );
      const wrong = keys.find((k) => hit.has(id + " " + k + "good.tsx"));
      if (wrong)
        failures.push(
          id +
            " reports working code: " +
            label +
            "\n" +
            files[wrong + "good.tsx"],
        );
    }
    programCount += Object.keys(files).length;

    for (const { compatibility: range } of pack.manifest?.declarations ?? []) {
      if (!range || !advisory.has(range.rule.id)) continue;
      const id = range.rule.id + " package.json";
      if (reported(pack, {}, { node: "0.1.x" }).has(id))
        proven.add(range.rule.id);
      else failures.push(range.rule.id + " accepts Node.js 0.1");
      for (const node of [range.range, ">=" + semver.minVersion(range.range)])
        if (reported(pack, {}, { node }).has(id))
          failures.push(range.rule.id + " reports Node.js " + node);
    }
    assert.deepEqual(failures, []);
  });

test("every advisory rule reports a failing program", (t) => {
  t.diagnostic(
    advisory.size + " advisory rules, " + programCount + " programs",
  );
  assert.deepEqual(
    [...advisory].filter((id) => !proven.has(id)),
    [],
  );
});
