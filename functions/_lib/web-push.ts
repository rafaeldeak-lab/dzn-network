import { base64Url, fromBase64Url } from "./crypto";

const encode = (value: string) => new TextEncoder().encode(value);
const curve = { name: "ECDH", namedCurve: "P-256" };
type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } };
type Config = { vapid: JsonWebKey; storage: string };

function join(...pieces: Uint8Array[]) {
  const result = new Uint8Array(pieces.reduce((total, piece) => total + piece.length, 0));
  let offset = 0;
  for (const piece of pieces) {
    result.set(piece, offset);
    offset += piece.length;
  }
  return result;
}

export function pushConfig(secret: string) {
  const config: Config = JSON.parse(secret);
  const { x, y, d } = config.vapid;
  if (![x, y, d, config.storage].every(value => typeof value === "string" && /^[\w-]{43}$/.test(value))) {
    throw new Error("Push configuration unavailable");
  }
  const publicKey = base64Url(join(Uint8Array.of(4), fromBase64Url(x!), fromBase64Url(y!)));
  return { ...config, publicKey };
}

// Endpoints are browser input. Only send to known Web Push services, never follow redirects.
export function validEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length > 2048 || !/^https:\/\/[a-z0-9.-]+\/[^\s\\#]+$/.test(endpoint)) return false;
  const url = new URL(endpoint);
  if (url.href !== endpoint || url.username || url.password || url.port) return false;
  switch (url.hostname) {
    case "fcm.googleapis.com": return /^\/(?:fcm\/send|wp)\/[\w:-]+$/.test(url.pathname);
    case "updates.push.services.mozilla.com": return /^\/wpush\/v[12]\/[\w=-]+$/.test(url.pathname);
    case "web.push.apple.com": return /^\/[\w=-]+$/.test(url.pathname);
    default: return /^(?:[a-z0-9-]+\.)+notify\.windows\.com$/.test(url.hostname) && /^\/w\/?$/.test(url.pathname) && url.searchParams.has("token");
  }
}

export async function parseSubscription(input: unknown) {
  const sub = input as Partial<Subscription> | null;
  const keys = sub?.keys;
  if (!validEndpoint(sub?.endpoint) || typeof keys?.auth !== "string" || !/^[\w-]{22}$/.test(keys.auth)
      || typeof keys.p256dh !== "string" || !/^[\w-]{87}$/.test(keys.p256dh)) return null;
  const point = fromBase64Url(keys.p256dh);
  if (point[0] !== 4) return null;
  try { await crypto.subtle.importKey("raw", point, curve, false, []); } catch { return null; }
  return { endpoint: sub.endpoint, keys: { auth: keys.auth, p256dh: keys.p256dh } };
}

function storageKey(config: Config) {
  return crypto.subtle.importKey("raw", fromBase64Url(config.storage), "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function sealDevice(config: Config, session: string, subscription: Subscription) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encode(session) },
    await storageKey(config), encode(JSON.stringify(subscription)));
  return base64Url(join(iv, new Uint8Array(cipher)));
}

export async function openDevice(config: Config, session: string, sealed: string): Promise<Subscription> {
  const data = fromBase64Url(sealed);
  const raw = await crypto.subtle.decrypt({ name: "AES-GCM", iv: data.slice(0, 12), additionalData: encode(session) },
    await storageKey(config), data.slice(12));
  return JSON.parse(new TextDecoder().decode(raw));
}

// RFC 8291 §3.4 and RFC 8188. One small final record, fresh salt and ephemeral
// key pair for each recipient. The application signing key is never used for ECDH.
async function encryptPayload(sub: Subscription, body: string) {
  const pair = await crypto.subtle.generateKey(curve, true, ["deriveBits"]) as CryptoKeyPair;
  const sender = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const receiver = fromBase64Url(sub.keys.p256dh);
  const key = await crypto.subtle.importKey("raw", receiver, curve, false, []);
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: key }, pair.privateKey, 256);
  const input = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveBits"]);
  const ikm = await crypto.subtle.deriveBits({
    name: "HKDF", hash: "SHA-256", salt: fromBase64Url(sub.keys.auth),
    info: join(encode("WebPush: info\0"), receiver, sender),
  }, input, 256);
  const intermediate = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const expand = (label: string, bits: number) => crypto.subtle.deriveBits({
    name: "HKDF", hash: "SHA-256", salt, info: encode("Content-Encoding: " + label + "\0"),
  }, intermediate, bits);
  const aes = await crypto.subtle.importKey("raw", await expand("aes128gcm", 128), "AES-GCM", false, ["encrypt"]);
  const record = await crypto.subtle.encrypt({ name: "AES-GCM", iv: await expand("nonce", 96) },
    aes, join(encode(body), Uint8Array.of(2)));
  return join(salt, Uint8Array.of(0, 0, 16, 0, sender.length), sender, new Uint8Array(record));
}

export async function postPush(config: ReturnType<typeof pushConfig>, sub: Subscription, payload: string) {
  if (!validEndpoint(sub.endpoint)) throw new Error("Unsupported push service");
  const key = await crypto.subtle.importKey("jwk", config.vapid, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const header = base64Url(encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = base64Url(encode(JSON.stringify({
    aud: new URL(sub.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 3600, sub: "https://dayz-network.com/privacy",
  })));
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, encode(header + "." + claims));
  const jwt = header + "." + claims + "." + base64Url(new Uint8Array(signature));
  const response = await fetch(sub.endpoint, {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(8000),
    headers: {
      TTL: "600", Urgency: "high", "Content-Type": "application/octet-stream", "Content-Encoding": "aes128gcm",
      Authorization: "vapid t=" + jwt + ", k=" + config.publicKey,
    },
    body: await encryptPayload(sub, payload),
  });
  await response.body?.cancel();
  return response.status;
}
