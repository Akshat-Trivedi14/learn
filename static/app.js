const $ = (s) => document.querySelector(s);
const LEVEL = { P1: "High", P2: "Medium", P3: "Low", Likely: "Likely" };
const FILTERS = ["All", "High", "Medium", "Low", "Likely", "Not learned"];
const state = { topics: [], questions: [], filter: "All", matches: null };
const cache = new Map();
const learned = new Set(loadLearned());

function loadLearned() {
  try { return JSON.parse(localStorage.getItem("learned") || "[]"); } catch { return []; }
}
function saveLearned() {
  try { localStorage.setItem("learned", JSON.stringify([...learned])); } catch { /* storage blocked */ }
}

async function api(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json();
}

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ---------- Text rendering ---------- */

// Code spans are swapped for placeholders so ** inside them stays literal
// while bold text may still contain code.
function inline(text) {
  const spans = [];
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, (_, code) => `\u0000${spans.push(code) - 1}\u0000`)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\u0000(\d+)\u0000/g, (_, n) => `<code>${spans[n]}</code>`);
}

const KEYWORDS = {
  python: "and|as|assert|async|await|break|class|continue|def|del|elif|else|except|False|finally|for|from|global|if|import|in|is|lambda|None|nonlocal|not|or|pass|raise|return|True|try|while|with|yield",
  sql: "SELECT|FROM|WHERE|JOIN|LEFT|INNER|ON|GROUP|ORDER|BY|HAVING|LIMIT|OFFSET|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|VIEW|MATERIALIZED|INDEX|PRIMARY|KEY|REFERENCES|UNIQUE|NOT|NULL|AND|OR|IN|EXISTS|AS|DISTINCT|UNION|ALL|OVER|PARTITION|CASE|WHEN|THEN|ELSE|END|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|TO|GRANT|REVOKE|WITH|DESC|IF|FOR|TRIGGER|FUNCTION|PROCEDURE|RETURN|RETURNS|LANGUAGE|CHECK|DEFAULT|TRUNCATE|DROP|CALL|ROLE|REFRESH",
};
function highlight(code, lang) {
  if (!KEYWORDS[lang]) return escapeHtml(code);
  const comment = lang === "sql" ? "--[^\\n]*" : "#[^\\n]*";
  const pattern = new RegExp(`(${comment})|("""[\\s\\S]*?"""|"(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*')|\\b(${KEYWORDS[lang]})\\b`, "g");
  let out = "", last = 0;
  for (const m of code.matchAll(pattern)) {
    out += escapeHtml(code.slice(last, m.index)) + `<span class="${m[1] ? "c" : m[2] ? "s" : "k"}">${escapeHtml(m[0])}</span>`;
    last = m.index + m[0].length;
  }
  return out + escapeHtml(code.slice(last));
}

// Renders the subset used in the answers: paragraphs, lists, code fences and "> " examples.
function markdown(src) {
  const out = [];
  let list = null, code = null, lang = "";
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const line of src.split("\n")) {
    if (line.startsWith("```")) {
      if (code === null) { closeList(); code = []; lang = line.slice(3).trim(); }
      else { out.push(`<pre tabindex="0"><code>${highlight(code.join("\n"), lang)}</code></pre>`); code = null; }
      continue;
    }
    if (code !== null) { code.push(line); continue; }
    const item = line.match(/^(-|\d+\.) (.*)/);
    if (item) {
      const tag = item[1] === "-" ? "ul" : "ol";
      if (list !== tag) {
        closeList();
        out.push(tag === "ol" ? `<ol start="${parseInt(item[1], 10)}">` : "<ul>");
        list = tag;
      }
      out.push(`<li>${inline(item[2])}</li>`);
      continue;
    }
    if (!line.trim()) continue; // blank lines between items keep one list
    closeList();
    out.push(line.startsWith("> ")
      ? `<div class="example"><h3>Example</h3><p>${inline(line.slice(2))}</p></div>`
      : `<p>${inline(line)}</p>`);
  }
  closeList();
  return out.join("");
}

/* ---------- Questions ---------- */

function sourcesHtml(a) {
  const link = (url, label) => /^https?:\/\//.test(url)
    ? `<li><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a></li>`
    : `<li>${escapeHtml(label)}</li>`;
  const items = a.cites.length
    ? a.cites.map((c) => link(c.url, [c.co, c.role, (c.date || "").slice(0, 7), c.src].filter(Boolean).join(" · ")))
    : a.basis.map((b) => link(b.url, b.label));
  const n = a.cites.length;
  const label = n ? `Where this was asked (${n})` : "Not candidate-reported: based on documentation";
  return `<details class="sources"><summary>${label}</summary><ul>${items.join("")}</ul></details>`;
}

