# 🔍 Bazar Lupa

Mobilná webová appka (PWA) pre **Android aj iPhone**: odfotíš vec (alebo vyberieš fotku z telefónu),
potvrdíš ju a appka nájde podobné **aktívne české inzeráty** na **Aukro, Vinted, Sbazar a Bazoš**.
Výsledok je katalóg s fotkou, cenou, názvom a krátkym úryvkom; ťuknutím sa otvorí inzerát.

```
bazar-lupa/
  web/     – samotná appka (GitHub Pages): index.html, app.js, style.css, PWA manifest, service worker
  worker/  – malý server (Cloudflare Worker, zadarmo):
             /identify  – rozpozná fotku (Claude) a navrhne český vyhľadávací výraz
             /search    – načíta výsledky z daného bazára a vráti ich v jednotnom tvare
```

Prečo server? Prehliadač v telefóne nesmie priamo čítať stránky bazárov (CORS) a API kľúč na
rozpoznávanie fotiek nesmie byť v appke. Worker to robí za ňu.

## Ako to funguje
1. **Odfotiť** (otvorí fotoaparát) alebo **Vybrať z telefónu** → náhľad → **✓ Hľadať**.
2. Fotka sa zmenší (max 1280 px) a pošle na `/identify` → Claude vráti napr. „LEGO Technic Porsche“
   + hlavný a širší vyhľadávací výraz.
3. Appka paralelne hľadá na všetkých 4 bazároch; ak niektorý nájde málo, skúsi aj širší výraz.
4. Výsledky sa dajú filtrovať podľa bazára, zoradiť podľa ceny a hľadaný výraz sa dá ručne upraviť.

Len české a aktívne inzeráty: Bazoš.cz, Sbazar.cz a Aukro.cz vypisujú len aktívne ponuky
(z Aukra berieme len `ACTIVE`). Vinted.cz zobrazuje aj zahraničné ponuky s cenou prepočítanou
na Kč – tie appka vyradí (ponechá len ceny v celých korunách, ktoré zadávajú českí predajcovia).

## Nasadenie (raz, ~10 minút)

### 1. Cloudflare Worker (server)
1. Založ si zadarmo účet na <https://dash.cloudflare.com>.
2. *My Profile → API Tokens → Create Token → šablóna „Edit Cloudflare Workers“* → skopíruj token.
   Account ID nájdeš v *Workers & Pages* vpravo.
3. Kľúč pre rozpoznávanie fotiek: <https://console.anthropic.com> → *API Keys*.
4. V GitHube: *Settings → Secrets and variables → Actions → New repository secret*:
   | Secret | Hodnota |
   |---|---|
   | `CLOUDFLARE_API_TOKEN` | token z bodu 2 |
   | `CLOUDFLARE_ACCOUNT_ID` | Account ID |
   | `ANTHROPIC_API_KEY` | kľúč z bodu 3 |
   | `BAZAR_LUPA_ACCESS_CODE` | ľubovoľné heslo, aby appku (a tvoj kľúč) nepoužíval nikto cudzí |
5. *Actions → „Bazar Lupa – Cloudflare Worker“ → Run workflow*. Na konci logu je adresa,
   napr. `https://bazar-lupa.tvoje-meno.workers.dev`.

### 2. GitHub Pages (appka)
1. *Settings → Pages → Source: GitHub Actions*.
2. *Settings → Secrets and variables → Actions → Variables*: `BAZAR_LUPA_API` = adresa Workera.
3. *Actions → „Bazar Lupa – GitHub Pages“ → Run workflow*.
   Appka pobeží na `https://martinkopac19.github.io/martinkopac19/`.

### 3. V telefóne
- Otvor adresu appky, v ⚙️ zadaj prístupový kód (`BAZAR_LUPA_ACCESS_CODE`).
- **iPhone (Safari):** Zdieľať → *Pridať na plochu*. **Android (Chrome):** ⋮ → *Pridať na plochu / Inštalovať*.

Ak appku hostuješ inde ako na `martinkopac19.github.io`, uprav `ALLOWED_ORIGINS` vo `worker/wrangler.toml`.

## Lokálny vývoj
```bash
cd bazar-lupa/worker
npm install
echo 'ANTHROPIC_API_KEY=sk-ant-...' > .dev.vars
npx wrangler dev            # server na http://localhost:8787
# v druhom termináli:
cd ../web && python3 -m http.server 8000   # appka na http://localhost:8000, v ⚙️ zadaj http://localhost:8787
```
(Pri lokálnom vývoji nastav vo `wrangler.toml` `ALLOWED_ORIGINS = ""` alebo pridaj `http://localhost:8000`.)

## Obmedzenia
- Bazáre nemajú verejné API – appka číta ich verejné stránky vyhľadávania. Keď niektorý zmení
  web, treba upraviť parser v `worker/src/sources.ts`. Vinted občas požiadavku odmietne
  (ochrana proti botom) – v appke stačí ťuknúť na červený štítok „chyba ↻“.
- Rozpoznanie fotky stojí približne 1 cent (~0,25 Kč) za fotku – platí sa z tvojho Anthropic kľúča.
- Výsledky sa na serveri cachujú 5 minút.
