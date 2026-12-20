// Synthetic local response for the verifier integration test. Never calls Cloudflare.
const index = process.argv.indexOf("--command");
const sql = index >= 0 ? process.argv[index + 1] : "";
const scenario = process.env.DZN_SYNTHETIC_SCENARIO || "";
const now = new Date().toISOString();
const retired = { id: "retired", nitrado_service_id: "17428528", linked_status: scenario.endsWith("suspended") ? "suspended" : scenario.includes("legacy-live") ? "live" : "inactive", lifecycle_status: "legacy_offline",
  public_slug: "pandora-dayz", listing_visibility: "public", subscription_status: "active" };
const active = { id: "active", nitrado_service_id: "18765761", display_name: "Active fixture", lifecycle_status: "active_live",
  subscription_status: "active", metadata_last_checked_at: now, player_count_last_checked_at: now,
  player_count_status: "fresh", last_successful_status_check_at: now, last_worker_selected_at: now,
  last_selection_reason: "fixture", latest_adm_file: "fixture.ADM", last_processed_file: "fixture.ADM" };
let rows;
if (/FROM linked_servers\s+LEFT JOIN server_subscriptions/i.test(sql)) {
  rows = [...(scenario.endsWith("missing-retirement") ? [] : [retired]), ...(scenario.endsWith("missing-active") ? [] : [active])];
  if (scenario.endsWith("ambiguous")) rows.push({ ...retired, id: "duplicate" });
} else if (/FROM adm_sync_file_state/i.test(sql)) {
  rows = [{ linked_server_id: "active", source_service_id: "18765761", adm_file: "fixture.ADM", status: "processed",
    line_count: 1, imported_line_count: 1, cursor_line: 1, last_read_at: now }];
} else if (/FROM adm_import_jobs/i.test(sql)) {
  rows = [];
} else if (/FROM adm_live_source_state/i.test(sql)) {
  rows = [{ service_id: "18765761", source_name: "gameserver_details_log_files_noftp_download", works: 1, preferred: 1, last_tested_at: now }];
} else if (/FROM adm_worker_heartbeat/i.test(sql)) {
  rows = [{ updated_at: now, last_status: "healthy" }];
} else {
  process.exit(2);
}
process.stdout.write(JSON.stringify([{ success: true, results: rows }]));
