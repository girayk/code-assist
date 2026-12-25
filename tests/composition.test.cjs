"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const {
  analyze,
  checkComposition,
  compare,
  diffCompositionFindings,
} = require("../.build/engine");
const { parsePack } = require("../.build/pack");
const { parsePolicy } = require("../.build/policy");

const CLI = path.resolve(__dirname, "..", "plugins", "claude", "dist", "cli.cjs");

function mkdtemp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
  }
}

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  });
}

function runCli(cwd, args, stdin) {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], {
      cwd,
      input: stdin,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    return { status: 0, stdout, stderr: "" };
  } catch (err) {
    return {
      status: err.status ?? 1,
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? "",
    };
  }
}

test("callSequence composition: middleware order, mounted sub-router inheritance, path scoping, and dynamic spread gap", () => {
  const policy = parsePolicy({
    version: 1,
    composition: {
      enforce: "deny",
      stages: [
        { tag: "cookies", names: ["cookieParser"] },
        { tag: "csrf", names: ["csrfGuard"] },
        { tag: "auth", names: ["requireAuth"] },
        { tag: "public", names: ["allowPublic"] },
      ],
      bindings: [
        {
          kind: "callSequence",
          stageMethods: [{ name: "use", pathPrefixArg: 0 }],
          mountMethods: [{ name: "use", pathArg: 0 }],
          endpointMethods: [
            { name: "get", pathArg: 0, handlerPosition: "last" },
            { name: "post", pathArg: 0, handlerPosition: "last" },
          ],
        },
      ],
      checks: [
        {
          kind: "sequence",
          id: "COMP-SEQ-001",
          before: "cookies",
          after: "csrf",
        },
        {
          kind: "coverage",
          id: "COMP-COV-001",
          required: ["auth"],
          exempt: ["public"],
          excludePaths: ["/health"],
        },
      ],
    },
  });

  // Working multi-file setup: app.ts mounts usersRouter from users.ts
  const validFiles = {
    "package.json": JSON.stringify({ name: "web-app", version: "1.0.0" }),
    "src/app.ts": [
      'import { usersRouter } from "./users";',
      "declare const app: any;",
      "declare function cookieParser(): any;",
      "declare function csrfGuard(): any;",
      "declare function requireAuth(): any;",
      "app.use(cookieParser());",
      "app.use(csrfGuard());",
      'app.use("/api/*", requireAuth());',
      'app.use("/api/users", usersRouter);',
      'app.get("/health", () => "ok");',
    ].join("\n"),
    "src/users.ts": [
      "declare const createRouter: () => any;",
      "export const usersRouter = createRouter();",
      'usersRouter.get("/", () => []);',
      'usersRouter.post("/", () => ({ ok: true }));',
    ].join("\n"),
  };

  const validRes = checkComposition(validFiles, policy);
  assert.equal(validRes.findings.length, 0);
  assert.equal(validRes.gaps.length, 0);

  // Violation: csrf registered before cookieParser AND /admin endpoint lacks auth
  const badFiles = {
    ...validFiles,
    "src/app.ts": [
      'import { usersRouter } from "./users";',
      "declare const app: any;",
      "declare function cookieParser(): any;",
      "declare function csrfGuard(): any;",
      "declare function requireAuth(): any;",
      "app.use(csrfGuard());",
      "app.use(cookieParser());",
      'app.use("/api/*", requireAuth());',
      'app.use("/api/users", usersRouter);',
      'app.get("/admin/secret", () => "boom");',
      'app.get("/health", () => "ok");',
    ].join("\n"),
  };

  const badRes = checkComposition(badFiles, policy);
  assert.ok(badRes.findings.some((f) => f.rule === "COMP-SEQ-001"));
  assert.ok(
    badRes.findings.some(
      (f) => f.rule === "COMP-COV-001" && f.message.includes("/admin/secret"),
    ),
  );
  // /api/users/* routes inherited requireAuth from app -> NOT flagged
  assert.ok(
    !badRes.findings.some(
      (f) => f.rule === "COMP-COV-001" && f.message.includes("/api/users"),
    ),
  );

  // Unresolved dynamic spread produces a gap, NOT a false-positive denial
  const dynamicFiles = {
    "package.json": JSON.stringify({ name: "web-app", version: "1.0.0" }),
    "src/app.ts": [
      "declare const app: any;",
      "declare const dynamicMiddlewares: any[];",
      "app.use(...dynamicMiddlewares);",
      'app.get("/items", () => []);',
    ].join("\n"),
  };
  const dynRes = checkComposition(dynamicFiles, policy);
  assert.equal(dynRes.findings.length, 0);
  assert.equal(dynRes.gaps.length, 1);
  assert.match(dynRes.gaps[0].reason, /Dynamic spread/);
});

