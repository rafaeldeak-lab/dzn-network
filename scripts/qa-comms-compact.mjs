// Run after the static export with node --import tsx scripts/qa-comms-compact.mjs.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {resolve,sep} from "node:path";
import {chromium} from "playwright";
import {commsHistoryFixture} from "./fixtures/comms-history.ts";
const root=resolve("out");
const browser=await chromium.launch({headless:true});
const slug="group-88792012-9a4a-4613-9397-3caf68494076";
const group={name:"Night patrol",kind:"private_group",slug,visibility:"private_group",description:"Private group",current_user_member_role:"owner"};
const texts=["Heading up to the airfield.","Is the road clear?","All clear at the bridge.","Meet you at the red barn.","Found a spare helmet.","Anyone need a lift?"];
const speakers=["Rook","Bluejay","Northstar","Scout","Blaze","Pine"];
try {
for(const [width,height] of [[390,640],[320,568],[412,846],[844,390],[820,1180],[1440,940],[360,604],[393,660],[1024,768]]){
  const mobile=width<=900;
  const mixed=[360,393,1024].includes(width);
  const page=await browser.newPage({viewport:{width,height},hasTouch:mobile,isMobile:mobile});
  page.setDefaultTimeout(3500);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  let release;
  await page.route("**/*",route=>{
    const req=route.request();
    const {pathname,searchParams}=new URL(req.url());
    if(req.method()==="HEAD")return route.fulfill({status:200,body:""});
    if(req.method()!=="GET"){errors.push("Unexpected write to "+pathname);return route.abort();}
    if(pathname==="/api/comms/message-history"){
      const f=commsHistoryFixture();
      f.feature_flags.private_groups_enabled=f.feature_flags.sending_enabled=f.feature_flags.report_actions_enabled=f.feature_flags.moderation_mutations_enabled=true;
      f.available_channels.push(group);
      if(searchParams.get("channel")===slug){
        f.channel=group;
        f.access={public_channel:false,private_group_membership_required:true,current_user_member_role:"owner"};
      }
      f.messages=Array.from({length:20},(_,i)=>({...f.messages[0],id:"local-"+i,author_display_name:speakers[i%6],body:texts[i%6],created_at:"2026-12-25 18:"+String(10+i)+":00"}));
      Object.assign(f.feature_flags,{reactions_enabled:true,reactions_write_enabled:true,reactions_custom_emoji_enabled:true,reactions_custom_emoji_write_enabled:true,self_delete_enabled:true});
      f.messages.forEach((m,i)=>{
        if(mixed && i%3===0)m.body="I can bring the supplies to the old barn. Anyone around the northern edge of the village?";
        if(mixed && i%4===0)m.author_display_name="VeryLongSurvivorName123456789";
        m.reactions={revision:"sample",available_reactions:[],counts:mixed && i%4===0?[{key:"emoji:1f44d",emoji:"👍",label:"Emoji",count:2,current_user_reacted:false}]:[]};
      });
      return route.fulfill({json:f});
    }
    if(pathname==="/api/comms/conversations"){
      if(searchParams.has("members"))return route.fulfill({json:{roster:[{key:"1",name:"Rook",self:true,role:"owner"},{key:"2",name:"Scout",self:false,role:"member"}]}});
      return route.fulfill({json:{ok:true,rooms:[{slug:"global-chat",name:"Global Chat"},{...group,members:"Rook, Scout",activity:"2026-12-25 18:45:00"}],requests:[],release}});
    }
    if(pathname.startsWith("/api/"))return route.fulfill({json:{ok:false},status:401});
    const file=resolve(root,"."+(pathname==="/community"?"/community.html":pathname));
    if(!file.startsWith(root+sep))return route.abort();
    try{return route.fulfill({body:readFileSync(file),contentType:({"html":"text/html","js":"text/javascript","css":"text/css","woff2":"font/woff2","webp":"image/webp","gif":"image/gif"})[file.split(".").at(-1)]||"application/octet-stream"});}
    catch{return route.fulfill({status:404,body:""});}
  });
  const button=name=>page.getByRole("button",{name,exact:true});
  const tap=name=>button(name).click();
  const rooms=async()=>{if(width<1280)await tap("Open chat rooms");};
  try{
    await page.goto("http://localhost/community#global-chat");
    const log=page.getByRole("log");
    await log.getByRole("article").last().waitFor();
    await page.waitForFunction(()=>document.querySelector('[role="log"]').scrollTop>0||document.querySelector('[role="log"]').clientHeight>=document.querySelector('[role="log"]').scrollHeight);
    const metrics=await log.evaluate(el=>{
      const box=el.getBoundingClientRect();
      const shown=[...el.querySelectorAll("article")].filter(a=>{const r=a.getBoundingClientRect();return r.top>=box.top-1 && r.bottom<=box.bottom+1;});
      return {visible:shown.length,height:box.height,overflow:document.body.scrollWidth>innerWidth,composer:document.querySelector("textarea").getBoundingClientRect().bottom};
    });
    console.log(width,height,metrics);
    if(process.env.COMMS_SCREEN)await page.screenshot({path:"../compact-"+width+".png"});
    assert.equal(metrics.overflow,false);
    assert.ok(metrics.composer<=height);
    assert.ok(metrics.visible>=(mixed?4:height<450?3:height<600?5:7));
    assert.equal(await page.locator("#dzn-assist").count(),0);
    if(mobile){
      await log.getByRole("article").last().locator("div").getByText("Is the road clear?",{exact:true}).last().dispatchEvent("touchstart");
      await page.getByRole("dialog",{name:"Message actions"}).waitFor();
    }else await button("More message actions").last().click();
    await button("React with 🔥").waitFor();
    await tap("View replies");
    await button("Reply in this chat").waitFor();
    await tap("Close");
    await button("More message actions").last().click();
    await tap("Copy text");
    await page.getByRole("dialog").getByText(/Bookmark/).click();
    await tap("Choose emoji");await tap("GIFs");
    assert.equal(await page.getByRole("dialog").getByRole("img").count(),8);
    await button("Favourite GG good game win").click();
    assert.equal(await button("Favourite GG good game win").getAttribute("aria-pressed"),"true");
    await tap("Stickers");await tap("Base camp");
    assert.equal(await page.getByLabel("Message",{exact:true}).inputValue(),"[Sticker:camp]");
    await button("Player details for Bluejay").last().click();await button("Mention").waitFor();await tap("Close");
    await rooms();await tap("DZN Assist");
    await page.locator("#dzn-assist").waitFor();await tap("Close");
    await rooms();await tap("Pin Night patrol");
    await page.getByRole("button",{name:/Night patrol Group/}).click();
    await tap("Details");await tap("Mute conversation");await tap("Unmute conversation");await page.getByText("Manage",{exact:true}).click();
    await button("Transfer ownership").waitFor();await tap("Close");
    await rooms();await page.getByRole("button",{name:/DZN Updates (New|Official)/i}).click();
    await tap("Follow DZN Updates");
    await button("Following DZN Updates").waitFor();
    await rooms();await page.getByRole("button",{name:/Global Chat (Live|Read only)/i}).click();
    release="next-approved-note";
    await page.reload();
    await button("New in DZN Updates").waitFor();await tap("Dismiss update");
    await page.reload();await button("Choose GIF").waitFor();
    assert.equal(await button("New in DZN Updates").count(),0);
    await page.goto("http://localhost/community#dzn-assist");
    await page.locator("#dzn-assist").waitFor();
    await tap("Close");
    assert.equal(await page.locator("#dzn-assist").count(),0);
    assert.deepEqual(errors,[]);
  } catch(error) {
    console.error(errors.slice(0,3), (await page.locator("body").innerText()).slice(-480));
    if(process.env.COMMS_SCREEN)await page.screenshot({path:"../compact-error.png"});
    throw error;
  }
  await page.close();
}
}finally{await browser.close();}
