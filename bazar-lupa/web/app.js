"use strict";

const SOURCES = [
  { id: "aukro", name: "Aukro" },
  { id: "vinted", name: "Vinted" },
  { id: "sbazar", name: "Sbazar" },
  { id: "bazos", name: "Bazoš" },
];
const MIN_RESULTS_PER_SOURCE = 3;

const $ = (id) => document.getElementById(id);
const state = {
  image: null, // { dataUrl, base64, mediaType }
  results: {}, // sourceId -> items[]
  status: {}, // sourceId -> stav načítania
  filter: "all",
  sort: "relevance",
  runId: 0,
};

// ---------- Nastavenia ----------
function apiUrl() {
  return (localStorage.getItem("apiUrl") || window.BAZAR_LUPA_API || "").replace(/\/+$/, "");
}
function accessCode() {
  return localStorage.getItem("accessCode") || "";
}
function refreshSetupHint() {
  $("setupHint").hidden = !!apiUrl();
}

$("settingsBtn").addEventListener("click", () => {
  $("apiUrlInput").value = apiUrl();
  $("settingsDialog").showModal();
});
$("settingsDialog").addEventListener("close", () => {
  if ($("settingsDialog").returnValue !== "save") return;
  const url = $("apiUrlInput").value.trim();
  if (url && url !== window.BAZAR_LUPA_API) localStorage.setItem("apiUrl", url);
  else localStorage.removeItem("apiUrl");
  refreshSetupHint();
  toast("Uložené");
});
$("logoutBtn").addEventListener("click", () => {
  $("settingsDialog").close();
  localStorage.removeItem("accessCode");
  showLock();
});

// ---------- Prihlásenie heslom ----------
function showLock(message) {
  $("lock").hidden = false;
  $("lockError").hidden = !message;
  $("lockError").textContent = message || "";
  $("lockInput").value = "";
  setTimeout(() => $("lockInput").focus(), 50);
}

// Overí heslo na serveri. Vráti true / false, pri výpadku siete hodí chybu.
async function checkCode(code) {
  const res = await fetch(apiUrl() + "/auth", { headers: code ? { "X-Access-Code": code } : {} });
  if (res.status === 401) return false;
  if (!res.ok) throw new Error(`Server odpovedal ${res.status}`);
  return true;
}

$("lockForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = $("lockInput").value.trim();
  if (!code) return;
  $("lockBtn").disabled = true;
  $("lockBtn").innerHTML = '<span class="spinner"></span> Overujem…';
  try {
    if (await checkCode(code)) {
      localStorage.setItem("accessCode", code);
      $("lock").hidden = true;
    } else showLock("Nesprávne heslo.");
  } catch {
    showLock("Server je nedostupný, skús to o chvíľu.");
  } finally {
    $("lockBtn").disabled = false;
    $("lockBtn").textContent = "Vstúpiť";
  }
});

async function initAuth() {
  if (!apiUrl()) return; // bez servera nie je čo overovať
  try {
    if (!(await checkCode(accessCode()))) showLock();
  } catch {
    /* offline – necháme appku otvorenú, chyba sa ukáže pri hľadaní */
  }
}

// ---------- Obrazovky + tlačidlo Späť ----------
function show(name, push = true) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.toggle("active", s.id === `screen-${name}`));
  if (push && location.hash !== `#${name}`) history.pushState({ screen: name }, "", `#${name}`);
  window.scrollTo(0, 0);
}
window.addEventListener("popstate", () => {
  const name = (location.hash || "#start").slice(1);
  if (name === "confirm" && !state.image) return show("start", false);
  if (name === "results" && !Object.keys(state.results).length) return show("start", false);
  show(["start", "confirm", "results"].includes(name) ? name : "start", false);
});
$("homeBtn").addEventListener("click", () => {
  state.runId++;
  history.replaceState(null, "", "#start");
  show("start", false);
});

function toast(msg, ms = 3000) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), ms);
}

// ---------- Výber fotky ----------
for (const id of ["cameraInput", "galleryInput"]) {
  $(id).addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      state.image = await prepareImage(file);
      $("previewImg").src = state.image.dataUrl;
      show("confirm");
    } catch (err) {
      console.error(err);
      toast("Fotku sa nepodarilo načítať. Skús inú.");
    }
  });
}

// Zmenší fotku (max 1280 px, JPEG) – rýchlejší upload a rozpoznanie.
async function prepareImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    const max = 1280;
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale);
    const h = Math.round(img.naturalHeight * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d").drawImage(img, 0, 0, w, h);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    return { dataUrl, base64: dataUrl.split(",")[1], mediaType: "image/jpeg" };
  } finally {
    URL.revokeObjectURL(url);
  }
}

$("retakeBtn").addEventListener("click", () => {
  history.back();
});
$("confirmBtn").addEventListener("click", () => startPhotoSearch());
$("textForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = $("textQuery").value.trim();
  if (!q) return;
  state.image = null;
  startTextSearch(q);
});
$("queryForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = $("queryInput").value.trim();
  if (!q) return;
  if (state.identifyFailed) $("recognized").textContent = q;
  runSearch(q, null);
});

