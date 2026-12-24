export type Brush = CanvasRenderingContext2D;
export const turn = 2 * Math.PI;
const { sin, cos, floor } = Math;
export const fract = (n: number) => n - floor(n);
export const random = (i: number) => fract(4358.73 * sin(44.1 * i + 1.53));
const loaded = new Map<string, HTMLImageElement>();
export function sprite(path: string) {
  let img = loaded.get(path);
  if (!img) {
    img = new Image();
    img.src = path;
    loaded.set(path, img);
  }
  return img.complete && img.naturalWidth ? img : null;
}

export function dot(c: Brush, x: number, y: number, r: number, colour: string) {
  c.beginPath();
  c.arc(x, y, r, 0, turn);
  c.fillStyle = colour;
  c.fill();
}

export function light(c: Brush, x: number, y: number, r: number, colour: string, alpha: number) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, colour);
  g.addColorStop(.42, colour + "66");
  g.addColorStop(1, colour + "00");
  c.save();
  c.globalAlpha *= alpha;
  c.globalCompositeOperation = "lighter";
  c.fillStyle = g;
  c.fillRect(x-r,y-r,2*r,2*r);
  c.restore();
}

// Cache a turbulent density field for the billows. Different-scale eddies roll
// independently, expand as they cool, and blow away from the heat source.
const clouds = new Map<string, HTMLCanvasElement>();
function noise(x: number, y: number) {
  const a = floor(x) + 73*floor(y), u = fract(x), v = fract(y);
  const i = u*u*(3-2*u), j = v*v*(3-2*v);
  return (random(a)*(1-i)+random(a+1)*i)*(1-j)+(random(a+73)*(1-i)+random(a+74)*i)*j;
}
function puff(rgb: string) {
  const cached = clouds.get(rgb);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext("2d")!;
  const field = ctx.createImageData(96,96);
  const tint = Number.parseInt(rgb.slice(1),16);
  for (let y=0;y<96;y++) for (let x=0;x<96;x++) {
    const at = (y*96+x)*4;
    const n = noise(x/27,y/27)*.55+noise(x/12,y/12)*.27+noise(x/5,y/5)*.13+noise(x/2,y/2)*.05;
    const fade = 1 - Math.hypot(x-48,y-48)/48;
    const l = (.53+n*.82)*(1.18-y*.004);
    field.data[at] = (tint>>16)*l;
    field.data[at+1] = ((tint>>8)&255)*l;
    field.data[at+2] = (tint&255)*l;
    field.data[at+3] = Math.max(0, fade)*Math.max(0,n-.22)*890;
  }
  ctx.putImageData(field,0,0);
  clouds.set(rgb,canvas);
  return canvas;
}
export function plume(c: Brush,t: number,x: number,y: number,w: number,h: number,wind: number,colour: string,alpha: number) {
  const img = puff(colour);
  for (let i=0;i<13;i++) {
    const f = fract(i*.379 + t*(.17+random(i)*.11));
    const r = w*(.21+f*.81);
    c.save();
    c.globalAlpha *= alpha*sin(Math.PI*f);
    c.translate(x + wind*f + sin(i*7+t+f*4)*r*.34, y-f*h);
    c.rotate(i+(i%2?1:-1)*f*2.8);
    c.drawImage(img,-r,-r,r*2,r*2);
    c.restore();
  }
}

// Periodic, wind-driven turbulence. Small shared thermal maps are baked on
// demand, then reused by every flame at that phase, including thumbnails.
const thermal = new Map<number, HTMLCanvasElement>();
function flameMap(index: number, violet: boolean) {
  const key = index + (violet ? 64 : 0);
  const cached = thermal.get(key);
  if (cached) return cached;
  const map = document.createElement("canvas");
  map.width=56; map.height=80;
  const c = map.getContext("2d")!;
  const pixels = c.createImageData(56,80);
  const time = index/64;
  for (let y=0;y<80;y++) for (let x=0;x<56;x++) {
    const rise = 1-y/80;
    const u = x/56 - .5 - .17*rise*rise;
    const v = rise - time*3;
    const drift = sin(v*5+u*3+time*(15-2*turn))*.066*rise;
    const p = u+drift;
    const a = noise(p*7+21, 13+v*3);
    const b = noise(p*17+4+a*1.9, 12+v*6);
    const d = noise(p*36+5+b*2, 21+v*14);
    const f = noise(p*7+21, 13+(v+3)*3);
    const g = noise(p*17+4+f*1.9, 12+(v+3)*6);
    const j = noise(p*36+5+g*2, 21+(v+3)*14);
    const wind = (a*.52+b*.34+d*.14)*(1-time) + (f*.52+g*.34+j*.14)*time;
    const heat = Math.max(0,1.9*(wind+.21-rise*.72-3.55*p*p));
    const at = (y*56+x)*4;
    pixels.data[at]=violet?220*heat:640*heat;
    pixels.data[at+1]=violet?100*heat*heat:220*heat*heat;
    pixels.data[at+2]=violet?570*heat:66*heat*heat*heat;
    pixels.data[at+3]=540*heat*Math.min(1,(79-y)/14,y/9,x/6,(55-x)/6);
  }
  c.putImageData(pixels,0,0);
  thermal.set(key,map);
  return map;
}

