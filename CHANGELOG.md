# Changelog

## 0.1.0 — Initial release

First public release of Phonology Engine.

### Features

- Apply ordered phonological sound-change rules to Unicode word lists.
- Define reusable phoneme classes and use IPA symbols in rules.
- Generate word forms from phonotactic patterns, including optional segments and syllable boundaries.
- Inspect step-by-step derivations and intermediate forms.
- Validate rules and phoneme classes before running transformations.
- Import and export word lists, projects, inventories, and rule sets.
- Use the browser workbench without installation; transformations run locally in the browser.
- Use the Python package and `phonology` command-line interface (Python 3.10+).

### Project

- MIT-licensed.
- Includes Python and browser implementations with automated tests.
- Contributions, bug reports, documentation improvements, and regression tests are welcome.

### Known limitations

- The engine does not infer syllabification, stress, or phonological features.
- Combining marks and affricates are not automatically treated as indivisible segments.
- Sound-change rules must be supplied by the user; automatic historical reconstruction is not provided.
