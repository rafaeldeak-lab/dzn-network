import { getSessionUser, requireDb } from "./db";
import { chatTags, tagProblem } from "../../lib/comms-mentions";
import { json, methodNotAllowed, readBoundedJson } from "./http";
import { privateNoStoreHeaders } from "./performance";
import { requirePlatformOwner } from "./platform-owner";
import type { Env, SessionUser } from "./types";

const MAX_REQUEST_BYTES = 12_288;
const MAX_BODY_CODE_POINTS = 2_000;
const MAX_BODY_BYTES = 8_000;
const SENDS_PER_MINUTE = 20;
const ATTEMPTS_PER_MINUTE = 30;
const REPORTS_PER_MINUTE = 10;
const MESSAGE_RETENTION_DAYS = 30;
const OWNER_ARCHIVE_PAGE_SIZE = 50;
const RATE_SLOT_RETENTION_DAYS = 2;
const RECENT_CONTEXT_MESSAGE_COUNT = 2;
const RECENT_CONTEXT_WINDOW_MINUTES = 10;
const reportReasons = new Set(["harassment", "hate", "threat", "spam", "personal_information", "other"]);
const moderationActions = new Set(["hide", "restore", "delete", "resolve_report", "dismiss_report"]);
// Comms is deliberately English-only. A translation provider is not called from
// this path: moderation must remain deterministic, private, and fail closed.
// Non-Latin scripts are therefore rejected before a message can be retained.
const nonLatinScriptPattern = /[^\p{Script_Extensions=Latin}\p{Script=Common}\p{Script=Inherited}]/u;
// These are high-confidence whole phrases, not a pretend general language
// detector. They cover common attempts to post a non-English message written
// with Latin characters while avoiding a broad, error-prone dictionary gate.
const nonEnglishPhrasePattern = /\b(?:buen(?:os|as)\s+(?:dias|tardes|noches)|como\s+estas|como\s+esta|que\s+tal|no\s+entiendo|por\s+favor|hola\s+(?:amigos|a\s+todos|chicos)|gracias\s+muchas|bonjour\s+(?:tout\s+le\s+monde|mon\s+ami|madame|monsieur)|merci\s+beaucoup|comment\s+vas|je\s+ne\s+comprends\s+pas|s(?:'|\s)il\s+vous\s+plait|ciao\s+(?:bella|bello|come\s+stai)|come\s+stai|per\s+favore|hallo\s+(?:wie\s+geht\s+es\s+dir|zusammen)|wie\s+geht\s+es\s+dir|ich\s+verstehe\s+nicht|como\s+voce\s+esta|privet\s+(?:drug|druzya)|ni\s+hao|hogy\s+vagy|moi\s+(?:mit[aá]\s+kuuluu|kaikille)|merhaba\s+(?:nasilsin|arkadaslar)|xin\s+chao|ban\s+coe\s+khoe\s+khong|konnichiwa\s+minna|ohayo\s+gozaimasu|annyeong(?:haseyo)?\s+yeoreobun|halo\s+(?:semua|teman)|apa\s+kabar|kumusta\s+(?:kayo|mga\s+kaibigan))\b/i;
const likelyNonEnglishPhrasePattern = /\b(?:no\s+hablo\s+ingles|me\s+llamo|quiero\s+(?:jugar|un\s+servidor)|necesito\s+ayuda|bonjour\s+je\s+ne\s+parle\s+pas|je\s+suis|salut\s+(?:tout\s+le\s+monde|les\s+amis)|ich\s+bin|ich\s+mochte|ola\s+preciso\s+de\s+ajuda|quero\s+jogar|nao\s+entendo|non\s+capisco|voglio\s+giocare|ho\s+bisogno\s+di\s+aiuto|nie\s+rozumiem|potrzebuje\s+pomocy|jak\s+sie\s+masz|co\s+tam|hogy\s+vagy(?:tok)?|mit\s+csinalsz|ce\s+faci|nu\s+inteleg|hoe\s+gaat\s+het|ik\s+ben|jeg\s+forstar\s+ikke|hvordan\s+gar\s+det|nasilsin|tesekkur\s+ederim|ben\s+ingilizce\s+bilmiyorum|kak\s+dela|ya\s+ne\s+ponimayu|namaste\s+dost|mujhe\s+madad\s+chahiye|sawasdee\s+khrap|xin\s+chao\s+ban|terima\s+kasih|selamat\s+datang|salamat\s+po|ako\s+ay)\b/i;
const nonEnglishGreetingOnlyPattern = /^(?:bonjour|bonsoir|ciao|grazie|hallo|danke|ola|obrigad[oa]|cze(?:s|ś)c|dziekuje|merhaba|tesekkurler|privet|spasibo|namaste|hola|gracias|merci|szia|hej|moi|terve|xin\s+chao|konnichiwa|ohayo|annyeong(?:haseyo)?|kumusta|salamat)\s*[.!?]*$/i;
const foreignPhraseExplanationPattern = /^(?:(?:i|we|they|he|she)\s+(?:explain(?:ed|s|ing)?|said|wrote)\b.*\b(?:means?|translates?)\b|use\s+.+\s+when\s+(?:asking|saying|writing)\b)/i;
// Exact, safe everyday phrases are translated locally. Unknown foreign text
// remains blocked instead of being sent to an external translation service.
const localEnglishTranslations = new Map<string, string>([
  ["hola", "Hello."],
  ["hola amigos", "Hello, friends."],
  ["hola a todos", "Hello, everyone."],
  ["buenos dias", "Good morning."],
  ["buenas tardes", "Good afternoon."],
  ["buenas noches", "Good evening."],
  ["como estas", "How are you?"],
  ["como esta", "How are you?"],
  ["por favor", "Please."],
  ["gracias", "Thank you."],
  ["merci", "Thank you."],
  ["merci beaucoup", "Thank you very much."],
  ["bonjour", "Hello."],
  ["bonjour tout le monde", "Hello, everyone."],
  ["bonsoir", "Good evening."],
  ["ciao", "Hello."],
  ["ciao come stai", "Hello, how are you?"],
  ["come stai", "How are you?"],
  ["per favore", "Please."],
  ["hallo", "Hello."],
  ["hallo zusammen", "Hello, everyone."],
  ["wie geht es dir", "How are you?"],
  ["danke", "Thank you."],
  ["ola", "Hello."],
  ["ola pessoal", "Hello, everyone."],
  ["obrigado", "Thank you."],
  ["obrigada", "Thank you."],
  ["privet", "Hello."],
  ["privet drug", "Hello, friend."],
  ["spasibo", "Thank you."],
  ["ni hao", "Hello."],
  ["namaste", "Hello."],
  ["czesc", "Hello."],
  ["dziekuje", "Thank you."],
  ["szia", "Hello."],
  ["hogy vagy", "How are you?"],
  ["hej", "Hello."],
  ["moi", "Hello."],
  ["terve", "Hello."],
  ["merhaba", "Hello."],
  ["merhaba nasilsin", "Hello, how are you?"],
  ["xin chao", "Hello."],
  ["konnichiwa", "Hello."],
  ["ohayo", "Good morning."],
  ["annyeong", "Hello."],
  ["annyeonghaseyo", "Hello."],
  ["kumusta", "Hello."],
  ["salamat", "Thank you."],
]);
// Ordinary profanity, discriminatory slurs, explicit sexual insults, and
// targeted identity abuse are rejected without retaining the submitted text.
const profanityPattern = /\b(?:arsehole|asshole|bastard|bellend|bitch|bullshit|cunt|dickhead|douche(?:bag)?|fuck(?:er|ing|ed|s)?|knobhead|motherfucker|prick|shit(?:ty|head)?|slut|tosser|twat|wanker|whore)\b/i;
// Low-intensity everyday wording is allowed. Directed "off" phrases and direct
// insults remain blocked; severity and context matter more than a raw word list.
const targetedMildProfanityPattern = /\b(?:(?:bugger|piss|sod)\s+off|(?:you(?:\s+)?re|you\s+are|ur|u\s+r)\s+(?:a\s+)?(?:bugger|sod|bollocks|crap)|(?:you(?:\s+)?re|you\s+are|ur|u\s+r)\s+(?:talking|speaking)\s+bollocks)\b/i;
const emailAddressPattern = /\b[A-Z0-9._%+-]{1,64}@[A-Z0-9.-]+\.[A-Z]{2,63}\b/i;
const ukPhoneNumberPattern = /(?:\+44(?:[\s().-]*0)?[\s().-]*|(?<!\d)0)(?:[\s().-]*\d){9,10}(?!\d)/;
const labelledSecretPattern = /\b(?:password|passcode|api[\s_-]?key|access[\s_-]?token|refresh[\s_-]?token|secret)\s*[:=]\s*[^\s,;]{6,}/i;
const targetedProfanityPattern = /\b(?:(?:you(?:\s+)?re|you\s+are|ur|u\s+r(?:e)?)\s+(?:a\s+)?dick|what\s+a\s+dick|(?:that(?:s|\s+s|\s+is|\s+was)|such)\s+(?:a\s+)?dick\s+move)\b/i;
const identitySlurPattern = /\b(?:fag(?:got)?|retard(?:ed)?|spastic|trann(?:y|ie))\b/i;
// High-severity racial slurs are blocked independently from contextual abuse
// rules. They are never acceptable in public Comms, including reclaimed or
// obfuscated uses, so they do not receive a contextual allow-list.
const severeHateSpeechPattern = /\b(?:n[i1!][gq]{2}[e3]r|n[i1!][gq]{2}[a@])s?\b/i;
const targetedIdentityAbusePattern = /\b(?:you(?:\s+)?re|you\s+are|ur|u\s+r(?:e)?)\s+(?:a\s+)?(?:gay|fag(?:got)?|homo|retard(?:ed)?)\b/i;
const contextualAmbiguousAbusePattern = /\b(?:(?:you(?:\s+)?re|you\s+are|ur|u\s+r(?:e)?)(?:\s+such)?\s+(?:a\s+)?|what\s+a\s+|such\s+a\s+)(?:homo|pussy)\b/i;
const possessiveIdentityInsultPattern = /\b(?:your|ur)\s+(?:a\s+)?(?:g(?:ay|[4@]y)?|ay|fag(?:got)?|homo|retard(?:ed)?)\s*[.!?]*\s*$/i;
// Direct homophobic insults that are unambiguous in an English-only chat. The
// native-script guard above rejects every non-Latin-script message before
// storage; this list covers common Latin-script and transliterated bypasses.
// Neutral identity words (for example, gay, lesbian, trans, or queer) are not
// included here and must continue to be assessed by the contextual rules.
const homophobicAbusePattern = /\b(?:baitola|buzerant|ciota|froci[oa]|ibne|joto|marica|maricon(?:es)?|pede|pidor(?:as)?|poponar|ricchione|schwuchtel|viado)\b/i;
const sexualHarassmentPattern = /\b(?:clit|(?:nice|big|small|show|touch|your|ur|my)\s+cock|suck\s+(?:my|your|ur)\s+(?:mum|mom|mother|dick|cock)|(?:your|ur)\s+(?:mum|mom|mother)\s+(?:is|was)\s+a\s+(?:slut|whore))\b/i;
const compoundHarassmentPattern = /\b(?:g(?:a|@|4)y(?:head|[-_./\\]+head)|ginger[\W_]*(?:knob(?:head)?|twat|prick))\b/i;
// Common profanity and insults that are often pasted into English-language
// chat in another language. This supplements the script/phrase guards above;
// it is not represented as a complete global language catalogue.
const multilingualAbusePattern = /\b(?:amcik|arrombado|arschloch|bakayaro|batard|bhenchod|blyat|cabron|caralho|cazzo|chinga(?:do)?|chuj|chutiya|coglione|cojones|connard|connasse|encule|fdp|filho\s+da\s+puta|fotze|gaesaekki|gilipollas|hijo\s+(?:de\s+)?puta|hurensohn|imbecil|jeba[ck]|joder|kuso|kurwa|kurva|madarchod|merde|mierda|mudak|orospu|otario|pendejo|pierdol|pizda|puta|putain|puto|salope|scheisse|schei(?:ss|ß)e|siktir|skurwysyn|ssibal|stronzo|suka|vaffanculo|verga|wichser|yeban?|yob[a-z]*)\b/i;
const severeAbusePattern = /\b(?:kill yourself|kys|doxx?|swat(?:ting)?|rape threat)\b/i;
// A separate expression catches blocked roots when their letters are
// deliberately separated. It never collapses arbitrary words, so ordinary
// text such as "Scunthorpe" remains safe from false matches.
const obfuscatedProfanityPattern =
  /(?<![a-z0-9])(?:a[\W_]*r[\W_]*s[\W_]*e[\W_]*h[\W_]*o[\W_]*l[\W_]*e|a[\W_]*s[\W_]*s[\W_]*h[\W_]*o[\W_]*l[\W_]*e|b[\W_]*a[\W_]*s[\W_]*t[\W_]*a[\W_]*r[\W_]*d|b[\W_]*[i1!][\W_]*t[\W_]*c[\W_]*h|b[\W_]*u[\W_]*l[\W_]*l[\W_]*s[\W_]*h[\W_]*[i1!][\W_]*t|c[\W_]*l[\W_]*[i1!][\W_]*t|c[\W_]+o[\W_]*c[\W_]*k|c[\W_]*o[\W_]+c[\W_]*k|c[\W_]*o[\W_]*c[\W_]+k|c[\W_]*u[\W_]*n[\W_]*t|d[\W_]*[i1!][\W_]*c[\W_]*k[\W_]*h[\W_]*e[\W_]*a[\W_]*d|f[\W_]*a[\W_]*g(?:[\W_]*g[\W_]*o[\W_]*t)?|f[\W_]*u[\W_]*c[\W_]*k(?:[\W_]*(?:e[\W_]*r|i[\W_]*n[\W_]*g|e[\W_]*d|s))?|h(?:[\W_]+o[\W_]*m[\W_]*o|[\W_]*o[\W_]+m[\W_]*o|[\W_]*o[\W_]*m[\W_]+o)|m[\W_]*o[\W_]*t[\W_]*h[\W_]*e[\W_]*r[\W_]*f[\W_]*u[\W_]*c[\W_]*k[\W_]*e[\W_]*r|p[\W_]*r[\W_]*[i1!][\W_]*c[\W_]*k|r[\W_]*e[\W_]*t[\W_]*a[\W_]*r[\W_]*d(?:[\W_]*e[\W_]*d)?|s[\W_]*h[\W_]*[i1!][\W_]*t(?:[\W_]*(?:t[\W_]*y|h[\W_]*e[\W_]*a[\W_]*d))?|t[\W_]*r[\W_]*a[\W_]*n[\W_]*n(?:[\W_]*y|[\W_]*i[\W_]*e)|t[\W_]*w[\W_]*a[\W_]*t|w[\W_]*a[\W_]*n[\W_]*k[\W_]*e[\W_]*r)(?![a-z0-9])/i;
const obfuscatedSevereHateSpeechPattern =
  /(?<![a-z0-9])n[\W_]*[i1!][\W_]*[gq][\W_]*[gq][\W_]*(?:[e3][\W_]*r|[a@])s?(?![a-z0-9])/i;
const obfuscatedHomophobicAbusePattern =
  /(?<![a-z0-9])(?:b[\W_]*a[\W_]*i[\W_]*t[\W_]*o[\W_]*l[\W_]*a|b[\W_]*u[\W_]*z[\W_]*e[\W_]*r[\W_]*a[\W_]*n[\W_]*t|c[\W_]*i[\W_]*o[\W_]*t[\W_]*a|f[\W_]*r[\W_]*o[\W_]*c[\W_]*i[\W_]*[oa]|i[\W_]*b[\W_]*n[\W_]*e|j[\W_]*o[\W_]*t[\W_]*o|m[\W_]*a[\W_]*r[\W_]*i[\W_]*c[\W_]*[ao][\W_]*n?(?:[\W_]*e[\W_]*s)?|p[\W_]*e[\W_]*d[\W_]*e|p[\W_]*i[\W_]*d[\W_]*o[\W_]*r(?:[\W_]*a[\W_]*s)?|p[\W_]*o[\W_]*p[\W_]*o[\W_]*n[\W_]*a[\W_]*r|r[\W_]*i[\W_]*c[\W_]*c[\W_]*h[\W_]*i[\W_]*o[\W_]*n[\W_]*e|s[\W_]*c[\W_]*h[\W_]*w[\W_]*u[\W_]*c[\W_]*h[\W_]*t[\W_]*e[\W_]*l|v[\W_]*i[\W_]*a[\W_]*d[\W_]*o)(?![a-z0-9])/i;

type SendInput = { channelSlug?: unknown; clientRequestId?: unknown; body?: unknown; replyTo?: unknown; forwardFrom?: unknown };
type ReportInput = { messageId?: unknown; reason?: unknown };
type ModerateInput = { messageId?: unknown; action?: unknown; reason?: unknown };
type SendChannel = {
  id: string;
  kind: "public" | "private_group";
  visibility: "public" | "private_group";
};

export function readDznCommsLiveFlags(env: Env, request?: Request) {
  const enabled = booleanFlag(env.DZN_COMMS_LIVE_ENABLED);
  const scope = clean(env.DZN_COMMS_LIVE_SCOPE, 32).toLowerCase();
  const sessionSecretReady = typeof env.SESSION_SECRET === "string" && env.SESSION_SECRET.length >= 32;
  const ledgerSecretReady = typeof env.DZN_COMMS_LEDGER_SECRET === "string" && env.DZN_COMMS_LEDGER_SECRET.length >= 32;
  const secretReady = sessionSecretReady && ledgerSecretReady;
  const localRequest = request ? isLocalRequest(request) : false;
  return { enabled: enabled && secretReady && (scope === "production" || (scope === "local_test" && localRequest)), scope, secretReady, localRequest };
}

export function readDznCommsOwnerModerationFlags(env: Env, request?: Request) {
  return readScopedFlag(env.DZN_COMMS_OWNER_MODERATION_ENABLED, env.DZN_COMMS_OWNER_MODERATION_SCOPE, request);
}

export function readDznCommsRetentionFlags(env: Env, request?: Request) {
  return readScopedFlag(env.DZN_COMMS_RETENTION_ENABLED, env.DZN_COMMS_RETENTION_SCOPE, request);
}

export function readDznCommsOwnerArchiveFlags(env: Env, request?: Request) {
  const archive = readScopedFlag(env.DZN_COMMS_OWNER_ARCHIVE_ENABLED, env.DZN_COMMS_OWNER_ARCHIVE_SCOPE, request);
  const retention = readDznCommsRetentionFlags(env, request);
  return { ...archive, enabled: archive.enabled && retention.enabled, retentionReady: retention.enabled };
}

export function readDznCommsPrivateGroupFlags(env: Env, request?: Request) {
  const live = readDznCommsLiveFlags(env, request);
  return { ...live, enabled: live.enabled && booleanFlag(env.DZN_COMMS_PRIVATE_GROUPS_ENABLED) };
}

export function moderateDznCommsBody(value: unknown, options: { recentBodies?: readonly string[] } = {}) {
  if (typeof value !== "string") return { decision: "block" as const, code: "INVALID_MESSAGE", body: "" };
  const body = value.normalize("NFKC").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  const codePoints = [...body].length;
  const bytes = new TextEncoder().encode(body).byteLength;
  if (!body || codePoints > MAX_BODY_CODE_POINTS || bytes > MAX_BODY_BYTES) {
    return { decision: "block" as const, code: "INVALID_MESSAGE", body: "" };
  }
  const folded = foldForModeration(body);
  const compact = compactForModeration(folded);
  const recentBodies = (options.recentBodies ?? []).filter((item): item is string => typeof item === "string").slice(-RECENT_CONTEXT_MESSAGE_COUNT);
  const recentFolded = recentBodies.map(foldForModeration);
  const recentCompact = recentFolded.map(compactForModeration);
  const hasCurrentNonEnglishPhrase = nonEnglishPhrasePattern.test(compact) || likelyNonEnglishPhrasePattern.test(compact);
  const hasCrossMessageNonEnglishPhrase = recentCompact.slice(-1).some((recent) => {
    const lastWord = recent.trim().split(/\s+/).at(-1);
    return Boolean(lastWord && (nonEnglishPhrasePattern.test(`${lastWord} ${compact}`) || likelyNonEnglishPhrasePattern.test(`${lastWord} ${compact}`)));
  });
  if (labelledSecretPattern.test(body) || /mfa\.[a-z0-9_-]{20,}|[a-z0-9_-]{24,}\.[a-z0-9_-]{6}\.[a-z0-9_-]{20,}/i.test(body)) {
    return { decision: "block" as const, code: "SECRET_DETECTED", body: "" };
  }
  if (emailAddressPattern.test(body) || ukPhoneNumberPattern.test(body)) {
    return { decision: "block" as const, code: "PERSONAL_INFO_BLOCKED", body: "" };
  }
  if (containsExternalLink(body)) {
    return { decision: "block" as const, code: "EXTERNAL_LINK_BLOCKED", body: "" };
  }
  if (/(.)\1{14,}/u.test(body)) {
    return { decision: "block" as const, code: "SPAM_BLOCKED", body: "" };
  }
  if (matchesCurrentOrSplitMessage(severeAbusePattern, compact, recentCompact)) {
    return { decision: "timeout" as const, code: "SAFETY_TIMEOUT", body: "" };
  }
  const translatedBody = localEnglishTranslations.get(compact.trim().replace(/\s+/g, " ").replace(/[.!?]+$/g, ""));
  if (translatedBody) {
    return { decision: "allow" as const, code: "MESSAGE_TRANSLATED", body: translatedBody };
  }
  const explainsForeignPhrase = foreignPhraseExplanationPattern.test(body);
  if ((nonLatinScriptPattern.test(body) && !explainsForeignPhrase) || ((hasCurrentNonEnglishPhrase || hasCrossMessageNonEnglishPhrase) && !explainsForeignPhrase) || nonEnglishGreetingOnlyPattern.test(compact.trim())) {
    return { decision: "block" as const, code: "ENGLISH_ONLY", body: "" };
  }
  const blockedLanguage = [
    matchesCurrentOrSplitMessage(profanityPattern, compact, recentCompact),
    matchesCurrentOrSplitMessage(targetedMildProfanityPattern, compact, recentCompact),
    matchesCurrentOrSplitMessage(identitySlurPattern, compact, recentCompact),
    matchesCurrentOrSplitMessage(severeHateSpeechPattern, compact, recentCompact),
    matchesCurrentOrSplitMessage(targetedProfanityPattern, compact, recentCompact),
    matchesCurrentOrSplitMessage(targetedIdentityAbusePattern, compact, recentCompact),
    matchesCurrentOrSplitMessage(contextualAmbiguousAbusePattern, compact, recentCompact),
    matchesCurrentOrSplitMessage(possessiveIdentityInsultPattern, compact, recentCompact),
    matchesCurrentOrSplitMessage(homophobicAbusePattern, compact, recentCompact),
    matchesCurrentOrSplitMessage(homophobicAbusePattern, folded, recentFolded),
    matchesCurrentOrSplitMessage(sexualHarassmentPattern, compact, recentCompact),
    matchesCurrentOrSplitMessage(compoundHarassmentPattern, folded, recentFolded),
    matchesCurrentOrSplitMessage(multilingualAbusePattern, compact, recentCompact),
    matchesCurrentOrSplitMessage(obfuscatedProfanityPattern, folded, recentFolded),
    matchesCurrentOrSplitMessage(obfuscatedSevereHateSpeechPattern, folded, recentFolded),
    matchesCurrentOrSplitMessage(obfuscatedHomophobicAbusePattern, folded, recentFolded),
  ].some(Boolean);
  if (blockedLanguage) {
    return { decision: "block" as const, code: "LANGUAGE_FILTERED", body: "" };
  }
  return { decision: "allow" as const, code: "MESSAGE_ALLOWED", body };
}

export function safeDznCommsDisplayName(value: unknown) {
  const candidate = clean(value, 60).replace(/[\u0000-\u001f\u007f]/g, "");
  if (!candidate) return "DZN Player";
  const moderated = moderateDznCommsBody(candidate);
  return moderated.decision === "allow" && moderated.code === "MESSAGE_ALLOWED" ? moderated.body : "DZN Player";
}

function containsExternalLink(value: string) {
  const candidates = value.match(/(?:https?:\/\/|www\.)[^\s<>{}\[\]]+|(?<![a-z0-9_.@-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})\b(?:\/[^\s<>{}\[\]]*)?/gi) ?? [];
  for (const raw of candidates) {
    const candidate = raw.replace(/[),.!?;:]+$/g, "");
    try {
      const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate) ? candidate : `https://${candidate}`);
      const hostname = url.hostname.toLowerCase().replace(/^www\./, "");
      if (url.username || url.password || url.port) return true;
      if (hostname === "dayz-network.com" || hostname === "dzn-network.pages.dev") continue;
      return true;
    } catch {
      return true;
    }
  }
  return false;
}

