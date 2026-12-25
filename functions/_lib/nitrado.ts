import { mockNitradoServices } from "./mock";
import {
  classifyFetchError,
  errorCodeForHttpStatus,
  getNitradoReadSourceBackoff,
  humanNitradoReadError,
  nitradoLiveSourceNameForRead,
  recordNitradoFileReadAttempt,
  sanitizeHeaders,
  sanitizeNitradoUrl,
  sanitizeResponseExcerpt,
  type NitradoFileReadAttemptPayload,
  type NitradoFileReadDiagnosticsContext,
  type NitradoFileReadEndpointKind,
} from "./nitrado-diagnostics";
import type { NitradoService } from "./types";

const NITRADO_API = "https://api.nitrado.net";
export function admConfigPath(filename: string) {
  return /^dayzserver_(?:xb|x1_)/i.test(filename) ? `dayzxb/config/${filename}` : `dayzps/config/${filename}`;
}

const ADM_SEARCH_DIRS = [
  "dayzps/config",
  "dayzps",
  "dayzxb/config",
  "dayzxb",
  "dayzstandalone/logs",
  "dayzstandalone",
  "config",
  "logs",
  ".",
  "",
];
const EXACT_ADM_LIST_DIRS = [
  "/",
  "",
  "dayzps",
  "/dayzps",
  "dayzps/config",
  "/dayzps/config",
  "dayzstandalone",
  "dayzstandalone/logs",
  "/dayzstandalone/logs",
  "config",
  "/config",
  "logs",
  "/logs",
];
const EXACT_ADM_SEARCH_TERMS = [undefined, ".ADM", ".adm", "DayZServer", "DAYZSERVER"];
const ADM_SAMPLE_BYTES = 4096;
const ADM_SEEK_PROBE_BYTES = 64 * 1024;
const ADM_SEEK_CHUNK_BYTES = 512 * 1024;
const ADM_MAX_SEEK_CHUNKS = 12;
const ADM_FULL_READ_BYTES = 20 * 1024 * 1024;
const ADM_DEFAULT_READ_PATH_VARIANTS = 4;
const ADM_DEBUG_READ_PATH_VARIANTS = 6;
const ADM_TOKENIZED_ATTEMPTS_DEFAULT = 1;
type AdmReadMode = "sample" | "full";
type AdmReadOptions = {
  mode?: AdmReadMode;
  preferredAdmFileName?: string;
  preferredAdmPath?: string | null;
  previousLatestAdmFileName?: string | null;
  maxFiles?: number;
  lookbackFiles?: number;
  fullDownloadFallback?: boolean;
  diagnostics?: NitradoFileReadDiagnosticsContext;
  timeoutMs?: number;
  maxPathVariants?: number;
  directPreferredFirst?: boolean;
  maxListDirs?: number;
  maxListSearches?: number;
  seekProbe?: boolean;
  chunkedSeekFallback?: boolean;
  currentFileMaxPathVariants?: number;
  trySeekWithoutRaw?: boolean;
  seekOffsetBytes?: number;
  seekLengthBytes?: number;
  seekDiagnosticMethod?: "seek" | "seek_probe" | "seek_chunk" | "seek_no_raw";
  seekRawMode?: boolean;
  recordSuccessDiagnostics?: boolean;
  maxTokenizedAttempts?: number;
  maxChunkedReadChunks?: number;
  adminLogsFirst?: boolean;
  broadLogFallback?: boolean;
  maxReadAttemptsPerFile?: number;
};

type NitradoRawService = {
  id?: number | string;
  service_id?: number | string;
  details?: {
    name?: string;
    game?: string;
    folder_short?: string;
    portlist_short?: string;
    address?: string;
  };
  type?: string;
  status?: string;
  websocket_token?: string;
};

export type NitradoLogSettingsVerification = {
  verified: boolean;
  source: "nitrado_api" | "manual_required";
  checkedAt: string;
  reason: string | null;
  discoveredSettingKeys: string[];
  settings: {
    admin_log_enabled: boolean | null;
    server_log_enabled: boolean | null;
    reduce_log_output_disabled: boolean | null;
    log_playerlist_enabled: boolean | null;
  };
};

export class NitradoServiceLookupError extends Error {
  constructor(public code: "invalid_token" | "service_not_found" | "access_denied" | "not_dayz" | "api_unavailable") {
    super(code);
  }
}

type NitradoFileEntry = {
  name: string;
  path: string;
  type?: string;
  modified?: string | number | null;
};

type GameSpecificLogDetails = {
  username: string | null;
  usernameFound: boolean;
  logFilesFound: boolean;
  logFilesReturned: number;
  admLogFiles: NitradoFileEntry[];
  selectedAdmFile: NitradoFileEntry | null;
  logContextPaths: string[];
};

type SafeApiStatus = "OK" | "401" | "403" | "404" | "429" | "error";
type SampleFetchStatus = SafeApiStatus | "not_attempted";

type AdmSampleResult = {
  sample: string | null;
  status: SafeApiStatus;
  downloadTokenCreated: boolean;
  tokenUrlReceived: boolean;
  sampleFetchAttempted: boolean;
  sampleFetchStatus: SampleFetchStatus;
  sampleReadSucceeded: boolean;
  responseShape: AdmApiResponseShape;
  errorMessageSafe: string | null;
  endpointKind?: NitradoFileReadEndpointKind | null;
  diagnosticStatus?: NitradoFileReadAttemptPayload["status"] | null;
  errorCode?: string | null;
  responseExcerpt?: string | null;
  httpStatusCode?: number | null;
  httpStatusText?: string | null;
};

type AdmApiResponseShape = {
  hasData: boolean;
  hasToken: boolean;
  hasTokenUrl: boolean;
  hasTokenValue: boolean;
  topLevelKeys: string[];
  dataKeys: string[];
  hasDataToken: boolean;
  hasDataTokenUrl: boolean;
  hasDataTokenValue: boolean;
  hasDataDownload: boolean;
  hasDataUrl: boolean;
};

type AdmPathVariant = {
  label: string;
  path: string;
};

type DownloadTokenDescriptor = {
  url: string | null;
  token: string | null;
};

export type AdmListAttempt = {
  dir: string;
  search: string | null;
  status: SafeApiStatus;
  fileCount: number;
  admFileCount: number;
};

export type AdmReadAttempt = {
  path: string;
  method: "seek" | "download";
  diagnosticMethod?: NitradoFileReadAttemptPayload["method"] | null;
  pathVariantLabel: string | null;
  requestUrlPathOnly: string;
  httpStatusCode: number | null;
  httpStatusText?: string | null;
  responseContentType: string | null;
  status: SafeApiStatus;
  endpointKind?: NitradoFileReadEndpointKind | null;
  diagnosticStatus?: NitradoFileReadAttemptPayload["status"] | null;
  errorCode?: string | null;
  responseExcerpt?: string | null;
  responseShape: AdmApiResponseShape;
  errorMessageSafe: string | null;
  downloadTokenCreated: boolean;
  tokenUrlReceived: boolean;
  sampleFetchAttempted: boolean;
  sampleFetchStatus: SampleFetchStatus;
  sampleReadSucceeded: boolean;
  success: boolean;
};

export type AdmFileTextReadPathAttempt = {
  path: string;
  tokenRequestOk: boolean;
  fileFetchOk: boolean;
  error?: string | null;
};

export type AdmFileTextFallbackResult = {
  ok: boolean;
  text?: string;
  selectedPath?: string;
  readMethod?: "seek" | "download_fallback";
  seekAttempted: boolean;
  seekOk: boolean;
  seekError?: string;
  downloadAttempted: boolean;
  downloadOk: boolean;
  downloadError?: string;
  attemptedPaths: AdmFileTextReadPathAttempt[];
  readAttempts: AdmReadAttempt[];
};

export type AdmStatAttempt = {
  path: string;
  pathVariantLabel: string | null;
  requestUrlPathOnly: string;
  httpStatusCode: number | null;
  responseContentType: string | null;
  status: SafeApiStatus;
  fileVisible: boolean;
  responseShape: AdmApiResponseShape;
  errorMessageSafe: string | null;
  success: boolean;
};

export type AdmServiceDetailsAttempt = {
  status: SafeApiStatus;
  pathsFound: number;
  gameserverUsernameFound: boolean;
  gameSpecificLogFilesFound: boolean;
  logFilesReturned: number;
  gameSpecificAdmFilesFound: number;
  selectedGameSpecificAdmFile: string | null;
};

export type AdmMethodAttempt = {
  method: "download" | "seek" | "stat" | "list" | "service-details";
  status: SafeApiStatus;
  pathVariantLabel?: string | null;
  path?: string;
  pathRedacted?: string;
  redactedPath?: string;
  requestUrlPathOnly?: string;
  httpStatusCode?: number | null;
  responseContentType?: string | null;
  dir?: string;
  search?: string | null;
  fileVisible?: boolean;
  responseShape?: AdmApiResponseShape;
  errorMessageSafe?: string | null;
  downloadTokenCreated?: boolean;
  tokenUrlReceived?: boolean;
  sampleFetchAttempted?: boolean;
  sampleFetchStatus?: SampleFetchStatus;
  sampleReadSucceeded?: boolean;
  success?: boolean;
  entriesReturned?: number;
  admFilesFound?: number;
};

export type AdmApiDebug = {
  exactManualPath: string | null;
  pathVariants: string[];
  apiLogFilePathVariants: string[];
  pathsChecked: string[];
  methodsTried: AdmMethodAttempt[];
  listAttempts: AdmListAttempt[];
  statAttempts: AdmStatAttempt[];
  serviceDetailsAttempt: AdmServiceDetailsAttempt | null;
  gameserverUsernameFound: boolean;
  gameSpecificLogFilesFound: boolean;
  gameSpecificLogFilesReturned: number;
  gameSpecificAdmFilesFound: string[];
  selectedGameSpecificAdmFile: string | null;
  apiLogFilePathTested: string | null;
  actualUsernameUsed: boolean;
  usernameRedactedInUi: boolean;
  tokenUrlReceived: boolean;
  sampleFetchAttempted: boolean;
  sampleFetchStatus: SampleFetchStatus;
  filesFound: string[];
  exactSelectedAdmPath: string | null;
  fileVisibleThroughStat: boolean;
  downloadTokenCreated: boolean;
  sampleReadStatus: SafeApiStatus | "not_attempted";
  sampleReadSucceeded: boolean;
  samplePreview: string | null;
  lastCheckedAt: string;
  message: string | null;
  readAttempts: AdmReadAttempt[];
};

export type AdmLogDetection = {
  found: boolean;
  admFileExists: boolean;
  sampleReadSucceeded: boolean;
  newestAdmFileName: string | null;
  admPath: string | null;
  internalAdmPath?: string;
  lastCheckedAt: string;
  checkedPaths: string[];
  debug?: AdmApiDebug;
};

export type NitradoLogAccessAttempt = {
  label: string;
  method: "GET";
  requestUrlPathOnly: string;
  httpStatusCode: number | null;
  status: SafeApiStatus;
  responseContentType: string | null;
  topLevelJsonKeys: string[];
  dataKeys: string[];
  arrayLengths: { path: string; length: number }[];
  containsLogLikeText: boolean;
  containsAdmFilenames: boolean;
  hasDownloadTokenFields: boolean;
  sampleFetchAttempted: boolean;
  sampleReadSucceeded: boolean;
  safeErrorMessage: string | null;
};

export type NitradoLogAccessDiagnostics = {
  serviceId: string;
  lastCheckedAt: string;
  gameserverUsernameFound: boolean;
  gameSpecificLogFilesFound: boolean;
  gameSpecificLogFilesReturned: number;
  admFilesFromGameSpecific: number;
  newestAdmFileName: string | null;
  testedPathVariants: string[];
  readable: {
    found: boolean;
    sourceLabel: string | null;
    method: string | null;
    lineCount: number;
    routeRecommendation: string | null;
    message: string;
  };
  attempts: NitradoLogAccessAttempt[];
};

export type NitradoReadableAdmFile = {
  name: string;
  path: string;
  lines: string[];
  readableRouteUsed: string | null;
};

export type NitradoDiscoveredAdmFile = {
  name: string;
  path: string;
  timestamp: number | null;
  modifiedAt?: string | number | null;
};

export type NitradoReadableAdmFileBatch = {
  files: NitradoReadableAdmFile[];
  candidates: NitradoDiscoveredAdmFile[];
  filesFound: number;
  newestAdmFileName: string | null;
  previousLatestAdmFileName: string | null;
  lastCheckedAt: string;
  apiStatus: SafeApiStatus;
  readErrors: string[];
  readError: string | null;
};

export type NitradoAdminLogsResult = {
  ok: boolean;
  source: "admin_logs";
  httpStatus: number | null;
  contentType: string | null;
  rawShape: string;
  logText: string | null;
  entries: string[];
  latestStartedAt: string | null;
  inferredAdmFileName: string | null;
  lineCount: number;
  errorCode: string | null;
  errorMessage: string | null;
};

export type NitradoAdmDiscoveryCandidateDebug = {
  name: string;
  path: string;
  sources: string[];
  parsed_timestamp: string | null;
  modified_at: string | number | null;
  sort_key: number | null;
  is_adm: boolean;
  selected_as_newest_available: boolean;
  selected_as_expected_by_filename: boolean;
  selected_as_expected_by_modified: boolean;
  sample_read_attempted: boolean;
  sample_read_success: boolean;
  sample_read_error: string | null;
  readable_sample_status: SampleFetchStatus | SafeApiStatus | "not_attempted";
  seek_sample_attempted: boolean;
  seek_sample_status: SampleFetchStatus | SafeApiStatus | "not_attempted";
  seek_sample_error: string | null;
  download_fallback_attempted: boolean;
  download_fallback_status: SampleFetchStatus | SafeApiStatus | "not_attempted";
  download_fallback_error: string | null;
  selected_read_method: "seek" | "download_fallback" | "none";
  selected_successful_path: string | null;
  attempted_paths: AdmFileTextReadPathAttempt[];
  first_lines_preview: string[];
  read_attempts: Array<{
    method: "seek" | "download";
    pathVariantLabel: string | null;
    requestUrlPathOnly: string;
    httpStatusCode: number | null;
    status: SafeApiStatus;
    sampleFetchAttempted: boolean;
    sampleFetchStatus: SampleFetchStatus;
    sampleReadSucceeded: boolean;
    errorMessageSafe: string | null;
  }>;
};

export type NitradoAdmFileDiscoveryDebug = {
  ok: true;
  service_id: string;
  username: string | null;
  server_name: string | null;
  base_paths_used: string[];
  checked_at: string;
  service_details_status: SafeApiStatus;
  log_files_raw_count: number;
  game_specific_adm_count: number;
  listed_adm_count: number;
  file_browser_adm_count: number;
  preferred_adm_count: number;
  total_adm_candidates: number;
  merged_adm_count: number;
  readable_adm_count: number;
  unreadable_adm_count: number;
  list_attempts: AdmListAttempt[];
  adm_candidates: NitradoAdmDiscoveryCandidateDebug[];
  selected_newest_available: NitradoAdmDiscoveryCandidateDebug | null;
  selected_newest_readable: NitradoAdmDiscoveryCandidateDebug | null;
  newest_by_filename: NitradoAdmDiscoveryCandidateDebug | null;
  newest_by_modified: NitradoAdmDiscoveryCandidateDebug | null;
  known_latest_file: string | null;
  known_latest_file_present: boolean | null;
  problem_flags: string[];
};

export async function validateNitradoToken(token: string) {
  if (!token || token.length < 12) return false;
  try {
    const response = await fetch(`${NITRADO_API}/services`, {
      headers: nitradoHeaders(token),
    });
    return response.ok;
  } catch {
    throw new NitradoServiceLookupError("api_unavailable");
  }
}

export async function fetchNitradoServices(token: string): Promise<NitradoService[]> {
  const response = await fetch(`${NITRADO_API}/services`, {
    headers: nitradoHeaders(token),
  });
  if (!response.ok) throw new Error("Nitrado services fetch failed");
  const payload = (await response.json()) as { data?: { services?: NitradoRawService[] } };
  return normalizeServices(payload.data?.services ?? []).filter(isDayZService);
}

export async function fetchMockNitradoServices() {
  return mockNitradoServices;
}

export async function fetchMockNitradoServiceById(serviceId: string) {
  if (serviceId === "18765761") {
    return {
      ...mockNitradoServices[0],
      id: "18765761",
    };
  }
  return mockNitradoServices.find((service) => service.id === serviceId) ?? null;
}

export async function fetchNitradoServiceById(token: string, serviceId: string): Promise<NitradoService> {
  if (!/^\d+$/.test(serviceId)) throw new NitradoServiceLookupError("service_not_found");

  let response: Response;
  try {
    response = await fetch(
      `${NITRADO_API}/services/${encodeURIComponent(serviceId)}/gameservers`,
      { headers: nitradoHeaders(token) },
    );
  } catch {
    throw new NitradoServiceLookupError("api_unavailable");
  }

  if (response.status === 401) throw new NitradoServiceLookupError("invalid_token");
  if (response.status === 403) throw new NitradoServiceLookupError("access_denied");
  if (response.status === 404) throw new NitradoServiceLookupError("service_not_found");
  if (!response.ok) throw new NitradoServiceLookupError("api_unavailable");

  const payload = await response.json().catch(() => null);
  const service = normalizeGameserverDetails(payload, serviceId);
  if (!isDayZService(service)) throw new NitradoServiceLookupError("not_dayz");
  return service;
}

export async function fetchNitradoLogSettingsVerification(
  token: string,
  serviceId: string,
): Promise<NitradoLogSettingsVerification> {
  const checkedAt = new Date().toISOString();
  if (!/^\d+$/.test(serviceId)) throw new NitradoServiceLookupError("service_not_found");

  let response: Response;
  try {
    response = await fetch(
      `${NITRADO_API}/services/${encodeURIComponent(serviceId)}/gameservers`,
      { headers: nitradoHeaders(token) },
    );
  } catch {
    throw new NitradoServiceLookupError("api_unavailable");
  }

  if (response.status === 401) throw new NitradoServiceLookupError("invalid_token");
  if (response.status === 403) throw new NitradoServiceLookupError("access_denied");
  if (response.status === 404) throw new NitradoServiceLookupError("service_not_found");
  if (!response.ok) throw new NitradoServiceLookupError("api_unavailable");

  const payload = await response.json().catch(() => null);
  const extracted = extractNitradoLogSettings(payload);
  const settings = extracted.settings;
  const requiredKnown = settings.reduce_log_output_disabled !== null && settings.log_playerlist_enabled !== null;
  return {
    verified: requiredKnown,
    source: requiredKnown ? "nitrado_api" : "manual_required",
    checkedAt,
    reason: requiredKnown ? null : "DZN could not verify these settings automatically from Nitrado.",
    discoveredSettingKeys: extracted.discoveredSettingKeys,
    settings,
  };
}

export async function runNitradoLogAccessDiagnostics(token: string, serviceId: string): Promise<NitradoLogAccessDiagnostics> {
  return (await runNitradoLogAccessDiagnosticsInternal(token, serviceId)).diagnostics;
}

export async function fetchReadableNitradoAdmLines(
  token: string,
  serviceId: string,
  options: AdmReadOptions = {},
): Promise<{ lines: string[]; diagnostics: NitradoLogAccessDiagnostics }> {
  return runNitradoLogAccessDiagnosticsInternal(token, serviceId, options);
}

export async function readNitradoAdminLogs(
  serviceId: string,
  token: string,
  options: Pick<AdmReadOptions, "diagnostics" | "timeoutMs" | "recordSuccessDiagnostics"> = {},
): Promise<NitradoAdminLogsResult> {
  const url = new URL(`${NITRADO_API}/services/${encodeURIComponent(serviceId)}/gameservers/admin_logs`);
  const diagnosticContext = options.diagnostics
    ? {
        ...options.diagnostics,
        serviceId,
        fileName: options.diagnostics.fileName ?? "admin_logs",
        filePath: options.diagnostics.filePath ?? "admin_logs/current",
      }
    : null;
  const startedAt = Date.now();
  try {
    const sourceBackoff = await getNitradoReadSourceBackoff(diagnosticContext?.db, serviceId, "admin_logs");
    if (sourceBackoff.active) {
      return {
        ok: false,
        source: "admin_logs",
        httpStatus: null,
        contentType: null,
        rawShape: "source_backoff",
        logText: null,
        entries: [],
        latestStartedAt: null,
        inferredAdmFileName: null,
        lineCount: 0,
        errorCode: sourceBackoff.errorCode ?? "NITRADO_SOURCE_BACKOFF_ACTIVE",
        errorMessage: sourceBackoff.message ?? "Nitrado admin logs source is in backoff.",
      };
    }
    const response = await fetchWithTimeout(url, { headers: nitradoHeaders(token), redirect: "manual" }, options.timeoutMs ?? 12000);
    const durationMs = Date.now() - startedAt;
    const contentType = response.headers.get("content-type");
    const bodyText = await response.text().catch(() => "");
    const payload = parseJsonText(bodyText, contentType);
    const rawShape = describeAdminLogsShape(payload, bodyText);

    if (!response.ok) {
      const errorCode = errorCodeForHttpStatus(response.status, "NITRADO_ADMIN_LOGS_NON_OK_RESPONSE");
      const message = `Nitrado admin logs returned HTTP ${response.status}`;
      await recordReadDiagnostic(diagnosticContext, {
        method: "admin_logs",
        endpointKind: "nitrado_admin_logs",
        status: "non_ok_response",
        httpStatus: response.status,
        httpStatusText: response.statusText,
        errorCode,
        errorMessage: message,
        responseExcerpt: sanitizeResponseExcerpt(bodyText, 300),
        responseHeadersJson: sanitizeHeaders(response.headers),
        durationMs,
        requestUrlRedacted: url.toString(),
      });
      return {
        ok: false,
        source: "admin_logs",
        httpStatus: response.status,
        contentType,
        rawShape,
        logText: null,
        entries: [],
        latestStartedAt: null,
        inferredAdmFileName: null,
        lineCount: 0,
        errorCode,
        errorMessage: message,
      };
    }

    const normalized = normalizeAdminLogsPayload(payload, bodyText, contentType);
    if (!normalized.logText || !containsAdmLookingAdminLogText(normalized.logText)) {
      const errorCode = normalized.logText ? "NITRADO_ADMIN_LOGS_NO_ADM_TEXT" : "NITRADO_ADMIN_LOGS_EMPTY_BODY";
      const message = normalized.logText
        ? "Nitrado admin logs response did not contain ADM-looking text."
        : "Nitrado admin logs response did not contain recognized log text.";
      await recordReadDiagnostic(diagnosticContext, {
        method: "admin_logs",
        endpointKind: "nitrado_admin_logs",
        status: normalized.logText ? "unreadable" : "empty_body",
        httpStatus: response.status,
        httpStatusText: response.statusText,
        errorCode,
        errorMessage: message,
        responseExcerpt: sanitizeResponseExcerpt(bodyText, 300),
        responseHeadersJson: sanitizeHeaders(response.headers),
        durationMs,
        requestUrlRedacted: url.toString(),
      });
      return {
        ok: false,
        source: "admin_logs",
        httpStatus: response.status,
        contentType,
        rawShape,
        logText: normalized.logText,
        entries: normalized.entries,
        latestStartedAt: null,
        inferredAdmFileName: null,
        lineCount: normalized.entries.length,
        errorCode,
        errorMessage: message,
      };
    }

    const latestStartedAt = findLatestAdminLogStartedAt(normalized.logText);
    const inferredAdmFileName = latestStartedAt ? admFilenameFromAdminLogStartedAt(latestStartedAt) : null;
    if (options.recordSuccessDiagnostics !== false) {
      await recordReadDiagnostic(diagnosticContext, {
        method: "admin_logs",
        endpointKind: "nitrado_admin_logs",
        status: normalized.entries.length ? "success" : "empty_body",
        httpStatus: response.status,
        httpStatusText: response.statusText,
        responseExcerpt: sanitizeResponseExcerpt(normalized.logText, 300),
        responseHeadersJson: sanitizeHeaders(response.headers),
        durationMs,
        requestUrlRedacted: url.toString(),
      });
    }

    return {
      ok: true,
      source: "admin_logs",
      httpStatus: response.status,
      contentType,
      rawShape,
      logText: normalized.logText,
      entries: normalized.entries,
      latestStartedAt,
      inferredAdmFileName,
      lineCount: normalized.entries.length,
      errorCode: null,
      errorMessage: null,
    };
  } catch (error) {
    const classified = classifyFetchError(error);
    await recordReadDiagnostic(diagnosticContext, {
      method: "admin_logs",
      endpointKind: "nitrado_admin_logs",
      status: classified.status,
      httpStatus: null,
      errorCode: classified.errorCode,
      errorMessage: classified.errorMessage,
      durationMs: Date.now() - startedAt,
      requestUrlRedacted: url.toString(),
    });
    return {
      ok: false,
      source: "admin_logs",
      httpStatus: null,
      contentType: null,
      rawShape: "fetch_error",
      logText: null,
      entries: [],
      latestStartedAt: null,
      inferredAdmFileName: null,
      lineCount: 0,
      errorCode: classified.errorCode,
      errorMessage: classified.errorMessage,
    };
  }
}