function answerHtml(a) {
  const [, example = "", deeper = ""] = a.deep.match(/^((?:> .*\n+)?)([\s\S]*)$/);
  return `<h3>Definition</h3><p class="answer">${inline(a.definition)}</p>
    <h3>Say it in the interview</h3><p>${inline(a.spoken)}</p>
    <details class="stage"><summary><span class="more">Explain in detail</span><span class="less">Hide details</span></summary>
      ${markdown(example)}
      <h3>Explanation</h3>${markdown(a.explanation)}
      <h3>Going deeper</h3>${markdown(deeper)}
    </details>
    <div class="foot">${sourcesHtml(a)}<button class="learn"></button></div>`;
}

function syncLearned(card, q) {
  const done = learned.has(q.id);
  card.querySelector(".ok").textContent = done ? " · Learned" : "";
  const btn = card.querySelector(".learn");
  if (btn) {
    btn.textContent = done ? "Learned" : "Mark as learned";
    btn.setAttribute("aria-pressed", done);
  }
}

async function openCard(card, q) {
  const body = card.querySelector(".body");
  if (body.dataset.done || body.dataset.busy) return;
  body.dataset.busy = "1";
  body.innerHTML = '<p class="muted">Loading…</p>';
  try {
    if (!cache.has(q.id)) cache.set(q.id, await api(`/api/questions/${q.id}`));
    body.innerHTML = answerHtml(cache.get(q.id));
    body.dataset.done = "1";
    body.querySelector(".learn").addEventListener("click", () => {
      learned.has(q.id) ? learned.delete(q.id) : learned.add(q.id);
      saveLearned();
      syncLearned(card, q);
      renderSummary();
    });
    syncLearned(card, q);
  } catch (err) {
    body.innerHTML = `<p class="muted">Could not load the answer (${escapeHtml(err.message)}). Close and open to retry.</p>`;
  } finally {
    delete body.dataset.busy;
  }
}

function questionCard(q) {
  const card = document.createElement("details");
  card.className = "q";
  const level = LEVEL[q.priority];
  const meta = [`<span class="${level}">${level === "Likely" ? "Likely question" : `${level} priority`}</span>`];
  if (q.reports > 1) meta.push(`asked in ${q.reports} reports`);
  card.innerHTML = `<summary><span class="n">${q.id}</span><span class="title">${escapeHtml(q.question)}
    <span class="meta">${meta.join(" · ")}<span class="ok"></span></span></span></summary><div class="body"></div>`;
  card.addEventListener("toggle", () => { if (card.open) openCard(card, q); });
  syncLearned(card, q);
  return card;
}

/* ---------- Pages: contents > topic > sub-topic ---------- */

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function buildTopics(sections) {
  return sections.map((s) => {
    const questions = state.questions.filter((q) => q.section === s.id);
    const groups = [...new Set(questions.map((q) => q.group))].map((title) => ({
      title, id: `${s.id}-${slug(title)}`, questions: questions.filter((q) => q.group === title),
    }));
    return { id: s.id, title: s.title, questions, groups };
  });
}

// The URL hash names the page: "" (contents), a topic id or a sub-topic id.
function currentPage() {
  const id = location.hash.slice(1);
  for (const topic of state.topics) {
    if (topic.id === id) return { topic };
    const group = topic.groups.find((g) => g.id === id);
    if (group) return { topic, group };
  }
  return {};
}

const countDone = (questions) => questions.filter((q) => learned.has(q.id)).length;

function renderSummary() {
  const { topic, group } = currentPage();
  const questions = state.matches ? null : (group || topic || state).questions;
  if (!questions) { $("#summary").textContent = ""; return; }
  const done = countDone(questions);
  $("#summary").innerHTML = `<div class="progress"><div class="track"><i style="width:${100 * done / questions.length}%"></i></div>
    <span class="count">${done} of ${questions.length} learned</span></div>`;
}

function tocHtml(entries) {
  return `<ol class="toc">${entries.map((e, i) => {
    const done = countDone(e.questions);
    return `<li><a href="#${e.id}"><span class="n">${i + 1}</span><strong>${escapeHtml(e.title)}</strong>
      <span class="count">${done ? `<span class="done">${done}</span> / ` : ""}${e.questions.length} questions</span>
      <span class="desc">${escapeHtml(e.desc)}</span></a></li>`;
  }).join("")}</ol>`;
}

