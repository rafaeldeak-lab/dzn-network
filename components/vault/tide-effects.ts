import * as T from "three";
import { weaponSkin } from "@/lib/armoury";
import { applyLivery, charm } from "./weapon-livery";
import type { VaultCatalogItem } from "@/lib/vault";
import type { WeaponModel } from "@/lib/weapon-models";
import { cam, emitters, reactiveFinish, type Point } from "./reactive-finish";
import { gearStyle } from "./supply-art";

type Finish = Omit<NonNullable<ReturnType<typeof reactiveFinish>>, "core"> & { core: string; accent: string };
type Pulse = { time: T.Uniform<number>; charge: T.Uniform<number> };

const turbulence = `
float salt(vec2 p) {
  vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float field(vec2 p) {
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(salt(i),salt(i+vec2(1.,0.)),f.x),
             mix(salt(i+vec2(0.,1.)),salt(i+vec2(1.)),f.x),f.y);
}
float billow(vec2 p) {
  mat2 m=mat2(1.71,1.21,-1.21,1.71);
  return .56*field(p)+.28*field(m*p)+.16*field(m*m*p);
}
`;

// Shared object coordinates across the scanned base and the added armour plates.
// The pattern stays locked to the finish, including the reverse face and edges.
const surface = `
uniform vec3 core, accent;
uniform float time, charge, grade;
varying vec3 vForge;
${turbulence}
vec3 forgeLight(vec3 paintRGB, vec3 N, vec3 V) {
  vec3 p=vForge;
  float rim=pow(1.-abs(clamp(dot(N,V),-1.,1.)),3.);
  float sat=max(max(paintRGB.r,paintRGB.g),paintRGB.b)-min(min(paintRGB.r,paintRGB.g),paintRGB.b);
  float ink=smoothstep(.035,.35,sat);
  float flow, seam, heat;
  float signalLight=0.;
  #ifdef DZN_WEBBING
    // Let coloured thread catch the light without washing out the label or the lining.
    float gleam = pow(.5 + .5 * cos(atan(p.x, p.z) * 2. - time * 1.8), 9.);
    return accent * ink * grade * (.06 + .42 * gleam + .11 * charge);
  #endif
  #ifdef DZN_PLATE
    // Microcell armour. Ripples expand from the breastplate / visor.
    vec2 q=vec2(p.x+abs(p.z)*.37,p.y);
    #ifdef DZN_SUIT
      q*=3.6;
    #endif
    vec2 cell=vec2(1.,1.73205);
    vec2 a=mod(q*17.,cell)-.5*cell,b=mod(q*17.+.5*cell,cell)-.5*cell;
    vec2 h=abs(dot(a,a)<dot(b,b)?a:b);
    float d=max(h.x,dot(h,vec2(.5,.866025)));
    float w=clamp(fwidth(d),.015,.12);
    seam=smoothstep(.452-w,.5+w,d);
    flow=.5+.5*cos(length(p*vec3(.91,1.,.57))*22.-time*3.35);
    heat=pow(flow,5.)*(.16+.84*field(floor(q*18.)));
    seam*=.085+.86*pow(flow,4.);
    #ifdef DZN_SUIT
      seam*=.45;
      heat*=.5;
    #endif
    #ifdef DZN_VISOR
      float glass=(1.-smoothstep(.035,.135,abs(p.y)))*smoothstep(.16,.35,p.z);
      float focus=cos(time*2.3)*.22;
      signalLight=glass*(.08+.88*exp(-abs(p.x-focus)*21.));
      heat+=.46*glass;
    #elif defined(DZN_LENS)
      // Concentric reticle segments rotate in opposite directions on the housing.
      vec2 lens=p.zy;
      float angle=atan(lens.y,lens.x+.00001);
      float ring=length(lens);
      float outer=exp(-abs(ring-.132)*97.)*smoothstep(-.3,.15,cos(angle*4.+time*3.));
      float inner=exp(-abs(ring-.085)*135.)*smoothstep(-.1,.5,cos(angle*3.-time*5.));
      signalLight=smoothstep(.29,.44,abs(p.x))*(outer+inner)*1.6;
    #elif defined(DZN_VEST)
      // Staggered live capacitor banks follow both shoulder straps.
      vec2 bank=vec2(abs(p.x)-.265+.065*p.y,p.y-.27);
      float pad=1.-smoothstep(.025,.036,abs(bank.x));
      float led=1.-smoothstep(.22,.43,abs(fract(bank.y*29.)-.5));
      signalLight=pad*led*step(abs(bank.y),.124)*smoothstep(.025,.13,p.z)
        *(.21+1.7*pow(.5+.5*sin(floor(bank.y*29.)*.8-time*4.4),3.));
      heat+=.18*flow;
    #endif
  #else
    // Two scales of domain-warped thermal veins, modulated by the underlying paint.
    vec2 q=vec2(p.x+p.z*.59,p.y-p.z*.67);
    vec2 drift=vec2(time*.58,-time*.23);
    float f=billow(q*vec2(7.,13.)+drift);
    #ifdef DZN_FROST
      vec2 ice=vec2(q.x+q.y*.78,q.x-q.y*.78);
      float e=field(ice*15.+drift*.47)*.48+.52*fract(ice.x*9.+f*.32+time*.16);
    #elif defined(DZN_VENOM)
      float e=.5+.5*sin((q.y+f*.07)*116.+q.x*5.+time*1.85);
    #else
      float e=billow(q*vec2(12.,21.)+f*2.4-drift*.52);
    #endif
    float v=abs(e-.505);
    float w=clamp(fwidth(e),.009,.08);
    seam=1.-smoothstep(.006,.016+w,v);
    flow=.5+.5*cos(q.x*11.+time*3.4-f*4.);
    heat=pow(flow,3.)*(.3+f);
    #ifdef DZN_BLADE
      heat+=smoothstep(.15,.34,-p.x)*(.22+rim*.65);
    #endif
  #endif
  float energy=.18+charge*.61+heat;
  float lines=seam*(.17+energy*.77)+ink*(.11+heat*.57)+rim*(.18+heat*.62);
  vec3 hue=mix(core,accent,.18+.56*flow);
  #ifdef DZN_SUIT
    if(p.y>.35) return vec3(0.);
  #endif
  return grade*(hue*(lines*energy+.061*heat)+accent*.12*rim+vec3(.52,.68,.77)*pow(max(0.,lines*energy-.82),2.)*.21+
    (accent+.16)*signalLight*(.7+charge*.77));
}
`;

