const assert = require("node:assert/strict");
const { test } = require("node:test");
const { probe } = require("./http-fixture.cjs");
const { manifest, fixtureRequire } = require("./runtime.cjs");

const version = manifest.dependencies["@nestjs/core"];
const older = version === "12.6.3";
assert.ok(older || version === "12.7.2");
assert.equal(manifest.dependencies["@nestjs/common"], version);

// 12.6.3 starts with these values, so the rule does not apply there and the
// probe expects no error and no finding.
function startup(rule, error) {
  if (older) return {};
  return {
    rule,
    error,
    verify(_app, report) {
      const finding = report.findings.find((f) => f.rule === rule);
      assert.equal(finding.version, version);
      assert.ok(!finding.advisory);
    },
  };
}

for (const invalid of [false, true]) {
  probe("controller host at " + version + (invalid ? " invalid" : " valid"), {
    declarations: `@Controller({host:[${invalid ? "42" : "'example.org'"}]})
      class Route {@Get() handle(){return 'ok'}}`,
    members: "controllers:[Route]",
    ...(invalid && startup("NEST-CTRL-003", /controller host must be/)),
  });
  probe("middleware at " + version + (invalid ? " invalid" : " valid"), {
    declarations: `import {MiddlewareConsumer} from '@nestjs/common'
      class Middleware { use(req,res,next){next()} }
      @Module({}) class Site {configure(c:MiddlewareConsumer){
        c.apply(${invalid ? "{}" : "Middleware"}).forRoutes('*')
      }}`,
    members: "imports:[Site]",
    ...(invalid &&
      startup("NEST-MW-001", /not a middleware class or function/)),
  });
}

test("the release manifest requires Node 20 or newer", () => {
  const pkg = fixtureRequire("./node_modules/@nestjs/core/package.json");
  assert.equal(pkg.engines.node.replaceAll(" ", ""), ">=20");
});

for (const [scope, id] of [
  ["REQUEST", "NEST-DI-002"],
  ["TRANSIENT", "NEST-DI-003"],
]) {
  for (const method of ["get", "resolve"]) {
    const invalid = method === "get";
    probe(scope + " provider via " + method + " at " + version, {
      declarations: `@Injectable({scope:Scope.${scope}}) class Scoped{}`,
      members: "providers:[Scoped]",
      steps: `await app.${method}(Scoped)`,
      rule: invalid ? id : undefined,
      error: invalid ? /scoped provider/i : undefined,
      verify(_app, report) {
        if (!invalid) return;
        const [finding] = report.findings;
        assert.equal(finding.version, version);
        assert.ok(!finding.advisory);
      },
    });
  }
}