function renderQuestions(questions, headings) {
  const inFilter = (q, f) => f === "All" || (f === "Not learned" ? !learned.has(q.id) : LEVEL[q.priority] === f);
  $("#toolbar").hidden = !questions.length;
  $("#filters").textContent = "";
  for (const f of FILTERS) {
    if (f !== state.filter && !questions.some((q) => inFilter(q, f))) continue;
    const b = document.createElement("button");
    b.textContent = f;
    b.setAttribute("aria-pressed", f === state.filter);
    b.addEventListener("click", () => { state.filter = f; route(); });
    $("#filters").append(b);
  }
  const shown = questions.filter((q) => inFilter(q, state.filter));
  let last = "";
  for (const q of shown) {
    if (headings && q.group !== last) {
      last = q.group;
      const h = document.createElement("h2");
      h.textContent = `${state.topics.find((t) => t.id === q.section).title}: ${q.group}`;
      $("#view").append(h);
    }
    $("#view").append(questionCard(q));
  }
  if (!shown.length) $("#status").textContent = questions.length ? "No questions match this filter." : "Nothing found. Try fewer or different words.";
  else if (headings) $("#status").textContent = `${shown.length} question${shown.length === 1 ? "" : "s"}`;
}

function route() {
  const { topic, group } = currentPage();
  const searching = Boolean(state.matches);
  const title = searching ? "Search results" : group ? group.title : topic ? topic.title : "Contents";
  document.title = title === "Contents" ? "Interview Prep" : `${title} · Interview Prep`;
  $("#title").textContent = title;
  $("#view").textContent = $("#status").textContent = $("#pager").textContent = "";
  $("#toolbar").hidden = true;

  const crumbs = [];
  if (searching || topic) crumbs.push('<a href="#contents">Contents</a>');
  if (!searching && group) crumbs.push(`<a href="#${topic.id}">${escapeHtml(topic.title)}</a>`);
  $("#crumbs").innerHTML = crumbs.join("<span>/</span>");
  renderSummary();

  if (searching) return renderQuestions(state.questions.filter((q) => state.matches.has(q.id)), true);
  if (!topic) {
    $("#view").innerHTML = tocHtml(state.topics.map((t) => ({ ...t, desc: t.groups.map((g) => g.title).join(", ") })));
    return;
  }
  // Pager: between topics on a topic page, between sub-topics on a question page.
  const siblings = group ? topic.groups : state.topics;
  const at = siblings.indexOf(group || topic);
  $("#pager").innerHTML = [[at - 1, "← ", ""], [at + 1, "", " →"]].filter(([n]) => siblings[n])
    .map(([n, pre, post]) => `<a href="#${siblings[n].id}"${post ? "" : ' style="margin:0 auto 0 0;text-align:left"'}>${pre}${escapeHtml(siblings[n].title)}${post}</a>`).join("");
  if (group) return renderQuestions(group.questions, false);
  $("#view").innerHTML = tocHtml(topic.groups.map((g) => ({ ...g, desc: `Starts with: ${g.questions[0].question}` })));
}

/* ---------- Navigation and search ---------- */

let timer, seq = 0;
function navigate() {
  clearTimeout(timer);
  seq++; // drop any search still in flight
  state.matches = null;
  state.filter = "All";
  $("#search").value = "";
  route();
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", navigate);
// A link to the current page fires no hashchange, but must still leave search results.
document.addEventListener("click", (e) => {
  const link = e.target.closest('a[href^="#"]');
  if (link && link.hash === (location.hash || "#contents")) { e.preventDefault(); navigate(); }
});

$("#search").addEventListener("input", (e) => {
  clearTimeout(timer);
  const term = e.target.value.trim();
  const mine = ++seq;
  timer = setTimeout(async () => {
    try {
      const ids = term ? await api(`/api/search?q=${encodeURIComponent(term)}`) : null;
      if (mine !== seq) return; // a newer keystroke replaced this request
      state.matches = ids && new Set(ids);
      state.filter = "All";
      route();
    } catch (err) {
      $("#status").textContent = `Search failed: ${err.message}`;
    }
  }, 250);
});
const setAll = (open) => document.querySelectorAll(".q").forEach((d) => { d.open = open; });
$("#expand").addEventListener("click", () => setAll(true));
$("#collapse").addEventListener("click", () => setAll(false));

(async function init() {
  try {
    const [sections, questions] = await Promise.all([api("/api/sections"), api("/api/questions")]);
    state.questions = questions;
    state.topics = buildTopics(sections);
  } catch (err) {
    $("#status").textContent = `Could not load questions: ${err.message}. Reload to retry.`;
    return;
  }
  route();
})();