function matchesCurrentOrSplitMessage(pattern: RegExp, current: string, previous: readonly string[]) {
  if (pattern.test(current)) return true;
  if (!previous.length) return false;
  // Messages are in send order. Keep the whole contiguous window, but only
  // act on a match that includes text from this message.
  const history = previous.join(" ");
  const boundary = history.length + 1;
  const joined = `${history} ${current}`;
  const safeFlags = pattern.flags.replace(/[gy]/g, "");
  const matcher = new RegExp(pattern.source, `${safeFlags}g`);
  let match: RegExpExecArray | null;
  while ((match = matcher.exec(joined)) !== null) {
    if (match.index >= boundary) break;
    if (match.index + match[0].length > boundary) return true;
    // A match wholly in history can overlap the start of a new one.
    matcher.lastIndex = match.index + 1;
  }
  return false;
}
export async function handleDznCommsSend(request: Request, env: Env, onMention?: (id: string) => void) {
  if (request.method !== "POST") return methodNotAllowed();
  if (!readDznCommsLiveFlags(env, request).enabled) return unavailable();
  if (!sameOrigin(request)) return error(403, "CROSS_ORIGIN", "Cross-origin chat requests are not allowed.");
  const user = await getSessionUser(env, request);
  if (!user) return error(401, "UNAUTHORIZED", "Log in with Discord to join DZN Comms.");
  const parsed = await readBoundedJson<SendInput>(request, MAX_REQUEST_BYTES);
  if (!parsed.ok) return error(parsed.status, parsed.error, parsed.message);
  const link = parsed.value?.replyTo !== undefined ? "replyTo" : parsed.value?.forwardFrom !== undefined ? "forwardFrom" : null;
  const sourceId = link ? parsed.value[link] : "";
  if (typeof sourceId !== "string" || (link && !/^[\w-]{1,120}$/.test(sourceId))
    || !exactKeys(parsed.value, ["channelSlug", "clientRequestId", "body", ...(link ? [link] : [])])) return error(400, "INVALID_REQUEST", "Chat request fields are invalid.");
  const channelSlug = clean(parsed.value.channelSlug, 64).toLowerCase();
  const requestId = clean(parsed.value.clientRequestId, 80);
  if (!/^[a-z0-9-]{1,64}$/.test(channelSlug) || !/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)) {
    return error(400, "INVALID_REQUEST", "Choose an available DZN Comms channel and retry.");
  }
  const db = requireDb(env);
  const ownerArchiveEnabled = readDznCommsOwnerArchiveFlags(env, request).enabled;
  const channel = await readSendChannel(db, channelSlug);
  if (!channel) {
    return channelSlug === "global-chat"
      ? error(503, "CHAT_NOT_READY", "Global Chat is not ready yet.")
      : privateGroupUnavailable();
  }
  if (channel.kind === "private_group") {
    if (!readDznCommsPrivateGroupFlags(env, request).enabled) return privateGroupUnavailable();
    if (!await hasActivePrivateGroupMembership(db, channel.id, user.id)) return privateGroupUnavailable();
  }
  const bodyHash = await keyedDigest(link ? JSON.stringify([link, sourceId, parsed.value.body]) : typeof parsed.value.body === "string" ? parsed.value.body : "", env.DZN_COMMS_LEDGER_SECRET!);
  const actorReceiptKey = await receiptDigest(user.id, requestId, env.DZN_COMMS_LEDGER_SECRET!);
  const actorRateKey = await rateLimitDigest(user.id, env.DZN_COMMS_LEDGER_SECRET!);
  const actorAttemptKey = await attemptLimitDigest(user.id, env.DZN_COMMS_LEDGER_SECRET!);
  const now = new Date();
  const minuteBucket = now.toISOString().slice(0, 16);
  try {
    await allocateAttemptSlot(db, actorAttemptKey, minuteBucket).run();
  } catch (cause) {
    if (isQuotaConstraintError(cause)) return error(429, "RATE_LIMITED", "Too many chat attempts were made. Wait a moment and retry.");
    return error(503, "CHAT_STORAGE_UNAVAILABLE", "Global Chat could not verify this attempt. Retry shortly.");
  }
  const replay = await readReceipt(db, actorReceiptKey, channel, user.id, requestId);
  if (replay) {
    if (replay.body_hash !== bodyHash) return error(409, "REQUEST_ID_CONFLICT", "This retry ID was already used for different text.");
    return receiptResponse(replay, true);
  }
  if (channel.kind === "private_group" && !await hasActivePrivateGroupMembership(db, channel.id, user.id)) {
    return error(403, "PRIVATE_GROUP_ACCESS_REVOKED", "Your access to this private DZN Comms group has changed.");
  }
  const timeout = await db.prepare("SELECT expires_at FROM dzn_comms_timeouts WHERE actor_user_id = ? AND julianday(expires_at) > julianday('now') LIMIT 1").bind(user.id).first<{ expires_at: string }>();
  if (timeout) return error(423, "CHAT_TIMEOUT", "Chat is temporarily unavailable for this account.");
  // The destination check alone is insufficient. Do not let a sender probe inaccessible messages.
  let sourceLabel = "authenticated_web_chat";
  if (link) {
    const source = await db.prepare(`SELECT m.channel_id, m.body FROM dzn_comms_messages m
      JOIN dzn_comms_channels c ON c.id=m.channel_id AND c.is_readable=1
      WHERE m.id=? AND m.visibility_state='visible' AND (m.expires_at IS NULL OR julianday(m.expires_at)>julianday('now'))
      AND ((c.kind='public' AND c.visibility='public' AND c.slug='global-chat')
        OR (?=1 AND c.kind='private_group' AND c.visibility='private_group' AND EXISTS (
          SELECT 1 FROM dzn_comms_private_group_members WHERE channel_id=c.id AND user_id=? AND membership_state='active')))`)
      .bind(sourceId, Number(readDznCommsPrivateGroupFlags(env, request).enabled), user.id).first<{ channel_id: string; body: string }>();
    if (!source || (link === "replyTo" ? source.channel_id !== channel.id : source.body !== parsed.value.body)
      || moderateDznCommsBody(source.body).decision !== "allow") return error(404, "SOURCE_UNAVAILABLE", "The original message changed or is unavailable.");
    sourceLabel = link === "replyTo" ? "reply:" + sourceId : "forwarded";
  }
  let recentBodies: string[];
  try {
    recentBodies = await readRecentVisibleBodies(db, channel.id, user.id);
  } catch {
    return error(503, "CHAT_STORAGE_UNAVAILABLE", "Global Chat could not verify recent message context. Retry shortly.");
  }
  const moderated = moderateDznCommsBody(parsed.value.body, { recentBodies });
  if (moderated.decision !== "allow") return storeRejected(db, user, actorReceiptKey, channel, requestId, bodyHash, moderated.decision, moderated.code);
  const problem = tagProblem(moderated.body);
  if (problem) return error(400, "INVALID_MENTION", problem);
  // A forward quotes the original text without alerting anyone in another room.
  const tags = link === "forwardFrom" ? [] : chatTags(moderated.body);
  const messageId = crypto.randomUUID();
  const receiptId = crypto.randomUUID();
  const expires = new Date(now.getTime() + 7 * 86_400_000).toISOString();
  const messageExpires = new Date(now.getTime() + MESSAGE_RETENTION_DAYS * 86_400_000).toISOString();
  try {
    const mentions = [];
    if (tags.length) {
      const secret = env.DZN_COMMS_LEDGER_SECRET!;
      const senderKey = await keyedDigest(JSON.stringify(["tag-sender", user.id]), secret);
      for (const tag of tags) {
        const candidate = mentionCandidate(channel);
        const params = [channel.id, tag.name];
        const person = await db.prepare(candidate).bind(...params).first<{ recipient: string | null }>();
        if (!person?.recipient || person.recipient === user.id) return unavailableMention();
        const pairKey = await keyedDigest(JSON.stringify(["tag-pair", user.id, person.recipient]), secret);
        // Recheck eligibility inside the write transaction. A change between
        // lookup and send must roll back the message, receipt and all quotas.
        mentions.push(db.prepare(`INSERT INTO dzn_comms_mentions (message_id,recipient_user_id)
          SELECT id, CASE WHEN (${candidate})=? THEN ? END FROM dzn_comms_messages WHERE id=?`)
          .bind(...params, person.recipient, person.recipient, messageId),
          mentionSlot(db, messageId, senderKey, 3),
          mentionSlot(db, messageId, pairKey, 1));
      }
    }
    const results = await db.batch([
      deleteExpiredReceipt(db, actorReceiptKey, channel.id, requestId),
      allocateSendSlot(db, actorRateKey, minuteBucket, now.toISOString()),
      db.prepare(`INSERT INTO dzn_comms_messages
        (id, channel_id, author_user_id, author_display_name, author_role_label, body, visibility_state, source_label, expires_at)
        SELECT ?, ?, ?, ?, 'Member', ?, 'visible', ?, ?
        WHERE (? = 'public' OR EXISTS (
          SELECT 1 FROM dzn_comms_private_group_members
          WHERE channel_id = ? AND user_id = ? AND membership_state = 'active'
        )) AND (? = '' OR EXISTS (
          SELECT 1 FROM dzn_comms_messages original JOIN dzn_comms_channels c ON original.channel_id=c.id
          WHERE original.id=? AND c.is_readable=1 AND original.visibility_state='visible'
            AND (original.expires_at IS NULL OR julianday(original.expires_at)>julianday('now'))
            AND ((?='forwarded' AND original.body=?) OR (?<>'forwarded' AND c.id=?))
            AND ((c.kind='public' AND c.slug='global-chat' AND c.visibility='public') OR
              (c.kind='private_group' AND c.visibility='private_group' AND EXISTS (
                SELECT 1 FROM dzn_comms_private_group_members WHERE channel_id=c.id AND user_id=? AND membership_state='active')))
        ))`).bind(messageId, channel.id, user.id, safeName(user), moderated.body, sourceLabel, messageExpires,
          channel.kind, channel.id, user.id, sourceId, sourceId, sourceLabel, moderated.body, sourceLabel, channel.id, user.id),
      db.prepare(`INSERT INTO dzn_comms_send_receipts
        (id, actor_receipt_key, channel_id, client_request_id, body_hash, decision, response_status, reason_code,
          message_id, send_rate_key, send_minute_bucket, send_slot, expires_at)
        SELECT ?, ?, ?, ?, ?, 'allow', 201, 'MESSAGE_ALLOWED', ?, ?, ?, slots.slot, ?
        FROM dzn_comms_send_slots AS slots
        JOIN dzn_comms_messages AS messages ON messages.id = ? AND messages.channel_id = ?
        WHERE slots.actor_rate_key = ? AND slots.minute_bucket = ? AND slots.accepted_at = ?
        LIMIT 1`).bind(receiptId, actorReceiptKey, channel.id, requestId, bodyHash, messageId, actorRateKey, minuteBucket, expires,
          messageId, channel.id, actorRateKey, minuteBucket, now.toISOString()),
      ...mentions,
      ...(ownerArchiveEnabled ? [archiveSnapshotStatement(db, messageId), archiveEventStatement(db, messageId, "sent", user.id)] : []),
    ]);
    if (link && Number(results[2]?.meta?.changes ?? 0) !== 1) return error(404, "SOURCE_UNAVAILABLE", "Message access changed.");
    if (channel.kind === "private_group" && Number(results[2]?.meta?.changes ?? 0) !== 1) {
      return error(403, "PRIVATE_GROUP_ACCESS_REVOKED", "Your access to this private DZN Comms group has changed.");
    }
  } catch (cause) {
    const concurrentReplay = await readReceipt(db, actorReceiptKey, channel, user.id, requestId);
    if (concurrentReplay?.body_hash === bodyHash) return receiptResponse(concurrentReplay, true);
    if (concurrentReplay) return error(409, "REQUEST_ID_CONFLICT", "This retry ID was already used for different text.");
    if (/constraint failed: dzn_comms_mentions\.recipient_user_id/i.test(String(cause))) return unavailableMention();
    if (tags.length && isQuotaConstraintError(cause)) {
      return error(429, "RATE_LIMITED", "Slow down. Wait 5 seconds between messages. Tag up to 3 people per minute, each person once.");
    }
    if (isQuotaConstraintError(cause)) return error(429, "RATE_LIMITED", "Wait five seconds before sending another message.");
    return error(503, "CHAT_STORAGE_UNAVAILABLE", "Global Chat could not store that message. Retry shortly.");
  }
  // Only an accepted, committed new message can schedule delivery. Receipt replays return above.
  if (tags.length) onMention?.(messageId);
  return json({ ok: true, code: "MESSAGE_SENT", message_id: messageId, replayed: false }, { status: 201, headers: privateNoStoreHeaders() });
}

