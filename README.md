# Phonology Engine

A small, extensible Python engine and browser workbench for applying ordered phonological sound changes to
Unicode word lists. Designed for historical linguists, language learners, educators,
and constructed-language creators who want reproducible transformations and
intermediate forms.

## Browser workbench

No installation required. Open [docs/index.html](docs/index.html) from a local
copy of the repository in a modern browser, or use the
[public workbench](https://kt64rk8z74-creator.github.io/phonology-engine/).
Choose Words, Generate, Rules, Phoneme classes, Results, or Derivation to work in one view
at a time. Open IPA symbols or Rule syntax above the editor for reference.

The workbench supports:

- Single-line word forms pasted or imported from a UTF-8 text file.
- Random word generation from phoneme classes and phonotactic patterns (e.g. `CV` or `{C}{V}{C}`).
- Ordered sound-change rules and named phoneme classes (e.g. `V = a e i o u`).
- IPA symbol insertion, searchable results, and a step-by-step derivation.
- Copying transformed forms and exporting a UTF-8 CSV file.
- A responsive layout and local draft recovery on the same device.

In Generate, define the sound inventories under Phoneme classes, then enter one
pattern per line. Single uppercase class names can be written directly, as in
`CV`; longer class names use braces. Literal IPA symbols may be mixed into a
pattern. The generator returns unique word forms, up to the requested count, and
can replace the source word list. It generates possible forms rather than
reconstructing historical ancestor forms.

All transformations run locally in your browser. No word list is transmitted
to an external server. The browser version is tested against the Python reference
engine for consistency. Each run is limited to 5,000 words and 100 rules to keep
the interactive tool responsive.

## Python quick start

Requires Python 3.10 or newer. No third-party runtime dependencies.

From a local copy of this repository:

```sh
python -m pip install .
phonology --rules examples/changes.txt --classes examples/classes.json --input examples/words.txt
```

Example output (a fictional language, not a claim about any real language):

```text
ab
ad
aɡ
pad
kadaɡ
```

Use `--trace` to see every intermediate step, or pass individual forms as positional arguments.
Use `python -m phonology_engine` as an alternative to the installed command.

## Rule notation

| Notation | Meaning |
|---|---|
| `a > e` | Replace a with e in any position. |
| `k > ʃ / _i` | Change k only before i. |
| `t > d / n_` | Change t only after n. |
| `p > b / {V}_{V}` | Change p to b between members of the class V. |
| `k > x / #_` | Change k to x at the beginning of a word. |
| `a > ∅ / _#` | Delete final a. |
| `∅ > ə / k_t` | Insert ə between k and t. |
| `t͡ʃ > ʃ` | Replace a literal multi-character IPA sequence. |

Rules run in order. Each rule makes a left-to-right, nonoverlapping pass over its input
using the original form for context. Insertions are considered once per Unicode
code-point boundary, including word edges. A semicolon starts a comment.
Both `>` and `→` are accepted. In the browser, define classes with `V = a e i o u`.
For the Python CLI, define classes in a JSON file, e.g.
`{"V": ["a", "e", "i", "o", "u"]}`.

## Python API

```python
from phonology_engine import Engine

engine = Engine(
    ["p > b / {V}_{V}", "a > ∅ / _#"],
    classes={"V": ["a", "e", "i", "o", "u"]},
)

assert engine.apply("apa") == "ab"
assert engine.apply_many(["apa", "papa"]) == ["ab", "pab"]

for step in engine.trace("apa"):
    print(step.rule, step.before, step.after)
```

## Current limitations

This is an initial development release, not a full linguistic model.
Patterns are literal Unicode strings and named classes; input and output are
normalized to NFC. Segment boundaries, syllabification, stress, feature matrices,
variable binding, and morphophonological rules are not inferred. Combining marks
and affricates are not automatically treated as indivisible segments. Rules must
be authored by the user; the engine does not automatically reconstruct languages.

## Development

```sh
# From the repository root, test without installing:
PYTHONPATH=src python -m unittest discover -s tests -v
node --test tests/browser_engine.test.cjs
```

The Python suite automatically includes browser parity checks if Node.js is
available. To test real browser interactions, install Playwright in a development
environment and run the browser smoke test:

```sh
npm install --no-save --package-lock=false playwright@1.62.1
npx playwright install chromium
node tests/browser_ui.cjs
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to help.
Licensed under MIT; see [LICENSE](LICENSE).
