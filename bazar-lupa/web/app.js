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
  $("accessCodeInput").value = accessCode();
  $("settingsDialog").showModal();
});
$("settingsDialog").addEventListener("close", () => {
  if ($("settingsDialog").returnValue !== "save") return;
  const url = $("apiUrlInput").value.trim();
  if (url && url !== window.BAZAR_LUPA_API) localStorage.setItem("apiUrl", url);
  else localStorage.removeItem("apiUrl");
  const code = $("accessCodeInput").value.trim();
  if (code) localStorage.setItem("accessCode", code);
  else localStorage.removeItem("accessCode");
  refreshSetupHint();
  toast("Uložené");
});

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
  if (q) runSearch(q, null);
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
  if (!res.ok) throw new Error((data && data.error) || `Chyba servera (${res.status})`);
  return data;
}

// ---------- Hľadanie ----------
function resetResults() {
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
  resetResults();
  $("thumbImg").src = state.image.dataUrl;
  $("thumbImg").hidden = false;
  $("recognized").innerHTML = '<span class="spinner"></span> Rozpoznávam, čo je na fotke…';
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
    $("recognized").textContent = "Fotku sa nepodarilo rozpoznať: " + err.message;
    $("queryForm").hidden = false;
    $("queryInput").value = "";
    $("queryInput").placeholder = "Napíš, čo hľadáš";
  }
}

function startTextSearch(q) {
  $("thumbImg").hidden = true;
  $("recognized").textContent = "";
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
function renderStatus(status) {
  const el = $("sourceStatus");
  el.innerHTML = "";
  for (const s of SOURCES) {
    const st = status[s.id];
    if (!st) continue;
    const chip = document.createElement(st.error ? "button" : "span");
    chip.className = "chip" + (st.error ? " err" : "");
    if (st.loading) chip.innerHTML = `<span class="spinner"></span> ${s.name}`;
    else if (st.error) {
      chip.type = "button";
      chip.textContent = `${s.name}: chyba ↻`;
      chip.title = st.error;
      chip.addEventListener("click", () => {
        toast(`${s.name}: ${st.error} – skúšam znova…`);
        st.retry();
      });
    } else chip.textContent = `${s.name}: ${st.count}`;
    el.append(chip);
  }
}

function render() {
  const all = SOURCES.flatMap((s) => state.results[s.id] || []);
  const loadedAll = SOURCES.every((s) => state.results[s.id]);

  // Filtre
  const filters = $("filters");
  filters.innerHTML = "";
  const counts = { all: all.length };
  SOURCES.forEach((s) => (counts[s.id] = (state.results[s.id] || []).length));
  for (const f of [{ id: "all", name: "Všetko" }, ...SOURCES]) {
    if (f.id !== "all" && !counts[f.id]) continue;
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = `${f.name} (${counts[f.id]})`;
    b.className = state.filter === f.id ? "on" : "";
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

  const grid = $("grid");
  grid.innerHTML = "";
  const frag = document.createDocumentFragment();
  for (const item of list) frag.append(card(item));
  grid.append(frag);
  $("emptyMsg").hidden = !(loadedAll && all.length === 0);
}

// Pri "Všetko" + relevancia striedame zdroje, aby neboli všetky Aukro hore.
function interleave() {
  const lists = SOURCES.map((s) => state.results[s.id] || []);
  const out = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

const priceFmt = new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 0 });
function card(item) {
  const a = document.createElement("a");
  a.className = "card";
  a.href = item.url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";

  const imgBox = document.createElement("div");
  imgBox.className = "img";
  if (item.image) {
    const img = document.createElement("img");
    img.loading = "lazy";
    img.referrerPolicy = "no-referrer";
    img.alt = "";
    img.src = item.image;
    img.onerror = () => img.remove();
    imgBox.append(img);
  }
  const badge = document.createElement("span");
  badge.className = `badge ${item.source}`;
  badge.textContent = (SOURCES.find((s) => s.id === item.source) || {}).name || item.source;
  imgBox.append(badge);

  const body = document.createElement("div");
  body.className = "body";
  const price = document.createElement("div");
  price.className = "price";
  price.textContent = item.price != null ? `${priceFmt.format(item.price)} Kč` : "Cena dohodou";
  const title = document.createElement("div");
  title.className = "title";
  title.textContent = item.title;
  body.append(price, title);
  if (item.snippet) {
    const sn = document.createElement("div");
    sn.className = "snippet";
    sn.textContent = item.snippet;
    body.append(sn);
  }
  if (item.location) {
    const loc = document.createElement("div");
    loc.className = "loc";
    loc.textContent = "📍 " + item.location;
    body.append(loc);
  }
  a.append(imgBox, body);
  return a;
}

$("sortSelect").addEventListener("change", (e) => {
  state.sort = e.target.value;
  render();
});

// ---------- Štart ----------
refreshSetupHint();
history.replaceState({ screen: "start" }, "", "#start");
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
