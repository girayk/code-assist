import { z } from "zod";

const nonEmpty = z.string().min(1).max(256);

export const compositionOriginSchema = z
  .object({
    from: nonEmpty,
    name: nonEmpty,
  })
  .strict();

export const compositionDecoratorMatcherSchema = z
  .object({
    from: nonEmpty.optional(),
    name: nonEmpty,
  })
  .strict();

export const compositionStageMatcherSchema = z
  .object({
    tag: nonEmpty,
    origins: z.array(compositionOriginSchema).max(32).optional(),
    names: z.array(nonEmpty).max(64).optional(),
    namePattern: z.string().min(1).max(128).optional(),
    decorators: z.array(compositionDecoratorMatcherSchema).max(32).optional(),
  })
  .strict()
  .refine(
    (s) =>
      Boolean(
        s.origins?.length ||
          s.names?.length ||
          s.namePattern ||
          s.decorators?.length,
      ),
    "Stage matcher must specify origins, names, namePattern, or decorators",
  );

export const callSequenceBindingSchema = z
  .object({
    kind: z.literal("callSequence"),
    factories: z.array(compositionOriginSchema).max(32).optional(),
    stageMethods: z
      .array(
        z
          .object({
            name: nonEmpty,
            layer: nonEmpty.optional(),
            argStart: z.number().int().min(0).max(8).optional(),
            pathPrefixArg: z.number().int().min(0).max(8).optional(),
            hookArg: z
              .object({
                index: z.number().int().min(0).max(8),
                values: z.array(nonEmpty).nonempty().max(32),
              })
              .strict()
              .optional(),
          })
          .strict(),
      )
      .max(32)
      .optional(),
    standaloneCalls: z
      .array(
        z
          .object({
            from: nonEmpty.optional(),
            name: nonEmpty,
            layer: nonEmpty.optional(),
          })
          .strict(),
      )
      .max(16)
      .optional(),
    endpointMethods: z
      .array(
        z
          .object({
            name: nonEmpty,
            method: nonEmpty.optional(),
            pathArg: z.number().int().min(0).max(8).optional(),
            handlerPosition: z.enum(["last", "none"]).optional(),
            optionsArg: z.number().int().min(0).max(8).optional(),
            optionsStageFields: z.array(nonEmpty).max(16).optional(),
          })
          .strict(),
      )
      .max(32)
      .optional(),
    mountMethods: z
      .array(
        z
          .object({
            name: nonEmpty,
            pathArg: z.number().int().min(0).max(8).optional(),
          })
          .strict(),
      )
      .max(16)
      .optional(),
  })
  .strict();

export const decoratorBindingSchema = z
  .object({
    kind: z.literal("decorator"),
    containers: z.array(compositionDecoratorMatcherSchema).max(16).optional(),
    endpoints: z.array(compositionDecoratorMatcherSchema).nonempty().max(32),
    stageDecorators: z
      .array(
        z
          .object({
            from: nonEmpty.optional(),
            name: nonEmpty,
            layer: nonEmpty.optional(),
          })
          .strict(),
      )
      .max(32)
      .default([]),
    markerDecorators: z
      .array(
        z
          .object({
            from: nonEmpty.optional(),
            name: nonEmpty,
            tag: nonEmpty,
            layer: nonEmpty.optional(),
          })
          .strict(),
      )
      .max(32)
      .optional(),
    globalCalls: z
      .array(
        z
          .object({
            method: nonEmpty,
            layer: nonEmpty.optional(),
          })
          .strict(),
      )
      .max(16)
      .optional(),
    globalTokens: z
      .array(
        z
          .object({
            from: nonEmpty.optional(),
            name: nonEmpty,
            layer: nonEmpty.optional(),
          })
          .strict(),
      )
      .max(16)
      .optional(),
  })
  .strict();

export const compositionBindingSchema = z.discriminatedUnion("kind", [
  callSequenceBindingSchema,
  decoratorBindingSchema,
]);

export const compositionPolicyCheckSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("sequence"),
      id: z.string().regex(/^[A-Z0-9-]+$/),
      before: nonEmpty,
      after: nonEmpty,
      scope: z.enum(["all", "endpoints", "pipelines"]).default("all"),
      message: nonEmpty.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("coverage"),
      id: z.string().regex(/^[A-Z0-9-]+$/),
      required: z.array(nonEmpty).nonempty().max(16),
      exempt: z.array(nonEmpty).max(16).optional(),
      excludePaths: z.array(nonEmpty).max(64).optional(),
      methods: z.array(nonEmpty).max(16).optional(),
      message: nonEmpty.optional(),
    })
    .strict(),
]);

export const compositionPolicySchema = z
  .object({
    enforce: z.enum(["off", "ask", "deny"]).default("off"),
    layerOrder: z.array(nonEmpty).max(16).optional(),
    stages: z.array(compositionStageMatcherSchema).nonempty().max(128),
    bindings: z.array(compositionBindingSchema).nonempty().max(16),
    checks: z.array(compositionPolicyCheckSchema).nonempty().max(64),
  })
  .strict();

export type CompositionOrigin = z.infer<typeof compositionOriginSchema>;
export type CompositionDecoratorMatcher = z.infer<
  typeof compositionDecoratorMatcherSchema
>;
export type CompositionStageMatcher = z.infer<
  typeof compositionStageMatcherSchema
>;
export type CallSequenceBinding = z.infer<typeof callSequenceBindingSchema>;
export type DecoratorBinding = z.infer<typeof decoratorBindingSchema>;
export type CompositionBinding = z.infer<typeof compositionBindingSchema>;
export type CompositionPolicyCheck = z.infer<typeof compositionPolicyCheckSchema>;
export type CompositionPolicy = z.infer<typeof compositionPolicySchema>;
