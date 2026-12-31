"""Validate candidate configuration from a trusted base, without executing candidate code."""
import json
import sys
import tomllib

PRODUCTION = "37515c66-2787-49e4-8568-a461517e975e"
PREVIEW = "8fea27d9-cf90-4afc-bd23-bbf0b9d43ad2"
SANDBOX = "e8563ccb-7f30-4950-8137-6a7eb3a8cc3c"
SANDBOX_PREVIEW = "3159400b-a1fd-4ab1-b8f7-d727c3ffd044"


def check_root_entries(entries):
    # Wrangler selects JSON and JSONC before TOML when several are present.
    # Check the candidate's root as data, without executing any of its code.
    if not isinstance(entries, dict) or entries.get("truncated") is not False:
        raise ValueError("repository root listing is missing or incomplete")
    entries = entries.get("tree")
    if not isinstance(entries, list) or len(entries) >= 1000:
        raise ValueError("repository root listing is missing or incomplete")
    names = {}
    for entry in entries:
        if not isinstance(entry, dict):
            raise ValueError("invalid repository root entry")
        name, kind, mode = entry.get("path"), entry.get("type"), entry.get("mode")
        if not isinstance(name, str) or "/" in name or name in names:
            raise ValueError("invalid repository root entry")
        names[name] = (kind, mode)
    if any(name in names for name in ("wrangler.json", "wrangler.jsonc")):
        raise ValueError("alternate Wrangler configuration is not approved")
    if any(names.get(name) not in (("blob", "100644"), ("blob", "100755"))
           for name in ("wrangler.toml", "wrangler.checkout-sandbox.toml")):
        raise ValueError("expected regular Wrangler configuration files")


def check_bindings(config, expected):
    bindings = config.get("d1_databases")
    if not isinstance(bindings, list) or len(bindings) != 1:
        raise ValueError("exactly one D1 binding is required")
    db = bindings[0]
    if not isinstance(db, dict) or db.get("binding") != "DB" or db.get("database_id") != expected:
        raise ValueError("database binding is not the approved database")
    if set(db) - {"binding", "database_name", "database_id", "preview_database_id"}:
        raise ValueError("unapproved database binding configuration")
    approved_preview = SANDBOX_PREVIEW if expected in (SANDBOX, SANDBOX_PREVIEW) else PREVIEW
    if db.get("preview_database_id") not in (None, "DB", approved_preview):
        raise ValueError("remote development preview database is not isolated")


def check_mock(config):
    variables = config.get("vars")
    if not isinstance(variables, dict) or variables.get("MOCK_AUTH") != "false":
        raise ValueError("MOCK_AUTH must be explicitly disabled")


def verify(main, sandbox):
    if main.get("name") != "dzn-network" or sandbox.get("name") != "dzn-network-checkout-sandbox":
        raise ValueError("unexpected Pages project")
    for project in (main, sandbox):
        allowed_root = {"name", "compatibility_date", "pages_build_output_dir", "vars", "d1_databases", "env"}
        if set(project) - allowed_root:
            raise ValueError("unapproved project configuration")
        environments = project.get("env", {})
        if (not isinstance(environments, dict) or set(environments) - {"production", "preview"}
                or any(not isinstance(value, dict) for value in environments.values())):
            raise ValueError("unapproved environment")
        if "unsafe" in project or any("unsafe" in env for env in environments.values() if isinstance(env, dict)):
            raise ValueError("unsafe bindings are not allowed")
        if any(set(env) - {"vars", "d1_databases"} for env in environments.values()):
            raise ValueError("unapproved environment bindings")
    check_mock(main)
    check_bindings(main, PREVIEW)
    prod = main.get("env", {}).get("production", {})
    check_mock(prod)
    check_bindings(prod, PRODUCTION)
    # A branch may add an explicit preview override; it must remain isolated.
    preview = main.get("env", {}).get("preview")
    if preview is not None:
        check_mock(preview)
        check_bindings(preview, PREVIEW)
    check_mock(sandbox)
    check_bindings(sandbox, SANDBOX)
    sandbox_preview = sandbox.get("env", {}).get("preview", {})
    check_mock(sandbox_preview)
    check_bindings(sandbox_preview, SANDBOX_PREVIEW)
    if sandbox.get("env", {}).get("production") is not None:
        prod_sandbox = sandbox["env"]["production"]
        check_mock(prod_sandbox)
        check_bindings(prod_sandbox, SANDBOX)


def main():
    if len(sys.argv) != 4:
        raise ValueError("expected main and sandbox configuration paths and root listing")
    with open(sys.argv[3], encoding="utf-8") as f:
        check_root_entries(json.load(f))
    with open(sys.argv[1], "rb") as f:
        primary = tomllib.load(f)
    with open(sys.argv[2], "rb") as f:
        sandbox = tomllib.load(f)
    verify(primary, sandbox)
    print("Preview configuration matches the isolated database policy.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, TypeError, ValueError, tomllib.TOMLDecodeError):
        print("Preview configuration rejected.", file=sys.stderr)
        sys.exit(1)