function unavailableMention() {
  return error(400, "MENTION_UNAVAILABLE", "Choose another person from this chat’s @ list, or remove the tag.");
}

// Names are resolved only within the authorised room, never via a global
// account search. Fail closed on ambiguous names, renamed users and leavers.
function mentionCandidate(channel: SendChannel) {
  return channel.kind === "private_group"
    ? `SELECT CASE WHEN count(*)=1 THEN min(u.id) END AS recipient
       FROM dzn_comms_private_group_members p JOIN users u ON u.id=p.user_id
       WHERE p.channel_id=? AND u.username=? COLLATE NOCASE AND p.membership_state='active'`
    : `SELECT CASE WHEN count(DISTINCT u.id)=1 THEN min(u.id) END AS recipient
       FROM dzn_comms_messages speaker JOIN users u ON u.id=speaker.author_user_id
       WHERE speaker.channel_id=? AND speaker.author_display_name=? COLLATE NOCASE
         AND speaker.visibility_state='visible' AND speaker.author_display_name=u.username COLLATE NOCASE
         AND (speaker.expires_at IS NULL OR julianday(speaker.expires_at)>julianday('now'))`;
}

// Pseudonymous, domain-separated keys share the existing short-lived ledger.
// Check each tag in the same D1 batch, even across tabs, rooms and deletions.
function mentionSlot(db: D1Database, messageId: string, key: string, limit: number) {
  return db.prepare(`INSERT INTO dzn_comms_send_slots(actor_rate_key,minute_bucket,slot,accepted_at)
    SELECT ?, strftime('%Y-%m-%dT%H:%M','now'),
      (SELECT CASE WHEN count(*) < ? THEN count(*) FILTER (WHERE minute_bucket=strftime('%Y-%m-%dT%H:%M','now'))+1 END FROM dzn_comms_send_slots
       WHERE actor_rate_key=? AND accepted_at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-60 seconds')),
      strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE EXISTS (SELECT 1 FROM dzn_comms_messages WHERE id=?)`).bind(key, limit, key, messageId);
}