export async function fetchReadableNitradoAdmFiles(
  token: string,
  serviceId: string,
  options: AdmReadOptions = {},
): Promise<NitradoReadableAdmFileBatch> {
  const lastCheckedAt = new Date().toISOString();
  const preferredEntries = buildPreferredAdmEntries(options.preferredAdmFileName, options.preferredAdmPath);
  const adminLogsErrors: string[] = [];
  // The generic admin_logs endpoint infers PS4 filenames. Keep real Xbox files on one cursor.
  const xboxPath = /dayzxb\/|dayzserver_(?:xb|x1_)/i.test(options.preferredAdmPath ?? "");
  if (!xboxPath && options.adminLogsFirst !== false && !options.preferredAdmFileName) {
    const adminLogs = await readNitradoAdminLogs(serviceId, token, {
      diagnostics: options.diagnostics
        ? {
            ...options.diagnostics,
            fileName: options.diagnostics.fileName ?? "admin_logs",
            filePath: options.diagnostics.filePath ?? "admin_logs/current",
          }
        : undefined,
      timeoutMs: options.timeoutMs,
      recordSuccessDiagnostics: options.recordSuccessDiagnostics,
    });
    if (adminLogs.ok && adminLogs.logText && adminLogs.inferredAdmFileName) {
      const inferredPath = `admin_logs/current/${adminLogs.inferredAdmFileName}`;
      const timestamp = parseAdmTimestamp(adminLogs.inferredAdmFileName);
      return {
        files: [{
          name: adminLogs.inferredAdmFileName,
          path: inferredPath,
          lines: adminLogs.entries.length ? adminLogs.entries : splitAdmLines(adminLogs.logText),
          readableRouteUsed: "nitrado_admin_logs",
        }],
        candidates: [{
          name: adminLogs.inferredAdmFileName,
          path: inferredPath,
          timestamp,
          modifiedAt: adminLogs.latestStartedAt,
        }],
        filesFound: 1,
        newestAdmFileName: adminLogs.inferredAdmFileName,
        previousLatestAdmFileName: options.previousLatestAdmFileName ?? null,
        lastCheckedAt,
        apiStatus: "OK",
        readErrors: [],
        readError: null,
      };
    }
    if (adminLogs.errorCode || adminLogs.errorMessage) {
      adminLogsErrors.push(`admin_logs: ${adminLogs.errorCode ?? adminLogs.errorMessage}`);
    }
  }
  if (options.directPreferredFirst !== false && preferredEntries.length) {
    const directFiles: NitradoReadableAdmFile[] = [];
    const directErrors: string[] = [];
    for (const candidate of preferredEntries.slice(0, Math.max(1, Math.min(Math.trunc(options.maxFiles ?? 1), 2)))) {
      const readable = await readNitradoAdmCandidate(token, serviceId, candidate, {
        username: null,
        usernameFound: false,
        logFilesFound: true,
        logFilesReturned: 1,
        admLogFiles: preferredEntries,
        selectedAdmFile: candidate,
        logContextPaths: [candidate.path],
      }, {
        ...options,
        fullDownloadFallback: options.fullDownloadFallback ?? true,
        maxPathVariants: options.currentFileMaxPathVariants ?? options.maxPathVariants,
      });
      if (readable.file) directFiles.push(readable.file);
      else if (readable.error) directErrors.push(`${candidate.name}: ${readable.error}`);
    }
    if (directFiles.length) {
      const newestDirect = pickNewestAdmFile([...preferredEntries]);
      return {
        files: directFiles,
        candidates: preferredEntries.map((entry) => ({
          name: entry.name,
          path: entry.path,
          timestamp: timestampScore(entry),
          modifiedAt: entry.modified ?? null,
        })),
        filesFound: preferredEntries.length,
        newestAdmFileName: newestDirect?.name ?? directFiles[0]?.name ?? null,
        previousLatestAdmFileName: options.previousLatestAdmFileName ?? null,
        lastCheckedAt,
        apiStatus: "OK",
        readErrors: [],
        readError: null,
      };
    }
    if (directErrors.some((error) => error.includes("WORKER_SUBREQUEST_LIMIT") || error.includes("subrequest limit"))) {
      return {
        files: [],
        candidates: preferredEntries.map((entry) => ({
          name: entry.name,
          path: entry.path,
          timestamp: timestampScore(entry),
          modifiedAt: entry.modified ?? null,
        })),
        filesFound: preferredEntries.length,
        newestAdmFileName: pickNewestAdmFile([...preferredEntries])?.name ?? null,
        previousLatestAdmFileName: options.previousLatestAdmFileName ?? null,
        lastCheckedAt,
        apiStatus: "error",
        readErrors: dedupeStrings(directErrors).slice(0, 8),
        readError: dedupeStrings(directErrors)[0] ?? null,
      };
    }
  }
  const serviceProbe = await probeNitradoEndpoint(token, "A gameserver details", `/services/${encodeURIComponent(serviceId)}/gameservers`);
  const gameSpecificLogs = extractGameSpecificLogDetails(serviceProbe.payload);
  await recordGameSpecificLogFilesEvidence(options.diagnostics, serviceId, serviceProbe, gameSpecificLogs);
  const searchDirs = await buildAdmSearchDirs(token, serviceId, options.maxListDirs);
  const listAttempts: AdmListAttempt[] = [];
  const listedEntries: NitradoFileEntry[] = [];

  for (const dir of searchDirs) {
    listedEntries.push(...await listAdmFileEntries(token, serviceId, dir, listAttempts, options.maxListSearches));
  }

  const allEntries = dedupeFileEntries([
    ...gameSpecificLogs.admLogFiles,
    ...listedEntries,
    ...preferredEntries,
  ]).sort(compareAdmFilesOldestFirst);
  const newest = pickNewestAdmFile([...allEntries]);
  const previousLatestAdmFileName = options.previousLatestAdmFileName ?? null;
  const previousScore = previousLatestAdmFileName ? parseAdmTimestamp(previousLatestAdmFileName) : null;
  const maxFiles = Math.max(1, Math.min(Math.trunc(options.maxFiles ?? 8), 24));
  const previousIndex = previousScore
    ? allEntries.findIndex((entry) => {
      const score = timestampScore(entry);
      return score !== null && score >= previousScore;
    })
    : -1;
  const lookbackFiles = Math.max(1, Math.min(Math.trunc(options.lookbackFiles ?? 4), 12));
  const readStartIndex = previousIndex >= 0 ? Math.max(0, previousIndex - lookbackFiles) : Math.max(0, allEntries.length - maxFiles);
  const readCandidates = allEntries.slice(readStartIndex).slice(-maxFiles);

  console.log("DZN ADM FILE DISCOVERY", {
    serviceId,
    filesFound: allEntries.length,
    newestAdmFile: newest?.name ?? null,
    previousLatestAdmFile: previousLatestAdmFileName,
  });
  console.log("DZN ADM LATEST FILE SELECTION FIXED", {
    serviceId,
    newestAdmFile: newest?.name ?? null,
    previousLatestAdmFile: previousLatestAdmFileName,
  });

  const files: NitradoReadableAdmFile[] = [];
  const readErrors: string[] = [];
  const preferredNoFtpEntry = options.preferredAdmFileName && gameSpecificLogs.username
    ? allEntries.find((entry) => normalizeAdmName(entry.name) === normalizeAdmName(options.preferredAdmFileName))
      ?? preferredEntries.find((entry) => normalizeAdmName(entry.name) === normalizeAdmName(options.preferredAdmFileName))
      ?? null
    : null;
  const noFtpPreferred = preferredNoFtpEntry
    ? await readAdmViaNoFtpDownload(token, serviceId, preferredNoFtpEntry, gameSpecificLogs, options)
    : null;
  if (noFtpPreferred?.file) {
    files.push(noFtpPreferred.file);
    return {
      files,
      candidates: allEntries.map((entry) => ({
        name: entry.name,
        path: entry.path,
        timestamp: timestampScore(entry),
        modifiedAt: entry.modified ?? null,
      })),
      filesFound: allEntries.length,
      newestAdmFileName: newest?.name ?? noFtpPreferred.file.name,
      previousLatestAdmFileName,
      lastCheckedAt,
      apiStatus: "OK",
      readErrors: [],
      readError: null,
    };
  }
  if (noFtpPreferred?.error) {
    readErrors.push(`${preferredNoFtpEntry?.name ?? options.preferredAdmFileName ?? "ADM"}: ${noFtpPreferred.error}`);
    if (noFtpPreferred.rateLimited) {
      return {
        files: [],
        candidates: allEntries.map((entry) => ({
          name: entry.name,
          path: entry.path,
          timestamp: timestampScore(entry),
          modifiedAt: entry.modified ?? null,
        })),
        filesFound: allEntries.length,
        newestAdmFileName: newest?.name ?? null,
        previousLatestAdmFileName,
        lastCheckedAt,
        apiStatus: "429",
        readErrors: dedupeStrings([...adminLogsErrors, ...readErrors]).slice(0, 8),
        readError: dedupeStrings([...adminLogsErrors, ...readErrors])[0] ?? null,
      };
    }
  }
  const noFtpCurrent = newest && gameSpecificLogs.username && !preferredNoFtpEntry
    ? await readAdmViaNoFtpDownload(token, serviceId, newest, gameSpecificLogs, options)
    : null;
  if (noFtpCurrent?.file) {
    files.push(noFtpCurrent.file);
    return {
      files,
      candidates: allEntries.map((entry) => ({
        name: entry.name,
        path: entry.path,
        timestamp: timestampScore(entry),
        modifiedAt: entry.modified ?? null,
      })),
      filesFound: allEntries.length,
      newestAdmFileName: newest?.name ?? null,
      previousLatestAdmFileName,
      lastCheckedAt,
      apiStatus: "OK",
      readErrors: [],
      readError: null,
    };
  }
  if (noFtpCurrent?.error) {
    readErrors.push(`${newest?.name ?? "ADM"}: ${noFtpCurrent.error}`);
    if (noFtpCurrent.rateLimited) {
      return {
        files: [],
        candidates: allEntries.map((entry) => ({
          name: entry.name,
          path: entry.path,
          timestamp: timestampScore(entry),
          modifiedAt: entry.modified ?? null,
        })),
        filesFound: allEntries.length,
        newestAdmFileName: newest?.name ?? null,
        previousLatestAdmFileName,
        lastCheckedAt,
        apiStatus: "429",
        readErrors: dedupeStrings([...adminLogsErrors, ...readErrors]).slice(0, 8),
        readError: dedupeStrings([...adminLogsErrors, ...readErrors])[0] ?? null,
      };
    }
  }
  for (const candidate of readCandidates) {
    const candidateIsNewest = sameAdmEntry(candidate, newest);
    const readable = await readNitradoAdmCandidate(token, serviceId, candidate, gameSpecificLogs, {
      ...options,
      maxPathVariants: candidateIsNewest
        ? Math.max(
            Math.trunc(Number(options.maxPathVariants ?? 1) || 1),
            Math.trunc(Number(options.currentFileMaxPathVariants ?? options.maxPathVariants ?? 1) || 1),
          )
        : options.maxPathVariants,
      fullDownloadFallback: options.mode === "full" || sameAdmEntry(candidate, newest),
    });
    if (readable.file) files.push(readable.file);
    else if (readable.error) readErrors.push(`${candidate.name}: ${readable.error}`);
  }

  if (!files.length && newest && options.broadLogFallback !== false) {
    const fallback = await runNitradoLogAccessDiagnosticsInternal(token, serviceId, {
      ...options,
      preferredAdmFileName: newest.name,
      preferredAdmPath: newest.path,
      mode: options.mode ?? "sample",
      fullDownloadFallback: true,
    });
    if (fallback.lines.some((line) => containsDayZAdminLogMarkers(line))) {
      console.log("DZN ADM BROAD LOG ACCESS FALLBACK USED", {
        serviceId,
        file: newest.name,
        route: fallback.diagnostics.readable.routeRecommendation,
        sourceLabel: fallback.diagnostics.readable.sourceLabel,
        lineCount: fallback.lines.length,
      });
      files.push({
        name: fallback.diagnostics.newestAdmFileName ?? newest.name,
        path: newest.path,
        lines: fallback.lines,
        readableRouteUsed: fallback.diagnostics.readable.routeRecommendation,
      });
    } else if (fallback.diagnostics.readable.message) {
      readErrors.push(`${newest.name}: ${fallback.diagnostics.readable.message}`);
    }
  }

  const uniqueReadErrors = dedupeStrings(files.length ? readErrors : [...adminLogsErrors, ...readErrors]).slice(0, 8);
  return {
    files,
    candidates: allEntries.map((entry) => ({
      name: entry.name,
      path: entry.path,
      timestamp: timestampScore(entry),
      modifiedAt: entry.modified ?? null,
    })),
    filesFound: allEntries.length,
    newestAdmFileName: newest?.name ?? null,
    previousLatestAdmFileName,
    lastCheckedAt,
    apiStatus: serviceProbe.attempt.status,
    readErrors: uniqueReadErrors,
    readError: uniqueReadErrors[0] ?? null,
  };
}

export async function debugNitradoAdmFileDiscovery(
  token: string,
  serviceId: string,
  options: AdmReadOptions & {
    knownLatestFileName?: string | null;
    sampleLimit?: number;
  } = {},
): Promise<NitradoAdmFileDiscoveryDebug> {
  const checkedAt = new Date().toISOString();
  const serviceProbe = await probeNitradoEndpoint(token, "A gameserver details", `/services/${encodeURIComponent(serviceId)}/gameservers`);
  const gameSpecificLogs = extractGameSpecificLogDetails(serviceProbe.payload);
  const service = normalizeGameserverDetails(serviceProbe.payload, serviceId);
  const preferredEntries = buildPreferredAdmEntries(options.preferredAdmFileName, options.preferredAdmPath);
  const searchDirs = await buildAdmSearchDirs(token, serviceId);
  const listAttempts: AdmListAttempt[] = [];
  const listedEntries: NitradoFileEntry[] = [];

  for (const dir of searchDirs) {
    listedEntries.push(...await listAdmFileEntries(token, serviceId, dir, listAttempts));
  }

  const sourcesByPath = buildAdmCandidateSourceMap({
    gameSpecific: gameSpecificLogs.admLogFiles,
    listed: listedEntries,
    preferred: preferredEntries,
  });
  const allEntries = dedupeFileEntries([
    ...gameSpecificLogs.admLogFiles,
    ...listedEntries,
    ...preferredEntries,
  ]).sort(compareAdmFilesNewestFirst);
  const newestAvailable = allEntries[0] ?? null;
  const newestByFilename = pickNewestByFilenameTimestamp(allEntries);
  const newestByModified = pickNewestByModifiedTime(allEntries);
  const sampleLimit = Math.max(1, Math.min(Math.trunc(options.sampleLimit ?? 12), 24));
  const sampleCandidates = new Set(allEntries.slice(0, sampleLimit).map((entry) => normalizeRemotePath(entry.path).toLowerCase()));
  const debugCandidates: NitradoAdmDiscoveryCandidateDebug[] = [];

  for (const entry of allEntries) {
    const normalizedPath = normalizeRemotePath(entry.path).toLowerCase();
    const shouldSample = sampleCandidates.has(normalizedPath);
    const readAttempts: AdmReadAttempt[] = [];
    let sample: string | null = null;
    let sampleStatus: SampleFetchStatus | SafeApiStatus | "not_attempted" = "not_attempted";
    let sampleError: string | null = null;
    let readResult: AdmFileTextFallbackResult | null = null;

    if (shouldSample) {
      readResult = await readAdmFileTextWithFallback({
        token,
        serviceId,
        fileName: entry.name,
        originalPath: entry.path,
        username: gameSpecificLogs.username,
        options: {
          ...options,
          mode: "sample",
          fullDownloadFallback: true,
          maxPathVariants: Math.min(options.maxPathVariants ?? 1, 1),
          maxTokenizedAttempts: Math.min(options.maxTokenizedAttempts ?? 1, 1),
        },
      });
      readAttempts.push(...readResult.readAttempts);
      sample = readResult.ok ? readResult.text ?? null : null;
      sampleStatus = readResult.ok ? "OK" : readResult.downloadError ? "error" : "not_attempted";
      sampleError = readResult.ok ? null : readResult.downloadError ?? readResult.seekError ?? "ADM file could not be read";
    }
    const seekAttempts = readAttempts.filter((attempt) => attempt.method === "seek");
    const downloadAttempts = readAttempts.filter((attempt) => attempt.method === "download");
    const successfulReadAttempt = readAttempts.find((attempt) => attempt.sampleReadSucceeded);
    const lastSeekAttempt = seekAttempts.at(-1);
    const lastDownloadAttempt = downloadAttempts.at(-1);

    debugCandidates.push({
      name: entry.name,
      path: maskNitradoUsernameInPath(entry.path, gameSpecificLogs.username),
      sources: sourcesByPath.get(normalizedPath) ?? [],
      parsed_timestamp: timestampIso(parseAdmTimestamp(entry.name) ?? parseAdmTimestamp(entry.path)),
      modified_at: entry.modified ?? null,
      sort_key: timestampScore(entry),
      is_adm: isAdmFile(entry),
      selected_as_newest_available: sameAdmEntry(entry, newestAvailable),
      selected_as_expected_by_filename: sameAdmEntry(entry, newestByFilename),
      selected_as_expected_by_modified: sameAdmEntry(entry, newestByModified),
      sample_read_attempted: shouldSample,
      sample_read_success: sample !== null,
      sample_read_error: sample ? null : sampleError,
      readable_sample_status: sample ? "OK" : sampleStatus,
      seek_sample_attempted: seekAttempts.length > 0,
      seek_sample_status: lastSeekAttempt?.sampleFetchStatus ?? lastSeekAttempt?.status ?? "not_attempted",
      seek_sample_error: lastSeekAttempt?.sampleReadSucceeded ? null : lastSeekAttempt?.errorMessageSafe ?? null,
      download_fallback_attempted: downloadAttempts.length > 0,
      download_fallback_status: lastDownloadAttempt?.sampleFetchStatus ?? lastDownloadAttempt?.status ?? "not_attempted",
      download_fallback_error: lastDownloadAttempt?.sampleReadSucceeded ? null : lastDownloadAttempt?.errorMessageSafe ?? null,
      selected_read_method: !sample
        ? "none"
        : readResult?.readMethod ?? (
          successfulReadAttempt?.method === "seek"
            ? "seek"
            : successfulReadAttempt?.method === "download"
              ? "download_fallback"
              : "none"
        ),
      selected_successful_path: readResult?.selectedPath
        ? maskNitradoUsernameInPath(readResult.selectedPath, gameSpecificLogs.username)
        : null,
      attempted_paths: (readResult?.attemptedPaths ?? []).map((attempt) => ({
        ...attempt,
        path: maskNitradoUsernameInPath(attempt.path, gameSpecificLogs.username),
      })),
      first_lines_preview: splitAdmLines(sample).slice(0, 5).map((line) => line.slice(0, 220)),
      read_attempts: readAttempts.map((attempt) => ({
        method: attempt.method,
        pathVariantLabel: attempt.pathVariantLabel,
        requestUrlPathOnly: attempt.requestUrlPathOnly,
        httpStatusCode: attempt.httpStatusCode,
        status: attempt.status,
        sampleFetchAttempted: attempt.sampleFetchAttempted,
        sampleFetchStatus: attempt.sampleFetchStatus,
        sampleReadSucceeded: attempt.sampleReadSucceeded,
        errorMessageSafe: attempt.errorMessageSafe,
      })),
    });
  }

  const selectedNewestAvailable = debugCandidates.find((candidate) => candidate.selected_as_newest_available) ?? null;
  const selectedNewestReadable = debugCandidates.find((candidate) => candidate.sample_read_success) ?? null;
  const expectedByFilename = debugCandidates.find((candidate) => candidate.selected_as_expected_by_filename) ?? null;
  const expectedByModified = debugCandidates.find((candidate) => candidate.selected_as_expected_by_modified) ?? null;
  const knownLatestFile = options.knownLatestFileName ?? null;
  const knownLatestFilePresent = knownLatestFile
    ? debugCandidates.some((candidate) => candidate.name.toLowerCase() === knownLatestFile.toLowerCase())
    : null;
  const problemFlags: string[] = [];
  if (knownLatestFile && knownLatestFilePresent === false) problemFlags.push("known_latest_file_missing_from_nitrado_candidates");
  if (gameSpecificLogs.admLogFiles.length === 0 && listedEntries.length > 0) problemFlags.push("game_specific_log_files_empty_file_browser_used");
  if (gameSpecificLogs.admLogFiles.length > 0 && listedEntries.length > 0) {
    const newestGameSpecific = pickNewestAdmFile([...gameSpecificLogs.admLogFiles]);
    const newestListed = pickNewestAdmFile([...listedEntries]);
    const gameSpecificScore = newestGameSpecific ? timestampScore(newestGameSpecific) ?? 0 : 0;
    const listedScore = newestListed ? timestampScore(newestListed) ?? 0 : 0;
    if (listedScore > gameSpecificScore) problemFlags.push("nitrado_api_log_files_stale_or_missing");
  }
  if (selectedNewestAvailable && expectedByFilename && selectedNewestAvailable.name !== expectedByFilename.name) {
    problemFlags.push("newest_available_differs_from_filename_sort");
  }
  if (selectedNewestAvailable && !selectedNewestAvailable.sample_read_attempted) problemFlags.push("newest_available_not_sampled");
  if (selectedNewestAvailable && !selectedNewestReadable) problemFlags.push("newest_available_not_readable");
  const readableAdmCount = debugCandidates.filter((candidate) => candidate.sample_read_success).length;
  const unreadableAdmCount = debugCandidates.filter((candidate) => candidate.sample_read_attempted && !candidate.sample_read_success).length;

  return {
    ok: true,
    service_id: serviceId,
    username: gameSpecificLogs.username,
    server_name: service.name ?? null,
    base_paths_used: searchDirs.map(displayDir),
    checked_at: checkedAt,
    service_details_status: serviceProbe.attempt.status,
    log_files_raw_count: gameSpecificLogs.logFilesReturned,
    game_specific_adm_count: gameSpecificLogs.admLogFiles.length,
    listed_adm_count: listedEntries.length,
    file_browser_adm_count: listedEntries.length,
    preferred_adm_count: preferredEntries.length,
    total_adm_candidates: allEntries.length,
    merged_adm_count: allEntries.length,
    readable_adm_count: readableAdmCount,
    unreadable_adm_count: unreadableAdmCount,
    list_attempts: listAttempts,
    adm_candidates: debugCandidates,
    selected_newest_available: selectedNewestAvailable,
    selected_newest_readable: selectedNewestReadable,
    newest_by_filename: expectedByFilename,
    newest_by_modified: expectedByModified,
    known_latest_file: knownLatestFile,
    known_latest_file_present: knownLatestFilePresent,
    problem_flags: problemFlags,
  };
}

