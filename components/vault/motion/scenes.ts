import { type Brush, dot, fire, flurry, fract, leaf, light, lightning, plume, random, sprite, turn } from "./effects";

const { sin, cos, PI } = Math;
const locations = ["glacier", "wildfire", "phantom", "aurora", "nebula", "sakhal", "livonia", "cherno"];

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

function debris(c: Brush,t: number,x: number,y: number,r: number) {
  // Lit sphere with rotating cloud bands and two independently orbiting moons.
  const sun=c.createRadialGradient(x-r*.6,y-r*.52,r*.08,x-r*.35,y-r*.43,r*1.25);
  sun.addColorStop(0,"#fff4db"); sun.addColorStop(.26,"#eb98da"); sun.addColorStop(.66,"#714482"); sun.addColorStop(.88,"#211a48"); sun.addColorStop(1,"#080d20");
  light(c,x,y,r*1.5,"#ac5aff",.58);
  c.save(); c.translate(x,y); c.rotate(-.32);
  c.strokeStyle="#f7beec99"; c.lineWidth=r*.1;
  c.beginPath(); c.ellipse(0,0,1.74*r,.33*r,0,PI,turn); c.stroke();
  c.restore();
  c.save(); c.fillStyle=sun; c.beginPath(); c.arc(x,y,r,0,turn); c.fill(); c.clip();
  c.translate(x,y); c.rotate(-.32); c.scale(r,r);
  for(let i=0;i<45;i++) {
    const a=random(i)*turn+t*.54, v=random(i+45)*1.94-.97;
    if(cos(a)<0) continue;
    c.fillStyle=i%2?"#250d2d44":"#ffd4ef55";
    c.beginPath(); c.ellipse(Math.sqrt(1-v*v)*sin(a),v,(.24+.22*sin(i))*cos(a),.008+random(i)*.047,0,0,turn); c.fill();
  }
  c.restore();
  c.save(); c.translate(x,y); c.rotate(-.32);
  c.strokeStyle="#ffe1dbbc"; c.lineWidth=r*.075;
  c.beginPath(); c.ellipse(0,0,1.74*r,.33*r,0,0,PI); c.stroke();
  for(let i=0;i<24;i++) {
    const a=t*(.4+random(i)*.65)+i*4;
    if(sin(a)<0 && Math.abs(cos(a))<.55) continue;
    const size=i<2?.118:.03;
    const u=r*(1.82+random(i)*.48)*cos(a), v=r*.45*sin(a);
    dot(c,u,v,r*size,"#785576"); dot(c,u,v-r*size*.28,r*size*.72,"#ffd8ed");
  }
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
      debris(c,t,529+13*sin(t*.32),137+17*cos(t*.32),39);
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
    case "portal": {
      // The chamber print is portrait and centre-cropped. Keep the orbit
      // inside the opening and preserve round geometry across aspect ratios.
      const ratio = c.canvas.width / c.canvas.height;
      c.translate(360,220);
      const zoom = Math.min(1, 1.5 * ratio);
      c.scale(zoom/(1.5*ratio),zoom);
      debris(c,t,95*cos(.63*t),42*sin(.63*t),28);
      break;
    }
    case "signal": case "space": debris(c,t,480+46*sin(t*.25),155+23*cos(t*.25),63); break;
    case "apocalypse": case "ember": case "gold":
      plume(c,t,552,437,131,370,115,"#594037",.72);
      fire(c,t,578,456,134,166); fire(c,t*1.13,149,470,109,126); break;
    default:
      for (const x of [85,502]) plume(c,t,x,430,173,396,92,key==="desert"?"#e9af62":key==="gas"||key==="toxic_zone"?"#b5ee39":"#bd93fb",.55);
  }
}

export function drawScene(c: Brush, key: string, t: number) {
  const {width:w,height:h}=c.canvas;
  const scale=Math.max(w/720,h/480);
  if (locations.includes(key)) {
    c.translate((w-720*scale)/2,(h-480*scale)/2);
    c.scale(scale,scale);
  } else c.scale(w/720,h/480);
  background(c,t,key);
}