test("callSequence composition: hook-phase layerOrder and standalone pipeline sequence", () => {
  const policy = parsePolicy({
    version: 1,
    composition: {
      enforce: "deny",
      layerOrder: ["onRequest", "preParsing", "preValidation", "preHandler"],
      stages: [
        { tag: "auth", names: ["authenticate", "authHandle"] },
        { tag: "roles", names: ["requireRoles", "tenantHandle"] },
      ],
      bindings: [
        {
          kind: "callSequence",
          stageMethods: [
            {
              name: "addHook",
              hookArg: {
                index: 0,
                values: ["onRequest", "preParsing", "preValidation", "preHandler"],
              },
              argStart: 1,
            },
          ],
          standaloneCalls: [{ name: "sequence" }],
          endpointMethods: [
            {
              name: "route",
              optionsArg: 0,
              handlerPosition: "none",
              optionsStageFields: ["onRequest", "preHandler"],
            },
          ],
        },
      ],
      checks: [
        {
          kind: "sequence",
          id: "COMP-PHASE-001",
          before: "auth",
          after: "roles",
        },
        {
          kind: "coverage",
          id: "COMP-HOOK-COV",
          required: ["auth"],
        },
      ],
    },
  });

  // Valid: preHandler registered earlier in file, onRequest later -> layerOrder puts onRequest first!
  const validFiles = {
    "package.json": JSON.stringify({ name: "hook-app", version: "1.0.0" }),
    "src/server.ts": [
      "declare const server: any;",
      "declare function sequence(...handlers: any[]): any;",
      "declare function authenticate(): void;",
      "declare function requireRoles(): void;",
      "declare function authHandle(): void;",
      "declare function tenantHandle(): void;",
      'server.addHook("preHandler", requireRoles);',
      'server.addHook("onRequest", authenticate);',
      'server.route({ method: "POST", url: "/orders", preHandler: [] });',
      "export const handle = sequence(authHandle, tenantHandle);",
    ].join("\n"),
  };
  assert.equal(checkComposition(validFiles, policy).findings.length, 0);

  // Violation: roles in onRequest, auth in preHandler, AND sequence(tenantHandle, authHandle) reversed
  const badFiles = {
    "package.json": JSON.stringify({ name: "hook-app", version: "1.0.0" }),
    "src/server.ts": [
      "declare const server: any;",
      "declare function sequence(...handlers: any[]): any;",
      "declare function authenticate(): void;",
      "declare function requireRoles(): void;",
      "declare function authHandle(): void;",
      "declare function tenantHandle(): void;",
      'server.addHook("onRequest", requireRoles);',
      'server.addHook("preHandler", authenticate);',
      'server.route({ method: "POST", url: "/orders" });',
      "export const handle = sequence(tenantHandle, authHandle);",
    ].join("\n"),
  };
  const badRes = checkComposition(badFiles, policy);
  assert.ok(badRes.findings.length >= 2);
  assert.ok(badRes.findings.every((f) => f.rule === "COMP-PHASE-001"));
});

