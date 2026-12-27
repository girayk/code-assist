import { z } from "zod";
import { word, origin } from "./pack-vocabulary";
import { safeRegexPattern } from "./pack-pattern";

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

export {
  stringConstraintFields,
  objectBoundFields,
  functionConstraintFields,
  validBounds,
  whenArg,
  argumentTest,
};
