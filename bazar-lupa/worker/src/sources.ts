// Načítanie aktívnych českých inzerátov z verejných stránok vyhľadávania.
// Každý zdroj vráti zjednotený zoznam položiek.

export type SourceId = "aukro" | "vinted" | "sbazar" | "bazos";

export interface Item {
  source: SourceId;
  id: string;
  title: string;
  price: number | null;
  currency: string;
  image: string | null;
  url: string;
  snippet: string;
  location: string;
}

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

async function get(url: string, accept = "text/html", attempt = 1): Promise<string> {
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: accept, "Accept-Language": "cs-CZ,cs;q=0.9" },
    redirect: "follow",
  });
  if (!res.ok) {
    // Občasné výpadky (429/5xx) skúsime ešte raz.
    if (attempt < 2 && (res.status === 429 || res.status >= 500)) {
      await new Promise((r) => setTimeout(r, 700));
      return get(url, accept, attempt + 1);
    }
    throw new Error(`${new URL(url).host} odpovedal ${res.status}`);
  }
  return res.text();
}

const clip = (s: string, n = 180) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t;
};

function decodeEntities(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

const toNumber = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(/[^\d.,]/g, "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
};

// ---------- Sbazar (veřejné JSON API vyhledávání) ----------
async function sbazar(q: string, limit: number): Promise<Item[]> {
  const url = `https://www.sbazar.cz/api/v1/items/search?phrase=${encodeURIComponent(q)}&limit=${limit}&offset=0`;
  const data = JSON.parse(await get(url, "application/json"));
  return (data.results ?? []).map((r: any): Item => {
    const shop = r.user?.user_service?.shop_url;
    const img = r.images?.[0]?.url;
    return {
      source: "sbazar",
      id: String(r.id),
      title: r.name ?? "",
      price: r.price_by_agreement ? null : toNumber(r.price),
      currency: "CZK",
      image: img ? `https:${img}?fl=exf|res,606,606,3|webp,75` : null,
      url: shop
        ? `https://www.sbazar.cz/${shop}/detail/${r.seo_name}`
        : `https://www.sbazar.cz/hledej/${encodeURIComponent(q)}`,
      snippet: r.category?.name ? `Kategorie: ${r.category.name}` : "",
      location: [r.locality?.municipality, r.locality?.district].filter(Boolean).join(", "),
    };
  });
}

// ---------- Bazoš (HTML výpis) ----------
async function bazos(q: string, limit: number): Promise<Item[]> {
  const url = `https://www.bazos.cz/search.php?hledat=${encodeURIComponent(q)}&rubriky=www&hlokalita=&humkreis=25&cenaod=&cenado=&Submit=Hledat&kitx=ano`;
  const html = await get(url);
  const blocks = html.split('<div class="inzeraty inzeratyflex">').slice(1);
  const items: Item[] = [];
  for (const b of blocks) {
    const link = b.match(/<h2 class=nadpis><a href="([^"]+)">([\s\S]*?)<\/a>/);
    if (!link) continue;
    const img = b.match(/<img src="([^"]+)" class="obrazek"/);
    const popis = b.match(/<div class=popis>([\s\S]*?)<\/div>/);
    const cena = b.match(/<div class="inzeratycena">([\s\S]*?)<\/div>/);
    const lok = b.match(/<div class="inzeratylok">([\s\S]*?)<\/div>/);
    const id = link[1].match(/inzerat\/(\d+)/)?.[1] ?? link[1];
    const priceText = cena ? decodeEntities(cena[1]) : "";
    items.push({
      source: "bazos",
      id,
      title: decodeEntities(link[2]).trim(),
      price: /\d/.test(priceText) ? toNumber(priceText.replace(/\s/g, "")) : null,
      currency: "CZK",
      image: img ? img[1] : null,
      url: link[1],
      snippet: popis ? clip(decodeEntities(popis[1])) : "",
      location: lok ? clip(decodeEntities(lok[1].replace(/<br>/g, ", ")), 60) : "",
    });
    if (items.length >= limit) break;
  }
  return items;
}

