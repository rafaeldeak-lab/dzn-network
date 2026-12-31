import copy
import importlib.util
import pathlib
import tomllib
import unittest

spec = importlib.util.spec_from_file_location("guard", pathlib.Path(__file__).with_name("verify-preview-bindings.py"))
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


class PreviewGuardTest(unittest.TestCase):
    def setUp(self):
        self.main = tomllib.loads(pathlib.Path("wrangler.toml").read_text(encoding="utf-8"))
        self.sandbox = tomllib.loads(pathlib.Path("wrangler.checkout-sandbox.toml").read_text(encoding="utf-8"))

    def test_approved(self):
        guard.verify(self.main, self.sandbox)

    def test_root_requires_regular_configs_and_rejects_alternate_wrangler_formats(self):
        entries = {"truncated": False, "tree": [{"path": name, "type": "blob", "mode": "100644"}
                   for name in ("wrangler.toml", "wrangler.checkout-sandbox.toml")]}
        guard.check_root_entries(entries)
        for alternate in ("wrangler.json", "wrangler.jsonc"):
            with self.subTest(alternate=alternate), self.assertRaises(ValueError):
                guard.check_root_entries({"truncated": False, "tree": entries["tree"] +
                                          [{"path": alternate, "type": "blob", "mode": "100644"}]})
        with self.assertRaises(ValueError):
            guard.check_root_entries({"truncated": False, "tree":
                                      [dict(entries["tree"][0], mode="120000"), entries["tree"][1]]})
        with self.assertRaises(ValueError):
            guard.check_root_entries({"truncated": False, "tree": entries["tree"][:1]})

    def test_incomplete_or_malformed_root_listing_rejected(self):
        for entries in ({}, {"truncated": True, "tree": []},
                        {"truncated": False, "tree": [{"path": "nested/x", "type": "blob"}]},
                        {"truncated": False, "tree": [{}] * 1000}):
            with self.subTest(entries_type=type(entries)), self.assertRaises(ValueError):
                guard.check_root_entries(entries)

    def test_production_in_preview_rejected(self):
        self.main["d1_databases"][0]["database_id"] = guard.PRODUCTION
        with self.assertRaises(ValueError):
            guard.verify(self.main, self.sandbox)

    def test_added_preview_override_rejected(self):
        self.main["env"]["preview"] = copy.deepcopy(self.main["env"]["production"])
        with self.assertRaises(ValueError):
            guard.verify(self.main, self.sandbox)

    def test_sandbox_preview_cannot_share_sandbox_production(self):
        self.sandbox["env"]["preview"]["d1_databases"][0]["database_id"] = guard.SANDBOX
        with self.assertRaises(ValueError):
            guard.verify(self.main, self.sandbox)

    def test_mock_and_extra_bindings_rejected(self):
        self.main["vars"]["MOCK_AUTH"] = "1"
        with self.assertRaises(ValueError):
            guard.verify(self.main, self.sandbox)
        self.main["vars"]["MOCK_AUTH"] = "false"
        self.main["d1_databases"].append({"binding": "OTHER", "database_id": guard.PRODUCTION})
        with self.assertRaises(ValueError):
            guard.verify(self.main, self.sandbox)

    def test_remote_development_cannot_point_to_production(self):
        self.main["d1_databases"][0]["preview_database_id"] = guard.PRODUCTION
        with self.assertRaises(ValueError):
            guard.verify(self.main, self.sandbox)
        self.main["d1_databases"][0]["preview_database_id"] = guard.SANDBOX_PREVIEW
        with self.assertRaises(ValueError):
            guard.verify(self.main, self.sandbox)

    def test_unapproved_environment_and_unsafe_bindings_rejected(self):
        self.main["env"]["unreviewed"] = {"d1_databases": [{"binding": "DB", "database_id": guard.PRODUCTION}]}
        with self.assertRaises(ValueError):
            guard.verify(self.main, self.sandbox)
        del self.main["env"]["unreviewed"]
        self.main["unsafe"] = {"bindings": [{"name": "DB", "type": "d1", "id": guard.PRODUCTION}]}
        with self.assertRaises(ValueError):
            guard.verify(self.main, self.sandbox)

    def test_additional_service_binding_rejected(self):
        self.main["services"] = [{"binding": "PROD", "service": "production-service"}]
        with self.assertRaises(ValueError):
            guard.verify(self.main, self.sandbox)

    def test_preview_service_binding_rejected(self):
        self.sandbox["env"]["preview"]["services"] = [{"binding": "PROD", "service": "production-service"}]
        with self.assertRaises(ValueError):
            guard.verify(self.main, self.sandbox)


if __name__ == "__main__":
    unittest.main()
