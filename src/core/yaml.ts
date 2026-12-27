import {
  CORE_SCHEMA,
  defineScalarTag,
  intCoreTag,
  loadAll,
  mergeTag,
  YAMLException,
} from "js-yaml";

/** Conservative DoS cap on YAML `<<` merge key expansion. */
const MAX_MERGED_KEYS = 256;

/** js-yaml 5 reads `0b11` and `+0x1F` as numbers only under an explicit `!!int`; here they stay numbers. */
const intTag = defineScalarTag(intCoreTag.tagName, {
  ...intCoreTag,
  resolve: (source, _isExplicit, tagName) => intCoreTag.resolve(source, true, tagName),
});

/** js-yaml 5 leaves `<<` an ordinary key unless the schema names the merge tag. */
const LOAD_OPTIONS = Object.freeze({
  schema: CORE_SCHEMA.withTags(intTag, mergeTag),
  maxTotalMergeKeys: MAX_MERGED_KEYS,
});

/**
 * The one way this package reads YAML: `<<` merges up to the cap, and a file that is empty or
 * holds only comments is `undefined` (js-yaml 5's own `load` throws on it).
 */
export function loadYaml(text: string): unknown {
  const documents = loadAll(text, LOAD_OPTIONS);
  if (documents.length > 1) {
    throw new YAMLException("expected a single document in the stream, but found more");
  }
  return documents[0];
}

/** What to do about a `loadYaml` error; never quotes the file, as the parser's own words may. */
export function yamlFix(error: unknown): string {
  const { reason } = error as { reason?: string };
  if (reason?.includes("maxTotalMergeKeys")) {
    return `its '<<' merges pass the limit of ${MAX_MERGED_KEYS} merged keys, write them out`;
  }
  if (reason === "deficient indentation") {
    return "close every [ ], { } and quote, and indent each of its further lines, the last one too, deeper than the key or list item it belongs to";
  }
  return "check the syntax";
}
