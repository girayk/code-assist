const assert = require("node:assert/strict");
const { test } = require("node:test");
const { analyze } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");

const nest = loadPacks("packs").find((pack) => pack.name === "nestjs");
const dependencies = { [nest.dependency]: nest.version, ...nest.requires };
const manifest = {
  "package.json": JSON.stringify({ dependencies }),
  "package-lock.json": JSON.stringify({
    packages: Object.fromEntries(
      Object.entries(dependencies).map(([name, version]) => [
        "node_modules/" + name,
        { version },
      ]),
    ),
  }),
};

const cases = [
  [
    "NEST-VALIDATE-001",
    "new SchemaPipe({exceptionFactory:VALUE})",
    "issues => new Error()",
    "true",
  ],
  [
    "NEST-VALIDATE-002",
    "new ClassPipe({exceptionFactory:VALUE})",
    "errors => new Error()",
    "'invalid'",
  ],
  [
    "NEST-SERIALIZE-001",
    "new ClassSerializer(VALUE)",
    "{getAllAndOverride:()=>undefined}",
    "null",
  ],
  [
    "NEST-SERIALIZE-002",
    "new SchemaSerializer(new Reflector(), {schema:VALUE})",
    "{'~standard':{validate(input){return {value:input}}}}",
    "{'~standard':{validate:false}}",
  ],
  [
    "NEST-CONTEXT-001",
    "new Context(VALUE).switchToHttp().getRequest()",
    "[{}]",
    "null",
  ],
  [
    "NEST-REFLECTOR-001",
    "const reflector=new Reflector(); reflector.getAllAndOverride('roles',VALUE)",
    "[{}]",
    "null",
  ],
  [
    "NEST-REFLECTOR-002",
    "const reflector=new Reflector(); reflector.get(VALUE,{})",
    "'roles'",
    "null",
  ],
  [
    "NEST-ASYNC-CONTEXT-001",
    "const storage=new Storage(); storage.run({},VALUE)",
    "()=>true",
    "1",
  ],
  [
    "NEST-ASYNC-CONTEXT-002",
    "const storage=new Storage(); storage.exit(VALUE)",
    "()=>true",
    "false",
  ],
];

function inspect(code) {
  return analyze(
    {
      ...manifest,
      "main.ts": `import {StandardSchemaValidationPipe as SchemaPipe, ValidationPipe as ClassPipe,
      StandardSchemaSerializerInterceptor as SchemaSerializer, ClassSerializerInterceptor as ClassSerializer} from '@nestjs/common';
      import {Reflector} from '@nestjs/core';
      import {ExecutionContextHost as Context} from '@nestjs/core/internal';
      import {AsyncLocalStorage as Storage} from 'node:async_hooks';
      ${code}`,
    },
    [nest],
  );
}

for (const [rule, code, good, bad] of cases) {
  test(
    rule + " distinguishes a valid value, a failing value, and a dynamic value",
    () => {
      for (const [value, expected] of [
        [good, "pass"],
        [bad, "violation"],
        ["runtime()", "unknown"],
      ]) {
        const report = inspect(code.replace("VALUE", value));
        assert.deepEqual(
          report.evaluations
            .filter((item) => item.rule === rule)
            .map((item) => item.outcome),
          [expected],
        );
        assert.deepEqual(
          report.findings.map((item) => item.rule),
          expected === "violation" ? [rule] : [],
        );
      }
    },
  );
}

test("proven constructed receivers evaluate inside functions and branches while annotation-only receivers stay safe", () => {
  const inFn = inspect(`const reflector=new Reflector();
    function deferred(){reflector.getAllAndOverride("roles", null);}`);
  assert.deepEqual(
    inFn.findings.map((item) => item.rule),
    ["NEST-REFLECTOR-001"],
  );
  const branch = inspect(`const reflector=new Reflector();
    declare const cond: boolean;
    if (cond) { reflector.getAllAndOverride("roles", null); }`);
  assert.deepEqual(
    branch.findings.map((item) => item.rule),
    ["NEST-REFLECTOR-001"],
  );
  const unresolved = inspect(`const reflector=new Reflector();
    if (reflector) { reflector.getAllAndOverride("roles", null); }
    function typed(value: Reflector){value.get(null, {});}`);
  assert.deepEqual(unresolved.findings, []);
});

test("constructing an execution context without reading its arguments is valid", () => {
  const report = inspect("new Context(null)");
  assert.deepEqual(report.findings, []);
});

test("validation examines the effective factory after option spreads", () => {
  for (const [options, expected] of [
    ["{exceptionFactory:'invalid', ...runtime()}", "unknown"],
    ["{...runtime(), exceptionFactory:'invalid'}", "violation"],
    ["{...runtime(), exceptionFactory:false}", "pass"],
    ["{}", "pass"],
  ]) {
    const report = inspect("new SchemaPipe(" + options + ")");
    assert.deepEqual(
      report.evaluations
        .filter((item) => item.rule === "NEST-VALIDATE-001")
        .map((item) => item.outcome),
      [expected],
    );
  }
});

test("constructing pipes and interceptors alone never proves a rejection", () => {
  const { compare, reconcile } = require("../.build/engine");
  const before = inspect("");
  const source = cases
    .slice(0, 4)
    .map(([, code, , bad]) => code.replace("VALUE", bad))
    .join(";\n");
  const after = inspect(source);
  const { diff, pending } = reconcile(before, after);
  assert.deepEqual(diff.added, []);
  assert.deepEqual(pending, []);
  assert.deepEqual(
    diff.advisory.map((x) => x.rule).sort(),
    cases
      .slice(0, 4)
      .map(([id]) => id)
      .sort(),
  );
  assert.deepEqual(compare(after, after).advisory, []);
  const mixed = compare(
    before,
    inspect(
      source +
        ";import {Module} from '@nestjs/common';import {NestFactory} from '@nestjs/core';@Module({providers:[undefined]})class App{} NestFactory.create(App);",
    ),
  );
  assert.deepEqual(
    mixed.added.map((x) => x.rule),
    ["NEST-MOD-006"],
  );
  assert.equal(mixed.advisory.length, 4);
});