export async function handleDznCommsReport(request: Request, env: Env) {
  if (request.method !== "POST") return methodNotAllowed();
  if (!readDznCommsLiveFlags(env, request).enabled) return unavailable();
  if (!sameOrigin(request)) return error(403, "CROSS_ORIGIN", "Cross-origin report requests are not allowed.");
  const user = await getSessionUser(env, request);
  if (!user) return error(401, "UNAUTHORIZED", "Log in with Discord to report a message.");
  const parsed = await readBoundedJson<ReportInput>(request, 2_048);
  if (!parsed.ok) return error(parsed.status, parsed.error, parsed.message);
  if (!exactKeys(parsed.value, ["messageId", "reason"])) return error(400, "INVALID_REPORT", "Report request fields are invalid.");
  const messageId = clean(parsed.value.messageId, 80);
  const reason = clean(parsed.value.reason, 40);
  if (!messageId || !reportReasons.has(reason)) return error(400, "INVALID_REPORT", "Choose a valid report reason.");
  const db = requireDb(env);
  const message = await db.prepare(`SELECT messages.id, messages.author_user_id,
      channels.id AS channel_id, channels.kind, channels.visibility
    FROM dzn_comms_messages AS messages
    JOIN dzn_comms_channels AS channels ON channels.id = messages.channel_id
    WHERE messages.id = ? AND messages.visibility_state = 'visible'
      AND ((channels.slug = 'global-chat' AND channels.kind = 'public' AND channels.visibility = 'public')
        OR (channels.kind = 'private_group' AND channels.visibility = 'private_group'))
    LIMIT 1`).bind(messageId).first<SendChannel & { author_user_id: string | null; channel_id: string }>();
  if (!message || message.author_user_id === user.id) return error(400, "INVALID_REPORT", "That message cannot be reported by this account.");
  if (message.kind === "private_group") {
    if (!readDznCommsPrivateGroupFlags(env, request).enabled) return error(400, "INVALID_REPORT", "That message cannot be reported by this account.");
    if (!await hasActivePrivateGroupMembership(db, message.channel_id, user.id)) return error(400, "INVALID_REPORT", "That message cannot be reported by this account.");
  }
  const dbReport = await db.prepare("SELECT id FROM dzn_comms_reports WHERE message_id = ? AND reporter_user_id = ? LIMIT 1").bind(messageId, user.id).first<{ id: string }>();
  if (dbReport) return json({ ok: true, code: "REPORT_RECEIVED", replayed: true }, { status: 202, headers: privateNoStoreHeaders() });
  const now = new Date();
  const reportId = crypto.randomUUID();
  const captureReport = readDznCommsOwnerArchiveFlags(env, request).enabled;
  try {
    const results = await db.batch([
      allocateReportSlot(db, user.id, now.toISOString().slice(0, 16)),
      db.prepare(`INSERT INTO dzn_comms_reports (id, message_id, reporter_user_id, reason_code)
        SELECT ?, id, ?, ? FROM dzn_comms_messages
        WHERE id=? AND visibility_state='visible' AND (expires_at IS NULL OR julianday(expires_at)>julianday('now'))
          AND (? = 'public' OR EXISTS (
            SELECT 1 FROM dzn_comms_private_group_members
            WHERE channel_id = ? AND user_id = ? AND membership_state = 'active'
          ))`).bind(reportId, user.id, reason, messageId, message.kind, message.channel_id, user.id),
      ...(captureReport ? [db.prepare(`INSERT INTO dzn_comms_report_snapshots(report_id,message_id,body)
        SELECT r.id,r.message_id,m.body FROM dzn_comms_reports r
        JOIN dzn_comms_messages m ON m.id=r.message_id
        JOIN dzn_comms_owner_message_archive a ON a.message_id=m.id
        WHERE r.id=? AND julianday(a.retained_until)>julianday('now')`).bind(reportId)] : []),
    ]);
    if (message.kind === "public" && Number(results[1]?.meta?.changes ?? 0) !== 1) return error(400, "INVALID_REPORT", "That message is unavailable.");
    if (message.kind === "private_group" && Number(results[1]?.meta?.changes ?? 0) !== 1) {
      return error(403, "PRIVATE_GROUP_ACCESS_REVOKED", "Your access to this private DZN Comms group has changed.");
    }
  } catch (cause) {
    const replay = await db.prepare("SELECT id FROM dzn_comms_reports WHERE message_id = ? AND reporter_user_id = ? LIMIT 1").bind(messageId, user.id).first<{ id: string }>();
    if (!replay && isQuotaConstraintError(cause)) return error(429, "REPORT_RATE_LIMITED", "Too many reports were sent. Wait a moment and retry.");
    if (!replay) return error(503, "REPORT_STORAGE_UNAVAILABLE", "That report could not be stored. Retry shortly.");
  }
  return json({ ok: true, code: "REPORT_RECEIVED" }, { status: 202, headers: privateNoStoreHeaders() });
}

