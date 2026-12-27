import { z } from "zod";
import { word, origin, rule } from "./pack-vocabulary";
import { memberPattern, matchMemberPattern } from "./pack-pattern";
import {
  stringConstraintFields,
  objectBoundFields,
  functionConstraintFields,
  validBounds,
  whenArg,
  argumentTest,
} from "./pack-argument";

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

export { selector };
