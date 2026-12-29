"""Differential tests: the browser engine must match the Python reference."""
import json
from pathlib import Path
import random
import shutil
import subprocess
import unittest

from phonology_engine import Engine


@unittest.skipUnless(shutil.which("node"), "Node.js is required for browser parity checks")
class BrowserParityTests(unittest.TestCase):
    def test_reference_parity(self):
        groups = {"V": ["a", "e", "i", "ɛ"], "X": ["ab", "a", "t͡ʃ"], "C": ["t", "p", "k"]}
        cases = [
            (["∅ > ə"], ["𐌀a", "", "a\n"]),
            (["a > b / _#"], ["a", "a\n", "aa"]),
            (["{X} > z / _b"], ["ab", "abb", "t͡ʃb"]),
            (["t͡ʃ > ʃ", "é > ɛ"], ["at͡ʃa", "e\u0301"]),
            ([". > !", "[ > x", "] > y", "+ > z", "∅ > a / #_#"], ["[a]+", "a.b", ""]),
            (["∅ > ə / k_t", "a > ∅ / _#", "p > b / {V}_{V}"], ["ktkt", "apa", "pap"]),
        ]
        rng = random.Random(617)
        candidates = [
            "a > e", "e > i", "t > d / {V}_{V}", "a > ∅ / _#",
            "∅ > ə / #_", "∅ > ʔ / _#", "{X} > z", "a > b / _a",
            "p > b / #_", "k > ɡ / {V}_{V}", "{V} > ə / {C}_",
            "t͡ʃ > ʃ", "∅ > ə / k_t",
        ]
        for _ in range(70):
            rules = rng.sample(candidates, rng.randint(1, 6))
            words = ["".join(rng.choices(["a", "e", "i", "p", "k", "t", "t͡ʃ", "ʔ", "𐌀"], k=rng.randint(0, 12))) for _ in range(14)]
            cases.append((rules, words))
        payload = []
        expected = []
        for rules, words in cases:
            text = "\n".join(rules)
            engine = Engine.from_text(text, groups)
            payload.append({"text": text, "groups": groups, "words": words})
            expected.append({
                "results": engine.apply_many(words),
                "traces": [[{"rule": str(s.rule), "before": s.before, "after": s.after}
                            for s in engine.trace(word)] for word in words],
            })
        script = """
const fs = require('node:fs');
const {Engine} = require('./docs/engine.js');
const cases = JSON.parse(fs.readFileSync(0, 'utf8'));
console.log(JSON.stringify(cases.map(({text, groups, words}) => {
    const e = Engine.fromText(text, groups);
    return {results: e.applyMany(words), traces: words.map(word => e.trace(word))};
})));
"""
        root = Path(__file__).resolve().parents[1]
        result = subprocess.run(["node", "-e", script], cwd=root, input=json.dumps(payload),
                                text=True, capture_output=True, check=True, timeout=30)
        actual = json.loads(result.stdout)
        self.assertEqual(actual, expected)