export async function handleDznCommsSelfDelete(request: Request, env: Env, messageIdInput: string) {
  if (request.method !== "DELETE" && request.method !== "PATCH") return methodNotAllowed();
  if (!readDznCommsLiveFlags(env, request).enabled || !readDznCommsOwnerArchiveFlags(env, request).enabled) return unavailable();
  if (!sameOrigin(request)) return error(403, "CROSS_ORIGIN", "Cross-origin chat requests are not allowed.");
  const user = await getSessionUser(env, request);
  if (!user) return error(401, "UNAUTHORIZED", "Log in with Discord to manage your messages.");
  const messageId = clean(messageIdInput, 80);
  if (!messageId) return error(404, "MESSAGE_NOT_FOUND", "That message is unavailable.");
  const db = requireDb(env);
  const target = await db.prepare(`SELECT messages.id, messages.body, channels.kind, channels.id AS channel_id
    FROM dzn_comms_messages AS messages
    JOIN dzn_comms_channels AS channels ON channels.id = messages.channel_id
    WHERE messages.id = ? AND messages.author_user_id = ? AND messages.visibility_state = 'visible'
      AND channels.is_readable = 1 AND (messages.expires_at IS NULL OR julianday(messages.expires_at)>julianday('now'))
      AND ((channels.slug = 'global-chat' AND channels.kind = 'public' AND channels.visibility = 'public')
        OR (channels.kind = 'private_group' AND channels.visibility = 'private_group'))
    LIMIT 1`).bind(messageId, user.id).first<{ id: string; body: string; kind: "public" | "private_group"; channel_id: string }>();
  if (!target || (target.kind === "private_group" && (!readDznCommsPrivateGroupFlags(env, request).enabled || !await hasActivePrivateGroupMembership(db, target.channel_id, user.id)))) {
    return error(404, "MESSAGE_NOT_FOUND", "That message is unavailable.");
  }
  if (request.method === "PATCH") {
    const parsed = await readBoundedJson<{body: unknown}>(request, MAX_REQUEST_BYTES);
    if (!parsed.ok) return error(parsed.status, parsed.error, parsed.message);
    if (!exactKeys(parsed.value, ["body"])) return error(400, "INVALID_REQUEST", "Only the message text can change.");
    try {
      await allocateAttemptSlot(db, await attemptLimitDigest(user.id, env.DZN_COMMS_LEDGER_SECRET!), new Date().toISOString().slice(0, 16)).run();
    } catch {
      return error(429, "RATE_LIMITED", "Please wait before editing again.");
    }
    const edit = moderateDznCommsBody(parsed.value.body, { recentBodies: await readRecentVisibleBodies(db, target.channel_id, user.id) });
    if (edit.decision !== "allow") return error(400, edit.code, rejectedCommsMessage(edit.decision, edit.code));
    const names = (body: string) => chatTags(body).map(tag => tag.name).join(",");
    if (tagProblem(edit.body) || names(edit.body) !== names(target.body)) {
      return error(400, "MENTION_EDIT", "Keep the original tags when editing. Send a new message to tag someone else.");
    }
    const [, changed] = await db.batch([
      archiveSnapshotStatement(db, messageId),
      db.prepare(`UPDATE dzn_comms_messages SET body=?, edited_at=CURRENT_TIMESTAMP
        WHERE id=? AND author_user_id=? AND visibility_state='visible' AND source_label<>'forwarded'
        AND (expires_at IS NULL OR julianday(expires_at)>julianday('now'))
        AND NOT EXISTS (SELECT 1 FROM dzn_comms_timeouts WHERE actor_user_id=? AND julianday(expires_at)>julianday('now'))
        AND (?='public' OR EXISTS (SELECT 1 FROM dzn_comms_private_group_members
          WHERE channel_id=? AND user_id=? AND membership_state='active'))`)
        .bind(edit.body, messageId, user.id, user.id, target.kind, target.channel_id, user.id),
    ]);
    if (Number(changed.meta?.changes) !== 1) return error(409, "MESSAGE_NO_CHANGE", "This message cannot be edited.");
    return json({ok:true, body:edit.body}, {headers:privateNoStoreHeaders()});
  }
  // Keep private archive deletion metadata tied to this request's visible-to-deleted transition.
  const results = await db.batch([
    archiveSnapshotStatement(db, messageId),
    db.prepare(`UPDATE dzn_comms_messages
      SET body = 'Message deleted.', author_user_id = NULL, author_display_name = 'DZN Safety',
          author_role_label = 'System', visibility_state = 'deleted', edited_at = CURRENT_TIMESTAMP
      WHERE id = ? AND author_user_id = ? AND visibility_state = 'visible'
        AND (?='public' OR EXISTS (SELECT 1 FROM dzn_comms_private_group_members
          WHERE channel_id=? AND user_id=? AND membership_state='active'))`).bind(messageId, user.id, target.kind, target.channel_id, user.id),
    db.prepare(`UPDATE dzn_comms_owner_message_archive
      SET deleted_at = CURRENT_TIMESTAMP, deleted_by_user_id = ?, deletion_kind = 'self_deleted'
      WHERE message_id = ? AND deleted_at IS NULL
        AND changes() = 1`).bind(user.id, messageId),
    archiveEventAfterTransitionStatement(db, messageId, "self_deleted", user.id),
    db.prepare(`UPDATE dzn_comms_send_receipts
      SET message_id = NULL, send_rate_key = NULL, send_minute_bucket = NULL, send_slot = NULL
      WHERE message_id = ?`).bind(messageId),
  ]);
  if (Number(results[1]?.meta?.changes ?? 0) !== 1 || Number(results[2]?.meta?.changes ?? 0) !== 1 || Number(results[3]?.meta?.changes ?? 0) !== 1) {
    return error(409, "MESSAGE_NO_CHANGE", "That message was already removed or is no longer available.");
  }
  return json({ ok: true, code: "MESSAGE_DELETED" }, { headers: privateNoStoreHeaders() });
}

