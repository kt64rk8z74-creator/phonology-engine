import io
import json
from pathlib import Path
import tempfile
import unittest
from contextlib import redirect_stdout
from phonology_engine import Engine, Rule, RuleError
from phonology_engine.cli import main


class EngineTests(unittest.TestCase):
    def test_order(self):
        self.assertEqual(Engine(["a > e", "e > i"]).apply("kana"), "kini")

    def test_deletion(self):
        self.assertEqual(Engine(["a > ∅ / _#"]).apply("pata"), "pat")

    def test_initial(self):
        self.assertEqual(Engine(["k > x / #_"]).apply("kak"), "xak")

    def test_class_context(self):
        e = Engine(["p > b / {V}_{V}"], {"V": ["a", "i"]})
        self.assertEqual(e.apply_many(["apa", "api", "pa", "ap"]), ["aba", "abi", "pa", "ap"])

    def test_target_class(self):
        self.assertEqual(Engine(["{V} > ə"], {"V": ["a", "i"]}).apply("pita"), "pətə")

    def test_multichar_target(self):
        self.assertEqual(Engine(["t͡ʃ > ʃ"]).apply("at͡ʃa"), "aʃa")

    def test_insertion(self):
        self.assertEqual(Engine(["∅ > ə / k_t"]).apply("ktkt"), "kətkət")

    def test_unconditional_insertion(self):
        self.assertEqual(Engine(["∅ > ə"]).apply("ab"), "əaəbə")

    def test_empty_word_insertion(self):
        self.assertEqual(Engine(["∅ > a / #_#"]).apply(""), "a")

    def test_nonoverlap(self):
        self.assertEqual(Engine(["aa > b"]).apply("aaaaa"), "bba")

    def test_parallel_within_rule(self):
        self.assertEqual(Engine(["a > b / _a"]).apply("aaa"), "bba")

    def test_longer_target_backtracks_to_shorter(self):
        e = Engine(["{X} > z / _b"], {"X": ["ab", "a"]})
        self.assertEqual(e.apply("ab"), "zb")

    def test_unicode_normalization(self):
        self.assertEqual(Engine(["é > ɛ"]).apply("e\u0301"), "ɛ")

    def test_trace(self):
        steps = Engine(["a > e", "k > g"]).trace("ka")
        self.assertEqual([(s.before, s.after) for s in steps], [("ka", "ke"), ("ke", "ge")])

    def test_comment_and_arrow(self):
        self.assertEqual(Engine.from_text("; test\na → e ; comment").apply("a"), "e")

    def test_invalid(self):
        for rule in ["a e", "a > ", "a > b / a", "a > b / _{Missing}", "# > a",
                     "a > b / _#a", "a > {V}", "a∅ > b"]:
            with self.subTest(rule=rule), self.assertRaises(RuleError):
                Engine([rule])

    def test_class_validation(self):
        for members in [[], [""], "ae", [1]]:
            with self.subTest(members=members), self.assertRaises(RuleError):
                Engine(["a > e"], {"V": members})

    def test_word_boundaries(self):
        self.assertEqual(Engine(["a > b / #_#"]).apply_many(["a", "aa"]), ["b", "aa"])

    def test_cli(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)
            (p / "rules.txt").write_text("p > b / {V}_{V}", encoding="utf-8")
            (p / "classes.json").write_text(json.dumps({"V": ["a"]}), encoding="utf-8")
            out = io.StringIO()
            with redirect_stdout(out):
                status = main(["-r", str(p/"rules.txt"), "-c", str(p/"classes.json"), "apa"])
            self.assertEqual(status, 0)
            self.assertEqual(out.getvalue(), "aba\n")


if __name__ == "__main__":
    unittest.main()
