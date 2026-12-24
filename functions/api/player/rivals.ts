import { getSessionUser } from "../../_lib/db";
import { json, methodNotAllowed } from "../../_lib/http";
import { privateNoStoreHeaders } from "../../_lib/performance";
import type { PagesFunction } from "../../_lib/types";

// Only the user's published profile fields are searchable. Never query ADM
// names or undisclosed Discord names, even to rank or count possible hits.
export async function rivalPage(db: D1Database, query: string, after: string) {
  const fold = (text: string) => text.normalize("NFKD").toLowerCase().replace(/[-_.\s\p{M}]/gu, "");
  const term = fold(query.trim().replace(/^@/, ""));
  const loose = Array.from(term).map(letter => letter.replace(/[!%]/g, "!$&")).join("%");
  // Keep patterns short even with multi-byte display names. Longer terms
  // use literal substring matches and never expand user-supplied wildcards.
  const fuzzy = term.length >= 3 && new TextEncoder().encode(loose).length <= 48;
  const match = (column: string) => fuzzy ? column + " LIKE ? ESCAPE '!'" : "instr(" + column + ", ?) > 0";
  const needle = fuzzy ? "%" + loose + "%" : term;
  // SQLite's lower() is ASCII-only. Include multi-byte public names as
  // candidates and apply the same Unicode folding on both sides in JS.
  const matches = (text: string) => {
    const value = fold(text);
    if (!fuzzy) return value.includes(term);
    let pos = 0;
    for (const letter of term) {
      const found = value.indexOf(letter, pos);
      if (found < 0) return false;
      pos = found + letter.length;
    }
    return true;
  };
  const limit = term ? 201 : 21;
  const { results = [] } = await db.prepare(`WITH published AS (
    SELECT pp.handle, CASE WHEN priv.show_display_name = 1 THEN substr(trim(u.username), 1, 80) END AS name
    FROM player_public_profiles pp JOIN users u ON u.id=pp.user_id
    JOIN player_profile_privacy_preferences priv ON priv.user_id=u.id
    WHERE pp.status='active' AND priv.public_profile_enabled=1 AND trim(u.discord_id) <> '' AND pp.handle > ?
  ) SELECT handle, name FROM published
    WHERE ?='' OR ${match("replace(handle, '-', '')")}
       OR ${match("replace(replace(replace(replace(lower(name),'.',''),'-',''),'_',''),' ','')")}
       OR length(CAST(name AS BLOB)) <> length(name)
    ORDER BY handle LIMIT ?`)
    .bind(after, term, needle, needle, limit)
    .all<{ handle: string; name: string | null }>();
  const filtered = results.filter(row => matches(row.handle) || matches(row.name ?? ""));
  const players = filtered.slice(0, 20).map(row => ({
    handle: row.handle, name: row.name?.replace(/\s+/g, " ") || "DZN Player",
  }));
  return { players, next: filtered.length > 20 ? players[19].handle : results.length === limit ? results[limit-1].handle : null };
}

export const onRequest: PagesFunction = async ({ env, request }) => {
  if (request.method !== "GET") return methodNotAllowed();
  const reply = (body: unknown, status: number) => json(body, { status, headers: privateNoStoreHeaders() });
  if (!await getSessionUser(env, request)) return reply({ ok: false }, 401);
  const params = new URL(request.url).searchParams;
  const query = params.get("q") ?? "", after = params.get("after") ?? "";
  if (query.length > 80 || (after && !/^[a-z0-9-]{3,48}$/.test(after))) return reply({ ok: false }, 400);
  try {
    return reply({ ok: true, ...await rivalPage(env.DB, query, after) }, 200);
  } catch {
    return reply({ ok: false }, 503);
  }
};