export async function handleDznCommsModeration(request: Request, env: Env) {
  if (request.method === "GET") return handleDznCommsModerationQueue(request, env);
  if (request.method !== "POST") return methodNotAllowed();
  if (!readDznCommsOwnerModerationFlags(env, request).enabled) return unavailable();
  if (!sameOrigin(request)) return error(403, "CROSS_ORIGIN", "Cross-origin moderation requests are not allowed.");
  const auth = await requirePlatformOwner(env, request);
  if (!auth.ok) return auth.response;
  const parsed = await readBoundedJson<ModerateInput>(request, 2_048);
  if (!parsed.ok) return error(parsed.status, parsed.error, parsed.message);
  if (!exactKeys(parsed.value, ["messageId", "action", "reason"])) return error(400, "INVALID_MODERATION", "Moderation request fields are invalid.");
  const messageId = clean(parsed.value.messageId, 80);
  const action = clean(parsed.value.action, 32);
  const reason = clean(parsed.value.reason, 80);
  if (!messageId || !moderationActions.has(action) || !reason) return error(400, "INVALID_MODERATION", "Message, action and reason are required.");
  const state = action === "restore" ? "visible" : action === "delete" ? "deleted" : action === "hide" ? "hidden" : null;
  const db = requireDb(env);
  const target = await db.prepare(`SELECT messages.id, channels.kind
    FROM dzn_comms_messages AS messages
    JOIN dzn_comms_channels AS channels ON channels.id = messages.channel_id
    WHERE messages.id = ?
      AND ((channels.slug = 'global-chat' AND channels.kind = 'public' AND channels.visibility = 'public')
        OR (channels.kind = 'private_group' AND channels.visibility = 'private_group'))
    LIMIT 1`).bind(messageId).first<{ id: string; kind: "public" | "private_group" }>();
  if (!target || (target.kind === "private_group" && !readDznCommsPrivateGroupFlags(env, request).enabled)) {
    return error(404, "MESSAGE_NOT_FOUND", "That DZN Comms message is unavailable.");
  }
  const archiveEnabled = readDznCommsOwnerArchiveFlags(env, request).enabled;
  const statements: D1PreparedStatement[] = [];
  const auditId = crypto.randomUUID();
  if (state && archiveEnabled) statements.push(archiveSnapshotStatement(db, messageId));
  if (state === "deleted") statements.push(db.prepare("UPDATE dzn_comms_messages SET body = 'Message deleted.', author_user_id = NULL, author_display_name = 'DZN Safety', author_role_label = 'System', visibility_state = 'deleted', edited_at = CURRENT_TIMESTAMP WHERE id = ? AND visibility_state != 'deleted'").bind(messageId));
  else if (state) statements.push(db.prepare("UPDATE dzn_comms_messages SET visibility_state = ?, edited_at = CURRENT_TIMESTAMP WHERE id = ? AND visibility_state != 'deleted' AND visibility_state != ?").bind(state, messageId, state));
  if (action === "resolve_report" || action === "dismiss_report") statements.push(db.prepare("UPDATE dzn_comms_reports SET status = ?, resolved_at = CURRENT_TIMESTAMP, resolved_by_user_id = ? WHERE message_id = ? AND status = 'open'").bind(action === "resolve_report" ? "resolved" : "dismissed", auth.user.id, messageId));
  statements.push(db.prepare("INSERT INTO dzn_comms_moderation_audit (id, message_id, actor_user_id, action, reason_code) SELECT ?, ?, ?, ?, ? WHERE changes() > 0").bind(auditId, messageId, auth.user.id, action, reason));
  if (state && archiveEnabled) {
    statements.push(db.prepare(`UPDATE dzn_comms_owner_message_archive
      SET deleted_at = CASE WHEN ? = 'deleted' THEN CURRENT_TIMESTAMP ELSE deleted_at END,
          deleted_by_user_id = CASE WHEN ? = 'deleted' THEN ? ELSE deleted_by_user_id END,
          deletion_kind = CASE WHEN ? = 'deleted' THEN 'moderator_deleted' ELSE deletion_kind END
      WHERE message_id = ?
        AND (? != 'deleted' OR deleted_at IS NULL)`).bind(state, state, auth.user.id, state, messageId, state));
    if (state === "deleted") statements.push(archiveEventAfterTransitionStatement(db, messageId, "moderator_deleted", auth.user.id));
  }
  if (state === "deleted") {
    statements.push(db.prepare(`UPDATE dzn_comms_reports
      SET status = 'resolved', resolved_at = CURRENT_TIMESTAMP, resolved_by_user_id = ?
      WHERE message_id = ? AND status = 'open'
        AND EXISTS (SELECT 1 FROM dzn_comms_moderation_audit WHERE id = ?)`)
      .bind(auth.user.id, messageId, auditId));
    statements.push(db.prepare(`UPDATE dzn_comms_send_receipts
      SET message_id = NULL, send_rate_key = NULL, send_minute_bucket = NULL, send_slot = NULL
      WHERE message_id = ?
        AND EXISTS (SELECT 1 FROM dzn_comms_moderation_audit WHERE id = ?)`)
      .bind(messageId, auditId));
  }
  const results = await db.batch(statements);
  const mutationIndex = state && archiveEnabled ? 1 : 0;
  const auditIndex = mutationIndex + 1;
  if (Number(results[mutationIndex]?.meta?.changes ?? 0) < 1 || Number(results[auditIndex]?.meta?.changes ?? 0) !== 1) {
    return error(409, "MODERATION_NO_CHANGE", "That moderation action no longer changes the current message or report state.");
  }
  return json({ ok: true, code: "MODERATION_RECORDED" }, { headers: privateNoStoreHeaders() });
}

export async function handleDznCommsOwnerArchive(request: Request, env: Env) {
  if (request.method !== "GET") return methodNotAllowed();
  if (!readDznCommsOwnerArchiveFlags(env, request).enabled) return unavailable();
  const auth = await requirePlatformOwner(env, request);
  if (!auth.ok) return auth.response;
  const url = new URL(request.url);
  const query = clean(url.searchParams.get("query"), 80).toLowerCase();
  const filter = clean(url.searchParams.get("filter"), 16);
  const effectiveFilter = filter === "active" ? "visible" : filter || "all";
  if (effectiveFilter !== "all" && effectiveFilter !== "visible" && effectiveFilter !== "hidden" && effectiveFilter !== "deleted") {
    return error(400, "INVALID_ARCHIVE_FILTER", "Choose a valid archive filter.");
  }
  const cursor = decodeOwnerArchiveCursor(url.searchParams.get("cursor"));
  if (url.searchParams.has("cursor") && !cursor) {
    return error(400, "INVALID_ARCHIVE_CURSOR", "The archive cursor is invalid.");
  }
  if (!query) return error(400, "SEARCH_REQUIRED", "Enter a person, room or message to search.");
  const pattern = `%${escapeLike(query)}%`;
  const db = requireDb(env);
  const result = await db.prepare(`SELECT archive.message_id, channels.slug AS channel_slug, channels.name AS channel_name,
      CASE WHEN messages.edited_at IS NOT NULL AND messages.visibility_state IN ('visible','hidden') THEN messages.body END AS edited_body,
      (SELECT GROUP_CONCAT(DISTINCT snap.body) FROM dzn_comms_report_snapshots snap
        WHERE snap.message_id=archive.message_id AND snap.body<>archive.original_body) AS reported_body,
      archive.author_display_name, archive.author_role_label, archive.original_body, archive.sent_at,
      archive.deleted_at, archive.deletion_kind, users.username AS deleted_by_name,
      COALESCE(messages.visibility_state, CASE WHEN archive.deleted_at IS NOT NULL THEN 'deleted' ELSE 'unavailable' END) AS current_visibility_state
    FROM dzn_comms_owner_message_archive AS archive
    JOIN dzn_comms_channels AS channels ON channels.id = archive.channel_id
    LEFT JOIN dzn_comms_messages AS messages ON messages.id = archive.message_id
    LEFT JOIN users ON users.id = archive.deleted_by_user_id
    WHERE julianday(archive.retained_until) > julianday('now')
      AND (? = 'all' OR COALESCE(messages.visibility_state, CASE WHEN archive.deleted_at IS NOT NULL THEN 'deleted' ELSE 'unavailable' END) = ?)
      AND (lower(archive.author_display_name) LIKE ? ESCAPE '\\' OR lower(archive.original_body) LIKE ? ESCAPE '\\'
        OR lower(channels.name) LIKE ? ESCAPE '\\' OR lower(channels.slug) LIKE ? ESCAPE '\\'
        OR EXISTS (SELECT 1 FROM dzn_comms_report_snapshots snap WHERE snap.message_id=archive.message_id AND lower(snap.body) LIKE ? ESCAPE '\\')
        OR lower(messages.body) LIKE ? ESCAPE '\\' OR EXISTS (
          SELECT 1 FROM dzn_comms_private_group_members m JOIN users participant ON participant.id=m.user_id
          WHERE m.channel_id=channels.id AND lower(participant.username) LIKE ? ESCAPE '\\'))
      AND (? IS NULL OR julianday(archive.sent_at) < julianday(?)
        OR (julianday(archive.sent_at) = julianday(?) AND archive.message_id < ?))
    ORDER BY julianday(archive.sent_at) DESC, archive.message_id DESC
    LIMIT ?`).bind(
      effectiveFilter,
      effectiveFilter,
      pattern, pattern, pattern, pattern, pattern, pattern, pattern,
      cursor?.sentAt ?? null,
      cursor?.sentAt ?? null,
      cursor?.sentAt ?? null,
      cursor?.messageId ?? null,
      OWNER_ARCHIVE_PAGE_SIZE + 1,
    ).all<Record<string, unknown>>();
  const rows = (result.results ?? []).slice(0, OWNER_ARCHIVE_PAGE_SIZE);
  const lastRow = rows.at(-1);
  const nextCursor = (result.results ?? []).length > OWNER_ARCHIVE_PAGE_SIZE && lastRow
    ? encodeOwnerArchiveCursor(lastRow)
    : null;
  return json({
    ok: true,
    private: true,
    retention_days: MESSAGE_RETENTION_DAYS,
    rows,
    page: { limit: OWNER_ARCHIVE_PAGE_SIZE, has_more: nextCursor !== null, next_cursor: nextCursor },
  }, { headers: privateNoStoreHeaders() });
}

export async function handleDznCommsModerationQueue(request: Request, env: Env) {
  if (!readDznCommsOwnerModerationFlags(env, request).enabled) return unavailable();
  const auth = await requirePlatformOwner(env, request);
  if (!auth.ok) return auth.response;
  const db = requireDb(env);
  const privateGroupsEnabled = readDznCommsPrivateGroupFlags(env, request).enabled ? 1 : 0;
  const archiveEnabled = readDznCommsOwnerArchiveFlags(env, request).enabled;
  const reportQuery = archiveEnabled
    ? `SELECT messages.id AS message_id,
        CASE WHEN messages.visibility_state = 'deleted' THEN COALESCE(archive.author_display_name, messages.author_display_name) ELSE messages.author_display_name END AS author_display_name,
        COALESCE(GROUP_CONCAT(DISTINCT snapshot.body),
          CASE WHEN messages.visibility_state = 'deleted' THEN COALESCE(archive.original_body, messages.body) ELSE messages.body END) AS body,
        CASE WHEN COUNT(snapshot.report_id)>0 OR (messages.visibility_state = 'deleted' AND archive.message_id IS NOT NULL)
          THEN 'archive' ELSE 'public' END AS body_source,
        messages.visibility_state, messages.created_at, messages.expires_at,
        COUNT(reports.id) AS report_count, MIN(reports.created_at) AS first_reported_at,
        GROUP_CONCAT(DISTINCT reports.reason_code) AS reasons
      FROM dzn_comms_reports AS reports
      JOIN dzn_comms_messages AS messages ON messages.id = reports.message_id
      JOIN dzn_comms_channels AS channels ON channels.id = messages.channel_id
      LEFT JOIN dzn_comms_owner_message_archive AS archive ON archive.message_id = messages.id AND julianday(archive.retained_until)>julianday('now')
      LEFT JOIN dzn_comms_report_snapshots AS snapshot ON snapshot.report_id=reports.id AND snapshot.message_id=archive.message_id
      WHERE reports.status = 'open' AND (messages.expires_at IS NULL OR julianday(messages.expires_at)>julianday('now'))
        AND ((channels.slug = 'global-chat' AND channels.kind = 'public' AND channels.visibility = 'public')
          OR (? = 1 AND channels.kind = 'private_group' AND channels.visibility = 'private_group'))
      GROUP BY messages.id
      ORDER BY MIN(reports.created_at) ASC
      LIMIT 100`
    : `SELECT messages.id AS message_id, messages.author_display_name, messages.body,
        'public' AS body_source, messages.visibility_state, messages.created_at, messages.expires_at,
        COUNT(reports.id) AS report_count, MIN(reports.created_at) AS first_reported_at,
        GROUP_CONCAT(DISTINCT reports.reason_code) AS reasons
      FROM dzn_comms_reports AS reports
      JOIN dzn_comms_messages AS messages ON messages.id = reports.message_id
      JOIN dzn_comms_channels AS channels ON channels.id = messages.channel_id
      WHERE reports.status = 'open'
        AND ((channels.slug = 'global-chat' AND channels.kind = 'public' AND channels.visibility = 'public')
          OR (? = 1 AND channels.kind = 'private_group' AND channels.visibility = 'private_group'))
      GROUP BY messages.id
      ORDER BY MIN(reports.created_at) ASC
      LIMIT 100`;
  const [reports, audit] = await Promise.all([
    db.prepare(reportQuery).bind(privateGroupsEnabled).all<Record<string, unknown>>(),
    db.prepare(`SELECT audit.id, audit.message_id, audit.action, audit.reason_code, audit.created_at,
        users.username AS actor_name
      FROM dzn_comms_moderation_audit AS audit
      LEFT JOIN users ON users.id = audit.actor_user_id
      ORDER BY audit.created_at DESC, audit.id DESC
      LIMIT 100`).all<Record<string, unknown>>(),
  ]);
  return json({
    ok: true,
    source: "dzn_comms_owner_moderation",
    private: true,
    reports: reports.results ?? [],
    audit: audit.results ?? [],
    archive_available: archiveEnabled,
    retention: { message_days: MESSAGE_RETENTION_DAYS, deleted_body_erasure: true },
  }, { headers: privateNoStoreHeaders() });
}

