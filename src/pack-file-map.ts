import { validRange } from "semver";
import { z } from "zod";
import { word, releasePin, origin, rule, extension } from "./pack-vocabulary";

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

export { fileMap };
