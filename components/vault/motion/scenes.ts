import { type Brush, dot, fire, flurry, fract, leaf, light, lightning, plume, random, sprite, turn } from "./effects";
import { drawPlanet, planetScenes } from "./planet";
import { project } from "./projection";

const { sin, cos, PI } = Math;

// Positions here are in 720×480 art space. Sample only inside the relevant
// quarter of the atlas so refraction cannot pull in the adjacent background.
function water(c: Brush, t: number, tile: number, y: number, bank: number, slope: number) {
  const image = sprite("/vault/" + (tile < 4 ? "survivor" : "vault") + "-scenes.webp");
  if (!image) return;
  const w = image.naturalWidth/2, h = image.naturalHeight/2;
  const u = (tile%2)*w, v = (Math.floor(tile/2)%2)*h;
  c.save();
  c.beginPath(); c.moveTo(bank,y); c.lineTo(720,y); c.lineTo(720,480);
  c.lineTo(bank+slope,480); c.closePath(); c.clip();
  c.globalAlpha=.85;
  for (let a=y;a<480;a+=2) {
    const f = (a-y)/(480-y);
    const dx = (sin(a*.46-t*2)+.7*sin(a*.73+t*3.4)+sin(2.41*a+t))*(1+4*f);
    const dy = sin(.31*a+t*2.7)*(1+2*f);
    c.drawImage(image,u+1,v+Math.min(h-4,Math.max(1,(a+dy)*h/480)),w-2,2*h/480,dx,a,720,2);
  }
  c.globalCompositeOperation="lighter";
  for(let i=0;i<56;i++){
    const f=random(i+3), x=random(i+12)*710+sin(t+i)*8;
    c.globalAlpha=.15+.15*sin(t*2+i*3);
    c.fillStyle=tile===1?"#ffa145":tile===3?"#50ffd1":"#9edbff";
    c.fillRect(x,y+(480-y)*f+sin(t+i*4)*1.5,5+random(i)*23,.8+f);
  }
  c.restore();
}

function birds(c: Brush,t: number) {
  c.fillStyle="#140e20";
  for(let i=0;i<8;i++) {
    const f=fract(t*.068+i*.023);
    c.save(); c.translate(840*f-60,93+39*sin(f*6)+random(i)*75);
    c.scale(1+random(i)*.6,1);
    const flap=sin(12*t+i)*9;
    c.beginPath(); c.moveTo(-12,flap); c.quadraticCurveTo(-7,-5,0,0);
    c.quadraticCurveTo(5,-6,11,flap); c.quadraticCurveTo(6,-1,0,4);
    c.quadraticCurveTo(-7,-1,-12,flap); c.fill(); c.restore();
  }
}

function curtains(c: Brush,t: number) {
  c.save();
  c.globalCompositeOperation="lighter";
  for(let i=0;i<3;i++){
    const colour=["#19ffbe","#ff448e","#59acef"][i];
    const ray=c.createLinearGradient(0,-155,0,0);
    ray.addColorStop(0,colour+"00"); ray.addColorStop(.8,colour+"67");
    ray.addColorStop(.96,colour+"b0"); ray.addColorStop(1,colour+"00");
    c.fillStyle=ray;
    for(let x=120;x<730;x+=4){
      const phase=x*.017+t*.88+3*i;
      const y=216-x*.21+i*34+31*sin(phase)+12*sin(x*.041-t*1.24+i);
      c.save(); c.translate(x,y); c.transform(1,0,-.34,1,0,0);
      c.scale(1,1+.29*cos(phase*3));
      c.globalAlpha=(.52+.22*cos(.24*x+t+i)+.14*sin(.53*x+t*3))*Math.min(1,(x-120)/130);
      c.fillRect(0,-155,4.5,155); c.restore();
    }
  }
  c.restore();
  // The lantern turns behind the tower. Its beam narrows when it faces the eye.
  const angle=t*1.25, dx=cos(angle)*640;
  c.save(); c.translate(105,114);
  const beam=c.createLinearGradient(0,0,dx,0);
  beam.addColorStop(0,"#ffdb98a8"); beam.addColorStop(1,"#ffdf9a00");
  c.fillStyle=beam; c.beginPath(); c.moveTo(0,0);
  c.lineTo(dx,-70+22*sin(angle)); c.lineTo(dx,70+22*sin(angle)); c.fill();
  light(c,0,0,46+32*sin(angle),"#ffb94d",.72);
  c.restore();
}

function storm(c: Brush,t: number) {
  const f=t%7.5;
  const flash=Math.exp(-5*f)+.48*Math.exp(-8*Math.abs(f-.28));
  if(flash<.015) return;
  c.save(); c.globalAlpha=flash;
  light(c,495,174,255,"#d693ff",.65);
  lightning(c,t,483,86,21,169,"#db8dff");
  lightning(c,t,490,151,-75,66,"#b498ec");
  c.restore();
}

function rain(c: Brush,t: number) {
  flurry(c,t,720,480,true,185);
  c.save();
  c.strokeStyle="#c2edff";
  for (let i=0;i<39;i++) {
    const f=fract(i*.442+t*(.77+random(i)));
    c.globalAlpha=.68*(1-f);
    c.beginPath(); c.ellipse(166+random(i+6)*566,324+random(i)*155,f*17,f*3,0,0,turn); c.stroke();
  }
  c.restore();
}

