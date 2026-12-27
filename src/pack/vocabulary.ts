import { valid } from "semver";
import { z } from "zod";

const word = z.string().min(1).max(128);
const releasePin = word.refine((v) => valid(v) === v);
const id = word.regex(/^[a-z][a-z0-9-]*$/);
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
const extension = word.regex(/^[a-zA-Z0-9]+$/);
const link = z.string().url().startsWith("https://");
export type Rule = z.infer<typeof rule>;

export { word, releasePin, id, origin, rule, extension, link };
