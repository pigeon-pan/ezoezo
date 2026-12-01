# EzoEzo — tarot strategiczny

Apka na integrację zespołu. Ktoś wpisuje imię, nazwisko i dzień urodzin (bez roku). Losowy model AI w roli zabawnego
wróżbity pisze mu wróżbę z życia agencji, a losowy model obrazów maluje do niej kartę tarota. Kartę można pobrać jako PNG
albo udostępnić z telefonu, a całą wróżbę razem z kartą pobrać jako jednostronicowy PDF (A4).

- **Strona:** https://pigeon-pan.github.io/ezoezo/ (GitHub Pages, folder `docs/`, ukryta przed wyszukiwarkami przez `noindex`)
- **Worker:** https://ezoezo.dawpijpl.workers.dev (Cloudflare, wdrażany automatycznie z folderu `worker/` przy każdym pushu na `main`)
- **Hasło zespołu:** sekret `TEAM_PASSWORD` w Workerze. Telefon zapamiętuje je po pierwszym poprawnym wpisaniu.

**Los jest przesądzony.** Z danych liczony jest hash, który zawsze wskazuje tego samego wróżbitę, tego samego malarza, ten
sam arkan i ten sam seed obrazu. Tekst wróżby przy każdym podejściu wychodzi trochę inny, bo wróżbita improwizuje.

```
[GitHub Pages: docs/]  ──POST /fortune──►  [Cloudflare Worker: worker/]  ──►  fal.ai
 formularz, karta,        ◄── NDJSON ───    FAL_KEY (secret), losowanie,        1. LLM (openrouter/router) → wróżba (JSON)
 eksport PNG                                walidacja, CORS, bramki NSFW       2. model obrazów → ilustracja
                          ──GET /img────►   proxy obrazków z CDN fal (PNG)     3. klasyfikator NSFW → OK / odrzuć
```

Klucz fal.ai nie może trafić do przeglądarki. GitHub Pages serwuje tylko pliki statyczne, a klucz w JS mógłby skopiować
każdy. Dlatego klucz siedzi w darmowym Workerze Cloudflare.

## Czego potrzebujesz

| Co | Po co | Koszt |
|---|---|---|
| Konto **fal.ai** + klucz API + środki na koncie | LLM-y (przez OpenRouter w fal) i modele obrazów | ok. 5–10 centów za kartę |
| Konto **Cloudflare** | Worker chowający klucz | 0 zł (plan darmowy: 100 tys. zapytań dziennie) |
| Konto **GitHub** | Hosting strony (GitHub Pages) | 0 zł przy publicznym repo |

## Wdrożenie krok po kroku

### 1. Klucz fal.ai
1. W panelu fal.ai: **API Keys → Create key**. Zrób osobny klucz tylko dla tej apki, żeby po imprezie dało się go po
   prostu usunąć.
2. Doładuj konto kwotą, którą możesz przepalić. Jeśli masz włączone automatyczne doładowanie, rozważ wyłączenie go na
   czas eventu.

### 2. Worker na Cloudflare

**Wariant obecny: import z GitHuba (Workers Builds)**
Worker `ezoezo` jest podpięty pod repo i ma ustawiony katalog główny `/worker`. Każdy push na `main` buduje go
i wdraża (`npx wrangler deploy` po stronie Cloudflare, więc lokalny Node nie ma znaczenia).
- Zmienne `ALLOWED_ORIGINS` i `TEAM_CONTEXT` pochodzą z [`worker/wrangler.toml`](worker/wrangler.toml) i przy każdym
  wdrożeniu nadpisują to, co jest w panelu. Zmieniaj je w pliku.
- Sekrety ustawiasz w panelu: **Workers & Pages → ezoezo → Settings → Variables and Secrets → Add**, typ **Secret**:
  `FAL_KEY` (klucz fal.ai) oraz `TEAM_PASSWORD` (hasło zespołu). Sekrety nie są nadpisywane przy wdrożeniach.