test("decorator composition: global calls, global tokens, class/method stage order, marker exemptions, and factory gap", () => {
  const policy = parsePolicy({
    version: 1,
    composition: {
      enforce: "deny",
      layerOrder: ["guard", "pipe"],
      stages: [
        { tag: "auth", namePattern: "^.*AuthGuard$" },
        { tag: "roles", names: ["RolesGuard"] },
        { tag: "validate", names: ["ValidationPipe"] },
      ],
      bindings: [
        {
          kind: "decorator",
          containers: [{ name: "Controller" }],
          endpoints: [{ name: "Get" }, { name: "Post" }],
          stageDecorators: [
            { name: "UseGuards", layer: "guard" },
            { name: "UsePipes", layer: "pipe" },
          ],
          markerDecorators: [{ name: "Public", tag: "public" }],
          globalCalls: [
            { method: "useGlobalGuards", layer: "guard" },
            { method: "useGlobalPipes", layer: "pipe" },
          ],
          globalTokens: [{ name: "GLOBAL_GUARD", layer: "guard" }],
        },
      ],
      checks: [
        {
          kind: "sequence",
          id: "DEC-SEQ-001",
          before: "auth",
          after: "roles",
        },
        {
          kind: "coverage",
          id: "DEC-COV-001",
          required: ["auth"],
          exempt: ["public"],
        },
      ],
    },
  });

  // Global guard before controller RolesGuard + @Public exemption -> valid
  const validFiles = {
    "package.json": JSON.stringify({ name: "dec-app", version: "1.0.0" }),
    "src/main.ts": [
      "declare const app: any;",
      "class JwtAuthGuard {}",
      "app.useGlobalGuards(new JwtAuthGuard());",
    ].join("\n"),
    "src/orders.controller.ts": [
      "declare function Controller(p?: string): any;",
      "declare function Get(p?: string): any;",
      "declare function UseGuards(...g: any[]): any;",
      "class RolesGuard {}",
      '@Controller("orders")',
      "@UseGuards(RolesGuard)",
      "export class OrdersController {",
      "  @Get()",
      "  list() { return []; }",
      "}",
    ].join("\n"),
  };
  assert.equal(checkComposition(validFiles, policy).findings.length, 0);

  // Global RolesGuard BEFORE controller AuthGuard -> violation!
  const invertedGlobal = {
    "package.json": JSON.stringify({ name: "dec-app", version: "1.0.0" }),
    "src/main.ts": [
      "declare const app: any;",
      "class RolesGuard {}",
      "app.useGlobalGuards(new RolesGuard());",
    ].join("\n"),
    "src/orders.controller.ts": [
      "declare function Controller(p?: string): any;",
      "declare function Get(p?: string): any;",
      "declare function Post(p?: string): any;",
      "declare function Public(): any;",
      "declare function UseGuards(...g: any[]): any;",
      "class JwtAuthGuard {}",
      '@Controller("orders")',
      "export class OrdersController {",
      "  @Get()",
      "  @UseGuards(JwtAuthGuard)",
      "  list() { return []; }",
      "  @Post()",
      "  create() { return {}; }",
      '  @Get("health")',
      "  @Public()",
      "  health() { return true; }",
      "}",
    ].join("\n"),
  };
  const invRes = checkComposition(invertedGlobal, policy);
  assert.ok(invRes.findings.some((f) => f.rule === "DEC-SEQ-001"));
  assert.ok(
    invRes.findings.some(
      (f) => f.rule === "DEC-COV-001" && f.message.includes("OrdersController.create"),
    ),
  );
  // health() has @Public() -> not flagged
  assert.ok(
    !invRes.findings.some(
      (f) => f.rule === "DEC-COV-001" && f.message.includes("health"),
    ),
  );

  // Global token with useClass covers endpoints; useFactory emits gap
  const tokenValid = {
    "package.json": JSON.stringify({ name: "dec-app", version: "1.0.0" }),
    "src/mod.ts": [
      "declare const GLOBAL_GUARD: unique symbol;",
      "class JwtAuthGuard {}",
      "export const providers = [{ provide: GLOBAL_GUARD, useClass: JwtAuthGuard }];",
    ].join("\n"),
    "src/c.ts": [
      "declare function Controller(): any;",
      "declare function Get(): any;",
      "@Controller()",
      "export class ItemsController { @Get() list() {} }",
    ].join("\n"),
  };
  assert.equal(checkComposition(tokenValid, policy).findings.length, 0);

  const tokenFactory = {
    ...tokenValid,
    "src/mod.ts": [
      "declare const GLOBAL_GUARD: unique symbol;",
      "export const providers = [{ provide: GLOBAL_GUARD, useFactory: () => ({}) }];",
    ].join("\n"),
  };
  const facRes = checkComposition(tokenFactory, policy);
  assert.equal(facRes.findings.length, 0);
  assert.equal(facRes.gaps.length, 1);
  assert.match(facRes.gaps[0].reason, /useFactory/);
});

