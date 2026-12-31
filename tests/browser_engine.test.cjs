const {test} = require("node:test");
const assert = require("node:assert/strict");
const {Engine, RuleError, parseClasses, parseRule, generateWords} = require("../docs/engine.js");

test("classes, ordered contextual changes and trace", () => {
  const engine = Engine.fromText("; voice stops\np → b / {V}_{V}\na > ∅ / _#", parseClasses("V = a e i o u"));
  assert.deepEqual(engine.applyMany(["apa", "pata", "ipa"]), ["ab", "pat", "ib"]);
  assert.deepEqual(engine.trace("apa"), [
    {rule: "p > b / {V}_{V}", before: "apa", after: "aba"},
    {rule: "a > ∅ / _#", before: "aba", after: "ab"}
  ]);
});

test("named vowel class deletion works with ASCII and Unicode arrows", () => {
  const classes = parseClasses("V = a e i o u");
  const words = ["pata", "pate", "pati", "pat"];
  for (const arrow of [">", "→"]) {
    const engine = Engine.fromText("{V} " + arrow + " ∅ / _#", classes);
    assert.deepEqual(engine.applyMany(words), ["pat", "pat", "pat", "pat"]);
  }
  assert.equal(Engine.fromText("V → ∅ / _#", classes).apply("pata"), "pata");
});

test("exact boundaries, insertion and Unicode code points", () => {
  assert.equal(new Engine(["∅ > ə"]).apply("𐌀a"), "ə𐌀əaə");
  assert.equal(new Engine(["∅ > a / #_#"]).apply(""), "a");
  assert.equal(new Engine(["a > b / _#"]).apply("a\n"), "a\n");
  assert.equal(new Engine(["é > ɛ"]).apply("e\u0301"), "ɛ");
  assert.equal(new Engine(["t͡ʃ > ʃ"]).apply("at͡ʃa"), "aʃa");
});

test("rule matching uses the original word for each pass", () => {
  assert.equal(new Engine(["a > b / _a"]).apply("aaa"), "bba");
  assert.equal(new Engine(["{X} > z / _b"], {X: ["ab", "a"]}).apply("ab"), "zb");
  assert.equal(new Engine([". > !"]).apply("a.b"), "a!b");
  assert.equal(new Engine(["[ > x", "] > y", "+ > z"]).apply("[a]+"), "xayz");
});

test("optional parenthesized sequences work in rules and contexts", () => {
  assert.deepEqual(new Engine(["p(t) > b"]).applyMany(["pa", "pta", "pata"]), ["ba", "ba", "bata"]);
  const contextual = new Engine(["t > d / (s)_"]);
  assert.deepEqual(contextual.applyMany(["ta", "sta"]), ["da", "sda"]);
  assert.throws(() => new Engine(["p(t > b"]), /Unclosed optional group/);
});

test("generator supports optional sequences and multisyllabic patterns", () => {
  const groups = {C: ["p", "t"], V: ["a", "i"]};
  const optional = generateWords("C(C)V(C)", groups, 100);
  assert.equal(optional.length, 36);
  assert.ok(optional.includes("ppap"));
  const multisyllabic = generateWords("CV.CV", groups, 100);
  assert.equal(multisyllabic.length, 16);
  assert.ok(multisyllabic.every(word => word.length === 4));
});

test("invalid rules and classes report useful errors", () => {
  for (const rule of ["a e", "a > ", "a > b / a", "a > b / _{Missing}", "# > a",
    "a > b / _#a", "a > {V}", "a∅ > b"]) {
    assert.throws(() => Engine.fromText("; comment\n" + rule), /Rule line 2:/);
  }
  for (const text of ["V", "V = ", "V = a\nV = e", "1 = a"]) {
    assert.throws(() => parseClasses(text), RuleError);
  }
  assert.equal(parseRule("a → b").description, "a > b");
});

test("browser can limit pathological output expansion", () => {
  const engine = new Engine(Array(10).fill("a > aa"));
  assert.throws(() => engine.trace("a", {maxLength: 32}), /maximum word length/);
  assert.equal(engine.apply("a").length, 1024);
});

test("generator enumerates unique patterns and uses multi-character IPA segments", () => {
  const groups = {C: ["p", "t͡ʃ"], V: ["a", "i"], Long: ["aː"]};
  assert.deepEqual(new Set(generateWords("CV\n{C}{V}\n{Long}", groups, 20)), new Set(["pa", "pi", "t͡ʃa", "t͡ʃi", "aː"]));
  assert.equal(generateWords("CV", groups, 3).length, 3);
  assert.deepEqual(new Set(generateWords("ʃV", groups, 4)), new Set(["ʃa", "ʃi"]));
  for (const p of ["", "CX", "{Missing}", "{V", "V}"]) assert.throws(() => generateWords(p, groups, 2), RuleError);
  for (const count of [0, 1.5, 5001]) assert.throws(() => generateWords("CV", groups, count), RuleError);
});
test("generator samples larger spaces with no duplicate word forms", () => {
  let seed = 123456;
  const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
  const result = generateWords("CCCCCC", {C: ["p","t","k","b","d","ɡ","m","n","s","r"]}, 200, {random});
  assert.equal(result.length, 200);
  assert.equal(new Set(result).size, 200);
  assert.ok(result.every(word => /^[ptkbdɡmnsr]{6}$/u.test(word)));
});

test("generator composes syllable templates into configurable multisyllabic words", () => {
  const groups = {C: ["p", "t"], V: ["a", "i"]};
  let seed = 98765;
  const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
  const words = generateWords("CV", groups, 40, {minSyllables: 2, maxSyllables: 4, random});
  assert.equal(words.length, 40);
  assert.ok(words.every(word => word.length >= 4 && word.length <= 8 && word.length % 2 === 0));
  const optional = generateWords("C(C)V(C)", groups, 100, {minSyllables: 1, maxSyllables: 1, random});
  assert.ok(optional.some(word => word.length === 1));
  assert.ok(optional.some(word => word.length === 4));
  assert.throws(() => generateWords("CV", groups, 5, {minSyllables: 4, maxSyllables: 2}), /Syllable range/);
});
