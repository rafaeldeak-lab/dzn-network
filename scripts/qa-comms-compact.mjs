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
const speakers=["Rook","Bluejay","Northstar","Scout","w.a.r.lord.","Pine"];
try {
for(const [width,height] of [[390,640],[320,568],[412,846],[844,390],[820,1180],[1440,940],[360,604],[393,660],[1024,768]]){
  const mobile=width<=900;
  const mixed=[360,393,1024].includes(width);
  const page=await browser.newPage({viewport:{width,height},hasTouch:mobile,isMobile:mobile});
  page.setDefaultTimeout(3500);
  const errors=[];
  const sent=[];
  let mentions=[];
  const reads=[];
  page.on("pageerror",e=>errors.push(e.message));
  let release;
  await page.route("**/*",route=>{
    const req=route.request();
    const {pathname,searchParams}=new URL(req.url());
    if(req.method()==="HEAD")return route.fulfill({status:200,body:""});
    if(req.method()==="POST" && pathname==="/api/comms/conversations" && req.postDataJSON().action==="read-mentions"){
      const {messageIds}=req.postDataJSON();
      reads.push(...messageIds);
      mentions=mentions.filter(item=>!messageIds.includes(item.id));
      return route.fulfill({json:{ok:true}});
    }
    if(req.method()==="POST" && pathname==="/api/comms/messages"){
      sent.push(req.postDataJSON());
      return route.fulfill({status:201,json:{ok:true,code:"MESSAGE_SENT",message_id:"qa-send",replayed:false}});
    }
    if(req.method()==="POST" && ["/api/comms/presence","/api/player/vault"].includes(pathname))return route.fulfill({json:{ok:true}});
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
        if(i===17)Object.assign(m,{body:"Need a ride @Rook?",tagged:true,mentioned_me:true});
        if(i===18)Object.assign(m,{body:"Coming @Scout",tagged:true,mentioned_me:false});
        if(mixed && i%3===0)m.body="I can bring the supplies to the old barn. Anyone around the northern edge of the village?";
        if(mixed && i%4===0)m.author_display_name="VeryLongSurvivorName123456789";
        m.reactions={revision:"sample",available_reactions:[],counts:mixed && i%4===0?[{key:"emoji:1f44d",emoji:"👍",label:"Emoji",count:2,current_user_reacted:false}]:[]};
      });
      const target=searchParams.get("mention");
      if(target){
        if(target==="removed")return route.fulfill({status:404,json:{ok:false}});
        if((target==="crew-tag")!==(f.channel.slug===slug))errors.push("Wrong room for "+target);
        Object.assign(f.messages[9],{id:target,body:"Join us @Rook",tagged:true,mentioned_me:true});
      }
      return route.fulfill({json:f});
    }
    if(pathname==="/api/comms/conversations"){
      if(searchParams.has("members"))return route.fulfill({json:{roster:[{key:"1",name:"Rook",self:true,role:"owner"},{key:"2",name:"Scout",self:false,role:"member"}]}});
      return route.fulfill({json:{ok:true,me:"Rook",rooms:[{slug:"global-chat",name:"Global Chat"},{...group,members:"Rook, Scout",activity:"2026-12-25 18:45:00"}],requests:[],release,mentions}});
    }
    if(pathname==="/api/auth/me")return route.fulfill({json:{ok:true,authenticated:true}});
    if(pathname==="/api/dzn-pulse/config")return route.fulfill({json:{ok:true,dznPulseEnabled:true}});
    if(pathname.startsWith("/api/dzn-pulse/"))return route.fulfill({json:{ok:true,unreadCount:0,notifications:[],campaigns:[],items:[],popups:[]}});
    if(pathname.startsWith("/api/"))return route.fulfill({json:{ok:false},status:401});
    const file=resolve(root,"."+(["/community","/terms","/privacy"].includes(pathname)?pathname+".html":pathname));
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
    const input=page.getByLabel("Message",{exact:true});
    const people=page.getByRole("listbox",{name:"People to tag"});
    await input.fill("Sick Website @Wa");
    const option=people.getByRole("option",{name:"@w.a.r.lord.",exact:true});
    await option.waitFor();
    const rect=await option.boundingBox();
    assert.ok(rect.x>=0 && rect.y>=0 && rect.x+rect.width<=width && rect.y+rect.height<=(await input.boundingBox()).y);
    if(process.env.MENTION_SCREEN)await page.screenshot({path:"../mt28-mentions-"+width+".png"});
    if(mobile)await option.tap();else await input.press("Enter");
    assert.equal(await input.inputValue(),"Sick Website @w.a.r.lord. ");
    assert.equal(sent.length,0);
    await input.fill("@");
    await people.waitFor();
    assert.equal(await people.getByText("@Rook").count(),0);
    await input.press("ArrowDown");
    const selected=await people.locator('[aria-selected="true"] span').innerText();
    await input.press("Tab");
    assert.equal(await input.inputValue(),selected+" ");
    await input.fill("Reach me at name@Wa");
    assert.equal(await people.count(),0);
    await input.fill("@everyone");
    await tap("Send message");
    await page.getByText(/Group and role tags are disabled/).waitFor();
    assert.equal(sent.length,0);
    await input.fill("@Wa");
    await input.press("Escape");
    assert.equal(await people.count(),0);
    await input.fill("Hey @Wa");
    await input.press("Enter");
    await input.press("Enter");
    await page.waitForFunction(()=>!document.querySelector('textarea[aria-label="Message"]').value);
    assert.equal(sent.length,1);
    assert.equal(sent[0].body,"Hey @w.a.r.lord. ");
    assert.equal(sent[0].channelSlug,"global-chat");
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
    await button("Player details for Bluejay").last().click();await tap("Mention");
    assert.match(await input.inputValue(),/@Bluejay /);
    const policyLink=page.getByRole("dialog").getByRole("link",{name:/Chat terms & privacy/});
    async function checkChatTerms(){
      await policyLink.waitFor();
      assert.equal(await policyLink.getAttribute("href"),"/terms#chat");
      assert.equal(await policyLink.getAttribute("target"),"_blank");
      assert.doesNotMatch(await page.getByRole("dialog").innerText(),/platform owner can search|retained group history|30 days & owner access/i);
    }
    await rooms();await tap("Chat privacy & safety");await checkChatTerms();await tap("Close");
    await rooms();await tap("New conversation");await checkChatTerms();await tap("Close");
    // Closing New conversation returns to the open list of rooms.
    await tap("DZN Assist");
    await page.locator("#dzn-assist").waitFor();await tap("Close");
    await rooms();await tap("Pin Night patrol");
    await page.getByRole("button",{name:/Night patrol Group/}).click();
    await tap("Details");await checkChatTerms();await tap("Mute conversation");await tap("Unmute conversation");await page.getByText("Manage",{exact:true}).click();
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
    if(width===390 || width===1440 || width===320 || width===844){
      release=undefined;
      await page.evaluate(()=>{
        localStorage.setItem("dzn.release.read","previous");
        localStorage.setItem("dzn.chat.alerts","mute");
      });
      await page.goto("http://localhost/community");
      await page.reload();
      await button("Choose GIF").waitFor();
      const menu=page.locator("summary.dzn-header-menu-button");
      if(await menu.isVisible())await menu.click();
      const bell=page.locator("[data-dzn-pulse-bell]");
      await bell.waitFor({state:"visible"});
      assert.equal(await bell.getAttribute("aria-label"),"Open DZN Pulse notifications, 1 unread");
      assert.equal(await button("New in DZN Updates").count(),0);
      await bell.click();
      await tap("Following DZN Updates");
      await button("Follow DZN Updates").waitFor();
      await tap("Close DZN Pulse");
      assert.equal(await page.locator("details.dzn-header-mobile-menu[open]").count(),0);
      assert.equal(await bell.getAttribute("aria-label"),"Open DZN Pulse notifications");
      if(await menu.isVisible())await menu.click();
      await bell.click();
      await page.getByRole("dialog").getByRole("link",{name:/DZN Updates/}).click();
      await page.locator("#dzn-updates-title").waitFor();
      await page.locator('#dzn-updates a[href="/community#global-chat"]').first().click();
      await button("Choose GIF").waitFor();
    }
    if(width===390 || width===1440){
      await page.goto("http://localhost/terms#chat");
      const terms=page.locator("#chat");
      await terms.waitFor();
      assert.match(await terms.innerText(),/only investigates a chat after someone makes a report/i);
      assert.match(await terms.innerText(),/automatic checks run even without a report/i);
      assert.equal(await terms.getByRole("link").getAttribute("href"),"/privacy#chat");
      await page.goto("http://localhost/privacy#chat");
      await terms.waitFor();
      assert.match(await terms.innerText(),/up to 30 days/i);
      assert.match(await terms.innerText(),/only to investigate a report/i);
      assert.equal(await terms.getByRole("link").getAttribute("href"),"/terms#chat");
    }
    if([320,390,844,1440].includes(width)){
      const activate=locator=>mobile?locator.tap():locator.click();
      const toast=page.getByRole("button",{name:/You were mentioned/});
      const checkJump=async(id,room)=>{
        const row=page.locator("#chat-"+id+"[data-mention-target=true]");
        await row.waitFor();
        await page.waitForFunction(id=>document.activeElement?.id==="chat-"+id,id);
        assert.equal(new URL(page.url()).hash,"#"+room+"/mention/"+id);
        const box=await row.boundingBox(),rail=await log.boundingBox();
        assert.ok(box.y>=rail.y-1 && box.y+box.height<=rail.y+rail.height+1 && box.y+box.height<=height && box.x+box.width<=width,JSON.stringify({width,box,rail}));
        assert.equal(await page.evaluate(()=>document.body.scrollWidth>innerWidth),false);
        if(process.env.TAG_SCREEN)await page.screenshot({path:"../ping29-"+id+"-"+width+".png"});
      };
      await page.evaluate(()=>localStorage.setItem("dzn.chat.alerts","priority"));
      await page.goto("http://localhost/community#global-chat");
      await page.reload();
      await button("Choose GIF").waitFor();
      await input.fill("Draft for later");
      mentions=[{slug:"global-chat",id:"public-tag",created_at:"2026-12-29 09:30:00"},{slug,id:"crew-tag",created_at:"2026-12-29 09:27:30"}];
      await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
      await toast.waitFor();
      if(process.env.TAG_SCREEN)await page.screenshot({path:"../ping29-toast-"+width+".png"});
      await activate(toast);
      await checkJump("public-tag","global-chat");
      assert.equal(await input.inputValue(),"Draft for later");
      await activate(button("Notification settings"));
      const list=page.getByRole("region",{name:"Unread mentions"});
      await activate(list.getByRole("button",{name:/Night patrol/}));
      await checkJump("crew-tag",slug);
      await activate(button("Jump to latest"));
      await page.locator("#chat-crew-tag").waitFor({state:"detached"});
      assert.deepEqual(reads,["public-tag","crew-tag"]);
      await page.goto("http://localhost/community#global-chat/mention/removed");
      await button("Dismiss mention notice").waitFor();
      assert.equal(await page.locator("[data-mention-target=true]").count(),0);
      assert.equal(reads.length,2);
      mentions=[{slug:"global-chat",id:"pulse-tag",created_at:"2026-12-29 09:37:00"}];
      await page.evaluate(()=>localStorage.setItem("dzn.chat.alerts","mute"));
      await page.goto("http://localhost/terms");
      const menu=page.locator("summary.dzn-header-menu-button");
      if(await menu.isVisible())await menu.click();
      await page.locator('[data-dzn-pulse-bell][aria-label*="1 unread"]').click();
      assert.equal(await toast.count(),0);
      await activate(list.getByRole("button",{name:/Global Chat/}));
      await checkJump("pulse-tag","global-chat");
      assert.equal(sent.length,1,"Opening alerts never posts messages.");
      console.log("Verified mention pop-up, missed tags, exact focus, stale link, draft and muted site bell",width);
    }
    assert.deepEqual(errors,[]);
  } catch(error) {
    console.error(errors.slice(0,3), (await page.locator("body").innerText()).slice(-480));
    if(process.env.COMMS_SCREEN)await page.screenshot({path:"../compact-error.png"});
    throw error;
  }
  await page.close();
}
}finally{await browser.close();}