**Wariant A: przez panel, bez instalowania czegokolwiek**
1. [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages → Create → Worker**. Nazwij go `ezoezo`
   i kliknij **Deploy**.
2. **Edit code**: zastąp całą zawartość treścią pliku [`worker/src/index.js`](worker/src/index.js) i kliknij **Deploy**.
3. **Settings → Variables and Secrets** i dodaj:
   - `FAL_KEY`: typ **Secret**, wartość to klucz z kroku 1,
   - `TEAM_PASSWORD`: typ **Secret**, proste hasło dla zespołu (opcjonalne),
   - `ALLOWED_ORIGINS`: typ Text, na razie `*`,
   - `TEAM_CONTEXT`: typ Text, np. `zespołowi strategii w grupie mediowej Group One` (w celowniku: *komu?*).
4. Skopiuj adres Workera (`https://ezoezo.<twoja-subdomena>.workers.dev`). Po otwarciu w przeglądarce powinien pokazać
   `{"ok":true,"name":"ezoezo"}`.

**Wariant B: wrangler** (Node ≥ 22.12)
```bash
cd worker
npx wrangler login
npx wrangler secret put FAL_KEY
npx wrangler deploy
```
`ALLOWED_ORIGINS` i `TEAM_CONTEXT` są w [`worker/wrangler.toml`](worker/wrangler.toml).

### 3. Strona na GitHub Pages
1. W [`docs/config.js`](docs/config.js) wpisz adres Workera w `workerUrl`.
2. Wypchnij repo na GitHuba. Pages jest darmowe dla repo publicznych. Prywatne repo z Pages wymaga płatnego planu, a sama
   strona i tak jest wtedy publiczna.
3. W repo: **Settings → Pages → Build and deployment → Source: Deploy from a branch → `main` / `/docs`**.
4. Po minucie strona będzie pod `https://<login>.github.io/<nazwa-repo>/`.

### 4. Zamknij Workera dla obcych stron
Ustaw `ALLOWED_ORIGINS` na `https://<login>.github.io`. To sam host, bez ścieżki repo i bez `/` na końcu. Przy imporcie
z GitHuba zmieniasz to w `wrangler.toml`, w wariancie A w panelu. Inne strony nie będą wtedy mogły korzystać z Twojego
Workera, a hasło zespołu odcina przypadkowych gości samej strony.

## Podgląd bez AI i bez kosztów

Dopisz `?demo` do adresu strony. Apka przejdzie cały seans na przykładowych danych.
Lokalnie:
```bash
python -m http.server 8765 --directory docs
# → http://localhost:8765/?demo
```

## Testy

```bash
cd worker
npm test        # Node 18+, bez instalowania paczek; fal.ai jest podmieniony na atrapę
```
Testy sprawdzają przebieg strumienia, „los przesądzony”, zastępców przy awarii modelu, bramki NSFW, walidację danych,
znaki zodiaku na granicach, CORS i proxy obrazków.

Lokalny Worker z prawdziwym fal (Node ≥ 22.12): utwórz `worker/.dev.vars` z liniami `FAL_KEY=...` i `ALLOWED_ORIGINS=*`
(plik jest w `.gitignore`), uruchom `npx wrangler dev`, a w `docs/config.js` tymczasowo ustaw
`workerUrl: "http://localhost:8787"`.

## Jak to zmieniać

**Frontend:** po każdej zmianie `app.js`, `styles.css` albo `config.js` podbij numer `?v=` przy tych plikach
w [`docs/index.html`](docs/index.html). GitHub Pages pozwala przeglądarkom trzymać pliki przez 10 minut, a bez nowego
numeru telefony mogą przez ten czas działać na starej wersji. Najlepiej też, żeby zmiany w Workerze nie psuły
starszej wersji strony.

**Worker:**

Wszystko poniżej jest w [`worker/src/index.js`](worker/src/index.js):
- **`LLM_MODELS`**: pula wróżbitów. Każdy ma `persona` (np. „Madame Algorytma”) i `style`, czyli opis tonu postaci.
- **`IMAGE_MODELS`**: pula malarzy. Funkcja `input()` buduje parametry, bo każdy model ma inne nazwy pól rozmiaru.
- **`systemPrompt` / `userPrompt`**: ton, zasady (m.in. formy neutralne płciowo, zakazane tematy) i format JSON.
- **`MEDIUMS` × `VIBES`**: styl ilustracji, czyli technika (plastelina, pixel art, witraż…) i klimat (surrealizm,
  psychodelia, absurdalny kicz, retro-futuro). Mniej więcej co druga karta dostaje mieszankę dwóch klimatów
  (`VIBE_MIX_CHANCE`). Styl też jest „przesądzony” i widać go na plakietce przy wróżbie.
- **`HEROES` / `ZODIAC_MASCOTS`**: bohater ilustracji, czyli zwierzę z zodiaku w biurze, ożywione przedmioty,
  postać w kapturze albo wolna ręka wróżbity.
- **`IMAGE_RULES`**: reguły doklejane do każdego obrazu (cała powierzchnia, bez ramek i napisów, SFW).
- **`NSFW_THRESHOLD`**: próg klasyfikatora NSFW (domyślnie 0,3).

Zmiana długości którejś listy zmienia „przeznaczenie” wszystkich osób, bo modele wybiera się według hasha modulo
długość listy. Najlepiej ustalić pule przed eventem.

## Dużo osób naraz

Konto fal.ai ma limit równoczesnych zapytań (dashboard: **Settings → Concurrency Limits**). Zależy on od doładowań
z **ostatnich 4 tygodni**: 2 bez doładowań, 10 od 10 $, 20 od 100 $, 30 od 500 $, 40 od 1000 $.
- Worker wysyła wszystko przez kolejkę fal (`queue.fal.run`). Gdy limit jest wyczerpany, zlecenie czeka na wolne
  miejsce, zamiast od razu kończyć się błędem. Telefon pokazuje wtedy miejsce w kolejce.
- Jedna karta zajmuje miejsce mniej więcej przez 30–60 s (wróżba, potem obraz). Przy limicie 10 i 30 osobach
  klikających w tej samej chwili ostatni poczekają ok. 2–3 minut.
- Jeśli od ostatniego doładowania minie ponad 4 tygodnie, limit spada do 2. Przed eventem warto doładować konto.
- Cloudflare (plan darmowy) i GitHub Pages przy takiej skali nie są ograniczeniem.

## Bezpieczeństwo

- **Hasło zespołu**: Worker odrzuca zapytania bez poprawnego `TEAM_PASSWORD` (401), zanim cokolwiek wyśle do fal.
- **Klucz**: jest tylko w Workerze. Worker woła wyłącznie modele z list powyżej, więc nie działa jak otwarte proxy do fal.
- **Dane wejściowe**: imię i nazwisko mogą zawierać tylko litery, spacje, `-`, `'` i `.` (maks. 40 znaków), a data musi
  istnieć. Użytkownik nie wpisuje promptu, bo prompt składa Worker.
- **Obrazy NSFW**, cztery warstwy:
  1. prompt obrazu pisze LLM według sztywnych reguł (postacie w pełni ubrane, bez przemocy), a Worker dokleja styl
     „strictly safe for work”,
  2. w każdym modelu włączony jest safety checker, a gdzie się da, najostrzejszy `safety_tolerance: "1"` i negative prompt,
  3. obraz z flagą `has_nsfw_concepts` jest odrzucany,
  4. każdy obraz przechodzi przez niezależny klasyfikator `fal-ai/imageutils/nsfw` ($0.001). Przy wyniku ≥ progu albo
     błędzie klasyfikatora obraz jest odrzucany (fail-closed) i maluje kolejny model.
- **Dane osobowe**: nic nie jest zapisywane. Imię, nazwisko i dzień urodzin trafiają w prompcie do fal.ai → OpenRouter →
  dostawcy wylosowanego modelu. Logi błędów Workera (podgląd: `wrangler tail`) mogą zawierać fragmenty odpowiedzi fal.

## Koszty orientacyjnie

Na jedną kartę składają się: wróżba (od ułamka centa do ok. 1 centa), obraz ($0.03–0.15; najdroższy jest Nano Banana Pro)
i kontrola NSFW ($0.001). Średnio wychodzi ok. 5–10 centów, więc 100 kart to mniej więcej 5–10 $. Ceny według stron
modeli w fal.ai z grudnia 2026.

## Struktura

```
docs/            frontend (GitHub Pages)
  index.html
  styles.css
  app.js         logika, strumień NDJSON, eksport PNG, tryb demo
  config.js      adres Workera
worker/          Cloudflare Worker
  src/index.js   cały backend w jednym pliku (łatwo wkleić w panelu Cloudflare)
  test/          testy (node --test)
  wrangler.toml
```
