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

Len aktívne inzeráty: Bazoš.cz, Sbazar.cz a Aukro.cz vypisujú len aktívne české ponuky
(z Aukra berieme len `ACTIVE`). Z Vinted.cz sa berú ponuky zo **všetkých krajín**, ktoré Vinted
zobrazuje (cena je prepočítaná na Kč).

## Nasadenie (raz)

Všetko robí jeden workflow **„Bazar Lupa – nasadenie“** (`.github/workflows/bazar-lupa.yml`):
nasadí server na Cloudflare, sám si zistí Account ID aj adresu servera, vloží ju do appky
a appku publikuje na GitHub Pages. Spúšťa sa pri každej zmene v `bazar-lupa/` alebo ručne v *Actions*.

Treba len (v prehliadači, nie v mobilnej appke GitHub):

1. **Cloudflare token** – <https://dash.cloudflare.com/profile/api-tokens> → *Create Token* →
   šablóna *Edit Cloudflare Workers* → *Use template* → v *Account Resources* vyber svoj účet →
   *Continue to summary* → *Create Token* → skopíruj **celý dlhý reťazec** (ukáže sa len raz).
2. **Secrets** – <https://github.com/martinkopac19/martinkopac19/settings/secrets/actions>:
   | Secret | Hodnota |
   |---|---|
   | `CLOUDFLARE_API_TOKEN` | token z bodu 1 |
   | `ANTHROPIC_API_KEY` | kľúč z <https://console.anthropic.com> → *API Keys* |
   | `BAZAR_LUPA_ACCESS_CODE` | (voliteľné) heslo, aby appku nepoužíval nikto cudzí |
3. **Pages** – <https://github.com/martinkopac19/martinkopac19/settings/pages> → *Source: GitHub Actions*.

Appka potom beží na `https://martinkopac19.github.io/martinkopac19/`.
Pri prvom otvorení appka vypýta heslo (`BAZAR_LUPA_ACCESS_CODE`) a zapamätá si ho; potom si ju pridaj na plochu
(**iPhone/Safari:** Zdieľať → *Pridať na plochu*, **Android/Chrome:** ⋮ → *Pridať na plochu*).

Ak appku hostuješ inde ako na `martinkopac19.github.io`, uprav `ALLOWED_ORIGINS` vo `worker/wrangler.toml`.
Adresu servera možno prepísať premennou repozitára `BAZAR_LUPA_API`.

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