function infuse(root: T.Object3D, item: VaultCatalogItem, finish: Finish, pulse: Pulse) {
  const inverse = root.matrixWorld.clone().invert();
  let style = "";
  if (item.kind === "weapon") {
    if (finish.signature === "rescue") style = "#define DZN_BLADE";
    if (finish.signature === "whiteout") style = "#define DZN_FROST";
    if (finish.signature === "quarantine") style = "#define DZN_VENOM";
  } else {
    style = "#define DZN_PLATE\n";
    if (item.kind === "helmet" || root.name === "nightshift") style += "#define DZN_VISOR";
    else if (item.kind === "attachment") style += "#define DZN_LENS";
    if (item.kind === "armband") style += "#define DZN_WEBBING";
    if (item.kind === "vest") style += "#define DZN_VEST";
    if (item.kind === "character") style += "#define DZN_SUIT";
  }
  root.traverse((node) => {
    if (!(node instanceof T.Mesh) || !(node.material instanceof T.MeshStandardMaterial)) return;
    const material = node.material;
    const previous = material.onBeforeCompile;
    const key = material.customProgramCacheKey();
    const toPart = inverse.clone().multiply(node.matrixWorld);
    material.customProgramCacheKey = () => key + "-relic-v1-" + style;
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      Object.assign(shader.uniforms, pulse, {
        core: new T.Uniform(new T.Color(finish.core)),
        accent: new T.Uniform(new T.Color(finish.accent)),
        grade: new T.Uniform(finish.power),
        toPart: new T.Uniform(toPart),
      });
      shader.vertexShader =
        "uniform mat4 toPart; varying vec3 vForge;\n" +
        shader.vertexShader.replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nvForge=(toPart*vec4(position,1.)).xyz;",
        );
      shader.fragmentShader =
        style +
        "\n" +
        surface +
        shader.fragmentShader.replace(
          "#include <emissivemap_fragment>",
          "#include <emissivemap_fragment>\ntotalEmissiveRadiance+=forgeLight(diffuseColor.rgb,normal,normalize(vViewPosition));",
        );
    };
  });
}

