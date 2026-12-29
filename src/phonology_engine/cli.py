"""Command-line entry point."""
import argparse
import json
from pathlib import Path
import sys
from .engine import Engine, RuleError


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Apply ordered phonological sound changes.")
    parser.add_argument("-r", "--rules", required=True, type=Path, help="UTF-8 rule file")
    parser.add_argument("-c", "--classes", type=Path, help="JSON file defining named classes")
    parser.add_argument("-i", "--input", type=Path, help="UTF-8 word list, one word per line")
    parser.add_argument("--trace", action="store_true", help="Show intermediate forms")
    parser.add_argument("words", nargs="*", help="Word forms; reads stdin when omitted")
    args = parser.parse_args(argv)
    try:
        if args.input and args.words:
            parser.error("Choose positional words or --input, not both")
        classes = json.loads(args.classes.read_text(encoding="utf-8")) if args.classes else {}
        if not isinstance(classes, dict) or any(not isinstance(v, list) for v in classes.values()):
            raise RuleError("Classes must be a JSON object mapping names to arrays")
        engine = Engine.from_text(args.rules.read_text(encoding="utf-8"), classes)
        words = args.words or (args.input.read_text(encoding="utf-8").splitlines()
                               if args.input else sys.stdin.read().splitlines())
        for word in words:
            if args.trace:
                print(word)
                for step in engine.trace(word):
                    print(f"  {step.rule}: {step.before} → {step.after}")
            else:
                print(engine.apply(word))
    except (OSError, UnicodeError, RuleError, json.JSONDecodeError) as error:
        parser.exit(2, f"phonology: {error}\n")
    return 0
