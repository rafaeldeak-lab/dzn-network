import type { camera } from "./earth-geography";

// One full-screen triangle. Orthographic rays intersect an analytic sphere, so
// there is no faceted silhouette or second camera to drift away from the pins.
const vertex = `#version 300 es
void main() {
  vec2 xy = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
  gl_Position = vec4(xy, 0., 1.);
}`;

const fragment = `#version 300 es
precision highp float;
uniform sampler2D dayMap, cloudMap, lightMap;
uniform mat3 basis;
uniform vec2 extent;
uniform float radius, drift;
out vec4 color;
const float PI = 3.14159265;

// Choose mip levels with continuous gradients across the antimeridian.
vec3 sampleMap(sampler2D atlas, vec2 uv) {
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  dx.x -= round(dx.x);
  dy.x -= round(dy.x);
  return textureGrad(atlas, uv, dx, dy).rgb;
}

void main() {
  vec2 p = (gl_FragCoord.xy - extent * 0.5) / radius;
  float r = length(p);
  vec3 sun = normalize(vec3(-0.85, 0.44, 0.63));
  vec3 n = vec3(p, sqrt(max(0., 1. - r * r)));
  float incidence = dot(n, sun);
  float day = smoothstep(-0.14, 0.28, incidence);
  float rim = pow(max(0., 1.0 - n.z), 3.4);
  vec3 air = mix(vec3(.19,.29,.69), vec3(.39,.79,1.), day);
  float glow = exp(-max(r-1., 0.) * 42.) * (.32 + .46 * day)
             + exp(-max(r-1., 0.) * 9.) * .13;
  if (r > 1. + 1.5 / radius) {
    color = vec4(air * glow, glow);
    return;
  }
  vec3 world = normalize(basis * n);
  vec2 uv = vec2(.5 + atan(world.y, world.x) / (2. * PI),
                 .5 - asin(clamp(world.z,-1.,1.)) / PI);
  vec3 land = sampleMap(dayMap, uv);
  vec2 wind = uv - vec2(drift, 0.);
  float clouds = sampleMap(cloudMap, wind).r;
  float shadow = sampleMap(cloudMap, wind - vec2(.0012,.0014)).r;
  float cities = sampleMap(lightMap, uv).r;
  float sea = smoothstep(.035,.14, land.b - land.r);
  vec3 surface = land * vec3(1.04,1.08,1.12) + sea * vec3(.008,.055,.12);
  float reflection = pow(max(dot(n, normalize(sun + vec3(0.,0.,1.))),0.),52.);
  surface += sea * reflection * vec3(.28,.36,.4);
  surface *= 1. - .36 * shadow;
  float light = .63 + .45 * sqrt(max(0.,incidence));
  vec3 daylight = mix(surface, vec3(1.), .84 * clouds) * light;
  vec3 night = vec3(.009,.026,.074) + surface * .16 + vec3(.06,.10,.17) * clouds;
  night += vec3(1.,.68,.3) * pow(cities,.64) * 2.2 * (1. - .65 * clouds);
  vec3 planet = mix(night,daylight,day) + air * (rim * .83 + .035);
  float fill = 1. - smoothstep(1. - 1. / radius, 1. + 1. / radius, r);
  color = mix(vec4(air * glow, glow), vec4(planet, 1.), fill);
}`;

export function makeRenderer(canvas: HTMLCanvasElement, textures: HTMLImageElement[]) {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false, powerPreference: "low-power" });
  if (!gl || gl.getParameter(gl.MAX_TEXTURE_SIZE) < textures[0].width) return null;
  const program = gl.createProgram();
  if (!program) return null;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type);
    if (!shader) { gl.deleteProgram(program); return null; }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  gl.useProgram(program);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const basis = uniform("basis"), extent = uniform("extent"), radius = uniform("radius"), drift = uniform("drift");
  const filter = gl.getExtension("EXT_texture_filter_anisotropic");
  const maps = textures.map((image, index) => {
    const map = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + index);
    gl.bindTexture(gl.TEXTURE_2D, map);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (filter) gl.texParameterf(gl.TEXTURE_2D, filter.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(4, gl.getParameter(filter.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    // Keep the two grayscale layers in single-channel GPU textures.
    gl.texImage2D(gl.TEXTURE_2D, 0, index ? gl.R8 : gl.RGBA, index ? gl.RED : gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform1i(uniform(["dayMap", "cloudMap", "lightMap"][index]), index);
    return map;
  });
  const dispose = () => {
    maps.forEach((map) => gl.deleteTexture(map));
    gl.useProgram(null);
    gl.deleteProgram(program);
  };
  if (gl.getError() !== gl.NO_ERROR) { dispose(); return null; }

  return {
    dispose,
    draw({ east, north, forward }: ReturnType<typeof camera>, size: number, wind: number) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(extent, canvas.width, canvas.height);
      gl.uniform1f(radius, size);
      gl.uniform1f(drift, wind);
      gl.uniformMatrix3fv(basis, false, [
        east.x, east.y, east.z, north.x, north.y, north.z, forward.x, forward.y, forward.z,
      ]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}
