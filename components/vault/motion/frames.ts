import { type Brush, dot, fire, flurry, fract, leaf, light, lightning, plume, random, sprite, turn } from "./effects";

// Server frames and Vault editions share these designs in forged.webp.
export const frameTiles = {
  premium:14, platinum:7, diamond:8, emerald:5, gold:15, silver:4, bronze:6,
  legendary:13, neon:9, toxic:1, fire:10, ice:0, space:11, seasonal:12,
};
const { sin, cos } = Math;

function gear(c: Brush, t: number, x: number, y: number, r: number, metal: string) {
  c.save();
  c.translate(x,y);
  c.rotate(t);
  c.scale(r,r);
  c.strokeStyle="#100b0c";
  c.lineWidth=.13;
  c.beginPath();
  for(let i=0;i<48;i++) {
    const a=i*turn/48, d=i%4<2?.82:1;
    c.lineTo(d*cos(a),d*sin(a));
  }
  c.closePath(); c.fillStyle=metal; c.stroke(); c.fill();
  dot(c,0,0,.68,"#171620");
  c.strokeStyle=metal; c.lineWidth=.11;
  for(let i=0;i<6;i++) {
    c.beginPath(); c.moveTo(0,0); c.lineTo(.72,0); c.stroke(); c.rotate(turn/6);
  }
  dot(c,0,0,.32,"#181622"); dot(c,0,0,.22,metal);
  dot(c,-.05,-.07,.085,"#fff3d8");
  c.restore();
}

// Project a rotating octagonal cut with separately lit crown and pavilion facets.
function jewel(c: Brush,t: number,x: number,y: number,r: number,hue: string) {
  light(c,x,y,r*1.8,hue,.46);
  c.save(); c.translate(x,y); c.scale(r,r);
  for(let i=0;i<8;i++) {
    const a=t+i*turn/8,b=a+turn/8;
    if (sin(b)<=sin(a)) continue;
    const l=sin(a),m=sin(b),u=cos(a)*.27,v=cos(b)*.27;
    c.fillStyle=hue;
    c.beginPath(); c.moveTo(0,-1.15); c.lineTo(l,u); c.lineTo(0,1.13); c.lineTo(m,v); c.closePath(); c.fill();
    c.fillStyle="rgba(255,255,255,"+(.45+.44*sin(2*a+1.2))+")";
    c.beginPath(); c.moveTo(0,-1.15); c.lineTo(l,u); c.lineTo(m,v); c.fill();
    c.fillStyle="rgba(0,10,37,"+(.44+.38*cos(2*a+.6))+")";
    c.beginPath(); c.moveTo(0,1.13); c.lineTo(l,u); c.lineTo(m,v); c.fill();
  }
  c.restore();
}

// Two Meshy Desktop DZN Ultra Relics, baked from the GLBs under a fixed key
// light. Play the 40 sampled angles forwards/back with easing at the extremes.
function relic(c: Brush, t: number, mask: boolean, y: number, size: number) {
  const img=sprite(mask?"/vault/motion/deadair.webp":"/vault/motion/truebearing.webp");
  if(!img) return;
  const i=Math.round(19.5*(1+sin(t*1.18)));
  const s=img.naturalWidth/8;
  light(c,180,y,size*.78,mask?"#c2ff22":"#6dbbff",.51);
  const metal = c.createRadialGradient(180,y,0,180,y,size*.47);
  metal.addColorStop(0,"#050914");
  metal.addColorStop(.76,"#141c25");
  metal.addColorStop(.87, mask ? "#98a032" : "#8496ad");
  metal.addColorStop(.96,"#171d22");
  metal.addColorStop(1,"#171d2200");
  c.fillStyle=metal;
  c.fillRect(180-size/2,y-size/2,size,size);
  c.drawImage(img,i%8*s,Math.floor(i/8)*s,s,s,180-size/2,y-size/2,size,size);
}

function bubbles(c: Brush,t: number,x: number) {
  c.save();
  c.beginPath(); c.rect(x-15,128,30,71); c.clip();
  for(let i=0;i<14;i++) {
    const age=fract(t*(.38+random(i)*.5)+i*.614);
    const px=x-10+21*random(i)+sin(t*5+i)*2,py=202-age*85,r=1+3*age;
    dot(c,px,py,r,"#284b09bb");
    dot(c,px+.5,py-1,r*.77,"#eeff69");
    dot(c,px-1,py-2,r*.34,"#ffffff");
  }
  c.restore();
}