export async function runDznCommsRetention(db: D1Database, now = new Date()) {
  const timestamp = now.toISOString();
  const slotCutoff = new Date(now.getTime() - RATE_SLOT_RETENTION_DAYS * 86_400_000).toISOString();
  const installedReactionTables = await db.prepare(`SELECT name FROM sqlite_master
    WHERE type = 'table' AND name IN ('dzn_comms_reaction_mutations', 'dzn_comms_reaction_rate_slots', 'dzn_comms_invitations', 'dzn_comms_push_devices')`).all<{ name: string }>();
  const reactionTables = new Set((installedReactionTables.results ?? []).map((row) => row.name));
  const ownerArchiveTable = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'dzn_comms_owner_message_archive'").first<{ name: string }>();
  const statements = [
    db.prepare(`UPDATE dzn_comms_messages
      SET body = 'Message expired.', author_user_id = NULL, author_display_name = 'DZN Safety',
          author_role_label = 'System', visibility_state = 'expired', edited_at = ?
      WHERE expires_at IS NOT NULL AND julianday(expires_at) <= julianday(?)
        AND visibility_state NOT IN ('deleted', 'expired')`).bind(timestamp, timestamp),
    db.prepare(`UPDATE dzn_comms_reports
      SET status = 'resolved', resolved_at = ?, resolved_by_user_id = NULL
      WHERE status = 'open' AND message_id IN (
        SELECT id FROM dzn_comms_messages WHERE visibility_state = 'expired'
      )`).bind(timestamp),
    db.prepare("DELETE FROM dzn_comms_send_receipts WHERE julianday(expires_at) <= julianday(?)").bind(timestamp),
    db.prepare("DELETE FROM dzn_comms_timeouts WHERE julianday(expires_at) <= julianday(?)").bind(timestamp),
    db.prepare("DELETE FROM dzn_comms_send_slots WHERE julianday(created_at) <= julianday(?)").bind(slotCutoff),
    db.prepare("DELETE FROM dzn_comms_attempt_slots WHERE julianday(created_at) <= julianday(?)").bind(slotCutoff),
    db.prepare("DELETE FROM dzn_comms_report_slots WHERE julianday(created_at) <= julianday(?)").bind(slotCutoff),
  ];
  if (reactionTables.has("dzn_comms_reaction_mutations")) {
    statements.push(db.prepare("DELETE FROM dzn_comms_reaction_mutations WHERE julianday(expires_at) <= julianday(?)").bind(timestamp));
  }
  if (reactionTables.has("dzn_comms_reaction_rate_slots")) {
    statements.push(db.prepare("DELETE FROM dzn_comms_reaction_rate_slots WHERE julianday(created_at) <= julianday(?)").bind(slotCutoff));
  }
  if (reactionTables.has("dzn_comms_invitations")) {
    statements.push(db.prepare("DELETE FROM dzn_comms_invitations WHERE created_at <= datetime(?, '-7 days')").bind(timestamp));
  }
  if (reactionTables.has("dzn_comms_push_devices")) {
    statements.push(db.prepare(`DELETE FROM dzn_comms_push_devices WHERE NOT EXISTS (
      SELECT 1 FROM sessions WHERE sessions.id=session_id AND julianday(expires_at)>julianday(?))`).bind(timestamp));
  }
  if (ownerArchiveTable) {
    statements.push(db.prepare(`UPDATE dzn_comms_reports
      SET status = 'resolved', resolved_at = ?, resolved_by_user_id = NULL
      WHERE status = 'open' AND message_id IN (
        SELECT message_id FROM dzn_comms_owner_message_archive
        WHERE julianday(retained_until) <= julianday(?)
      )`).bind(timestamp, timestamp));
    statements.push(db.prepare("DELETE FROM dzn_comms_owner_message_archive WHERE julianday(retained_until) <= julianday(?)").bind(timestamp));
  }
  const results = await db.batch(statements);
  const changes = results.map((result) => Number(result.meta?.changes ?? 0));
  return {
    messagesErased: changes[0] ?? 0,
    reportsResolved: changes[1] ?? 0,
    receiptsDeleted: changes[2] ?? 0,
    timeoutsDeleted: changes[3] ?? 0,
    rateSlotsDeleted: changes.slice(4, 7).reduce((sum, value) => sum + value, 0),
    reactionMutationReceiptsDeleted: reactionTables.has("dzn_comms_reaction_mutations") ? changes[7] ?? 0 : 0,
    reactionRateSlotsDeleted: reactionTables.has("dzn_comms_reaction_rate_slots")
      ? changes[reactionTables.has("dzn_comms_reaction_mutations") ? 8 : 7] ?? 0
      : 0,
    ownerArchiveReportsResolved: ownerArchiveTable ? changes.at(-2) ?? 0 : 0,
    ownerArchiveRowsDeleted: ownerArchiveTable ? changes.at(-1) ?? 0 : 0,
  };
}

function archiveSnapshotStatement(db: D1Database, messageId: string) {
  return db.prepare(`INSERT OR IGNORE INTO dzn_comms_owner_message_archive
    (message_id, channel_id, author_user_id, author_display_name, author_role_label, original_body, sent_at, retained_until)
    SELECT id, channel_id, author_user_id, author_display_name, author_role_label, body, created_at,
      COALESCE(NULLIF(expires_at, ''), datetime(created_at, '+30 days'))
    FROM dzn_comms_messages
    WHERE id = ? AND visibility_state NOT IN ('deleted', 'expired')`).bind(messageId);
}

function archiveEventStatement(db: D1Database, messageId: string, action: "sent" | "self_deleted" | "moderator_deleted", actorUserId: string | null) {
  return db.prepare(`INSERT INTO dzn_comms_owner_message_archive_events (id, message_id, action, actor_user_id)
    SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM dzn_comms_owner_message_archive WHERE message_id = ?)`)
    .bind(crypto.randomUUID(), messageId, action, actorUserId, messageId);
}

function archiveEventAfterTransitionStatement(db: D1Database, messageId: string, action: "self_deleted" | "moderator_deleted", actorUserId: string) {
  return db.prepare(`INSERT INTO dzn_comms_owner_message_archive_events (id, message_id, action, actor_user_id)
    SELECT ?, ?, ?, ? WHERE changes() = 1`)
    .bind(crypto.randomUUID(), messageId, action, actorUserId);
}

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

async function storeRejected(db: D1Database, user: SessionUser, actorReceiptKey: string, channel: SendChannel, requestId: string, bodyHash: string, decision: "block" | "timeout", reason: string) {
  const status = decision === "timeout" ? 423 : 422;
  const receiptId = crypto.randomUUID();
  const now = Date.now();
  const statements = [
    deleteExpiredReceipt(db, actorReceiptKey, channel.id, requestId),
    db.prepare(`INSERT INTO dzn_comms_send_receipts
      (id, actor_receipt_key, channel_id, client_request_id, body_hash, decision, response_status, reason_code, expires_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE ? = 'public' OR EXISTS (
        SELECT 1 FROM dzn_comms_private_group_members
        WHERE channel_id = ? AND user_id = ? AND membership_state = 'active'
      )`).bind(receiptId, actorReceiptKey, channel.id, requestId, bodyHash, decision, status, reason,
        new Date(now + 7 * 86_400_000).toISOString(), channel.kind, channel.id, user.id),
  ];
  if (decision === "timeout") statements.push(db.prepare(`INSERT INTO dzn_comms_timeouts (actor_user_id, reason_code, expires_at)
    SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM dzn_comms_send_receipts WHERE id = ?)
    ON CONFLICT(actor_user_id) DO UPDATE SET reason_code = excluded.reason_code,
      expires_at = excluded.expires_at, updated_at = CURRENT_TIMESTAMP`).bind(user.id, reason, new Date(now + 10 * 60_000).toISOString(), receiptId));
  try {
    const results = await db.batch(statements);
    if (channel.kind === "private_group" && Number(results[1]?.meta?.changes ?? 0) !== 1) {
      return error(403, "PRIVATE_GROUP_ACCESS_REVOKED", "Your access to this private DZN Comms group has changed.");
    }
  } catch {
    const replay = await readReceipt(db, actorReceiptKey, channel, user.id, requestId);
    if (replay?.body_hash === bodyHash) return receiptResponse(replay, true);
    if (replay) return error(409, "REQUEST_ID_CONFLICT", "This retry ID was already used for different text.");
    return error(503, "CHAT_STORAGE_UNAVAILABLE", "Global Chat could not store that safety decision. Retry shortly.");
  }
  return error(status, reason, rejectedCommsMessage(decision, reason));
}

async function readReceipt(db: D1Database, actorReceiptKey: string, channel: SendChannel, userId: string, requestId: string) {
  return db.prepare(`SELECT receipts.body_hash, receipts.decision, receipts.response_status,
      receipts.reason_code, receipts.message_id
    FROM dzn_comms_send_receipts AS receipts
    WHERE receipts.actor_receipt_key = ? AND receipts.channel_id = ?
      AND receipts.client_request_id = ? AND julianday(receipts.expires_at) > julianday('now')
      AND (? = 'public' OR EXISTS (
        SELECT 1 FROM dzn_comms_private_group_members
        WHERE channel_id = receipts.channel_id AND user_id = ? AND membership_state = 'active'
      ))
    LIMIT 1`).bind(actorReceiptKey, channel.id, requestId, channel.kind, userId)
    .first<{ body_hash: string; decision: string; response_status: number; reason_code: string | null; message_id: string | null }>();
}

