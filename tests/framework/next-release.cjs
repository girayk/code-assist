const assert = require("node:assert/strict");
const { test } = require("node:test");
const { page, build } = require("./next-fixture.cjs");
const { manifest, fixtureRequire, assess } = require("./runtime.cjs");

const version = manifest.dependencies.next;
assert.ok(["15.5.26", "16.3.5"].includes(version));
const older = version === "15.5.26";
const slot = {
  "app/@info/page.js": page,
  "app/settings/page.js": page,
};
build(
  "unmatched named slot at " + version,
  slot,
  older ? undefined : "NEXT-SLOT-001",
  older
    ? undefined
    : /missing a matching page or default|Missing required default\.js file/i,
  [],
);
build(
  "named slot with fallback at " + version,
  { ...slot, "app/@info/default.js": page },
  undefined,
  undefined,
  [],
);
build(
  "default bundler with a custom webpack function at " + version,
  { "next.config.mjs": "export default {webpack(c){return c}}" },
  older ? undefined : "NEXT-BUILD-001",
  older
    ? undefined
    : /using Turbopack, with a .webpack. config and no .turbopack. config/i,
  [],
);
build(
  "one parameter page in two groups at " + version,
  { "app/(a)/[id]/page.js": page, "app/(b)/[id]/page.js": page },
  "NEXT-GROUP-001",
  /same path|Ambiguous|conflict/i,
  [],
);
build(
  "page in a group below a page of the same path at " + version,
  { "app/x/page.js": page, "app/x/(g)/page.js": page },
  undefined,
  undefined,
  older ? ["--turbopack"] : [],
);
// The Webpack build of 15.5.26 has the same defect, but not in every run.
if (!older)
  build(
    "page in a group below a page of the same path with Webpack at " + version,
    { "app/x/page.js": page, "app/x/(g)/page.js": page },
    "NEXT-GROUP-001",
    /client.reference.manifest|prerender/i,
  );
build(
  "page beside a handler at " + version,
  { "app/route.js": "export function GET(){return new Response('ok')}" },
  "NEXT-APP-001",
  /conflict|cannot have two parallel pages/i,
  [],
);
build(
  "empty page extensions at " + version,
  { "next.config.js": "module.exports={pageExtensions:[]}" },
  "NEXT-CONFIG-001",
  /pageExtensions is an empty array/i,
  [],
);
if (!older)
  build(
    "export rejects PPR but remains advisory without upstream assertion",
    {
      "next.config.js":
        "module.exports={cacheComponents:true,partialPrefetching:true,output:'export'}",
    },
    "NEXT-EXPORT-001",
    /PPR cannot be enabled in export mode/,
    [],
  );

test(
  "route sorting rejects invalid patterns and accepts neighbors at " + version,
  () => {
    const { getSortedRoutes } = fixtureRequire(
      "next/dist/shared/lib/router/utils/sorted-routes",
    );
    for (const [routes, id, reason] of [
      [["/blog/[[...id]]/x"], "NEXT-DYN-001", /Catch-all must be the last/],
      [["/blog/[[...id]]"], undefined, undefined],
      [["/blog/[...id]/x"], "NEXT-DYN-001", /Catch-all must be the last/],
      [["/blog/[id]/[id]"], "NEXT-DYN-002", /same slug name/],
      [["/blog/[id]", "/blog/[slug]"], "NEXT-DYN-003", /different slug names/],
      [["/blog/[id]", "/blog/[id]/[slug]"], undefined, undefined],
    ]) {
      if (reason) assert.throws(() => getSortedRoutes(routes), reason);
      else assert.doesNotThrow(() => getSortedRoutes(routes));
      assess(
        Object.fromEntries(
          routes.map((route) => ["pages" + route + ".js", page]),
        ),
        id ? [id] : [],
      );
    }
  },
);
