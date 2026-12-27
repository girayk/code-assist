// The recorded reasons name one value or call each. These groups say in plain
// words what they have in common. The first match counts.
const CAUSES: [RegExp, string, string][] = [
  [
    /^Syntax error/,
    "A file cannot be parsed",
    "Correct the syntax error, then the checks can run.",
  ],
  [
    /configuration|layout|settings/i,
    "The configuration cannot be read",
    "A function, a condition or a variable builds it, so the final values are not in the source.",
  ],
  [
    /surrounding test/,
    "The code belongs to a test of the failure",
    "The test expects an error there, or it replaces the checked code.",
  ],
  [
    /condition decides|compatibility check|is guarded|^Conditional |may not run/,
    "A condition decides whether the code runs",
    "The condition concerns the same values as the code or the environment, so the code may never run in the way that would fail.",
  ],
  [
    /argument|^Cannot verify|value|property|options|payload|implicit key|spread|token/i,
    "A value is not visible in the source",
    "It is only known when the program runs, or it comes from a place that Code Assist does not follow.",
  ],
  [
    /invocation|callable|call to|callback|callee|dispatch/i,
    "A call cannot be followed",
    "The function is passed around, chosen when the program runs or written in a form that Code Assist does not follow.",
  ],
  [
    /view|JSX|markup|rendered|element|slot/i,
    "The rendered output cannot be read",
    "It comes from other components or from a condition.",
  ],
  [
    /entry|export|result|return|flow|contract|marker/i,
    "An export or a result cannot be read",
    "Another function builds it, or it depends on a condition.",
  ],
];
const OTHER = [
  "The source does not show the whole picture",
  "Something that the rule depends on is added in a way that Code Assist does not follow. The list has the exact reason.",
] as const;
// Names from the code must not decide the group: an argument of a function
// called `useLayout` is not a layout, and a handler called OPTIONS no option.
const withoutNames = (reason: string) =>
  reason
    .replace(/^(Cannot verify) .*/, "$1")
    .replace(/\b(of|for|whether|guards|member|entry|export) .*/, "$1")
    .split(" ")
    .filter((word, i) => i === 0 || word === "JSX" || /^[a-z]+$/.test(word))
    .join(" ");
export function explainCause(reason: string) {
  const own = withoutNames(reason);
  const hit = CAUSES.find(([pattern]) => pattern.test(own));
  const [title, text] = hit ? [hit[1], hit[2]] : OTHER;
  return { title, text };
}