function encodeOwnerArchiveCursor(row: Record<string, unknown>) {
  const sentAt = canonicalOwnerArchiveTimestamp(row.sent_at);
  const messageId = cleanArchiveMessageId(row.message_id);
  if (!sentAt || !messageId) return null;
  return base64UrlEncode(JSON.stringify({ v: 1, t: sentAt, id: messageId }));
}

function decodeOwnerArchiveCursor(value: string | null) {
  if (!value || !/^[A-Za-z0-9_-]{8,1024}$/.test(value)) return null;
  try {
    const parsed = JSON.parse(base64UrlDecode(value)) as Partial<{ v: number; t: string; id: string }>;
    const sentAt = parsed.v === 1 ? canonicalOwnerArchiveTimestamp(parsed.t) : null;
    const messageId = cleanArchiveMessageId(parsed.id);
    return sentAt && messageId ? { sentAt, messageId } : null;
  } catch {
    return null;
  }
}

function canonicalOwnerArchiveTimestamp(value: unknown) {
  if (typeof value !== "string" || value.length > 40) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function cleanArchiveMessageId(value: unknown) {
  return typeof value === "string" && [...value].length >= 1 && [...value].length <= 120 ? value : null;
}

function base64UrlEncode(value: string) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(value: string) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, (character) => character.charCodeAt(0)));
}

async function readSendChannel(db: D1Database, slug: string) {
  return db.prepare(`SELECT id, kind, visibility
    FROM dzn_comms_channels
    WHERE slug = ? AND is_readable = 1
      AND ((slug = 'global-chat' AND kind = 'public' AND visibility = 'public')
        OR (kind = 'private_group' AND visibility = 'private_group'))
    LIMIT 1`).bind(slug).first<SendChannel>();
}

async function hasActivePrivateGroupMembership(db: D1Database, channelId: string, userId: string) {
  const membership = await db.prepare(`SELECT 1 AS allowed
    FROM dzn_comms_private_group_members
    WHERE channel_id = ? AND user_id = ? AND membership_state = 'active'
    LIMIT 1`).bind(channelId, userId).first<{ allowed: number }>();
  return membership?.allowed === 1;
}

async function readRecentVisibleBodies(db: D1Database, channelId: string, userId: string) {
  const result = await db.prepare(`SELECT body
    FROM dzn_comms_messages
    WHERE channel_id = ? AND author_user_id = ? AND visibility_state = 'visible'
      AND created_at >= datetime('now', '-${RECENT_CONTEXT_WINDOW_MINUTES} minutes')
    ORDER BY created_at DESC
    LIMIT ${RECENT_CONTEXT_MESSAGE_COUNT}`).bind(channelId, userId).all<{ body: string }>();
  return (result.results ?? []).map((row) => row.body).filter((body): body is string => typeof body === "string").reverse();
}

function deleteExpiredReceipt(db: D1Database, actorReceiptKey: string, channelId: string, requestId: string) {
  return db.prepare("DELETE FROM dzn_comms_send_receipts WHERE actor_receipt_key = ? AND channel_id = ? AND client_request_id = ? AND julianday(expires_at) <= julianday('now')").bind(actorReceiptKey, channelId, requestId);
}

function receiptResponse(row: { decision: string; response_status: number; reason_code: string | null; message_id: string | null }, replayed: boolean) {
  const ok = row.decision === "allow";
  return json({
    ok,
    code: ok ? "MESSAGE_SENT" : row.reason_code,
    ...(ok ? {} : { message: rejectedCommsMessage(row.decision, row.reason_code) }),
    message_id: row.message_id,
    replayed,
  }, { status: replayed && ok ? 200 : row.response_status, headers: privateNoStoreHeaders() });
}
function rejectedCommsMessage(decision: string, reason: string | null) {
  if (decision === "timeout") return "DZN Safety paused posting for 10 minutes after a severe threat. Contact support if you think this is a mistake.";
  if (reason === "ENGLISH_ONLY") return "DZN Comms is English-only. Please resend this message in English.";
  if (reason === "EXTERNAL_LINK_BLOCKED") return "External links and Discord invites are not allowed in DZN Comms.";
  if (reason === "PERSONAL_INFO_BLOCKED") return "Remove the email address or phone number before sending.";
  if (reason === "SECRET_DETECTED") return "Remove the password, token or secret before sending.";
  if (reason === "SPAM_BLOCKED") return "That message looks like spam. Edit it and try again.";
  if (reason === "LANGUAGE_FILTERED") return "That wording was blocked by DZN Safety. Try rephrasing; contact DZN support from Chat safety if you think it is a mistake.";
  return "That message could not be sent under the DZN Comms rules. Check it and try again.";
}
function unavailable() { return error(404, "DZN_COMMS_LIVE_DISABLED", "Live DZN Comms is not enabled in this environment."); }
function privateGroupUnavailable() { return error(403, "PRIVATE_GROUP_UNAVAILABLE", "This private DZN Comms group is not available to your account."); }
function error(status: number, code: string, message: string) { return json({ ok: false, code, message }, { status, headers: privateNoStoreHeaders() }); }
function booleanFlag(value: unknown) { return typeof value === "string" && ["1", "true", "yes", "on"].includes(value.trim().toLowerCase()); }
function clean(value: unknown, max: number) { return typeof value === "string" ? value.trim().slice(0, max) : ""; }
function foldForModeration(value: string) { return value.normalize("NFKD").replace(/[\p{M}\p{Cf}]/gu, "").toLowerCase().replace(/ß/g, "ss"); }
function compactForModeration(value: string) {
  return value
    .replace(/(?<=[a-z0-9])[@!$+|](?=[a-z0-9])/g, (character) => ({ "@": "a", "!": "i", "$": "s", "+": "t", "|": "i" })[character] ?? character)
    .replace(/[0]/g, "o").replace(/[1]/g, "i").replace(/[3]/g, "e").replace(/[4]/g, "a").replace(/[5]/g, "s").replace(/[7]/g, "t")
    .replace(/[^a-z0-9]+/g, " ");
}
function safeName(user: SessionUser) { return safeDznCommsDisplayName(user.username); }
function exactKeys(value: unknown, keys: string[]) { return Boolean(value && typeof value === "object" && !Array.isArray(value) && Object.keys(value as object).sort().join("|") === [...keys].sort().join("|")); }
function sameOrigin(request: Request) { const origin = request.headers.get("origin"); if (!origin) return false; try { return new URL(origin).origin === new URL(request.url).origin; } catch { return false; } }
function isLocalRequest(request: Request) { try { const host = new URL(request.url).hostname.toLowerCase(); return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]" || host.endsWith(".localhost"); } catch { return false; } }
function readScopedFlag(enabledValue: unknown, scopeValue: unknown, request?: Request) {
  const enabled = booleanFlag(enabledValue);
  const scope = clean(scopeValue, 32).toLowerCase();
  const localRequest = request ? isLocalRequest(request) : false;
  return { enabled: enabled && (scope === "production" || (scope === "local_test" && localRequest)), scope, localRequest };
}
function isQuotaConstraintError(cause: unknown) {
  const message = cause instanceof Error ? cause.message : String(cause ?? "");
  return /(?:constraint failed|constraint_error|not null constraint|unique constraint)/i.test(message)
    && /dzn_comms_(?:attempt|send|report)_slots/i.test(message);
}
function allocateAttemptSlot(db: D1Database, actorAttemptKey: string, minuteBucket: string) {
  return db.prepare(slotAllocationSql("dzn_comms_attempt_slots", "actor_attempt_key", ATTEMPTS_PER_MINUTE)).bind(actorAttemptKey, minuteBucket, actorAttemptKey, minuteBucket);
}
function allocateReportSlot(db: D1Database, actorId: string, minuteBucket: string) {
  return db.prepare(slotAllocationSql("dzn_comms_report_slots", "reporter_user_id", REPORTS_PER_MINUTE)).bind(actorId, minuteBucket, actorId, minuteBucket);
}
function allocateSendSlot(db: D1Database, actorRateKey: string, minuteBucket: string, acceptedAt: string) {
  return db.prepare(`WITH RECURSIVE slots(slot) AS (SELECT 1 UNION ALL SELECT slot + 1 FROM slots WHERE slot < ${SENDS_PER_MINUTE})
    INSERT INTO dzn_comms_send_slots (actor_rate_key, minute_bucket, slot, accepted_at)
    SELECT ?, ?, CASE WHEN NOT EXISTS (
      SELECT 1 FROM dzn_comms_send_slots WHERE actor_rate_key = ? AND julianday(accepted_at) > julianday(?, '-5 seconds')
    ) THEN (SELECT MIN(slot) FROM slots WHERE slot NOT IN (
      SELECT slot FROM dzn_comms_send_slots WHERE actor_rate_key = ? AND minute_bucket = ?
    )) ELSE NULL END, ?`).bind(actorRateKey, minuteBucket, actorRateKey, acceptedAt, actorRateKey, minuteBucket, acceptedAt);
}
function slotAllocationSql(table: "dzn_comms_attempt_slots" | "dzn_comms_report_slots", actorColumn: "actor_attempt_key" | "reporter_user_id", maximum: number) {
  return `WITH RECURSIVE slots(slot) AS (SELECT 1 UNION ALL SELECT slot + 1 FROM slots WHERE slot < ${maximum})
    INSERT INTO ${table} (${actorColumn}, minute_bucket, slot)
    SELECT ?, ?, (SELECT MIN(slot) FROM slots WHERE slot NOT IN (
      SELECT slot FROM ${table} WHERE ${actorColumn} = ? AND minute_bucket = ?
    ))`;
}
async function keyedDigest(value: string, secret: string) { const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(`dzn-comms:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value.normalize("NFKC"))))].map(byte => byte.toString(16).padStart(2, "0")).join(""); }
async function receiptDigest(actorId: string, requestId: string, secret: string) { const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(`dzn-comms-receipt:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${actorId.normalize("NFKC")}\n${requestId.normalize("NFKC")}`)))].map(byte => byte.toString(16).padStart(2, "0")).join(""); }
async function rateLimitDigest(actorId: string, secret: string) { const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(`dzn-comms-rate:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(actorId)))].map(byte => byte.toString(16).padStart(2, "0")).join(""); }
async function attemptLimitDigest(actorId: string, secret: string) { const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(`dzn-comms-attempt:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(actorId)))].map(byte => byte.toString(16).padStart(2, "0")).join(""); }