export function mockNitradoLogAccessDiagnostics(serviceId: string): NitradoLogAccessDiagnostics {
  const newestAdmFileName = "DAYZSERVER_PS4_X64_2026-05-14_11-29-09.ADM";
  return {
    serviceId,
    lastCheckedAt: new Date().toISOString(),
    gameserverUsernameFound: true,
    gameSpecificLogFilesFound: true,
    gameSpecificLogFilesReturned: 1,
    admFilesFromGameSpecific: 1,
    newestAdmFileName,
    testedPathVariants: [
      newestAdmFileName,
      `dayzps/config/${newestAdmFileName}`,
      `/games/{gameserver-username}/noftp/${newestAdmFileName}`,
    ],
    readable: {
      found: true,
      sourceLabel: "MOCK_NITRADO",
      method: "mock",
      lineCount: 14,
      routeRecommendation: "Mock mode only",
      message: "Mock ADM lines are readable through the parser sync path.",
    },
    attempts: [
      {
        label: "MOCK_NITRADO",
        method: "GET",
        requestUrlPathOnly: "/mock/nitrado/log-access",
        httpStatusCode: 200,
        status: "OK",
        responseContentType: "application/json",
        topLevelJsonKeys: ["data"],
        dataKeys: ["log_files"],
        arrayLengths: [{ path: "$.data.log_files", length: 1 }],
        containsLogLikeText: true,
        containsAdmFilenames: true,
        hasDownloadTokenFields: false,
        sampleFetchAttempted: true,
        sampleReadSucceeded: true,
        safeErrorMessage: null,
      },
    ],
  };
}

export async function detectNitradoAdmLogs(
  token: string,
  serviceId: string,
): Promise<AdmLogDetection> {
  const lastCheckedAt = new Date().toISOString();
  const checkedPaths = new Set<string>();
  const listAttempts: AdmListAttempt[] = [];
  const statAttempts: AdmStatAttempt[] = [];
  const serviceDetails = await fetchGameserverDetailsAttempt(token, serviceId);
  const gameSpecificLogs = extractGameSpecificLogDetails(serviceDetails.payload);
  const serviceLogPaths = extractServiceLogPaths(serviceDetails.payload);
  const apiPathVariantEntries = buildAdmReadPathVariants(gameSpecificLogs);
  const apiPathVariants = apiPathVariantEntries.map((entry) => entry.path);
  const pathVariantLabels = createPathVariantLabelMap(apiPathVariantEntries);
  const searchDirs = await buildAdmSearchDirs(token, serviceId);
  const candidates = new Map<string, NitradoFileEntry>();

  const gameSpecificReadPaths = dedupeStrings([
    ...apiPathVariants,
    ...serviceLogPaths.filter((path) => /\.adm$/i.test(path)),
  ]);
  const gameSpecificReadAttempts: AdmReadAttempt[] = [];
  let gameSpecificSampleResult: { sample: string | null; status: SafeApiStatus | "not_attempted"; path: string | null } = {
    sample: null,
    status: "not_attempted",
    path: null,
  };

  for (const path of gameSpecificReadPaths) {
    statAttempts.push(await statNitradoFile(token, serviceId, path, pathVariantLabels));
  }

  for (const path of gameSpecificReadPaths) {
    const result = await readNitradoFileSample(token, serviceId, path, gameSpecificReadAttempts, pathVariantLabels);
    gameSpecificSampleResult = { ...result, path };
    if (result.sample !== null) break;
  }

  for (const dir of searchDirs) {
    checkedPaths.add(displayDir(dir));
    const entries = await listAdmFileEntries(token, serviceId, dir, listAttempts);
    for (const entry of entries) {
      if (isAdmFile(entry)) candidates.set(entry.path.toLowerCase(), entry);
    }
  }

  const newest = pickNewestAdmFile([...candidates.values()]);
  const gameSpecificSelectedPath = gameSpecificSampleResult.sample ? gameSpecificSampleResult.path : apiPathVariants[0] ?? gameSpecificLogs.selectedAdmFile?.path ?? null;
  const gameSpecificSampleReadSucceeded = gameSpecificSampleResult.sample !== null;
  const gameSpecificSampleHasMarkers = containsDayZAdminLogMarkers(gameSpecificSampleResult.sample);
  if (gameSpecificLogs.selectedAdmFile && gameSpecificSampleReadSucceeded && gameSpecificSampleHasMarkers && gameSpecificSelectedPath) {
    const selectedDisplayPath = maskNitradoUsernameInPath(gameSpecificSelectedPath, gameSpecificLogs.username);
    const debug = createAdmDebug({
      exactManualPath: null,
      pathVariants: [],
      apiLogFilePathVariants: apiPathVariants,
      pathsChecked: [...checkedPaths],
      listAttempts,
      statAttempts,
      serviceDetailsAttempt: createServiceDetailsDebug(serviceDetails.status, serviceLogPaths, gameSpecificLogs),
      gameSpecificLogs,
      filesFound: dedupeStrings([
        ...gameSpecificLogs.admLogFiles.map((entry) => entry.path),
        ...[...candidates.values()].map((entry) => entry.path),
      ]),
      selectedPath: gameSpecificSelectedPath,
      fileVisibleThroughStat: statAttempts.some((attempt) => attempt.fileVisible),
      sampleReadStatus: gameSpecificSampleResult.status,
      downloadTokenCreated: gameSpecificReadAttempts.some((attempt) => attempt.downloadTokenCreated),
      sampleReadSucceeded: true,
      samplePreview: gameSpecificSampleResult.sample,
      lastCheckedAt,
      message: buildAdmDebugMessage(
        listAttempts,
        gameSpecificReadAttempts,
        statAttempts,
        serviceDetails.status,
        true,
        true,
        gameSpecificSampleHasMarkers,
        gameSpecificSampleResult.sample,
      ),
      readAttempts: gameSpecificReadAttempts,
    });
    return withInternalAdmPath({
      found: true,
      admFileExists: true,
      sampleReadSucceeded: true,
      newestAdmFileName: gameSpecificLogs.selectedAdmFile.name,
      admPath: selectedDisplayPath,
      lastCheckedAt,
      checkedPaths: [...checkedPaths],
      debug,
    }, gameSpecificSelectedPath);
  }

  if (!newest) {
    const admFileExists = Boolean(gameSpecificLogs.selectedAdmFile || gameSpecificReadAttempts.length);
    const debug = createAdmDebug({
      exactManualPath: null,
      pathVariants: [],
      apiLogFilePathVariants: apiPathVariants,
      pathsChecked: [...checkedPaths],
      listAttempts,
      statAttempts,
      serviceDetailsAttempt: createServiceDetailsDebug(serviceDetails.status, serviceLogPaths, gameSpecificLogs),
      gameSpecificLogs,
      filesFound: [],
      selectedPath: null,
      fileVisibleThroughStat: false,
      sampleReadStatus: gameSpecificSampleResult.status,
      downloadTokenCreated: gameSpecificReadAttempts.some((attempt) => attempt.downloadTokenCreated),
      sampleReadSucceeded: gameSpecificSampleReadSucceeded,
      samplePreview: gameSpecificSampleResult.sample,
      lastCheckedAt,
      message: buildAdmDebugMessage(
        listAttempts,
        gameSpecificReadAttempts,
        statAttempts,
        serviceDetails.status,
        admFileExists,
        gameSpecificSampleReadSucceeded,
        gameSpecificSampleHasMarkers,
        gameSpecificSampleResult.sample,
      ),
      readAttempts: gameSpecificReadAttempts,
    });
    return {
      found: false,
      admFileExists,
      sampleReadSucceeded: gameSpecificSampleReadSucceeded,
      newestAdmFileName: gameSpecificLogs.selectedAdmFile?.name ?? null,
      admPath: gameSpecificSelectedPath ? maskNitradoUsernameInPath(gameSpecificSelectedPath, gameSpecificLogs.username) : null,
      lastCheckedAt,
      checkedPaths: [...checkedPaths],
      debug,
    };
  }

  const readAttempts: AdmReadAttempt[] = [];
  const sampleResult = await readNitradoFileSample(token, serviceId, newest.path, readAttempts, pathVariantLabels);
  readAttempts.unshift(...gameSpecificReadAttempts);
  const sampleReadSucceeded = sampleResult.sample !== null;
  const sampleHasMarkers = containsDayZAdminLogMarkers(sampleResult.sample);
  const debug = createAdmDebug({
    exactManualPath: null,
    pathVariants: [],
    apiLogFilePathVariants: apiPathVariants,
    pathsChecked: [...checkedPaths],
    listAttempts,
    statAttempts,
    serviceDetailsAttempt: createServiceDetailsDebug(serviceDetails.status, serviceLogPaths, gameSpecificLogs),
    gameSpecificLogs,
    filesFound: dedupeStrings([
      ...gameSpecificLogs.admLogFiles.map((entry) => entry.path),
      ...[...candidates.values()].map((entry) => entry.path),
    ]),
    selectedPath: newest.path,
    fileVisibleThroughStat: true,
    sampleReadStatus: sampleResult.status,
    downloadTokenCreated: readAttempts.some((attempt) => attempt.downloadTokenCreated),
    sampleReadSucceeded,
    samplePreview: sampleResult.sample,
    lastCheckedAt,
    message: buildAdmDebugMessage(listAttempts, readAttempts, statAttempts, serviceDetails.status, true, sampleReadSucceeded, sampleHasMarkers, sampleResult.sample),
    readAttempts,
  });
  return withInternalAdmPath({
    found: sampleReadSucceeded && sampleHasMarkers,
    admFileExists: true,
    sampleReadSucceeded,
    newestAdmFileName: newest.name,
    admPath: maskNitradoUsernameInPath(newest.path, gameSpecificLogs.username),
    lastCheckedAt,
    checkedPaths: [...checkedPaths],
    debug,
  }, newest.path);
}

export async function testExactNitradoAdmPath(
  token: string,
  serviceId: string,
  inputPath: string,
): Promise<AdmLogDetection> {
  const lastCheckedAt = new Date().toISOString();
  const pathVariants = createAdmPathVariants(inputPath);
  const serviceDetails = await fetchGameserverDetailsAttempt(token, serviceId);
  const gameSpecificLogs = extractGameSpecificLogDetails(serviceDetails.payload);
  const serviceLogPaths = extractServiceLogPaths(serviceDetails.payload);
  const serviceAdmPaths = serviceLogPaths.filter((path) => /\.adm$/i.test(path));
  const apiPathVariantEntries = buildAdmReadPathVariants(gameSpecificLogs, inputPath);
  const apiPathVariants = apiPathVariantEntries.map((entry) => entry.path);
  const pathVariantLabels = createPathVariantLabelMap(apiPathVariantEntries);
  const allPathVariants = dedupeStrings([
    ...apiPathVariants,
    ...serviceAdmPaths.flatMap(createAdmPathVariants),
    ...pathVariants,
  ]);
  const exactDirs = createExactAdmListDirs([...allPathVariants, ...serviceLogPaths]);
  const listAttempts: AdmListAttempt[] = [];
  const statAttempts: AdmStatAttempt[] = [];
  const candidates = new Map<string, NitradoFileEntry>();

  const attempts = await Promise.all(
    exactDirs.flatMap((dir) =>
      EXACT_ADM_SEARCH_TERMS.map((search) => fetchFileListAttempt(token, serviceId, dir, search)),
    ),
  );
  for (const attempt of attempts) {
    listAttempts.push(attempt);
    for (const entry of attempt.entries) {
      if (isAdmFile(entry)) {
        candidates.set(entry.path.toLowerCase(), entry);
      }
    }
  }

  for (const path of allPathVariants) {
    statAttempts.push(await statNitradoFile(token, serviceId, path, pathVariantLabels));
  }

  const matchingCandidate = findMatchingAdmCandidate([...candidates.values()], allPathVariants);
  const newest = pickNewestAdmFile([...candidates.values()]);
  const readPaths = dedupeStrings([
    ...apiPathVariants,
    ...serviceAdmPaths,
    ...(matchingCandidate ? [matchingCandidate.path] : []),
    ...allPathVariants,
    ...(newest ? [newest.path] : []),
  ]);
  const readAttempts: AdmReadAttempt[] = [];
  let sampleResult: { sample: string | null; status: SafeApiStatus | "not_attempted"; path: string | null } = {
    sample: null,
    status: "not_attempted",
    path: null,
  };
  let successfulReadPath: string | null = null;

  for (const path of readPaths) {
    const result = await readNitradoFileSample(token, serviceId, path, readAttempts, pathVariantLabels);
    sampleResult = { ...result, path };
    if (result.sample !== null) {
      successfulReadPath = path;
      break;
    }
  }

  const selectedPath = successfulReadPath ?? matchingCandidate?.path ?? allPathVariants[0] ?? newest?.path ?? null;
  const selectedEntry = selectedPath ? findEntryForPath([...candidates.values()], selectedPath) : null;
  const sampleReadSucceeded = sampleResult.sample !== null;
  const fileVisibleThroughStat = statAttempts.some((attempt) => attempt.fileVisible);
  const admFileExists = Boolean(selectedEntry || candidates.size || fileVisibleThroughStat || sampleReadSucceeded || gameSpecificLogs.selectedAdmFile);
  const sampleHasMarkers = containsDayZAdminLogMarkers(sampleResult.sample);
  const found = admFileExists && sampleReadSucceeded && sampleHasMarkers;
  const filesFound = [...candidates.values()].map((entry) => entry.path);
  const pathsChecked = dedupeStrings([...exactDirs, ...allPathVariants]).map(displayDir);
  const debug = createAdmDebug({
    exactManualPath: inputPath,
    pathVariants: allPathVariants,
    apiLogFilePathVariants: apiPathVariants,
    pathsChecked,
    listAttempts,
    statAttempts,
    serviceDetailsAttempt: createServiceDetailsDebug(serviceDetails.status, serviceLogPaths, gameSpecificLogs),
    gameSpecificLogs,
    filesFound: dedupeStrings([...gameSpecificLogs.admLogFiles.map((entry) => entry.path), ...filesFound]),
    selectedPath,
    fileVisibleThroughStat,
    sampleReadStatus: sampleResult.status,
    downloadTokenCreated: readAttempts.some((attempt) => attempt.downloadTokenCreated),
    sampleReadSucceeded,
    samplePreview: sampleResult.sample,
    lastCheckedAt,
    message: buildAdmDebugMessage(
      listAttempts,
      readAttempts,
      statAttempts,
      serviceDetails.status,
      filesFound.length > 0 || admFileExists,
      sampleReadSucceeded,
      sampleHasMarkers,
      sampleResult.sample,
    ),
    readAttempts,
  });

  return withInternalAdmPath({
    found,
    admFileExists,
    sampleReadSucceeded,
    newestAdmFileName: selectedEntry?.name ?? gameSpecificLogs.selectedAdmFile?.name ?? selectedPath?.split("/").filter(Boolean).at(-1) ?? null,
    admPath: selectedPath ? maskNitradoUsernameInPath(found ? normalizeRemotePath(selectedPath) : selectedPath, gameSpecificLogs.username) : null,
    lastCheckedAt,
    checkedPaths: pathsChecked,
    debug,
  }, selectedPath);
}

export function mockAdmLogDetection(): AdmLogDetection {
  const newestAdmFileName = "DAYZSERVER_PS4_X64_2026-05-14_11-29-09.ADM";
  const admPath = `dayzps/config/${newestAdmFileName}`;
  const lastCheckedAt = new Date().toISOString();
  const mockResponseShape = {
    hasData: true,
    hasToken: true,
    hasTokenUrl: true,
    hasTokenValue: true,
    topLevelKeys: ["data"],
    dataKeys: ["token"],
    hasDataToken: true,
    hasDataTokenUrl: true,
    hasDataTokenValue: true,
    hasDataDownload: false,
    hasDataUrl: false,
  };
  return {
    found: true,
    admFileExists: true,
    sampleReadSucceeded: true,
    newestAdmFileName,
    admPath,
    lastCheckedAt,
    checkedPaths: ["dayzps/config", "dayzps", "config", "logs"],
    debug: {
      pathsChecked: ["dayzps/config", "dayzps", "config", "logs"],
      listAttempts: [
        { dir: "dayzps/config", search: ".ADM", status: "OK", fileCount: 1, admFileCount: 1 },
      ],
      filesFound: [admPath],
      exactSelectedAdmPath: admPath,
      exactManualPath: admPath,
      pathVariants: [admPath, `/${admPath}`],
      apiLogFilePathVariants: ["/games/{gameserver-username}/noftp/DAYZSERVER_PS4_X64_2026-05-14_11-29-09.ADM"],
      methodsTried: [
        {
          method: "download",
          path: admPath,
          pathVariantLabel: "C",
          requestUrlPathOnly: "/services/{serviceId}/gameservers/file_server/download?file=dayzps%2Fconfig%2FDAYZSERVER_PS4_X64_2026-05-14_11-29-09.ADM",
          httpStatusCode: 200,
          responseContentType: "application/json",
          pathRedacted: admPath,
          status: "OK",
          responseShape: mockResponseShape,
          errorMessageSafe: null,
          downloadTokenCreated: true,
          tokenUrlReceived: true,
          sampleFetchAttempted: true,
          sampleFetchStatus: "OK",
          sampleReadSucceeded: true,
          success: true,
        },
        {
          method: "seek",
          path: admPath,
          pathVariantLabel: "C",
          requestUrlPathOnly: "/services/{serviceId}/gameservers/file_server/seek?file=dayzps%2Fconfig%2FDAYZSERVER_PS4_X64_2026-05-14_11-29-09.ADM&offset=0&length=4096&mode=raw",
          httpStatusCode: 200,
          responseContentType: "application/json",
          pathRedacted: admPath,
          status: "OK",
          responseShape: mockResponseShape,
          errorMessageSafe: null,
          downloadTokenCreated: true,
          tokenUrlReceived: true,
          sampleFetchAttempted: true,
          sampleFetchStatus: "OK",
          sampleReadSucceeded: true,
          success: true,
        },
        {
          method: "stat",
          path: admPath,
          pathVariantLabel: "C",
          requestUrlPathOnly: "/services/{serviceId}/gameservers/file_server/stat?files[]=dayzps%2Fconfig%2FDAYZSERVER_PS4_X64_2026-05-14_11-29-09.ADM",
          httpStatusCode: 200,
          responseContentType: "application/json",
          pathRedacted: admPath,
          status: "OK",
          fileVisible: true,
          responseShape: emptyResponseShape(),
          errorMessageSafe: null,
          success: true,
        },
        { method: "list", dir: "dayzps/config", search: ".ADM", status: "OK", entriesReturned: 1, admFilesFound: 1 },
      ],
      statAttempts: [{
        path: admPath,
        pathVariantLabel: "C",
        requestUrlPathOnly: "/services/{serviceId}/gameservers/file_server/stat?files[]=dayzps%2Fconfig%2FDAYZSERVER_PS4_X64_2026-05-14_11-29-09.ADM",
        httpStatusCode: 200,
        responseContentType: "application/json",
        status: "OK",
        fileVisible: true,
        responseShape: emptyResponseShape(),
        errorMessageSafe: null,
        success: true,
      }],
      serviceDetailsAttempt: {
        status: "OK",
        pathsFound: 1,
        gameserverUsernameFound: true,
        gameSpecificLogFilesFound: true,
        logFilesReturned: 3,
        gameSpecificAdmFilesFound: 1,
        selectedGameSpecificAdmFile: newestAdmFileName,
      },
      gameserverUsernameFound: true,
      gameSpecificLogFilesFound: true,
      gameSpecificLogFilesReturned: 3,
      gameSpecificAdmFilesFound: [newestAdmFileName],
      selectedGameSpecificAdmFile: newestAdmFileName,
      apiLogFilePathTested: "/games/{gameserver-username}/noftp/DAYZSERVER_PS4_X64_2026-05-14_11-29-09.ADM",
      actualUsernameUsed: true,
      usernameRedactedInUi: true,
      tokenUrlReceived: true,
      sampleFetchAttempted: true,
      sampleFetchStatus: "OK",
      fileVisibleThroughStat: true,
      downloadTokenCreated: true,
      sampleReadStatus: "OK",
      sampleReadSucceeded: true,
      samplePreview: "AdminLog started\nPlayer MockSurvivor is connected\nPlayer MockSurvivor placed Fireplace",
      lastCheckedAt,
      message: null,
      readAttempts: [{
        path: admPath,
        method: "download",
        pathVariantLabel: "C",
        requestUrlPathOnly: "/services/{serviceId}/gameservers/file_server/download?file=dayzps%2Fconfig%2FDAYZSERVER_PS4_X64_2026-05-14_11-29-09.ADM",
        httpStatusCode: 200,
        responseContentType: "application/json",
        status: "OK",
        responseShape: mockResponseShape,
        errorMessageSafe: null,
        downloadTokenCreated: true,
        tokenUrlReceived: true,
        sampleFetchAttempted: true,
        sampleFetchStatus: "OK",
        sampleReadSucceeded: true,
        success: true,
      }],
    },
  };
}

export function isDayZService(service: NitradoService) {
  const haystack = `${service.name} ${service.game}`.toLowerCase();
  return haystack.includes("dayz") || haystack.includes("day z");
}

function normalizeServices(services: NitradoRawService[]): NitradoService[] {
  return services.map((service) => {
    const details = service.details ?? {};
    const name = details.name || `Nitrado Service ${service.id ?? service.service_id ?? ""}`.trim();
    return {
      id: String(service.id ?? service.service_id ?? ""),
      name,
      game: details.game || details.folder_short || details.portlist_short || service.type || "Unknown",
      region: details.address?.split(":")[0],
      ipAddress: details.address?.split(":")[0],
      platform: detectPlatform(`${details.game ?? ""} ${details.folder_short ?? ""} ${details.portlist_short ?? ""}`),
      status: service.status,
    };
  });
}

export function normalizeGameserverDetails(payload: unknown, serviceId: string): NitradoService {
  const gameserver = findRecordByKey(payload, "gameserver") ?? {};
  const details = isRecord(gameserver.details) ? gameserver.details : {};
  const settings = isRecord(gameserver.settings) ? gameserver.settings : {};
  const config = isRecord(settings.config) ? settings.config : {};
  const query = isRecord(gameserver.query) ? gameserver.query : {};
  const gameSpecific = isRecord(gameserver.game_specific) ? gameserver.game_specific : {};

  const name = firstString(
    config.hostname,
    gameserver.name,
    gameserver.hostname,
    details.name,
    details.server_name,
    query.name,
  ) || `Nitrado Service ${serviceId}`;
  const game = firstString(
    gameserver.game,
    gameserver.game_human,
    gameserver.game_short,
    details.game,
    details.folder_short,
    details.portlist_short,
    gameSpecific.game,
  ) || "Unknown";
  const ipAddress = normalizeIpAddress(firstString(
    gameserver.ip,
    gameserver.address,
    query.ip,
    query.address,
    details.address,
  ));
  const platform = firstString(
    gameSpecific.platform,
    gameserver.platform,
    details.platform,
  ) || detectPlatform(`${game} ${details.folder_short ?? ""} ${details.portlist_short ?? ""}`);
  const playerSlots = firstNumber(
    gameserver.slots,
    gameserver.player_slots,
    gameserver.maxplayers,
    config.slots,
    config.maxplayers,
    query.maxplayers,
    query.max_players,
  );
  const status = firstString(gameserver.status, query.status, details.status);

  return {
    id: serviceId,
    name,
    game,
    region: ipAddress,
    platform,
    ipAddress,
    playerSlots,
    status,
  };
}

function nitradoHeaders(token: string) {
  return {
    authorization: `Bearer ${token}`,
    accept: "application/json",
  };
}

async function buildAdmSearchDirs(token: string, serviceId: string, maxDirs?: number) {
  const [bookmarks, serviceDetails] = await Promise.all([
    fetchFileBookmarks(token, serviceId),
    fetchGameserverDetails(token, serviceId),
  ]);

  // A scheduled discovery can have a budget of just one directory.
  const service = normalizeGameserverDetails(serviceDetails, serviceId);
  const dirs = new Set(/dayzxb|xbox|^(?:xb|x1)$/i.test(service.game) || /^(?:xb|x1)/i.test(service.platform ?? "")
    ? ["dayzxb/config", "dayzxb", ...ADM_SEARCH_DIRS] : ADM_SEARCH_DIRS);
  for (const value of [...extractPathLikeStrings(bookmarks), ...extractPathLikeStrings(serviceDetails)]) {
    addPathCandidates(dirs, value);
  }

  const limit = Math.max(1, Math.min(32, Math.trunc(maxDirs ?? 32)));
  return [...dirs].slice(0, limit);
}

async function listAdmFileEntries(
  token: string,
  serviceId: string,
  dir: string,
  listAttempts?: AdmListAttempt[],
  maxSearches?: number,
) {
  const seen = new Map<string, NitradoFileEntry>();
  const searches = [".ADM", ".adm", "DayZServer", "DAYZSERVER", "ADM", undefined];
  const limitedSearches = searches.slice(0, Math.max(1, Math.min(searches.length, Math.trunc(maxSearches ?? searches.length))));
  for (const search of limitedSearches) {
    const attempt = await fetchFileListAttempt(token, serviceId, dir, search);
    listAttempts?.push(attempt);
    for (const entry of attempt.entries) {
      if (isAdmFile(entry)) seen.set(entry.path.toLowerCase(), entry);
    }
  }
  return [...seen.values()];
}

