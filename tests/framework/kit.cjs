const { test } = require("node:test");
const assert = require("node:assert/strict");
const { assess, temporary } = require("./runtime.cjs");
const {
  validate_config,
  process_config,
} = require("./node_modules/@sveltejs/kit/src/core/config/index.js");
const {
  default: create,
  is_page_route,
  is_endpoint_route,
} = require("./node_modules/@sveltejs/kit/src/core/sync/create_manifest_data/index.js");
for (const [options, root] of [
  [{}, "src/routes"],
  [{ files: { src: "site" } }, "site/routes"],
  [{ files: { src: "site", routes: "web" } }, "web"],
]) {
  test("manifest co-location at " + root, () => {
    const f = temporary("kit");
    try {
      const files = {
        "vite.config.js": `import {sveltekit} from '@sveltejs/kit/vite';export default {plugins:[sveltekit(${JSON.stringify(options)})]}`,
        [root + "/(shop)/items/[id]/+page.svelte"]: "<main>Item</main>",
        [root + "/(shop)/items/[id]/+server.js"]:
          'export function GET(){return new Response("data")}',
      };
      f.write(files);
      const data = create(
        process_config(validate_config(options), f.dir),
        f.dir,
      );
      const routes = data.routes.filter(
        (r) => is_page_route(r) && is_endpoint_route(r),
      );
      assert.equal(routes.length, 1);
      const report = assess(files, []);
      const entries = report.map.filter(
        (x) => x.pack === "sveltekit" && x.kind === "entry",
      );
      assert.deepEqual(entries.map((x) => x.key).sort(), ["endpoint", "page"]);
      for (const e of entries) {
        assert.equal("/" + e.facts.physical.join("/"), routes[0].id);
        assert.equal(e.facts.root, root + "/");
        assert.ok(routes[0].pattern.test("/items/42"));
        assert.equal(e.facts.pattern, "/items/[id]");
      }
    } finally {
      f.close();
    }
  });
}
