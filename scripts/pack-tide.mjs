/** Convert the single-mesh Meshy GLBs to self-contained, browser-sized glTFs.
 * Pass the original exports as arguments. Reject external resources and unexpected layouts. */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { basename } from "node:path";
import sharp from "sharp";
import assert from "node:assert/strict";
import { MeshoptSimplifier } from "meshoptimizer";

const output = "public/vault/tide";
await MeshoptSimplifier.ready;
// Ultra exports contain millions of triangles in their native coordinates.
// Simplify while keeping texture seams and fine folds, then normalise and
// compact all four buffers. The originals stay in the Meshy project.
function simplifyMesh(data, bin, primitive, target) {
  assert.equal(data.meshes[0].primitives.length, 1);
  const view = (id, Type) => {
    const a = data.accessors[id],
      b = data.bufferViews[a.bufferView];
    assert(!a.byteOffset && !b.byteStride);
    return new Type(bin.buffer, bin.byteOffset + (b.byteOffset || 0), b.byteLength / Type.BYTES_PER_ELEMENT);
  };
  const attrs = primitive.attributes;
  const p = view(attrs.POSITION, Float32Array),
    uv = view(attrs.TEXCOORD_0, Float32Array);
  const normals = view(attrs.NORMAL, Float32Array);
  const original = view(primitive.indices, Uint32Array);
  const layout = data.accessors[attrs.POSITION];
  const center = layout.min.map((v, i) => (v + layout.max[i]) / 2);
  const size = Math.max(...layout.max.map((v, i) => v - layout.min[i]));
  const attributes = new Float32Array(layout.count * 5);
  for (let i = 0; i < layout.count; i++) {
    for (let k = 0; k < 3; k++) {
      p[i * 3 + k] = (p[i * 3 + k] - center[k]) / size;
      attributes[i * 5 + k] = normals[i * 3 + k];
    }
    attributes[i * 5 + 3] = uv[i * 2];
    attributes[i * 5 + 4] = uv[i * 2 + 1];
  }
  // Never collapse across UV seams. Otherwise the fitted asset still has
  // correct bounds, but close-ups sample unrelated regions of the atlas.
  const [ix, error] = MeshoptSimplifier.simplifyWithAttributes(
    original,
    p,
    3,
    attributes,
    5,
    [0.006, 0.006, 0.006, 0.35, 0.35],
    null,
    target * 3,
    0.015,
    ["Prune"],
  );
  const [remap, count] = MeshoptSimplifier.compactMesh(ix);
  assert(ix.length && count && error <= 0.016);
  const buffers = new Map();
  const ia = data.accessors[primitive.indices];
  buffers.set(ia.bufferView, Buffer.from(ix.buffer, ix.byteOffset, ix.byteLength));
  ia.count = ix.length;
  delete ia.max;
  delete ia.min;
  for (const [id, source, stride] of [
    [attrs.POSITION, p, 3],
    [attrs.NORMAL, normals, 3],
    [attrs.TEXCOORD_0, uv, 2],
  ]) {
    const a = data.accessors[id],
      compact = new Float32Array(count * stride);
    a.count = count;
    const min = [Infinity, Infinity, Infinity],
      max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < remap.length; i++) {
      if (remap[i] === 0xffffffff) continue;
      for (let k = 0; k < stride; k++) {
        const value = source[i * stride + k];
        compact[remap[i] * stride + k] = value;
        if (id === attrs.POSITION) {
          min[k] = Math.min(min[k], value);
          max[k] = Math.max(max[k], value);
        }
      }
    }
    if (id === attrs.POSITION) {
      a.min = min;
      a.max = max;
    }
    buffers.set(a.bufferView, Buffer.from(compact.buffer));
  }
  console.log("Ultra", original.length / 3, "faces, relative error", error.toFixed(5));
  return buffers;
}
await mkdir(output, { recursive: true });
for (const file of process.argv.slice(2)) {
  const name = basename(file, ".glb")
    .replace(/(?:Pro)?HD$/i, "")
    .replace(/-checked$/, "")
    .replace(/[^a-z0-9]/gi, "")
    .toLowerCase();
  const input = await readFile(file);
  assert.equal(input.toString("ascii", 0, 4), "glTF");
  const end = 20 + input.readUInt32LE(12);
  const data = JSON.parse(input.toString("utf8", 20, end));
  const bin = input.subarray(end + 8);
  assert(data.buffers.length === 1 && !data.buffers[0].uri && data.images.every((i) => !i.uri));
  assert(data.meshes.length === 1 && !data.skins && !data.animations);
  const chunks = [];
  let offset = 0;
  const used = new Set();
  for (const p of data.meshes[0].primitives) for (const i of [p.indices, ...Object.values(p.attributes)]) used.add(i);
  const indices = [...used];
  data.accessors = indices.map((i) => data.accessors[i]);
  for (const p of data.meshes[0].primitives) {
    p.indices = indices.indexOf(p.indices);
    for (const attr of Object.keys(p.attributes)) p.attributes[attr] = indices.indexOf(p.attributes[attr]);
  }
  const views = [...new Set([...data.accessors, ...data.images].map((a) => a.bufferView))];
  data.bufferViews = views.map((i) => data.bufferViews[i]);
  for (const el of [...data.accessors, ...data.images]) el.bufferView = views.indexOf(el.bufferView);
  const primitive = data.meshes[0].primitives[0];
  const position = data.accessors[primitive.attributes.POSITION];
  const body = ["coastranger", "forestscout", "pathfinder", "warden"].includes(name);
  const main = ["permafrost", "vipercoil", "firewatch", "doublefault"].includes(name);
  const detail = ["glacialglass", "wick", "redline", "nightshift"].includes(name);
  const ultra = /HD\.glb$/i.test(file);
  const reduced = ultra
    ? simplifyMesh(data, bin, primitive, body ? 74000 : main ? 57000 : detail ? 37000 : 30000)
    : new Map();
  const faces = data.meshes[0].primitives.reduce((sum, p) => sum + data.accessors[p.indices].count / 3, 0);
  const hero = faces > 16000;
  for (const [index, view] of data.bufferViews.entries()) {
    let bytes = reduced.get(index) ?? bin.subarray(view.byteOffset || 0, (view.byteOffset || 0) + view.byteLength);
    const image = data.images.find((im) => im.bufferView === index);
    if (image) {
      const albedo =
        index ===
        data.images[data.textures[data.materials[0].pbrMetallicRoughness.baseColorTexture.index].source].bufferView;
      const size = ultra
        ? albedo
          ? body || main
            ? 2048
            : detail
              ? 1536
              : 1280
          : body || main
            ? 1024
            : 768
        : albedo
          ? hero
            ? 1024
            : 768
          : 384;
      bytes = await sharp(bytes)
        .resize({ width: size, withoutEnlargement: true })
        .jpeg({ quality: albedo ? 94 : 87, chromaSubsampling: "4:4:4" })
        .toBuffer();
      image.mimeType = "image/jpeg";
    } else {
      const accessor = data.accessors.find((a) => a.bufferView === index);
      assert(accessor && !view.byteStride && !accessor.byteOffset);
      if (accessor === data.accessors[primitive.indices] && accessor.componentType === 5125 && position.count < 65536) {
        const short = Buffer.alloc(accessor.count * 2);
        for (let i = 0; i < accessor.count; i++) short.writeUInt16LE(bytes.readUInt32LE(i * 4), i * 2);
        bytes = short;
        accessor.componentType = 5123;
      }
      if (
        [data.accessors[primitive.attributes.NORMAL], data.accessors[primitive.attributes.TEXCOORD_0]].includes(
          accessor,
        ) &&
        accessor.componentType === 5126
      ) {
        const normal = accessor.type === "VEC3";
        const compact = Buffer.alloc(bytes.length / (normal ? 3 : 2));
        for (let i = 0; i < bytes.length / 4; i++) {
          const v = bytes.readFloatLE(i * 4);
          if (normal) compact.writeInt8(Math.round(v * 127), i + Math.floor(i / 3));
          else compact.writeUInt16LE(Math.round(v * 65535), i * 2);
        }
        if (normal) {
          view.byteStride = 4;
          data.extensionsUsed = ["KHR_mesh_quantization"];
          data.extensionsRequired = data.extensionsUsed;
        }
        delete accessor.min;
        delete accessor.max;
        accessor.componentType = normal ? 5120 : 5123;
        accessor.normalized = true;
        bytes = compact;
      }
    }
    view.byteOffset = offset;
    view.byteLength = bytes.length;
    const pad = (4 - (bytes.length % 4)) % 4;
    chunks.push(bytes, Buffer.alloc(pad));
    offset += bytes.length + pad;
  }
  data.buffers[0].byteLength = offset;
  data.asset.generator = "DZN Tide Station / Meshy";
  const json = Buffer.from(JSON.stringify(data));
  const aligned = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)]);
  const header = Buffer.alloc(20);
  header.write("glTF");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + aligned.length + offset, 8);
  header.writeUInt32LE(aligned.length, 12);
  header.write("JSON", 16);
  const record = Buffer.alloc(8);
  record.writeUInt32LE(offset);
  record.write("BIN", 4);
  const glb = Buffer.concat([header, aligned, record, ...chunks]);
  await writeFile(output + "/" + name + ".glb", glb);
  console.log(
    name,
    faces,
    glb.length,
    position.max.map((v, i) => (v - position.min[i]).toFixed(3)),
  );
}