async function fetchFileListAttempt(
  token: string,
  serviceId: string,
  dir: string,
  search?: string,
): Promise<AdmListAttempt & { entries: NitradoFileEntry[] }> {
  try {
    const url = new URL(`${NITRADO_API}/services/${encodeURIComponent(serviceId)}/gameservers/file_server/list`);
    if (dir) url.searchParams.set("dir", dir);
    if (search) url.searchParams.set("search", search);
    const response = await fetch(url, { headers: nitradoHeaders(token) });
    if (!response.ok) {
      return {
        dir: displayDir(dir),
        search: search ?? null,
        status: safeResponseStatus(response),
        fileCount: 0,
        admFileCount: 0,
        entries: [],
      };
    }
    const payload = await response.json();
    const entries = normalizeFileEntries(payload, dir);
    return {
      dir: displayDir(dir),
      search: search ?? null,
      status: "OK",
      fileCount: entries.length,
      admFileCount: entries.filter(isAdmFile).length,
      entries,
    };
  } catch {
    return {
      dir: displayDir(dir),
      search: search ?? null,
      status: "error",
      fileCount: 0,
      admFileCount: 0,
      entries: [],
    };
  }
}

async function fetchFileBookmarks(token: string, serviceId: string) {
  try {
    const response = await fetch(
      `${NITRADO_API}/services/${encodeURIComponent(serviceId)}/gameservers/file_server/bookmarks`,
      { headers: nitradoHeaders(token) },
    );
    if (!response.ok) return null;
    return response.json();
  } catch {
    return null;
  }
}

async function fetchGameserverDetails(token: string, serviceId: string) {
  const result = await fetchGameserverDetailsAttempt(token, serviceId);
  return result.payload;
}

async function fetchGameserverDetailsAttempt(token: string, serviceId: string) {
  try {
    const response = await fetch(
      `${NITRADO_API}/services/${encodeURIComponent(serviceId)}/gameservers`,
      { headers: nitradoHeaders(token) },
    );
    if (!response.ok) return { status: safeResponseStatus(response), payload: null };
    return { status: "OK" as const, payload: await response.json() };
  } catch {
    return { status: "error" as const, payload: null };
  }
}

async function runNitradoLogAccessDiagnosticsInternal(
  token: string,
  serviceId: string,
  options: AdmReadOptions = {},
): Promise<{ lines: string[]; diagnostics: NitradoLogAccessDiagnostics }> {
  const lastCheckedAt = new Date().toISOString();
  const attempts: NitradoLogAccessAttempt[] = [];
  let readableLines: string[] = [];
  let readableSourceLabel: string | null = null;
  let readableMethod: string | null = null;
  let readablePath: string | null = null;
  let routeRecommendation: string | null = null;

  const base = `/services/${encodeURIComponent(serviceId)}/gameservers`;
  const serviceProbe = await probeNitradoEndpoint(token, "A gameserver details", base);
  attempts.push(serviceProbe.attempt);

  const gameSpecificLogs = extractGameSpecificLogDetails(serviceProbe.payload);
  const selectedGameSpecificLogs = withPreferredAdmFile(gameSpecificLogs, options.preferredAdmFileName, options.preferredAdmPath);
  const selectedAdmPath = selectedGameSpecificLogs.selectedAdmFile?.path ?? selectedGameSpecificLogs.selectedAdmFile?.name ?? "";
  const pathVariants = limitAdmReadPathVariants(
    buildAdmReadPathVariants(selectedGameSpecificLogs),
    selectedAdmPath,
    options.maxPathVariants ?? 1,
  );
  const pathVariantLabels = createPathVariantLabelMap(pathVariants);
  const testedPathVariants = pathVariants.map((variant) => maskNitradoUsernameInPath(variant.path, selectedGameSpecificLogs.username));

  const adminLogEndpoints = [
    { label: "B admin_logs", path: `${base}/admin_logs` },
    { label: "C admin_logs limit", path: `${base}/admin_logs?limit=100` },
    { label: "D admin_logs count", path: `${base}/admin_logs?count=100` },
    { label: "E logs", path: `${base}/logs` },
    { label: "F logs admin", path: `${base}/logs/admin` },
  ];

  for (const endpoint of adminLogEndpoints) {
    const probe = await probeNitradoEndpoint(token, endpoint.label, endpoint.path);
    const lines = extractAdmLinesFromPayload(probe.payload, probe.bodyText);
    const hasReadableAdminLogs = lines.length > 0 && lines.some((line) => containsDayZAdminLogMarkers(line));
    attempts.push({
      ...probe.attempt,
      containsLogLikeText: probe.attempt.containsLogLikeText || hasReadableAdminLogs,
      sampleReadSucceeded: hasReadableAdminLogs,
    });
    if (!readableLines.length && hasReadableAdminLogs) {
      readableLines = lines;
      readableSourceLabel = endpoint.label;
      readableMethod = "admin_logs";
      readablePath = endpoint.path;
      routeRecommendation = endpoint.path.replace(base, "/services/{serviceId}/gameservers");
    }
  }

  const listEndpoints = [
    { label: "G list root", path: `${base}/file_server/list?dir=${encodeURIComponent("/")}` },
    { label: "H list dayzps config", path: `${base}/file_server/list?dir=${encodeURIComponent("dayzps/config")}` },
    { label: "I list slash dayzps config", path: `${base}/file_server/list?dir=${encodeURIComponent("/dayzps/config")}` },
  ];

  for (const endpoint of listEndpoints) {
    const probe = await probeNitradoEndpoint(token, endpoint.label, endpoint.path);
    attempts.push(probe.attempt);
  }

  for (const variant of pathVariants) {
    const downloadAttempts: AdmReadAttempt[] = [];
    const download = await readNitradoFileViaDownload(token, serviceId, variant.path, downloadAttempts, pathVariantLabels, options);
    attempts.push(logAccessAttemptFromRead(`J download ${variant.label}`, download, downloadAttempts.at(-1), "download", variant.path, selectedGameSpecificLogs.username));
    const downloadLines = splitAdmLines(download.sample);
    if (!readableLines.length && downloadLines.some((line) => containsDayZAdminLogMarkers(line))) {
      readableLines = downloadLines;
      readableSourceLabel = `J download ${variant.label}`;
      readableMethod = "file_server/download";
      readablePath = variant.path;
      routeRecommendation = "/services/{serviceId}/gameservers/file_server/download";
    }
    if (hasWorkerSubrequestLimitAttempt(downloadAttempts)) break;

    const seekAttempts: AdmReadAttempt[] = [];
    const seek = await readNitradoFileViaSeek(token, serviceId, variant.path, seekAttempts, pathVariantLabels, options);
    attempts.push(logAccessAttemptFromRead(`K seek ${variant.label}`, seek, seekAttempts.at(-1), "seek", variant.path, selectedGameSpecificLogs.username));
    const seekLines = splitAdmLines(seek.sample);
    if (!readableLines.length && seekLines.some((line) => containsDayZAdminLogMarkers(line))) {
      readableLines = seekLines;
      readableSourceLabel = `K seek ${variant.label}`;
      readableMethod = "file_server/seek";
      readablePath = variant.path;
      routeRecommendation = "/services/{serviceId}/gameservers/file_server/seek";
    }
    if (hasWorkerSubrequestLimitAttempt(seekAttempts)) break;

    const stat = await statNitradoFile(token, serviceId, variant.path, pathVariantLabels);
    attempts.push(logAccessAttemptFromStat(`L stat ${variant.label}`, stat, selectedGameSpecificLogs.username));
  }

  const diagnostics: NitradoLogAccessDiagnostics = {
    serviceId,
    lastCheckedAt,
    gameserverUsernameFound: selectedGameSpecificLogs.usernameFound,
    gameSpecificLogFilesFound: selectedGameSpecificLogs.logFilesFound,
    gameSpecificLogFilesReturned: selectedGameSpecificLogs.logFilesReturned,
    admFilesFromGameSpecific: selectedGameSpecificLogs.admLogFiles.length,
    newestAdmFileName: selectedGameSpecificLogs.selectedAdmFile?.name ?? null,
    testedPathVariants,
    readable: {
      found: readableLines.length > 0,
      sourceLabel: readableSourceLabel,
      method: readableMethod,
      lineCount: readableLines.length,
      routeRecommendation,
      message: readableLines.length
        ? "ADM log content was readable through a tested Nitrado route."
        : "ADM file list is visible through Nitrado API, but file contents are not available through the tested Nitrado API routes.",
    },
    attempts,
  };

  if (readableLines.length) {
    console.log("DZN ADM FILE READ VARIANT USED", {
      serviceId,
      sourceLabel: readableSourceLabel,
      method: readableMethod,
      path: readablePath
        ? maskNitradoUsernameInPath(redactServiceIdInPath(readablePath), selectedGameSpecificLogs.username)
        : null,
      routeRecommendation,
      lineCount: readableLines.length,
    });
  }

  return { lines: readableLines, diagnostics };
}

async function readNitradoFileSample(
  token: string,
  serviceId: string,
  file: string,
  readAttempts?: AdmReadAttempt[],
  pathVariantLabels?: Map<string, string>,
  options: AdmReadOptions = {},
) {
  const attemptStart = readAttempts?.length ?? 0;
  if (options.mode === "full") {
    const download = await readNitradoFileViaDownload(token, serviceId, file, readAttempts, pathVariantLabels, {
      ...options,
      mode: "full",
    });
    if (download.sample !== null) return download;
    if (readAttempts && hasWorkerSubrequestLimitAttempt(readAttempts, attemptStart)) return download;
    return readNitradoFileViaSeek(token, serviceId, file, readAttempts, pathVariantLabels, {
      ...options,
      mode: "sample",
    });
  }

  const seek = await readNitradoFileViaSeek(token, serviceId, file, readAttempts, pathVariantLabels, {
    ...options,
    mode: "sample",
  });
  if (seek.sample !== null) return seek;
  if (readAttempts && hasWorkerSubrequestLimitAttempt(readAttempts, attemptStart)) return seek;
  if (options.fullDownloadFallback === false) return seek;

  const download = await readNitradoFileViaDownload(token, serviceId, file, readAttempts, pathVariantLabels, {
    ...options,
    mode: "full",
  });
  if (download.sample !== null) return download;
  return download.errorMessageSafe ? download : seek;
}

function limitAdmReadPathVariants(variants: AdmPathVariant[], manualPath: string, maxPathVariants: number | undefined) {
  const max = Math.max(1, Math.min(ADM_DEBUG_READ_PATH_VARIANTS, Math.trunc(Number(maxPathVariants ?? ADM_DEFAULT_READ_PATH_VARIANTS) || ADM_DEFAULT_READ_PATH_VARIANTS)));
  const manual = normalizeRemotePath(manualPath);
  const fileName = manual.split("/").filter(Boolean).at(-1) ?? manual;
  const labelPriority = new Map([
    ["dayzxb-config", -2],
    ["slash-dayzxb-config", 1],
    ["dayzps-config", 0],
    ["original", manual.includes("/") ? 0 : 1],
    ["slash-dayzps-config", 1],
    ["games-noftp-dayzps-config", 2],
    ["slash-games-noftp-dayzps-config", 3],
    ["games-ftproot-dayzps-config", 4],
    ["slash-games-ftproot-dayzps-config", 5],
    ["config", 6],
    ["filename", 7],
    ["slash-config", 8],
    ["slash-filename", 9],
    ["games-noftp-config", 10],
    ["slash-games-noftp-config", 11],
    ["games-ftproot-config", 12],
    ["slash-games-ftproot-config", 13],
    ["games-noftp-filename", 14],
    ["slash-games-noftp-filename", 15],
    ["games-ftproot-filename", 16],
    ["slash-games-ftproot-filename", 17],
  ]);
  return [...variants]
    .sort((a, b) => {
      const aPath = normalizeRemotePath(a.path);
      const bPath = normalizeRemotePath(b.path);
      const aExact = manual.includes("/") && aPath === manual ? 0 : 1;
      const bExact = manual.includes("/") && bPath === manual ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      const aFile = aPath.split("/").filter(Boolean).at(-1) === fileName ? 0 : 1;
      const bFile = bPath.split("/").filter(Boolean).at(-1) === fileName ? 0 : 1;
      if (aFile !== bFile) return aFile - bFile;
      const aPriority = labelPriority.get(a.label) ?? 99;
      const bPriority = labelPriority.get(b.label) ?? 99;
      if (aPriority !== bPriority) return aPriority - bPriority;
      return a.label.localeCompare(b.label);
    })
    .slice(0, max);
}

async function readNitradoFileViaSeekChunked(
  token: string,
  serviceId: string,
  file: string,
  readAttempts: AdmReadAttempt[],
  pathVariantLabels: Map<string, string>,
  options: AdmReadOptions,
) {
  const maxBytes = Math.max(ADM_SEEK_CHUNK_BYTES, Math.min(ADM_FULL_READ_BYTES, Math.trunc(Number(options.seekLengthBytes ?? ADM_FULL_READ_BYTES) || ADM_FULL_READ_BYTES)));
  const configuredMaxChunks = Math.trunc(Number(options.maxChunkedReadChunks ?? ADM_MAX_SEEK_CHUNKS) || ADM_MAX_SEEK_CHUNKS);
  const maxChunks = Math.max(1, Math.min(ADM_MAX_SEEK_CHUNKS, configuredMaxChunks, Math.ceil(maxBytes / ADM_SEEK_CHUNK_BYTES)));
  let combined = "";
  let lastFailure: AdmSampleResult | null = null;

  for (let index = 0; index < maxChunks; index += 1) {
    const chunk = await readNitradoFileViaSeek(token, serviceId, file, readAttempts, pathVariantLabels, {
      ...options,
      mode: "full",
      seekDiagnosticMethod: "seek_chunk",
      seekOffsetBytes: index * ADM_SEEK_CHUNK_BYTES,
      seekLengthBytes: ADM_SEEK_CHUNK_BYTES,
      recordSuccessDiagnostics: false,
    });
    if (!chunk.sample) {
      lastFailure = chunk;
      break;
    }
    combined += chunk.sample;
    if (chunk.sample.length < ADM_SEEK_CHUNK_BYTES || combined.length >= maxBytes) break;
  }

  if (combined.length > 0) {
    return createSampleResult(combined.slice(0, maxBytes), "OK", false, "OK", true, null);
  }
  return lastFailure ?? createSampleResult(null, "error", false, "error", false, "Chunked seek did not return ADM text");
}

export async function readAdmFileTextWithFallback(params: {
  token: string;
  serviceId: string;
  fileName: string;
  originalPath?: string | null;
  username?: string | null;
  options?: AdmReadOptions;
}): Promise<AdmFileTextFallbackResult> {
  const fileName = params.fileName.trim();
  const originalPath = params.originalPath?.trim() || fileName;
  const details: GameSpecificLogDetails = {
    username: params.username ?? null,
    usernameFound: Boolean(params.username),
    logFilesFound: Boolean(originalPath),
    logFilesReturned: originalPath ? 1 : 0,
    admLogFiles: [{ name: fileName, path: originalPath, type: "file" }],
    selectedAdmFile: { name: fileName, path: originalPath, type: "file" },
    logContextPaths: originalPath ? [originalPath] : [],
  };
  const variants = limitAdmReadPathVariants(
    buildAdmReadPathVariants(details, originalPath),
    originalPath,
    params.options?.maxPathVariants,
  );
  const labels = createPathVariantLabelMap(variants);
  const readAttempts: AdmReadAttempt[] = [];
  const mode = params.options?.mode ?? "full";
  const maxReadAttempts = Math.max(1, Math.min(12, Math.trunc(Number(params.options?.maxReadAttemptsPerFile ?? 12) || 12)));
  let seekError: string | undefined;
  let downloadError: string | undefined;
  const attemptedPaths: AdmFileTextReadPathAttempt[] = [];

  for (const variant of variants) {
    if (readAttempts.length >= maxReadAttempts) {
      seekError = "ADM read attempt budget reached; DZN will continue on a later Worker tick.";
      break;
    }
    const variantAttemptStart = readAttempts.length;
    const probeFirst = mode === "full" && params.options?.seekProbe !== false;
    const seek = probeFirst
      ? await readNitradoFileViaSeek(params.token, params.serviceId, variant.path, readAttempts, labels, {
          ...params.options,
          mode: "sample",
          seekDiagnosticMethod: "seek_probe",
          seekLengthBytes: ADM_SEEK_PROBE_BYTES,
        })
      : await readNitradoFileViaSeek(params.token, params.serviceId, variant.path, readAttempts, labels, {
          ...params.options,
          mode: mode === "full" ? "full" : "sample",
        });

    if (hasWorkerSubrequestLimitAttempt(readAttempts, variantAttemptStart)) {
      seekError = "Cloudflare Worker subrequest limit reached before ADM file read could complete";
      break;
    }

    if (seek.sample && containsDayZAdminLogMarkers(seek.sample)) {
      if (mode !== "full") {
        return {
          ok: true,
          text: seek.sample,
          selectedPath: variant.path,
          readMethod: "seek",
          seekAttempted: true,
          seekOk: true,
          seekError: undefined,
          downloadAttempted: false,
          downloadOk: false,
          downloadError: undefined,
          attemptedPaths: [],
          readAttempts,
        };
      }

      const fullSeek = probeFirst
        ? readAttempts.length < maxReadAttempts
          ? await readNitradoFileViaSeek(params.token, params.serviceId, variant.path, readAttempts, labels, {
            ...params.options,
            mode: "full",
            seekDiagnosticMethod: "seek",
            seekLengthBytes: ADM_FULL_READ_BYTES,
          })
          : createSampleResult(null, "error", false, "not_attempted", false, "ADM read attempt budget reached")
        : seek;
      if (fullSeek.sample && containsDayZAdminLogMarkers(fullSeek.sample)) {
        return {
          ok: true,
          text: fullSeek.sample,
          selectedPath: variant.path,
          readMethod: "seek",
          seekAttempted: true,
          seekOk: true,
          seekError: undefined,
          downloadAttempted: false,
          downloadOk: false,
          downloadError: undefined,
          attemptedPaths: [],
          readAttempts,
        };
      }
      if (hasWorkerSubrequestLimitAttempt(readAttempts, variantAttemptStart)) {
        seekError = "Cloudflare Worker subrequest limit reached during ADM seek read";
        break;
      }
      if (fullSeek.errorMessageSafe) {
        seekError = `NITRADO_SEEK_FULL_READ_FAILED_AFTER_PROBE: ${fullSeek.errorMessageSafe}`;
      }

      if (params.options?.chunkedSeekFallback !== false) {
        if (readAttempts.length >= maxReadAttempts) {
          seekError = "ADM read attempt budget reached during ADM chunked seek fallback";
          break;
        }
        const chunkedSeek = await readNitradoFileViaSeekChunked(params.token, params.serviceId, variant.path, readAttempts, labels, params.options ?? {});
        if (chunkedSeek.sample && containsDayZAdminLogMarkers(chunkedSeek.sample)) {
          return {
            ok: true,
            text: chunkedSeek.sample,
            selectedPath: variant.path,
            readMethod: "seek",
            seekAttempted: true,
            seekOk: true,
            seekError: undefined,
            downloadAttempted: false,
            downloadOk: false,
            downloadError: undefined,
            attemptedPaths: [],
            readAttempts,
          };
        }
        if (hasWorkerSubrequestLimitAttempt(readAttempts, variantAttemptStart)) {
          seekError = "Cloudflare Worker subrequest limit reached during ADM chunked seek read";
          break;
        }
        if (chunkedSeek.errorMessageSafe) {
          seekError = `NITRADO_SEEK_FULL_READ_FAILED_AFTER_PROBE: ${chunkedSeek.errorMessageSafe}`;
        }
      }
    } else if (seek.errorMessageSafe) {
      seekError = seek.errorMessageSafe;
    }

    if (params.options?.trySeekWithoutRaw === true) {
      if (readAttempts.length >= maxReadAttempts) {
        seekError = "ADM read attempt budget reached before seek without raw mode.";
        break;
      }
      const noRawSeek = await readNitradoFileViaSeek(params.token, params.serviceId, variant.path, readAttempts, labels, {
        ...params.options,
        mode: mode === "full" ? "full" : "sample",
        seekDiagnosticMethod: "seek_no_raw",
        seekRawMode: false,
        seekLengthBytes: mode === "full" ? ADM_FULL_READ_BYTES : ADM_SAMPLE_BYTES,
      });
      if (noRawSeek.sample && containsDayZAdminLogMarkers(noRawSeek.sample)) {
        return {
          ok: true,
          text: noRawSeek.sample,
          selectedPath: variant.path,
          readMethod: "seek",
          seekAttempted: true,
          seekOk: true,
          seekError: undefined,
          downloadAttempted: false,
          downloadOk: false,
          downloadError: undefined,
          attemptedPaths: [],
          readAttempts,
        };
      }
      if (noRawSeek.errorMessageSafe) {
        seekError = noRawSeek.errorMessageSafe;
      }
      if (hasWorkerSubrequestLimitAttempt(readAttempts, variantAttemptStart)) {
        seekError = "Cloudflare Worker subrequest limit reached during ADM seek without raw mode";
        break;
      }
    }

    if (params.options?.fullDownloadFallback === false) continue;
    if (readAttempts.length >= maxReadAttempts) {
      downloadError = "ADM read attempt budget reached before download fallback.";
      break;
    }

    const download = await readNitradoFileViaDownload(params.token, params.serviceId, variant.path, readAttempts, labels, {
      ...params.options,
      mode: "full",
    });
    const attempt = readAttempts.at(-1);
    const pathAttempt: AdmFileTextReadPathAttempt = {
      path: variant.path,
      tokenRequestOk: Boolean(attempt?.downloadTokenCreated),
      fileFetchOk: Boolean(attempt?.sampleReadSucceeded),
      error: attempt?.sampleReadSucceeded ? null : attempt?.errorMessageSafe ?? download.errorMessageSafe ?? null,
    };
    attemptedPaths.push(pathAttempt);
    if (download.sample && containsDayZAdminLogMarkers(download.sample)) {
      return {
        ok: true,
        text: download.sample,
        selectedPath: variant.path,
        readMethod: "download_fallback",
        seekAttempted: true,
        seekOk: false,
        seekError,
        downloadAttempted: true,
        downloadOk: true,
        downloadError: undefined,
        attemptedPaths,
        readAttempts,
      };
    }
    if (download.errorMessageSafe) downloadError = download.errorMessageSafe;
    if (hasWorkerSubrequestLimitAttempt(readAttempts, variantAttemptStart)) {
      downloadError = "Cloudflare Worker subrequest limit reached during ADM download fallback";
      break;
    }
  }

  return {
    ok: false,
    seekAttempted: true,
    seekOk: false,
    seekError,
    downloadAttempted: attemptedPaths.length > 0,
    downloadOk: false,
    downloadError,
    attemptedPaths,
    readAttempts,
  };
}

async function readNitradoAdmCandidate(
  token: string,
  serviceId: string,
  candidate: NitradoFileEntry,
  gameSpecificLogs: GameSpecificLogDetails,
  options: AdmReadOptions,
): Promise<{ file: NitradoReadableAdmFile | null; error: string | null }> {
  const details: GameSpecificLogDetails = {
    ...gameSpecificLogs,
    admLogFiles: dedupeFileEntries([candidate, ...gameSpecificLogs.admLogFiles]),
    selectedAdmFile: candidate,
  };
  const read = await readAdmFileTextWithFallback({
    token,
    serviceId,
    fileName: candidate.name,
    originalPath: candidate.path,
    username: details.username,
    options,
  });
  const lines = splitAdmLines(read.text);
  if (!read.ok || !lines.some((line) => containsDayZAdminLogMarkers(line))) {
    return {
      file: null,
      error: summarizeAdmFileTextReadFailure(read),
    };
  }

  console.log("DZN ADM FILE READ VARIANT USED", {
    serviceId,
    sourceLabel: `batch ${read.readMethod ?? "unknown"}`,
    method: read.readMethod === "seek" ? "file_server/seek" : "file_server/download",
    file: candidate.name,
    path: read.selectedPath ? maskNitradoUsernameInPath(read.selectedPath, gameSpecificLogs.username) : null,
    lineCount: lines.length,
  });

  return {
    file: {
      name: candidate.name,
      path: read.selectedPath ?? candidate.path,
      lines,
      readableRouteUsed: read.readMethod === "seek"
        ? "/services/{serviceId}/gameservers/file_server/seek"
        : "/services/{serviceId}/gameservers/file_server/download",
    },
    error: null,
  };
}

