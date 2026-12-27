import path from "node:path";
import { z } from "zod";
import { DEFAULT_REGISTRY } from "./registry";
import { meta, stat, read } from "./workspace-paths";

const registryPin = z.object({
  url: z.string().url().optional(),
  release: z.string().min(1).max(128).regex(/^[a-zA-Z0-9._-]+$/).optional(),
  indexSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  publicKey: z.string().min(32).max(2048).optional(),
  autoSync: z.boolean().default(false),
  autoUpdateHours: z
    .union([
      z.literal(0),
      z.literal(1),
      z.literal(3),
      z.literal(6),
      z.literal(12),
      z.literal(24),
    ])
    .default(0),
  timeoutMs: z.number().int().positive().max(60000).optional(),
});
const schema = z
  .object({
    enabled: z.boolean(),
    required: z.array(z.string().min(1)).default([]),
    budget: z.number().int().positive().max(10000000).optional(),
    exclude: z.array(z.string().min(1)).max(256).default([]),
    documentation: z.boolean().default(true),
    autoUpdateMap: z.boolean().default(false),
    confirmShell: z.boolean().default(false),
    showUnknown: z.boolean().default(false),
    registry: registryPin
      .strict()
      .superRefine((val, ctx) => {
        const hasAny =
          val.url !== undefined ||
          val.release !== undefined ||
          val.indexSha256 !== undefined ||
          val.publicKey !== undefined;
        if (!hasAny) return;
        const hasBase = val.url !== undefined && val.release !== undefined;
        const hasTrust =
          val.indexSha256 !== undefined || val.publicKey !== undefined;
        if (!hasBase || !hasTrust) {
          ctx.addIssue({
            code: "custom",
            message:
              "Provide registry.url and registry.release with indexSha256 and/or publicKey, or omit all to use the default pin",
          });
        }
      })
      .transform((val) => {
        const isCustom =
          val.url !== undefined ||
          val.release !== undefined ||
          val.indexSha256 !== undefined ||
          val.publicKey !== undefined;
        return {
          url: val.url ?? DEFAULT_REGISTRY.url,
          release: val.release ?? DEFAULT_REGISTRY.release,
          indexSha256: isCustom ? val.indexSha256 : DEFAULT_REGISTRY.indexSha256,
          publicKey: isCustom ? val.publicKey : DEFAULT_REGISTRY.publicKey,
          autoSync: val.autoSync,
          autoUpdateHours: val.autoUpdateHours,
          timeoutMs: val.timeoutMs,
        };
      })
      .optional(),
  })
  .strict();
export type Config = z.infer<typeof schema>;
export function config(root: string) {
  const dir = path.join(root, meta);
  if (!stat(dir)) return;
  if (!stat(dir)?.isDirectory())
    throw Error("Invalid project control directory");
  const file = path.join(dir, "config.json");
  if (!stat(file)) return;
  const cfg = schema.parse(JSON.parse(read(file)));
  return cfg.enabled ? cfg : undefined;
}
