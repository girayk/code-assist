const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadPacks, rules } = require("../../.build/pack");
const { analyze, checkRawSql } = require("../../.build/engine");
const { parsePolicy } = require("../../.build/policy");

// npm test covers only the bundled packs. This suite needs a checkout of code-assist-packs.
const catalog = path.resolve(
  process.env.CODE_ASSIST_PACKS ?? ".build/code-assist-packs",
);
const packs = loadPacks(catalog);
const dependencies = Object.assign(
  {},
  ...packs.map((p) => p.requires),
  ...packs.map((p) => ({ [p.dependency]: p.version })),
);
const project = {
  "package.json": JSON.stringify({
    name: "case",
    type: "module",
    dependencies,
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
      emitDecoratorMetadata: true,
      module: "esnext",
      moduleResolution: "bundler",
      target: "es2022",
      jsx: "react-jsx",
      strict: true,
    },
  }),
};
const ids = (pack, advisory) =>
  rules(pack)
    .filter((r) => Boolean(r.advisory) === advisory)
    .map((r) => r.id);
const blocking = (pack) => ids(pack, false);
const covered = new Set();
// The policy of the project uses the `rawSql` section of a pack.
const RAW_SQL = "POLICY-RAW-SQL-001";
const denied = parsePolicy({ version: 1, rawSql: { enforce: "deny" } });

for (const file of fs.readdirSync(path.join(catalog, "tests")).sort()) {
  const name = path.basename(file, ".json");
  test("cases of " + name, () => {
    const pack = packs.find((p) => p.name === name);
    assert.ok(pack, "no pack for " + file);
    const cases = JSON.parse(
      fs.readFileSync(path.join(catalog, "tests", file), "utf8"),
    );
    // A case of an advisory rule says `warns` instead of `blocks`.
    const advisory = cases.filter((c) => "warns" in c);
    for (const id of new Set(advisory.map((c) => c.rule))) {
      assert.ok(ids(pack, true).includes(id), id + " is not an advisory rule");
      for (const warns of [true, false])
        assert.ok(
          advisory.some((c) => c.rule === id && c.warns === warns),
          id + " needs a case with warns: " + warns,
        );
    }
    for (const id of new Set(
      cases.filter((c) => !("warns" in c)).map((c) => c.rule),
    )) {
      assert.ok(
        id === RAW_SQL ? pack.rawSql : blocking(pack).includes(id),
        id + " is not a blocking rule",
      );
      for (const blocks of [true, false])
        assert.ok(
          cases.some((c) => c.rule === id && c.blocks === blocks),
          id + " needs a case with blocks: " + blocks,
        );
      covered.add(id);
    }
    for (const c of cases) {
      const files = Object.fromEntries(
        Object.entries(c.files).map(([f, lines]) => [
          f,
          lines.join("\n") + "\n",
        ]),
      );
      const warns = "warns" in c;
      const found = warns
        ? analyze({ ...project, ...files }, packs).findings.filter(
            (f) => f.advisory && f.rule === c.rule,
          )
        : c.rule === RAW_SQL
          ? checkRawSql({ ...project, ...files }, packs, denied)
          : analyze({ ...project, ...files }, packs).findings.filter(
              (f) => !f.advisory && (!c.blocks || f.rule === c.rule),
            );
      assert.equal(
        found.length > 0,
        warns ? c.warns : c.blocks,
        c.rule +
          " " +
          (c.name ?? "") +
          "\n" +
          Object.values(files).join("\n") +
          JSON.stringify(found.map((f) => f.rule)),
      );
    }
  });
}

test("blocking rules without a case are counted", (t) => {
  const all = packs.flatMap(blocking);
  t.diagnostic(
    all.filter((id) => !covered.has(id)).length +
      " of " +
      all.length +
      " blocking rules have no case",
  );
});