function arc(c: Brush,t: number,x: number,y: number,dy: number,colour: string) {
  c.save(); c.globalAlpha=.48+.32*cos(4*t);
  lightning(c,t,x,y,0,dy,colour); c.restore();
}

function wing(c: Brush,t: number,x: number,y: number,length: number,colour: string) {
  c.save(); c.translate(x,y); c.scale(Math.sign(length),1); c.rotate(.16*sin(2*t)-.33);
  for(let i=0;i<8;i++) {
    c.rotate(.11);
    c.beginPath(); c.moveTo(0,0);
    const tip=Math.abs(length)*(1-.071*i);
    c.quadraticCurveTo(.56*tip,-7,tip,-20+3*i+4*sin(t*2+.3*i));
    c.quadraticCurveTo(tip*.6,5,0,0);
    c.fillStyle=colour; c.fill(); c.strokeStyle="#4e251e"; c.lineWidth=.8; c.stroke();
    c.fillStyle="#ffdb8055"; c.fill();
  }
  c.restore();
}

function frost(c: Brush,t: number) {
  for(let i=0;i<5;i++) {
    const f=fract(t*(.42+.24*random(i))+i*.44),x=32+random(i)*87;
    const y=49+random(i)*23+f*f*f*258;
    c.fillStyle="#ddf6ff";
    c.beginPath(); c.ellipse(x,y,1.6,2+5*f,0,0,turn); c.fill();
    light(c,x,y,8,"#66bbff",.53);
  }
}

function rail(c: Brush,t: number,id: number) {
  switch(id) {
    case 0: frost(c,t); break;
    case 1:
      bubbles(c,t,44);
      plume(c,t,64,297,26,81,24,"#b8ef22",.55); break;
    case 2: {
      const beat=Math.pow(Math.max(0,sin(t*5)),8);
      light(c,54,51,44,"#ff3614",.28+.61*beat);
      // Small rotating rescue beacon behind the lens.
      c.save(); c.translate(56,51); c.rotate(.21*sin(t*5)); c.scale(.45+.33*cos(t*5),1);
      c.fillStyle="#fffacd"; c.fillRect(-21,-5,42,10); c.restore();
      plume(c,t,27,291,30,79,41,"#f7c4ad",.42); break;
    }
    case 3: case 10:
      fire(c,t,58,300,id===3?48:71,id===3?74:112);
      fire(c,t+3,39,83,39,54);
      plume(c,t,54,256,37,134,-6,"#aa6645",.38); break;
    case 4: case 6: {
      const steel=id===4?"#bfccdd":"#ca9164";
      gear(c,t,54,48,23,steel); gear(c,-t*1.5,81,71,15,steel);
      gear(c,-t,51,309,19,steel);
      const lift=10*sin(t*2.2);
      c.fillStyle="#131721"; c.fillRect(35,133+lift,22,50);
      const g=c.createLinearGradient(35,0,57,0);
      g.addColorStop(0,"#121115"); g.addColorStop(.36,steel); g.addColorStop(.58,"#fcfaff"); g.addColorStop(1,"#241e24");
      c.fillStyle=g; c.fillRect(35,139+lift,22,38);
      plume(c,t*1.75,58,178,28,58,36,"#acb5c2",.5); break;
    }
    case 5: case 12:
      for(let i=0;i<9;i++) {
        const a=i*.63+.3*sin(2*t+i);
        leaf(c,47+9*sin(i*17),47+32*i,a,15,id===5?"#92ba28":"#58904a");
      }
      if (id===5) {
        jewel(c,t,43,299,18,"#20ff9a");
        for(let i=0;i<5;i++) {
          const f=fract(i*.3+t*.16);
          leaf(c,80+24*cos(f*9+i),f*360,t*2+i,8,"#bdcf45");
        }
      } else frost(c,t);
      break;
    case 7:
      arc(c,t,49,83,116,"#55aaff");
      for(let i=0;i<6;i++) {
        c.beginPath(); c.moveTo(66,207);
        c.quadraticCurveTo(50,239,48+i*5+11*sin(t*2+i*.21),281+sin(i)*5);
        c.strokeStyle=i%2?"#324483":"#718dd7"; c.lineWidth=3; c.stroke();
      }
      light(c,65,208,20,"#ffd579",.52); break;
    case 8:
      jewel(c,t,51,79,21,"#53eeff"); jewel(c,-t,54,289,18,"#8ffbff");
      for(let i=0;i<3;i++) jewel(c,t+i,37+13*sin(t+i*2),136+i*38+6*cos(t+i),10,"#60ddff");
      break;
    case 9:
      arc(c,t,48,70,218,"#ff61c9");
      gear(c,-t*2,55,289,16,"#ff69d2"); gear(c,t*2,55,69,16,"#49d9eb"); break;
    case 11:
      gear(c,t,47,279,23,"#d4a153");
      for(let i=0;i<3;i++){
        const a=t*(1+i*.3)+i;
        const x=52+cos(a)*22,y=117+49*i+sin(a)*28;
        light(c,x,y,19,"#b373ff",.64); dot(c,x,y,7,"#b28852"); dot(c,x-2,y-2,3,"#fff5cb");
      }
      break;
    case 13:
      fire(c,t,54,288,51,84,true); jewel(c,t,57,82,19,"#c34bff");
      arc(c,t,47,202,74,"#d67cff"); break;
    case 14:
      jewel(c,t,45,82,16,"#ff8134"); jewel(c,-t,47,283,18,"#ffad24");
      for(let i=0;i<4;i++) {
        c.beginPath(); c.moveTo(45+i*5,92);
        c.bezierCurveTo(54+i*5,138,20+i*5+14*sin(t*2+.4*i),153,24+i*5,202);
        c.strokeStyle=i===3?"#ecb949":"#a32031"; c.lineWidth=i===3?3:6; c.stroke();
      }
      break;
    case 15:
      wing(c,t,170,300,-104,"#edb340");
      for(let i=0;i<9;i++) leaf(c,44+sin(i)*6,77+i*23,-.68+.32*sin(t*2+i*.6),15,"#f5be58");
  }
}

