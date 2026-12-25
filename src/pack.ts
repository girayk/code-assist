import fs from "node:fs";
import path from "node:path";
import { compare as compareSemver, major, valid, validRange } from "semver";
import { z } from "zod";
import {
  compositionBindingSchema,
  compositionStageMatcherSchema,
} from "./composition-schema";

const word = z.string().min(1).max(128);
const lower = (a: string, b: string) =>
  !!valid(a) && !!valid(b) && compareSemver(a, b) < 0;
const releasePin = word.refine((v) => valid(v) === v);
const id = word.regex(/^[a-z][a-z0-9-]*$/);
const memberPattern = word.refine(
  (s) =>
    !s.includes("*") ||
    s
      .split(".")
      .every((seg) => seg.length > 0 && (seg === "*" || !seg.includes("*"))) &&
      s.split(".").some((seg) => seg !== "*"),
  "Wildcard member patterns must use '*' as a full segment with at least one literal segment",
);
export function matchMemberPattern(pattern: string, actual: string): boolean {
  if (!pattern.includes("*")) return pattern === actual;
  const pSegs = pattern.split(".");
  const aSegs = actual.split(".");
  function go(pi: number, ai: number): boolean {
    if (pi === pSegs.length) return ai === aSegs.length;
    if (pSegs[pi] === "*") {
      for (let take = 1; ai + take <= aSegs.length; take++) {
        if (go(pi + 1, ai + take)) return true;
      }
      return false;
    }
    return ai < aSegs.length && pSegs[pi] === aSegs[ai] && go(pi + 1, ai + 1);
  }
  return go(0, 0);
}
// Without nesting, a match takes about length^unbounded * 2^optional steps.
// Bound that product instead of trusting a fixed length for every pattern.
export function regexInputLimit(pattern: string): number {
  const bare = pattern
    .replace(/\\.|\[(?:\\.|[^\]\\])*\]|\(\?:/g, "x")
    .replace(/([*+?}])\?/g, "$1");
  const unbounded = bare.match(/[*+]|\{\d+,\d*\}/g)?.length ?? 0;
  const optional = bare.match(/\?/g)?.length ?? 0;
  const anchored = bare.startsWith("^") && !bare.includes("|");
  const exponent = Math.max(1, unbounded + (anchored ? 0 : 1));
  return Math.min(4096, Math.floor((1e8 / 2 ** optional) ** (1 / exponent)));
}
export function isSafeRegexPattern(pattern: string): boolean {
  if (pattern.length === 0 || pattern.length > 256) return false;
  try {
    new RegExp(pattern);
  } catch {
    return false;
  }
  // Reject backreferences, lookarounds, and nested/alternating quantifiers (ReDoS guard).
  let inClass = false;
  let escaped = false;
  let lastWasQuantifier = false;
  let lastClosedGroupRisky = false;
  const groupStack: { risky: boolean }[] = [];
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (escaped) {
      if (!inClass && ((ch >= "1" && ch <= "9") || ch === "k")) return false;
      escaped = false;
      lastWasQuantifier = false;
      lastClosedGroupRisky = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (inClass) {
      if (ch === "]") inClass = false;
      continue;
    }
    if (ch === "[") {
      inClass = true;
      lastWasQuantifier = false;
      lastClosedGroupRisky = false;
      continue;
    }
    if (ch === "(") {
      if (pattern[i + 1] === "?") {
        if (pattern[i + 2] !== ":") return false;
        i += 2;
      }
      groupStack.push({ risky: false });
      lastWasQuantifier = false;
      lastClosedGroupRisky = false;
      continue;
    }
    if (ch === ")") {
      const closed = groupStack.pop();
      const risky = closed?.risky ?? false;
      if (risky && groupStack.length > 0)
        groupStack[groupStack.length - 1].risky = true;
      lastClosedGroupRisky = risky;
      lastWasQuantifier = false;
      continue;
    }
    if (ch === "|") {
      if (groupStack.length > 0) groupStack[groupStack.length - 1].risky = true;
      lastWasQuantifier = false;
      lastClosedGroupRisky = false;
      continue;
    }
    const isRepeatQuantifier = ch === "*" || ch === "+" || ch === "{";
    const isQuestion = ch === "?";
    if (isRepeatQuantifier || isQuestion) {
      if (groupStack.length > 0) groupStack[groupStack.length - 1].risky = true;
    }
    if (isRepeatQuantifier) {
      if (lastWasQuantifier || lastClosedGroupRisky) return false;
      if (ch === "{") {
        const close = pattern.indexOf("}", i + 1);
        if (close === -1) return false;
        i = close;
      }
      lastWasQuantifier = true;
      lastClosedGroupRisky = false;
      continue;
    }
    if (isQuestion) {
      if (lastWasQuantifier) {
        // Lazy modifier (*?, +?, {m,n}?) is safe; reject double-?
        lastWasQuantifier = false;
      } else {
        lastWasQuantifier = true;
      }
      lastClosedGroupRisky = false;
      continue;
    }
    lastWasQuantifier = false;
    lastClosedGroupRisky = false;
  }
  return regexInputLimit(pattern) >= 16;
}
const safeRegexPattern = z
  .string()
  .min(1)
  .max(256)
  .refine(
    isSafeRegexPattern,
    "Invalid or unsafe regex pattern (nested quantifiers, lookarounds, and backreferences are disallowed)",
  );
const stringConstraintFields = {
  minLength: z.number().int().min(0).max(100000).optional(),
  maxLength: z.number().int().min(0).max(100000).optional(),
  pattern: safeRegexPattern.optional(),
  notPattern: safeRegexPattern.optional(),
  notContains: z.array(z.string().min(1).max(64)).nonempty().max(16).optional(),
  startsWith: z.array(z.string().min(1).max(64)).nonempty().max(16).optional(),
  endsWith: z.array(z.string().min(1).max(64)).nonempty().max(16).optional(),
};
const objectBoundFields = {
  maxKeys: z.number().int().min(0).max(10000).optional(),
  keyMaxLength: z.number().int().min(1).max(1024).optional(),
  keyPattern: safeRegexPattern.optional(),
  valueMaxLength: z.number().int().min(0).max(100000).optional(),
};
const functionConstraintFields = {
  async: z.boolean().optional(),
  minParams: z.number().int().min(0).max(16).optional(),
  maxParams: z.number().int().min(0).max(16).optional(),
};
function validBounds(min?: number, max?: number): boolean {
  return min === undefined || max === undefined || min <= max;
}
const origin = z.object({ from: word, name: word }).strict();
const rule = z
  .object({
    id: word,
    evidenceVersion: word.optional(),
    since: releasePin.optional(),
    typesOnlySince: releasePin.optional(),
    advisory: z.literal(true).optional(),
    source: z.string().url().startsWith("https://"),
    test: z.string().url().startsWith("https://").optional(),
    requirement: z.string().max(512).optional(),
    fix: z.string().min(1).max(512),
  })
  .strict();
export const bestPracticeSchema = z
  .object({
    id: word.regex(/^[A-Z][A-Z0-9-]+$/),
    topic: id.optional(),
    title: z.string().min(1).max(160),
    appliesTo: z.string().min(1).max(160).optional(),
    severity: z.enum(["must", "should", "avoid", "info"]).optional(),
    when: z.string().min(1).max(240).optional(),
    guidance: z.string().min(1).max(1500),
    avoid: z.string().min(1).max(320).optional(),
    prefer: z.string().min(1).max(320).optional(),
    checklist: z.array(z.string().min(1).max(240)).min(1).max(12).optional(),
    example: z.string().min(1).max(1500).optional(),
    exampleLang: z
      .string()
      .min(1)
      .max(32)
      .regex(/^[a-z0-9][a-z0-9+._-]*$/)
      .optional(),
    source: z.string().url().startsWith("https://"),
    sources: z
      .array(z.string().url().startsWith("https://"))
      .min(1)
      .max(6)
      .optional(),
  })
  .strict()
  .refine(
    (bp) => bp.exampleLang === undefined || bp.example !== undefined,
    "exampleLang requires example",
  );
