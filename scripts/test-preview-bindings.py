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