async function readAdmViaNoFtpDownload(
  token: string,
  serviceId: string,
  admFile: NitradoFileEntry,
  details: GameSpecificLogDetails,
  options: AdmReadOptions,
): Promise<{ file: NitradoReadableAdmFile | null; error: string | null; rateLimited: boolean }> {
  const paths = buildNoFtpDownloadCandidates(details, admFile).slice(0, 3);
  if (!paths.length) return { file: null, error: null, rateLimited: false };
  const labels = new Map(paths.map((path, index) => [path, `gameserver_details_log_files_noftp_${index + 1}`]));
  const readAttempts: AdmReadAttempt[] = [];
  const errors: string[] = [];
  for (const path of paths) {
    const download = await readNitradoFileViaDownload(token, serviceId, path, readAttempts, labels, {
      ...options,
      mode: "full",
      maxTokenizedAttempts: Math.max(1, Math.min(1, Number(options.maxTokenizedAttempts ?? 1) || 1)),
    });
    const latestAttempt = readAttempts.at(-1);
    if (download.sample && containsDayZAdminLogMarkers(download.sample)) {
      return {
        file: {
          name: admFile.name,
          path,
          lines: splitAdmLines(download.sample),
          readableRouteUsed: "gameserver_details_log_files_noftp",
        },
        error: null,
        rateLimited: false,
      };
    }
    if (latestAttempt?.httpStatusCode === 429 || latestAttempt?.errorCode === "NITRADO_RATE_LIMITED") {
      return {
        file: null,
        error: `${path}: Nitrado returned HTTP 429 for gameserver details noftp download.`,
        rateLimited: true,
      };
    }
    errors.push(`${path}: ${download.errorMessageSafe ?? latestAttempt?.errorMessageSafe ?? "Nitrado noftp download did not return ADM text"}`);
  }
  return {
    file: null,
    error: errors.length ? `gameserver details noftp source failed. ${errors.join(" ")}` : null,
    rateLimited: false,
  };
}

function summarizeAdmFileTextReadFailure(read: AdmFileTextFallbackResult) {
  const pathError = read.attemptedPaths.find((attempt) => attempt.error)?.error;
  return read.downloadError ?? read.seekError ?? pathError ?? "Nitrado did not return readable DayZ ADM text for this file.";
}

export function latestAdmFileReadDiagnostic(read: AdmFileTextFallbackResult) {
  const attempts = [...read.readAttempts].reverse();
  const diagnostic = attempts.find((attempt) => attempt.errorCode || attempt.diagnosticStatus || attempt.httpStatusCode || attempt.responseExcerpt)
    ?? attempts.find((attempt) => attempt.errorMessageSafe)
    ?? null;
  if (!diagnostic) return null;
  const method = diagnostic.diagnosticMethod ?? diagnostic.method;
  return {
    httpStatus: diagnostic.httpStatusCode ?? null,
    httpStatusText: diagnostic.httpStatusText ?? null,
    endpointKind: diagnostic.endpointKind ?? (diagnostic.method === "seek" ? "nitrado_seek" : "nitrado_download"),
    method,
    status: diagnostic.diagnosticStatus ?? (diagnostic.status === "OK" && diagnostic.success ? "success" : "unreadable"),
    errorCode: diagnostic.errorCode ?? null,
    responseExcerpt: diagnostic.responseExcerpt ?? null,
    message: humanNitradoReadError({
      method,
      endpointKind: diagnostic.endpointKind,
      status: diagnostic.diagnosticStatus,
      httpStatus: diagnostic.httpStatusCode,
      errorCode: diagnostic.errorCode,
      errorMessage: diagnostic.errorMessageSafe,
    }),
  };
}

export function summarizeAdmFileReadOutcomes(read: AdmFileTextFallbackResult) {
  const attempts = read.readAttempts;
  const seekAttempts = attempts.filter((attempt) => attempt.method === "seek");
  const downloadAttempts = attempts.filter((attempt) => attempt.method === "download");
  const tokenizedAttempts = attempts.filter((attempt) => attempt.endpointKind === "tokenized_url");
  const lastSeek = seekAttempts.at(-1) ?? null;
  const lastDownload = downloadAttempts.at(-1) ?? null;
  const lastTokenized = tokenizedAttempts.at(-1) ?? null;
  const parts = [
    lastSeek ? `seek ${formatReadOutcome(lastSeek)}` : "seek not_attempted",
    lastDownload ? `download ${formatReadOutcome(lastDownload)}` : "download not_attempted",
    lastTokenized ? `tokenized ${formatReadOutcome(lastTokenized)}` : "no tokenized URL reached",
  ];
  return parts.join("; ");
}

function formatReadOutcome(attempt: AdmReadAttempt) {
  const status = attempt.diagnosticStatus ?? (attempt.success ? "success" : attempt.status);
  const code = attempt.errorCode ?? (attempt.httpStatusCode ? `HTTP_${attempt.httpStatusCode}` : null);
  const message = attempt.errorMessageSafe ? ` (${attempt.errorMessageSafe})` : "";
  return `${status}${code ? `/${code}` : ""}${message}`;
}

function hasWorkerSubrequestLimitAttempt(attempts: AdmReadAttempt[], fromIndex = 0) {
  return attempts.slice(fromIndex).some((attempt) => attempt.errorCode === "WORKER_SUBREQUEST_LIMIT");
}

function diagnosticContextForRead(options: AdmReadOptions, serviceId: string, file: string) {
  const base = options.diagnostics;
  if (!base) return null;
  return {
    ...base,
    serviceId,
    filePath: file,
    fileName: base.fileName ?? filenameFromPath(file),
  };
}

function filenameFromPath(value: string | null | undefined) {
  return value ? value.split("/").filter(Boolean).at(-1) ?? null : null;
}

export async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit, timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("DZN_NITRADO_FETCH_TIMEOUT"), Math.max(1000, Math.min(30000, timeoutMs)));
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function recordReadDiagnostic(
  context: NitradoFileReadDiagnosticsContext | null,
  payload: Omit<NitradoFileReadAttemptPayload, "serviceId" | "serverId" | "fileName" | "filePath">,
) {
  if (!context) return;
  const maxRows = Math.max(0, Math.trunc(Number(context.budget?.maxRows ?? Number.POSITIVE_INFINITY)));
  if (Number.isFinite(maxRows)) {
    const recorded = Math.max(0, Math.trunc(Number(context.budget?.rowsRecorded ?? 0)));
    if (recorded >= maxRows) return;
    if (context.budget) context.budget.rowsRecorded = recorded + 1;
  }
  await recordNitradoFileReadAttempt(context.db, {
    serviceId: context.serviceId,
    serverId: context.serverId ?? null,
    fileName: context.fileName ?? filenameFromPath(context.filePath ?? null),
    filePath: context.filePath ?? null,
    ...payload,
  });
}

async function readNitradoFileViaSeek(
  token: string,
  serviceId: string,
  file: string,
  readAttempts?: AdmReadAttempt[],
  pathVariantLabels?: Map<string, string>,
  options: AdmReadOptions = {},
) {
  const pathVariantLabel = getPathVariantLabel(pathVariantLabels, file);
  const seekMethod = options.seekDiagnosticMethod ?? "seek";
  const includeRawMode = options.seekRawMode !== false;
  const seekOffset = Math.max(0, Math.trunc(Number(options.seekOffsetBytes ?? 0) || 0));
  const defaultSeekLength = options.mode === "full" ? ADM_FULL_READ_BYTES : ADM_SAMPLE_BYTES;
  const seekLength = Math.max(1, Math.min(ADM_FULL_READ_BYTES, Math.trunc(Number(options.seekLengthBytes ?? defaultSeekLength) || defaultSeekLength)));
  const requestUrlPathOnly = buildSeekRequestUrlPathOnly(serviceId, file, seekOffset, seekLength, includeRawMode);
  if (isUnsafeRemotePathForRequest(file)) {
    readAttempts?.push(createReadAttempt(file, "seek", "error", {
      diagnosticMethod: seekMethod,
      pathVariantLabel,
      requestUrlPathOnly,
      endpointKind: "nitrado_seek",
      diagnosticStatus: "unreadable",
      errorCode: "NITRADO_UNSAFE_PATH",
      errorMessageSafe: "Skipped unsafe or placeholder path",
    }));
    return createSampleResult(null, "error", false, "error", false, "Skipped unsafe or placeholder path");
  }

  const diagnosticContext = diagnosticContextForRead(options, serviceId, file);
  const sourceName = nitradoLiveSourceNameForRead({ method: seekMethod, endpointKind: "nitrado_seek", filePath: file });
  const sourceBackoff = await getNitradoReadSourceBackoff(diagnosticContext?.db, serviceId, sourceName);
  if (sourceBackoff.active) {
    const safeStatus: SafeApiStatus = sourceBackoff.errorCode === "NITRADO_RATE_LIMITED" ? "429" : "error";
    readAttempts?.push(createReadAttempt(file, "seek", safeStatus, {
      diagnosticMethod: seekMethod,
      pathVariantLabel,
      requestUrlPathOnly,
      endpointKind: "nitrado_seek",
      diagnosticStatus: "unreadable",
      errorCode: sourceBackoff.errorCode ?? "NITRADO_SOURCE_BACKOFF_ACTIVE",
      errorMessageSafe: sourceBackoff.message ?? `${sourceName} is in ADM read backoff`,
    }));
    return createSampleResult(null, safeStatus, false, "not_attempted", false, sourceBackoff.message ?? `${sourceName} is in ADM read backoff`);
  }
  const startedAt = Date.now();
  try {
    const url = new URL(`${NITRADO_API}${requestUrlPathOnly}`);
    const response = await fetchWithTimeout(url, { headers: nitradoHeaders(token), redirect: "manual" }, options.timeoutMs ?? 12000);
    const durationMs = Date.now() - startedAt;
    const responseContentType = response.headers.get("content-type");
    if (!response.ok) {
      const status = safeResponseStatus(response);
      const bodyText = await response.text().catch(() => "");
      const responseExcerpt = sanitizeResponseExcerpt(bodyText);
      const errorCode = errorCodeForHttpStatus(response.status);
      await recordReadDiagnostic(diagnosticContext, {
        method: seekMethod,
        endpointKind: "nitrado_seek",
        status: "non_ok_response",
        httpStatus: response.status,
        httpStatusText: response.statusText,
        errorCode,
        errorMessage: safeFileApiError(status),
        responseExcerpt,
        responseHeadersJson: sanitizeHeaders(response.headers),
        durationMs,
        requestUrlRedacted: url.toString(),
      });
      readAttempts?.push(createReadAttempt(file, "seek", status, {
        diagnosticMethod: seekMethod,
        pathVariantLabel,
        requestUrlPathOnly,
        httpStatusCode: response.status,
        httpStatusText: response.statusText,
        endpointKind: "nitrado_seek",
        diagnosticStatus: "non_ok_response",
        errorCode,
        responseExcerpt,
        responseContentType,
        errorMessageSafe: safeFileApiError(status),
      }));
      return createSampleResult(null, status, false, "not_attempted", false, safeFileApiError(status));
    }
    const bodyText = await response.text().catch(() => "");
    const payload = parseJsonText(bodyText, responseContentType);
    if (bodyText && (!payload || containsDayZAdminLogMarkers(bodyText))) {
      const maxBytes = options.mode === "full" ? ADM_FULL_READ_BYTES : ADM_SAMPLE_BYTES;
      const direct = createSampleResult(bodyText.slice(0, maxBytes), "OK", false, "OK", true, null);
      if (options.recordSuccessDiagnostics !== false) {
        await recordReadDiagnostic(diagnosticContext, {
          method: seekMethod,
          endpointKind: "nitrado_seek",
          status: direct.sample ? "success" : "empty_body",
          httpStatus: response.status,
          httpStatusText: response.statusText,
          responseHeadersJson: sanitizeHeaders(response.headers),
          durationMs,
          requestUrlRedacted: url.toString(),
        });
      }
      readAttempts?.push(createReadAttempt(file, "seek", "OK", {
        diagnosticMethod: seekMethod,
        pathVariantLabel,
        requestUrlPathOnly,
        httpStatusCode: response.status,
        httpStatusText: response.statusText,
        endpointKind: "nitrado_seek",
        diagnosticStatus: direct.sample ? "success" : "empty_body",
        responseContentType,
        responseShape: emptyResponseShape(),
        errorMessageSafe: null,
        downloadTokenCreated: false,
        tokenUrlReceived: false,
        sampleFetchAttempted: true,
        sampleFetchStatus: "OK",
        sampleReadSucceeded: true,
      }));
      return direct;
    }
    if (options.recordSuccessDiagnostics !== false) {
      await recordReadDiagnostic(diagnosticContext, {
        method: seekMethod,
        endpointKind: "nitrado_seek",
        status: "success",
        httpStatus: response.status,
        httpStatusText: response.statusText,
        responseHeadersJson: sanitizeHeaders(response.headers),
        durationMs,
        requestUrlRedacted: url.toString(),
      });
    }
    const sample = await fetchTokenizedFileSample(payload, token, options);
    readAttempts?.push(createReadAttempt(file, "seek", sample.status, {
      diagnosticMethod: seekMethod,
      pathVariantLabel,
      requestUrlPathOnly,
      httpStatusCode: sample.httpStatusCode ?? response.status,
      httpStatusText: sample.httpStatusText ?? response.statusText,
      endpointKind: sample.endpointKind ?? "nitrado_seek",
      diagnosticStatus: sample.diagnosticStatus ?? (sample.sample !== null ? "success" : "unreadable"),
      errorCode: sample.errorCode ?? null,
      responseExcerpt: sample.responseExcerpt ?? null,
      responseContentType,
      responseShape: sample.responseShape,
      errorMessageSafe: sample.errorMessageSafe,
      downloadTokenCreated: sample.downloadTokenCreated,
      tokenUrlReceived: sample.tokenUrlReceived,
      sampleFetchAttempted: sample.sampleFetchAttempted,
      sampleFetchStatus: sample.sampleFetchStatus,
      sampleReadSucceeded: sample.sample !== null,
    }));
    return sample;
  } catch (error) {
    const classified = classifyFetchError(error);
    await recordReadDiagnostic(diagnosticContext, {
      method: seekMethod,
      endpointKind: "nitrado_seek",
      status: classified.status,
      httpStatus: null,
      errorCode: classified.errorCode,
      errorMessage: classified.errorMessage,
      durationMs: Date.now() - startedAt,
      requestUrlRedacted: `${NITRADO_API}${requestUrlPathOnly}`,
    });
    readAttempts?.push(createReadAttempt(file, "seek", "error", {
      diagnosticMethod: seekMethod,
      pathVariantLabel,
      requestUrlPathOnly,
      endpointKind: "nitrado_seek",
      diagnosticStatus: classified.status,
      errorCode: classified.errorCode,
      errorMessageSafe: classified.errorCode === "FETCH_TIMEOUT" ? "Nitrado seek fetch threw: timeout" : "Nitrado seek request failed",
    }));
    return createSampleResult(null, "error", false, "error", false, classified.errorCode === "FETCH_TIMEOUT" ? "Nitrado seek fetch threw: timeout" : "Nitrado seek request failed");
  }
}

