(function () {
  "use strict";
  const {Engine, RuleError, parseClasses, splitLines, generateWords} = window.PhonologyEngine;
  const el = id => document.getElementById(id);
  const wordsInput = el("words"), rulesInput = el("rules"), classesInput = el("classes");
  const patternsInput = el("patterns"), generationCount = el("generation-count");
  const minSyllables = el("min-syllables"), maxSyllables = el("max-syllables");
  const pageSize = 40, maxWords = 5000, maxRules = 100, maxLength = 4096;
  const example = {
    words: "pa\nti\npat\napa\nata\naka\npata\nkataka\npataka\nipa\noki\nɛta\nkanta",
    rules: "; Intervocalic voicing\np > b / {V}_{V}\nt > d / {V}_{V}\nk > ɡ / {V}_{V}\n; Final vowel loss\n{V} > ∅ / {C}{V}{C}_#",
    classes: "V = a e i o u ɛ ɔ ə\nC = p t k b d ɡ m n s"
  };
  const themeKey = "phonology-engine-theme-v1";
  const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
  const themeButton = el("theme-toggle");
  let themePreference;
  function readThemePreference() {
    try {
      const saved = localStorage.getItem(themeKey);
      return saved === "light" || saved === "dark" ? saved : null;
    } catch (_) { return null; }
  }
  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    const next = theme === "dark" ? "Light mode" : "Dark mode";
    themeButton.textContent = next;
    themeButton.setAttribute("aria-label", "Switch to " + next.toLowerCase());
  }
  function followThemePreference() {
    applyTheme(themePreference || (systemTheme.matches ? "dark" : "light"));
  }
  themePreference = readThemePreference();
  followThemePreference();
  themeButton.addEventListener("click", () => {
    themePreference = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    applyTheme(themePreference);
    try { localStorage.setItem(themeKey, themePreference); } catch (_) {}
  });
  systemTheme.addEventListener("change", followThemePreference);
  window.addEventListener("storage", event => {
    if (event.key === themeKey || event.key === null) {
      themePreference = readThemePreference();
      followThemePreference();
    }
  });

  const storageKey = "phonology-engine-draft-v1";
  const libraryKey = "phonology-engine-library-v1";
  const libraryTypes = {
    inventories: {editor: classesInput, view: "classes", label: "inventory", plural: "inventories"},
    rules: {editor: rulesInput, view: "rules", label: "rule set", plural: "rule sets"}
  };
  let engine = null, rows = [], filtered = [], selected = null, page = 0;
  let running = false, version = 0, resultVersion = -1;
  let lastEditor = wordsInput;
  let activeView = "words";
  const undoStack = [], redoStack = [];
  const draftFields = {words: wordsInput, rules: rulesInput, classes: classesInput, patterns: patternsInput, generationCount, minSyllables, maxSyllables};
  let historyCurrent = null, historyGroup = null;
  const historyLimit = 50, historyBudget = 8 * 1024 * 1024;
  const formatNumber = n => n.toLocaleString();
  const form = value => value === "" ? "∅" : value;
  const getWords = value => splitLines(value).map(line => line.trim()).filter(Boolean);
  const ruleTemplate = "source → outcome / left_right";
  const ruleBody = line => line.split(";", 1)[0].trim();
  const isRuleTemplate = line => ruleBody(line) === ruleTemplate;
  const countRules = value => splitLines(value).filter(line => ruleBody(line) && !isRuleTemplate(line)).length;
  // Preserve original line numbers when ignoring an unedited template.
  const ruleTextForRun = value => splitLines(value).map(line => isRuleTemplate(line) ? "" : line).join("\n");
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

  const viewNames = ["words", "generate", "rules", "classes", "results", "derivation", "library"];
  const viewButtons = Array.from(document.querySelectorAll("[data-view]"));
  function showView(name) {
    const previous = activeView;
    if (name !== previous) historyGroup = null;
    activeView = name;
    viewNames.forEach(view => { el(view + "-view").hidden = view !== name; });
    viewButtons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.view === name)));
    el("run").hidden = name === "generate" || name === "library";
    if (name === "library") {
      if (previous === "classes") el("library-type").value = "inventories";
      if (previous === "rules") el("library-type").value = "rules";
      showError("");
      el("library-status").textContent = "";
      renderLibrary();
    }
    const editor = {words: wordsInput, rules: rulesInput, classes: classesInput, generate: patternsInput}[name];
    if (editor) {
      lastEditor = editor;
      el("picker-target").textContent = "Insert into " + inputNames[editor.id] + ".";
    }
  }
  viewButtons.forEach(button => button.addEventListener("click", () => showView(button.dataset.view)));

  const tools = ["ipa", "syntax", "project"];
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

  function captureDraft() {
    return Object.fromEntries(Object.entries(draftFields).map(([key, input]) => [key, input.value]));
  }

  function updateHistoryButtons() {
    el("undo").disabled = undoStack.length === 0;
    el("redo").disabled = redoStack.length === 0;
  }

  function pushHistory(stack, draft) {
    stack.push(draft);
    let size = stack.reduce((total, item) =>
      total + Object.values(item).reduce((n, value) => n + value.length, 0), 0);
    while (stack.length > 1 && (stack.length > historyLimit || size > historyBudget)) {
      const removed = stack.shift();
      size -= Object.values(removed).reduce((total, value) => total + value.length, 0);
    }
  }

  function recordDraftChange(event) {
    const next = captureDraft();
    if (historyCurrent && Object.keys(draftFields).every(key => historyCurrent[key] === next[key])) return;
    const type = event && event.type === "input" ? event.inputType : "";
    const groupable = ["insertText", "insertCompositionText", "deleteContentBackward", "deleteContentForward"].includes(type);
    const now = Date.now();
    const sameGroup = groupable && historyGroup && historyGroup.target === event.target &&
      historyGroup.type === type && now - historyGroup.time < 700;
    if (historyCurrent && !sameGroup) pushHistory(undoStack, historyCurrent);
    redoStack.length = 0;
    historyCurrent = next;
    historyGroup = groupable ? {target: event.target, type, time: now} : null;
    updateHistoryButtons();
  }

  function assignDraft(draft) {
    for (const [key, input] of Object.entries(draftFields)) {
      if (typeof draft[key] === "string") input.value = draft[key];
    }
  }

  function restoreHistory(from, to) {
    if (!from.length) return;
    pushHistory(to, captureDraft());
    assignDraft(from.pop());
    historyCurrent = captureDraft();
    historyGroup = null;
    updateHistoryButtons();
    el("generated-panel").hidden = true;
    markDraftEdited();
  }

  function saveDraft() {
    try { localStorage.setItem(storageKey, JSON.stringify(captureDraft())); }
    catch (_) { /* Browser storage may be disabled. */ }
  }

  function handleEdit(event) {
    recordDraftChange(event);
    markDraftEdited();
  }

  function markDraftEdited() {
    version++;
    updateCounts();
    saveDraft();
    clearValidation();
    showError("");
    if (!running && resultVersion !== version) {
      el("summary").textContent = rows.length ? "Outdated" : "No results";
      el("trace-stale").hidden = !rows.length;
      el("copy").disabled = true;
      el("export").disabled = true;
      el("export-txt").disabled = true;
    }
  }

  function setDraft(draft) {
    assignDraft(draft);
    handleEdit();
  }
  el("undo").addEventListener("click", () => restoreHistory(undoStack, redoStack));
  el("redo").addEventListener("click", () => restoreHistory(redoStack, undoStack));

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

  function downloadText(filename, text, mime = "text/plain;charset=utf-8") {
    const url = URL.createObjectURL(new Blob([text], {type: mime}));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const projectFormat = "phonology-engine-project";
  el("project-export").addEventListener("click", () => {
    const file = {format: projectFormat, version: 1, ...captureDraft()};
    downloadText("phonology-project.json", JSON.stringify(file, null, 2) + "\n", "application/json;charset=utf-8");
  });
  el("project-import").addEventListener("click", () => el("project-file").click());
  el("project-file").addEventListener("change", async event => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      if (file.size > 12 * 1024 * 1024) throw new Error("Choose a project file smaller than 12 MB.");
      let project;
      try { project = JSON.parse((await file.text()).replace(/^\uFEFF/, "")); }
      catch (_) { throw new Error("This is not a valid project JSON file."); }
      if (!project || project.format !== projectFormat || project.version !== 1 ||
          !Object.keys(draftFields).every(key => typeof project[key] === "string")) {
        throw new Error("Unsupported or incomplete Phonology Engine project.");
      }
      if (project.words.length > 2 * 1024 * 1024 ||
          ["rules", "classes", "patterns"].some(key => project[key].length > 15000) ||
          project.generationCount.length > 12) {
        throw new Error("The project exceeds the editor size limits.");
      }
      if (!window.confirm("Replace the current project with this file?")) return;
      setDraft(project);
      el("generated-panel").hidden = true;
      showView("words");
    } catch (error) { showError(error.message); }
    finally { event.target.value = ""; }
  });

  function clearValidation() {
    for (const input of [rulesInput, classesInput]) {
      input.removeAttribute("aria-invalid");
      input.removeAttribute("aria-describedby");
    }
    el("rule-validation").hidden = true;
    el("rule-validation").textContent = "";
  }

  function highlightInvalidLine(error) {
    const match = /^(Rule|Classes) line (\d+):/u.exec(error.message);
    if (!match) return;
    const input = match[1] === "Rule" ? rulesInput : classesInput;
    const number = Number(match[2]);
    let start = 0, line = 1, end = input.value.length;
    for (const separator of input.value.matchAll(/\r\n|[\n\r\v\f\u001c-\u001e\u0085\u2028\u2029]/gu)) {
      if (line === number) { end = separator.index; break; }
      start = separator.index + separator[0].length;
      line++;
    }
    showView(input === rulesInput ? "rules" : "classes");
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", "error");
    input.focus();
    input.setSelectionRange(start, end);
    input.scrollIntoView({block: "nearest"});
  }

  function compileRules(rulesText, classesText) {
    if (rulesText.length > 15000 || classesText.length > 15000) {
      throw new RuleError("Rules and classes must each be shorter than 15,000 characters.");
    }
    const lineNumbers = splitLines(rulesText).map((line, index) =>
      ruleBody(line) && !isRuleTemplate(line) ? index + 1 : null).filter(number => number !== null);
    if (lineNumbers.length > maxRules) throw new RuleError("Rule line " + lineNumbers[maxRules] + ": use no more than " + maxRules + " rules per run.");
    const candidate = Engine.fromText(ruleTextForRun(rulesText), parseClasses(classesText));
    candidate.rules.forEach((rule, index) => {
      if ([rule.source, rule.left, rule.right].some(pattern => pattern.length > 256)) {
        throw new RuleError("Rule line " + lineNumbers[index] + ": each source or context pattern must be 256 characters or fewer.");
      }
    });
    return candidate;
  }

  function validateCurrentRules() {
    clearValidation();
    showError("");
    try {
      const candidate = compileRules(rulesInput.value, classesInput.value);
      el("rule-validation").textContent = candidate.rules.length ? "Valid" : "No rules";
      el("rule-validation").hidden = false;
    } catch (error) {
      showError(error.message);
      highlightInvalidLine(error);
    }
  }
  el("validate-rules").addEventListener("click", validateCurrentRules);

  function readLibrary() {
    const raw = localStorage.getItem(libraryKey);
    if (raw === null) return {inventories: [], rules: []};
    const saved = JSON.parse(raw);
    if (!saved || !Object.keys(libraryTypes).every(type => Array.isArray(saved[type]) &&
        saved[type].every(item => item && typeof item.name === "string" && typeof item.text === "string"))) {
      throw new Error("Invalid saved library data.");
    }
    return saved;
  }

  function renderLibrary() {
    const type = el("library-type").value;
    const kind = libraryTypes[type];
    const list = el("library-list");
    list.replaceChildren();
    el("library-empty").textContent = "No saved " + kind.plural + ".";
    el("library-empty").hidden = false;
    let saved;
    try { saved = readLibrary()[type]; }
    catch (_) {
      el("library-empty").hidden = true;
      showError("Unable to read the local library. Check your browser storage settings.");
      return;
    }
    for (const item of saved) {
      const row = element("li", "library-row");
      const name = element("span", "library-item-name", item.name);
      const actions = element("div", "library-item-actions");
      const button = (label, action) => {
        const control = element("button", "text-button", label);
        control.type = "button";
        control.setAttribute("aria-label", label + " " + item.name);
        control.addEventListener("click", action);
        return control;
      };
      actions.append(
        button("Load", () => {
          if (kind.editor.value.trim() && kind.editor.value !== item.text &&
              !window.confirm("Replace the current " + kind.label + " with " + item.name + "?")) return;
          kind.editor.value = item.text;
          handleEdit();
          showView(kind.view);
          kind.editor.focus();
        }),
        button("Download .txt", () => downloadLibraryItem(item)),
        button("Delete", () => deleteLibraryItem(type, item.name))
      );
      row.append(name, actions);
      list.append(row);
    }
    el("library-empty").hidden = saved.length !== 0;
  }

  function saveLibraryItem(type, name, content) {
    name = name.trim();
    showError("");
    el("library-status").textContent = "";
    if (!name || name.length > 100) {
      showError("Enter a name of 1–100 characters.");
      el("library-name").focus();
      return;
    }
    if (!content.trim() || (type === "rules" && !countRules(content))) {
      showError("There is no " + libraryTypes[type].label + " to save.");
      return;
    }
    if (content.length > 15000) {
      showError("Library items must be at most 15,000 characters.");
      return;
    }
    try {
      const saved = readLibrary();
      const entries = saved[type];
      const existing = entries.findIndex(item => item.name === name);
      if (existing !== -1 && entries[existing].text !== content &&
          !window.confirm("Replace the saved item " + name + "?")) return;
      const item = {name, text: content};
      if (existing === -1) entries.push(item);
      else entries[existing] = item;
      localStorage.setItem(libraryKey, JSON.stringify(saved));
    } catch (_) {
      showError("Unable to save. Browser storage may be full or disabled.");
      return;
    }
    el("library-name").value = "";
    el("library-status").textContent = "Saved " + name + ".";
    renderLibrary();
  }

  function deleteLibraryItem(type, name) {
    if (!window.confirm("Delete the saved item " + name + "?")) return;
    showError("");
    try {
      const saved = readLibrary();
      saved[type] = saved[type].filter(item => item.name !== name);
      localStorage.setItem(libraryKey, JSON.stringify(saved));
    } catch (_) {
      showError("Unable to delete the item from browser storage.");
      return;
    }
    el("library-status").textContent = "Deleted " + name + ".";
    renderLibrary();
  }

  function downloadLibraryItem(item) {
    const blob = new Blob([item.text], {type: "text/plain;charset=utf-8"});
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const filename = Array.from(item.name).map(char =>
      char.codePointAt(0) < 32 || '<>:"/\\|?*'.includes(char) ? "_" : char).join("").replace(/[. ]+$/, "");
    link.href = url;
    link.download = (filename || "phonology") + ".txt";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  el("library-type").addEventListener("change", () => {
    el("library-name").value = "";
    el("library-status").textContent = "";
    showError("");
    renderLibrary();
  });
  el("library-form").addEventListener("submit", event => {
    event.preventDefault();
    const type = el("library-type").value;
    saveLibraryItem(type, el("library-name").value, libraryTypes[type].editor.value);
  });
  el("library-import").addEventListener("click", () => el("library-file").click());
  el("library-file").addEventListener("change", async event => {
    const file = event.target.files[0];
    if (!file) return;
    const type = el("library-type").value;
    const name = el("library-name").value.trim() || file.name.replace(/\.txt$/i, "");
    try {
      if (file.size > 60000) throw new Error("Choose a text file no larger than 60 KB.");
      saveLibraryItem(type, name, (await file.text()).replace(/^\uFEFF/, ""));
    } catch (error) { showError(error.message); }
    finally { event.target.value = ""; }
  });
  window.addEventListener("storage", event => {
    if (activeView === "library" && (event.key === libraryKey || event.key === null)) renderLibrary();
  });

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
      const button = element("button", "trace-select", "View");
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

  function updateTraceChoices() {
    const control = el("trace-word");
    const options = document.createDocumentFragment();
    if (!rows.length) {
      const option = element("option", "", "No results");
      option.value = "";
      options.append(option);
    }
    for (const row of rows) {
      const option = element("option", "", form(row.original) + " → " + form(row.result));
      option.value = String(row.id);
      options.append(option);
    }
    control.replaceChildren(options);
    control.disabled = !rows.length;
  }

  function renderTrace() {
    const container = el("trace");
    container.replaceChildren();
    el("trace-word").value = selected === null ? "" : String(selected);
    const row = selected === null ? null : rows[selected];
    if (!row || !engine) return;
    const steps = engine.trace(row.original, {maxLength});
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
      showView("derivation");
      el("trace-word").focus({preventScroll: true});
      el("workbench").scrollIntoView({block: "start", behavior: "auto"});
    }
  }

  function filterResults(reset = true) {
    const q = el("search").value.trim().normalize("NFC").toLowerCase();
    filtered = rows.filter(row => {
      if (el("changed-only").checked && row.original.normalize("NFC") === row.result) return false;
      return !q || row.original.normalize("NFC").toLowerCase().includes(q) || row.result.toLowerCase().includes(q);
    });
    if (reset) page = 0;
    if (!rows.some(row => row.id === selected)) {
      selected = rows.length ? rows[0].id : null;
      renderTrace();
    }
    renderTable();
  }

  async function run({scrollResults = false} = {}) {
    if (running) return;
    clearValidation();
    showError("");
    const sourceWords = getWords(wordsInput.value);
    const rulesText = rulesInput.value, classesText = classesInput.value;
    const thisVersion = version;
    try {
      if (!sourceWords.length) throw new RuleError("Enter at least one source word.");
      if (sourceWords.length > maxWords) throw new RuleError("Use no more than " + formatNumber(maxWords) + " words per run.");
      if (sourceWords.some(word => Array.from(word).length > 256)) throw new RuleError("Source words may contain at most 256 Unicode characters.");
      const candidate = compileRules(rulesText, classesText);
      running = true;
      el("run").disabled = true;
      el("run").textContent = "Applying…";
      el("copy").disabled = true;
      el("export").disabled = true;
      el("export-txt").disabled = true;
      el("summary").textContent = rows.length ? "Outdated" : "";
      el("trace-stale").hidden = !rows.length;
      const nextRows = [];
      // Yield between batches so large lexicons don't monopolize the interface.
      for (let i = 0; i < sourceWords.length; i++) {
        const original = sourceWords[i];
        const steps = candidate.trace(original, {maxLength});
        const result = steps.length ? steps[steps.length - 1].after : original.normalize("NFC");
        nextRows.push({id: i, original, result, changes: steps.filter(step => step.before !== step.after).length});
        if ((i + 1) % 50 === 0) {
          el("run").textContent = "Applying…";
          await new Promise(resolve => setTimeout(resolve, 0));
        }
      }
      engine = candidate;
      rows = nextRows;
      selected = null;
      updateTraceChoices();
      resultVersion = thisVersion;
      const changed = rows.filter(row => row.original.normalize("NFC") !== row.result).length;
      el("summary").textContent = resultVersion === version
        ? formatNumber(rows.length) + " words · " + formatNumber(changed) + " changed · " + formatNumber(candidate.rules.length) + " rules"
        : "Outdated";
      el("trace-stale").hidden = resultVersion === version;
      el("copy").disabled = resultVersion !== version;
      el("export").disabled = resultVersion !== version;
      el("export-txt").disabled = resultVersion !== version;
      filterResults();
      renderTrace();
      if (scrollResults) {
        showView("results");
        el("workbench").scrollIntoView({block: "start", behavior: "auto"});
      }
    } catch (error) {
      showError(error instanceof RuleError ? error.message : "Unable to apply rules: " + error.message);
      highlightInvalidLine(error);
      el("summary").textContent = rows.length ? "Outdated" : "No results";
      el("trace-stale").hidden = !rows.length;
      el("copy").disabled = true;
      el("export").disabled = true;
      el("export-txt").disabled = true;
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

  function exportTXT() {
    downloadText("phonology-results.txt", rows.map(row => row.result).join("\n") + "\n");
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

  const inputNames = {words: "source lexicon", rules: "sound-change rules", classes: "phoneme classes", patterns: "word patterns"};
  function insertSymbol(editor, symbol) {
    const view = editor === patternsInput ? "generate" : editor.id;
    if (activeView !== view) showView(view);
    editor.setRangeText(symbol, editor.selectionStart, editor.selectionEnd, "end");
    if (editor === patternsInput) { recordDraftChange(); saveDraft(); showError(""); }
    else handleEdit();
    editor.focus();
  }
  [wordsInput, rulesInput, classesInput, patternsInput].forEach(input => {
    input.addEventListener("input", input === patternsInput ? event => { recordDraftChange(event); saveDraft(); showError(""); } : handleEdit);
    input.addEventListener("blur", () => { historyGroup = null; });
    input.addEventListener("beforeinput", event => {
      if (!event.cancelable || !["historyUndo", "historyRedo"].includes(event.inputType)) return;
      event.preventDefault();
      if (event.inputType === "historyUndo") restoreHistory(undoStack, redoStack);
      else restoreHistory(redoStack, undoStack);
    });
    input.addEventListener("focus", () => {
      lastEditor = input;
      el("picker-target").textContent = "Insert into " + inputNames[input.id] + ".";
    });
  });
  rulesInput.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    const value = rulesInput.value, cursor = rulesInput.selectionEnd;
    const start = cursor === 0 ? 0 : value.lastIndexOf("\n", cursor - 1) + 1;
    const nextBreak = value.indexOf("\n", cursor);
    const end = nextBreak === -1 ? value.length : nextBreak;
    let templateStart;
    if (!value.slice(start, end).trim()) {
      rulesInput.setRangeText(ruleTemplate, start, end, "end");
      templateStart = start;
    } else {
      rulesInput.setRangeText("\n" + ruleTemplate, end, end, "end");
      templateStart = end + 1;
    }
    handleEdit();
    rulesInput.setSelectionRange(templateStart, templateStart + "source".length);
  });
  // The palette is rendered in HTML so the complete inventory is always visible.
  document.querySelectorAll("[data-ipa-symbol]").forEach(button => {
    button.addEventListener("click", () => insertSymbol(lastEditor, button.dataset.ipaSymbol));
  });
  el("clear-words").addEventListener("click", () => { wordsInput.value = ""; handleEdit(); wordsInput.focus(); });
  el("clear-rules").addEventListener("click", () => { rulesInput.value = ""; handleEdit(); rulesInput.focus(); });
  generationCount.addEventListener("input", event => { recordDraftChange(event); saveDraft(); showError(""); });
  generationCount.addEventListener("blur", () => { historyGroup = null; });
  el("generate-words").addEventListener("click", generate);
  el("use-generated").addEventListener("click", () => {
    wordsInput.value = el("generated-words").value;
    handleEdit();
    showView("words");
    wordsInput.focus();
  });
  function generate() {
    showError("");
    try {
      const count = Number(generationCount.value);
      if (patternsInput.value.length > 15000 || classesInput.value.length > 15000) throw new RuleError("Patterns and classes must each be shorter than 15,000 characters.");
      const words = generateWords(patternsInput.value, parseClasses(classesInput.value), count, {minSyllables: Number(minSyllables.value), maxSyllables: Number(maxSyllables.value)});
      el("generated-words").value = words.join("\n");
      el("generated-count").textContent = words.length === count
        ? formatNumber(words.length) + " words"
        : formatNumber(words.length) + " / " + formatNumber(count) + " words";
      el("generated-panel").hidden = false;
      el("use-generated").disabled = !words.length;
      saveDraft();
    } catch (error) {
      showError(error instanceof RuleError ? error.message : "Unable to generate words: " + error.message);
    }
  }
  el("example").addEventListener("click", () => { if (!running) { setDraft(example); showView("words"); run(); } });
  el("run").addEventListener("click", () => run({scrollResults: true}));
  el("import-button").addEventListener("click", () => el("import-file").click());
  document.addEventListener("keydown", event => {
    const shortcut = (event.ctrlKey || event.metaKey) && !event.altKey && !event.isComposing;
    const key = event.key.toLowerCase();
    if (shortcut && (key === "z" || key === "y")) {
      const target = event.target;
      if (target instanceof Element && (target.matches("input, textarea, select, [contenteditable]")) &&
          !Object.values(draftFields).includes(target)) return;
      event.preventDefault();
      if (key === "y" || event.shiftKey) restoreHistory(redoStack, undoStack);
      else restoreHistory(undoStack, redoStack);
      return;
    }
    if (activeView !== "library" && (event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      if (activeView === "generate") generate();
      else run({scrollResults: true});
    }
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
  el("trace-word").addEventListener("change", event => {
    if (event.target.value !== "") selectWord(Number(event.target.value));
  });
  el("search").addEventListener("input", () => filterResults());
  el("changed-only").addEventListener("change", () => filterResults());
  el("prev").addEventListener("click", () => { if (page > 0) { page--; renderTable(); } });
  el("next").addEventListener("click", () => {
    if ((page + 1) * pageSize < filtered.length) { page++; renderTable(); }
  });
  el("copy").addEventListener("click", copyResults);
  el("export").addEventListener("click", exportCSV);
  el("export-txt").addEventListener("click", exportTXT);

  showView("words");
  loadDraft();
  if (getWords(wordsInput.value).length) run();
  else { filterResults(); renderTrace(); }
}());