function grove(c: Brush,t: number) {
  for (let i=0;i<28;i++) {
    const f=fract(t*(.085+.085*random(i))+i*.31);
    leaf(c,random(i+19)*735+48*sin(f*7+i),505*f-12,i+t*2,3+6*random(i),i%2?"#e2bb45":"#99bb36");
    const x=195+random(i+5)*485+sin(t+i)*43, y=196+random(i+22)*176+cos(t*1.27+i)*27;
    light(c,x,y,9,"#e7ff61",.6+.37*sin(t*2+i*5));
  }
}

function blizzard(c: Brush,t: number) {
  flurry(c,t,720,480,false,215);
  plume(c,t*.64,688,374,136,81,-580,"#e3f3ff",.32);
}

function background(c: Brush,t: number,key: string) {
  switch (key) {
    case "server-survival": {
      flurry(c,t*.66,720,480,true,146);
      const storm = fract(t/8.7);
      if (storm < .057) {
        c.globalAlpha = sin(PI*storm/.057)*.68;
        lightning(c,t,329,-4,38,219,"#b4d8ff");
        light(c,357,84,190,"#92c4fd",.26);
      }
      break;
    }
    case "server-pve":
      plume(c,t,498,315,69,121,63,"#e8faff",.22);
      flurry(c,t*.8,720,480,false,94);
      break;
    case "server-pvp_pve":
      plume(c,t,380,440,160,285,72,"#b6c0bb",.34);
      for (let i=0;i<16;i++) {
        const f=fract(t*(.081+.062*random(i))+i*.573);
        leaf(c,760-582*f,random(i+17)*438+52*sin(t+i),i+t*2,3+random(i)*6,"#dba763");
      }
      break;
    case "server-pvp":
    case "server-deathmatch":
    case "server-community": {
      const arena=key==="server-deathmatch";
      const x=arena?503:372, y=arena?392:286;
      plume(c,t,x,y+120,137,350,91,arena?"#f9ab29":"#8295a7",.4);
      for (let i=0;i<47;i++) {
        const f=fract(t*(.28+.24*random(i+30))+random(i));
        c.globalAlpha=sin(PI*f);
        dot(c,x+random(i+18)*138+f*(random(i+11)-.57)*359,y+80-f*(152+random(i+29)*324),.7+random(i+19)*1.6,"#ffc06e");
      }
      c.globalAlpha=1;
      const shot=fract(t/4.7);
      if (shot<.14) {
        const p=shot/.14, hit=sin(p*PI);
        light(c,610,160,133,"#ff8d37",hit*.5);
        if (p<.53) {
          const sx=170+830*p;
          c.strokeStyle="#ffdd9b"; c.lineWidth=2; c.globalAlpha=sin(p*PI/.53);
          c.beginPath(); c.moveTo(sx-84,194-.055*(sx-84)); c.lineTo(sx,194-.055*sx); c.stroke();
        }
      }
      break;
    }
    case "glacier":
      water(c,t,0,302,383,320);
      plume(c,t,383,302,66,84,145,"#c5f1ff",.54);
      plume(c,t,261,122,57,105,120,"#7799b8",.66);
      blizzard(c,t);
      break;
    case "wildfire":
      water(c,t,1,333,415,-82);
      for(const [x,y,w,h] of [[146,146,92,108],[213,183,62,88],[275,210,71,92],[311,238,44,65]]) {
        plume(c,t*.82,x,y-31,w,h*2,76,"#35211f",.87);
        fire(c,t+x,x,y,w,h);
      }
      light(c,552,204,102,"#ff752f",.26+.11*sin(t));
      break;
    case "phantom":
      plume(c,t*.49,152,321,159,41,463,"#b687d9",.39);
      plume(c,t*.33,580,359,118,33,-539,"#ceb0ec",.36);
      birds(c,t); storm(c,t);
      break;
    case "aurora":
      water(c,t,3,311,284,216); curtains(c,t);
      break;
    case "nebula":
      for(let i=0;i<10;i++) {
        const f=fract(i*.66+t*.32);
        const x=685-329*f,y=12+random(i)*152+80*f;
        light(c,x,y,6,"#f0cafa",sin(f*PI));
      }
      break;
    case "sakhal":
      plume(c,t*.4,565,294,128,64,-330,"#dcc6eb",.39);
      light(c,174,225,85,"#ffac5b",.24+.14*sin(t*1.1));
      blizzard(c,t); break;
    case "livonia":
      water(c,t,6,372,539,-146); grove(c,t); break;
    case "cherno":
      water(c,t,7,315,395,-160);
      for(const [x,y] of [[407,57],[468,183],[513,223]]) light(c,x,y,44,"#ff8526",.45+.14*sin(t*5+x));
      rain(c,t); break;
    case "winter": case "frost": blizzard(c,t); break;
    case "chernarus": case "forest": grove(c,t); break;
    case "neon_city": case "storm": case "night_ops": storm(c,t); rain(c,t); break;
    case "island": case "military": birds(c,t); plume(c,t*.52,672,337,175,46,-578,"#b4ceca",.35); break;
    case "apocalypse": case "ember": case "gold":
      plume(c,t,552,437,131,370,115,"#594037",.72);
      fire(c,t,578,456,134,166); fire(c,t*1.13,149,470,109,126); break;
    default:
      for (const x of [85,502]) plume(c,t,x,430,173,396,92,key==="desert"?"#e9af62":key==="gas"||key==="toxic_zone"?"#b5ee39":"#bd93fb",.55);
  }
}

export function drawScene(c: Brush, key: string, t: number) {
  if (planetScenes.has(key)) {
    drawPlanet(c, key, t);
    if (key !== "nebula") return;
  }
  project(c, 720, 480, "cover");
  background(c,t,key);
}