// All added geometry is local to the item. Exclude light and particles from
// camera fitting, so neither a laser pulse nor a flying spark moves the camera.
function lightMesh(parent: T.Object3D, geometry: T.BufferGeometry, material: T.ShaderMaterial) {
  geometry.boundingBox = new T.Box3();
  const mesh = new T.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.name = "relic-light";
  parent.add(mesh);
}

const varying = `
uniform float time, charge;
uniform vec3 tint;
varying vec2 v;
varying float seed;
`;
function lightMaterial(pulse: Pulse, tone: string, vertex: string, fragment: string) {
  const material = new T.ShaderMaterial({
    uniforms: { ...pulse, tint: new T.Uniform(new T.Color(tone).convertLinearToSRGB()) },
    vertexShader: varying + vertex,
    // Transparent scenic canvases need a coverage value per pixel. A constant
    // additive alpha would leave black quads over the animated backdrop.
    fragmentShader:
      varying +
      fragment.replace("void main()", "void illuminate()") +
      `
      void main(){
        illuminate();
        vec3 energy=gl_FragColor.rgb*gl_FragColor.a;
        gl_FragColor=vec4(energy,max(max(energy.r,energy.g),energy.b));
      }`,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.OneFactor,
    blendDstAlpha: T.OneMinusSrcAlphaFactor,
  });
  material.forceSinglePass = true;
  return material;
}

type Sprite = [...Point, number, number];
function sprites(parent: T.Object3D, points: Sprite[], material: T.ShaderMaterial) {
  const g = new T.InstancedBufferGeometry();
  const quad = new T.PlaneGeometry();
  g.setIndex(quad.index);
  g.setAttribute("position", quad.getAttribute("position"));
  g.setAttribute("uv", quad.getAttribute("uv"));
  g.instanceCount = points.length;
  g.setAttribute("anchor", new T.InstancedBufferAttribute(new Float32Array(points.flatMap((p) => p.slice(0, 3))), 3));
  g.setAttribute(
    "sizeSeed",
    new T.InstancedBufferAttribute(
      new Float32Array(points.flatMap((p, i) => [p[3], p[4], (i * 0.618034 + 0.13) % 1])),
      3,
    ),
  );
  lightMesh(parent, g, material);
}
const spriteVertex = `
attribute vec3 anchor,sizeSeed;
void main() {
  seed=sizeSeed.z;
  v=uv;
  vec4 center=modelViewMatrix*vec4(anchor,1.);
  float scale=length(modelViewMatrix[0].xyz);
  vec2 offset=position.xy*sizeSeed.xy;
  /* motion */
  center.xy+=scale*offset;
  gl_Position=projectionMatrix*center;
}
`;

function lenses(parent: T.Object3D, pulse: Pulse, tone: string, points: Sprite[]) {
  sprites(
    parent,
    points,
    lightMaterial(
      pulse,
      tone,
      spriteVertex,
      `
    void main() {
      vec2 p=v*2.-1.;
      float r=length(p);
      float halo=pow(max(0.,1.-r),3.);
      float star=exp(-abs(p.y)*54.)*max(0.,1.-abs(p.x));
      float flare=.65+.55*charge+.12*sin(time*5.+seed*12.);
      gl_FragColor=vec4(tint*(halo*.95+star*.43)+vec3(exp(-r*r*200.)),flare);
    }`,
    ),
  );
}
// A camera-facing ribbon between two physical sockets. Perspective and depth
// are retained when the barrel points towards or away from the player.
function conduit(parent: T.Object3D, pulse: Pulse, tone: string, a: Point, b: Point, arc = false) {
  const mat = lightMaterial(
    pulse,
    tone,
    `
    uniform vec3 startPoint,endPoint;
    void main(){
      vec4 a=modelViewMatrix*vec4(startPoint,1.);
      vec4 b=modelViewMatrix*vec4(endPoint,1.);
      vec4 c=mix(a,b,uv.x);
      vec2 d=b.xy*a.z-a.xy*b.z;
      c.xy+=vec2(d.y,-d.x)/max(.0001,length(d))*position.y*.103*length(modelViewMatrix[0].xyz);
      gl_Position=projectionMatrix*c;
      v=uv; seed=0.;
    }`,
    `
    ${turbulence}
    void main(){
      float x=v.x;
      float packet=pow(.5+.5*cos(x*18.-time*10.),6.);
      float spread=sin(x*3.14159);
      float wave=(billow(vec2(x*10.-time*2.,time*3.))-.5)*spread;
      float y=v.y-.5;
      #ifdef ARC
        y-=wave*.86;
        float intensity=.55+.75*charge;
      #else
        float intensity=.36+.74*charge;
      #endif
      float r=abs(y)/(.78+charge*.32+packet*.33);
      float hot=1.-smoothstep(.007,.029+fwidth(y),r);
      float halo=exp(-r*15.);
      float coil=abs(y-.094*sin(x*42.-time*8.)*spread-wave*.58);
      float filament=exp(-coil*106.)*spread;
      float k=hot+halo*.8+filament*.59;
      #ifndef ARC
        intensity*=1.-smoothstep(.10+.5*charge,.46+.54*charge,x);
      #endif
      gl_FragColor=vec4(vec3(.86)*hot+tint*(k+.18*packet*halo),intensity);
    }`,
  );
  mat.uniforms.startPoint = new T.Uniform(new T.Vector3(...a));
  mat.uniforms.endPoint = new T.Uniform(new T.Vector3(...b));
  if (arc) mat.defines.ARC = 1;
  lightMesh(parent, new T.PlaneGeometry(1, 1), mat);
}