async function readNitradoFileViaDownload(
  token: string,
  serviceId: string,
  file: string,
  readAttempts?: AdmReadAttempt[],
  pathVariantLabels?: Map<string, string>,
  options: AdmReadOptions = {},
) {
  const pathVariantLabel = getPathVariantLabel(pathVariantLabels, file);
  const requestUrlPathOnly = buildRequestUrlPathOnly(serviceId, "download", file);
  if (isUnsafeRemotePathForRequest(file)) {
    readAttempts?.push(createReadAttempt(file, "download", "error", {
      pathVariantLabel,
      requestUrlPathOnly,
      endpointKind: "nitrado_download",
      diagnosticStatus: "unreadable",
      errorCode: "NITRADO_UNSAFE_PATH",
      errorMessageSafe: "Skipped unsafe or placeholder path",
    }));
    return createSampleResult(null, "error", false, "error", false, "Skipped unsafe or placeholder path");
  }

  const diagnosticContext = diagnosticContextForRead(options, serviceId, file);
  const sourceName = nitradoLiveSourceNameForRead({ method: "download", endpointKind: "nitrado_download", filePath: file });
  const sourceBackoff = await getNitradoReadSourceBackoff(diagnosticContext?.db, serviceId, sourceName);
  if (sourceBackoff.active) {
    const safeStatus: SafeApiStatus = sourceBackoff.errorCode === "NITRADO_RATE_LIMITED" ? "429" : "error";
    readAttempts?.push(createReadAttempt(file, "download", safeStatus, {
      pathVariantLabel,
      requestUrlPathOnly,
      endpointKind: "nitrado_download",
      diagnosticStatus: "unreadable",
      errorCode: sourceBackoff.errorCode ?? "NITRADO_SOURCE_BACKOFF_ACTIVE",
      errorMessageSafe: sourceBackoff.message ?? `${sourceName} is in ADM read backoff`,
    }));
    return createSampleResult(null, safeStatus, false, "not_attempted", false, sourceBackoff.message ?? `${sourceName} is in ADM read backoff`);
  }
  const startedAt = Date.now();
  try {
    const url = new URL(`${NITRADO_API}${requestUrlPathOnly}`);
    const response = await fetchWithTimeout(url, { headers: nitradoHeaders(token), redirect: "manual" }, options.timeoutMs ?? 12000);
    const durationMs = Date.now() - startedAt;
    const responseContentType = response.headers.get("content-type");
    if ([301, 302, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      const responseExcerpt = location ? `Location: ${sanitizeNitradoUrl(location)}` : "Redirect response did not include a Location header.";
      await recordReadDiagnostic(diagnosticContext, {
        method: "download",
        endpointKind: "nitrado_download",
        status: "redirect_response",
        httpStatus: response.status,
        httpStatusText: response.statusText,
        errorCode: "NITRADO_DOWNLOAD_REDIRECT",
        errorMessage: "Nitrado download endpoint returned a tokenized redirect.",
        responseExcerpt,
        responseHeadersJson: sanitizeHeaders(response.headers),
        durationMs,
        requestUrlRedacted: url.toString(),
      });
      if (!location) {
        readAttempts?.push(createReadAttempt(file, "download", "error", {
          pathVariantLabel,
          requestUrlPathOnly,
          httpStatusCode: response.status,
          httpStatusText: response.statusText,
          endpointKind: "nitrado_download",
          diagnosticStatus: "redirect_response",
          errorCode: "NITRADO_DOWNLOAD_REDIRECT",
          responseExcerpt,
          responseContentType,
          errorMessageSafe: "Nitrado download redirected without a tokenized file URL",
        }));
        return createSampleResult(null, "error", false, "not_attempted", false, "Nitrado download redirected without a tokenized file URL");
      }

      const sample = await fetchTokenizedFileSample({ url: location, token: null }, token, options);
      readAttempts?.push(createReadAttempt(file, "download", sample.status, {
        pathVariantLabel,
        requestUrlPathOnly,
        httpStatusCode: sample.httpStatusCode ?? response.status,
        httpStatusText: sample.httpStatusText ?? response.statusText,
        endpointKind: sample.endpointKind ?? "tokenized_url",
        diagnosticStatus: sample.diagnosticStatus ?? (sample.sample !== null ? "success" : "redirect_response"),
        errorCode: sample.errorCode ?? "NITRADO_DOWNLOAD_REDIRECT",
        responseExcerpt: sample.responseExcerpt ?? responseExcerpt,
        responseContentType,
        responseShape: sample.responseShape,
        errorMessageSafe: sample.sample !== null ? null : sample.errorMessageSafe ?? "Nitrado download redirected but tokenized file fetch failed",
        downloadTokenCreated: true,
        tokenUrlReceived: true,
        sampleFetchAttempted: sample.sampleFetchAttempted,
        sampleFetchStatus: sample.sampleFetchStatus,
        sampleReadSucceeded: sample.sample !== null,
      }));
      return sample.sample !== null
        ? sample
        : {
            ...sample,
            errorMessageSafe: sample.errorMessageSafe ?? "Nitrado download redirected but tokenized file fetch failed",
          };
    }
    if (!response.ok) {
      const status = safeResponseStatus(response);
      const bodyText = await response.text().catch(() => "");
      const responseExcerpt = sanitizeResponseExcerpt(bodyText);
      const errorCode = errorCodeForHttpStatus(response.status, "NITRADO_FILE_REQUEST_FAILED");
      await recordReadDiagnostic(diagnosticContext, {
        method: "download",
        endpointKind: "nitrado_download",
        status: "non_ok_response",
        httpStatus: response.status,
        httpStatusText: response.statusText,
        errorCode,
        errorMessage: safeFileApiError(status),
        responseExcerpt,
        responseHeadersJson: sanitizeHeaders(response.headers),
        durationMs,
        requestUrlRedacted: url.toString(),
      });
      readAttempts?.push(createReadAttempt(file, "download", status, {
        pathVariantLabel,
        requestUrlPathOnly,
        httpStatusCode: response.status,
        httpStatusText: response.statusText,
        endpointKind: "nitrado_download",
        diagnosticStatus: "non_ok_response",
        errorCode,
        responseExcerpt,
        responseContentType,
        errorMessageSafe: safeFileApiError(status),
      }));
      return createSampleResult(null, status, false, "not_attempted", false, safeFileApiError(status));
    }
    const bodyText = await response.text().catch(() => "");
    const payload = parseJsonText(bodyText, responseContentType);
    if (bodyText && (!payload || containsDayZAdminLogMarkers(bodyText))) {
      const maxBytes = options.mode === "full" ? ADM_FULL_READ_BYTES : ADM_SAMPLE_BYTES;
      const direct = createSampleResult(bodyText.slice(0, maxBytes), "OK", false, "OK", true, null);
      if (options.recordSuccessDiagnostics !== false) {
        await recordReadDiagnostic(diagnosticContext, {
          method: "download",
          endpointKind: "nitrado_download",
          status: direct.sample ? "success" : "empty_body",
          httpStatus: response.status,
          httpStatusText: response.statusText,
          responseHeadersJson: sanitizeHeaders(response.headers),
          durationMs,
          requestUrlRedacted: url.toString(),
        });
      }
      readAttempts?.push(createReadAttempt(file, "download", "OK", {
        pathVariantLabel,
        requestUrlPathOnly,
        httpStatusCode: response.status,
        httpStatusText: response.statusText,
        endpointKind: "nitrado_download",
        diagnosticStatus: direct.sample ? "success" : "empty_body",
        responseContentType,
        responseShape: emptyResponseShape(),
        errorMessageSafe: null,
        downloadTokenCreated: false,
        tokenUrlReceived: false,
        sampleFetchAttempted: true,
        sampleFetchStatus: "OK",
        sampleReadSucceeded: true,
      }));
      return direct;
    }
    if (options.recordSuccessDiagnostics !== false) {
      await recordReadDiagnostic(diagnosticContext, {
        method: "download",
        endpointKind: "nitrado_download",
        status: "success",
        httpStatus: response.status,
        httpStatusText: response.statusText,
        responseHeadersJson: sanitizeHeaders(response.headers),
        durationMs,
        requestUrlRedacted: url.toString(),
      });
    }
    const sample = await fetchTokenizedFileSample(payload, token, options);
    readAttempts?.push(createReadAttempt(file, "download", sample.status, {
      pathVariantLabel,
      requestUrlPathOnly,
      httpStatusCode: sample.httpStatusCode ?? response.status,
      httpStatusText: sample.httpStatusText ?? response.statusText,
      endpointKind: sample.endpointKind ?? "nitrado_download",
      diagnosticStatus: sample.diagnosticStatus ?? (sample.sample !== null ? "success" : "unreadable"),
      errorCode: sample.errorCode ?? null,
      responseExcerpt: sample.responseExcerpt ?? null,
      responseContentType,
      responseShape: sample.responseShape,
      errorMessageSafe: sample.errorMessageSafe,
      downloadTokenCreated: sample.downloadTokenCreated,
      tokenUrlReceived: sample.tokenUrlReceived,
      sampleFetchAttempted: sample.sampleFetchAttempted,
      sampleFetchStatus: sample.sampleFetchStatus,
      sampleReadSucceeded: sample.sample !== null,
    }));
    return sample;
  } catch (error) {
    const classified = classifyFetchError(error);
    await recordReadDiagnostic(diagnosticContext, {
      method: "download",
      endpointKind: "nitrado_download",
      status: classified.status,
      httpStatus: null,
      errorCode: classified.errorCode,
      errorMessage: classified.errorMessage,
      durationMs: Date.now() - startedAt,
      requestUrlRedacted: `${NITRADO_API}${requestUrlPathOnly}`,
    });
    readAttempts?.push(createReadAttempt(file, "download", "error", {
      pathVariantLabel,
      requestUrlPathOnly,
      endpointKind: "nitrado_download",
      diagnosticStatus: classified.status,
      errorCode: classified.errorCode,
      errorMessageSafe: classified.errorCode === "FETCH_TIMEOUT" ? "Nitrado download fetch threw: timeout" : "Nitrado download request failed",
    }));
    return createSampleResult(null, "error", false, "error", false, classified.errorCode === "FETCH_TIMEOUT" ? "Nitrado download fetch threw: timeout" : "Nitrado download request failed");
  }
}

async function statNitradoFile(
  token: string,
  serviceId: string,
  file: string,
  pathVariantLabels?: Map<string, string>,
): Promise<AdmStatAttempt> {
  const pathVariantLabel = getPathVariantLabel(pathVariantLabels, file);
  const requestUrlPathOnly = buildRequestUrlPathOnly(serviceId, "stat", file);
  if (isUnsafeRemotePathForRequest(file)) {
    return {
      path: file,
      pathVariantLabel,
      requestUrlPathOnly,
      httpStatusCode: null,
      responseContentType: null,
      status: "error",
      fileVisible: false,
      responseShape: emptyResponseShape(),
      errorMessageSafe: "Skipped unsafe or placeholder path",
      success: false,
    };
  }

  try {
    const url = new URL(`${NITRADO_API}${requestUrlPathOnly}`);
    const response = await fetch(url, { headers: nitradoHeaders(token) });
    const responseContentType = response.headers.get("content-type");
    const status = safeResponseStatus(response);
    if (!response.ok) {
      return {
        path: file,
        pathVariantLabel,
        requestUrlPathOnly,
        httpStatusCode: response.status,
        responseContentType,
        status,
        fileVisible: false,
        responseShape: emptyResponseShape(),
        errorMessageSafe: safeFileApiError(status),
        success: false,
      };
    }
    const payload = await parseJsonPayload(response);
    const fileVisible = statPayloadShowsFile(payload, file);
    return {
      path: file,
      pathVariantLabel,
      requestUrlPathOnly,
      httpStatusCode: response.status,
      responseContentType,
      status: "OK",
      fileVisible,
      responseShape: describeFileTokenResponseShape(payload),
      errorMessageSafe: null,
      success: fileVisible,
    };
  } catch {
    return {
      path: file,
      pathVariantLabel,
      requestUrlPathOnly,
      httpStatusCode: null,
      responseContentType: null,
      status: "error",
      fileVisible: false,
      responseShape: emptyResponseShape(),
      errorMessageSafe: "Nitrado stat request failed",
      success: false,
    };
  }
}

async function probeNitradoEndpoint(token: string, label: string, requestUrlPathOnly: string) {
  try {
    const response = await fetch(`${NITRADO_API}${requestUrlPathOnly}`, { headers: nitradoHeaders(token) });
    const responseContentType = response.headers.get("content-type");
    const status = safeResponseStatus(response);
    const bodyText = await response.text().catch(() => "");
    const payload = parseJsonText(bodyText, responseContentType);
    return {
      payload,
      bodyText,
      attempt: createLogAccessAttempt({
        label,
        requestUrlPathOnly: redactServiceIdInPath(requestUrlPathOnly),
        httpStatusCode: response.status,
        status,
        responseContentType,
        payload,
        bodyText,
        sampleReadSucceeded: response.ok && extractAdmLinesFromPayload(payload, bodyText).length > 0,
        safeErrorMessage: response.ok ? null : safeFileApiError(status),
      }),
    };
  } catch {
    return {
      payload: null,
      bodyText: "",
      attempt: createLogAccessAttempt({
        label,
        requestUrlPathOnly: redactServiceIdInPath(requestUrlPathOnly),
        httpStatusCode: null,
        status: "error" as const,
        responseContentType: null,
        payload: null,
        bodyText: "",
        sampleReadSucceeded: false,
        safeErrorMessage: "Nitrado request failed",
      }),
    };
  }
}

function logAccessAttemptFromRead(
  label: string,
  result: Awaited<ReturnType<typeof readNitradoFileViaDownload>>,
  readAttempt: AdmReadAttempt | undefined,
  method: "download" | "seek",
  path: string,
  username: string | null,
): NitradoLogAccessAttempt {
  const redactedPath = maskNitradoUsernameInPath(path, username);
  const requestUrlPathOnly = buildSafeRequestUrlPathOnly(method, redactedPath);
  const lines = splitAdmLines(result.sample);
  return {
    label,
    method: "GET",
    requestUrlPathOnly,
    httpStatusCode: readAttempt?.httpStatusCode ?? null,
    status: result.status,
    responseContentType: readAttempt?.responseContentType ?? null,
    topLevelJsonKeys: result.responseShape.topLevelKeys,
    dataKeys: result.responseShape.dataKeys,
    arrayLengths: [],
    containsLogLikeText: lines.some((line) => containsDayZAdminLogMarkers(line)),
    containsAdmFilenames: /\.adm/i.test(path),
    hasDownloadTokenFields: result.downloadTokenCreated || result.responseShape.hasTokenUrl || result.responseShape.hasTokenValue,
    sampleFetchAttempted: result.sampleFetchAttempted,
    sampleReadSucceeded: result.sample !== null,
    safeErrorMessage: result.errorMessageSafe,
  };
}

function logAccessAttemptFromStat(label: string, stat: AdmStatAttempt, username: string | null): NitradoLogAccessAttempt {
  const redactedPath = maskNitradoUsernameInPath(stat.path, username);
  return {
    label,
    method: "GET",
    requestUrlPathOnly: buildSafeRequestUrlPathOnly("stat", redactedPath),
    httpStatusCode: stat.httpStatusCode,
    status: stat.status,
    responseContentType: stat.responseContentType,
    topLevelJsonKeys: stat.responseShape.topLevelKeys,
    dataKeys: stat.responseShape.dataKeys,
    arrayLengths: [],
    containsLogLikeText: false,
    containsAdmFilenames: /\.adm/i.test(stat.path),
    hasDownloadTokenFields: stat.responseShape.hasTokenUrl || stat.responseShape.hasTokenValue,
    sampleFetchAttempted: false,
    sampleReadSucceeded: false,
    safeErrorMessage: stat.errorMessageSafe,
  };
}

function createLogAccessAttempt({
  label,
  requestUrlPathOnly,
  httpStatusCode,
  status,
  responseContentType,
  payload,
  bodyText,
  sampleReadSucceeded,
  safeErrorMessage,
}: {
  label: string;
  requestUrlPathOnly: string;
  httpStatusCode: number | null;
  status: SafeApiStatus;
  responseContentType: string | null;
  payload: unknown;
  bodyText: string;
  sampleReadSucceeded: boolean;
  safeErrorMessage: string | null;
}): NitradoLogAccessAttempt {
  const data = isRecord(payload) && isRecord(payload.data) ? payload.data : {};
  const responseShape = describeFileTokenResponseShape(payload);
  return {
    label,
    method: "GET",
    requestUrlPathOnly,
    httpStatusCode,
    status,
    responseContentType,
    topLevelJsonKeys: safeObjectKeys(payload),
    dataKeys: safeObjectKeys(data),
    arrayLengths: collectArrayLengths(payload),
    containsLogLikeText: containsLogLikeText(payload) || containsLogLikeText(bodyText),
    containsAdmFilenames: containsAdmFilename(payload) || containsAdmFilename(bodyText),
    hasDownloadTokenFields: Boolean(extractDownloadToken(payload)) || responseShape.hasTokenUrl || responseShape.hasTokenValue,
    sampleFetchAttempted: false,
    sampleReadSucceeded,
    safeErrorMessage,
  };
}

function parseJsonText(bodyText: string, contentType: string | null) {
  if (!/json/i.test(contentType ?? "")) return null;
  try {
    return JSON.parse(bodyText) as unknown;
  } catch {
    return null;
  }
}

function collectArrayLengths(value: unknown, path = "$", results: { path: string; length: number }[] = []) {
  if (results.length >= 20) return results;
  if (Array.isArray(value)) {
    results.push({ path, length: value.length });
    value.slice(0, 5).forEach((child, index) => collectArrayLengths(child, `${path}[${index}]`, results));
    return results;
  }
  if (!isRecord(value)) return results;
  for (const [key, child] of Object.entries(value)) {
    if (isSensitiveKey(key) || isSensitiveResponseKey(key)) continue;
    collectArrayLengths(child, `${path}.${key}`, results);
  }
  return results.slice(0, 20);
}

function containsLogLikeText(value: unknown): boolean {
  return collectSafeStrings(value, 80).some((text) => containsDayZAdminLogMarkers(text) || /^\d{2}:\d{2}:\d{2}\s*\|/.test(text));
}

function containsAdmFilename(value: unknown): boolean {
  return collectSafeStrings(value, 80).some((text) => /\.adm\b/i.test(text) || /dayzserver.*\.adm/i.test(text));
}

function extractAdmLinesFromPayload(payload: unknown, bodyText: string) {
  const candidates = [...collectSafeStrings(payload, 300), bodyText];
  const lines = candidates.flatMap(splitAdmLines);
  return dedupeStrings(lines.filter((line) => containsDayZAdminLogMarkers(line) || /^\d{2}:\d{2}:\d{2}\s*\|/.test(line))).slice(0, 5000);
}

function normalizeAdminLogsPayload(payload: unknown, bodyText: string, contentType: string | null) {
  const textFromPayload = adminLogsValueToText(payload);
  const directText = !textFromPayload && (!contentType || !/json/i.test(contentType)) ? bodyText : null;
  const logText = textFromPayload ?? directText ?? null;
  const entries = splitAdmLines(logText);
  return {
    logText,
    entries,
  };
}

function adminLogsValueToText(value: unknown, depth = 0): string | null {
  if (depth > 8 || value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "number") {
    const text = String(value).trim();
    return text ? text : null;
  }
  if (Array.isArray(value)) {
    const parts = value
      .map((entry) => adminLogsValueToText(entry, depth + 1))
      .filter((entry): entry is string => Boolean(entry && entry.trim()));
    return parts.length ? parts.join("\n") : null;
  }
  if (!isRecord(value)) return null;

  const preferredKeys = [
    "admin_logs",
    "adminLogs",
    "logs",
    "log",
    "current_log",
    "currentLog",
    "content",
    "contents",
    "message",
    "text",
    "value",
    "data",
  ];
  for (const key of preferredKeys) {
    if (!(key in value)) continue;
    const candidate = adminLogsValueToText(value[key], depth + 1);
    if (candidate && containsAdmLookingAdminLogText(candidate)) return candidate;
  }
  for (const key of preferredKeys) {
    if (!(key in value)) continue;
    const candidate = adminLogsValueToText(value[key], depth + 1);
    if (candidate) return candidate;
  }

  let best: string | null = null;
  for (const [key, child] of Object.entries(value)) {
    if (isSensitiveKey(key) || isSensitiveResponseKey(key)) continue;
    const candidate = adminLogsValueToText(child, depth + 1);
    if (!candidate) continue;
    if (containsAdmLookingAdminLogText(candidate)) return candidate;
    if (!best || candidate.length > best.length) best = candidate;
  }
  return best;
}

function containsAdmLookingAdminLogText(value: string | null | undefined) {
  if (!value) return false;
  if (containsAdminLogStarted(value)) return true;
  return splitAdmLines(value).some((line) => containsDayZAdminLogMarkers(line) || /^\d{2}:\d{2}:\d{2}\s*\|/.test(line));
}

function describeAdminLogsShape(payload: unknown, bodyText: string) {
  if (payload === null || payload === undefined) return bodyText.trim() ? "text" : "empty";
  if (Array.isArray(payload)) return `array(${payload.length})`;
  if (typeof payload !== "object") return typeof payload;
  const keys = Object.keys(payload).filter((key) => !isSensitiveKey(key) && !isSensitiveResponseKey(key)).slice(0, 12);
  const data = isRecord(payload) && isRecord(payload.data)
    ? Object.keys(payload.data).filter((key) => !isSensitiveKey(key) && !isSensitiveResponseKey(key)).slice(0, 12)
    : [];
  return data.length ? `object(${keys.join(",")}); data(${data.join(",")})` : `object(${keys.join(",")})`;
}

function findLatestAdminLogStartedAt(value: string) {
  const matches = [...value.matchAll(/AdminLog started on\s+(\d{4})-(\d{2})-(\d{2})\s+at\s+(\d{2}):(\d{2}):(\d{2})/gi)];
  let latest = 0;
  for (const match of matches) {
    const timestamp = Date.UTC(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6]),
    );
    if (Number.isFinite(timestamp) && timestamp > latest) latest = timestamp;
  }
  return latest ? new Date(latest).toISOString() : null;
}

function admFilenameFromAdminLogStartedAt(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const pad = (part: number) => String(part).padStart(2, "0");
  const y = date.getUTCFullYear();
  const mo = pad(date.getUTCMonth() + 1);
  const d = pad(date.getUTCDate());
  const h = pad(date.getUTCHours());
  const mi = pad(date.getUTCMinutes());
  const s = pad(date.getUTCSeconds());
  return `DayZServer_PS4_x64_${y}-${mo}-${d}_${h}-${mi}-${s}.ADM`;
}

function splitAdmLines(value: string | null | undefined) {
  if (!value) return [];
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function collectSafeStrings(value: unknown, limit: number, results: string[] = []): string[] {
  if (results.length >= limit) return results;
  if (typeof value === "string" || typeof value === "number") {
    const text = String(value);
    if (text.trim()) results.push(text);
    return results;
  }
  if (Array.isArray(value)) {
    for (const child of value) collectSafeStrings(child, limit, results);
    return results;
  }
  if (!isRecord(value)) return results;
  for (const [key, child] of Object.entries(value)) {
    if (isSensitiveKey(key) || isSensitiveResponseKey(key)) continue;
    collectSafeStrings(child, limit, results);
  }
  return results;
}

function redactServiceIdInPath(path: string) {
  return path.replace(/\/services\/[^/]+/i, "/services/{serviceId}");
}

async function fetchTokenizedFileSample(payload: unknown, nitradoToken: string, options: AdmReadOptions = {}): Promise<AdmSampleResult> {
  const responseShape = describeFileTokenResponseShape(payload);
  const token = extractDownloadToken(payload);
  if (!token) {
    const message = responseShape.hasData || responseShape.topLevelKeys.length > 0
      ? "Nitrado responded successfully but did not include a recognized download token shape."
      : "No JSON response body returned by Nitrado file API";
    return createSampleResult(
      null,
      "OK",
      false,
      "not_attempted",
      false,
      message,
      responseShape,
      false,
    );
  }

  if (!token.url) {
    return createSampleResult(
      null,
      "OK",
      true,
      "not_attempted",
      false,
      "Download token response did not include a usable URL",
      responseShape,
      false,
    );
  }

  const mode = options.mode ?? "sample";
  const sampleAttempts: Array<{ tokenQuery: boolean; offsetCount: boolean; authorizationToken: string | null; mode: AdmReadMode }> = [
    { tokenQuery: true, offsetCount: true, authorizationToken: null, mode },
    { tokenQuery: false, offsetCount: true, authorizationToken: nitradoToken, mode },
    { tokenQuery: false, offsetCount: true, authorizationToken: null, mode },
    { tokenQuery: false, offsetCount: false, authorizationToken: nitradoToken, mode },
    { tokenQuery: false, offsetCount: false, authorizationToken: null, mode },
  ];
  const cappedAttempts = sampleAttempts.slice(0, Math.max(1, Math.min(sampleAttempts.length, Math.trunc(Number(options.maxTokenizedAttempts ?? ADM_TOKENIZED_ATTEMPTS_DEFAULT) || ADM_TOKENIZED_ATTEMPTS_DEFAULT))));

  let lastResult = createSampleResult(null, "error", true, "error", true, "Tokenized sample fetch failed");
  for (let index = 0; index < cappedAttempts.length; index += 1) {
    const result = await fetchTokenizedFileSampleUrl(token, cappedAttempts[index], options, index + 1);
    lastResult = result;
    if (result.sample !== null) {
      return {
        ...result,
        responseShape,
        downloadTokenCreated: true,
        tokenUrlReceived: true,
        sampleFetchAttempted: true,
        errorMessageSafe: null,
      };
    }
  }

  return {
    ...lastResult,
    responseShape,
    status: "OK" as const,
    downloadTokenCreated: true,
    tokenUrlReceived: true,
    sampleFetchAttempted: true,
    errorMessageSafe: "Tokenized sample fetch failed",
  };
}

async function fetchTokenizedFileSampleUrl(
  token: DownloadTokenDescriptor,
  options: { tokenQuery: boolean; offsetCount: boolean; authorizationToken: string | null; mode: AdmReadMode },
  readOptions: AdmReadOptions = {},
  attemptNumber = 1,
): Promise<AdmSampleResult> {
  if (!token.url) {
    return createSampleResult(null, "error", true, "not_attempted", false, "Download token response did not include a usable URL");
  }

  const diagnosticContext = readOptions.diagnostics ?? null;
  const startedAt = Date.now();
  try {
    const url = new URL(token.url);
    if (options.tokenQuery && token.token) url.searchParams.set("token", token.token);
    if (options.offsetCount) {
      url.searchParams.set("offset", "0");
      url.searchParams.set("count", String(options.mode === "full" ? ADM_FULL_READ_BYTES : ADM_SAMPLE_BYTES));
    }

    const response = await fetchWithTimeout(url, {
      headers: options.authorizationToken ? { authorization: `Bearer ${options.authorizationToken}` } : undefined,
    }, readOptions.timeoutMs ?? 12000);
    const durationMs = Date.now() - startedAt;
    const status = safeResponseStatus(response);
    if (!response.ok) {
      const bodyText = await response.text().catch(() => "");
      const responseExcerpt = sanitizeResponseExcerpt(bodyText);
      const errorCode = errorCodeForHttpStatus(response.status, "TOKENIZED_NON_OK_RESPONSE");
      await recordReadDiagnostic(diagnosticContext, {
        method: options.mode === "full" ? "tokenized_download" : "tokenized_sample",
        endpointKind: "tokenized_url",
        attemptNumber,
        status: "non_ok_response",
        httpStatus: response.status,
        httpStatusText: response.statusText,
        errorCode,
        errorMessage: "Tokenized sample fetch failed",
        responseExcerpt,
        responseHeadersJson: sanitizeHeaders(response.headers),
        durationMs,
        requestUrlRedacted: url.toString(),
      });
      return {
        ...createSampleResult(null, status, true, status, true, "Tokenized sample fetch failed"),
        endpointKind: "tokenized_url",
        diagnosticStatus: "non_ok_response",
        errorCode,
        responseExcerpt,
        httpStatusCode: response.status,
        httpStatusText: response.statusText,
      };
    }
    const text = await response.text();
    const maxBytes = options.mode === "full" ? ADM_FULL_READ_BYTES : ADM_SAMPLE_BYTES;
    const sample = text.slice(0, maxBytes);
    const empty = sample.length === 0;
    await recordReadDiagnostic(diagnosticContext, {
      method: options.mode === "full" ? "tokenized_download" : "tokenized_sample",
      endpointKind: "tokenized_url",
      attemptNumber,
      status: empty ? "empty_body" : "success",
      httpStatus: response.status,
      httpStatusText: response.statusText,
      errorCode: empty ? "TOKENIZED_EMPTY_BODY" : null,
      responseHeadersJson: sanitizeHeaders(response.headers),
      durationMs,
      requestUrlRedacted: url.toString(),
    });
    if (empty) {
      return {
        ...createSampleResult(null, "OK", true, "OK", true, "Tokenized URL returned empty body"),
        endpointKind: "tokenized_url",
        diagnosticStatus: "empty_body",
        errorCode: "TOKENIZED_EMPTY_BODY",
        httpStatusCode: response.status,
        httpStatusText: response.statusText,
      };
    }
    return {
      ...createSampleResult(sample, "OK", true, "OK", true, null),
      endpointKind: "tokenized_url",
      diagnosticStatus: "success",
      errorCode: null,
      httpStatusCode: response.status,
      httpStatusText: response.statusText,
    };
  } catch (error) {
    const classified = classifyFetchError(error);
    await recordReadDiagnostic(diagnosticContext, {
      method: options.mode === "full" ? "tokenized_download" : "tokenized_sample",
      endpointKind: "tokenized_url",
      attemptNumber,
      status: classified.status,
      httpStatus: null,
      errorCode: classified.errorCode,
      errorMessage: classified.errorMessage,
      durationMs: Date.now() - startedAt,
      requestUrlRedacted: token.url,
    });
    return {
      ...createSampleResult(null, "error", true, "error", true, classified.errorCode === "FETCH_TIMEOUT" ? "Tokenized URL fetch threw: timeout" : "Tokenized sample fetch failed"),
      endpointKind: "tokenized_url",
      diagnosticStatus: classified.status,
      errorCode: classified.errorCode,
    };
  }
}

function createSampleResult(
  sample: string | null,
  status: SafeApiStatus,
  downloadTokenCreated: boolean,
  sampleFetchStatus: SampleFetchStatus,
  sampleFetchAttempted: boolean,
  errorMessageSafe: string | null,
  responseShape: AdmApiResponseShape = emptyResponseShape(),
  tokenUrlReceived = downloadTokenCreated,
): AdmSampleResult {
  return {
    sample,
    status,
    downloadTokenCreated,
    tokenUrlReceived,
    sampleFetchAttempted,
    sampleFetchStatus,
    sampleReadSucceeded: sample !== null,
    responseShape,
    errorMessageSafe,
  };
}

function createReadAttempt(
  path: string,
  method: "seek" | "download",
  status: SafeApiStatus,
  values: Partial<Omit<AdmReadAttempt, "path" | "method" | "status">> = {},
): AdmReadAttempt {
  return {
    path,
    method,
    diagnosticMethod: values.diagnosticMethod ?? null,
    pathVariantLabel: values.pathVariantLabel ?? null,
    requestUrlPathOnly: values.requestUrlPathOnly ?? "",
    httpStatusCode: values.httpStatusCode ?? null,
    httpStatusText: values.httpStatusText ?? null,
    responseContentType: values.responseContentType ?? null,
    status,
    endpointKind: values.endpointKind ?? null,
    diagnosticStatus: values.diagnosticStatus ?? null,
    errorCode: values.errorCode ?? null,
    responseExcerpt: values.responseExcerpt ?? null,
    responseShape: values.responseShape ?? emptyResponseShape(),
    errorMessageSafe: values.errorMessageSafe ?? null,
    downloadTokenCreated: values.downloadTokenCreated ?? false,
    tokenUrlReceived: values.tokenUrlReceived ?? false,
    sampleFetchAttempted: values.sampleFetchAttempted ?? false,
    sampleFetchStatus: values.sampleFetchStatus ?? "not_attempted",
    sampleReadSucceeded: values.sampleReadSucceeded ?? false,
    success: values.success ?? values.sampleReadSucceeded ?? false,
  };
}

function emptyResponseShape(): AdmApiResponseShape {
  return {
    hasData: false,
    hasToken: false,
    hasTokenUrl: false,
    hasTokenValue: false,
    topLevelKeys: [],
    dataKeys: [],
    hasDataToken: false,
    hasDataTokenUrl: false,
    hasDataTokenValue: false,
    hasDataDownload: false,
    hasDataUrl: false,
  };
}

function describeFileTokenResponseShape(payload: unknown): AdmApiResponseShape {
  const token = findTokenObject(payload);
  const root = isRecord(payload) ? payload : {};
  const data = isRecord(root.data) ? root.data : {};
  const dataToken = data.token;
  return {
    hasData: payloadHasKey(payload, "data"),
    hasToken: payloadHasKey(payload, "token"),
    hasTokenUrl: Boolean(token?.url),
    hasTokenValue: Boolean(token?.token),
    topLevelKeys: safeObjectKeys(payload),
    dataKeys: safeObjectKeys(data),
    hasDataToken: Object.prototype.hasOwnProperty.call(data, "token"),
    hasDataTokenUrl: isRecord(dataToken) && typeof dataToken.url === "string",
    hasDataTokenValue: typeof dataToken === "string" || (isRecord(dataToken) && typeof dataToken.token === "string"),
    hasDataDownload: Object.prototype.hasOwnProperty.call(data, "download"),
    hasDataUrl: typeof data.url === "string",
  };
}

function safeObjectKeys(value: unknown) {
  if (!isRecord(value)) return [];
  return Object.keys(value)
    .filter((key) => !isSensitiveResponseKey(key))
    .slice(0, 16);
}

function isSensitiveResponseKey(key: string) {
  return /(password|passwd|secret|credential|mysql|^ftp$|ftp_|_ftp|ftpuser|ftp_user)/i.test(key);
}

function payloadHasKey(value: unknown, key: string): boolean {
  if (!isRecord(value)) return false;
  if (Object.prototype.hasOwnProperty.call(value, key)) return true;
  return Object.values(value).some((child) => payloadHasKey(child, key));
}

function safeFileApiError(status: SafeApiStatus) {
  if (status === "401") return "Nitrado token was rejected";
  if (status === "403") return "Nitrado file browser permission denied";
  if (status === "404") return "Nitrado file path not found";
  if (status === "429") return "Nitrado rate limit reached";
  return "Nitrado file request failed";
}

async function parseJsonPayload(response: Response) {
  const contentType = response.headers.get("content-type") ?? "";
  if (!/json/i.test(contentType)) return null;
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function buildRequestUrlPathOnly(serviceId: string, method: "download" | "seek" | "stat", path: string) {
  const base = `/services/${encodeURIComponent(serviceId)}/gameservers/file_server/${method}`;
  const encodedPath = encodeNitradoFileQueryPath(path);
  if (method === "download") {
    return `${base}?file=${encodedPath}`;
  }
  if (method === "seek") {
    return buildSeekRequestUrlPathOnly(serviceId, path, 0, ADM_SAMPLE_BYTES);
  }
  return `${base}?files[]=${encodedPath}`;
}

function buildSeekRequestUrlPathOnly(serviceId: string, path: string, offset: number, length: number, includeRawMode = true) {
  const base = `/services/${encodeURIComponent(serviceId)}/gameservers/file_server/seek`;
  const encodedPath = encodeNitradoFileQueryPath(path);
  const safeOffset = Math.max(0, Math.trunc(Number(offset) || 0));
  const safeLength = Math.max(1, Math.min(ADM_FULL_READ_BYTES, Math.trunc(Number(length) || ADM_SAMPLE_BYTES)));
  return `${base}?file=${encodedPath}&offset=${safeOffset}&length=${safeLength}${includeRawMode ? "&mode=raw" : ""}`;
}

function buildSafeRequestUrlPathOnly(method: "download" | "seek" | "stat", redactedPath: string) {
  const base = `/services/{serviceId}/gameservers/file_server/${method}`;
  const encodedPath = encodeNitradoFileQueryPath(redactedPath);
  if (method === "download") {
    return `${base}?file=${encodedPath}`;
  }
  if (method === "seek") {
    return `${base}?file=${encodedPath}&offset=0&length=${ADM_SAMPLE_BYTES}&mode=raw`;
  }
  return `${base}?files[]=${encodedPath}`;
}

function encodeNitradoFileQueryPath(path: string) {
  return path
    .replace(/\\/g, "/")
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
}

function extractDownloadToken(payload: unknown): DownloadTokenDescriptor | null {
  const root = isRecord(payload) ? payload : {};
  const data = isRecord(root.data) ? root.data : {};
  const candidates = [
    tokenFromValue(data.token),
    tokenFromValue(data.download),
    tokenFromValue(data.url),
    tokenFromValue(root.token),
    tokenFromValue(root.url),
  ].filter((candidate): candidate is DownloadTokenDescriptor => Boolean(candidate));

  const url = candidates.find((candidate) => candidate.url)?.url ?? null;
  const token = candidates.find((candidate) => candidate.token)?.token ?? null;
  if (url || token) return { url, token };
  return candidates[0] ?? findTokenObject(payload);
}

function findTokenObject(value: unknown): DownloadTokenDescriptor | null {
  if (!isRecord(value)) return null;
  const direct = tokenFromValue(value);
  if (direct?.url || direct?.token) return direct;
  for (const [key, child] of Object.entries(value)) {
    if (isSensitiveKey(key)) continue;
    const found = findTokenObject(child);
    if (found) return found;
  }
  return null;
}

function tokenFromValue(value: unknown): DownloadTokenDescriptor | null {
  if (typeof value === "string") {
    return /^https?:\/\//i.test(value)
      ? { url: value, token: null }
      : { url: null, token: value };
  }
  if (!isRecord(value)) return null;
  const url = stringValue(value.url || value.href || value.download_url || value.downloadUrl);
  const token = stringValue(value.token || value.value || value.key);
  if (!url && !token) return null;
  return { url: url || null, token: token || null };
}

function normalizeFileEntries(payload: unknown, dir: string): NitradoFileEntry[] {
  const entries = findFirstArrayByKeys(payload, ["entries", "files", "items", "file"]) ?? [];
  return entries
    .map((entry) => normalizeFileEntry(entry, dir))
    .filter((entry): entry is NitradoFileEntry => Boolean(entry));
}

function normalizeFileEntry(entry: unknown, dir: string): NitradoFileEntry | null {
  if (!entry || typeof entry !== "object") return null;
  const record = entry as Record<string, unknown>;
  const type = stringValue(record.type ?? record.file_type ?? record.kind);
  if (type && /dir|folder/i.test(type)) return null;

  const name = stringValue(record.name ?? record.filename ?? record.file);
  const dirPath = stringValue(record.dirpath ?? record.dir_path ?? record.directory ?? record.dir);
  const rawPath = stringValue(
    record.path ??
      record.full_path ??
      record.fullpath ??
      record.fullfilename ??
      record.full_filename ??
      record.file ??
      record.name,
  );
  let path = normalizeRemotePath(rawPath && rawPath !== name ? rawPath : joinRemotePath(dirPath || dir, name));
  const fileName = name || path.split("/").filter(Boolean).at(-1) || "";
  if (fileName && path && !path.toLowerCase().endsWith(fileName.toLowerCase())) {
    path = joinRemotePath(path, fileName);
  }
  if (!path && fileName) path = joinRemotePath(dirPath || dir, fileName);
  if (!fileName || !path) return null;

  return {
    name: fileName,
    path,
    type,
    modified: stringValue(record.modified ?? record.mtime ?? record.last_modified ?? record.changed) ?? null,
  };
}

function normalizeGameSpecificLogFile(value: unknown): NitradoFileEntry | null {
  if (typeof value === "string" || typeof value === "number") {
    const path = normalizeRemotePath(String(value));
    if (!isSafePathLikeValue(path) || !isAdmLogPath(path)) return null;
    const name = path.split("/").filter(Boolean).at(-1) ?? path;
    return { name, path };
  }

  if (!isRecord(value)) return null;
  const name = stringValue(value.name ?? value.filename ?? value.file_name ?? value.log_file);
  const rawPath = stringValue(value.path ?? value.file ?? value.filename ?? value.name ?? value.log_file);
  const dir = stringValue(value.dir ?? value.directory ?? value.dirpath ?? value.dir_path);
  const path = normalizeRemotePath(rawPath && rawPath !== name ? rawPath : joinRemotePath(dir, name || rawPath));
  if (!path || !isSafePathLikeValue(path) || !isAdmLogPath(path)) return null;

  return {
    name: name || path.split("/").filter(Boolean).at(-1) || path,
    path,
    modified: stringValue(value.modified ?? value.mtime ?? value.last_modified ?? value.changed) ?? null,
  };
}

function findArrayByKey(value: unknown, key: string): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (Array.isArray(record[key])) return record[key];
  for (const child of Object.values(record)) {
    const found = findArrayByKey(child, key);
    if (found) return found;
  }
  return null;
}

function findFirstArrayByKeys(value: unknown, keys: string[]) {
  for (const key of keys) {
    const found = findArrayByKey(value, key);
    if (found) return found;
  }
  return null;
}

function findRecordByKey(value: unknown, key: string): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  const direct = value[key];
  if (isRecord(direct)) return direct;
  for (const child of Object.values(value)) {
    const found = findRecordByKey(child, key);
    if (found) return found;
  }
  return null;
}

