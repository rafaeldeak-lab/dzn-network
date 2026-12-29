import { playerServers } from "../../_lib/player-server-options";
import { playerLinkWaits } from "../../_lib/player-link-waits";
import { xboxPanel } from "../../_lib/fair-xbox";
import { getSessionUser } from "../../_lib/db";
import { award, scanKills, standing, submitCase } from "../../_lib/fair-play";
import { json, methodNotAllowed, readBoundedJson } from "../../_lib/http";
import { privateNoStoreHeaders } from "../../_lib/performance";
import type { PagesFunction } from "../../_lib/types";

export const onRequest: PagesFunction = async ({request,env}) => {
  const send = (data:unknown,status=200) => json(data,{status,headers:privateNoStoreHeaders()});
  const user = await getSessionUser(env,request);
  if (!user) return send({message:"Sign in with Discord first."},401);
  const db=env.DB;
  try {
    if (request.method==="POST") {
      if (request.headers.get("origin")!==new URL(request.url).origin) return send({message:"Open DZN to continue."},403);
      const result=await readBoundedJson<Record<string,unknown>>(request,5000);
      if (!result.ok || !result.value) return send({message:"Check your request."},400);
      const {kind,detail,handle}=result.value;
      if (kind==="welcome") {
        const item=await award(db,user.id,user.id,"trusted-welcome","crate","");
        return item ? send({message:item+" added to your Player Vault."})
          : send({message:"This one-time crate requires Trusted status and an uncollected item."},409);
      }
      if (typeof kind!=="string" || typeof detail!=="string" ||
        !await submitCase(db,user.id,kind,detail.trim(),typeof handle==="string"?handle.trim():""))
        return send({message:"Check the public handle and details. One open request per subject and type, up to five submissions a day."},409);
      return send({message:"Sent privately to DZN. Your case history will show the decision."},201);
    }
    if (request.method!=="GET") return methodNotAllowed();
    await scanKills(db,user.id);
    const [status,history,awards,servers]=await Promise.all([
      standing(db,user.id),
      db.prepare(`SELECT id,kind,created_at,detail,CASE WHEN kind='report' AND decision IS NOT NULL THEN 'closed' ELSE decision END decision,
        CASE WHEN kind<>'report' THEN response END response FROM dzn_fair_cases
        WHERE reporter_id=? ORDER BY created_at DESC LIMIT 30`).bind(user.id).all(),
      db.prepare("SELECT kind,campaign,item,created_at FROM dzn_fair_awards WHERE user_id=? ORDER BY created_at DESC LIMIT 50").bind(user.id).all(),
      playerServers(env,user),
    ]);
    const panel=servers?.some(s=>s.platform==="Xbox") ? await xboxPanel(env,request,user).catch(()=>null) : null;
    const pilot=panel && servers?.some(s=>s.platform==="Xbox" && s.id===panel.serverId) ? panel : null;
    const waiting=status.connected && status.tier==="Explorer"
      ? (await playerLinkWaits(db,user).catch(()=>[])).map(w=>w.public_slug) : [];
    return send({status:waiting.length?{...status,waiting}:status,cases:history.results,awards:awards.results,servers,pilot});
  } catch { return send({message:"Fair Play is temporarily unavailable. Please retry."},503); }
};
