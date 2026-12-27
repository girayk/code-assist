import { type Policy } from "../policy";

export function splitCamelCase(name: string): string[] {
  if (!name) return [];
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((t) => t.toLowerCase());
}

function singularize(word: string, reverseIrregular: Map<string, string>): string {
  const lower = word.toLowerCase();
  const irr = reverseIrregular.get(lower);
  if (irr) return irr;
  if (lower.endsWith("ies") && lower.length > 3) return lower.slice(0, -3) + "y";
  if (
    (lower.endsWith("ses") ||
      lower.endsWith("xes") ||
      lower.endsWith("zes") ||
      lower.endsWith("ches") ||
      lower.endsWith("shes")) &&
    lower.length > 3
  ) {
    return lower.slice(0, -2);
  }
  if (
    lower.endsWith("s") &&
    !lower.endsWith("ss") &&
    !lower.endsWith("us") &&
    !lower.endsWith("is") &&
    lower.length > 1
  ) {
    return lower.slice(0, -1);
  }
  return lower;
}

function pluralize(word: string, irregular: Record<string, string>): string {
  const lower = word.toLowerCase();
  if (irregular[lower]) return irregular[lower].toLowerCase();
  if (lower.endsWith("y") && !/[aeiou]y$/i.test(lower) && lower.length > 1) {
    return lower.slice(0, -1) + "ies";
  }
  if (
    lower.endsWith("s") ||
    lower.endsWith("x") ||
    lower.endsWith("z") ||
    lower.endsWith("ch") ||
    lower.endsWith("sh")
  ) {
    return lower + "es";
  }
  return lower + "s";
}

// Words without a plural, or with one that the rules above do not know.
const UNSURE_PLURAL =
  /(is|f|fe|o|ility)$|^(child|person|man|woman|foot|tooth|mouse|data|metadata|info|information|feedback|media|news|series|equipment|software|hardware|content|history|inventory)$/;

function capitalize(word: string): string {
  return word ? word[0].toUpperCase() + word.slice(1) : word;
}

// "UserDto" without the ending "Dto" that the policy names
function entityStem(raw: string, policy: Policy): string {
  const ending = policy.map?.entitySuffixes?.find(
    (x) => raw.endsWith(x) && raw.length > x.length,
  );
  return ending ? raw.slice(0, -ending.length) : raw;
}

function normalizeEntityKey(
  raw: string,
  reverseIrregular: Map<string, string>,
  policy: Policy,
): string {
  return singularize(entityStem(raw, policy), reverseIrregular);
}

const startsWithWords = (words: readonly string[], start: readonly string[]) =>
  start.every((word, i) => words[i] === word);

export {
  singularize,
  pluralize,
  UNSURE_PLURAL,
  capitalize,
  entityStem,
  normalizeEntityKey,
  startsWithWords,
};
