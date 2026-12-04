import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.DZN_QA_BASE_URL ?? "http://127.0.0.1:3137";
assert.match(base, /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/);
const guild = { guild_id: "111111111111111111", name: "Synthetic guild", owner: true, administrator: true, manageable: true, permissions: "8", bot_present: true };
const a = { id:"server-a", guild_id:guild.guild_id, nitrado_service_id:"12345", server_name:"Synthetic A", public_slug:"synthetic-a", status:"live" };
const b = { id:"server-b", guild_id:guild.guild_id, nitrado_service_id:"67890", server_name:"Synthetic B", public_slug:"synthetic-b", status:"pending" };
const service = { id:b.nitrado_service_id, name:b.server_name, game:"DayZ" };
const draft = { currentStep:3, completionPercent:50, discordGuildId:guild.guild_id, serverType:"PVE", serverCategory:"pve", tags:[], publicListing:{}, linkedServerId:null, nitradoServiceId:null, directServiceValidated:false, updatedAt:"2026-12-04T09:00:00Z" };
const cases = [
  { title:"Waiting for the first admin log", checks:{ admLogsFound:false }, next:/Admin Log is enabled/, ready:false },
  { title:"Admin log found but not readable yet", checks:{ admLogsFound:true, admLog:{admFileExists:true,sampleReadSucceeded:false} }, next:/opens under Information/, ready:false },
  { title:"Waiting for the first stats import", checks:{ admLogsFound:true, admLog:{admFileExists:true,sampleReadSucceeded:true,newestAdmFileName:"example.ADM"} }, next:/has not confirmed an import/, ready:false },
  { title:"Stats import queued or running", checks:{ admLogsFound:true, admBackfill:{status:"queued"} }, next:/No action needed/, ready:false },
  { title:"Stats import processed", checks:{ admLogsFound:true, admBackfill:{latest_processed_adm_file:"example.ADM"} }, next:/supported activity/, ready:true },
];
const nav = { effective_plan_key:"pro", stored_plan_key:"pro", plan_tier:"pro", plan_label:"Pro", plan_status:"active", linked_server_count:1, linked_server_limit:3, can_link_more_servers:true, can_use_pro_tools:true, primary_action:{label:"Dashboard",href:"/dashboard",tone:"neutral"} };
const browser = await chromium.launch();
try {
  for (const [width,method] of [[390,"direct"],[390,"find"],[1280,"direct"],[1280,"find"]]) {
    for (const tier of ["starter","pro"]) {
      for (const state of cases) {
        const fixtureNav = tier==="pro" ? nav : {...nav,effective_plan_key:"starter",stored_plan_key:"starter",plan_tier:"starter",plan_label:"Starter Trial",plan_status:"trialing",linked_server_count:0,linked_server_limit:1,can_use_pro_tools:false};
        const page = await browser.newPage({ viewport:{width,height:800}, reducedMotion:"reduce" });
        const seen = [];
        const errors = [];
        page.on("pageerror", e => errors.push(e.message));
        page.on("requestfailed", r => { if (r.url().startsWith(base) && !r.url().includes("webpack-hmr")) errors.push(r.url().slice(base.length) + " " + r.failure()?.errorText); });
        let live = false;
        await page.route("**/*", async r => {
          const req=r.request(), url=new URL(req.url());
          if (url.origin !== new URL(base).origin) return r.abort();
          const p=url.pathname;
          if(!p.startsWith("/api/")) return r.continue();
          const input = req.postData() ? req.postDataJSON() : undefined;
          let result;
          if (p==="/api/auth/me") result={authenticated:true,user:{id:"owner",discord_id:"111",username:"Example Owner",avatar:null},linkedServer:tier==="pro"?a:live?{...b,status:"live"}:null,linkedServers:[...(tier==="pro"?[a]:[]),{...b,status:live?"live":"pending"}],navigation:fixtureNav};
          else if(p==="/api/discord/guilds") result={guilds:[guild],fresh:true};
          else if(p==="/api/discord/bot-status") result={ok:true,guild_id:guild.guild_id,bot_present:true,bot_connected:true,channels_available:true,postable_channels_count:1,bot_token_configured:true,checked_at:new Date().toISOString()};
          else if(p==="/api/onboarding/draft") result={ok:true,available:true,draft:req.method()==="GET"?draft:{...draft,...input}};
          else if(p==="/api/nitrado/validate-token") { seen.push([p,input?.serviceId??null]); result={tokenValid:true,linkedServerId:method==="direct"?b.id:"draft-b",...(method==="direct"?{service}:{})}; }
          else if(p==="/api/nitrado/services") { seen.push([p,url.searchParams.get("linked_server_id")]); result={services:[...(tier==="pro"?[{id:a.nitrado_service_id,name:a.server_name,game:"DayZ"}]:[]),service]}; }
          else if(p==="/api/onboarding/save") { seen.push([p,input?.linkedServerId,input?.nitradoServiceId]); result={ok:true,linkedServerId:b.id}; }
          else if(p==="/api/onboarding/test") {
            seen.push([p,input?.linked_server_id]);
            if (input?.linked_server_id!==b.id) return r.fulfill({status:400,json:{error:"Wrong selected server"}});
            result={ok:true,checks:{tokenValid:true,serviceAccess:true,dayzServiceDetected:true,metadataSynced:true,...state.checks,discordBotConnected:true,discordChannelsAvailable:true,discordPostableChannelCount:1,discordBotGuildId:guild.guild_id}};
          } else if(p==="/api/onboarding/go-live"){
            seen.push([p,input?.linked_server_id]);
            if (input?.linked_server_id!==b.id) return r.fulfill({status:400,json:{error:"Wrong selected server"}});
            live=true;
            result={ok:true,status:"live"};
          } else return r.fulfill({status:404,json:{error:"Not used by fixture"}});
          return r.fulfill({status:200,json:result});
        });
        try {
          await page.goto(base+"/setup",{waitUntil:"domcontentloaded"});
          await page.locator("#nitrado-token").fill("mock-test-token");
          if(method==="direct") {
            await page.locator("#nitrado-service-id").fill(b.nitrado_service_id);
            await page.getByRole("button",{name:"Validate Token + Service ID",exact:true}).click();
            await page.getByRole("button",{name:"Continue to Log Check",exact:true}).click();
          } else {
            await page.getByRole("button",{name:"Find My Services Instead",exact:true}).click();
            await page.getByRole("button",{name:/Synthetic B/}).click();
            await page.getByRole("button",{name:"Save and review",exact:true}).click();
          }
          await page.getByText(/Open your server in Nitrado and go to Settings/).waitFor();
          await page.getByText(/Only save and restart your DayZ server if you changed a setting/).waitFor();
          assert.equal(await page.getByText(/manually confirm them later in Dashboard/).count(),0);
          await page.getByRole("button",{name:"Run test",exact:true}).click();
          await page.getByRole("button",{name:"Go live",exact:true}).click({timeout:8000});
          const publicLink=page.getByRole("link",{name:"View Public Page",exact:true});
          await publicLink.waitFor({timeout:8000});
          await page.getByRole("heading",{name:"Server listed",exact:true}).waitFor();
          assert.match((await publicLink.getAttribute("href"))??"", /synthetic-b/);
          const stats = page.getByRole("status").filter({hasText:state.title});
          await stats.waitFor();
          assert.match(await stats.innerText(),state.next);
          assert.match(await stats.innerText(),/select Synthetic B, then open Sync Health/);
          assert.match(await stats.getAttribute("class"),state.ready?/border-emerald/:/border-amber/);
          assert.equal(await page.getByText(/Setup Complete!/).count(),0);
          assert.equal(await page.getByRole("link",{name:"Open Dashboard",exact:true}).getAttribute("href"),"/dashboard");
          assert.equal(live,true);
          assert.deepEqual(seen.filter(x=>x[0]==="/api/onboarding/save"), method==="find"?[["/api/onboarding/save","draft-b","67890"]]:[]);
          assert.deepEqual(seen.slice(-2), [["/api/onboarding/test","server-b"],["/api/onboarding/go-live","server-b"]]);
          if (method==="find") assert.ok(seen.some(x=>x[0]==="/api/nitrado/services"&&x[1]==="draft-b"));
          console.log("Setup handoff browser QA:", tier, method, width, state.title, "passed");
        } catch(e) {
          console.error("Fixture request trace:", JSON.stringify({seen,errors}));
          console.error((await page.locator("main").innerText().catch(()=> "")).slice(-1800));
          throw e;
        } finally { await page.close(); }
      }
    }
  }
} finally { await browser.close(); }
