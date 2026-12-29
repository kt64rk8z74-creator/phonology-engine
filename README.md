# Phonology Engine

A small, extensible Python engine for applying ordered phonological sound changes to
Unicode word lists. Designed for historical linguists, language learners, educators,
and constructed-language creators who want reproducible transformations and
intermediate forms.

## Getting started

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
| `p > b / {V}_{V}` | Change p to b between members of the class V. |
| `k > x / #_` | Change k to x at the beginning of a word. |
| `a > ∅ / _#` | Delete final a. |
| `∅ > ə / k_t` | Insert ə between k and t. |
| `t͡ʃ > ʃ` | Replace a literal multi-character IPA sequence. |

Rules run in order. Each rule makes a left-to-right, nonoverlapping pass over its input
using the original form for context. Insertions are considered once per Unicode
code-point boundary, including word edges. A semicolon starts a comment.
Both `>` and `→` are accepted. Define classes in a JSON file, e.g.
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
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to help.
Licensed under MIT; see [LICENSE](LICENSE).
