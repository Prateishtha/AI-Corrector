import json
import random
import tempfile
import unittest
from pathlib import Path

import codeguard


class InterpreterTests(unittest.TestCase):
    def test_all_bundled_faults_are_detected_and_fixed_versions_pass(self):
        for demo_id, demo in codeguard.DEMOS.items():
            with self.subTest(demo=demo_id):
                caught = False
                fixed_passes = True
                for index in range(10):
                    args, _ = codeguard.generate_case(demo_id, index, 10, random.Random(1337))
                    expected = codeguard.oracle(demo_id, args)
                    broken = codeguard.invoke(demo["candidate"], demo_id, args)
                    correct = codeguard.invoke(demo["fix"], demo_id, args)
                    caught = caught or (not broken["ok"] or broken["value"] != expected)
                    fixed_passes = fixed_passes and correct["ok"] and codeguard.output_matches(demo_id, args, correct["value"], expected)
                self.assertTrue(caught, "demo mutation should be caught by its baseline suite")
                self.assertTrue(fixed_passes)

    def test_source_never_runs_imports_attributes_or_top_level_code(self):
        source = "import os\ndef count_positive(nums):\n    return 0"
        result = codeguard.invoke(source, "count-positive", [[1]])
        self.assertFalse(result["ok"])
        self.assertEqual(result["category"], "Unsupported syntax")

    def test_syntax_error_reports_parser_line_number(self):
        result = codeguard.invoke("def count_positive(nums):\n    return (", "count-positive", [[1]])
        self.assertEqual(result["category"], "Syntax error")
        self.assertEqual(result["line"], 2)

    def test_binary_search_accepts_any_valid_duplicate_match(self):
        demo = codeguard.DEMOS["binary-search"]
        args = [[2, 2, 2, 5], 2]
        expected = codeguard.oracle("binary-search", args)
        output = codeguard.invoke(demo["reference"], "binary-search", args)
        self.assertTrue(output["ok"])
        self.assertTrue(codeguard.output_matches("binary-search", args, output["value"], expected))
        self.assertIsNone(codeguard.classify_issue(output, "binary-search", demo["reference"], args, expected))

    def test_runtime_errors_and_infinite_loops_are_bounded(self):
        divide = "def count_positive(nums):\n    x = 1 // 0\n    return x"
        result = codeguard.invoke(divide, "count-positive", [[1]])
        self.assertEqual(result["category"], "Division by zero")
        loop = "def count_positive(nums):\n    while True:\n        pass\n    return 0"
        result = codeguard.invoke(loop, "count-positive", [[1]])
        self.assertEqual(result["category"], "Potential complexity problem")
        repeated = "def count_positive(nums):\n    return nums * 10000000"
        result = codeguard.invoke(repeated, "count-positive", [[1]])
        self.assertEqual(result["category"], "Potential complexity problem")

    def test_validation_is_reproducible_persisted_and_has_real_metrics(self):
        with tempfile.TemporaryDirectory() as directory:
            old_dir, old_db = codeguard.DATA_DIR, codeguard.DB_PATH
            codeguard.DATA_DIR = Path(directory)
            codeguard.DB_PATH = Path(directory) / "test.sqlite3"
            try:
                codeguard.init_db()
                payload = {
                    "demo_id": "count-positive", "project_id": "test-project",
                    "candidate": codeguard.DEMOS["count-positive"]["candidate"],
                    "reference": codeguard.DEMOS["count-positive"]["reference"],
                    "case_count": 10, "seed": 23,
                }
                first = codeguard.run_validation(payload)
                second = codeguard.run_validation(payload)
                self.assertEqual([row["args"] for row in first["results"]], [row["args"] for row in second["results"]])
                self.assertGreater(first["metrics"]["failed"], 0)
                self.assertLess(first["metrics"]["pass_rate"], 100)
                self.assertEqual(first["metrics"]["total"], 10)
                state = codeguard.state_data("test-project")
                self.assertTrue(state["dna"])
                self.assertEqual(state["sessions"][0]["id"], second["session_id"])
                other = dict(payload, project_id="other-project")
                codeguard.run_validation(other)
                other_state = codeguard.state_data("other-project")
                self.assertTrue(other_state["dna"])
                self.assertNotEqual(state["dna"][0]["fingerprint"], other_state["dna"][0]["fingerprint"])
                oldest = min(state["versions"], key=lambda version: version["id"])
                comparison = codeguard.compare_version({
                    "version_id": oldest["id"], "project_id": "test-project",
                    "candidate": codeguard.DEMOS["count-positive"]["fix"],
                })
                self.assertTrue(comparison["suite_reused"])
                self.assertGreater(comparison["improvements"], 0)
                backup = codeguard.backup_data()
                self.assertEqual(backup["format"], "codeguard-backup-v1")
                self.assertEqual(codeguard.restore_data(backup)["ok"], True)
                with codeguard.connect_db() as db:
                    self.assertTrue(json.loads(db.execute("SELECT result_json FROM sessions LIMIT 1").fetchone()[0]))
            finally:
                codeguard.DATA_DIR, codeguard.DB_PATH = old_dir, old_db

    def test_request_validation_and_restricted_case_sizes(self):
        with self.assertRaises(ValueError):
            codeguard.run_validation({"demo_id": "binary-search", "case_count": 11})
        args, tag = codeguard.generate_case("binary-search", 19, 100, random.Random(1))
        self.assertEqual(len(args[0]), 64)
        self.assertIn("stress", tag)
        with self.assertRaises(ValueError):
            codeguard.validate_args("binary-search", [[2, 1], 2])


if __name__ == "__main__":
    unittest.main()
