(function () {
  "use strict";
  const {Engine, RuleError, parseClasses, splitLines} = window.PhonologyEngine;
  const el = id => document.getElementById(id);
  const wordsInput = el("words"), rulesInput = el("rules"), classesInput = el("classes");
  const pageSize = 40, maxWords = 5000, maxRules = 100, maxLength = 4096;
  const example = {
    words: "apa\nata\naka\npata\nkataka\nipa\noki\nɛta\npat\nkanta",
    rules: "; Intervocalic voicing\np > b / {V}_{V}\nt > d / {V}_{V}\nk > ɡ / {V}_{V}\n; Final vowel loss\na > ∅ / _#",
    classes: "V = a e i o u ɛ ɔ ə\nC = p t k b d ɡ m n s"
  };
  const storageKey = "phonology-engine-draft-v1";
  let engine = null, rows = [], filtered = [], selected = null, page = 0;
  let running = false, version = 0, resultVersion = -1;
  let lastEditor = wordsInput;
  let activeView = "words";
  const formatNumber = n => n.toLocaleString();
  const form = value => value === "" ? "∅" : value;
  const getWords = value => splitLines(value).map(line => line.trim()).filter(Boolean);
  const countRules = value => splitLines(value).filter(line => line.split(";", 1)[0].trim()).length;
  const element = (tag, className, content) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  };
  const showError = message => {
    el("error").hidden = !message;
    el("error").textContent = message || "";
  };

  const viewNames = ["words", "rules", "results"];
  const viewButtons = Array.from(document.querySelectorAll("[data-view]"));
  function showView(name) {
    activeView = name;
    viewNames.forEach(view => { el(view + "-view").hidden = view !== name; });
    viewButtons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.view === name)));
    if (name === "words" || name === "rules") {
      lastEditor = name === "words" ? wordsInput : rulesInput;
      el("picker-target").textContent = "Insert into " + inputNames[lastEditor.id] + ".";
    }
  }
  viewButtons.forEach(button => button.addEventListener("click", () => showView(button.dataset.view)));

  const tools = ["ipa", "syntax"];
  tools.forEach(name => {
    el(name + "-toggle").addEventListener("click", () => {
      const open = el(name + "-tool").hidden;
      tools.forEach(tool => {
        const visible = tool === name && open;
        el(tool + "-tool").hidden = !visible;
        el(tool + "-toggle").setAttribute("aria-expanded", String(visible));
      });
    });
  });

  function updateCounts() {
    const words = getWords(wordsInput.value).length, rules = countRules(rulesInput.value);
    el("word-count").textContent = formatNumber(words) + (words === 1 ? " word" : " words");
    el("rule-count").textContent = formatNumber(rules) + (rules === 1 ? " rule" : " rules");
  }

  function saveDraft() {
    try { localStorage.setItem(storageKey, JSON.stringify({
      words: wordsInput.value, rules: rulesInput.value, classes: classesInput.value
    })); } catch (_) { /* Browser storage may be disabled. */ }
  }

  function handleEdit() {
    version++;
    updateCounts();
    saveDraft();
    showError("");
    if (!running && resultVersion !== version) {
      el("summary").textContent = "Inputs changed. Apply rules to update results.";
      el("copy").disabled = true;
      el("export").disabled = true;
    }
  }

  function setDraft(draft) {
    wordsInput.value = draft.words;
    rulesInput.value = draft.rules;
    classesInput.value = draft.classes;
    handleEdit();
  }

  function loadDraft() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey));
      if (saved && ["words", "rules", "classes"].every(key => typeof saved[key] === "string")) {
        setDraft(saved);
        return;
      }
    } catch (_) { /* Use the example if storage is unavailable. */ }
    setDraft(example);
  }

  function renderTable() {
    const body = el("result-body");
    const start = page * pageSize, shown = filtered.slice(start, start + pageSize);
    const fragment = document.createDocumentFragment();
    for (const row of shown) {
      const tr = element("tr", row.id === selected ? "selected" : "");
      const original = element("td", "form", form(row.original));
      const result = element("td", "form final", form(row.result));
      const changes = element("td", "change-count", formatNumber(row.changes));
      const selectCell = element("td", "trace-cell");
      const button = element("button", "trace-select", "›");
      button.type = "button";
      button.setAttribute("aria-label", "Inspect derivation of " + form(row.original));
      button.setAttribute("aria-pressed", String(row.id === selected));
      button.addEventListener("click", () => selectWord(row.id, true));
      selectCell.append(button);
      tr.append(original, result, changes, selectCell);
      fragment.append(tr);
    }
    body.replaceChildren(fragment);
    el("empty").hidden = shown.length > 0;
    el("empty").textContent = rows.length ? "No matching word forms." : "No results yet.";
    el("page-label").textContent = filtered.length
      ? formatNumber(start + 1) + "–" + formatNumber(start + shown.length) + " of " + formatNumber(filtered.length)
      : "0 results";
    el("prev").disabled = page === 0;
    el("next").disabled = start + pageSize >= filtered.length;
  }

  function renderTrace() {
    const container = el("trace");
    container.replaceChildren();
    const row = selected === null ? null : rows[selected];
    if (!row || !engine) {
      el("trace-description").textContent = "Choose a result to inspect each rule.";
      return;
    }
    const steps = engine.trace(row.original, {maxLength});
    el("trace-description").textContent = formatNumber(row.changes) + " of " + formatNumber(steps.length) + " rules changed this form.";
    const start = element("div", "trace-start");
    start.append(element("span", "", "Original"), element("strong", "", form(row.original)));
    const list = element("ol", "trace-list");
    steps.forEach(step => {
      const changed = step.before !== step.after;
      const li = element("li", "trace-step " + (changed ? "changed" : "unchanged"));
      li.append(element("span", "trace-rule", step.rule), element("span", "trace-form", changed
        ? form(step.before) + " → " + form(step.after)
        : form(step.after) + " (unchanged)"));
      list.append(li);
    });
    const end = element("div", "trace-end");
    end.append(element("span", "", "Final form"), element("strong", "", form(row.result)));
    container.append(start, list, end);
  }

  function selectWord(id, focusTrace = false) {
    selected = id;
    renderTable();
    renderTrace();
    if (focusTrace) {
      el("trace-options").open = true;
      const summary = el("trace-options").querySelector("summary");
      summary.focus({preventScroll: true});
      summary.scrollIntoView({block: "nearest", behavior: "auto"});
    }
  }

  function filterResults(reset = true) {
    const q = el("search").value.trim().normalize("NFC").toLowerCase();
    filtered = rows.filter(row => {
      if (el("changed-only").checked && row.original.normalize("NFC") === row.result) return false;
      return !q || row.original.normalize("NFC").toLowerCase().includes(q) || row.result.toLowerCase().includes(q);
    });
    if (reset) page = 0;
    if (!filtered.some(row => row.id === selected)) {
      selected = filtered.length ? filtered[0].id : null;
      renderTrace();
    }
    renderTable();
  }

  async function run({scrollResults = false} = {}) {
    if (running) return;
    showError("");
    const sourceWords = getWords(wordsInput.value);
    const rulesText = rulesInput.value, classesText = classesInput.value;
    const thisVersion = version;
    try {
      if (!sourceWords.length) throw new RuleError("Enter at least one source word.");
      if (sourceWords.length > maxWords) throw new RuleError("Use no more than " + formatNumber(maxWords) + " words per run.");
      if (sourceWords.some(word => Array.from(word).length > 256)) throw new RuleError("Source words may contain at most 256 Unicode characters.");
      if (rulesText.length > 15000 || classesText.length > 15000) throw new RuleError("Rules and classes must each be shorter than 15,000 characters.");
      const candidate = Engine.fromText(rulesText, parseClasses(classesText));
      if (candidate.rules.length > maxRules) throw new RuleError("Use no more than " + maxRules + " rules per run.");
      if (candidate.rules.some(rule => [rule.source, rule.left, rule.right].some(pattern => pattern.length > 256))) {
        throw new RuleError("Each source or context pattern must be 256 characters or fewer.");
      }
      running = true;
      el("run").disabled = true;
      el("run").textContent = "Applying…";
      el("copy").disabled = true;
      el("export").disabled = true;
      el("summary").textContent = "Applying rules…";
      const nextRows = [];
      // Yield between batches so large lexicons don't monopolize the interface.
      for (let i = 0; i < sourceWords.length; i++) {
        const original = sourceWords[i];
        const steps = candidate.trace(original, {maxLength});
        const result = steps.length ? steps[steps.length - 1].after : original.normalize("NFC");
        nextRows.push({id: i, original, result, changes: steps.filter(step => step.before !== step.after).length});
        if ((i + 1) % 50 === 0) {
          el("summary").textContent = "Applying rules · " + formatNumber(i + 1) + " / " + formatNumber(sourceWords.length);
          await new Promise(resolve => setTimeout(resolve, 0));
        }
      }
      engine = candidate;
      rows = nextRows;
      selected = null;
      resultVersion = thisVersion;
      const changed = rows.filter(row => row.original.normalize("NFC") !== row.result).length;
      el("summary").textContent = resultVersion === version
        ? formatNumber(rows.length) + " words · " + formatNumber(changed) + " changed · " + formatNumber(candidate.rules.length) + " rules"
        : "Inputs changed during the run. Apply rules again.";
      el("copy").disabled = resultVersion !== version;
      el("export").disabled = resultVersion !== version;
      filterResults();
      renderTrace();
      if (scrollResults) {
        showView("results");
        el("trace-options").open = false;
        el("workbench").scrollIntoView({block: "start", behavior: "auto"});
      }
    } catch (error) {
      showError(error instanceof RuleError ? error.message : "Unable to apply rules: " + error.message);
      el("summary").textContent = "Correct the input and apply rules again.";
      el("copy").disabled = true;
      el("export").disabled = true;
    } finally {
      running = false;
      el("run").disabled = false;
      el("run").textContent = "Apply rules";
    }
  }

  function csvCell(text) {
    // Guard spreadsheet applications against treating user-provided forms as formulas.
    if (/^[=+\-@\t\r\n]/u.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  }

  function exportCSV() {
    const lines = ["Original,Result,Changed rules", ...rows.map(row =>
      [row.original, row.result, String(row.changes)].map(csvCell).join(","))];
    const blob = new Blob(["\uFEFF", lines.join("\r\n"), "\r\n"], {type: "text/csv;charset=utf-8"});
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url; link.download = "phonology-results.csv";
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function copyResults() {
    const text = rows.map(row => row.result).join("\n");
    let copied = false;
    try { await navigator.clipboard.writeText(text); copied = true; } catch (_) {
      const field = element("textarea", "visually-hidden");
      field.value = text;
      document.body.append(field); field.select();
      try { copied = document.execCommand("copy"); } catch (_) { /* Clipboard may be denied. */ }
      field.remove();
    }
    if (copied) {
      el("copy").textContent = "Copied";
      setTimeout(() => { el("copy").textContent = "Copy"; }, 1500);
    } else showError("Clipboard access was denied. You can export CSV instead.");
  }

  const inputNames = {words: "source lexicon", rules: "sound-change rules", classes: "phoneme classes"};
  function insertSymbol(editor, symbol) {
    const view = editor === wordsInput ? "words" : "rules";
    if (activeView !== view) showView(view);
    if (editor === classesInput) el("class-options").open = true;
    editor.setRangeText(symbol, editor.selectionStart, editor.selectionEnd, "end");
    handleEdit(); editor.focus();
  }
  [wordsInput, rulesInput, classesInput].forEach(input => {
    input.addEventListener("input", handleEdit);
    input.addEventListener("focus", () => {
      lastEditor = input;
      el("picker-target").textContent = "Insert into " + inputNames[input.id] + ".";
    });
  });
  // IPA chart consonants (pulmonic and other pulmonic articulations), vowels,
  // and existing modifiers. Group by the nearest Latin letter, not by IPA feature.
  const ipaSymbols = Array.from([
    "aɑɐɒæ",
    "bʙβ",
    "cçɕ",
    "dɖð",
    "eəɘɛɜɞ",
    "fɸ",
    "ɡɢɣɤ",
    "hħɦɥʜɧ",
    "iɨɪ",
    "jɟʝ",
    "k",
    "lɬɭɮʟ",
    "mɱɯɰ",
    "nɲɳŋɴ",
    "oøɵɔœɶ",
    "p",
    "q",
    "rɹɻɾɽɺʀʁ",
    "sʂʃ",
    "tʈθ",
    "uʉʊ",
    "vʋⱱʌ",
    "wʍ",
    "xχ",
    "yʏʎ",
    "zʐʑʒ",
    "ʔʕʡʢ"
  ].join("")).concat(["ʰ", "ˈ", "ˌ", "ː", "̃", "̥", "͡"]);
  ipaSymbols.forEach(symbol => {
    const button = element("button", "", /^\p{Mark}$/u.test(symbol) ? "◌" + symbol : symbol);
    button.type = "button";
    button.setAttribute("aria-label", "Insert IPA " + button.textContent);
    button.addEventListener("click", () => insertSymbol(lastEditor, symbol));
    el("ipa-picker").append(button);
  });
  el("clear-words").addEventListener("click", () => { wordsInput.value = ""; handleEdit(); wordsInput.focus(); });
  el("clear-rules").addEventListener("click", () => { rulesInput.value = ""; handleEdit(); rulesInput.focus(); });
  el("example").addEventListener("click", () => { if (!running) { setDraft(example); showView("words"); run(); } });
  el("run").addEventListener("click", () => run({scrollResults: true}));
  el("import-button").addEventListener("click", () => el("import-file").click());
  document.addEventListener("keydown", event => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); run({scrollResults: true}); }
  });
  document.querySelectorAll("[data-symbol]").forEach(button => button.addEventListener("click", () => {
    insertSymbol(rulesInput, button.dataset.symbol);
  }));
  el("import-file").addEventListener("change", async event => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error("Choose a text file smaller than 2 MB.");
      wordsInput.value = (await file.text()).replace(/^\uFEFF/, "");
      handleEdit();
    } catch (error) { showError(error.message); }
    finally { event.target.value = ""; }
  });
  el("search").addEventListener("input", () => filterResults());
  el("changed-only").addEventListener("change", () => filterResults());
  el("prev").addEventListener("click", () => { if (page > 0) { page--; renderTable(); } });
  el("next").addEventListener("click", () => {
    if ((page + 1) * pageSize < filtered.length) { page++; renderTable(); }
  });
  el("copy").addEventListener("click", copyResults);
  el("export").addEventListener("click", exportCSV);

  showView("words");
  loadDraft();
  if (getWords(wordsInput.value).length) run();
  else { filterResults(); renderTrace(); }
}());