function flattenSafeLogValues(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.flatMap(flattenSafeLogValues);
  if (typeof value === "string" || typeof value === "number") return [value];
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([key, child]) => {
    if (isSensitiveKey(key)) return [];
    const values = flattenSafeLogValues(child);
    return isAdmLogPath(key) ? [key, ...values] : values;
  });
}

function extractGameSpecificLogContextPaths(gameSpecific: Record<string, unknown>) {
  const paths = new Set<string>();
  collectGameSpecificLogContextPaths(gameSpecific, [], false, paths);
  return [...paths].slice(0, 64);
}

function collectGameSpecificLogContextPaths(
  value: unknown,
  keyPath: string[],
  inLogContext: boolean,
  paths: Set<string>,
) {
  if (typeof value === "string" || typeof value === "number") {
    const text = String(value);
    const lastKey = keyPath.at(-1) ?? "";
    if ((inLogContext || isAdmLogPath(text)) && !isSensitiveKey(lastKey) && isSafePathLikeValue(text)) {
      paths.add(normalizeRemotePath(text));
    }
    return;
  }
  if (!isRecord(value)) return;

  for (const [key, child] of Object.entries(value)) {
    if (isSensitiveKey(key)) continue;
    const nextLogContext = inLogContext || isGameSpecificLogContextKey(key);
    if (nextLogContext && isAdmLogPath(key)) paths.add(normalizeRemotePath(key));
    collectGameSpecificLogContextPaths(child, [...keyPath, key], nextLogContext, paths);
  }
}

function isGameSpecificLogContextKey(key: string) {
  return /(log|logs|log_files|adm|admin|file|files|crash|rpt)/i.test(key);
}

function statPayloadShowsFile(payload: unknown, file: string) {
  const normalized = normalizeRemotePath(file).toLowerCase();
  const basename = normalized.split("/").filter(Boolean).at(-1) ?? normalized;
  if (payloadContainsPath(payload, normalized, basename)) return true;
  const candidateArrays = ["files", "stats", "entries", "file"];
  return candidateArrays.some((key) => {
    const found = findArrayByKey(payload, key);
    return Boolean(found?.length);
  });
}

function payloadContainsPath(value: unknown, normalizedPath: string, basename: string): boolean {
  if (typeof value === "string") {
    const normalizedValue = normalizeRemotePath(value).toLowerCase();
    return normalizedValue === normalizedPath || normalizedValue.endsWith(`/${basename}`) || normalizedValue === basename;
  }
  if (!value || typeof value !== "object") return false;
  return Object.values(value).some((child) => payloadContainsPath(child, normalizedPath, basename));
}

function isAdmFile(entry: NitradoFileEntry) {
  return /\.adm$/i.test(entry.name) || /\.adm$/i.test(entry.path);
}

function isAdmLogPath(value: string) {
  return /\.adm$/i.test(value) || (/dayzserver/i.test(value) && /\.adm/i.test(value));
}

function dedupeFileEntries(entries: NitradoFileEntry[]) {
  const seen = new Map<string, NitradoFileEntry>();
  for (const entry of entries) {
    seen.set(normalizeRemotePath(entry.path).toLowerCase(), entry);
  }
  return [...seen.values()];
}

function buildAdmCandidateSourceMap(entries: {
  gameSpecific: NitradoFileEntry[];
  listed: NitradoFileEntry[];
  preferred: NitradoFileEntry[];
}) {
  const map = new Map<string, string[]>();
  for (const [source, sourceEntries] of Object.entries(entries)) {
    for (const entry of sourceEntries) {
      const key = normalizeRemotePath(entry.path).toLowerCase();
      const existing = map.get(key) ?? [];
      if (!existing.includes(source)) existing.push(source);
      map.set(key, existing);
    }
  }
  return map;
}

function pickNewestAdmFile(entries: NitradoFileEntry[]) {
  return entries.sort(compareAdmFilesNewestFirst)[0] ?? null;
}

function pickNewestByFilenameTimestamp(entries: NitradoFileEntry[]) {
  return entries
    .filter((entry) => (parseAdmTimestamp(entry.name) ?? parseAdmTimestamp(entry.path)) !== null)
    .sort((a, b) => (parseAdmTimestamp(b.name) ?? parseAdmTimestamp(b.path) ?? 0) - (parseAdmTimestamp(a.name) ?? parseAdmTimestamp(a.path) ?? 0))[0] ?? null;
}

function pickNewestByModifiedTime(entries: NitradoFileEntry[]) {
  return entries
    .filter((entry) => modifiedTimestampScore(entry) !== null)
    .sort((a, b) => (modifiedTimestampScore(b) ?? 0) - (modifiedTimestampScore(a) ?? 0))[0] ?? null;
}

function compareAdmFilesNewestFirst(a: NitradoFileEntry, b: NitradoFileEntry) {
  const aTime = timestampScore(a) ?? 0;
  const bTime = timestampScore(b) ?? 0;
  if (aTime !== bTime) return bTime - aTime;
  return b.path.localeCompare(a.path);
}

function compareAdmFilesOldestFirst(a: NitradoFileEntry, b: NitradoFileEntry) {
  return compareAdmFilesNewestFirst(b, a);
}

function timestampScore(entry: NitradoFileEntry) {
  const fromName = parseAdmTimestamp(entry.name) ?? parseAdmTimestamp(entry.path);
  if (fromName) return fromName;
  if (typeof entry.modified === "number") return entry.modified;
  if (typeof entry.modified === "string") {
    const parsed = Date.parse(entry.modified);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return null;
}

function modifiedTimestampScore(entry: NitradoFileEntry) {
  if (typeof entry.modified === "number") return entry.modified;
  if (typeof entry.modified === "string") {
    const parsed = Date.parse(entry.modified);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function parseAdmTimestamp(value: string) {
  const match = value.match(/(\d{4})[-_](\d{2})[-_](\d{2})[_-](\d{2})[-_](\d{2})[-_](\d{2})/);
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  return Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  );
}

export function parseNitradoAdmFilenameTimestamp(value: string) {
  return parseAdmTimestamp(value);
}

function sameAdmEntry(a: NitradoFileEntry | null, b: NitradoFileEntry | null) {
  if (!a || !b) return false;
  return normalizeRemotePath(a.path).toLowerCase() === normalizeRemotePath(b.path).toLowerCase();
}

function timestampIso(value: number | null) {
  if (value === null || !Number.isFinite(value)) return null;
  return new Date(value).toISOString();
}

function containsDayZAdminLogMarkers(sample: string | null) {
  if (!sample) return false;
  const markers = [
    /AdminLog started/i,
    /Player/i,
    /is connected/i,
    /has been disconnected/i,
    /\bplaced\b/i,
    /\bkilled\b/i,
    /\bdied\b/i,
  ];
  return markers.some((marker) => marker.test(sample));
}

function containsAdminLogStarted(sample: string | null) {
  return Boolean(sample && /AdminLog started/i.test(sample));
}

function containsPlayerActivityMarkers(sample: string | null) {
  if (!sample) return false;
  return [
    /Player/i,
    /is connected/i,
    /has been disconnected/i,
    /\bplaced\b/i,
    /\bkilled\b/i,
    /\bdied\b/i,
  ].some((marker) => marker.test(sample));
}

function createAdmPathVariants(inputPath: string) {
  const normalized = normalizeRemotePath(inputPath.trim().replace(/[\u0000-\u001f]/g, ""));
  if (isUnsafeRemotePathForRequest(normalized)) return [];
  const upperFileName = uppercaseRemoteFileName(normalized);
  return dedupeStrings([
    normalized,
    `/${normalized}`,
    upperFileName,
    `/${upperFileName}`,
  ]);
}

function isUnsafeRemotePathForRequest(path: string) {
  const normalized = normalizeRemotePath(path.trim().replace(/[\u0000-\u001f]/g, ""));
  return (
    !normalized ||
    /^https?:\/\//i.test(normalized) ||
    normalized.includes("..") ||
    /[{}]/.test(normalized) ||
    /gameserver-username/i.test(normalized)
  );
}

function extractGameSpecificLogDetails(payload: unknown): GameSpecificLogDetails {
  const gameserver = findRecordByKey(payload, "gameserver");
  const rawUsername = gameserver ? stringValue(gameserver.username).trim() : "";
  const username = isSafeNitradoPathSegment(rawUsername) ? rawUsername : null;
  const gameSpecific = gameserver && isRecord(gameserver.game_specific) ? gameserver.game_specific : null;
  const logFilesFound = Boolean(gameSpecific && Object.prototype.hasOwnProperty.call(gameSpecific, "log_files"));
  const directLogFiles = gameSpecific && logFilesFound ? flattenSafeLogValues(gameSpecific.log_files) : [];
  const logContextPaths = gameSpecific ? extractGameSpecificLogContextPaths(gameSpecific) : [];
  const admLogFiles = dedupeFileEntries([
    ...directLogFiles.map(normalizeGameSpecificLogFile).filter((entry): entry is NitradoFileEntry => Boolean(entry)),
    ...logContextPaths.map((path) => normalizeGameSpecificLogFile(path)).filter((entry): entry is NitradoFileEntry => Boolean(entry)),
  ]).filter(isAdmFile);
  const selectedAdmFile = pickNewestAdmFile(admLogFiles);

  return {
    username,
    usernameFound: Boolean(username),
    logFilesFound,
    logFilesReturned: directLogFiles.length,
    admLogFiles,
    selectedAdmFile,
    logContextPaths,
  };
}

async function recordGameSpecificLogFilesEvidence(
  diagnosticContext: NitradoFileReadDiagnosticsContext | undefined,
  serviceId: string,
  serviceProbe: Awaited<ReturnType<typeof probeNitradoEndpoint>>,
  details: GameSpecificLogDetails,
) {
  if (!diagnosticContext?.db) return;
  const gameserver = findRecordByKey(serviceProbe.payload, "gameserver");
  const gameSpecific = gameserver && isRecord(gameserver.game_specific) ? gameserver.game_specific : null;
  const httpStatus = serviceProbe.attempt.httpStatusCode ?? null;
  const gameSpecificKeys = gameSpecific ? Object.keys(gameSpecific).filter(isSafeDiagnosticKey).slice(0, 24) : [];
  const game = gameserver ? stringValue(gameserver.game).slice(0, 80) || null : null;
  const folderShort = gameserver ? stringValue(gameserver.folder_short).slice(0, 80) || null : null;
  const excerpt = JSON.stringify({
    usernamePresent: details.usernameFound,
    game,
    folderShort,
    gameSpecificKeys,
    logFilesPresent: details.logFilesFound,
    logFilesCount: details.logFilesReturned,
    admLogFiles: details.admLogFiles.slice(0, 8).map((entry) => ({
      fileName: entry.name,
      rawEntryShape: "string",
      pathCandidate: maskNitradoUsernameInPath(entry.path, details.username),
      timestamp: timestampIso(timestampScore(entry)),
    })),
  });
  await recordNitradoFileReadAttempt(diagnosticContext.db, {
    serverId: diagnosticContext.serverId ?? null,
    serviceId,
    fileName: "game_specific.log_files",
    filePath: "gameserver_details/game_specific.log_files",
    method: "game_details",
    endpointKind: "nitrado_gameserver_details",
    status: httpStatus && httpStatus >= 200 && httpStatus < 300 && details.admLogFiles.length > 0 ? "success" : httpStatus && httpStatus >= 400 ? "non_ok_response" : "unreadable",
    httpStatus,
    httpStatusText: serviceProbe.attempt.status,
    errorCode: httpStatus && httpStatus >= 400
      ? errorCodeForHttpStatus(httpStatus)
      : details.admLogFiles.length > 0
        ? null
        : details.logFilesFound
          ? "NITRADO_GAME_DETAILS_NO_ADM_LOG_FILES"
          : "NITRADO_GAME_DETAILS_LOG_FILES_MISSING",
    errorMessage: details.admLogFiles.length > 0
      ? null
      : details.logFilesFound
        ? "Nitrado gameserver details returned game_specific.log_files, but no ADM files were present."
        : "Nitrado gameserver details did not include game_specific.log_files.",
    responseExcerpt: excerpt,
    requestUrlRedacted: `${NITRADO_API}/services/${encodeURIComponent(serviceId)}/gameservers`,
  });
}

function isSafeDiagnosticKey(value: string) {
  return !/(token|secret|password|auth|key)/i.test(value);
}

function buildNoFtpDownloadCandidates(details: GameSpecificLogDetails, newest: NitradoFileEntry) {
  if (!details.username) return [];
  const fileName = newest.name;
  const exactGameSpecific = details.admLogFiles.find((entry) => normalizeAdmName(entry.name) === normalizeAdmName(fileName));
  const rawPath = exactGameSpecific?.path ?? newest.path;
  const normalizedRawPath = normalizeRemotePath(rawPath);
  const paths: string[] = [];
  if (/^\/?games\/[^/]+\/noftp\//i.test(normalizedRawPath)) {
    paths.push(normalizedRawPath);
  }
  if (exactGameSpecific?.path) {
    paths.push(`games/${details.username}/noftp/${normalizeRemotePath(exactGameSpecific.path)}`);
  }
  paths.push(`games/${details.username}/noftp/${admConfigPath(fileName)}`);
  if (normalizedRawPath && !/^\/?games\//i.test(normalizedRawPath)) {
    paths.push(`games/${details.username}/noftp/${normalizedRawPath}`);
  }
  return dedupeStrings(paths).filter((path) => !isUnsafeRemotePathForRequest(path));
}

function normalizeAdmName(value: string | null | undefined) {
  return (value ?? "").trim().toLowerCase();
}

function buildAdmReadPathVariants(details: GameSpecificLogDetails, manualPath?: string | null): AdmPathVariant[] {
  const sources = dedupeStrings([
    ...(details.selectedAdmFile ? [details.selectedAdmFile.path] : []),
    ...(manualPath ? [manualPath] : []),
    ...details.admLogFiles.map((entry) => entry.path),
  ]);
  const variants: AdmPathVariant[] = [];

  for (const source of sources) {
    const normalized = normalizeRemotePath(source);
    if (isUnsafeRemotePathForRequest(normalized)) continue;
    const fileName = normalized.split("/").filter(Boolean).at(-1);
    if (!fileName || !/(\.adm$|dayzserver.*\.adm$)/i.test(fileName)) continue;
    const visiblePath = normalizeRemotePath(manualPath || normalized || admConfigPath(fileName));

    variants.push({ label: "original", path: visiblePath });
    if (/dayzxb\/|dayzserver_(?:xb|xbox|x1)/i.test(visiblePath)) {
      variants.push({label:"dayzxb-config",path:"dayzxb/config/" + fileName});
      variants.push({label:"slash-dayzxb-config",path:"/dayzxb/config/" + fileName});
    }
    variants.push({ label: "dayzps-config", path: `dayzps/config/${fileName}` });
    variants.push({ label: "slash-dayzps-config", path: `/dayzps/config/${fileName}` });

    if (details.username) {
      variants.push({ label: "games-ftproot-dayzps-config", path: `games/${details.username}/ftproot/dayzps/config/${fileName}` });
      variants.push({ label: "slash-games-ftproot-dayzps-config", path: `/games/${details.username}/ftproot/dayzps/config/${fileName}` });
      variants.push({ label: "games-ftproot-config", path: `games/${details.username}/ftproot/config/${fileName}` });
      variants.push({ label: "slash-games-ftproot-config", path: `/games/${details.username}/ftproot/config/${fileName}` });
      variants.push({ label: "games-ftproot-filename", path: `games/${details.username}/ftproot/${fileName}` });
      variants.push({ label: "slash-games-ftproot-filename", path: `/games/${details.username}/ftproot/${fileName}` });
    }

    variants.push({ label: "config", path: `config/${fileName}` });
    variants.push({ label: "slash-config", path: `/config/${fileName}` });
    variants.push({ label: "filename", path: fileName });
    variants.push({ label: "slash-filename", path: `/${fileName}` });

    if (!details.username) continue;

    variants.push({ label: "games-noftp-filename", path: `games/${details.username}/noftp/${fileName}` });
    variants.push({ label: "slash-games-noftp-filename", path: `/games/${details.username}/noftp/${fileName}` });
    variants.push({ label: "games-noftp-dayzps-config", path: `games/${details.username}/noftp/dayzps/config/${fileName}` });
    variants.push({ label: "slash-games-noftp-dayzps-config", path: `/games/${details.username}/noftp/dayzps/config/${fileName}` });
    variants.push({ label: "games-noftp-config", path: `games/${details.username}/noftp/config/${fileName}` });
    variants.push({ label: "slash-games-noftp-config", path: `/games/${details.username}/noftp/config/${fileName}` });

    const noftpPath = normalized.toLowerCase().startsWith(`games/${details.username.toLowerCase()}/noftp/`)
      ? `/${normalized}`
      : `/games/${details.username}/noftp/${normalized}`;
    variants.push({ label: "games-noftp-original", path: noftpPath });
  }

  return dedupePathVariants(variants).slice(0, 80);
}

function withPreferredAdmFile(
  details: GameSpecificLogDetails,
  preferredAdmFileName?: string,
  preferredAdmPath?: string | null,
): GameSpecificLogDetails {
  const preferred = preferredAdmFileName?.trim().toLowerCase();
  const preferredPath = preferredAdmPath ? normalizeRemotePath(preferredAdmPath).toLowerCase() : null;
  const preferredPathName = preferredPath?.split("/").filter(Boolean).at(-1) ?? null;
  const preferredEntries = buildPreferredAdmEntries(preferredAdmFileName, preferredAdmPath);
  if (!preferred && !preferredEntries.length) return details;
  const selectedAdmFile = details.admLogFiles.find((entry) => {
    const name = entry.name.toLowerCase();
    const path = normalizeRemotePath(entry.path).toLowerCase();
    const pathName = entry.path.split("/").filter(Boolean).at(-1)?.toLowerCase();
    return name === preferred || pathName === preferred || path === preferredPath || pathName === preferredPathName;
  });
  if (selectedAdmFile) {
    return {
      ...details,
      admLogFiles: dedupeFileEntries([selectedAdmFile, ...preferredEntries, ...details.admLogFiles]),
      selectedAdmFile,
    };
  }

  if (!preferredEntries.length) return details;

  return {
    ...details,
    admLogFiles: dedupeFileEntries([...preferredEntries, ...details.admLogFiles]),
    selectedAdmFile: preferredEntries[0],
  };
}

function buildPreferredAdmEntries(preferredAdmFileName?: string, preferredAdmPath?: string | null): NitradoFileEntry[] {
  const entries: NitradoFileEntry[] = [];
  const preferredPath = preferredAdmPath?.trim();
  if (preferredPath && /\.adm$/i.test(preferredPath)) {
    const path = normalizeRemotePath(preferredPath);
    const name = path.split("/").filter(Boolean).at(-1) ?? preferredPath;
    entries.push({ name, path, type: "file" });
  }

  const preferredFileName = preferredAdmFileName?.trim();
  if (preferredFileName && /\.adm$/i.test(preferredFileName)) {
    entries.push({
      name: preferredFileName,
      path: admConfigPath(preferredFileName),
      type: "file",
    });
  }

  return dedupeFileEntries(entries);
}

function createServiceDetailsDebug(
  status: SafeApiStatus,
  serviceLogPaths: string[],
  gameSpecificLogs: GameSpecificLogDetails,
): AdmServiceDetailsAttempt {
  return {
    status,
    pathsFound: dedupeStrings([...serviceLogPaths, ...gameSpecificLogs.logContextPaths]).length,
    gameserverUsernameFound: gameSpecificLogs.usernameFound,
    gameSpecificLogFilesFound: gameSpecificLogs.logFilesFound,
    logFilesReturned: gameSpecificLogs.logFilesReturned,
    gameSpecificAdmFilesFound: gameSpecificLogs.admLogFiles.length,
    selectedGameSpecificAdmFile: gameSpecificLogs.selectedAdmFile?.name ?? null,
  };
}

function dedupePathVariants(variants: AdmPathVariant[]) {
  const seen = new Map<string, AdmPathVariant>();
  for (const variant of variants) {
    const normalized = variant.path.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/$/, "");
    if (isUnsafeRemotePathForRequest(normalized)) continue;
    if (!seen.has(normalized.toLowerCase())) {
      seen.set(normalized.toLowerCase(), { ...variant, path: normalized });
    }
  }
  return [...seen.values()];
}

function createPathVariantLabelMap(variants: AdmPathVariant[]) {
  const labels = new Map<string, string>();
  for (const variant of variants) {
    labels.set(normalizeRemotePath(variant.path).toLowerCase(), variant.label);
  }
  return labels;
}

function getPathVariantLabel(labels: Map<string, string> | undefined, path: string) {
  return labels?.get(normalizeRemotePath(path).toLowerCase()) ?? null;
}

function extractServiceLogPaths(payload: unknown) {
  const paths = new Set<string>();
  collectServiceLogPaths(payload, [], false, paths);
  return [...paths].slice(0, 24);
}

function collectServiceLogPaths(
  value: unknown,
  keyPath: string[],
  inLogContext: boolean,
  paths: Set<string>,
) {
  if (typeof value === "string") {
    const lastKey = keyPath.at(-1) ?? "";
    if ((inLogContext || /\.adm$/i.test(value)) && isSafePathLikeValue(value) && !isSensitiveKey(lastKey)) {
      paths.add(normalizeRemotePath(value));
    }
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveKey(key)) continue;
    const nextLogContext = inLogContext || /^(log_files?|logs?|bookmarks?|file_server|current_log|admin_log|adm)$/i.test(key);
    collectServiceLogPaths(child, [...keyPath, key], nextLogContext, paths);
  }
}

