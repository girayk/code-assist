import { z } from "zod";
import { word, origin, rule } from "./pack-vocabulary";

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

export { scope };