const scope = z
  .object({
    decorator: origin,
    global: origin,
    entry: origin,
    methods: z.array(word).min(1),
    inline: z
      .object({ exclude: z.array(word).max(12), rule })
      .strict()
      .optional(),
    dynamic: z.object({ target: word, global: word }).strict().optional(),
    deferred: origin.optional(),
    applicationCalls: z
      .array(
        z
          .object({
            methods: z.array(word).nonempty().max(12),
            service: z
              .object({
                lookup: word,
                token: origin,
                providedBy: origin.optional(),
                replacementOption: word.optional(),
              })
              .strict()
              .optional(),
            argument: z.discriminatedUnion("kind", [
              z.object({ kind: z.literal("optionalList"), map: word }).strict(),
              z
                .object({
                  kind: z.literal("filter"),
                  bypass: word,
                  list: word,
                  method: word,
                })
                .strict(),
              z.object({ kind: z.literal("loader"), module: word }).strict(),
            ]),
            rule,
          })
          .strict(),
      )
      .max(16)
      .optional(),
    access: z
      .object({
        method: word,
        decorator: origin,
        field: word,
        enum: origin,
        forbidden: z
          .array(z.object({ member: word, rule }).strict())
          .nonempty()
          .max(12),
      })
      .strict()
      .optional(),
    http: z
      .object({
        adapterMarker: word,
        cookies: word,
        secret: word,
        start: z.array(word).nonempty(),
        once: z.array(word).nonempty(),
        prefix: word,
        versioning: word,
        type: word,
        enum: origin,
        uri: word,
        versionPrefix: word,
        defaultPrefix: word,
        defaultVersion: word,
        version: word,
        neutral: origin.optional(),
        override: origin,
        path: word,
        policy: word,
        duplicate: word,
        shadow: word,
        strategy: word,
        declaration: word,
        shadowRule: rule,
        reject: word,
        param: origin,
        responses: z.array(origin).nonempty(),
        passthrough: word,
        stream: origin,
        interceptors: word,
        interceptorToken: origin,
        responders: z
          .object({
            methods: z.array(word).nonempty().max(8),
            tokens: z.array(origin).nonempty().max(8),
          })
          .strict()
          .optional(),
        secretRule: rule,
        lateRule: rule,
        repeatRule: rule,
        conflictRule: rule,
        responseRule: rule,
        streamRule: rule,
      })
      .strict()
      .optional(),
    handlerChecks: z
      .object({
        entries: z.array(word).nonempty(),
        required: rule,
        hostField: word,
        hostRule: rule,
        builder: z
          .object({
            method: word,
            receiver: origin,
            apply: word,
            finish: word,
            rule,
          })
          .strict(),
      })
      .strict()
      .optional(),
    sharedBindings: z
      .array(
        z
          .object({
            token: origin,
            member: word,
            lifetime: word,
            request: word,
            valueRule: rule,
            factoryRule: rule,
            static: word,
            inherit: z.array(z.enum(["implementation", "alias"])).max(2),
            lifetimeRule: rule,
          })
          .strict(),
      )
      .nonempty()
      .max(16)
      .optional(),
    bindingRule: rule.optional(),
    exportRule: rule.optional(),
    factoryCycles: z
      .object({
        lifetime: word,
        sizes: z
          .array(
            z.object({ size: z.number().int().min(2).max(12), rule }).strict(),
          )
          .min(1)
          .max(11),
      })
      .strict()
      .optional(),
    awaitImports: z.boolean().optional(),
    registerModuleClass: z.boolean().optional(),
    inheritModuleMetadata: z.boolean().optional(),
    inheritance: z
      .object({
        methods: z.boolean(),
        properties: z.boolean(),
        parameters: z.boolean(),
      })
      .strict()
      .optional(),
    participantMethods: z.array(word).nonempty().max(32).optional(),
    imports: word,
    exports: word,
    members: word,
    handlers: word,
    registration: z
      .object({
        key: word,
        alias: word,
        priority: z
          .array(z.enum(["implementation", "value", "factory", "alias"]))
          .length(4)
          .refine((x) => new Set(x).size === 4),
        implementation: word,
        value: word,
        factory: word,
      })
      .strict(),
    lookup: z
      .object({
        decorator: origin,
        optional: origin,
        parameterTypes: z.boolean(),
        // The framework creates these classes and fills their constructors.
        constructs: z
          .object({
            from: word,
            names: z.array(word).nonempty().max(16),
            replacementOption: word.optional(),
          })
          .strict()
          .optional(),
        classDependencies: origin.optional(),
        multiTokens: z.array(origin).max(32).optional(),
        firstImportMatch: z.boolean().optional(),
        aliasDependencies: z.boolean().optional(),
        implicitKeys: z.array(word),
        missing: rule,
        self: rule,
      })
      .strict(),
    entries: z
      .array(
        z
          .object({ field: word, reject: z.enum(["undefined", "null"]), rule })
          .strict(),
      )
      .max(24)
      .optional(),
    factoryInputs: z
      .object({ list: word, key: word, optional: word, invalid: rule })
      .strict()
      .optional(),
    prohibited: z.array(z.object({ decorator: origin, rule }).strict()).max(50),
    routes: z
      .object({ owner: origin, methods: z.array(origin) })
      .strict()
      .optional(),
  })
  .strict();
const ownership = z
  .object({
    roots: z.array(word).min(1),
    extensions: z.array(word).min(1),
    configs: z.array(word),
    unsupportedConfigs: z.array(word).optional(),
    field: word,
    ignorePrefix: word,
    primary: word,
    exclusive: word,
    rule,
  })
  .strict();
const options = z
  .object({
    callee: word,
    argument: z.number().int().nonnegative(),
    fields: z.array(z.array(word).min(1)).max(20),
    source: z.string().url(),
  })
  .strict();
const whenArg = z
  .object({
    argument: z.number().int().min(0).max(32),
    field: word.optional(),
    equals: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
    notEquals: z
      .union([z.string(), z.number(), z.boolean(), z.null()])
      .optional(),
    present: z.literal(true).optional(),
    absent: z.literal(true).optional(),
  })
  .strict()
  .refine(
    (w) =>
      [
        w.equals !== undefined,
        w.notEquals !== undefined,
        w.present === true,
        w.absent === true,
      ].filter(Boolean).length === 1,
    "whenArg requires exactly one of equals, notEquals, present, or absent",
  );
