import * as T from "three";
import type { Skin } from "@/lib/armoury";
import type { WeaponModel } from "@/lib/weapon-models";

type Clock = { time: T.Uniform<number>; charge: T.Uniform<number> };

// Each portrait sits on the broadest face. Coordinates are in unit-width
// master space. Keep one continuous painting across separate pieces.
const panels = {
  whiteout: [.389, -.018, .208, .128],
  ashfall: [.39, -.027, .215, .153],
  rescue: [-.307, -.029, .212, .234],
  quarantine: [.307, -.016, .22, .092],
} as const;
function panelFor(s: Skin, model?: WeaponModel) {
  if (model === "nightfall") return [-.231, .004, .125, .091];
  if (model === "sunspike") return [.122, .047, .14, .1];
  if (model === "hydra") return [-.084,-.047,.172,.172];
  if (model === "harrier") return [.252,.014,.16,.101];
  if (model === "kestrel" || model === "wraith") return [.27, -.025, .128, .154];
  if (model === "vortex" || model === "bison") return [-.042, -.055, .15, .15];
  if (model === "glacier") return [-.254, -.004, .136, .094];
  if (model === "butcher") return [-.311, -.014, .26, .179];
  if (model === "widow") return [.282, -.017, .114, .099];
  return panels[s.family];
}

const printShader = `
uniform vec4 panel;
uniform vec3 ink, foil;
uniform float design, surge, seconds, bloom;
varying vec3 localPaint;
#ifdef ENAMEL
uniform sampler2D art;
#endif
float stamp(vec2 x) {
  vec3 c=fract(x.xyx*vec3(.121,.199,.131));
  c+=dot(c,c.zyx+29.41);
  return fract((c.x+c.y)*c.z);
}
float hatch(vec2 q){
  vec2 p=q*vec2(11.,27.);
  if(design<.5)return step(.46,fract(floor(p.y)*.16+p.x*.7-p.y*.3));
  if(design<1.5)return .18+.54*step(.55,fract(.5*(floor(p.x*6.)+floor(p.y*2.3))));
  if(design<2.5)return .5+.5*cos(3.*p.y+2.*sin(p.x*1.7));
  if(design<3.5)return pow(.5+.5*sin(6.*p.y+sin(p.x*4.)*1.9),3.);
  if(design<4.5)return stamp(floor(p*1.2))*.76+stamp(floor(p*3.6))*.24;
  if(design<5.5)return fract(floor(p.x*2.+p.y)*.37+floor(p.y*1.3)*.56);
  if(design<6.5)return step(.62,fract(p.x*.75+p.y*.16));
  if(design<7.5)return smoothstep(.05,.92,stamp(floor(p))+.3*stamp(floor(p*5.)));
  return pow(.5+.5*sin(7.*length(p*vec2(1.,.67))) ,5.);
}
vec3 paintWeapon(vec3 source, out float wire, out vec3 luminous) {
  vec3 p=localPaint;
  vec2 q=p.xy+vec2(.15,-.26)*abs(p.z);
  float y=p.y+max(0.,p.x-.16)*.29;
  float l=dot(source,vec3(.21,.72,.07));
  // Retain the original cast shadows, embossing and rubbed metal edges.
  float relief=clamp(.53+.96*sqrt(l),.54,1.23);
  float wear=smoothstep(.41,.81,l)*.65;
  float stripe=fract((q.x+q.y*.36)*6.45);
  float width=max(fwidth(stripe),.005);
  float border=1.-smoothstep(.01,.013+min(width,.04),abs(stripe-.28));
  vec3 enamel;
  luminous=vec3(0.);
  #ifdef ENAMEL
    vec2 uv=(p.xy-panel.xy)/panel.zw;
    float portrait=1.-smoothstep(.40,.515,max(abs(uv.x),abs(uv.y)));
    vec2 flank=vec2(p.x*1.58+abs(p.z)*.6,.42+y*2.32-abs(p.z)*1.1);
    vec2 crop=.08+.84*abs(fract(flank)*2.-1.);
    vec2 motif=uv+.5;
    vec2 tile=vec2(mod(design,3.),2.-floor(design/3.));
    vec3 wings=texture2D(art,(tile+crop)/3.).rgb;
    vec3 hero=texture2D(art,(tile+clamp(motif,.022,.978))/3.).rgb;
    float rail=smoothstep(.53,.56,stripe)*(1.-smoothstep(.85,.88,stripe));
    enamel=mix(wings*(.87-.62*rail),hero,portrait);
    float glint=max(enamel.r,max(enamel.g,enamel.b));
    wire=(1.-portrait)*border+smoothstep(.42,.85,glint)*.43;
    vec2 plane=p.xy-panel.xy;
    // Animated pigment follows the artwork, intensifying on inspection.
    float swirl=sin(plane.x*34.+seconds*2.6+sin(plane.y*45.+seconds)*2.);
    // Let the existing enamel highlights catch the light without a travelling pattern.
    float sheen=smoothstep(.28,.95,glint)*(.78+.16*sin(seconds*1.1));
    float flicker=cos(dot(floor(q*115.),vec2(3.15,5.76))+seconds*2.5);
    float phase=mod(design,3.)<.5?swirl:(mod(design,3.)<1.5?2.*sheen-1.:flicker);
    float energy=pow(.5+.5*phase,4.)*(.21+.82*surge);
    luminous=bloom*(enamel*(.18+energy)+foil*(wire*.28+glint*.085)*surge);
    enamel=mix(enamel,foil,(1.-portrait)*border*.87);
  #else
    float weave=hatch(q);
    wire=border*.52;
    enamel=mix(ink*.13,ink,.09+weave*.91);
    enamel=mix(enamel,foil,border*.79+.29*step(.84,weave));
  #endif
  float grip=smoothstep(.067,.12,p.x)*(1.-smoothstep(.323,.356,p.x));
  float preserve=grip*.87*(1.-smoothstep(.02,.09,abs(p.y)));
  if(panel.x<-.19) preserve=grip*.96;
  if(panel.x>.18) preserve+=.65*(1.-smoothstep(-.4,-.23,p.x));
  float trim=1.-smoothstep(.003,.006,abs(p.x-.327));
  enamel=mix(enamel,foil,trim);
  float mask=1.-clamp(preserve,0.,.96);
  luminous*=mask;
  wire*=mask;
  return mix(source,enamel*relief,mask*(.94-wear));
}
`;

