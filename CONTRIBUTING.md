# Contributing

Bug reports, new tests, documentation, and improvements to sound-change semantics
are welcome. Please use minimal, reproducible word forms and rules when reporting
an issue. If examples concern a real language, distinguish attested changes from
hypothetical ones and cite a source when appropriate.

1. Open an issue describing the intended behavior.
2. Make a focused patch, including a regression test for behavior changes.
3. Run `PYTHONPATH=src python -m unittest discover -s tests -v` and
   `node --test tests/browser_engine.test.cjs` for browser changes.
4. Submit a pull request explaining the behavior and test coverage.

Potential next steps:
- A segment tokenizer with explicit support for IPA combining marks and tie bars.
- Phonological feature classes and feature-changing replacements.
- CSV import/export with intermediate-form columns.
- Saved and shareable rule projects, plus a richer IPA inventory picker.
- Published documentation and independently validated examples.

Please avoid uploading proprietary dictionaries or datasets without permission.
