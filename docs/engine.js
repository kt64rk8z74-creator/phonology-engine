/* Browser implementation of phonology_engine's literal sound-change semantics.
 * Exports an identical API for browser scripts and Node parity tests.
 */
(function (root, makeEngine) {
  "use strict";
  const api = makeEngine();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.PhonologyEngine = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  class RuleError extends Error {
    constructor(message) { super(message); this.name = "RuleError"; }
  }

  const nfc = value => value.normalize("NFC");
  const splitLines = text => text.split(/\r\n|[\n\r\v\f\u001c-\u001e\u0085\u2028\u2029]/u);
  const escape = literal => literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const endAnchor = "(?![\\s\\S])"; // Exact end, including after any trailing newline.
  const codePointLength = value => Array.from(value).length;
  const literal = value => {
    if (value === "∅") return "";
    if (value.includes("∅")) throw new RuleError("∅ must stand alone");
    return nfc(value);
  };

  function parseRule(line) {
    line = line.replaceAll("→", ">");
    const slash = line.indexOf("/");
    const change = slash === -1 ? line : line.slice(0, slash);
    const sides = change.split(">");
    if (sides.length !== 2) throw new RuleError("Expected one > in rule");
    const [source, replacement] = sides.map(part => part.trim());
    if (!source || !replacement) throw new RuleError("Use ∅ for an empty source or replacement");
    let left = "", right = "";
    if (slash !== -1) {
      const context = line.slice(slash + 1).split("_");
      if (context.length !== 2) throw new RuleError("A context must contain exactly one _");
      [left, right] = context.map(part => part.trim());
    }
    const description = source + " > " + replacement + ((left || right) ? " / " + left + "_" + right : "");
    return {source, replacement, left, right, description};
  }

  function validateClasses(groups) {
    if (groups === null || typeof groups !== "object" || Array.isArray(groups)) {
      throw new RuleError("Classes must be an object mapping names to arrays");
    }
    const classes = Object.create(null);
    for (const [name, members] of Object.entries(groups)) {
      if (!/^[A-Za-z][A-Za-z0-9]*$/.test(name)) throw new RuleError("Invalid class name: " + name);
      if (!Array.isArray(members) || !members.every(member => typeof member === "string")) {
        throw new RuleError("Class " + name + " must be a list of strings");
      }
      const normalized = [...new Set(members.map(nfc))];
      if (!normalized.length || normalized.some(member => !member || member === "∅")) {
        throw new RuleError("Class " + name + " requires nonempty members");
      }
      classes[name] = normalized.sort((a, b) => codePointLength(b) - codePointLength(a));
    }
    return classes;
  }

  function parseClasses(text) {
    const classes = Object.create(null);
    splitLines(text).forEach((raw, index) => {
      const line = raw.split(";", 1)[0].trim();
      if (!line) return;
      const pos = line.indexOf("=");
      if (pos === -1) throw new RuleError("Classes line " + (index + 1) + ": expected name = members");
      const name = line.slice(0, pos).trim();
      const members = line.slice(pos + 1).trim();
      if (!/^[A-Za-z][A-Za-z0-9]*$/.test(name)) throw new RuleError("Classes line " + (index + 1) + ": invalid class name");
      if (Object.hasOwn(classes, name)) throw new RuleError("Classes line " + (index + 1) + ": duplicate class " + name);
      classes[name] = members ? members.split(/\s+/u) : [];
    });
    validateClasses(classes);
    return classes;
  }

  function pattern(value, classes, position) {
    value = literal(value);
    const parts = [];
    let i = 0;
    while (i < value.length) {
      const char = String.fromCodePoint(value.codePointAt(i));
      if (char === "{") {
        const end = value.indexOf("}", i + 1);
        if (end === -1) throw new RuleError("Unclosed class in " + value);
        const name = value.slice(i + 1, end);
        if (!Object.hasOwn(classes, name)) throw new RuleError("Unknown class: " + name);
        parts.push("(?:" + classes[name].map(escape).join("|") + ")");
        i = end + 1;
        continue;
      }
      if (char === "}") throw new RuleError("Unmatched }");
      if (char === "#") {
        if (position === "left" && i === 0) parts.push("^");
        else if (position === "right" && i === value.length - 1) parts.push(endAnchor);
        else throw new RuleError("# is only allowed at the outer edge of a context");
      } else if ("_/>".includes(char)) throw new RuleError("Reserved character in pattern: " + char);
      else parts.push(escape(char));
      i += char.length;
    }
    return parts.join("");
  }

  function compile(rule, classes) {
    const source = pattern(rule.source, classes, "source");
    const left = pattern(rule.left, classes, "left");
    const right = pattern(rule.right, classes, "right");
    const replacement = literal(rule.replacement);
    if (/[{}#_/>]/u.test(replacement)) throw new RuleError("Replacement must be literal text or ∅");
    return {
      rule,
      target: new RegExp("(" + source + ")(?=" + right + ")", "uy"),
      left: new RegExp("(?:" + left + ")" + endAnchor, "u"),
      replacement
    };
  }

  function applyRule(word, compiled, maxLength = Infinity) {
    const output = [];
    let outputLength = 0;
    const append = text => {
      outputLength += text.length;
      if (outputLength > maxLength) throw new RuleError("A result exceeded the maximum word length");
      output.push(text);
    };
    let i = 0;
    while (i <= word.length) {
      compiled.target.lastIndex = i;
      const match = compiled.target.exec(word);
      if (match && compiled.left.test(word.slice(0, i))) {
        append(compiled.replacement);
        if (match[1].length > 0) {
          i += match[1].length;
          continue;
        }
      }
      if (i === word.length) break;
      const char = String.fromCodePoint(word.codePointAt(i));
      append(char);
      i += char.length;
    }
    return nfc(output.join(""));
  }

  class Engine {
    constructor(rules, groups = {}) {
      const classes = validateClasses(groups);
      this.rules = rules.map(rule => typeof rule === "string" ? parseRule(rule) : rule);
      this.compiled = this.rules.map(rule => compile(rule, classes));
    }

    static fromText(text, groups = {}) {
      const classes = validateClasses(groups);
      const rules = [];
      const compiled = [];
      splitLines(text).forEach((raw, index) => {
        const line = raw.split(";", 1)[0].trim();
        if (!line) return;
        try {
          const rule = parseRule(line);
          rules.push(rule);
          compiled.push(compile(rule, classes));
        } catch (error) {
          if (error instanceof RuleError) throw new RuleError("Rule line " + (index + 1) + ": " + error.message);
          throw error;
        }
      });
      const engine = Object.create(Engine.prototype);
      engine.rules = rules;
      engine.compiled = compiled;
      return engine;
    }

    apply(word, {maxLength = Infinity} = {}) {
      word = nfc(word);
      for (const rule of this.compiled) word = applyRule(word, rule, maxLength);
      return word;
    }

    trace(word, {maxLength = Infinity} = {}) {
      word = nfc(word);
      const steps = [];
      for (const compiled of this.compiled) {
        const after = applyRule(word, compiled, maxLength);
        steps.push({rule: compiled.rule.description, before: word, after});
        word = after;
      }
      return steps;
    }

    applyMany(words) { return words.map(word => this.apply(word)); }
  }
  return {Engine, RuleError, parseClasses, parseRule, splitLines};
}));
