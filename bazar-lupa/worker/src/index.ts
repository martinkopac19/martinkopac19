import Anthropic from "@anthropic-ai/sdk";
import { SOURCES, type SourceId } from "./sources";

export interface Env {
  ANTHROPIC_API_KEY: string;
  /** Čiarkou oddelené povolené originy, napr. "https://martinkopac19.github.io". Prázdne = všetky. */
  ALLOWED_ORIGINS?: string;
  /** Voliteľný prístupový kód; ak je nastavený, appka ho musí posielať v hlavičke X-Access-Code. */
  ACCESS_CODE?: string;
}

const IDENTIFY_SCHEMA = {
  type: "object",
  properties: {
    name: { type: "string", description: "Krátký český název produktu, jak by ho napsal prodejce v inzerátu." },
    query: {
      type: "string",
      description: "Hlavní vyhledávací dotaz pro české bazary: 2–4 slova, značka + model/typ, bez diakritiky není nutné.",
    },
    broader_query: { type: "string", description: "Obecnější dotaz (1–2 slova), pokud by hlavní nic nenašel." },
    description: { type: "string", description: "Jedna věta, co je na fotce (barva, stav, výrazné rysy)." },
    confident: { type: "boolean", description: "true, pokud je produkt na fotce jasně rozpoznatelný." },
  },
  required: ["name", "query", "broader_query", "description", "confident"],
  additionalProperties: false,
} as const;

const SYSTEM = `Jsi asistent pro hledání bazarového zboží v Česku (Aukro, Vinted, Sbazar, Bazoš).
Z fotky urči, co je to za produkt, a navrhni vyhledávací dotazy v češtině tak, jak by prodejci psali nadpis inzerátu.
Pokud poznáš značku a model (podle loga, tvaru, nápisů), použij je. Nepřidávej slova jako "prodám", "bazar" nebo ceny.
Pokud fotka nic rozumného neukazuje, vrať co nejlepší odhad a confident=false.`;

function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get("Origin") ?? "";
  const allowed = (env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const allow = allowed.length === 0 ? "*" : allowed.includes(origin) ? origin : allowed[0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Access-Code",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function json(data: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });
}

async function identify(req: Request, env: Env) {
  if (!env.ANTHROPIC_API_KEY) throw new HttpError(500, "Na serveri chýba ANTHROPIC_API_KEY.");
  const body = (await req.json()) as { image?: string; mediaType?: string };
  const image = body.image?.replace(/^data:[^,]+,/, "");
  if (!image) throw new HttpError(400, "Chýba obrázok.");
  if (image.length > 7_000_000) throw new HttpError(413, "Obrázok je príliš veľký.");
  const mediaType = (["image/jpeg", "image/png", "image/webp", "image/gif"] as const).find((t) => t === body.mediaType) ?? "image/jpeg";

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const response = await client.beta.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 2000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: { type: "json_schema", schema: IDENTIFY_SCHEMA } },
    system: SYSTEM,
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: mediaType, data: image } },
          { type: "text", text: "Co je na fotce a jak to hledat na českých bazarech?" },
        ],
      },
    ],
  });

  if (response.stop_reason === "refusal") throw new HttpError(422, "Model odmietol fotku spracovať.");
  const text = response.content.find((b) => b.type === "text");
  if (!text || text.type !== "text") throw new HttpError(502, "Model nevrátil odpoveď.");
  return JSON.parse(text.text);
}

async function search(url: URL) {
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 120);
  const src = url.searchParams.get("src") as SourceId | null;
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 24), 1), 60);
  if (!q) throw new HttpError(400, "Chýba dotaz q.");
  if (!src || !(src in SOURCES)) throw new HttpError(400, "Neznámy zdroj.");
  const items = await SOURCES[src](q, limit);
  return { source: src, query: q, items };
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const cors = corsHeaders(req, env);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const url = new URL(req.url);
    try {
      if (url.pathname === "/" || url.pathname === "/health") return json({ ok: true }, 200, cors);
      if (env.ACCESS_CODE && req.headers.get("X-Access-Code") !== env.ACCESS_CODE) {
        throw new HttpError(401, "Nesprávne heslo.");
      }
      if (url.pathname === "/auth") return json({ ok: true }, 200, cors);
      if (url.pathname === "/identify" && req.method === "POST") return json(await identify(req, env), 200, cors);
      if (url.pathname === "/search" && req.method === "GET") {
        return json(await search(url), 200, { ...cors, "Cache-Control": "public, max-age=300" });
      }
      throw new HttpError(404, "Nenájdené.");
    } catch (e) {
      // Došli kredity na Anthropic účte → appka ukáže vlastnú hlášku.
      if (e instanceof Anthropic.APIError && (e.status === 402 || /credit balance|billing/i.test(e.message))) {
        return json({ error: "Došli AI kredity.", code: "no_credits" }, 402, cors);
      }
      const status = e instanceof HttpError ? e.status : e instanceof Anthropic.APIError ? 502 : 500;
      const message = e instanceof Error ? e.message : String(e);
      return json({ error: message }, status, cors);
    }
  },
};
