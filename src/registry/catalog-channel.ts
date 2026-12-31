import { z } from "zod";
import { hash } from "../model";
import { fetchText } from "./cache";
import { SHA256, verifyIndexSignature } from "./pack-index";
import { catalogTag, parseRevisionIndex, sourceCommit } from "./revision-index";

const repository = "https://raw.githubusercontent.com/girayk/code-assist-packs";
export const CATALOG_CHANNEL = repository + "/catalog-v2/channel.json";
const releases =
  "https://github.com/girayk/code-assist-packs/releases/download";
const pointer = z
  .object({
    release: catalogTag,
    commit: sourceCommit,
    indexSha256: z.string().regex(SHA256),
  })
  .strict();
export type CatalogPointer = z.infer<typeof pointer>;
const envelope = z
  .object({ payload: z.string(), signature: z.string() })
  .strict();

export function catalogOrigins(url: string) {
  if (url === CATALOG_CHANNEL) return { source: repository, assets: releases };
  const fixture =
    /^(http:\/\/(?:127\.0\.0\.1|localhost):\d+)\/catalog-v2\/channel\.json$/.exec(
      url,
    );
  if (!fixture) throw Error("Unexpected revision catalog channel");
  return { source: fixture[1], assets: fixture[1] };
}

export async function readCatalogChannel(
  url: string,
  publicKey: string,
  deadline: number,
): Promise<CatalogPointer> {
  catalogOrigins(url);
  const { payload, signature } = envelope.parse(
    JSON.parse(await fetchText(url, deadline)),
  );
  if (!verifyIndexSignature(payload, signature, catalogKey(url, publicKey)))
    throw Error("Invalid catalog channel signature");
  return pointer.parse(JSON.parse(payload));
}

export function verifyCatalog(
  ref: CatalogPointer,
  text: string,
  signature: string,
  publicKey: string,
) {
  if (hash(text) !== ref.indexSha256)
    throw Error("Catalog index digest mismatch");
  if (!verifyIndexSignature(text, signature, publicKey))
    throw Error("Invalid catalog index signature");
  const index = parseRevisionIndex(JSON.parse(text));
  if (index.release !== ref.release || index.commit !== ref.commit)
    throw Error("Catalog reference mismatch");
  return index;
}
export const CATALOG_KEY =
  "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAad0yYmukvJwkY+lubJuk8stbLf3mXWAfBhXO3vCbgJ8=\n-----END PUBLIC KEY-----\n";

// A legacy registry pin cannot change the publisher for the production channel.
export function catalogKey(channelUrl: string, configured?: string): string {
  catalogOrigins(channelUrl);
  return channelUrl === CATALOG_CHANNEL
    ? CATALOG_KEY
    : (configured ?? CATALOG_KEY);
}