// ---------- API ----------
async function api(path, options = {}) {
  const base = apiUrl();
  if (!base) {
    $("settingsBtn").click();
    throw new Error("Nastav adresu servera.");
  }
  const headers = { ...(options.headers || {}) };
  if (accessCode()) headers["X-Access-Code"] = accessCode();
  const res = await fetch(base + path, { ...options, headers });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* neplatná odpoveď */
  }
  if (res.status === 401) {
    localStorage.removeItem("accessCode");
    showLock("Heslo sa zmenilo, zadaj ho znova.");
  }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Chyba servera (${res.status})`);
    err.code = data && data.code;
    throw err;
  }
  return data;
}

// ---------- Hľadanie ----------
function resetResults() {
  $("notice").innerHTML = "";
  $("eyebrow").textContent = "Výsledky pre";
  state.results = {};
  state.filter = "all";
  $("grid").innerHTML = "";
  $("emptyMsg").hidden = true;
  $("toolbar").hidden = true;
  $("sourceStatus").innerHTML = "";
}

async function startPhotoSearch() {
  if (!state.image) return;
  const run = ++state.runId;
  state.identifyFailed = false;
  resetResults();
  $("thumbImg").src = state.image.dataUrl;
  $("thumbImg").hidden = false;
  $("recognized").innerHTML = '<span class="spinner"></span> Rozpoznávam, čo je na fotke…';
  render();
  $("queryForm").hidden = true;
  show("results");
  try {
    const info = await api("/identify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: state.image.base64, mediaType: state.image.mediaType }),
    });
    if (run !== state.runId) return;
    $("recognized").innerHTML = "";
    const name = document.createElement("span");
    name.textContent = info.name || info.query;
    const desc = document.createElement("small");
    desc.textContent = (info.confident ? "" : "Neisté rozpoznanie – uprav hľadanie, ak treba. ") + (info.description || "");
    $("recognized").append(name, desc);
    runSearch(info.query, info.broader_query);
  } catch (err) {
    if (run !== state.runId) return;
    // Hľadanie sa nespustilo – preč so zástupnými kartami a prázdnymi tabmi.
    $("grid").innerHTML = "";
    $("toolbar").hidden = true;
    $("eyebrow").textContent = "Fotka";
    state.identifyFailed = true;
    if (err.code === "no_credits") showNoCredits();
    else $("recognized").textContent = "Fotku sa nepodarilo rozpoznať: " + err.message;
    $("queryForm").hidden = false;
    $("queryInput").value = "";
    $("queryInput").placeholder = "Napíš, čo hľadáš";
  }
}

function showNoCredits() {
  $("recognized").textContent = "Nerozpoznaná";
  const box = document.createElement("div");
  box.className = "alert";
  box.innerHTML = `<div class="alert-emoji" aria-hidden="true">🥺</div>
    <div><div class="alert-title">Dášenka, došli AI kredity 💸</div>
    <p>Opýtaj sa svojho najlepšieho manžela na svete, či ti môže pridať kredity. 😘💕</p>
    <p class="muted small">Dovtedy môžeš hľadať aj textom – napíš, čo je na fotke.</p></div>`;
  $("notice").append(box);
}

function startTextSearch(q) {
  $("thumbImg").hidden = true;
  $("recognized").textContent = q;
  show("results");
  runSearch(q, null);
}

function runSearch(query, broader) {
  const run = ++state.runId;
  resetResults();
  $("queryForm").hidden = false;
  $("queryInput").value = query;
  state.status = {};
  SOURCES.forEach((s) => loadSource(s, query, broader, run));
}

async function loadSource(s, query, broader, run) {
  const status = state.status;
  status[s.id] = { loading: true, retry: () => loadSource(s, query, broader, run) };
  delete state.results[s.id];
  renderStatus(status);
  try {
    let items = await fetchSource(s.id, query);
    if (items.length < MIN_RESULTS_PER_SOURCE && broader && broader.toLowerCase() !== query.toLowerCase()) {
      const more = await fetchSource(s.id, broader);
      const seen = new Set(items.map((i) => i.id));
      items = items.concat(more.filter((i) => !seen.has(i.id)));
    }
    if (run !== state.runId) return;
    state.results[s.id] = items;
    status[s.id] = { count: items.length };
  } catch (err) {
    if (run !== state.runId) return;
    state.results[s.id] = [];
    status[s.id] = { error: err.message, retry: () => loadSource(s, query, broader, run) };
  }
  renderStatus(status);
  render();
}

async function fetchSource(src, q) {
  const data = await api(`/search?src=${src}&q=${encodeURIComponent(q)}&limit=30`);
  return data.items || [];
}

// ---------- Vykreslenie ----------
const ICON = (id, cls = "icon") => `<svg class="${cls}"><use href="#i-${id}"/></svg>`;

function renderStatus(status) {
  const el = $("sourceStatus");
  el.innerHTML = "";
  for (const s of SOURCES) {
    const st = status[s.id];
    if (!st) continue;
    const chip = document.createElement(st.error ? "button" : "span");
    if (st.loading) {
      chip.className = "badge badge-outline";
      chip.innerHTML = `<span class="spinner"></span>${s.name}`;
    } else if (st.error) {
      chip.type = "button";
      chip.className = "badge badge-destructive";
      chip.innerHTML = `${ICON("refresh", "icon icon-xs")}${s.name}: chyba`;
      chip.title = st.error;
      chip.addEventListener("click", () => {
        toast(`${s.name}: skúšam znova…`);
        st.retry();
      });
    } else if (st.count === 0) {
      chip.className = "badge badge-outline";
      chip.innerHTML = `<i class="dot ${s.id}"></i>${s.name}<span class="muted">0</span>`;
    } else continue; // počty sú v taboch
    el.append(chip);
  }
}

function render() {
  const all = SOURCES.flatMap((s) => state.results[s.id] || []);
  const loading = SOURCES.some((s) => !state.results[s.id]);

  // Taby (filtre)
  const filters = $("filters");
  filters.innerHTML = "";
  const counts = { all: all.length };
  SOURCES.forEach((s) => (counts[s.id] = (state.results[s.id] || []).length));
  if (state.filter !== "all" && !counts[state.filter]) state.filter = "all";
  for (const f of [{ id: "all", name: "Všetko" }, ...SOURCES]) {
    if (f.id !== "all" && !counts[f.id]) continue;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "tab";
    b.setAttribute("role", "tab");
    b.dataset.state = state.filter === f.id ? "active" : "inactive";
    b.setAttribute("aria-selected", state.filter === f.id);
    b.innerHTML = (f.id === "all" ? "" : `<i class="dot ${f.id}"></i>`) + `${f.name} <span class="count">${counts[f.id]}</span>`;
    b.addEventListener("click", () => {
      state.filter = f.id;
      render();
    });
    filters.append(b);
  }
  $("toolbar").hidden = all.length === 0;

  let list = state.filter === "all" ? interleave() : (state.results[state.filter] || []).slice();
  if (state.sort !== "relevance") {
    const dir = state.sort === "price-asc" ? 1 : -1;
    list.sort((a, b) => {
      if (a.price == null) return 1;
      if (b.price == null) return -1;
      return (a.price - b.price) * dir;
    });
  }
  $("resultCount").textContent = `${list.length} ${plural(list.length, "inzerát", "inzeráty", "inzerátov")}`;

  const grid = $("grid");
  grid.innerHTML = "";
  const frag = document.createDocumentFragment();
  for (const item of list) frag.append(card(item));
  if (loading) for (let i = 0; i < (list.length ? 2 : 8); i++) frag.append(skeleton());
  grid.append(frag);
  $("emptyMsg").hidden = !(!loading && all.length === 0);
}

function plural(n, one, few, many) {
  return n === 1 ? one : n >= 2 && n <= 4 ? few : many;
}

// Pri "Všetko" + relevancia striedame zdroje, aby neboli všetky Aukro hore.
function interleave() {
  const lists = SOURCES.map((s) => state.results[s.id] || []);
  const out = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

function skeleton() {
  const d = document.createElement("div");
  d.className = "product is-skeleton";
  d.innerHTML = `<div class="product-media skeleton"></div>
    <div class="product-info"><div class="skeleton sk-line" style="width:40%"></div>
    <div class="skeleton sk-line" style="width:90%"></div><div class="skeleton sk-line" style="width:70%"></div></div>`;
  return d;
}

const priceFmt = new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 0 });
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function card(item) {
  const a = el("a", "product");
  a.href = item.url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";

  const media = el("div", "product-media");
  if (item.image) {
    const img = el("img");
    img.loading = "lazy";
    img.referrerPolicy = "no-referrer";
    img.alt = item.title;
    img.src = item.image;
    img.onerror = () => img.remove();
    media.append(img);
  }
  const src = SOURCES.find((s) => s.id === item.source);
  const badge = el("span", "badge");
  badge.innerHTML = `<i class="dot ${item.source}"></i>`;
  badge.append(src ? src.name : item.source);
  media.append(badge);

  const info = el("div", "product-info");
  info.append(
    item.price != null
      ? el("div", "product-price", `${priceFmt.format(item.price)} Kč`)
      : el("div", "product-price na", "Cena dohodou"),
    el("div", "product-title", item.title)
  );
  if (item.snippet) info.append(el("div", "product-snippet", item.snippet));
  if (item.location) {
    const loc = el("div", "product-loc");
    loc.innerHTML = ICON("pin", "icon icon-xs");
    loc.append(el("span", null, item.location));
    info.append(loc);
  }
  a.append(media, info);
  return a;
}

$("sortSelect").addEventListener("change", (e) => {
  state.sort = e.target.value;
  render();
});

// ---------- Štart ----------
refreshSetupHint();
initAuth();
history.replaceState({ screen: "start" }, "", "#start");
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