// ---------- Vinted (server-rendered stránka katalogu) ----------
function nextFlightPayload(html: string): string {
  const re = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
  let out = "";
  for (const m of html.matchAll(re)) {
    try {
      out += JSON.parse(`"${m[1]}"`);
    } catch {
      /* ignore broken chunk */
    }
  }
  return out;
}

function readJsonAt(text: string, start: number): any {
  // Nájde koniec JSON hodnoty (pole/objekt) od pozície start.
  let depth = 0;
  let inStr = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") {
      depth--;
      if (depth === 0) return JSON.parse(text.slice(start, i + 1));
    }
  }
  throw new Error("Vinted: neúplná data");
}

async function vinted(q: string, limit: number): Promise<Item[]> {
  const html = await get(`https://www.vinted.cz/catalog?search_text=${encodeURIComponent(q)}&order=relevance`);
  const flight = nextFlightPayload(html);
  const key = '"items":{"items":';
  const at = flight.indexOf(key);
  if (at < 0) return [];
  const arr: any[] = readJsonAt(flight, at + key.length);
  // Vinted.cz míchá i zahraniční inzeráty s cenou přepočtenou na Kč (např. 2224.87).
  // Čeští prodejci zadávají celé koruny, takže necháme jen ceny s ".00".
  const czech = arr.filter((e) => /^\d+(\.00)?$/.test(String((e.productItem ?? e).price?.amount ?? "")));
  return czech.slice(0, limit).map((e): Item => {
    const p = e.productItem ?? e;
    const box = p.itemBox ?? {};
    const lines = [box.firstLine, box.secondLine].filter((x: unknown) => typeof x === "string" && !x.startsWith("$"));
    return {
      source: "vinted",
      id: String(p.id),
      title: p.title ?? "",
      price: toNumber(p.price?.amount),
      currency: p.price?.currencyCode ?? "CZK",
      image: p.thumbnailUrl ?? p.photos?.[0]?.url ?? null,
      url: p.url?.startsWith("http") ? p.url : `https://www.vinted.cz${p.url}`,
      snippet: lines.join(" · "),
      location: "",
    };
  });
}

// ---------- Aukro (Angular transfer state ve stránce výsledků) ----------
async function aukro(q: string, limit: number): Promise<Item[]> {
  const html = await get(`https://aukro.cz/vysledky-vyhledavani?text=${encodeURIComponent(q)}`);
  const m = html.match(/<script id="ng-state" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) return [];
  const state = JSON.parse(m[1]);
  const cache = state.aukCache ?? {};
  const key = Object.keys(cache).find((k) => k.includes("searchItemsCommon"));
  const body = key ? cache[key]?.b ?? cache[key] : null;
  const list: any[] = body?.content ?? [];
  return list
    .filter((r) => !r.itemState || r.itemState === "ACTIVE")
    .slice(0, limit)
    .map((r): Item => {
      const attrs = (r.attributes ?? [])
        .filter((a: any) => a.attributeName && a.attributeValue)
        .slice(0, 3)
        .map((a: any) => `${a.attributeName}: ${a.attributeValue}`);
      const kind = r.auction ? "Aukce" : "Kup teď";
      const price = r.buyNowActive && !r.auction ? r.buyNowPrice?.amount : r.price?.amount;
      return {
        source: "aukro",
        id: String(r.itemId),
        title: r.itemName ?? "",
        price: toNumber(price),
        currency: r.price?.currency ?? "CZK",
        image: r.titleImageUrl ?? r.titleImage?.url ?? null,
        url: `https://aukro.cz/${r.seoUrl}-${r.itemId}`,
        snippet: [kind, ...attrs].join(" · "),
        location: r.location ?? "",
      };
    });
}

export const SOURCES: Record<SourceId, (q: string, limit: number) => Promise<Item[]>> = {
  aukro,
  vinted,
  sbazar,
  bazos,
};