export function fire(c: Brush,t: number,x: number,y: number,w: number,h: number,violet=false) {
  c.save();
  c.translate(x,y);
  c.scale(w,h);
  c.globalCompositeOperation = "lighter";
  light(c,0,-.25,.86,violet?"#8831ff":"#ff560c",.44+.1*sin(t*11));
  c.drawImage(flameMap(floor(t*24)%64,violet),-.58,-1.1,1.16,1.21);
  for(let i=1;i<18;i++) {
    const f=fract(t*(.39+.32*random(i))+i*.267);
    c.globalAlpha=sin(f*Math.PI);
    c.fillStyle=violet?"#ce8cff":"#ffbf66";
    c.fillRect(random(i)-.5+f*(.27+.24*cos(t*3+i)), -1.64*f,.014,.04);
  }
  c.restore();
}

export function flurry(c: Brush,t: number,w: number,h: number,rain: boolean,count: number) {
  c.save();
  c.strokeStyle=rain?"#d3ecff":"#effcff";
  c.lineCap="round";
  for (let i=0;i<count;i++) {
    const depth=random(i), cycle=t*(rain?1.2+depth:.14+.35*depth);
    const y=(h+24)*fract(i*.618+cycle)-12;
    const x=w*fract(random(i+237)-cycle*.34+.023*sin(t*1.68+i));
    const length=rain?9+depth*17:1+depth*3;
    c.globalAlpha=(rain?.15:.38)+depth*.45;
    c.lineWidth=rain?.45+depth:.8+depth*2.4;
    c.beginPath(); c.moveTo(x,y); c.lineTo(x-length*.44,y+length); c.stroke();
  }
  c.restore();
}

export function leaf(c: Brush,x: number,y: number,angle: number,r: number,hue: string) {
  c.save();
  c.translate(x,y);
  c.rotate(angle);
  c.scale(r,.4*r*(.7+.3*cos(angle*3)));
  c.fillStyle=hue;
  c.beginPath(); c.moveTo(-1,0); c.quadraticCurveTo(-.4,-1.8,1,0); c.quadraticCurveTo(.1,1.1,-1,0); c.fill();
  c.fillStyle="#1d180672"; c.fill();
  c.beginPath(); c.moveTo(-1,0); c.quadraticCurveTo(.1,.8,1,0); c.fillStyle=hue; c.fill();
  c.restore();
}
export function lightning(c: Brush,t: number,x: number,y: number,dx: number,dy: number,hue: string) {
  const seed=floor(t*9);
  c.save();
  c.shadowColor=hue; c.shadowBlur=6;
  c.strokeStyle=hue; c.lineWidth=1.7;
  c.beginPath(); c.moveTo(x,y);
  for (let i=1;i<=22;i++) {
    const f=i/22, d=(random(seed*38+i)-.5)*.13*sin(f*Math.PI);
    const a=x+dx*f+dy*d,b=y+dy*f-dx*d;
    c.lineTo(a,b);
    if (i%6===3) {
      const sign=i%4===1?1:-1;
      c.lineTo(a+dx*.023+dy*.03*sign,b+dy*.023-dx*.03*sign);
      c.lineTo(a+dx*.08+dy*.048*sign,b+dy*.08-dx*.048*sign);
      c.moveTo(a,b);
    }
  }
  c.stroke(); c.lineWidth=.65; c.strokeStyle="#fff"; c.stroke();
  c.restore();
}
