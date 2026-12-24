// The chamber coordinates below are in pixels of the original 1024 x 1536
// DZN artwork. The camera stays fixed while the contents of the portal move.
export const vertex = `#version 300 es
void main() {
  gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.);
}`;

export const fragment = `#version 300 es
precision highp float;
uniform vec2 resolution;
uniform float time;
uniform sampler2D field;
uniform sampler2D chamber;
uniform int kind;
out vec4 frag;

mat2 rotate(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
float noise(vec2 p){return texture(field,p/256.).r;}
float clouds(vec2 p){
  mat2 stepper=mat2(1.61,1.28,-1.28,1.61);
  float n=.52*noise(p);
  p=stepper*p; n+=.26*noise(p);
  p=stepper*p; n+=.14*noise(p);
  return n+.08*noise(stepper*p);
}
float hash(vec2 p){
  vec3 v=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
  v+=dot(v,v.yzx+33.33);
  return fract((v.x+v.y)*v.z);
}
// Different wind speeds, wave phases and apparent sizes for each depth.
float particles(vec2 p, float scale, vec2 velocity, vec2 radius, float sway){
  p+=velocity*time;
  p.x+=sway*sin(time*1.4+p.y*7.+scale);
  p*=scale;
  vec2 cell=floor(p);
  float seed=hash(cell);
  vec2 ctr=.2+.6*vec2(seed,hash(cell+17.));
  vec2 delta=fract(p)-ctr;
  delta.x-=velocity.x*delta.y/(velocity.y+.00001);
  float d=length(delta/radius);
  return (1.-smoothstep(.05,1.,d))*(.25+.75*seed);
}
float vapour(vec2 p, float t) {
  vec2 flow=vec2(.63*t, .92*t);
  vec2 warp=vec2(clouds(p+flow),clouds(p*.78-flow*.7+39.))-.5;
  return clouds(p*1.35+3.4*warp+flow);
}
vec3 plate(vec2 px){return texture(chamber,px/vec2(1024.,1536.)).rgb;}
vec3 orbit(vec2 uv){
  vec2 dim=vec2(1024.,1536.);
  vec2 px=(uv-.5)*resolution/max(resolution.x/1024.,resolution.y/1536.)+.5*dim;
  vec2 q=px-vec2(515.,653.);
  vec3 colour=plate(px);
  float r=length(q);
  // Keep the masonry, silhouettes, stairs and diamonds outside the portal still.
  if(r<205.){
    vec2 disc=rotate(.65)*q;
    disc.y*=2.1;
    float d=length(disc);
    if(d<136.){
      vec2 arm=rotate(-time*(.14+.24*exp(-d/38.)))*disc;
      vec2 source=rotate(-.65)*vec2(arm.x,arm.y/2.1);
      float spiral=sin(atan(arm.y,arm.x)*3.-log(d+1.)*6.);
      vec3 swirl=plate(vec2(515.,653.)+source);
      swirl+=vec3(.21,.10,.17)*spiral*exp(-d/64.);
      colour=mix(colour,swirl,1.-smoothstep(78.,136.,d));
    }
    // Fill the old planet silhouette, then shade a spinning sphere at its orbit.
    vec2 moon=px-vec2(382.,644.);
    float clear=1.-smoothstep(32.,40.,length(moon));
    if(clear>0.) colour=mix(colour,plate(vec2(374.+moon.x*.5,588.+moon.y*.51)),clear);
    vec2 sphere=(moon-vec2(13.*sin(.23*time),23.*sin(.16*time+.3)))/32.;
    float dist=length(sphere);
    if(dist<1.28){
      vec3 normal=vec3(sphere,sqrt(max(0.,1.-dist*dist)));
      float sun=max(0.,dot(normal,normalize(vec3(.86,-.48,.20))));
      vec2 globe=vec2(atan(normal.x,normal.z)+time*.26,asin(clamp(normal.y,-1.,1.)));
      float detail=clouds(globe*vec2(5.,9.)+sin(globe.y*10.)*.48);
      float air=pow(1.-normal.z,3.);
      vec3 rock=mix(vec3(.075,.048,.16),vec3(.51,.31,.75),detail);
      vec3 body=rock*(.44+1.24*sun)+air*(.1+sun)*vec3(.85,.54,1.);
      colour+=vec3(.35,.18,.62)*exp(-13.*abs(dist-1.))*(.24+sun);
      colour=mix(colour,body,1.-smoothstep(.96,1.015,dist));
    }
    // Carry the painted inner debris with the current. Edge pixels fall off
    // before reaching the frame. Foreground fragments tumble independently.
    if(q.y>10. && q.x>22.){
      float w=smoothstep(20.,65.,q.y)*smoothstep(22.,52.,q.x)*(1.-smoothstep(136.,184.,r));
      vec2 offset=vec2(7.*sin(time*.74+q.y*.016),11.*cos(time*.45+q.x*.013));
      colour=mix(colour,plate(px+offset*w),w);
    }
    for(int i=0;i<8;i++){
      float k=float(i), a=k*2.4+time*(.085+.009*k);
      vec2 pos=vec2(146.*cos(a),82.*sin(a)+48.);
      float size=(4.+mod(k*5.,7.))*(1.+.35*sin(a));
      vec2 v=rotate(time*(.28+.09*k)+k)*(q-pos)/size;
      if(dot(v,v)<1.6){
        float edge=length(v*vec2(.95,1.2))+.27*noise(v*3.+k*29.);
        float glint=clamp(.48+dot(v,rotate(time*(.28+.09*k)+k)*normalize(-pos))*.55,0.,1.);
        vec3 stone=vec3(.035,.021,.079)+vec3(.48,.31,.65)*glint*glint*(.48+noise(v*5.));
        colour=mix(colour,stone,1.-smoothstep(.91,1.04,edge));
      }
    }
  }
  float angle=atan(q.y,q.x);
  float halo=exp(-.038*abs(r-214.))*(.55+.45*cos(angle*4.-time*1.4));
  colour+=vec3(.25,.105,.38)*halo;
  float glow=.5+.5*sin(time*1.65);
  colour+=vec3(.28,.115,.21)*glow*exp(-r*.014);
  colour+=vec3(.48,.27,.74)*particles(px/1024.,22.,vec2(-.009,.022),vec2(.055),.003);
  float low=exp(-pow(abs(px.y-969.)/118.,2.));
  if(low>.01) colour+=vec3(.58,.37,.79)*low*smoothstep(.3,.78,vapour(px*.010,time*.56));
  return colour*.83;
}
void main(){
  vec2 uv=vec2(gl_FragCoord.x,resolution.y-gl_FragCoord.y)/resolution;
  vec2 p=uv*vec2(resolution.x/resolution.y,1.);
  if(kind==0){frag=vec4(orbit(uv),1.);return;}
  vec3 light=vec3(0.);
  float alpha=0.;
  float fog=vapour(p*vec2(4.,6.),time*.46);
  float haze=smoothstep(.28,.79,fog)*exp(-pow(abs(uv.y-.62)*3.,2.));
  if(kind==1 || kind==2){
    float wind=kind==1?.16:.028;
    float snow=particles(p,34.,vec2(-wind,-.165),vec2(.045,.064),.012)
       +particles(p,18.,vec2(-1.4*wind,-.25),vec2(.062,.09),.02)
       +particles(p,8.,vec2(-2.*wind,-.36),vec2(.048,.066),.032);
    light=vec3(.79,.89,1.)*(snow*.95+haze*.31); alpha=haze*.32+snow*.4;
    if(kind==2){
      float sky=1.-smoothstep(.18,.38,uv.y);
      light+=vec3(.23,.39,.55)*sky*smoothstep(.48,.79,clouds(p*7.+vec2(.48*time,0.)));
    }
  } else if(kind==3 || kind==4){
    float rain=particles(p,27.,vec2(-.20,-1.08),vec2(.018,.19),.001)
       +particles(p,11.,vec2(-.31,-1.76),vec2(.014,.21),.001);
    light=vec3(.74,.87,.98)*(rain*.64+haze*.18);alpha=haze*.19;
    if(kind==3) light+=vec3(.84,1.,.2)*particles(p,9.,vec2(.013,.033),vec2(.061),.025)*(.65+.34*sin(4.*time+p.y*6.));
    else light+=vec3(.31,.34,.55)*pow(.5+.5*sin(.87*time),25.)*(1.-uv.y);
  } else if(kind==5){
    // Heat rises and entrains slower, cooler smoke above each flame front.
    float edge=abs(uv.x-.5)*2.;
    float y=1.-uv.y;
    float heat=vapour(p*vec2(9.,4.)+vec2(.0,time*.88),time*.85);
    float plume=(.10+.50*edge*edge)*(.54+heat);
    float burn=1.-smoothstep(plume*.36,plume,y+.15*(.5-heat));
    float smoke=haze*(.22+.51*edge);
    float sparks=particles(p,14.,vec2(-.028,.21),vec2(.043,.086),.018);
    light=vec3(.19,.14,.12)*smoke+vec3(1.,.24,.026)*burn+vec3(.75,.65,.16)*burn*burn*heat;
    light+=vec3(1.,.48,.08)*sparks*smoothstep(0.,.65,uv.y);
    alpha=smoke*.72+burn*.52;
  } else {
    vec3 tint=kind==6?vec3(.42,.62,.16):kind==7?vec3(.84,.25,.58):vec3(.43,.54,.72);
    light=tint*haze*.55+vec3(.85,.88,1.)*particles(p,14.,vec2(-.024,.064),vec2(.037),.018);
    alpha=.46*haze;
  }
  frag=vec4(light,min(1.,max(alpha,max(light.r,max(light.g,light.b)))));
}`;