export function drawFrame(c: Brush,key: string | number,t: number) {
  const id=typeof key==="number"?key:frameTiles[key as keyof typeof frameTiles];
  if(typeof id!=="number") return;
  c.scale(c.canvas.width/360,c.canvas.height/360);
  for(let i=0;i<2;i++) {
    c.save();
    if(i) { c.translate(360,0); c.scale(-1,1); }
    rail(c,t+i*.74,id); c.restore();
  }
  if(id===12 || id===0) {
    c.save(); c.beginPath(); c.rect(0,0,360,360); c.rect(83,77,194,202); c.clip("evenodd");
    flurry(c,t,360,360,false,53); c.restore();
  }
  if(id===0 || id===1) relic(c,t,id===1,id===1?302:300,id===1?85:77);
  if(id===5 || id===8) jewel(c,t*1.26,180,43,id===5?22:31,id===5?"#30ff9a":"#5defff");
  if(id===2) {
    const pulse=.5+.48*sin(t*5);
    light(c,180,292,44,"#ff2828",pulse);
    c.save(); c.translate(180,292); c.scale(1+pulse*.12,1+pulse*.12);
    c.fillStyle="#fff9e0"; c.fillRect(-8,-23,16,46); c.fillRect(-23,-8,46,16); c.restore();
  }
  if(id===11) {
    for(const y of [48,288]){
      dot(c,180,y,26,"#342477");
      light(c,169,y-11,23,"#6cbdff",.84);
      c.save(); c.translate(180,y); c.rotate(.76*sin(t));
      c.strokeStyle="#fcce7c"; c.lineWidth=4;
      c.beginPath(); c.ellipse(0,0,39,11,0,0,turn); c.stroke();
      dot(c,39*cos(t*2),11*sin(t*2),6,"#ffe097"); c.restore();
    }
  }
  if(id===13){ wing(c,t,162,57,-69,"#962dc7"); wing(c,t,198,57,69,"#962dc7"); }
}
