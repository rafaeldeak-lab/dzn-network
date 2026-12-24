import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { weaponModels, type WeaponModel } from "@/lib/weapon-models";

// Unit-width, left-facing cosmetic props. A shared silhouette space also drives the card atlas.
export function sculptWeapon(id: WeaponModel, tone: string) {
  const root = new T.Group();
  root.name = id;
  const colors = {
    steel: "#566876", dark: "#1c2532", edge: "#bfccd4", brass: "#b17745",
    paint: new T.Color(tone).multiplyScalar(0.54), neon: tone, rubber: "#101721",
  };
  type Finish = keyof typeof colors;
  const layers = new Map<Finish, T.BufferGeometry[]>();
  function part(g: T.BufferGeometry, finish: Finish, x: number, y: number, z: number, angle = 0) {
    const geo = g.index ? g.toNonIndexed() : g;
    geo.rotateZ(angle).translate(x, y, z);
    if (!layers.has(finish)) layers.set(finish, []);
    layers.get(finish)!.push(geo);
  }
  function panel(color: Finish, d: number, points: number[], z = 0) {
    const shape = new T.Shape();
    for (let i = 0; i < points.length; i += 2) {
      if (i) shape.lineTo(points[i], points[i+1]);
      else shape.moveTo(points[i], points[i+1]);
    }
    shape.closePath();
    const bevel = Math.min(2, d / 3);
    part(new T.ExtrudeGeometry(shape, { depth: d, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1 }), color, 0, 0, z-d/2);
  }
  function bar(color: Finish, x: number, y: number, w: number, h: number, d: number, z = 0, tilt = 0) {
    part(new T.BoxGeometry(w, h, d), color, x, y, z, tilt);
  }
  function disc(color: Finish, x: number, y: number, r: number, depth: number, z = 0) {
    part(new T.CylinderGeometry(r, r, depth, 24).rotateX(Math.PI/2), color, x, y, z);
  }
  function pipe(color: Finish, x: number, y: number, r: number, length: number, z = 0) {
    part(new T.CylinderGeometry(r, r, length, 18).rotateZ(Math.PI/2), color, x, y, z);
  }
  function cable(points: number[][], radius: number, color: Finish) {
    const curve = new T.CatmullRomCurve3(points.map(([x,y,z]) => new T.Vector3(x,y,z)));
    part(new T.TubeGeometry(curve, 24, radius, 6), color, 0, 0, 0);
  }
  function hub(x: number, y: number, radius: number, depth: number) {
    disc("dark",x,y,radius,depth);
    disc("edge",x,y,radius*.83,depth+3);
    disc("paint",x,y,radius*.74,depth+5);
    disc("rubber",x,y,radius*.56,depth+8);
    disc("neon",x,y,radius*.26,depth+10);
    for (let i=0;i<6;i++) disc("brass",x+Math.cos(i*1.047)*radius*.65,y+Math.sin(i*1.047)*radius*.65,3,depth+8);
  }
  function stripes(x: number, y: number, z: number, n: number, tilt = 0.28) {
    for (let i=0;i<n;i++) bar(i % 4 ? "rubber" : "neon",x+i*15,y,8,29,z,0,tilt);
  }
  const melee = Object.hasOwn(weaponModels.rescue,id);
  const bow = Object.hasOwn(weaponModels.quarantine,id);
  const heavy = Object.hasOwn(weaponModels.ashfall,id);
  if (melee) {
    const short = id === "butcher";
    const start = short ? -66 : -395;
    pipe("steel",(start+478)/2,0,26,478-start);
    pipe("brass",445,0,36,95);
    for (let x=130;x<440;x+=18) pipe(x%54===4 ? "dark":"rubber",x,0,38,16);
    for (const x of [110,124,448,470]) pipe(x===124?"neon":"paint",x,0,42,10);
    bar("paint",start/2+50,0,100-start,30,54);
    if (id === "breaker") {
      panel("dark",126,[-460,-152,-259,-152,-228,-94,-228,98,-264,148,-445,148,-474,108,-474,-98]);
      for (const side of [-1,1]) {
        bar("steel",-350,side*151,223,42,155);
        bar("paint",-350,side*123,192,14,147);
        for(let x=-441;x<-246;x+=26) bar("edge",x,side*176,18,10,150);
      }
      stripes(-424,-88,133,11);
      hub(-348,10,69,132);
    } else if (id === "raven") {
      panel("edge",16,[-484,-220,-425,-77,-424,106,-466,216,-350,193,-194,227,-286,75,-293,-42,-192,-210,-335,-178]);
      panel("dark",46,[-461,-192,-399,-64,-403,127,-428,186,-257,178,-313,67,-310,-59,-245,-177,-369,-151]);
      for (const s of [-1,1]) panel("paint",50,[-397,72*s,-353,143*s,-290,160*s,-325,71*s]);
      hub(-355,0,61,72);
    } else if (id === "glacier") {
      panel("steel",34,[-445,-115,-381,-2,-399,134,-303,227,-173,272,-319,150,-313,-13,-220,-74,-277,-136]);
      panel("paint",46,[-417,-100,-366,12,-372,139,-296,207,-332,122,-328,-21,-254,-80,-285,-101]);
      bar("edge",-325,-128,221,24,68,0,-.12);
      hub(-348,2,52,65);
      cable([[-340,22,0],[-92,76,0],[87,20,0]],7,"brass");
    } else {
      panel("edge",22,[-494,89,52,89,49,-113,-132,-166,-405,-153,-490,-78]);
      panel("steel",30,[-488,88,41,88,38,-93,-169,-103,-430,-80,-483,-51]);
      panel("paint",39,[-485,87,43,87,32,29,-322,7,-487,-39]);
      stripes(-329,55,47,18,-.38);
      hub(-420,23,32,45);
      bar("dark",67,0,56,153,66,0,-.09);
    }
    for (let i=0;i<3;i++) pipe("dark",36+i*18,0,32,9);
  } else {
    const compact = id === "kestrel" || id === "wraith" || id === "widow";
    const drum = id === "bison" || id === "vortex";
    const long = id === "sentinel" || id === "lancer";
    const top = heavy ? 138 : bow ? 76 : 83;
    const center = top - 56;
    // Slotted spine, inset contrasting armour and a luminous charge gauge.
    panel("dark",74,[-246,top-35,-198,top-7,166,top-7,218,center,182,center-48,85,center-86,-114,center-65,-220,center-18]);
    bar("steel",4,top-7,342,13,56);
    for (let i=0;i<22;i++) bar("rubber",-148+i*14,top-2,9,9,63);
    panel("paint",80,[-211,top-26,-164,top-16,132,top-16,174,center,107,center-23,-124,center-25]);
    bar("rubber",-54,center+6,186,24,86);
    bar("neon",-73,center+6,131,6,88);
    stripes(47,center+6,87,6);
    for (const x of [-174,-151,149]) disc("edge",x,center+5,4,86);
    panel("rubber",51,[71,center-46,145,center-31,196,center-178,120,center-187]);
    for(let i=0;i<6;i++) bar("steel",123+i*5,center-86-i*15,57,5,54,0,.11);
    cable([[-34,center-45,0],[4,center-112,0],[117,center-104,0]],6,"brass");
    if (compact) {
      bar("steel",264,center,199,30,49);
      bar("rubber",350,center-34,31,113,59);
      stripes(208,center,54,7);
    } else if (long || bow) {
      panel("steel",52,[143,center+30,465,center+16,478,center-118,408,center-99,318,center-31,173,center-29]);
      panel("paint",56,[246,center+25,448,center+22,449,center-14,215,center-8]);
      bar("rubber",478,center-53,29,152,74,0,.08);
      stripes(324,center+3,60,7);
    } else {
      bar("steel",316,center+5,314,28,46);
      bar("steel",319,center-57,309,21,40,0,-.32);
      bar("rubber",459,center-46,51,152,72,0,.12);
      bar("paint",337,center+17,145,27,53);
      bar("neon",337,center+18,113,5,55);
    }
    if (drum) hub(-104,center-132,id==="bison"?105:81,104);
    else if (!bow) {
      const x = compact ? 235 : -96;
      const h = long ? 82 : compact ? 156 : 133;
      if (compact) bar("steel",235,center-31,99,58,48);
      else bar("dark",x,center-33,94,52,50);
      bar("dark",x,center-45-h/2,90,h,52,0,compact?.17:-.24);
      panel("steel",57,[x-36,center-48,x+31,center-48,x+20,center-h-24,x-39,center-h-24]);
      stripes(x-27,center-82,62,4);
    }
    if (bow) {
      bar("steel",-321,center+17,318,37,52);
      bar("neon",-339,center+30,271,4,55);
      const wide = id==="mantis" || id==="osprey";
      for(const s of [-1,1]) {
        const end = wide ? 372 : 233;
        const x = id==="mantis" ? -475 : id==="widow" ? -110 : -228;
        const y = center + (id==="widow" ? 55 : -11);
        const forks = id==="trident" || id==="mantis" ? [-34,34] : [0];
        for(const t of forks) {
          cable([[-362,center+t,0],[-418,center+t,s*122],[x,y+t,end*s]],14,"dark");
          cable([[-362,center+t+12,0],[-418,center+t+12,s*122],[x,y+t+12,end*s]],5,"paint");
          cable([[x,y+t,end*s],[2,center+t+19,0]],2,"neon");
        }
        if(id!=="osprey") {
          pipe("brass",-330,center-26,16,280,78*s);
          pipe("paint",-450,center-26,22,68,78*s);
          bar("steel",-361,center-24,33,36,172);
        }
        if(forks.length>1) disc("brass",x,y,19,28,end*s);
        if(forks.length>1) bar("steel",x,y,18,83,21,end*s);
        const wheel = new T.Group();
        const r = wide ? 50 : 66;
        wheel.position.set(x,y,end*s);
        wheel.rotation.x = Math.PI/2;
        for (const [radius,c] of [[r,"steel"],[r*.78,"paint"],[r*.46,"dark"]] as const) {
          const m = new T.Mesh(new T.CylinderGeometry(radius,radius,16,24),new T.MeshStandardMaterial({color:colors[c]}));
          m.rotation.x = Math.PI/2;
          m.position.z = radius*.15;
          wheel.add(m);
        }
        root.add(wheel);
      }
      hub(-350,center,44,67);
      bar("paint",-191,center-86,46,144,42,0,.34);
    } else {
      const radius = heavy ? 28 : 16;
      const count = id==="furnace" ? 3 : id==="tundra" || id==="wraith" ? 2 : 1;
      for (let j=0;j<count;j++) {
        const y=center+6-j*(radius*2+5);
        pipe("steel",-334,y,radius,321);
        pipe("dark",-479,y,radius+7,37);
        pipe("paint",-457,y,radius+9,8);
        pipe("rubber",-497,y,radius-4,6);
      }
      if (id==="furnace" || id==="wraith" || id==="tundra") {
        bar("steel",-238,center-(count-1)*radius,54,count*(radius*2+8),59);
        bar("dark",-445,center-(count-1)*radius,19,count*(radius*2+10),radius*2+9);
      }
      if (id==="sentinel" || id==="wraith") {
        pipe("dark",-404,center+6,32,157);
        for(let i=0;i<10;i++) pipe(i===1?"neon":"steel",-478+i*15,center+6,34,6);
      } else if (id==="lancer" || id==="vortex") {
        pipe("neon",-350,center+6,24,206);
        for(let i=0;i<7;i++) pipe("dark",-434+i*28,center+6,49,16);
        for(const s of [-1,1]) bar("steel",-353,center+6+s*47,236,12,36);
      } else {
        bar("paint",-275,center-14,191,71,66);
        stripes(-349,center-15,72,10);
        if (compact || id==="furnace") bar("dark",-279,center-94,51,131,47,0,.25);
      }
      if (id==="tundra" || id==="bison") cable([[-296,center-38,0],[-220,center-159,0],[-110,center-93,0]],13,"brass");
      if (id==="sentinel") for (const s of [-1,1]) cable([[-243,center,0],[-286,-80,46*s],[-345,-165,94*s]],9,"steel");
      hub(156,center-11,24,85);
    }
  }
  // Batch by finish so the rig stays inexpensive on a mobile GPU.
  for (const [finish, geometries] of layers) {
    const mat = finish === "neon" ? new T.MeshBasicMaterial({ color:tone }) :
      new T.MeshStandardMaterial({ color:colors[finish], roughness:finish === "rubber" ? .91 : .49, metalness:.39 });
    if (mat instanceof T.MeshStandardMaterial) {
      // Wear follows the local surfaces when the player turns the model.
      mat.onBeforeCompile = shader => {
        shader.vertexShader = "varying vec3 armorPoint;\n" + shader.vertexShader.replace(
          "#include <begin_vertex>", "#include <begin_vertex>\n armorPoint = position;"
        );
        shader.fragmentShader = "varying vec3 armorPoint;\n" + shader.fragmentShader.replace(
          "#include <color_fragment>", `#include <color_fragment>
          vec3 cell = floor(armorPoint * vec3(.29, .63, .4));
          vec3 seed = fract(cell * vec3(.1031,.11369,.13787));
          seed += dot(seed, seed.yzx + 19.19);
          float grain = fract((seed.x + seed.y) * seed.z);
          float edge = 1.0 - max(max(abs(normalize(vNormal).x),abs(normalize(vNormal).y)),abs(normalize(vNormal).z));
          diffuseColor.rgb *= .79 + grain*.36;
          diffuseColor.rgb += vec3(.22, .24, .26) * (smoothstep(.975,1.0,grain) + edge*.7);
          `
        );
      };
    }
    root.add(new T.Mesh(mergeGeometries(geometries),mat));
  }
  root.scale.setScalar(.001);
  return root;
}
