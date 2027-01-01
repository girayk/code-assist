import { z } from "zod";
import {
  compositionBindingSchema,
  compositionStageMatcherSchema,
} from "../composition/schema";
import {
  word,
  releasePin,
  id,
  origin,
  rule,
  extension,
  link,
} from "./vocabulary";
import { selector } from "./selector";
import { scope } from "./scope";
import { fileMap } from "./file-map";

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
const releaseProof = z.union([
  z.object({ source: link, test: link }).strict(),
  z.object({ source: link, contract: link }).strict(),
]);
export const schema = z
  .object({
    format: z.literal(1),
    ruleDefaults: z.record(word, z.enum(["ignore", "accept", "ask"])).optional(),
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
export type BestPractice = z.infer<typeof bestPracticeSchema>;
