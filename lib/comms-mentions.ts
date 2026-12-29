// DZN chat names use the Discord username, including periods at the end.
// Ignore email/URL fragments. Never treat a prefix as a complete name.
const handle = /^[a-z0-9_.-]{1,60}$/i;
const broadcast = /^(?:everyone|here|all|channel|role|roles)\.*$/i;
const token = /(?<![\p{L}\p{N}\p{M}_.+%/@-])@([a-z0-9_.-]{1,60})(?![\p{L}\p{N}\p{M}_.@-])/giu;

export const MAX_MENTIONS = 2;

export function isTagName(name: string) {
  return handle.test(name) && /[a-z0-9]/i.test(name) && !broadcast.test(name);
}

export function chatTags(body: string) {
  return Array.from(body.matchAll(token), match => ({
    start: match.index, end: match.index + match[0].length, name: match[1].toLowerCase(),
  })).filter(tag => /[a-z0-9]/.test(tag.name));
}

export function tagProblem(body: string) {
  const normalized = body.normalize("NFKC").replace(/\p{Cf}/gu, "");
  const tags = chatTags(normalized);
  if (/<@(?:[!&]?\d+|&[^>]+)>/.test(normalized) || tags.some(tag => broadcast.test(tag.name))) {
    return "Tag individual people only. Group and role tags are disabled.";
  }
  if (tags.length > MAX_MENTIONS) return "Tag up to two people per message.";
  if (new Set(tags.map(tag => tag.name)).size !== tags.length) return "Tag each person just once per message.";
  if (tags.length && normalized !== body.normalize("NFKC") && JSON.stringify(tags.map(t => t.name)) !== JSON.stringify(chatTags(body.normalize("NFKC")).map(t => t.name))) {
    return "Choose a name from the @ list without invisible characters.";
  }
  return "";
}

export function activeTag(text: string, caret: number) {
  const prefix = /(?:^|[^\p{L}\p{N}\p{M}_.+%/@-])@([a-z0-9_.-]{0,60})$/iu.exec(text.slice(0, caret));
  if (!prefix) return null;
  const suffix = /^[a-z0-9_.-]*/i.exec(text.slice(caret))![0];
  return { start: caret - prefix[1].length - 1, end: caret + suffix.length, query: prefix[1] };
}

export function suggestedNames(names: readonly string[], query: string, exclude: readonly string[]) {
  const seen = new Set(exclude.map(name => name.toLowerCase()));
  const lower = query.toLowerCase();
  const compact = (s: string) => s.replace(/[._-]/g, "");
  const search = compact(lower);
  const matches: string[] = [];
  for (const name of names) {
    const key = name.toLowerCase();
    if (!isTagName(name) || seen.has(key)) continue;
    if (!key.startsWith(lower) && !(search && compact(key).startsWith(search))) continue;
    seen.add(key);
    matches.push(name);
  }
  return matches.sort((a,b) => Number(b.toLowerCase().startsWith(lower)) - Number(a.toLowerCase().startsWith(lower))).slice(0, 6);
}

export function insertTag(text: string, start: number, end: number, name: string) {
  const left = text.slice(0, start);
  const right = text.slice(end);
  const space = left && /[\p{L}\p{N}\p{M}_.+%/@-]$/u.test(left) ? " " : "";
  const prefix = left + space + "@" + name + (/^[\s,!?;:)]/.test(right) ? "" : " ");
  return { text: prefix + right, caret: prefix.length + Number(right.startsWith(" ")) };
}