function ignite(parent: T.Object3D, pulse: Pulse, model?: WeaponModel, tone?: string) {
  // Contour samples follow the poll, bevel and cutting edge of each head.
  const edge =
    model === "nightfall" ? [[-47,1],[-41,-3],[-34,-5],[-26,-5],[-18,-5],[-10,-4],[-2,-4],[5,-3]] :
    model === "eclipse" ? [[-48,4],[-45,13],[-34,20],[-21,21],[-48,-5],[-41,-16],[-31,-20],[-19,-19]] : model === "breaker"
      ? [
          [-44, 15],
          [-36, 16],
          [-28, 15],
          [-46, 1],
          [-46, -12],
          [-36, -16],
          [-26, -14],
        ]
      : model === "butcher"
        ? [
            [-47, 8],
            [-36, 9],
            [-26, 9],
            [-14, 8],
            [-48, -9],
            [-36, -15],
            [-24, -16],
            [-12, -13],
          ]
        : model === "glacier"
          ? [
              [-36, 8],
              [-30, 16],
              [-21, 22],
              [-14, 24],
              [-46, -12],
              [-38, -9],
              [-34, -3],
            ]
          : [
              [-42, 8],
              [-39, 14],
              [-34, 19],
              [-43, -6],
              [-45, -17],
              [-37, -21],
              [-29, -21],
              [-21, -19],
              ...(model === "raven"
                ? [
                    [-24, 18],
                    [-16, 21],
                  ]
                : []),
            ];
  const width = model === "nightfall" ? 0.012 : model === "breaker" ? 0.076 : 0.031;
  const fire: Sprite[] = [],
    sparks: Sprite[] = [];
  for (const [i, [x, y]] of edge.entries()) {
    const s = (model === "nightfall" ? 0.088 : 0.18) + (0.5 + 0.5 * Math.sin(i * 16.1)) * 0.08;
    for (const side of [-1, 1]) {
      fire.push([x / 100, y / 100, width * side, s * 0.85, s * 1.46]);
      for (let j = 0; j < 3; j++) sparks.push([x / 100, y / 100, width * side, 0.009, 0.021]);
    }
  }
  sprites(
    parent,
    fire,
    lightMaterial(
      pulse,
      tone ?? "#ff6720",
      spriteVertex.replace(
        "/* motion */",
        `
    offset.y=(v.y-.18)*sizeSeed.y*(.72+.44*charge+.12*sin(time*5.+seed*31.));
    offset.x+=v.y*v.y*.035*sin(time*3.+seed*4.);
  `,
      ),
      `
    ${turbulence}
    void main(){
      vec2 p=vec2(v.x-.5,v.y);
      vec2 q=vec2(p.x*4.+seed*71.,p.y*3.8-time*2.9);
      float n=billow(q);
      float n2=billow(q*1.83+vec2(n*2.2,time*.61));
      float plume=abs(p.x+(n-.5)*(.24+.54*p.y));
      float fuel=.86-p.y*1.1-plume*1.98+(n2-.53)*.84+(n-.46)*.64;
      float mask=smoothstep(0.,.19,p.y)*(1.-smoothstep(.28,.5,abs(p.x)))*(1.-smoothstep(.79,1.,p.y));
      float flame=smoothstep(-.08,.44,fuel);
      vec3 red=mix(vec3(1.,.063,.004),tint,.12);
      vec3 col=mix(red,vec3(1.,.52,.025),smoothstep(.22,.68,fuel));
      col+=vec3(.38,.46,.19)*smoothstep(.47,.83,fuel);
      gl_FragColor=vec4(col,mask*(flame*.79+.076*smoothstep(-.3,.15,fuel))*(.76+.34*charge));
    }`,
    ),
  );
  sprites(
    parent,
    sparks,
    lightMaterial(
      pulse,
      "#ff7825",
      spriteVertex.replace(
        "/* motion */",
        `
    float age=fract(time*(.58+seed*.65)+seed*29.);
    offset*=sin(age*3.14159)*(.6+.6*charge);
    offset.x+=(seed-.5)*age*.28+.027*sin(seed*48.+age*6.)*age;
    offset.y+=age*(.18+.32*fract(seed*15.))-.08*age*age;
  `,
      ),
      `void main(){gl_FragColor=vec4(tint+vec3(.1,.23,.07),1.-smoothstep(.05,.5,length(v-.5)));}`,
    ),
  );
}

