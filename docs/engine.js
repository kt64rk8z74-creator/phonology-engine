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
      const values = members ? members.split(/\s+/u) : [];
      if (!values.length || values.includes("∅")) throw new RuleError("Classes line " + (index + 1) + ": Class " + name + " requires nonempty members");
      classes[name] = values;
    });
    validateClasses(classes);
    return classes;
  }

  function pattern(value, classes, position) {
    value = literal(value);
    function parse(i, nested = false) {
      const parts = [];
      while (i < value.length) {
        const char = String.fromCodePoint(value.codePointAt(i));
        if (char === ")") {
          if (!nested) throw new RuleError("Unmatched ) in pattern");
          return [parts.join(""), i + 1];
        }
        if (char === "(") {
          const [inner, next] = parse(i + 1, true);
          parts.push("(?:" + inner + ")?");
          i = next;
          continue;
        }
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
      if (nested) throw new RuleError("Unclosed optional group in pattern");
      return [parts.join(""), i];
    }
    return parse(0)[0];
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
  // Generate unique forms from inventories and explicit phonotactic templates.
  // A single uppercase letter refers to a class; use braces for longer names.
  function generateWords(text, groups, count, options = {}) {
    const random = options.random || Math.random;
    if (!Number.isInteger(count) || count < 1 || count > 5000) throw new RuleError("Word count must be between 1 and 5,000");
    const classes = validateClasses(groups);
    const templates = [];
    const lines = splitLines(text).map(line => line.split(";", 1)[0].trim()).filter(Boolean);
    if (!lines.length) throw new RuleError("Enter at least one pattern");
    if (lines.length > 100) throw new RuleError("Use no more than 100 patterns");
    const expandSlots = slots => {
      let forms = [""];
      for (const choices of slots) {
        const next = [];
        for (const prefix of forms) for (const choice of choices) next.push(prefix + choice);
        forms = next;
        if (forms.length > 20000) throw new RuleError("An optional group expands to too many forms");
      }
      return forms;
    };
    for (const line of lines) {
      if (codePointLength(line) > 256) throw new RuleError("A pattern exceeds 256 characters");
      const parseSequence = (start, nested = false) => {
        const slots = [];
        let i = start;
        while (i < line.length) {
          const char = String.fromCodePoint(line.codePointAt(i));
          if (char === ")") {
            if (!nested) throw new RuleError("Unmatched ) in pattern");
            return [slots, i + 1];
          }
          if (char === "(") {
            const [innerSlots, next] = parseSequence(i + 1, true);
            const optionalChoices = ["", ...expandSlots(innerSlots)];
            optionalChoices.optional = true;
            slots.push(optionalChoices);
            i = next;
            continue;
          }
          if (char === "{") {
            const end = line.indexOf("}", i + 1);
            if (end === -1) throw new RuleError("Unclosed class in pattern: " + line);
            const name = line.slice(i + 1, end);
            if (!Object.hasOwn(classes, name)) throw new RuleError("Unknown class: " + name);
            slots.push(classes[name]);
            i = end + 1;
            continue;
          }
          if (char === "}") throw new RuleError("Unmatched } in pattern");
          if (char === "∅") throw new RuleError("Use a shorter pattern instead of ∅");
          if (char === "." || /\s/u.test(char)) { i += char.length; continue; }
          if (/^[A-Z]$/u.test(char)) {
            if (!Object.hasOwn(classes, char)) throw new RuleError("Unknown class: " + char);
            slots.push(classes[char]);
          } else slots.push([char]);
          i += char.length;
        }
        if (nested) throw new RuleError("Unclosed optional group in pattern");
        return [slots, i];
      };
      const [slots] = parseSequence(0);
      if (!slots.length) continue;
      let weight = 1, maxLength = 0;
      for (const choices of slots) {
        weight = Math.min(Number.MAX_SAFE_INTEGER, weight * choices.length);
        maxLength += choices.reduce((longest, choice) => Math.max(longest, codePointLength(choice)), 0);
      }
      if (maxLength > 256) throw new RuleError("A generated word could exceed 256 characters");
      templates.push({slots, weight});
    }
    if (!templates.length) throw new RuleError("Enter at least one pattern");
    const total = templates.reduce((sum, template) => sum + template.weight, 0);
    const {minSyllables, maxSyllables} = options;
    if (minSyllables !== undefined || maxSyllables !== undefined) {
      const min = minSyllables ?? 1, max = maxSyllables ?? min;
      if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max > 8 || min > max) {
        throw new RuleError("Syllable range must be between 1 and 8, with minimum no greater than maximum");
      }
      const makeSyllable = template => {
        let optionalConsonantIndex = 0;
        return template.slots.map(slot => {
          if (slot.optional) {
            const probability = 0.6 / (3 ** optionalConsonantIndex);
            optionalConsonantIndex++;
            if (random() >= probability) return "";
            const choices = slot.slice(1);
            return choices[Math.floor(random() * choices.length)];
          }
          return slot[Math.floor(random() * slot.length)];
        }).join("");
      };
      const forms = new Set();
      const attempts = Math.min(500000, Math.max(3000, count * 100));
      for (let attempt = 0; attempt < attempts && forms.size < count; attempt++) {
        const syllableCount = min + Math.floor(random() * (max - min + 1));
        let word = "";
        for (let i = 0; i < syllableCount; i++) {
          const template = templates[Math.floor(random() * templates.length)];
          word += makeSyllable(template);
        }
        if (codePointLength(word) > 256) throw new RuleError("A generated word could exceed 256 characters");
        forms.add(nfc(word));
      }
      return Array.from(forms);
    }
    const forms = new Set();
    if (total <= 20000) {
      for (const {slots} of templates) {
        const visit = (index, prefix) => {
          if (index === slots.length) { forms.add(nfc(prefix)); return; }
          for (const choice of slots[index]) visit(index + 1, prefix + choice);
        };
        visit(0, "");
      }
      const result = Array.from(forms), size = Math.min(count, result.length);
      for (let i = 0; i < size; i++) {
        const pick = i + Math.floor(random() * (result.length - i));
        [result[i], result[pick]] = [result[pick], result[i]];
      }
      return result.slice(0, size);
    }
    const attempts = Math.min(300000, Math.max(1000, count * 60));
    for (let attempt = 0; attempt < attempts && forms.size < count; attempt++) {
      let pick = random() * total, template = templates[templates.length - 1];
      for (const candidate of templates) {
        pick -= candidate.weight;
        if (pick < 0) { template = candidate; break; }
      }
      const word = template.slots.map(slot => slot[Math.floor(random() * slot.length)]).join("");
      forms.add(nfc(word));
    }
    return Array.from(forms);
  }

  return {Engine, RuleError, parseClasses, parseRule, splitLines, generateWords};
}));