export function applyLivery(root:T.Object3D, skin:Skin, atlas:T.Texture|undefined, pulse:Clock, model?:WeaponModel) {
  if (skin.texture && !atlas) return;
  // Imported GLBs may use different units. Keep the studio's unit-width
  // convention without inheriting the camera, body or showcase transform.
  const inv = root.matrixWorld.clone().invert();
  if (model === "nightfall" || model === "sunspike") {
    inv.premultiply(new T.Matrix4().makeScale(root.scale.x, root.scale.y, root.scale.z));
  }
  const uniforms={
    art:new T.Uniform(atlas), ink:new T.Uniform(new T.Color(skin.ink)), foil:new T.Uniform(new T.Color(skin.foil)),
    panel:new T.Uniform(new T.Vector4(...panelFor(skin,model))),
    design:new T.Uniform(skin.variant), surge:pulse.charge, seconds:pulse.time,
    bloom:new T.Uniform(skin.series === "mythic" ? .86 : .45),
  };
  root.traverse(node=>{
    if (!(node instanceof T.Mesh) || !(node.material instanceof T.MeshStandardMaterial)) return;
    const m=node.material;
    const pre=m.onBeforeCompile, key=m.customProgramCacheKey();
    const part=inv.clone().multiply(node.matrixWorld);
    const printed=!!skin.texture;
    m.customProgramCacheKey=()=>key+"-dzn-print-1-"+printed;
    m.onBeforeCompile=(shader,renderer)=>{
      pre.call(m,shader,renderer);
      Object.assign(shader.uniforms,uniforms,{inkFrame:new T.Uniform(part)});
      shader.vertexShader="uniform mat4 inkFrame; varying vec3 localPaint;\n"+
        shader.vertexShader.replace("#include <begin_vertex>","#include <begin_vertex>\n localPaint=(inkFrame*vec4(position,1.)).xyz;");
      shader.fragmentShader=(printed?"#define ENAMEL\n":"")+printShader+shader.fragmentShader
        .replace("#include <color_fragment>",`#include <color_fragment>
          float wire=0.; vec3 luminous;
          diffuseColor.rgb=paintWeapon(diffuseColor.rgb,wire,luminous);`)
        .replace("#include <metalnessmap_fragment>",`#include <metalnessmap_fragment>
          roughnessFactor=mix(roughnessFactor,.21+.08*(1.-wire),.64);
          metalnessFactor=clamp(.14+.37*metalnessFactor+.42*wire,.12,.82);`)
        .replace("#include <emissivemap_fragment>","#include <emissivemap_fragment>\n totalEmissiveRadiance+=luminous;");
    };
  });
}

// A small hanging jewel sits on the side of the weapon, with a separate
// suspension point. Exclude it from the steady camera bounds while it swings.
export function charm(parent:T.Object3D,skin:Skin,model?:WeaponModel) {
  const head=skin.family==="rescue", bow=skin.family==="quarantine";
  const anchor=new T.Group();
  anchor.name="dzn-inspect-jewel";
  const x=model === "nightfall" ? .156 : model === "sunspike" ? .20 : head ? .31 : bow ? .155 :
    model === "harrier" ? .209 : model === "kestrel" || model === "wraith" ? .18 : .222;
  anchor.position.set(x,head ? .006 : bow ? .023 : skin.family === "ashfall" ? .035 : .024, head ? .039 : .037);
  parent.add(anchor);
  const gold=new T.MeshStandardMaterial({color:skin.foil,metalness:.61,roughness:.22});
  const jewel=new T.MeshStandardMaterial({color:skin.ink,roughness:.17,metalness:.31,emissive:skin.ink,flatShading:true});
  function hang(g:T.BufferGeometry,y:number,m=gold) {
    g.boundingBox=new T.Box3();
    const obj=new T.Mesh(g,m);
    obj.position.y=y;
    anchor.add(obj);
    return obj;
  }
  hang(new T.CylinderGeometry(.009,.009,.037,12),0).rotation.x=Math.PI/2;
  hang(new T.TorusGeometry(.012,.0026,6,18),-.011);
  hang(new T.TorusGeometry(.012,.0028,6,18),-.028).rotation.y=1.09;
  const orbit=hang(new T.TorusGeometry(.031,.003,6,4+skin.variant%3),-.071);
  orbit.rotation.z=skin.variant%3===1?Math.PI/2:0;
  const gem=hang(skin.variant%3===1?new T.IcosahedronGeometry(.017):new T.OctahedronGeometry(.017),-.071,jewel);
  gem.scale.y=1.37;
  hang(new T.ConeGeometry(.008,.034,5),-.115,jewel).rotation.z=Math.PI;
  return (time:number,age:number)=>{
    const impulse=Math.exp(-1.72*age);
    anchor.rotation.z=.067*Math.sin(time*3.1)+impulse*.45*Math.cos(age*10.);
    anchor.rotation.x=-.15-.09*Math.cos(time*2.1);
    gem.rotation.y=time*1.7+impulse*4;
    jewel.emissiveIntensity=.32+.28*Math.sin(time*3.3)+impulse*1.4;
  };
}