function arm(gun: T.Object3D, pulse: Pulse, fx: Finish, model?: WeaponModel) {
  const family = fx.signature;
  if (!family) return;
  if (family === "rescue") return ignite(gun, pulse, model, fx.accent);
  const tint = "#" + new T.Color(fx.core).lerp(new T.Color(fx.accent), 0.24).getHexString();
  const flares: Sprite[] = [];
  if (family === "quarantine") {
    const [x, y, z] = cam(model);
    const tip: Point = [-0.502, 0.035, 0];
    for (const side of [-1, 1]) {
      const point: Point = [x, y, z * side];
      conduit(gun, pulse, tint, point, tip, true);
      flares.push([...point, 0.17, 0.17]);
    }
    flares.push([...tip, 0.225, 0.225]);
  } else {
    for (const point of emitters(family, model)) {
      conduit(gun, pulse, tint, point, [point[0] - 0.53, point[1], 0]);
      flares.push([...point, 0.24, 0.24]);
    }
  }
  lenses(gun, pulse, tint, flares);
}

export function bindReactions(subject: T.Group, model?: WeaponModel, atlas?: T.Texture) {
  let swing: ReturnType<typeof charm> | undefined;
  const pulse = { time: new T.Uniform(0), charge: new T.Uniform(1) };
  let active = false;
  const parts: T.Object3D[] = [];
  subject.updateMatrixWorld(true);
  subject.traverse((part) => {
    if (part.userData.finishItem) parts.push(part);
  });
  for (const part of parts) {
    const item: VaultCatalogItem = part.userData.finishItem;
    const paint = weaponSkin(item);
    if (paint) {
      applyLivery(part, paint, atlas, pulse, model);
      if (paint.series === "mythic") swing = charm(part.parent!, paint, model);
    }
    const finish = reactiveFinish(item);
    if (!finish) continue;
    const accent = paint?.ink ?? (gearStyle(item) as Record<string, string>)["--case"];
    const fx = { ...finish, accent, core: paint?.foil ?? finish.core ?? accent };
    active = true;
    // Preserve engraved details. The enamel supplies its own light response.
    if (!paint || !atlas) infuse(part, item, fx, pulse);
    const parent = part.parent!;
    if (fx.signature) arm(parent, pulse, fx, model);
    if (item.kind === "attachment") {
      const { x, y, z } = part.position;
      if (part.name === "nightshift")
        lenses(
          parent,
          pulse,
          fx.accent,
          [-1, 1].map((side) => [side * 0.022, y - 0.018, z + 0.048, 0.051, 0.051]),
        );
      else {
        const offset = part.name === "glacialglass" ? 0.132 : part.name === "wick" ? 0.063 : 0.052;
        lenses(parent, pulse, fx.accent, [[x - offset, y, z, 0.105, 0.083]]);
      }
    }
  }
  if (!active) return;
  let lastInspect = 0;
  return (seconds: number, inspect: boolean) => {
    if (inspect) lastInspect = seconds;
    const cycle = 0.5 + 0.5 * Math.sin(seconds * 1.67);
    swing?.(seconds, seconds - lastInspect);
    pulse.time.value = seconds;
    pulse.charge.value = Math.max(0.12 + 0.87 * cycle * cycle, Math.exp(-1.75 * (seconds - lastInspect)));
  };
}
