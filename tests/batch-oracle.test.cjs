const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze, compare } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");
const packs = loadPacks("packs").filter((p) =>
  ["nestjs", "nextjs", "nest-fastify", "nest-microservices"].includes(p.name),
);
const dependencies = Object.assign(
  {},
  ...packs.map((p) => ({ [p.dependency]: p.version, ...p.requires })),
);
function run(source = {}, pkg = {}) {
  return analyze(
    {
      "package.json": JSON.stringify({ dependencies, ...pkg }),
      "package-lock.json": JSON.stringify({
        packages: Object.fromEntries(
          Object.entries(dependencies).map(([name, version]) => [
            "node_modules/" + name,
            { version },
          ]),
        ),
      }),
      ...source,
    },
    packs,
  );
}
const outcomes = (r, id) =>
  r.evaluations.filter((e) => e.rule === id).map((e) => e.outcome);
for (const [name, id, body, good, bad, dynamic] of [
  [
    "Kafka",
    "NEST-KAFKA-001",
    "import {ClientKafka as Client} from '@nestjs/microservices';new Client(VALUE)",
    "{consumer:{},client:undefined}",
    "{consumer:null}",
    "{client:null,...unknown}",
  ],
  [
    "gRPC",
    "NEST-GRPC-001",
    "import {getGrpcPackageDefinition as load} from '@nestjs/microservices';load(VALUE)",
    "{packageDefinition:{}}",
    "{protoPath:'service',packageDefinition:{}}",
    "{protoPath:'service',packageDefinition:external}",
  ],
  [
    "multipart",
    "NEST-UPLOAD-001",
    "import {Module} from '@nestjs/common';import {MultipartModule as Upload} from '@nestjs/platform-fastify/multipart';@Module({imports:[Upload.registerAsync(VALUE)]})class App{}",
    "{useFactory:()=>({})}",
    "null",
    "createOptions()",
  ],
  [
    "logging",
    "NEST-LOG-001",
    "import {Logger as L} from '@nestjs/common';class Derived extends L{} L.overrideLogger(VALUE)",
    "new L()",
    "new Derived()",
    "runtime()",
  ],
]) {
  test(name + " checks only resolved eager arguments", () => {
    const check = (value) => run({ "case.ts": body.replace("VALUE", value) });
    const valid = check(good),
      invalid = check(bad),
      unknown = check(dynamic);
    assert.deepEqual(outcomes(valid, id), ["pass"]);
    assert.deepEqual(outcomes(invalid, id), ["violation"]);
    assert.deepEqual(outcomes(unknown, id), ["unknown"]);
    assert.deepEqual(
      compare(valid, invalid).added.map((x) => x.rule),
      [id],
    );
    assert.deepEqual(compare(unknown, invalid).added, []);
  });
}
test("Node declarations are compared with the core release, independent of the host Node version", () => {
  for (const [node, expected] of [
    ["18.x", "violation"],
    ["<20", "violation"],
    [">=18", "pass"],
    ["^18 || ^22", "pass"],
    ["20.0.0", "pass"],
    ["invalid", "unknown"],
  ]) {
    assert.deepEqual(
      outcomes(run({}, { engines: { node } }), "NEST-NODE-001"),
      [expected],
      node,
    );
  }
  assert.deepEqual(outcomes(run(), "NEST-NODE-001"), []);
});
test("only direct unsupported Next runner selection is rejected", () => {
  const check = (test) => run({}, { scripts: { test } });
  for (const command of [
    "vitest run",
    "next experimental-test --test-runner playwright",
    "npx next experimental-test --test-runner vitest",
    "next experimental-test --test-runner vitest --help",
  ])
    assert.deepEqual(check(command).findings, [], command);
  assert.deepEqual(
    outcomes(
      check("next experimental-test --test-runner vitest"),
      "NEXT-TEST-001",
    ),
    ["violation"],
  );
});
test("loading component needs an active sibling page and a concrete bad export", () => {
  const check = (value, more = {}) =>
    outcomes(
      run({ "app/loading.js": "export default " + value, ...more }),
      "NEXT-LOADING-001",
    );
  const page = { "app/page.js": "export default function Page(){return null}" };
  assert.deepEqual(check("42", page), ["violation"]);
  assert.deepEqual(check("function Loading(){return null}", page), ["pass"]);
  assert.deepEqual(check("wrapper()", page), ["unknown"]);
  assert.deepEqual(check("42"), ["inapplicable"]);
  assert.deepEqual(check("42", { "src/app/page.js": page["app/page.js"] }), [
    "inapplicable",
  ]);
});