test("pack-level composition integrates with analyze(), CheckPlan coverage, and compare()", () => {
  const pack = parsePack({
    format: 1,
    type: "framework",
    name: "sample-http",
    dependency: "sample-http",
    version: "1.0.0",
    requires: {},
    composition: {
      stages: [
        { tag: "session", origins: [{ from: "sample-http", name: "session" }] },
        { tag: "auth", origins: [{ from: "sample-http", name: "authSession" }] },
      ],
      bindings: [
        {
          kind: "callSequence",
          factories: [{ from: "sample-http", name: "createApp" }],
          stageMethods: [{ name: "use" }],
          endpointMethods: [{ name: "get", pathArg: 0, handlerPosition: "last" }],
        },
      ],
      checks: [
        {
          kind: "sequence",
          before: "session",
          after: "auth",
          rule: {
            id: "HTTP-SEQ-001",
            source: "https://example.com/docs/session-order",
            fix: "Register session() before authSession().",
          },
        },
        {
          kind: "coverage",
          required: ["auth"],
          excludePaths: ["/health"],
          rule: {
            id: "HTTP-COV-001",
            source: "https://example.com/docs/auth-coverage",
            fix: "Attach authSession() before route registration.",
          },
        },
      ],
    },
  });

  const basePkg = {
    "package.json": JSON.stringify({
      name: "demo",
      dependencies: { "sample-http": "1.0.0" },
    }),
    "package-lock.json": JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": { dependencies: { "sample-http": "1.0.0" } },
        "node_modules/sample-http": { version: "1.0.0" },
      },
    }),
  };

  const beforeFiles = {
    ...basePkg,
    "src/app.ts": [
      'import { createApp, session, authSession } from "sample-http";',
      "const app = createApp();",
      "app.use(session());",
      "app.use(authSession());",
      'app.get("/users", () => []);',
      'app.get("/health", () => "ok");',
    ].join("\n"),
  };

  const afterFiles = {
    ...basePkg,
    "src/app.ts": [
      'import { createApp, session, authSession } from "sample-http";',
      "const app = createApp();",
      "app.use(authSession());",
      "app.use(session());",
      'app.get("/users", () => []);',
    ].join("\n"),
  };

  const rBefore = analyze(beforeFiles, [pack]);
  const rAfter = analyze(afterFiles, [pack]);
  assert.equal(rBefore.findings.length, 0);
  assert.ok(rAfter.findings.some((f) => f.rule === "HTTP-SEQ-001"));
  assert.ok(rAfter.scans.some((s) => s.domain === "composition sources" && s.complete));
  const diff = compare(rBefore, rAfter);
  assert.equal(diff.added.length, 1);
  assert.equal(diff.added[0].rule, "HTTP-SEQ-001");
});

test("CLI staged enforces composition policy on newly added unprotected endpoints", () => {
  const dir = mkdtemp("code-assist-comp-cli-");
  try {
    writeFiles(dir, {
      "package.json": JSON.stringify({ name: "comp-cli", version: "1.0.0" }),
      "src/app.ts": [
        "declare const app: any;",
        "declare function requireAuth(): any;",
        'app.get("/health", () => "ok");',
        'app.get("/users", requireAuth(), () => []);',
      ].join("\n"),
      ".code-assist/config.json": JSON.stringify({ enabled: true }),
      ".code-assist/policy.json": JSON.stringify({
        version: 1,
        composition: {
          enforce: "deny",
          stages: [{ tag: "auth", names: ["requireAuth"] }],
          bindings: [
            {
              kind: "callSequence",
              stageMethods: [{ name: "use", pathPrefixArg: 0 }],
              endpointMethods: [{ name: "get", pathArg: 0, handlerPosition: "last" }],
            },
          ],
          checks: [
            {
              kind: "coverage",
              id: "POLICY-AUTH-001",
              required: ["auth"],
              excludePaths: ["/health"],
            },
          ],
        },
      }),
    });

    git(dir, ["init"]);
    git(dir, ["add", "."]);
    git(dir, ["commit", "-m", "init"]);

    // Baseline analyze passes
    const a1 = runCli(dir, ["analyze"]);
    assert.equal(a1.status, 0, a1.stderr + a1.stdout);

    // Stage a new unprotected endpoint -> staged fails with exit 1
    writeFiles(dir, {
      "src/app.ts": [
        "declare const app: any;",
        "declare function requireAuth(): any;",
        'app.get("/health", () => "ok");',
        'app.get("/users", requireAuth(), () => []);',
        'app.get("/billing", () => []);',
      ].join("\n"),
    });
    git(dir, ["add", "src/app.ts"]);
    const s1 = runCli(dir, ["staged"]);
    assert.equal(s1.status, 1, s1.stdout);
    const out1 = JSON.parse(s1.stdout);
    assert.equal(out1.policyFindings.length, 1);
    assert.equal(out1.policyFindings[0].rule, "POLICY-AUTH-001");

    // Protect /billing -> staged passes
    writeFiles(dir, {
      "src/app.ts": [
        "declare const app: any;",
        "declare function requireAuth(): any;",
        'app.get("/health", () => "ok");',
        'app.get("/users", requireAuth(), () => []);',
        'app.get("/billing", requireAuth(), () => []);',
      ].join("\n"),
    });
    git(dir, ["add", "src/app.ts"]);
    const s2 = runCli(dir, ["staged"]);
    assert.equal(s2.status, 0, s2.stderr + s2.stdout);

    // diffCompositionFindings ignores pre-existing findings
    const before = [
      { consumer: "", rule: "R1", enforce: "deny", file: "a.ts", line: 1, subject: "s1", message: "m" },
    ];
    const after = [
      ...before,
      { consumer: "", rule: "R1", enforce: "deny", file: "a.ts", line: 2, subject: "s2", message: "m" },
    ];
    assert.equal(diffCompositionFindings(before, after).length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