function isSafePathLikeValue(value: string) {
  if (/^https?:\/\//i.test(value)) return false;
  if (/(password|passwd|secret|token|credential|mysql|ftp:\/\/)/i.test(value)) return false;
  return /(\.adm$|dayz|config|logs?|games\/.+\/noftp)/i.test(value);
}

function isSensitiveKey(key: string) {
  return /(password|passwd|secret|token|credential|mysql|^ftp$|ftp_|_ftp|ftpuser|ftp_user)/i.test(key);
}

function createExactAdmListDirs(pathVariants: string[]) {
  const dirs = new Set(EXACT_ADM_LIST_DIRS);
  for (const path of pathVariants) {
    const normalized = normalizeRemotePath(path);
    const dir = normalized.split("/").slice(0, -1).join("/");
    if (!dir) continue;
    dirs.add(dir);
    dirs.add(`/${dir}`);
  }
  return [...dirs];
}

function findMatchingAdmCandidate(entries: NitradoFileEntry[], pathVariants: string[]) {
  const variantSet = new Set(pathVariants.map((path) => normalizeRemotePath(path).toLowerCase()));
  const exactPath = entries.find((entry) => variantSet.has(normalizeRemotePath(entry.path).toLowerCase()));
  if (exactPath) return exactPath;

  const targetNames = new Set(
    pathVariants
      .map((path) => normalizeRemotePath(path).split("/").filter(Boolean).at(-1)?.toLowerCase())
      .filter((value): value is string => Boolean(value)),
  );
  return entries.find((entry) => targetNames.has(entry.name.toLowerCase())) ?? null;
}

function findEntryForPath(entries: NitradoFileEntry[], path: string) {
  const normalized = normalizeRemotePath(path).toLowerCase();
  return entries.find((entry) => normalizeRemotePath(entry.path).toLowerCase() === normalized) ?? null;
}

function uppercaseRemoteFileName(path: string) {
  const parts = normalizeRemotePath(path).split("/");
  const fileName = parts.pop();
  if (!fileName) return normalizeRemotePath(path);
  return [...parts, fileName.toUpperCase()].join("/");
}

function createAdmDebug({
  exactManualPath,
  pathVariants,
  apiLogFilePathVariants,
  pathsChecked,
  listAttempts,
  statAttempts,
  serviceDetailsAttempt,
  gameSpecificLogs,
  filesFound,
  selectedPath,
  fileVisibleThroughStat,
  sampleReadStatus,
  downloadTokenCreated,
  sampleReadSucceeded,
  samplePreview,
  lastCheckedAt,
  message,
  readAttempts,
}: {
  exactManualPath: string | null;
  pathVariants: string[];
  apiLogFilePathVariants: string[];
  pathsChecked: string[];
  listAttempts: AdmListAttempt[];
  statAttempts: AdmStatAttempt[];
  serviceDetailsAttempt: AdmServiceDetailsAttempt | null;
  gameSpecificLogs: GameSpecificLogDetails;
  filesFound: string[];
  selectedPath: string | null;
  fileVisibleThroughStat: boolean;
  sampleReadStatus: SafeApiStatus | "not_attempted";
  downloadTokenCreated: boolean;
  sampleReadSucceeded: boolean;
  samplePreview: string | null;
  lastCheckedAt: string;
  message: string | null;
  readAttempts: AdmReadAttempt[];
}): AdmApiDebug {
  const mask = (value: string) => maskNitradoUsernameInPath(value, gameSpecificLogs.username);
  const username = gameSpecificLogs.username;
  const actualUsernameUsed = Boolean(
    username &&
      [
        ...apiLogFilePathVariants,
        ...pathVariants,
        ...statAttempts.map((attempt) => attempt.path),
        ...readAttempts.map((attempt) => attempt.path),
        selectedPath ?? "",
      ].some((path) => pathUsesNitradoUsername(path, username)),
  );
  const successfulReadAttempt = readAttempts.find((attempt) => attempt.sampleReadSucceeded);
  const latestReadAttempt = readAttempts.at(-1);
  const representativeReadAttempt = successfulReadAttempt ?? latestReadAttempt;
  return {
    exactManualPath,
    pathVariants: dedupeStrings(pathVariants.map(mask)).slice(0, 24),
    apiLogFilePathVariants: dedupeStrings(apiLogFilePathVariants.map(mask)).slice(0, 24),
    pathsChecked: dedupeStrings(pathsChecked.map(mask)).slice(0, 64),
    methodsTried: buildMethodAttempts(serviceDetailsAttempt, listAttempts, statAttempts, readAttempts, gameSpecificLogs.username).slice(0, 140),
    listAttempts: listAttempts.map((attempt) => stripListAttemptEntries(attempt, gameSpecificLogs.username)).slice(0, 80),
    statAttempts: statAttempts.map((attempt) => {
      const redactedPath = mask(attempt.path);
      return {
        ...attempt,
        path: redactedPath,
        requestUrlPathOnly: buildSafeRequestUrlPathOnly("stat", redactedPath),
      };
    }).slice(0, 32),
    serviceDetailsAttempt,
    gameserverUsernameFound: gameSpecificLogs.usernameFound,
    gameSpecificLogFilesFound: gameSpecificLogs.logFilesFound,
    gameSpecificLogFilesReturned: gameSpecificLogs.logFilesReturned,
    gameSpecificAdmFilesFound: dedupeStrings(gameSpecificLogs.admLogFiles.map((entry) => mask(entry.path))).slice(0, 40),
    selectedGameSpecificAdmFile: gameSpecificLogs.selectedAdmFile?.name ?? null,
    apiLogFilePathTested: selectedPath ? mask(selectedPath) : null,
    actualUsernameUsed,
    usernameRedactedInUi: actualUsernameUsed,
    tokenUrlReceived: readAttempts.some((attempt) => attempt.tokenUrlReceived),
    sampleFetchAttempted: readAttempts.some((attempt) => attempt.sampleFetchAttempted),
    sampleFetchStatus: representativeReadAttempt?.sampleFetchStatus ?? "not_attempted",
    filesFound: dedupeStrings(filesFound.map(mask)).slice(0, 40),
    exactSelectedAdmPath: selectedPath ? mask(selectedPath) : null,
    fileVisibleThroughStat,
    downloadTokenCreated,
    sampleReadStatus,
    sampleReadSucceeded,
    samplePreview: samplePreview ? samplePreview.slice(0, 300) : null,
    lastCheckedAt,
    message,
    readAttempts: readAttempts.map((attempt) => {
      const redactedPath = mask(attempt.path);
      return {
        ...attempt,
        path: redactedPath,
        requestUrlPathOnly: buildSafeRequestUrlPathOnly(attempt.method, redactedPath),
      };
    }).slice(0, 20),
  };
}

function buildMethodAttempts(
  serviceDetailsAttempt: AdmServiceDetailsAttempt | null,
  listAttempts: AdmListAttempt[],
  statAttempts: AdmStatAttempt[],
  readAttempts: AdmReadAttempt[],
  username: string | null,
): AdmMethodAttempt[] {
  const mask = (value: string) => maskNitradoUsernameInPath(value, username);
  return [
    ...(serviceDetailsAttempt
      ? [{
          method: "service-details" as const,
          status: serviceDetailsAttempt.status,
          entriesReturned: serviceDetailsAttempt.pathsFound,
        }]
      : []),
    ...listAttempts.map((attempt) => ({
      method: "list" as const,
      status: attempt.status,
      dir: mask(attempt.dir),
      search: attempt.search,
      entriesReturned: attempt.fileCount,
      admFilesFound: attempt.admFileCount,
    })),
    ...statAttempts.map((attempt) => ({
      method: "stat" as const,
      status: attempt.status,
      pathVariantLabel: attempt.pathVariantLabel,
      path: mask(attempt.path),
      pathRedacted: mask(attempt.path),
      redactedPath: mask(attempt.path),
      requestUrlPathOnly: buildSafeRequestUrlPathOnly("stat", mask(attempt.path)),
      httpStatusCode: attempt.httpStatusCode,
      responseContentType: attempt.responseContentType,
      fileVisible: attempt.fileVisible,
      responseShape: attempt.responseShape,
      errorMessageSafe: attempt.errorMessageSafe,
      success: attempt.success,
    })),
    ...readAttempts.map((attempt) => ({
      method: attempt.method,
      status: attempt.status,
      pathVariantLabel: attempt.pathVariantLabel,
      path: mask(attempt.path),
      pathRedacted: mask(attempt.path),
      redactedPath: mask(attempt.path),
      requestUrlPathOnly: buildSafeRequestUrlPathOnly(attempt.method, mask(attempt.path)),
      httpStatusCode: attempt.httpStatusCode,
      responseContentType: attempt.responseContentType,
      responseShape: attempt.responseShape,
      errorMessageSafe: attempt.errorMessageSafe,
      downloadTokenCreated: attempt.downloadTokenCreated,
      tokenUrlReceived: attempt.tokenUrlReceived,
      sampleFetchAttempted: attempt.sampleFetchAttempted,
      sampleFetchStatus: attempt.sampleFetchStatus,
      sampleReadSucceeded: attempt.sampleReadSucceeded,
      success: attempt.success,
    })),
  ];
}

function stripListAttemptEntries(attempt: AdmListAttempt, username: string | null) {
  return {
    dir: maskNitradoUsernameInPath(attempt.dir, username),
    search: attempt.search,
    status: attempt.status,
    fileCount: attempt.fileCount,
    admFileCount: attempt.admFileCount,
  };
}

function buildAdmDebugMessage(
  listAttempts: AdmListAttempt[],
  readAttempts: AdmReadAttempt[],
  statAttempts: AdmStatAttempt[],
  serviceDetailsStatus: SafeApiStatus | null,
  admFileExists: boolean,
  sampleReadSucceeded: boolean,
  sampleHasMarkers = false,
  sample: string | null = null,
) {
  if (sampleReadSucceeded) {
    if (sampleHasMarkers) {
      return containsAdminLogStarted(sample) && !containsPlayerActivityMarkers(sample)
        ? "ADM Connected - waiting for player activity"
        : null;
    }
    return "ADM file read succeeded, but no DayZ admin log markers were found in the sample.";
  }

  if (admFileExists && readAttempts.length > 0 && !sampleReadSucceeded) {
    if (readAttempts.some((attempt) => attempt.status === "403")) {
      return "Token can see service details but may not have file download permission.";
    }
    if (readAttempts.every((attempt) => attempt.status === "404")) {
      return "ADM file is listed, but this file path format was not found by the API.";
    }
    if (readAttempts.some((attempt) => attempt.status === "OK" && !attempt.downloadTokenCreated)) {
      return "Nitrado responded successfully but did not include a recognized download token shape.";
    }
    if (!readAttempts.some((attempt) => attempt.downloadTokenCreated)) {
      return "ADM file discovered, but not yet readable through Nitrado file API.";
    }
  }

  if (hasStatus(listAttempts, "403") || hasReadStatus(readAttempts, "403") || hasStatStatus(statAttempts, "403") || serviceDetailsStatus === "403") {
    return "Token may not have permission to read file server logs.";
  }
  if (hasStatus(listAttempts, "401") || hasReadStatus(readAttempts, "401") || hasStatStatus(statAttempts, "401") || serviceDetailsStatus === "401") {
    return "Nitrado token was rejected while reading file server logs.";
  }
  if (!admFileExists && (hasStatus(listAttempts, "404") || hasReadStatus(readAttempts, "404") || hasStatStatus(statAttempts, "404"))) {
    return "Path not found through API. Try copying the exact 'Your log link' from Nitrado.";
  }
  if (!admFileExists && (readAttempts.length > 0 || statAttempts.length > 0)) {
    return "ADM file exists in Nitrado Web Interface, but Nitrado API could not read it. This may mean the API exposes log files differently for this console service. DZN needs the API-accessible log path or a supported Nitrado file endpoint.";
  }
  if (!admFileExists) return "Could not list ADM files through Nitrado API.";
  if (!sampleReadSucceeded) return "ADM file found, but sample read failed.";
  return null;
}

function hasStatus(attempts: AdmListAttempt[], status: SafeApiStatus) {
  return attempts.some((attempt) => attempt.status === status);
}

function hasReadStatus(attempts: AdmReadAttempt[], status: SafeApiStatus) {
  return attempts.some((attempt) => attempt.status === status);
}

function hasStatStatus(attempts: AdmStatAttempt[], status: SafeApiStatus) {
  return attempts.some((attempt) => attempt.status === status);
}

function safeResponseStatus(response: Response): SafeApiStatus {
  if (response.ok) return "OK";
  if (response.status === 401) return "401";
  if (response.status === 403) return "403";
  if (response.status === 404) return "404";
  if (response.status === 429) return "429";
  return "error";
}

export function getAdmLogStoragePath(admLog: AdmLogDetection) {
  return admLog.internalAdmPath ?? admLog.admPath;
}

function extractPathLikeStrings(value: unknown, results = new Set<string>()) {
  if (typeof value === "string") {
    if (/(dayz|config|logs?|\.adm)/i.test(value)) results.add(value);
    return results;
  }
  if (!value || typeof value !== "object") return results;
  for (const child of Object.values(value)) extractPathLikeStrings(child, results);
  return results;
}

function addPathCandidates(dirs: Set<string>, value: string) {
  const normalized = normalizeRemotePath(value);
  if (!normalized || /^https?:\/\//i.test(normalized)) return;
  const withoutAdm = normalized.replace(/\/?[^/]*\.adm$/i, "");
  for (const dir of [normalized, withoutAdm]) {
    if (!dir) continue;
    if (/(dayz|config|logs?)/i.test(dir) && !/\.[a-z0-9]+$/i.test(dir)) dirs.add(dir);
  }
}

function stringValue(value: unknown) {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

function firstString(...values: unknown[]) {
  for (const value of values) {
    const text = stringValue(value).trim();
    if (text) return text;
  }
  return "";
}

function firstNumber(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  }
  return undefined;
}

function extractNitradoLogSettings(payload: unknown): {
  settings: NitradoLogSettingsVerification["settings"];
  discoveredSettingKeys: string[];
} {
  const candidates = flattenSettingCandidates(payload);
  const discoveredSettingKeys = candidates
    .map((candidate) => candidate.key)
    .filter((key) => /(admin|server|reduce|playerlist|player|log|adm)/i.test(key))
    .filter((key, index, values) => values.indexOf(key) === index)
    .slice(0, 80);
  return {
    discoveredSettingKeys,
    settings: {
      admin_log_enabled: findEnabledSetting(candidates, [
        ["admin", "log"],
        ["adm", "log"],
      ]),
      server_log_enabled: findEnabledSetting(candidates, [
        ["server", "log"],
        ["game", "log"],
      ]),
      reduce_log_output_disabled: findDisabledSetting(candidates, [
        ["reduce", "log", "output"],
        ["reduced", "log", "output"],
      ]),
      log_playerlist_enabled: findEnabledSetting(candidates, [
        ["log", "playerlist"],
        ["playerlist", "log"],
        ["player", "list", "log"],
      ]),
    },
  };
}

function flattenSettingCandidates(value: unknown, keyPath: string[] = [], results: Array<{ key: string; value: unknown }> = []) {
  if (!value || typeof value !== "object") return results;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveKey(key)) continue;
    const nextPath = [...keyPath, key];
    if (typeof child === "string" || typeof child === "number" || typeof child === "boolean") {
      results.push({ key: normalizeSettingKey(nextPath.join("_")), value: child });
    } else if (child && typeof child === "object") {
      flattenSettingCandidates(child, nextPath, results);
    }
  }
  return results;
}

function findEnabledSetting(candidates: Array<{ key: string; value: unknown }>, rules: string[][]) {
  return findSetting(candidates, rules, "enabled");
}

function findDisabledSetting(candidates: Array<{ key: string; value: unknown }>, rules: string[][]) {
  return findSetting(candidates, rules, "disabled");
}

function findSetting(
  candidates: Array<{ key: string; value: unknown }>,
  rules: string[][],
  expected: "enabled" | "disabled",
) {
  for (const rule of rules) {
    const candidate = candidates.find((item) => rule.every((part) => item.key.includes(normalizeSettingKey(part))));
    if (!candidate) continue;
    if (expected === "enabled") {
      const parsed = isEnabled(candidate.value);
      if (parsed !== null) return parsed;
    } else {
      const parsed = isDisabled(candidate.value);
      if (parsed !== null) return parsed;
    }
  }
  return null;
}

function isEnabled(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value === 1) return true;
    if (value === 0) return false;
  }
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return null;
  if (["1", "true", "yes", "on", "enabled", "enable", "active"].includes(normalized)) return true;
  if (["0", "false", "no", "off", "disabled", "disable", "inactive"].includes(normalized)) return false;
  return null;
}

function isDisabled(value: unknown): boolean | null {
  const enabled = isEnabled(value);
  return enabled === null ? null : !enabled;
}

function normalizeSettingKey(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function normalizeIpAddress(value: string) {
  if (!value) return undefined;
  const withoutPort = value.split(":")[0]?.trim();
  return withoutPort || undefined;
}

function detectPlatform(value: string) {
  if (/ps4|ps5|playstation|dayzps/i.test(value)) return "PlayStation";
  if (/xbox|xb/i.test(value)) return "Xbox";
  if (/pc|steam|standalone/i.test(value)) return "PC";
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function isSafeNitradoPathSegment(value: string) {
  return Boolean(value && !value.includes("/") && !value.includes("\\") && !value.includes("..") && !/^https?:/i.test(value));
}

function normalizeRemotePath(path: string) {
  return path.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+/g, "/").replace(/\/$/, "");
}

function joinRemotePath(dir: string, name: string) {
  return normalizeRemotePath(`${dir ? `${dir}/` : ""}${name}`);
}

function displayDir(dir: string) {
  return dir || "/";
}

function dedupeStrings(values: string[]) {
  return [...new Set(values.filter(Boolean))];
}

function maskNitradoUsernameInPath(path: string, username: string | null) {
  if (!username) return path;
  const escaped = escapeRegExp(username);
  return path.replace(new RegExp(`(/?games/)${escaped}(/(?:noftp|ftproot))`, "gi"), "$1{gameserver-username}$2");
}

function pathUsesNitradoUsername(path: string, username: string) {
  const escaped = escapeRegExp(username);
  return new RegExp(`/?games/${escaped}/(?:noftp|ftproot)`, "i").test(path);
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function withInternalAdmPath<T extends AdmLogDetection>(detection: T, internalPath: string | null): T {
  if (internalPath) {
    Object.defineProperty(detection, "internalAdmPath", {
      value: internalPath,
      enumerable: false,
      configurable: false,
      writable: false,
    });
  }
  return detection;
}