const arrayElementTest = z.discriminatedUnion("kind", [
  z
    .object({ kind: z.literal("string"), ...stringConstraintFields })
    .strict()
    .refine(
      (s) => validBounds(s.minLength, s.maxLength),
      "minLength must be <= maxLength",
    ),
  z
    .object({ kind: z.literal("nonEmptyString"), ...stringConstraintFields })
    .strict()
    .refine(
      (s) => validBounds(s.minLength, s.maxLength),
      "minLength must be <= maxLength",
    ),
  z
    .object({
      kind: z.literal("plainObject"),
      nonEmpty: z.boolean().optional(),
      ...objectBoundFields,
    })
    .strict(),
  z
    .object({
      kind: z.literal("number"),
      min: z.number().optional(),
      max: z.number().optional(),
      integer: z.boolean().optional(),
    })
    .strict()
    .refine((n) => validBounds(n.min, n.max), "min must be <= max"),
  z
    .object({
      kind: z.literal("oneOf"),
      values: z
        .array(z.union([z.string(), z.number(), z.boolean()]))
        .nonempty()
        .max(32),
    })
    .strict(),
  z
    .object({
      kind: z.literal("function"),
      ...functionConstraintFields,
    })
    .strict()
    .refine(
      (f) => validBounds(f.minParams, f.maxParams),
      "minParams must be <= maxParams",
    ),
  z
    .object({
      kind: z.literal("instanceOf"),
      classes: z.array(word).nonempty().max(16),
      from: word.optional(),
    })
    .strict(),
  z.object({ kind: z.literal("notAwaited") }).strict(),
]);
const leafArgumentTest = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("prefix"), prefix: word }).strict(),
  z.object({ kind: z.literal("requiredTruthy") }).strict(),
  z.object({ kind: z.literal("nonNullish") }).strict(),
  z.object({ kind: z.literal("present") }).strict(),
  z
    .object({
      kind: z.literal("array"),
      allowMissing: z.boolean().optional(),
      allowNull: z.boolean().optional(),
      nonEmpty: z.boolean().optional(),
      minItems: z.number().int().min(0).max(100000).optional(),
      maxItems: z.number().int().min(0).max(100000).optional(),
      element: arrayElementTest.optional(),
    })
    .strict()
    .refine(
      (a) => validBounds(a.minItems, a.maxItems),
      "minItems must be <= maxItems",
    ),
  z
    .object({
      kind: z.literal("plainObject"),
      allowMissing: z.boolean().optional(),
      allowNull: z.boolean().optional(),
      nonEmpty: z.boolean().optional(),
      ...objectBoundFields,
    })
    .strict(),
  z
    .object({
      kind: z.literal("string"),
      allowMissing: z.boolean().optional(),
      allowNull: z.boolean().optional(),
      ...stringConstraintFields,
    })
    .strict()
    .refine(
      (s) => validBounds(s.minLength, s.maxLength),
      "minLength must be <= maxLength",
    ),
  z
    .object({
      kind: z.literal("nonEmptyString"),
      allowMissing: z.boolean().optional(),
      allowNull: z.boolean().optional(),
      ...stringConstraintFields,
    })
    .strict()
    .refine(
      (s) => validBounds(s.minLength, s.maxLength),
      "minLength must be <= maxLength",
    ),
  z
    .object({
      kind: z.literal("number"),
      min: z.number().optional(),
      max: z.number().optional(),
      integer: z.boolean().optional(),
      allowMissing: z.boolean().optional(),
      allowNull: z.boolean().optional(),
    })
    .strict()
    .refine((n) => validBounds(n.min, n.max), "min must be <= max"),
  z.object({ kind: z.literal("constructor") }).strict(),
  z
    .object({
      kind: z.literal("function"),
      path: z.array(word).nonempty().max(6).optional(),
      whenTruthy: z.array(word).nonempty().max(6).optional(),
      allowMissing: z.boolean().optional(),
      allowNull: z.boolean().optional(),
      ...functionConstraintFields,
    })
    .strict()
    .refine(
      (f) => validBounds(f.minParams, f.maxParams),
      "minParams must be <= maxParams",
    ),
  z
    .object({
      kind: z.literal("instanceOf"),
      classes: z.array(word).nonempty().max(16),
      from: word.optional(),
      allowMissing: z.boolean().optional(),
      allowNull: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("oneOf"),
      values: z
        .array(z.union([z.string(), z.number(), z.boolean()]))
        .nonempty()
        .max(32),
      allowMissing: z.boolean().optional(),
      allowNull: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("noInterpolatedString"),
      sqlValues: z
        .union([z.boolean(), z.literal("everyStatement")])
        .optional(),
      allowMissing: z.boolean().optional(),
      allowObject: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("notString"),
      allowMissing: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("notEquals"),
      values: z
        .array(z.union([z.string(), z.number(), z.boolean()]))
        .nonempty()
        .max(32),
      allowMissing: z.boolean().optional(),
      allowNull: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("notFunction"),
      allowMissing: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("notPlainObject"),
      allowMissing: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("atLeastOnePresent"),
      fields: z.array(word).min(2).max(10),
      allowMissing: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("decoratorTarget"),
      reject: z
        .array(
          z.enum(["method", "property", "class", "parameter", "accessor"]),
        )
        .nonempty()
        .max(5),
    })
    .strict(),
  z
    .object({
      kind: z.literal("exactlyOneTruthy"),
      fields: z.tuple([word, word]),
    })
    .strict(),
  z
    .object({
      kind: z.literal("nonNullFields"),
      fields: z.array(word).nonempty().max(10),
    })
    .strict(),
  z.object({ kind: z.literal("rejectDerived"), base: origin }).strict(),
  z
    .object({
      kind: z.literal("exclusiveTruthy"),
      fields: z.tuple([word, word]),
    })
    .strict(),
]);
const argumentTest = z.union([
  leafArgumentTest,
  z
    .object({
      kind: z.literal("anyOf"),
      tests: z.array(leafArgumentTest).min(2).max(6),
    })
    .strict(),
]);
const selector = z
  .object({
    feature: word,
    compiled: z
      .object({
        members: word,
        imports: word,
        finish: word,
        override: word,
        module: origin,
        replacement: word,
        factory: word,
        retainFactoryScope: z
          .object({
            dependency: word,
            version: word,
            source: z.string().url().startsWith("https://"),
          })
          .strict()
          .optional(),
        callback: word,
        value: word,
        method: word,
        decorator: origin,
        field: word,
        enum: origin,
        forbidden: z.array(word).nonempty().max(12),
        // Test runner functions that always call their callback.
        callbacks: z.array(word).nonempty().max(12).optional(),
        rule,
      })
      .strict()
      .optional(),
    payloadOptions: z
      .object({
        payload: z.number().int().min(0).max(32),
        options: z.number().int().min(0).max(32),
        defaults: word,
        objectOnly: z.array(word).nonempty().max(24),
        rule,
      })
      .strict()
      .optional(),
    kind: z.enum([
      "decorator",
      "call",
      "new",
      "jsx",
      "member",
      "directive",
      "instance",
      "implements",
      "reference",
      "import",
    ]),
    from: z.union([word, z.array(word).nonempty().max(32)]).optional(),
    names: z.array(word).nonempty().max(40),
    targets: z
      .array(
        z.enum([
          "class",
          "method",
          "property",
          "accessor",
          "parameter",
          "function",
          "module",
        ]),
      )
      .nonempty()
      .optional(),
    members: z.array(memberPattern).nonempty().max(50).optional(),
    fluent: z.array(memberPattern).nonempty().max(50).optional(),
    fluentIncludes: z.array(word).nonempty().max(16).optional(),
    allowDeferred: z.boolean().optional(),
    sequential: z.boolean().optional(),
    callback: z
      .object({
        methods: z.array(word).nonempty().max(32).optional(),
        param: z.number().int().min(0).max(8),
        minParams: z.number().int().min(1).max(8).optional(),
        maxParams: z.number().int().min(1).max(8).optional(),
      })
      .strict()
      .optional(),
    // A test runner passes the object as a field: test("…", ({ page }) => …).
    fixtures: z
      .object({ names: z.array(word).nonempty().max(12), field: word })
      .strict()
      .optional(),
    correlation: z
      .object({
        before: word,
        after: word,
        argument: z.number().int().min(0).max(12),
      })
      .strict()
      .optional(),
    chain: z.array(word).nonempty().max(12).optional(),
    enclosing: z
      .object({
        method: word,
        argument: z.number().int().min(0).max(12),
        read: word,
      })
      .strict()
      .optional(),
    implementation: word.optional(),
    link: z
      .object({
        role: z.enum(["provide", "read"]),
        argument: z.number().int().min(0).max(32),
        list: z.literal(true).optional(),
        field: word.optional(),
        channel: z
          .object({
            argument: z.number().int().min(0).max(32),
            fallback: word.optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    project: z
      .object({
        argument: z.number().int().min(0).max(32),
        field: word.optional(),
        fields: z.array(word).nonempty().max(32).optional(),
        positions: z.record(word, z.number().int().min(0).max(32)).optional(),
        result: z.literal(true).optional(),
        nested: z.record(word, z.array(word).nonempty().max(16)).optional(),
        unitRule: rule.optional(),
        units: z.array(word).nonempty().max(24).optional(),
      })
      .strict()
      .optional(),
    items: z
      .object({
        member: word,
        acceptFunction: z.boolean(),
        skipNullish: z.boolean(),
        requireDirectEvidence: z.literal(true).optional(),
        replacementOption: word.optional(),
        rule,
      })
      .strict()
      .optional(),
    argumentContract: z
      .object({
        member: word.optional(),
        chain: z.array(word).nonempty().max(6).optional(),
        argument: z.number().int().min(0).max(32),
        within: z
          .object({ decorator: origin, field: word })
          .strict()
          .optional(),
        notInside: z.array(origin).nonempty().max(16).optional(),
        whenArg: whenArg.optional(),
        test: argumentTest,
        rule,
      })
      .strict()
      .optional(),
    checks: z
      .array(
        z
          .object({
            member: word.optional(),
            argument: z.number().int().nonnegative().max(32).optional(),
            fields: z.array(word).min(1).max(64),
            expect: z.enum([
              "string",
              "nonEmptyString",
              "function",
              "present",
              "array",
              "plainObject",
              "number",
              "boolean",
              "instanceOf",
              "absent",
              "falsy",
              "notEquals",
              "notString",
              "atLeastOnePresent",
              "allowedKeys",
              "exclusiveKeys",
              "oneOf",
              "anyOf",
            ]),
            anyOf: z
              .array(
                z.enum([
                  "string",
                  "nonEmptyString",
                  "function",
                  "array",
                  "plainObject",
                  "number",
                  "boolean",
                  "instanceOf",
                  "oneOf",
                ]),
              )
              .min(2)
              .max(4)
              .optional(),
            itemExpect: z
              .array(
                z.enum([
                  "string",
                  "nonEmptyString",
                  "plainObject",
                  "number",
                  "oneOf",
                  "function",
                  "instanceOf",
                ]),
              )
              .min(1)
              .max(3)
              .optional(),
            values: z
              .array(z.union([z.string(), z.number(), z.boolean()]))
              .nonempty()
              .max(32)
              .optional(),
            min: z.number().optional(),
            max: z.number().optional(),
            integer: z.boolean().optional(),
            ...stringConstraintFields,
            minItems: z.number().int().min(0).max(100000).optional(),
            maxItems: z.number().int().min(0).max(100000).optional(),
            ...objectBoundFields,
            ...functionConstraintFields,
            classes: z.array(word).nonempty().max(16).optional(),
            instanceFrom: word.optional(),
            allowArray: z.boolean().optional(),
            allowMissing: z.boolean().optional(),
            allowNull: z.boolean().optional(),
            nonEmpty: z.boolean().optional(),
            objectOnly: z.boolean().optional(),
            whenArg: whenArg.optional(),
            when: z
              .object({
                field: word,
                startsWith: z.array(word).nonempty().optional(),
                present: z.literal(true).optional(),
                truthy: z.literal(true).optional(),
              })
              .strict()
              .refine(
                (w) =>
                  [w.startsWith, w.present, w.truthy].filter(Boolean).length ===
                  1,
                "when requires exactly one of startsWith, present, or truthy",
              )
              .optional(),
            unlessTrue: z
              .union([word, z.array(word).nonempty().max(8)])
              .optional(),
            unlessEquals: z
              .object({ field: word, value: word })
              .strict()
              .optional(),
            rule,
          })
          .strict(),
      )
      .min(1)
      .max(12)
      .optional(),
    prohibit: rule.optional(),
    requireAwait: rule.optional(),
    requireAwaitUnlessCallback: z.boolean().optional(),
    requireAwaitUnlessFields: z.array(word).nonempty().max(8).optional(),
    plainPromise: z.boolean().optional(),
    mutable: z.boolean().optional(),
    requireChain: z
      .object({
        after: z.array(memberPattern).nonempty().max(16),
        mustCall: z.array(word).nonempty().max(16),
        awaitedResult: z.boolean().optional(),
        rule,
      })
      .strict()
      .optional(),
    lifecycle: z
      .object({
        terminal: z.array(memberPattern).nonempty().max(16),
        reset: z.array(memberPattern).nonempty().max(8).optional(),
        forbidDuplicate: rule.optional(),
        forbidAfter: z
          .object({
            members: z.array(memberPattern).nonempty().max(32),
            rule,
          })
          .strict()
          .optional(),
      })
      .strict()
      .refine(
        (l) => Boolean(l.forbidDuplicate || l.forbidAfter),
        "lifecycle requires forbidDuplicate or forbidAfter",
      )
      .optional(),
    notIn: z.array(z.string().min(1).max(256)).nonempty().max(32).optional(),
    when: z
      .object({
        files: z.array(z.string().min(1).max(256)).nonempty().max(32).optional(),
        dependencies: z.array(word).nonempty().max(16).optional(),
        missingDependencies: z.array(word).nonempty().max(16).optional(),
        dependencyRanges: z.record(word, word).optional(),
      })
      .strict()
      .refine(
        (w) =>
          Boolean(
            w.files?.length ||
              w.dependencies?.length ||
              w.missingDependencies?.length ||
              Object.keys(w.dependencyRanges ?? {}).length,
          ),
        "when filter requires files, dependencies, missingDependencies, or dependencyRanges",
      )
      .optional(),
  })
  .strict()
  .superRefine((s, ctx) => {
    if (
      (s.compiled &&
        (s.kind !== "call" ||
          s.names.length !== 1 ||
          !!s.argumentContract ||
          !!s.checks)) ||
      (s.payloadOptions &&
        (s.kind !== "instance" ||
          s.names.length !== 1 ||
          !!s.items ||
          s.payloadOptions.payload === s.payloadOptions.options)) ||
      (s.items &&
        (!["instance", "decorator"].includes(s.kind) ||
          s.names.length !== 1 ||
          !!s.argumentContract ||
          !!s.checks)) ||
      (s.argumentContract &&
        (!["call", "decorator", "new", "instance"].includes(s.kind) ||
          ((s.argumentContract.test.kind === "decoratorTarget" ||
            (s.argumentContract.test.kind === "anyOf" &&
              s.argumentContract.test.tests.some(
                (t) => t.kind === "decoratorTarget",
              ))) &&
            s.kind !== "decorator") ||
          (!!s.argumentContract.member &&
            (s.kind !== "instance" ||
              !s.members?.includes(s.argumentContract.member))) ||
          !!s.checks)) ||
      (s.checks &&
        (!["jsx", "call", "new", "instance", "decorator"].includes(s.kind) ||
          s.checks.some((x) => {
            const hasOneOf =
              x.expect === "oneOf" ||
              Boolean(x.anyOf?.includes("oneOf")) ||
              Boolean(x.itemExpect?.includes("oneOf"));
            const needsValues = hasOneOf || x.expect === "notEquals";
            const hasNum =
              x.expect === "number" ||
              Boolean(x.anyOf?.includes("number")) ||
              Boolean(x.itemExpect?.includes("number"));
            const hasString =
              x.expect === "string" ||
              x.expect === "nonEmptyString" ||
              Boolean(
                x.anyOf?.some(
                  (k) => k === "string" || k === "nonEmptyString",
                ),
              ) ||
              Boolean(
                x.itemExpect?.some(
                  (k) => k === "string" || k === "nonEmptyString",
                ),
              );
            const hasArray =
              x.expect === "array" || Boolean(x.anyOf?.includes("array"));
            const hasObj =
              x.expect === "plainObject" ||
              Boolean(x.anyOf?.includes("plainObject")) ||
              Boolean(x.itemExpect?.includes("plainObject"));
            const hasFn =
              x.expect === "function" ||
              Boolean(x.anyOf?.includes("function")) ||
              Boolean(x.itemExpect?.includes("function"));
            const hasInstanceOf =
              x.expect === "instanceOf" ||
              Boolean(x.anyOf?.includes("instanceOf")) ||
              Boolean(x.itemExpect?.includes("instanceOf"));
            const hasNonEmpty = hasArray || hasObj;
            const usesStringConstraint =
              x.minLength !== undefined ||
              x.maxLength !== undefined ||
              x.pattern !== undefined ||
              x.notPattern !== undefined ||
              x.notContains !== undefined ||
              x.startsWith !== undefined ||
              x.endsWith !== undefined;
            const usesArrayBounds =
              x.minItems !== undefined || x.maxItems !== undefined;
            const usesObjBounds =
              x.maxKeys !== undefined ||
              x.keyMaxLength !== undefined ||
              x.keyPattern !== undefined ||
              x.valueMaxLength !== undefined;
            const usesFnConstraint =
              x.async !== undefined ||
              x.minParams !== undefined ||
              x.maxParams !== undefined;
            return (
              (s.kind !== "jsx") !== (x.argument !== undefined) ||
              (!!x.member &&
                (s.kind !== "instance" || !s.members?.includes(x.member))) ||
              (x.expect === "anyOf") !== !!x.anyOf ||
              (!!x.itemExpect && !hasArray) ||
              (x.expect === "atLeastOnePresent" && x.fields.length < 2) ||
              (x.expect === "exclusiveKeys" && x.fields.length < 2) ||
              needsValues !== !!x.values ||
              (!!x.allowArray && !hasOneOf) ||
              ((x.min !== undefined || x.max !== undefined || !!x.integer) &&
                !hasNum) ||
              !validBounds(x.min, x.max) ||
              (usesStringConstraint && !hasString) ||
              !validBounds(x.minLength, x.maxLength) ||
              (usesArrayBounds && !hasArray) ||
              !validBounds(x.minItems, x.maxItems) ||
              (usesObjBounds && !hasObj) ||
              (usesFnConstraint && !hasFn) ||
              !validBounds(x.minParams, x.maxParams) ||
              hasInstanceOf !== !!x.classes ||
              (!!x.instanceFrom && !hasInstanceOf) ||
              ((!!x.allowMissing || !!x.allowNull) &&
                ![
                  "oneOf",
                  "notEquals",
                  "notString",
                  "string",
                  "nonEmptyString",
                  "function",
                  "array",
                  "plainObject",
                  "number",
                  "boolean",
                  "instanceOf",
                  "anyOf",
                ].includes(x.expect)) ||
              (!!x.nonEmpty && !hasNonEmpty) ||
              ((!!x.objectOnly || !!x.whenArg) && s.kind === "jsx")
            );
          }))) ||
      (s.allowDeferred !== undefined && s.kind !== "instance") ||
      (s.sequential !== undefined && !s.checks?.length) ||
      ((s.callback || s.fixtures) && s.kind !== "instance") ||
      (s.callback && s.fixtures) ||
      (s.prohibit &&
        ![
          "call",
          "new",
          "jsx",
          "decorator",
          "reference",
          "member",
          "instance",
          "import",
        ].includes(s.kind)) ||
      (s.kind === "import" &&
        (!s.prohibit ||
          !s.from ||
          s.names.length !== 1 ||
          s.names[0] !== "*")) ||
      (s.requireAwait && !["call", "instance"].includes(s.kind)) ||
      (s.requireAwaitUnlessCallback && !s.requireAwait) ||
      (s.requireAwaitUnlessFields && !s.requireAwait) ||
      (s.plainPromise && !(s.requireAwait && s.kind === "call")) ||
      (s.mutable && !(s.requireAwait && s.fluent)) ||
      (s.requireChain &&
        (s.kind !== "instance" ||
          !s.requireChain.after.every((m) => s.members?.includes(m)))) ||
      (s.lifecycle &&
        (s.kind !== "instance" ||
          !s.lifecycle.terminal.every((m) =>
            s.members?.some((sm) => sm === m || matchMemberPattern(sm, m)),
          ) ||
          (!!s.lifecycle.reset &&
            !s.lifecycle.reset.every((m) =>
              s.members?.some((sm) => sm === m || matchMemberPattern(sm, m)),
            )) ||
          (!!s.lifecycle.forbidAfter &&
            !s.lifecycle.forbidAfter.members.every((m) =>
              s.members?.some((sm) => sm === m || matchMemberPattern(sm, m)),
            )))) ||
      (s.fluent && s.kind !== "instance") ||
      (s.fluentIncludes &&
        !s.fluentIncludes.every((step) =>
          s.fluent?.some((p) => matchMemberPattern(p, step)),
        )) ||
      (s.kind === "directive") !== !s.from ||
      (s.project?.unitRule && (!s.project.units || s.kind !== "instance")) ||
      (s.correlation &&
        (s.kind !== "instance" ||
          !s.members?.includes(s.correlation.before) ||
          !s.members.includes(s.correlation.after))) ||
      (s.chain && s.kind !== "instance") ||
      (s.enclosing &&
        (s.kind !== "instance" ||
          !s.members?.includes(s.enclosing.method) ||
          !s.members.includes(s.enclosing.read))) ||
      (s.implementation && s.kind !== "call") ||
      (s.link && !["call", "decorator", "instance"].includes(s.kind)) ||
      (s.project &&
        !["call", "new", "instance", "decorator"].includes(s.kind)) ||
      (s.kind === "instance" || s.kind === "implements") !== !!s.members ||
      (s.targets && !["decorator", "directive"].includes(s.kind))
    )
      ctx.addIssue({
        code: "custom",
        message: "Invalid selector domain or origin",
      });
  });
export type Selector = z.infer<typeof selector>;
const extension = word.regex(/^[a-zA-Z0-9]+$/);
const tree = z
  .object({
    extensionSetting: word.optional(),
    matcher: word.optional(),
    roots: z.array(word).nonempty(),
    roles: z.record(word, word),
    // A file name of these roles may end with a digit.
    numbered: z.array(word).nonempty().optional(),
    subtrees: z.record(word, word).optional(),
    fallback: word.optional(),
    fileSegment: z.object({ index: word }).strict().optional(),
    constraints: z
      .object({
        roles: z.array(word).nonempty(),
        terminal: rule,
        unique: rule,
        consistent: rule,
      })
      .strict()
      .optional(),
    hidden: word.optional(),
    rootOnly: z.boolean().optional(),
    // Files of these roles count only above a page that uses them.
    support: z
      .object({
        page: word,
        roles: z.array(word).nonempty(),
        rootStems: z.array(word).nonempty().optional(),
        // Releases that leave the root files out when there is no page at all.
        rootNeedsPage: z.array(releasePin).nonempty().optional(),
      })
      .strict()
      .optional(),
    extensions: z.array(extension).nonempty().optional(),
    group: z.tuple([word, word]).optional(),
    slot: word.optional(),
    params: z.tuple([word, word]).optional(),
    catchAll: word.optional(),
    markers: z.array(word).optional(),
    branches: z
      .object({
        page: word,
        layout: word,
        fallback: word,
        reserved: word,
        groupRule: rule,
        slotRule: rule,
        // Path conflicts that only some releases and build modes reject.
        builds: z
          .object({
            tokens: z.array(word).nonempty().max(8),
            flags: z.array(word).nonempty().max(12),
            failures: z
              .array(
                z
                  .object({
                    version: releasePin,
                    mode: word,
                    conflict: z.enum([
                      "nested",
                      "rest",
                      "names",
                      "restNames",
                      "optional",
                    ]),
                  })
                  .strict(),
              )
              .nonempty()
              .max(32),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    traversal: z
      .object({
        roles: z.array(word).nonempty(),
        levels: z.record(word, z.number().int().min(0).max(16)),
        rule,
      })
      .strict()
      .optional(),
  })
  .strict();
const setting = z
  .object({ field: word, equals: z.union([word, z.boolean()]) })
  .strict();
const roleContract = z.object({
  roles: z.array(word).nonempty(),
  beside: z.array(word).nonempty().optional(),
  when: setting.optional(),
  rule,
});
const fileMap = z
  .object({
    trees: z.array(tree).min(1).max(16),
    pathExtensions: z.array(extension).max(8).optional(),
    configs: z.array(word).optional(),
    configFactory: z
      .union([z.literal(true), z.literal("unusedParameters")])
      .optional(),
    configWrappers: z
      .array(
        z
          .object({
            package: word,
            version: word,
            factory: origin,
            curried: z.boolean().optional(),
            argument: z.number().int().min(0).default(0),
            modifies: z.array(word),
            source: z.string().url().startsWith("https://"),
          })
          .strict(),
      )
      .optional(),
    pluginLayout: z
      .object({
        unsupported: z.array(word),
        wrapper: origin,
        plugin: origin,
        list: word,
        root: word,
        paths: word,
        base: word,
        folder: word,
        baseDefault: word,
        nested: word,
        reject: z.array(word),
      })
      .strict()
      .optional(),
    fields: z.array(word).max(32).optional(),
    directives: z.array(word).max(20).optional(),
    entryContracts: z
      .array(
        z.discriminatedUnion("kind", [
          roleContract
            .extend({
              kind: z.literal("requireAny"),
              names: z.array(word).nonempty(),
            })
            .strict(),
          roleContract
            .extend({
              kind: z.literal("forbid"),
              names: z.array(word).nonempty(),
            })
            .strict(),
          roleContract
            .extend({
              kind: z.literal("optionalCallable"),
              name: word,
              roots: z.array(word).nonempty().max(12),
              skipWhen: setting,
              override: word,
            })
            .strict(),
          roleContract
            .extend({ kind: z.literal("component"), sibling: word, name: word })
            .strict(),
          roleContract
            .extend({ kind: z.literal("excludeRole"), when: setting })
            .strict(),
        ]),
      )
      .max(32)
      .optional(),
    settingContracts: z
      .array(
        z.union([
          z
            .object({
              when: setting,
              fields: z.array(word).nonempty(),
              reject: z.enum(["true", "truthy"]),
              rule,
            })
            .strict(),
          z
            .object({
              field: word,
              expect: z.enum([
                "nonEmptyStringList",
                "nonBlankString",
                "pathPrefix",
              ]),
              advisoryOnTypeMismatch: z.literal(true).optional(),
              rule,
            })
            .strict(),
          z.object({ field: word, truthyEquals: word, rule }).strict(),
          z
            .object({ field: word, disjointWith: word, rule })
            .strict()
            .refine((s) => s.field !== s.disjointWith),
        ]),
      )
      .max(32)
      .optional(),
    hooks: z
      .array(
        z
          .object({
            role: word,
            names: z.array(word).nonempty(),
            guard: z
              .object({
                path: z.array(word).min(2).max(6),
                values: z.array(word).nonempty().max(12),
              })
              .strict()
              .optional(),
          })
          .strict(),
      )
      .optional(),
    views: z
      .object({
        name: word,
        roles: z.array(word).nonempty(),
        roots: z.array(word).nonempty(),
        exclude: z.array(word),
        serverRoles: z.array(word).nonempty(),
        document: z
          .object({ stem: word, tags: z.array(word).nonempty(), rule })
          .strict()
          .optional(),
        boundary: z.object({ origin, field: word }).strict().optional(),
        markup: z
          .object({ tags: z.array(word).nonempty(), rule })
          .strict()
          .optional(),
        placement: z
          .object({ origin, field: word, equals: word, rule })
          .strict()
          .optional(),
        excludeCall: z
          .object({
            origin,
            imports: z.array(origin).nonempty().max(64).optional(),
            defaults: z.array(word).nonempty().max(16).optional(),
            dropped: z
              .object({
                default: z.array(word).nonempty().max(16).optional(),
                namespace: z.array(word).nonempty().max(16).optional(),
              })
              .strict()
              .optional(),
            noReturn: z.array(origin).nonempty().max(16).optional(),
            reach: z
              .object({
                roles: z.array(word).nonempty().max(16),
                stop: z.array(word).nonempty().max(8),
              })
              .strict()
              .optional(),
            rule,
          })
          .strict()
          .optional(),
        conflict: z
          .object({
            callee: word,
            argument: z.number().int().min(0).max(16),
            field: word,
            equals: word,
            positive: z.array(word).nonempty().max(8),
            rule,
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    flows: z
      .array(
        z.discriminatedUnion("kind", [
          z
            .object({
              kind: z.literal("rejectPlainResult"),
              roles: z.array(word).nonempty(),
              names: z.array(word).nonempty(),
              constructors: z.array(word),
              rule,
            })
            .strict(),
          z
            .object({
              kind: z.literal("arrayReturn"),
              roles: z.array(word).nonempty(),
              names: z.array(word).nonempty(),
              nonemptyWhen: word,
              rule,
            })
            .strict(),
          z
            .object({
              kind: z.literal("excludeCall"),
              roles: z.array(word).nonempty(),
              names: z.array(word).nonempty(),
              target: origin,
              alternatives: z.array(origin).max(40).optional(),
              whenExport: z
                .object({ name: word, equals: word, unlessSetting: word })
                .strict()
                .optional(),
              rule,
            })
            .strict(),
        ]),
      )
      .nonempty()
      .max(16)
      .optional(),
    boundaries: z
      .array(
        z.discriminatedUnion("mode", [
          z
            .object({
              mode: z.literal("requires"),
              roles: z.array(word).nonempty(),
              name: word,
              directive: word,
              rule,
            })
            .strict(),
          z
            .object({
              mode: z.literal("excludes"),
              roles: z.array(word).nonempty(),
              names: z.array(word).nonempty(),
              directive: word,
              rule,
            })
            .strict(),
        ]),
      )
      .nonempty()
      .max(16)
      .optional(),
    graph: z
      .object({
        roles: z.array(word).nonempty(),
        contracts: z
          .array(
            z
              .object({
                directive: word,
                expect: z.enum(["asyncExports", "asyncFunctions"]),
                enabledBy: word.optional(),
                inline: z.boolean(),
                exportList: word
                  .refine((x) => !!validRange(x), "Invalid release range")
                  .optional(),
                rule,
              })
              .strict(),
          )
          .nonempty()
          .max(16),
      })
      .strict()
      .optional(),
    defaults: z
      .array(
        z
          .object({
            roles: z.array(word).nonempty(),
            exclude: z.array(word).nonempty(),
            feature: word,
          })
          .strict(),
      )
      .max(12)
      .optional(),
    objects: z
      .array(
        z
          .object({
            field: word,
            keys: z.array(word).nonempty(),
            feature: word,
          })
          .strict(),
      )
      .max(12)
      .optional(),
    collections: z
      .array(
        z
          .object({
            field: word,
            feature: word,
            phases: z.array(word).nonempty().max(8).optional(),
            requirements: z
              .array(
                z.discriminatedUnion("expect", [
                  z
                    .object({
                      field: word,
                      expect: z.literal("text"),
                      prefixes: z.array(word).nonempty().optional(),
                    })
                    .strict(),
                  z
                    .object({
                      field: word,
                      expect: z.literal("nonemptyList"),
                      strings: z.array(word).nonempty(),
                    })
                    .strict(),
                  z
                    .object({
                      field: word,
                      expect: z.literal("oneOf"),
                      values: z.array(z.number()).nonempty(),
                      fallbackBoolean: word,
                    })
                    .strict(),
                ]),
              )
              .nonempty()
              .max(12),
            rule,
          })
          .strict(),
      )
      .nonempty()
      .max(32)
      .optional(),
    labels: z
      .array(z.object({ field: word, equals: word, feature: word }).strict())
      .max(20)
      .optional(),
    checks: z
      .array(
        z
          .object({
            roles: z.array(word).nonempty(),
            when: word,
            requires: word.optional(),
            excludes: word.optional(),
            rule,
          })
          .strict()
          .refine((x) => x.requires || x.excludes),
      )
      .max(40)
      .optional(),
  })
  .strict();
export type FileMap = z.infer<typeof fileMap>;
const link = z.string().url().startsWith("https://");
const releaseProof = z.union([
  z.object({ source: link, test: link }).strict(),
  z.object({ source: link, contract: link }).strict(),
]);
export const schema = z
  .object({
    format: z.literal(1),
    type: z.enum(["framework", "library", "integration", "orm"]),
    name: id,
    dependency: word,
    version: word,
    requires: z.record(word, word),
    verifiedReleases: z
      .array(
        z
          .object({
            version: releasePin,
            requires: z.record(word, releasePin),
            rules: z.record(word, releaseProof),
            inapplicable: z.record(word, link).optional(),
            uncertainConfigs: z.record(word, link).optional(),
            ignoredSettings: z.record(word, link).optional(),
          })
          .strict(),
      )
      .min(1)
      .optional(),
    evidence: z
      .array(z.string().url().startsWith("https://"))
      .min(1)
      .max(40)
      .optional(),
    manifest: z
      .object({
        declarations: z
          .array(
            z
              .object({
                feature: word,
                field: word,
                member: word.optional(),
                labels: z.array(word).max(8).optional(),
                compatibility: z
                  .object({ range: word, rule })
                  .strict()
                  .optional(),
              })
              .strict(),
          )
          .max(12)
          .optional(),
        packages: z
          .array(
            z
              .object({
                dependency: word,
                minimum: z
                  .object({
                    version: z.tuple([
                      z.number().int().nonnegative(),
                      z.number().int().nonnegative(),
                      z.number().int().nonnegative(),
                    ]),
                    roles: z.array(word).nonempty(),
                    rule,
                  })
                  .strict()
                  .optional(),
                feature: word,
                extensions: z.array(extension).nonempty().optional(),
              })
              .strict(),
          )
          .max(24)
          .optional(),
        commands: z
          .array(
            z
              .object({
                flags: z.array(word).nonempty().optional(),
                rejectRule: rule.optional(),
                conflict: z
                  .object({
                    field: word,
                    unless: word,
                    immediate: z.literal(true).optional(),
                    alternate: z
                      .object({ field: word, prefix: word })
                      .strict()
                      .optional(),
                    rule,
                  })
                  .strict()
                  .optional(),
                tokens: z.array(word).nonempty().max(8),
                feature: word,
              })
              .strict(),
          )
          .max(16)
          .optional(),
        document: z
          .object({
            file: word.regex(/^[a-z0-9][a-z0-9-]*\.json$/),
            feature: word,
            group: word,
            jsonRule: rule.optional(),
            nested: z.record(word, z.array(word).nonempty().max(12)).optional(),
            fields: z.array(word).nonempty().max(32),
          })
          .strict()
          .optional(),
      })
      .strict()
      .refine(
        (x) =>
          x.declarations?.length ||
          x.packages?.length ||
          x.commands?.length ||
          x.document,
      )
      .optional(),
    files: fileMap.optional(),
    // These only record metadata. They cannot replace or patch a class.
    metadataDecorators: z
      .object({ from: word, names: z.array(word).nonempty().max(64) })
      .strict()
      .optional(),
    selectors: z.array(selector).min(1).max(128).optional(),
    participants: z
      .object({
        entry: origin,
        methods: z.array(word).nonempty(),
        decorator: origin,
        imports: word,
        members: word,
        handlers: word.optional(),
        transport: z
          .object({
            field: word,
            enum: origin,
            markers: z.array(origin).nonempty(),
          })
          .strict()
          .optional(),
        dynamic: z
          .object({
            target: word,
            await: z.boolean(),
            inline: z.boolean(),
            exclude: z.array(word).max(8),
          })
          .strict()
          .optional(),
        activation: z
          .object({
            skipOption: word.optional(),
            automatic: z.array(word).max(12),
            calls: z.array(word).nonempty().max(12),
          })
          .strict()
          .optional(),
        contracts: z
          .array(
            z.discriminatedUnion("kind", [
              z
                .object({
                  kind: z.literal("handlerOnly"),
                  marker: origin,
                  rule,
                })
                .strict(),
              z
                .object({
                  kind: z.literal("filterResult"),
                  marker: origin,
                  binding: origin,
                  contract: origin,
                  member: word,
                  rule,
                })
                .strict(),
              z
                .object({
                  kind: z.literal("nativeConflict"),
                  marker: origin,
                  binding: origin,
                  interceptor: origin,
                  parameters: z.array(origin).nonempty(),
                  passthrough: word,
                  rule,
                })
                .strict(),
              z
                .object({
                  kind: z.literal("numericOptions"),
                  activate: origin,
                  marker: origin,
                  binding: origin,
                  guard: origin,
                  owner: origin,
                  routes: z.array(origin).nonempty(),
                  key: word,
                  fallback: word,
                  conditional: word,
                  fields: z.array(word).nonempty(),
                  rule,
                })
                .strict(),
              z
                .object({
                  kind: z.literal("integerArgument"),
                  marker: origin,
                  argument: z.number().int().min(0).max(12),
                  rule,
                })
                .strict(),
              z
                .object({
                  kind: z.literal("uniqueName"),
                  marker: origin,
                  activate: origin,
                  option: word,
                  allowEmptyName: z.literal(true).optional(),
                  participant: origin,
                  argument: z.number().int().min(0).max(12),
                  field: word.optional(),
                  rule,
                })
                .strict(),
              z
                .object({
                  kind: z.literal("extends"),
                  marker: origin,
                  base: origin,
                  rule,
                })
                .strict(),
              z
                .object({
                  kind: z.literal("instanceMethod"),
                  marker: origin,
                  method: word,
                  rule,
                })
                .strict(),
            ]),
          )
          .nonempty()
          .max(32),
      })
      .strict()
      .optional(),
    scope: scope.optional(),
    features: z
      .array(
        z
          .object({
            container: origin,
            global: origin.optional(),
            deferred: origin.optional(),
            imports: word,
            exports: word,
            memberLists: z.array(word).nonempty().max(8),
            register: z
              .object({
                call: origin,
                module: origin.optional(),
                argument: z.number().int().min(0).max(8),
                list: z.boolean().optional(),
                entitiesField: word.optional(),
                field: word.optional(),
                rest: z.boolean().optional(),
                channel: z
                  .object({
                    argument: z.number().int().min(0).max(8).optional(),
                    field: word.optional(),
                    fallback: word,
                  })
                  .strict()
                  .optional(),
              })
              .strict(),
            inject: z
              .object({
                decorator: origin,
                argument: z.number().int().min(0).max(8),
                channel: z
                  .object({
                    argument: z.number().int().min(0).max(8),
                    fallback: word,
                  })
                  .strict()
                  .optional(),
              })
              .strict(),
            rule,
          })
          .strict(),
      )
      .min(1)
      .max(16)
      .optional(),
    ownership: ownership.optional(),
    options: options.optional(),
    entities: z
      .array(
        z
          .object({
            call: origin,
            nameField: word.optional(),
            fieldsField: word.optional(),
            decorator: z.boolean().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(16)
      .optional(),
    frameworkMethods: z.array(word).min(1).max(64).optional(),
    entityTypes: z
      .array(
        z
          .object({
            from: z.string().min(1).max(256),
            names: z.array(word).min(1).max(32),
            list: z.boolean().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(32)
      .optional(),
    rawSql: z
      .array(
        z
          .object({
            from: z.string().min(1),
            receivers: z.array(word).max(32).optional(),
            repositoryBases: z.array(word).max(16).optional(),
            repositoryProps: z.array(word).max(16).optional(),
            chains: z.array(word).max(32).optional(),
            methods: z.array(z.string().min(1)).max(32).optional(),
            calls: z.array(z.string().min(1)).max(32).optional(),
            templates: z.array(z.string().min(1)).max(32).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(16)
      .optional(),
    dtsContracts: z
      .object({
        packages: z.array(z.string().min(1)).nonempty().max(32),
        rule,
      })
      .strict()
      .optional(),
    composition: z
      .object({
        layerOrder: z.array(word).max(16).optional(),
        stages: z.array(compositionStageMatcherSchema).nonempty().max(128),
        bindings: z.array(compositionBindingSchema).nonempty().max(16),
        checks: z
          .array(
            z.discriminatedUnion("kind", [
              z
                .object({
                  kind: z.literal("sequence"),
                  before: word,
                  after: word,
                  scope: z.enum(["all", "endpoints", "pipelines"]).optional(),
                  rule,
                })
                .strict(),
              z
                .object({
                  kind: z.literal("coverage"),
                  required: z.array(word).nonempty().max(16),
                  exempt: z.array(word).max(16).optional(),
                  excludePaths: z.array(word).max(64).optional(),
                  methods: z.array(word).max(16).optional(),
                  rule,
                })
                .strict(),
            ]),
          )
          .nonempty()
          .max(64),
      })
      .strict()
      .optional(),
    // Source files of the package that the engine does not read.
    unreadExtensions: z
      .array(z.string().regex(/^[a-z][a-z0-9]*$/).max(16))
      .min(1)
      .max(8)
      .optional(),
    // A class that the package writes into the project instead of its own folder.
    // The same export under another module path or name of the package.
    aliases: z
      .array(
        z
          .object({ from: word, to: word, names: z.record(word, word) })
          .strict()
          .refine((x) => Object.keys(x.names).length),
      )
      .min(1)
      .max(128)
      .optional(),
    generated: z
      .array(
        z
          .object({
            name: word,
            // The runtime function that creates the class.
            factory: z
              .object({
                from: z.union([word, z.array(word).nonempty().max(8)]),
                name: word,
              })
              .strict(),
            // The setting that names the folder, for a folder that Git ignores.
            output: z
              .object({
                document: z
                  .string()
                  .regex(/^[\w.-]+$/)
                  .max(64),
                field: z.string().regex(/^\w+$/).max(64),
                modules: z.array(z.string().max(64)).nonempty().max(8),
              })
              .strict()
              .optional(),
          })
          .strict(),
      )
      .min(1)
      .max(8)
      .optional(),
    ignoredChecks: z
      .array(
        z
          .object({
            patterns: z.array(z.string().min(1).max(128)).nonempty().max(32),
            whenFiles: z.array(z.string().min(1).max(256)).nonempty().max(16).optional(),
            rule,
          })
          .strict(),
      )
      .min(1)
      .max(16)
      .optional(),
    declarations: z
      .array(
        z.discriminatedUnion("kind", [
          z
            .object({
              kind: z.literal("listed"),
              match: z.array(z.string().min(1).max(256)).nonempty().max(16),
              notIn: z.array(z.string().min(1).max(256)).nonempty().max(16).optional(),
              registryFile: z.string().min(1).max(256),
              mode: z.enum(["barrel", "jsonArray"]).default("barrel"),
              jsonField: word.optional(),
              rule,
            })
            .strict()
            .refine(
              (x) => x.mode !== "jsonArray" || Boolean(x.jsonField),
              "jsonArray listed check requires jsonField",
            ),
          z
            .object({
              kind: z.literal("declared"),
              memberPrefixes: z.array(z.string().min(1).max(128)).nonempty().max(8),
              keyPattern: z.string().min(1).max(128).optional(),
              excludeKeys: z.array(word).max(64).optional(),
              notIn: z.array(z.string().min(1).max(256)).nonempty().max(16).optional(),
              declaredIn: z.array(z.string().min(1).max(256)).nonempty().max(16),
              rule,
            })
            .strict(),
        ]),
      )
      .min(1)
      .max(32)
      .optional(),
    bestPractices: z.array(bestPracticeSchema).min(1).optional(),
  })
  .strict();
export type Pack = z.infer<typeof schema>;
export type Rule = z.infer<typeof rule>;
export type BestPractice = z.infer<typeof bestPracticeSchema>;
export function parsePack(input: unknown) {
  const p = schema.parse(input);
  if (
    !p.scope &&
    !p.features &&
    !p.dtsContracts &&
    !p.composition &&
    !p.ignoredChecks &&
    !p.declarations &&
    !p.ownership &&
    !p.options &&
    !p.bestPractices &&
    !((p.selectors || p.files || p.manifest) && p.evidence)
  )
    throw Error("Empty pack");
  if (p.scope?.sharedBindings && !p.scope.access)
    throw Error("Shared bindings need lifetime metadata");
  if (p.scope?.http && (!p.scope.routes || !p.scope.handlerChecks))
    throw Error("HTTP contracts need entry methods and route projections");
  if (
    p.participants &&
    !p.participants.handlers &&
    (p.participants.transport ||
      p.participants.contracts.some((x) =>
        [
          "handlerOnly",
          "filterResult",
          "nativeConflict",
          "numericOptions",
        ].includes(x.kind),
      ))
  )
    throw Error("Method contracts need a handler collection");
  if (p.files?.trees.some((t) => t.branches && (!t.group || !t.slot)))
    throw Error("Branch contracts need group and slot syntax");
  if (
    p.files?.trees.some(({ branches: b }) =>
      b?.builds?.failures.some(
        (x) => x.mode !== "default" && !b.builds!.flags.includes(x.mode),
      ),
    )
  )
    throw Error("Build failures need a listed flag or the default mode");
  if (
    p.manifest?.packages?.some((x) => x.minimum && (!x.extensions || !p.files))
  )
    throw Error("Minimum versions need typed file roles and extensions");
  if (p.manifest?.commands?.some((x) => x.conflict) && !p.ownership)
    throw Error("Command conflicts need resolved configuration");
  const checks = rules(p);
  for (const selector of p.selectors ?? []) {
    const pin = selector.compiled?.retainFactoryScope;
    if (
      pin &&
      (!Object.hasOwn(p.requires, pin.dependency) ||
        valid(pin.version) !== pin.version)
    )
      throw Error("Invalid factory scope companion in " + p.name);
  }
  const ids = checks.map((x) => x.id);
  if (new Set(ids).size !== ids.length)
    throw Error("Duplicate rule in " + p.name);
  for (const r of checks)
    if (r.since && lower(r.evidenceVersion ?? p.version, r.since))
      throw Error("Rule " + r.id + " starts after its evidence in " + p.name);
  if (p.bestPractices) {
    const ruleIds = new Set(ids);
    const seenBp = new Set<string>();
    for (const bp of p.bestPractices) {
      if (seenBp.has(bp.id))
        throw Error("Duplicate best practice in " + p.name + ": " + bp.id);
      if (ruleIds.has(bp.id))
        throw Error(
          "Best practice id collides with rule in " + p.name + ": " + bp.id,
        );
      seenBp.add(bp.id);
      if (bp.sources) {
        const urls = new Set([bp.source]);
        for (const extra of bp.sources) {
          if (urls.has(extra))
            throw Error(
              "Duplicate best practice source in " + p.name + ": " + bp.id,
            );
          urls.add(extra);
        }
      }
    }
  }
  const releases = new Set([p.version]);
  for (const release of p.verifiedReleases ?? []) {
    if (releases.has(release.version))
      throw Error("Duplicate release in " + p.name);
    releases.add(release.version);
    if (
      Object.keys(release.requires).length !== Object.keys(p.requires).length ||
      Object.keys(p.requires).some(
        (key) => !Object.hasOwn(release.requires, key),
      )
    )
      throw Error("Release companion set differs in " + p.name);
    if (!Object.keys(release.rules).length)
      throw Error("Empty release evidence in " + p.name);
    for (const id of Object.keys(release.inapplicable ?? {}))
      if (!ids.includes(id) || Object.hasOwn(release.rules, id))
        throw Error("Invalid inapplicable release rule " + id);
    for (const name of Object.keys(release.uncertainConfigs ?? {}))
      if (!p.ownership?.configs.includes(name))
        throw Error("Invalid release configuration " + name);
    for (const field of Object.keys(release.ignoredSettings ?? {}))
      if (!p.files?.fields?.includes(field) || field === p.ownership?.field)
        throw Error("Invalid release setting " + field);
    for (const id of Object.keys(release.rules)) {
      const check = checks.find((r) => r.id === id);
      if (!check || check.advisory || check.evidenceVersion)
        throw Error("Ineligible release rule " + id);
      if (check.since && lower(release.version, check.since))
        throw Error("Rule " + id + " starts after release " + release.version);
    }
  }
  return p;
}
export function scopeRules(s: NonNullable<Pack["scope"]>) {
  return [
    s.lookup.missing,
    s.lookup.self,
    ...s.prohibited.map((x) => x.rule),
    ...(s.applicationCalls ?? []).map((x) => x.rule),
    ...(s.access?.forbidden.map((x) => x.rule) ?? []),
    ...(s.http
      ? [
          s.http.secretRule,
          s.http.lateRule,
          s.http.repeatRule,
          s.http.conflictRule,
          s.http.shadowRule,
          s.http.responseRule,
          s.http.streamRule,
        ]
      : []),
    ...(s.handlerChecks
      ? [
          s.handlerChecks.required,
          s.handlerChecks.hostRule,
          s.handlerChecks.builder.rule,
        ]
      : []),
    ...(s.inline ? [s.inline.rule] : []),
    ...(s.sharedBindings ?? []).flatMap((x) => [
      x.valueRule,
      x.factoryRule,
      x.lifetimeRule,
    ]),
    ...(s.bindingRule ? [s.bindingRule] : []),
    ...(s.exportRule ? [s.exportRule] : []),
    ...(s.factoryCycles?.sizes.map((x) => x.rule) ?? []),
    ...(s.entries ?? []).map((x) => x.rule),
    ...(s.factoryInputs ? [s.factoryInputs.invalid] : []),
  ];
}
export function rules(p: Pack) {
  return [
    ...(p.scope ? scopeRules(p.scope) : []),
    ...(p.selectors ?? []).flatMap((s) =>
      s.compiled ? [s.compiled.rule] : [],
    ),
    ...(p.manifest?.declarations ?? []).flatMap((x) =>
      x.compatibility ? [x.compatibility.rule] : [],
    ),
    ...(p.manifest?.document?.jsonRule ? [p.manifest.document.jsonRule] : []),
    ...(p.manifest?.commands ?? []).flatMap((x) =>
      x.rejectRule ? [x.rejectRule] : [],
    ),
    ...(p.manifest?.packages ?? []).flatMap((x) =>
      x.minimum ? [x.minimum.rule] : [],
    ),
    ...(p.manifest?.commands ?? []).flatMap((x) =>
      x.conflict ? [x.conflict.rule] : [],
    ),
    ...(p.participants?.contracts.map((x) => x.rule) ?? []),
    ...(p.selectors ?? []).flatMap((s) =>
      s.payloadOptions ? [s.payloadOptions.rule] : [],
    ),
    ...(p.selectors ?? []).flatMap((s) =>
      s.project?.unitRule ? [s.project.unitRule] : [],
    ),
    ...(p.selectors ?? []).flatMap((s) => (s.items ? [s.items.rule] : [])),
    ...(p.selectors ?? []).flatMap((s) =>
      s.argumentContract ? [s.argumentContract.rule] : [],
    ),
    ...(p.selectors ?? []).flatMap((s) => (s.checks ?? []).map((x) => x.rule)),
    ...(p.selectors ?? []).flatMap((s) => (s.prohibit ? [s.prohibit] : [])),
    ...(p.selectors ?? []).flatMap((s) =>
      s.requireAwait ? [s.requireAwait] : [],
    ),
    ...(p.selectors ?? []).flatMap((s) =>
      s.requireChain ? [s.requireChain.rule] : [],
    ),
    ...(p.selectors ?? []).flatMap((s) => [
      ...(s.lifecycle?.forbidDuplicate ? [s.lifecycle.forbidDuplicate] : []),
      ...(s.lifecycle?.forbidAfter ? [s.lifecycle.forbidAfter.rule] : []),
    ]),
    ...(p.files?.trees ?? []).flatMap(({ constraints: x }) =>
      x ? [x.terminal, x.unique, x.consistent] : [],
    ),
    ...(p.files?.trees ?? []).flatMap((t) => [
      ...(t.branches ? [t.branches.groupRule, t.branches.slotRule] : []),
      ...(t.traversal ? [t.traversal.rule] : []),
    ]),
    ...(p.files?.entryContracts ?? []).map((x) => x.rule),
    ...(p.files?.settingContracts ?? []).map((x) => x.rule),
    ...(p.files?.collections ?? []).map((x) => x.rule),
    ...[
      p.files?.views?.document,
      p.files?.views?.markup,
      p.files?.views?.placement,
      p.files?.views?.excludeCall,
      p.files?.views?.conflict,
    ].flatMap((v) => (v ? [v.rule] : [])),
    ...(p.files?.flows ?? []).map((x) => x.rule),
    ...(p.files?.boundaries ?? []).map((x) => x.rule),
    ...(p.files?.graph?.contracts ?? []).map((x) => x.rule),
    ...(p.files?.checks ?? []).map((x) => x.rule),
    ...(p.ownership ? [p.ownership.rule] : []),
    ...(p.features ?? []).map((f) => f.rule),
    ...(p.dtsContracts ? [p.dtsContracts.rule] : []),
    ...(p.composition ? p.composition.checks.map((c) => c.rule) : []),
    ...(p.ignoredChecks ? p.ignoredChecks.map((x) => x.rule) : []),
    ...(p.declarations ? p.declarations.map((x) => x.rule) : []),
  ];
}
const MAX_PACKS = 4096;
const MAX_PACK_BYTES = 1024 * 1024;
const MAX_RELEASE_BYTES = 256 * 1024;
const LINE_PATTERN = /^v(?:0|[1-9][0-9]*)$/;
const ECOSYSTEMS = new Set(["npm"]);
const ROOT_META = new Set([
  ".git",
  ".github",
  ".gitignore",
  "CHANGELOG.md",
  "CODE_OF_CONDUCT.md",
  "CONTRIBUTING.md",
  "LICENSE",
  "README.md",
  "SECURITY.md",
  "index.json",
  "index.json.sig",
  "index.json.sha256",
  "scripts",
  "tests",
  "reports",
]);

export function packLocation(pack: Pick<Pack, "dependency" | "version">) {
  if (valid(pack.version) !== pack.version)
    throw Error("Invalid pack version " + pack.version);
  return `npm/${pack.dependency}/v${major(pack.version)}`;
}

export type PackEntry = {
  pack: Pack;
  dir: string;
  files: string[];
};

function readDirectory(abs: string, rel: string) {
  const stat = fs.lstatSync(abs);
  if (!stat.isDirectory()) throw Error("Invalid pack directory " + rel);
  return fs
    .readdirSync(abs)
    .filter((name) => name !== ".DS_Store")
    .sort();
}

function readJsonFile(abs: string, rel: string, maxBytes: number): unknown {
  const stat = fs.lstatSync(abs);
  if (!stat.isFile() || stat.size > maxBytes)
    throw Error("Invalid pack file " + rel);
  return JSON.parse(fs.readFileSync(abs, "utf8"));
}

export function loadPackEntry(root: string, relDir: string): PackEntry {
  return loadLine(root, relDir);
}

function loadLine(root: string, relDir: string): PackEntry {
  const absDir = path.join(root, relDir);
  const children = readDirectory(absDir, relDir);
  for (const child of children) {
    if (!["pack.json", "releases", "docs"].includes(child))
      throw Error("Unexpected entry in pack directory " + relDir + "/" + child);
  }
  const packRel = relDir + "/pack.json";
  const packAbs = path.join(absDir, "pack.json");
  if (!fs.existsSync(packAbs)) throw Error("Missing pack file " + packRel);
  const raw = readJsonFile(packAbs, packRel, MAX_PACK_BYTES);
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw Error("Invalid pack file " + packRel);
  if (
    "verifiedReleases" in raw &&
    (raw as { verifiedReleases?: unknown }).verifiedReleases !== undefined
  )
    throw Error("Move verifiedReleases to releases/ in " + relDir);
  const files = [packRel];
  const verifiedReleases: unknown[] = [];
  if (children.includes("releases")) {
    const releasesRel = relDir + "/releases";
    const releasesAbs = path.join(absDir, "releases");
    for (const file of readDirectory(releasesAbs, releasesRel)) {
      if (!file.endsWith(".json"))
        throw Error("Invalid release file " + releasesRel + "/" + file);
      const fileRel = releasesRel + "/" + file;
      const entry = readJsonFile(
        path.join(releasesAbs, file),
        fileRel,
        MAX_RELEASE_BYTES,
      );
      if (
        !entry ||
        typeof entry !== "object" ||
        Array.isArray(entry) ||
        (entry as { version?: unknown }).version + ".json" !== file
      )
        throw Error("Release version mismatch " + fileRel);
      verifiedReleases.push(entry);
      files.push(fileRel);
    }
  }
  const input = verifiedReleases.length
    ? { ...(raw as Record<string, unknown>), verifiedReleases }
    : raw;
  const pack = parsePack(input);
  if (packLocation(pack) !== relDir)
    throw Error(
      "Pack path mismatch " + relDir + " (expected " + packLocation(pack) + ")",
    );
  return { pack, dir: relDir, files };
}

export function loadPackEntries(dir: string): PackEntry[] {
  const entries: PackEntry[] = [];
  const seenNames = new Set<string>();
  for (const ecosystem of readDirectory(dir, ".")) {
    if (ROOT_META.has(ecosystem)) continue;
    if (!ECOSYSTEMS.has(ecosystem))
      throw Error("Unsupported pack ecosystem " + ecosystem);
    const ecoAbs = path.join(dir, ecosystem);
    for (const item of readDirectory(ecoAbs, ecosystem)) {
      const pkgNames = item.startsWith("@")
        ? readDirectory(path.join(ecoAbs, item), ecosystem + "/" + item).map(
            (name) => item + "/" + name,
          )
        : [item];
      for (const pkg of pkgNames) {
        const pkgRel = ecosystem + "/" + pkg;
        for (const line of readDirectory(path.join(dir, pkgRel), pkgRel)) {
          if (!LINE_PATTERN.test(line))
            throw Error("Invalid pack version line " + pkgRel + "/" + line);
          if (entries.length >= MAX_PACKS)
            throw Error("Too many packs in " + dir);
          const entry = loadLine(dir, pkgRel + "/" + line);
          if (seenNames.has(entry.pack.name))
            throw Error("Duplicate pack name " + entry.pack.name);
          seenNames.add(entry.pack.name);
          entries.push(entry);
        }
      }
    }
  }
  return entries.sort((a, b) =>
    a.pack.name < b.pack.name ? -1 : a.pack.name > b.pack.name ? 1 : 0,
  );
}

export function loadPacks(dir: string) {
  return loadPackEntries(dir).map((entry) => entry.pack);
}
