/**
 * "1 file", not "1 files". Chinese has no plural, so a text and its English carry one form only; where a counted value
 * is one, the noun behind it, and the verb behind that, take the singular. Only the nouns listed here change.
 * The same rules as `fitCounts` in core's `webapp/src/i18n.en.ts`; a copy, because plugins also run on hosts without it.
 */
const NOUNS = new Set(("accounts attachments asks attempts branches bytes calls cards changes characters commits comparisons conflicts constellations conversations "
  + "days definitions drafts entries events extensions fields files folders hooks hours images items keys layers lines matches members memories mentions "
  + "messages minutes models nodes notices outputs packages personas phones photos playthroughs plugins posts presets projects providers recalls replies reports requests responses results runtimes "
  + "seconds servers sessions shards skills steps stories switches tasks templates terminals threads times tokens turns versions worktrees worldbooks books").split(" "));
const VERBS: Readonly<Record<string, string>> = { are: "is", "aren't": "isn't", were: "was", "weren't": "wasn't", have: "has", carry: "carries", need: "needs", wait: "waits" };

const singular = (noun: string): string => noun.endsWith("ies") ? `${noun.slice(0, -3)}y` : /(?:ch|sh|x|ss)es$/u.test(noun) ? noun.slice(0, -2) : noun.slice(0, -1);

/** Between a number and its noun stand adjectives; past any of these words the noun belongs to something else. */
const ENDS = new Set("a already an and as at below by does for from has in is its of on reads runs support that the these to uses was with".split(" "));

/** The template with the words behind every `{n}` that stands for one put in the singular. */
export function fitCounts(template: string, values: readonly unknown[]): string {
  return template.replace(/(\b[Tt]hese )?\{(\d+)\}((?: [a-z][a-z'-]*){1,6})/gu, (whole, these: string | undefined, index: string, tail: string) => {
    if (String(values[Number(index)] ?? "").trim() !== "1") return whole;
    const words = tail.trim().split(" ");
    let at = words.findIndex((word) => NOUNS.has(word) || ENDS.has(word));
    if (at < 0 || !NOUNS.has(words[at]!)) return whole;
    words[at] = singular(words[at]!);
    if (words[at + 1] === "or") {
      const other = words.findIndex((word, i) => i > at && NOUNS.has(word));
      if (other > 0) words[at = other] = singular(words[other]!);
    }
    const verb = words[at + 1];
    if (verb && Object.hasOwn(VERBS, verb)) words[at + 1] = VERBS[verb]!;
    return `${these ? (these.startsWith("T") ? "This " : "this ") : ""}{${index}} ${words.join(" ")}`;
  });
}
