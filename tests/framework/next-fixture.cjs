const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const {
  assess,
  temporary,
  manifest,
  fixtureRequire,
} = require("./runtime.cjs");
const page = "export default function Page(){return <main>content</main>}";
const layout =
  "export default function Layout({children,info}){return <html><body>{children}{info}</body></html>}";
const root = { "app/layout.js": layout, "app/page.js": page };
function build(title, extra, rule, message, flags = ["--webpack"], verify) {
  test(title, () => {
    const command = ["next", "build", ...flags].join(" ");
    const files = { ...root, ...extra };
    const fixture = temporary("next");
    try {
      fixture.write({
        ...files,
        "package.json": JSON.stringify({
          ...manifest,
          scripts: { build: command },
        }),
      });
      const result = spawnSync(
        process.execPath,
        [fixtureRequire.resolve("next/dist/bin/next"), "build", ...flags],
        {
          cwd: fixture.dir,
          encoding: "utf8",
          timeout: 90000,
          maxBuffer: 2048 * 1024,
          env: {
            PATH: process.env.PATH,
            HOME: require("node:os").tmpdir(),
            NEXT_TELEMETRY_DISABLED: "1",
            CI: "1",
            NODE_ENV: "production",
          },
        },
      );
      if (result.error) throw result.error;
      const output = result.stdout + "\n" + result.stderr;
      assert.equal(result.signal, null, output);
      if (message) {
        assert.notEqual(result.status, 0, output);
        assert.match(output, message);
      } else assert.equal(result.status, 0, output);
      if (verify) verify(fixture.dir);
      assess(files, rule ? [rule] : [], command);
    } finally {
      fixture.close();
    }
  });
}
test("the Next CLI rejects Vitest as its experimental-test runner", () => {
  const fixture = temporary("experimental-test");
  try {
    const files = {
      ...root,
      "next.config.js": "module.exports={experimental:{testProxy:true}}",
    };
    const args = ["experimental-test", "--test-runner", "vitest"];
    const command = ["next", ...args].join(" ");
    const project = {
      ...files,
      "package.json": JSON.stringify({
        ...manifest,
        scripts: { test: command },
      }),
    };
    fixture.write(project);
    const result = spawnSync(
      process.execPath,
      [fixtureRequire.resolve("next/dist/bin/next"), ...args],
      {
        cwd: fixture.dir,
        encoding: "utf8",
        timeout: 10000,
        env: {
          PATH: process.env.PATH,
          HOME: require("node:os").tmpdir(),
          NEXT_TELEMETRY_DISABLED: "1",
          CI: "1",
        },
      },
    );
    if (result.error) throw result.error;
    assert.equal(result.status, 1);
    assert.match(
      result.stdout + result.stderr,
      /Test runner vitest is not supported/,
    );
    assess(project, ["NEXT-TEST-001"]);
  } finally {
    fixture.close();
  }
});

test("legacy image layout enables fill even beside an explicit false flag", () => {
  const { getImageProps } = fixtureRequire("next/image");
  const options = {
    src: "https://host/image.png",
    alt: "image",
    unoptimized: true,
  };
  assert.throws(() => getImageProps(options), /missing required "width"/);
  const { props } = getImageProps({ ...options, layout: "fill", fill: false });
  assert.equal(props.style.position, "absolute");
  assert.equal(props.width, undefined);
  const image = (attrs) => ({
    "thumb.jsx": `import Image from "next/image"; export const thumb = <Image src="https://host/image.png" alt="image" unoptimized ${attrs}/>`,
  });
  assess(image('layout="fill" fill={false}'), []);
  assess(image(""), ["NEXT-IMAGE-001"]);
});

module.exports = { page, layout, build };
