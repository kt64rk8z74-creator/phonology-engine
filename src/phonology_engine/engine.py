"""A literal-pattern sound change engine. Rules run in declaration order."""

from __future__ import annotations

from dataclasses import dataclass
import re
from typing import Iterable, Mapping
import unicodedata


class RuleError(ValueError):
    """An invalid sound change or unknown named class."""


def _nfc(value: str) -> str:
    return unicodedata.normalize("NFC", value)


def _literal(value: str) -> str:
    if value == "∅":
        return ""
    if "∅" in value:
        raise RuleError("∅ must stand alone")
    return _nfc(value)


@dataclass(frozen=True)
class Rule:
    source: str
    replacement: str
    left: str = ""
    right: str = ""

    @classmethod
    def parse(cls, line: str) -> Rule:
        line = line.replace("→", ">")
        change, sep, context = line.partition("/")
        if change.count(">") != 1:
            raise RuleError(f"Expected one > in rule: {line!r}")
        source, replacement = (part.strip() for part in change.split(">"))
        if not source or not replacement:
            raise RuleError("Use ∅ for an empty source or replacement")
        left = right = ""
        if sep:
            if context.count("_") != 1:
                raise RuleError("A context must contain exactly one _")
            left, right = (part.strip() for part in context.split("_"))
        return cls(source, replacement, left, right)

    def __str__(self) -> str:
        change = f"{self.source or '∅'} > {self.replacement or '∅'}"
        return f"{change} / {self.left}_{self.right}" if self.left or self.right else change


@dataclass(frozen=True)
class Step:
    rule: Rule
    before: str
    after: str


def _pattern(value: str, classes: Mapping[str, tuple[str, ...]], position: str) -> str:
    value = _literal(value)
    parts: list[str] = []
    i = 0
    while i < len(value):
        char = value[i]
        if char == "{":
            end = value.find("}", i + 1)
            if end == -1:
                raise RuleError(f"Unclosed class in {value!r}")
            name = value[i+1:end]
            if name not in classes:
                raise RuleError(f"Unknown class: {name!r}")
            alternatives = sorted(classes[name], key=len, reverse=True)
            parts.append("(?:" + "|".join(re.escape(x) for x in alternatives) + ")")
            i = end + 1
            continue
        if char == "}":
            raise RuleError("Unmatched }")
        if char == "#":
            if position == "left" and i == 0:
                parts.append(r"\A")
            elif position == "right" and i == len(value) - 1:
                parts.append(r"\Z")
            else:
                raise RuleError("# is only allowed at the outer edge of a context")
        elif char in "_/>":
            raise RuleError(f"Reserved character in pattern: {char!r}")
        else:
            parts.append(re.escape(char))
        i += 1
    return "".join(parts)


@dataclass(frozen=True)
class _CompiledRule:
    rule: Rule
    target: re.Pattern[str]
    left: re.Pattern[str]
    replacement: str

    def apply(self, word: str) -> str:
        # One left-to-right pass over the original form, not newly inserted output.
        out: list[str] = []
        i = 0
        while i <= len(word):
            # Match the target and right environment together so alternatives
            # can backtrack if a longer target fails the environment.
            match = self.target.match(word, i)
            if match is not None and self.left.search(word[:i]) is not None:
                out.append(self.replacement)
                end = match.end("target")
                if end > i:
                    i = end
                    continue
            if i == len(word):
                break
            out.append(word[i])
            i += 1
        return _nfc("".join(out))


class Engine:
    """Apply a sequence of rules with optional user-defined segment classes."""

    def __init__(
        self,
        rules: Iterable[Rule | str],
        classes: Mapping[str, Iterable[str]] | None = None,
    ) -> None:
        groups: dict[str, tuple[str, ...]] = {}
        for name, members in (classes or {}).items():
            if not re.fullmatch(r"[A-Za-z][A-Za-z0-9]*", name):
                raise RuleError(f"Invalid class name: {name!r}")
            if isinstance(members, str):
                raise RuleError(f"Class {name!r} must be a list of strings")
            items = tuple(members)
            if not all(isinstance(member, str) for member in items):
                raise RuleError(f"Class {name!r} must contain strings")
            values = tuple(dict.fromkeys(_nfc(member) for member in items))
            if not values or any(not member or member == "∅" for member in values):
                raise RuleError(f"Class {name!r} requires nonempty members")
            groups[name] = values
        self.rules = tuple(Rule.parse(rule) if isinstance(rule, str) else rule for rule in rules)
        compiled = []
        for rule in self.rules:
            source = _pattern(rule.source, groups, "source")
            left = _pattern(rule.left, groups, "left")
            right = _pattern(rule.right, groups, "right")
            replacement = _literal(rule.replacement)
            if any(char in replacement for char in "{}#_/>"):
                raise RuleError("Replacement must be literal text or ∅")
            compiled.append(_CompiledRule(
                rule, re.compile(f"(?P<target>{source})(?={right})"),
                re.compile(f"(?:{left})\\Z"), replacement
            ))
        self._compiled = tuple(compiled)

    @classmethod
    def from_text(cls, text: str, classes: Mapping[str, Iterable[str]] | None = None) -> Engine:
        """Load one rule per line; semicolons introduce comments."""
        rules = []
        for number, line in enumerate(text.splitlines(), 1):
            line = line.split(";", 1)[0].strip()
            if line:
                try:
                    rules.append(Rule.parse(line))
                except RuleError as error:
                    raise RuleError(f"Line {number}: {error}") from error
        return cls(rules, classes)

    def apply(self, word: str) -> str:
        """Return the final word form."""
        word = _nfc(word)
        for rule in self._compiled:
            word = rule.apply(word)
        return word

    def trace(self, word: str) -> tuple[Step, ...]:
        """Return each intermediate form, including unchanged steps."""
        word = _nfc(word)
        result = []
        for rule in self._compiled:
            after = rule.apply(word)
            result.append(Step(rule.rule, word, after))
            word = after
        return tuple(result)

    def apply_many(self, words: Iterable[str]) -> list[str]:
        """Transform each word independently."""
        return [self.apply(word) for word in words]
