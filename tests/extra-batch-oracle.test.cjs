const { test } = require("node:test");
const { inc } = require("semver");
const assert = require("node:assert/strict");
const { analyze, compare } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");

const packs = loadPacks("packs");
const find = (name) => packs.find((candidate) => candidate.name === "nest-" + name);
function run(name, files, version = find(name).version) {
  const pack = find(name);
  const dependencies = {
    [pack.dependency]: version,
    ...pack.requires,
  };
  return analyze(
    {
      "package.json": JSON.stringify({ dependencies }),
      "package-lock.json": JSON.stringify({
        packages: Object.fromEntries(
          Object.entries(dependencies).map(([dependency, version]) => [
            "node_modules/" + dependency,
            { version },
          ]),
        ),
      }),
      ...files,
    },
    [pack],
  );
}
function outcomes(result, rule) {
  return result.evaluations
    .filter((evaluation) => evaluation.rule === rule)
    .map((evaluation) => evaluation.outcome)
    .sort();
}

for (const [packName, exported, method, rule] of [
  ["axios", "HttpModule", "register", "NEST-AXIOS-001"],
  ["axios", "HttpModule", "registerAsync", "NEST-AXIOS-002"],
  ["serve-static", "ServeStaticModule", "forRootAsync", "NEST-STATIC-001"],
]) {
  test(
    rule + " recognizes eager option reads with imported module aliases",
    () => {
      const check = (argument, version) =>
        run(
          packName,
          {
            "app.ts": `
import { Module as NestModule } from '@nestjs/common';
import { ${exported} as Integration } from '@nestjs/${packName}';
@NestModule({ imports: [Integration.${method}(${argument})] })
class AppModule {}
`,
          },
          version,
        );
      const options =
        method === "register"
          ? "{}"
          : packName === "axios"
            ? "{useFactory: () => ({})}"
            : "{useFactory: () => []}";
      const valid = check(options);
      const missing = check("");
      const unknown = check("chooseOptions()");
      assert.deepEqual(outcomes(valid, rule), ["pass"]);
      assert.deepEqual(outcomes(missing, rule), ["violation"]);
      assert.deepEqual(outcomes(check("null"), rule), ["violation"]);
      assert.deepEqual(outcomes(check("undefined"), rule), ["violation"]);
      assert.deepEqual(outcomes(unknown, rule), ["unknown"]);
      assert.deepEqual(outcomes(check("...chooseOptions()"), rule), [
        "unknown",
      ]);
      // An unreviewed release of the same major gives advice. Another major has
      // its own contract, so the rule says nothing there.
      const next = inc(find(packName).version, "patch");
      assert.deepEqual(check("null", "1.0.0").findings, []);
      assert.deepEqual(
        check("null", next).findings.map((f) => [
          f.rule,
          f.advisory,
          f.version,
        ]),
        [[rule, true, next]],
      );
      assert.deepEqual(
        compare(valid, missing).added.map((item) => item.rule),
        [rule],
      );
      assert.deepEqual(
        compare(unknown, missing).uncertain.map((item) => item.rule),
        [rule],
      );
    },
  );
}

test("PassportStrategy validates definite nonconstructors at eager mixin sites", () => {
  const rule = "NEST-PASSPORT-001";
  const check = (argument) =>
    run("passport", {
      "app.ts": `
import { PassportStrategy as mixin } from '@nestjs/passport';
class Strategy {}
class Local extends mixin(${argument}) {
  validate() { return {}; }
}
`,
    });
  assert.deepEqual(outcomes(check("Strategy"), rule), ["pass"]);
  assert.deepEqual(outcomes(check("null"), rule), ["pass"]);
  for (const invalid of ["", "42", "[]", "{}", "() => Strategy"]) {
    assert.deepEqual(outcomes(check(invalid), rule), ["violation"], invalid);
  }
  assert.deepEqual(outcomes(check("loadStrategy()"), rule), ["unknown"]);
});

test("OnEvent requires a method descriptor on an eager class declaration", () => {
  const rule = "NEST-EVENT-001";
  const check = (declaration) =>
    run("event-emitter", {
      "events.ts": `
import { OnEvent as listen } from '@nestjs/event-emitter';
${declaration}
`,
    });
  assert.deepEqual(
    outcomes(check("class Handler { @listen('start') work() {} }"), rule),
    ["pass"],
  );
  for (const invalid of [
    "@listen('start') class Handler {}",
    "class Handler { @listen('start') handler = () => {} }",
    "class Handler { @listen('start') get handler() { return 1; } }",
    "class Handler { @listen('start') set handler(value: number) {} }",
    "class Handler { method(@listen('start') value: string) {} }",
  ]) {
    assert.deepEqual(outcomes(check(invalid), rule), ["violation"], invalid);
  }
  assert.deepEqual(
    check("function listen() {} class Handler { @listen() field: string }")
      .findings,
    [],
  );
});

test("ResolveField metadata requires a value on its handler descriptor", () => {
  const rule = "NEST-GQL-004";
  const check = (handler) =>
    run("graphql", {
      "resolver.ts": `
import { ResolveField as field } from '@nestjs/graphql';
function asMethod() { return { value() { return ''; } }; }
class Resolver {
  @field() ${handler}
}
`,
    });
  assert.deepEqual(outcomes(check("value() { return ''; }"), rule), ["pass"]);
  assert.deepEqual(outcomes(check("get value() { return ''; }"), rule), [
    "violation",
  ]);
  assert.deepEqual(outcomes(check("set value(input: string) {}"), rule), [
    "violation",
  ]);
  assert.deepEqual(
    outcomes(check("@asMethod get value() { return ''; }"), rule),
    ["unknown"],
  );
});

test("the default Nest CLI configuration uses strict JSON", () => {
  const rule = "NEST-CLI-001";
  const check = (content) => run("cli", { "nest-cli.json": content });
  const valid = check('{"projects": {"app": {"sourceRoot": "src"}}}');
  const invalid = check('{"projects": {},}');
  for (const bad of [invalid, check("null"), check(" "), check("// comment")]) {
    assert.deepEqual(outcomes(bad, rule), ["violation"]);
  }
  for (const good of [valid, check(""), check("{}"), check("false")]) {
    assert.deepEqual(outcomes(good, rule), ["pass"]);
  }
  assert.deepEqual(
    compare(valid, invalid).added.map((item) => item.rule),
    [rule],
  );
  assert.deepEqual(
    run("cli", { "tsconfig.json": '{"compilerOptions": {},}' }).findings,
    [],
  );
});