// Use a single, capped background pass. The high resolution outfit renderer
// remains on demand and never has to redraw to animate the sky.
export function animateWeather(canvas: HTMLCanvasElement, mode: number) {
  const gl = canvas.getContext("webgl2", { alpha: true, depth: false, antialias: false, powerPreference: "low-power" });
  if (!gl) return;
  const program = gl.createProgram();
  if (!program) return;
  function compile(type: number, source: string) {
    const shader = gl!.createShader(type);
    if (!shader) return;
    gl!.shaderSource(shader, source);
    gl!.compileShader(shader);
    gl!.attachShader(program!, shader);
    gl!.deleteShader(shader);
  }
  compile(gl.VERTEX_SHADER, vertex);
  compile(gl.FRAGMENT_SHADER, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return;
  }
  gl.useProgram(program);
  const texture = (unit: number, name: string, wrap: number) => {
    const image = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.uniform1i(gl.getUniformLocation(program, name), unit);
    return image;
  };
  const field = texture(0, "field", gl.REPEAT);
  const noise = new Uint8Array(256 * 256);
  let seed = 87121;
  for (let i = 0; i < noise.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    noise[i] = seed >>> 24;
  }
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 256, 256, 0, gl.RED, gl.UNSIGNED_BYTE, noise);
  const chamber = texture(1, "chamber", gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.uniform1i(gl.getUniformLocation(program, "kind"), mode);
  const clock = gl.getUniformLocation(program, "time");
  const size = gl.getUniformLocation(program, "resolution");
  let ready = mode !== 0, visible = false, disposed = false;
  let frame = 0, last = 0, elapsed = 0;
  const tick = (now: number) => {
    frame = requestAnimationFrame(tick);
    if (now - last < 1000 / 25) return;
    elapsed += Math.min(100, now - last);
    last = now;
    gl.uniform1f(clock, elapsed / 1000);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const sync = () => {
    cancelAnimationFrame(frame);
    if (ready && visible && !document.hidden && !disposed && !gl.isContextLost()) {
      last = performance.now() - 50;
      frame = requestAnimationFrame(tick);
    }
  };
  const changeSize = () => {
    const width = Math.max(canvas.clientWidth, 1), height = Math.max(canvas.clientHeight, 1);
    const ratio = Math.min(devicePixelRatio, 1.5, Math.sqrt(650000 / (width * height)));
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(size, canvas.width, canvas.height);
  };
  const plate = new Image();
  if (!ready) {
    plate.onload = () => {
      if (disposed || gl.isContextLost()) return;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, plate);
      ready = true;
      sync();
    };
    plate.src = "/vault/scenes/nebula-chamber-v1.png";
  }
  const resize = new ResizeObserver(changeSize);
  const observe = new IntersectionObserver(entries => {
    visible = entries[entries.length - 1].isIntersecting;
    sync();
  });
  changeSize();
  resize.observe(canvas);
  observe.observe(canvas);
  document.addEventListener("visibilitychange", sync);
  canvas.addEventListener("webglcontextlost", sync);
  return () => {
    disposed = true;
    cancelAnimationFrame(frame);
    document.removeEventListener("visibilitychange", sync);
    canvas.removeEventListener("webglcontextlost", sync);
    resize.disconnect();
    observe.disconnect();
    plate.onload = null;
    gl.deleteProgram(program);
    gl.deleteTexture(field);
    gl.deleteTexture(chamber);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  };
}
