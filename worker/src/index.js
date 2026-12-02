/**
 * EzoEzo — Cloudflare Worker
 *
 * - przechowuje klucz fal.ai (secret FAL_KEY), żeby nie trafił do przeglądarki,
 * - na podstawie imienia, nazwiska i dnia urodzin „los przesądzony” wybiera:
 *   model LLM (wróżbita), model obrazów (malarz), kartę Wielkich Arkanów i seed obrazu,
 * - zwraca wynik jako strumień NDJSON: meta → fortune → image → done,
 * - udostępnia /img — proxy obrazków z CDN fal (potrzebne do eksportu karty do PNG),
 * - udostępnia /speech — wróżba czytana na głos głosem wróżbity (ElevenLabs przez fal).
 *
 * Zmienne (wrangler.toml / panel Cloudflare):
 *   FAL_KEY          (secret)  klucz API fal.ai
 *   ALLOWED_ORIGINS  (var)     np. "https://twoj-login.github.io" albo "*" (lista po przecinku)
 *   TEAM_CONTEXT     (var)     komu wróżymy, w celowniku, np. "zespołowi strategii w grupie mediowej Group One"
 *   TEAM_PASSWORD    (secret)  opcjonalne proste hasło zespołu (wielkość liter bez znaczenia)
 */

// ─── Pule modeli ─────────────────────────────────────────────────────────────
// LLM-y wołane przez fal → OpenRouter (endpoint "openrouter/router").
// Każdy model gra inną postać wróżbity — persona i styl trafiają do promptu systemowego.
const LLM_MODELS = [
  {
    id: "anthropic/claude-sonnet-5.5",
    label: "Claude Sonnet 5.5",
    persona: "Madame Algorytma",
    voice: "Charlotte", // głos lektora (ElevenLabs)
    voiceTag: "[dramatically]", // sposób mówienia (tag Eleven v3)
    style: "teatralna dama w woalce i z pierścieniami na każdym palcu; mówi z przesadną egzaltacją, wzdycha, robi dramatyczne pauzy (…) i wtrąca „voilà!” oraz „oh là là”",
  },
  {
    id: "anthropic/claude-haiku-5.5",
    label: "Claude Haiku 5.5",
    persona: "Mistrz Haiku",
    voice: "Bill", // głos lektora (ElevenLabs)
    voiceTag: "[calmly]", // sposób mówienia (tag Eleven v3)
    style: "wróżbita-minimalista; mówi zwięźle i enigmatycznie, a w wejściu recytuje krótkie haiku (5-7-5 sylab) o życiu agencji",
  },
  {
    id: "openai/gpt-6.2-sol",
    label: "GPT-6.2 Sol",
    persona: "Wielki Solariusz",
    voice: "Brian", // głos lektora (ElevenLabs)
    voiceTag: "[epic movie trailer voice]", // sposób mówienia (tag Eleven v3)
    style: "patetyczny wróżbita słońca; mówi jak lektor zwiastuna kinowego („W świecie, w którym deadline był wczoraj…”), wszystko jest EPICKIE",
  },
  {
    id: "openai/gpt-6-luna",
    label: "GPT-6 Luna",
    persona: "Pani Luna z Działu Księżycowego",
    voice: "Lily", // głos lektora (ElevenLabs)
    voiceTag: "[dreamy]", // sposób mówienia (tag Eleven v3)
    style: "rozmarzona wróżka z nocnej zmiany; wszystko tłumaczy fazami księżyca, rozmarza się w pół zdania i ziewa („…ooaa, przepraszam”)",
  },
  {
    id: "google/gemini-3.8-flash",
    label: "Gemini 3.8 Flash",
    persona: "Bliźniaczy Wieszcz",
    voice: "Callum", // głos lektora (ElevenLabs)
    voiceTag: "[mischievously]", // sposób mówienia (tag Eleven v3)
    style: "dwóch wróżbitów w jednym ciele (jak przystało na Bliźnięta); mówią w liczbie mnogiej, czasem sobie przerywają i poprawiają się nawzajem",
  },
  {
    id: "x-ai/grok-4.7",
    label: "Grok 4.7",
    persona: "Grok Przenikliwy",
    voice: "Chris", // głos lektora (ElevenLabs)
    voiceTag: "[sarcastically]", // sposób mówienia (tag Eleven v3)
    style: "wróżbita z dystansem i lekką ironią, ale zawsze życzliwy; komentuje własne przepowiednie jak stand-uper i puszcza oko do publiczności",
  },
  {
    id: "deepseek/deepseek-v4.1-flash",
    label: "DeepSeek V4.1 Flash",
    persona: "Głębinowy Jasnowidz",
    voice: "Daniel", // głos lektora (ElevenLabs)
    voiceTag: "[mysteriously]", // sposób mówienia (tag Eleven v3)
    style: "wróżbita z dna oceanu danych; wszystko widzi „bardzo głęboko”, używa metafor nurkowania, ciśnienia i bulgotania („blub…”)",
  },
  {
    id: "qwen/qwen4-max",
    label: "Qwen4 Max",
    persona: "Mędrzec z Góry Benchmarków",
    voice: "George", // głos lektora (ElevenLabs)
    voiceTag: "[wise, slow]", // sposób mówienia (tag Eleven v3)
    style: "stary mędrzec; sypie przysłowiami, które wymyśla na poczekaniu („Kto brief czyta do końca, ten rebriefu nie zazna”)",
  },
  {
    id: "z-ai/glm-5.3",
    label: "GLM 5.3",
    persona: "Profesor Astrologii Stosowanej",
    voice: "Eric", // głos lektora (ElevenLabs)
    voiceTag: "[professorial]", // sposób mówienia (tag Eleven v3)
    style: "wróżbita-akademik; wróży „na podstawie danych”, powołuje się na wymyślone badania („n = 3 gwiazdy, p < 0,05”) i przypisy",
  },
  {
    id: "moonshotai/kimi-k3",
    label: "Kimi K3",
    persona: "Kimi od Kryształowej Kuli",
    voice: "Liam", // głos lektora (ElevenLabs)
    voiceTag: "[excited]", // sposób mówienia (tag Eleven v3)
    style: "entuzjastyczny wróżbita-influencer; mówi jak youtuber („Hejka, Wszechświecie!”, „zostaw suba gwiazdom”), wszystko jest „mega”",
  },
  {
    id: "mistralai/mistral-large-4-0",
    label: "Mistral Large 4",
    persona: "Mistral, Wiatr Przeznaczenia",
    voice: "River", // głos lektora (ElevenLabs)
    voiceTag: "[softly]", // sposób mówienia (tag Eleven v3)
    style: "wróżbita-wiatr znad Prowansji; przepowiednie „przywiewa”, szumi, nagle zmienia kierunek, wszystko pachnie lawendą",
  },
  {
    id: "minimax/minimax-m3",
    label: "MiniMax M3",
    persona: "Wróżbita MiniMax",
    voice: "Roger", // głos lektora (ElevenLabs)
    voiceTag: "[confidently]", // sposób mówienia (tag Eleven v3)
    style: "wróżbita-konsultant; każdą przepowiednię ocenia w skali od mini do maxi i kończy „rekomendacją dla klienta”",
  },
];

// Modele obrazów — każdy ma trochę inne parametry rozmiaru, stąd funkcja input().
// Karta ma ilustrację w proporcji 3:4 (pion).
// Bezpieczeństwo: wszędzie włączony safety checker, a tam gdzie się da — najostrzejszy safety_tolerance ("1").
const IMAGE_MODELS = [
  {
    id: "fal-ai/nano-banana-pro",
    label: "Nano Banana Pro",
    input: (prompt, seed) => ({
      prompt, seed, aspect_ratio: "3:4", resolution: "1K", num_images: 1, output_format: "jpeg",
      safety_tolerance: "1",
    }),
  },
  {
    id: "fal-ai/nano-banana-2",
    label: "Nano Banana 2",
    input: (prompt, seed) => ({
      prompt, seed, aspect_ratio: "3:4", resolution: "1K", num_images: 1, output_format: "jpeg",
      safety_tolerance: "1",
    }),
  },
  {
    id: "openai/gpt-image-2",
    label: "GPT Image 2",
    input: (prompt) => ({
      prompt, image_size: "portrait_4_3", quality: "medium", num_images: 1, output_format: "jpeg",
      enable_safety_checker: true,
    }),
  },
  {
    id: "fal-ai/flux-2-max",
    label: "FLUX.2 [max]",
    input: (prompt, seed) => ({
      prompt, seed, image_size: "portrait_4_3", output_format: "jpeg",
      enable_safety_checker: true, safety_tolerance: "1",
    }),
  },
  {
    id: "fal-ai/flux-2-pro",
    label: "FLUX.2 [pro]",
    input: (prompt, seed) => ({
      prompt, seed, image_size: "portrait_4_3", output_format: "jpeg",
      enable_safety_checker: true, safety_tolerance: "1",
    }),
  },
  {
    // Seedream 4.5 wymaga min. 1920 px na bok (albo dużej liczby pikseli), więc podajemy rozmiar wprost.
    id: "fal-ai/bytedance/seedream/v4.5/text-to-image",
    label: "Seedream 4.5",
    input: (prompt, seed) => ({
      prompt, seed, image_size: { width: 1920, height: 2560 }, num_images: 1,
      enable_safety_checker: true,
    }),
  },
  {
    id: "fal-ai/recraft/v4/text-to-image",
    label: "Recraft V4",
    input: (prompt) => ({ prompt, image_size: "portrait_4_3", enable_safety_checker: true }),
  },
  {
    id: "fal-ai/kling-image/v3/text-to-image",
    label: "Kling Image 3",
    input: (prompt) => ({
      prompt, aspect_ratio: "3:4", resolution: "1K", num_images: 1, output_format: "jpeg",
      enable_safety_checker: true, negative_prompt: NEGATIVE_PROMPT,
    }),
  },
];

// Ile modeli próbujemy po kolei, jeśli wylosowany odmówi współpracy.
const MAX_ATTEMPTS = 3;

// Niezależny klasyfikator NSFW na gotowym obrazie ($0.001 / obraz).
// Obraz z prawdopodobieństwem >= progu jest odrzucany i próbujemy kolejnego malarza.
// Jeśli klasyfikator nie odpowie — obraz też odrzucamy (fail-closed).
const NSFW_CHECK_ENDPOINT = "fal-ai/imageutils/nsfw";
const NSFW_THRESHOLD = 0.3;

const NEGATIVE_PROMPT =
  "nudity, nsfw, sexual content, suggestive pose, lingerie, cleavage, gore, blood, violence, weapons, horror, " +
  "text, letters, words, numbers, title, caption, label, banner, plaque, frame, border, card, watermark";

// ─── Styl ilustracji: każda karta inna (technika × klimat, czasem mieszanka dwóch klimatów) ──
const VIBES = [
  { label: "surrealizm", prompt: "a surrealist dreamscape with impossible physics, melting and floating objects, uncanny scale shifts and dream logic" },
  { label: "psychodelia", prompt: "a psychedelic 1970s poster vibe with acid neon colors, kaleidoscopic patterns, swirling op-art waves and glowing auras" },
  { label: "absurdalny kicz", prompt: "absurd over-the-top kitsch with glitter, rainbows, lens flares, cheesy stock-photo staging and maximalist decorations" },
  { label: "retro-futuro", prompt: "retro-futurism with 1980s chrome airbrush, vaporwave pastel gradients, a synthwave sunset grid and vintage sci-fi paperback cover energy" },
];
const MEDIUMS = [
  { label: "plastelina", prompt: "a claymation diorama with handmade plasticine characters, visible fingerprints and stop-motion set lighting" },
  { label: "pixel art", prompt: "richly detailed 16-bit pixel art" },
  { label: "olej renesansowy", prompt: "a Renaissance oil painting with dramatic chiaroscuro and museum-masterpiece gravitas" },
  { label: "witraż", prompt: "a luminous stained glass window with bold lead lines" },
  { label: "airbrush", prompt: "a glossy 1980s airbrush illustration" },
  { label: "zabawki 3D", prompt: "a glossy 3D render of toy-like vinyl figures in soft studio light" },
  { label: "kolaż", prompt: "a mixed-media paper collage with cut-out shapes and torn edges" },
  { label: "drzeworyt", prompt: "a vibrant multicolor woodblock print" },
  { label: "akwarela", prompt: "a vivid, splashy watercolor" },
  { label: "komiks", prompt: "bold retro comic book art with halftone dots and thick ink outlines" },
  { label: "risograf", prompt: "a grainy risograph print with fluorescent inks" },
  { label: "haft", prompt: "an intricate embroidered tapestry with visible stitches" },
];
// Szansa (z 5), że karta dostanie mieszankę dwóch klimatów zamiast jednego.
const VIBE_MIX_CHANCE = 2;

// Bohater ilustracji — też z „przesądzonego” losu, żeby karty się różniły.
const ZODIAC_MASCOTS = {
  Baran: "an anthropomorphic ram",
  Byk: "an anthropomorphic bull",
  "Bliźnięta": "two identical twin owls",
  Rak: "an anthropomorphic crab",
  Lew: "an anthropomorphic lion",
  Panna: "an elegant swan wearing a wheat crown",
  Waga: "a living set of brass balance scales with tiny arms and legs",
  Skorpion: "an anthropomorphic scorpion",
  Strzelec: "a horse archer with a bow",
  "Koziorożec": "a sea-goat (a mountain goat with a fish tail)",
  Wodnik: "an otter carrying a water jug",
  Ryby: "two fish swimming in opposite directions",
};
// Ożywione przedmioty — każda karta dostaje inną parę (podanie stałych przykładów kończyło się tym,
// że LLM kopiował je co do słowa i karty wyglądały podobnie).
const LIVING_OBJECTS = [
  "a spreadsheet dragon", "a coffee-mug oracle", "a cyclops projector", "a stapler crocodile",
  "a philosopher office printer", "a flock of origami sticky-note birds", "a knight in laptop armor",
  "a hot-air balloon made of pie charts", "a sea serpent made of tangled cables",
  "a whiteboard that opens like a portal", "a calendar walking on clock legs", "a submarine shaped like a USB stick",
  "a carousel of swivel chairs", "a giant rubber duck consultant", "a headset-wearing octopus switchboard",
  "a paper-clip giraffe",
];
function livingObjects(fate) {
  const n = LIVING_OBJECTS.length;
  const i = fate.seed % n;
  const j = (i + 1 + ((fate.seed >>> 8) % (n - 1))) % n;
  return `${LIVING_OBJECTS[i]} and ${LIVING_OBJECTS[j]}`;
}

const HEROES = [
  (zodiac) => `${ZODIAC_MASCOTS[zodiac.name]} (the zodiac mascot of this person) dressed for the office and doing something absurd`,
  (zodiac, fate) => `office objects come to life as the main characters: ${livingObjects(fate)}`,
  () => "a stylized, gender-neutral, faceless hooded figure in modest robes",
  () => "any main character you like — creature, object or figure — be wildly inventive",
];

// Wspólne reguły doklejane do każdego obrazu.
// Uwaga: celowo bez słów „tarot” i „card” — modele (zwłaszcza Kling) malowały wtedy całą kartę
// z własną ramką i zniekształconym podpisem, a ramkę i tytuł dokłada przecież frontend.
const IMAGE_RULES =
  "Bold, eye-catching, wildly imaginative vertical composition. " +
  "Full-bleed scene that fills the entire canvas edge to edge: no ornamental frame, no border, no banner, " +
  "no title plaque, no speech bubbles, no lettering of any kind — absolutely no text, letters or numbers anywhere. " +
  "Strictly safe for work and family friendly: any human-like figures are stylized, faceless and fully clothed; " +
  "nothing suggestive, no gore or violence.";

function pickStyle(fate) {
  const medium = MEDIUMS[fate.mediumIndex];
  const vibes = [VIBES[fate.vibeIndex]];
  if (fate.mixRoll % 5 < VIBE_MIX_CHANCE) {
    vibes.push(VIBES[(fate.vibeIndex + 1 + ((fate.mixRoll >>> 8) % (VIBES.length - 1))) % VIBES.length]);
  }
  return {
    label: [medium.label, ...vibes.map((v) => v.label)].join(" × "),
    prompt: `Art style: ${medium.prompt}, in ${vibes.map((v) => v.prompt).join(", mashed up with ")}.`,
  };
}

// LLM-y mimo instrukcji czasem piszą „tarot card” — usuwamy to, zanim prompt trafi do malarza.
function sanitizeImagePrompt(prompt) {
  return prompt
    .replace(/\b(major\s+arcana|tarot(\s+cards?)?|playing\s+cards?)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

// ─── Tarot i zodiak ──────────────────────────────────────────────────────────
const ARCANA = [
  "Głupiec", "Mag", "Kapłanka", "Cesarzowa", "Cesarz", "Hierofant", "Kochankowie", "Rydwan",
  "Moc", "Pustelnik", "Koło Fortuny", "Sprawiedliwość", "Wisielec", "Śmierć", "Umiarkowanie",
  "Diabeł", "Wieża", "Gwiazda", "Księżyc", "Słońce", "Sąd Ostateczny", "Świat",
];
const ROMAN = [
  "0", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X",
  "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX", "XX", "XXI",
];
const MONTHS_GENITIVE = [
  "stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca",
  "lipca", "sierpnia", "września", "października", "listopada", "grudnia",
];
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

// [ostatni dzień znaku w danym miesiącu, nazwa, symbol] — indeks = miesiąc - 1
const ZODIAC_BY_MONTH = [
  [19, "Koziorożec", "♑"], [18, "Wodnik", "♒"], [20, "Ryby", "♓"], [19, "Baran", "♈"],
  [20, "Byk", "♉"], [20, "Bliźnięta", "♊"], [22, "Rak", "♋"], [22, "Lew", "♌"],
  [22, "Panna", "♍"], [22, "Waga", "♎"], [21, "Skorpion", "♏"], [21, "Strzelec", "♐"],
];

function zodiacFor(day, month) {
  const [lastDay, name, symbol] = ZODIAC_BY_MONTH[month - 1];
  if (day <= lastDay) return { name, symbol };
  const [, nextName, nextSymbol] = ZODIAC_BY_MONTH[month % 12];
  return { name: nextName, symbol: nextSymbol };
}


// ─── Walidacja i „los przesądzony” ───────────────────────────────────────────
const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M}' .\-]{0,39}$/u;

function cleanName(value) {
  return String(value ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
}

function validateInput(body) {
  const firstName = cleanName(body?.firstName);
  const lastName = cleanName(body?.lastName);
  const day = Number(body?.day);
  const month = Number(body?.month);

  if (!NAME_RE.test(firstName)) return { error: "Podaj imię (same litery, maks. 40 znaków)." };
  if (!NAME_RE.test(lastName)) return { error: "Podaj nazwisko (same litery, maks. 40 znaków)." };
  if (!Number.isInteger(month) || month < 1 || month > 12) return { error: "Wybierz miesiąc urodzin." };
  if (!Number.isInteger(day) || day < 1 || day > DAYS_IN_MONTH[month - 1]) {
    return { error: "Taki dzień nie istnieje nawet w kalendarzu agencyjnym." };
  }
  return { firstName, lastName, day, month };
}

// Normalizacja, żeby „Łukasz”, „lukasz” i „ŁUKASZ ” dawały ten sam los.
function normalizeForFate(s) {
  return s
    .replace(/ł/g, "l")
    .replace(/Ł/g, "L")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function fateKey({ firstName, lastName, day, month }) {
  return `${normalizeForFate(firstName)}|${normalizeForFate(lastName)}|${day}-${month}`;
}

async function computeFate(person) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(fateKey(person)));
  const v = new DataView(digest);
  return {
    llmIndex: v.getUint32(0) % LLM_MODELS.length,
    imageIndex: v.getUint32(4) % IMAGE_MODELS.length,
    arcanaIndex: v.getUint32(8) % ARCANA.length,
    seed: v.getUint32(12) & 0x7fffffff,
    mediumIndex: v.getUint32(16) % MEDIUMS.length,
    vibeIndex: v.getUint32(20) % VIBES.length,
    mixRoll: v.getUint32(24),
    heroIndex: v.getUint32(28) % HEROES.length,
  };
}

// Kolejność prób: najpierw wylosowany model, potem kolejne z listy (też deterministycznie).
function candidates(list, start) {
  const out = [];
  for (let i = 0; i < Math.min(MAX_ATTEMPTS, list.length); i++) out.push(list[(start + i) % list.length]);
  return out;
}

const publicModel = (m) => (m.persona ? { id: m.id, label: m.label, persona: m.persona } : { id: m.id, label: m.label });

// ─── fal.ai ──────────────────────────────────────────────────────────────────
// Wszystko idzie przez kolejkę fal (queue.fal.run), a nie synchronicznie (fal.run). Konto ma limit
// równoczesnych zapytań (zależny od doładowań), a przy jego przekroczeniu wywołanie synchroniczne od razu
// dostaje 429. Zlecenie w kolejce po prostu czeka na wolne miejsce, więc tłum na integracji tylko spowalnia
// karty, zamiast kończyć się błędem „wszyscy wróżbici są na callu”.
const FAL_QUEUE = "https://queue.fal.run";
// Zapas, gdyby strumień statusów się urwał: odpytywanie z rosnącą przerwą (łącznie ok. 1,5 min).
// Mało prób celowo — darmowy plan Workerów ma limit 50 zapytań wychodzących na jedno wywołanie.
const POLL_DELAYS_MS = [1000, 2000, 3000, 5000, 8000, 10000, 10000, 10000, 10000, 10000, 10000, 10000];

async function falRun(env, endpointId, input, timeoutMs, onStatus) {
  const signal = AbortSignal.timeout(timeoutMs);
  const auth = { Authorization: `Key ${env.FAL_KEY}` };
  const job = await falJson(endpointId, `${FAL_QUEUE}/${endpointId}`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal,
  });
  if (!job?.status_url || !job?.response_url) throw new Error(`fal ${endpointId}: kolejka nie zwróciła adresów zlecenia`);
  try {
    await waitForJob(job, auth, signal, onStatus);
  } catch (err) {
    // Skoro już nie czekamy, nie zostawiamy zlecenia w kolejce (zablokowałoby miejsce innym).
    if (job.cancel_url) {
      await fetch(job.cancel_url, { method: "PUT", headers: auth, signal: AbortSignal.timeout(5000) }).catch(() => {});
    }
    throw err;
  }
  return falJson(endpointId, job.response_url, { headers: auth, signal });
}

async function falJson(endpointId, url, init) {
  const res = await fetch(url, init);
  const text = await res.text();
  if (!res.ok) throw new Error(`fal ${endpointId} HTTP ${res.status}: ${text.slice(0, 300)}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`fal ${endpointId}: odpowiedź nie jest JSON-em`);
  }
}

async function waitForJob(job, auth, signal, onStatus) {
  // 1) Jedno długie połączenie SSE: fal wysyła kolejne statusy (IN_QUEUE z pozycją, IN_PROGRESS) aż do COMPLETED.
  try {
    const res = await fetch(`${job.status_url}/stream`, { headers: { ...auth, Accept: "text/event-stream" }, signal });
    if (res.ok && res.body) {
      if (await readStatusStream(res.body, onStatus)) return;
    } else {
      await res.body?.cancel();
    }
  } catch (err) {
    if (signal.aborted) throw err;
    console.error("[fal] strumień statusu nie zadziałał, przechodzę na odpytywanie:", err?.message || err);
  }
  // 2) Zapas: zwykłe odpytywanie statusu.
  for (const delay of POLL_DELAYS_MS) {
    const status = await falJson("status", job.status_url, { headers: auth, signal });
    onStatus?.(status);
    if (status?.status === "COMPLETED") return;
    await sleep(delay, signal);
  }
  throw new Error("fal: zlecenie nie skończyło się w wyznaczonym czasie");
}

// Zwraca true, gdy strumień doszedł do COMPLETED; false, gdy urwał się wcześniej.
async function readStatusStream(body, onStatus) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return false;
      buffer += value;
      let nl;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        let status;
        try {
          status = JSON.parse(line.slice(5));
        } catch {
          continue;
        }
        onStatus?.(status);
        if (status?.status === "COMPLETED") return true;
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });
}

function systemPrompt(env, model) {
  const team = (env.TEAM_CONTEXT || "zespołowi strategii w agencji mediowej").trim();
  return `Jesteś wróżbitą o pseudonimie „${model.persona}” i od lat stawiasz tarota ${team}.
Twoja postać: ${model.style}.
Grasz tę postać na całego — jak przesadnie przejęty wróżbita z jarmarku, który przypadkiem dostał etat w agencji: teatralne pauzy, wykrzykniki, „widzę… widzę…!”, kryształowa kula, fusy z kawy, gwiazdy i świece, a wszystko przemieszane z korpomową.
Branżowy humor, z którego czerpiesz: briefy i rebriefy, KPI, mediaplany, pitche, deadline'y „na wczoraj”, prezentacje na 80 slajdów, insighty, persony, lejki, zasięg, GRP, CPM, benchmarki, Excel z dwunastoma zakładkami, „szybkie calle”, Q4, klient, który zmienia zdanie, plik „final_v7_OSTATECZNY.pptx”.

Zasady:
- Piszesz wyłącznie po polsku, lekko i z przymrużeniem oka. Dozwolone są branżowe anglicyzmy (brief, call, KPI) i zwroty wynikające z Twojej postaci — poza tym żadnych wtrąceń w innych językach ani alfabetach.
- Wróżba jest życzliwa: śmiejesz się z sytuacji z życia agencji, nigdy z osoby.
- Nie poruszasz tematów: zdrowie, śmierć, ciąża, związki i życie uczuciowe, seks, wygląd, wiek, prywatne pieniądze, polityka, religia.
- Nie znasz płci osoby, której wróżysz. Zwracasz się do niej w 2. osobie formami neutralnymi („czeka Cię”, „Twoja intuicja”, „gwiazdy Ci sprzyjają”); unikasz wobec niej czasowników w czasie przeszłym i przymiotników z rodzajem męskim lub żeńskim. O sobie (jako postaci) możesz mówić dowolnie.
- Możesz życzliwie bawić się imieniem (literami, brzmieniem).
- Karty o groźnych nazwach (Śmierć, Wisielec, Diabeł, Wieża) interpretujesz wyłącznie pozytywnie i zabawnie — np. jako koniec starego mediaplanu albo pokusa dodania jeszcze jednego slajdu.
- Przepowiednia dotyczy najbliższego kwartału w pracy i drobnych przyjemności poza nią.
- Opis ilustracji (image_prompt) ma być maksymalnie odjechany i absurdalny, ale w 100% bezpieczny do pokazania w biurze: zwierzęta i ożywione przedmioty jak najbardziej, postacie ludzkie stylizowane, bez twarzy i w pełni ubrane; nic erotycznego ani sugestywnego, żadnej przemocy, krwi ani grozy.
- Odpowiadasz WYŁĄCZNIE poprawnym obiektem JSON — bez markdownu, bez komentarzy, bez tekstu przed ani po.`;
}

function userPrompt(person, reading, art) {
  return `Postaw kartę dla tej osoby:
- Imię i nazwisko: ${person.firstName} ${person.lastName}
- Urodziny: ${person.day} ${MONTHS_GENITIVE[person.month - 1]} (rok to słodka tajemnica)
- Znak zodiaku: ${reading.zodiac.name}
- Wylosowana karta Wielkich Arkanów: ${reading.arcana.number} – ${reading.arcana.name}
- Bohater ilustracji (przesądzony): ${art.hero}
- Styl ilustracji (dobierze go malarz, nie opisuj go): ${art.style.label}

Zwróć obiekt JSON o dokładnie takiej strukturze:
{
  "intro": "teatralne wejście Twojej postaci: 1–2 zdania w pierwszej osobie, zanim zdradzisz wróżbę",
  "card_title": "nazwa karty: branżowa przeróbka wylosowanego arkanu, maks. 4 słowa (np. „Pustelnik Excela”, „Koło Fortuny Budżetów”)",
  "motto": "jedno krótkie, chwytliwe zdanie na kartę, maks. 12 słów",
  "fortune": "wróżba w stylu Twojej postaci: 5–7 zdań w dwóch akapitach rozdzielonych \\n\\n; nawiąż do znaku zodiaku, wylosowanej karty i życia zespołu strategii",
  "omens": {
    "lucky_kpi": "szczęśliwy KPI na najbliższy kwartał (krótko, zabawnie)",
    "talisman": "biurowy talizman — przedmiot (krótko)",
    "avoid": "czego unikać (krótko)",
    "best_time": "najlepsza pora na ważny call (krótko)"
  },
  "image_prompt": "IN ENGLISH, 50–90 words: describe ONLY the painted scene. Main character: the hero given above. Take one motif from your fortune and push it into a wildly absurd, surreal twist (impossible scale, things floating or melting, office objects behaving like mythical beasts, weather made of sticky notes…) — loosely echoing the drawn card's symbolism, mixed with agency-life props (charts, sticky notes, laptops, coffee cups, media plans). Be bold and unexpected, not generic. Do NOT describe the art style or medium. Do NOT use the words tarot, card, arcana, frame, title or the English name of the card. Any human-like figure is stylized, gender-neutral, faceless and fully clothed. Strictly safe for work. No text, letters or numbers in the scene."
}`;
}

function parseFortune(raw) {
  if (typeof raw !== "string") throw new Error("LLM nie zwrócił tekstu");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("LLM nie zwrócił JSON-a");
  const obj = JSON.parse(raw.slice(start, end + 1));

  const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const omens = obj.omens && typeof obj.omens === "object" ? obj.omens : {};
  const fortune = {
    intro: str(obj.intro, 400),
    card_title: str(obj.card_title, 60),
    motto: str(obj.motto, 180),
    fortune: str(obj.fortune, 2000),
    omens: {
      lucky_kpi: str(omens.lucky_kpi, 140),
      talisman: str(omens.talisman, 140),
      avoid: str(omens.avoid, 140),
      best_time: str(omens.best_time, 140),
    },
    image_prompt: str(obj.image_prompt, 1200),
  };
  if (!fortune.card_title || !fortune.fortune || !fortune.image_prompt) {
    throw new Error("LLM zwrócił niekompletny JSON");
  }
  return fortune;
}

async function writeFortune(env, model, person, reading, art, onStatus) {
  const data = await falRun(
    env,
    "openrouter/router",
    {
      model: model.id,
      system_prompt: systemPrompt(env, model),
      prompt: userPrompt(person, reading, art),
      temperature: 0.9,
      max_tokens: 3000,
      enable_safety_checker: true,
    },
    240_000, // z zapasem na czekanie w kolejce fal
    onStatus,
  );
  if (data?.error) throw new Error(`LLM ${model.id}: ${data.error}`);
  return parseFortune(data?.output);
}

async function paintCard(env, model, imagePrompt, seed, stylePrompt, onStatus) {
  const prompt = `${sanitizeImagePrompt(imagePrompt)}\n\n${stylePrompt}\n${IMAGE_RULES}`;
  const data = await falRun(env, model.id, model.input(prompt, seed), 300_000, onStatus);
  const url = data?.images?.[0]?.url;
  if (typeof url !== "string" || !url) throw new Error(`${model.id}: brak obrazu w odpowiedzi`);

  // Bramka 1: flaga z safety checkera modelu (część modeli ją zwraca).
  if (Array.isArray(data.has_nsfw_concepts) && data.has_nsfw_concepts.some(Boolean)) {
    throw new Error(`${model.id}: safety checker modelu oznaczył obraz jako NSFW`);
  }
  // Bramka 2: niezależny klasyfikator NSFW (fail-closed — błąd klasyfikatora też odrzuca obraz).
  const check = await falRun(env, NSFW_CHECK_ENDPOINT, { image_url: url }, 90_000);
  const p = Number(check?.nsfw_probability);
  if (!Number.isFinite(p)) throw new Error(`${model.id}: klasyfikator NSFW nie zwrócił wyniku`);
  if (p >= NSFW_THRESHOLD) throw new Error(`${model.id}: obraz odrzucony przez klasyfikator NSFW (p=${p.toFixed(2)})`);
  return url;
}

// ─── HTTP ────────────────────────────────────────────────────────────────────
// ─── Lektor: wróżba czytana głosem wróżbity ──────────────────────────────────
// Każdy wróżbita z LLM_MODELS ma swój głos (`voice`) i sposób mówienia (`voiceTag`, tag Eleven v3 w nawiasie
// kwadratowym — model go nie czyta, tylko gra). Najpierw Eleven v3 (najbardziej aktorski), a gdy zawiedzie —
// Multilingual v2 (bez tagów, bo tamten przeczytałby je na głos).
// Worker nie czyta dowolnego tekstu: czyta tylko wróżbę, którą sam napisał (podpisany token) albo kartę z galerii.
const TTS_MODELS = [
  { id: "fal-ai/elevenlabs/tts/eleven-v3", tags: true, input: (text, voice) => ({ text, voice, language_code: "pl" }) },
  { id: "fal-ai/elevenlabs/tts/multilingual-v2", tags: false, input: (text, voice) => ({ text, voice }) },
];
const TTS_DEFAULT_VOICE = "George";
const SPEECH_TOKEN_TTL_MS = 48 * 3600 * 1000;
const SPEECH_MAX_CHARS = 3500;
const OMEN_LABELS = {
  lucky_kpi: "Szczęśliwy KPI",
  talisman: "Biurowy talizman",
  avoid: "Unikaj",
  best_time: "Pora na ważny call",
};

// Tekst do przeczytania: wejście wróżbity, karta, motto, wróżba i omeny.
function speechText(fortune) {
  const end = (t) => (/[.!?…]$/.test(t) ? t : `${t}.`);
  const clean = (v) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
  const parts = [];
  if (clean(fortune?.intro)) parts.push(end(clean(fortune.intro)));
  if (clean(fortune?.card_title)) parts.push(`Twoja karta: ${end(clean(fortune.card_title))}`);
  if (clean(fortune?.motto)) parts.push(end(clean(fortune.motto)));
  for (const para of String(fortune?.fortune || "").split(/\n{2,}/)) if (clean(para)) parts.push(end(clean(para)));
  for (const [key, label] of Object.entries(OMEN_LABELS)) {
    const v = clean(fortune?.omens?.[key]);
    if (v) parts.push(`${label}: ${end(v)}`);
  }
  return parts.join("\n\n").slice(0, SPEECH_MAX_CHARS);
}

function speechKey(env) {
  const secret = env.GALLERY_SECRET || env.FAL_KEY;
  return crypto.subtle.importKey(
    "raw", new TextEncoder().encode(`ezoezo-speech|${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"],
  );
}

async function signSpeech(env, data) {
  const payload = new TextEncoder().encode(JSON.stringify({ v: 1, iat: Date.now(), ...data }));
  const sig = await crypto.subtle.sign("HMAC", await speechKey(env), payload);
  return `${bytesToB64url(payload)}.${bytesToB64url(new Uint8Array(sig))}`;
}

async function verifySpeech(env, token) {
  if (typeof token !== "string" || token.length > 20000) return null;
  const [p, s, extra] = token.split(".");
  if (!p || !s || extra !== undefined) return null;
  try {
    const payload = b64urlToBytes(p);
    const ok = await crypto.subtle.verify("HMAC", await speechKey(env), b64urlToBytes(s), payload);
    return ok ? JSON.parse(new TextDecoder().decode(payload)) : null;
  } catch {
    return null;
  }
}

async function readAloud(env, llmId, text) {
  const persona = LLM_MODELS.find((m) => m.id === llmId);
  const voice = persona?.voice || TTS_DEFAULT_VOICE;
  for (const model of TTS_MODELS) {
    const spoken = model.tags && persona?.voiceTag ? `${persona.voiceTag} ${text}` : text;
    try {
      const data = await falRun(env, model.id, model.input(spoken, voice), 180_000);
      const url = data?.audio?.url;
      if (typeof url === "string" && isFalMediaUrl(new URL(url))) return { url, model: model.id, voice };
      throw new Error(`${model.id}: brak nagrania w odpowiedzi`);
    } catch (err) {
      console.error(`[speech] ${model.id} failed:`, err?.message || err);
    }
  }
  return null;
}

async function handleSpeech(request, env, cors) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Nieprawidłowe dane." }, 400, cors);
  }
  if (!passwordOk(body, env)) {
    return json({ error: "Złe hasło zespołu — gwiazdy milczą.", code: "bad_password" }, 401, cors);
  }
  if (!env.FAL_KEY) return json({ error: "Worker nie ma ustawionego sekretu FAL_KEY." }, 500, cors);

  let llmId;
  let text;
  if (body.galleryId !== undefined) {
    // karta z galerii zespołu
    const id = String(body.galleryId);
    if (!galleryEnabled(env) || !GALLERY_ID_RE.test(id)) return json({ error: "Nie ma takiej karty w galerii." }, 404, cors);
    await ensureGallerySchema(env.DB);
    const row = await env.DB.prepare("SELECT data FROM cards WHERE id = ?").bind(id).first();
    if (!row) return json({ error: "Nie ma takiej karty w galerii." }, 404, cors);
    let card;
    try {
      card = JSON.parse(row.data);
    } catch {
      return json({ error: "Ta karta jest nieczytelna." }, 500, cors);
    }
    llmId = card.llm?.id;
    text = speechText(card.fortune);
  } else {
    // świeża wróżba — token podpisany przy jej powstaniu
    const data = await verifySpeech(env, body.token);
    if (!data || data.v !== 1 || typeof data.text !== "string") {
      return json({ error: "Tej wróżby nie napisał żaden z naszych wróżbitów." }, 400, cors);
    }
    if (!(Date.now() - data.iat < SPEECH_TOKEN_TTL_MS)) {
      return json({ error: "Wróżbita już poszedł do domu — postaw nową kartę.", code: "expired" }, 410, cors);
    }
    llmId = data.llm;
    text = data.text.slice(0, SPEECH_MAX_CHARS);
  }
  if (!text) return json({ error: "Ta wróżba nie ma czego czytać." }, 400, cors);

  const audio = await readAloud(env, llmId, text);
  if (!audio) return json({ error: "Wróżbita zachrypł. Spróbuj za chwilę." }, 502, cors);
  return json({ url: audio.url }, 200, cors);
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = String(env.ALLOWED_ORIGINS || "*").split(",").map((s) => s.trim()).filter(Boolean);
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
    "X-Robots-Tag": "noindex, nofollow",
  };
  let ok = true;
  if (allowed.includes("*")) headers["Access-Control-Allow-Origin"] = "*";
  else if (origin && allowed.includes(origin)) headers["Access-Control-Allow-Origin"] = origin;
  else ok = false;
  return { headers, ok };
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...headers, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

// Proste hasło zespołu (sekret TEAM_PASSWORD). Bez sekretu — wstęp wolny.
function passwordOk(body, env) {
  const expected = String(env.TEAM_PASSWORD || "").trim().toLowerCase();
  if (!expected) return true;
  return String(body?.password ?? "").trim().toLowerCase() === expected;
}

async function handleFortune(request, env, ctx, cors) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Nieprawidłowe dane." }, 400, cors);
  }
  if (!passwordOk(body, env)) {
    return json({ error: "Złe hasło zespołu — gwiazdy milczą.", code: "bad_password" }, 401, cors);
  }
  if (!env.FAL_KEY) return json({ error: "Worker nie ma ustawionego sekretu FAL_KEY." }, 500, cors);

  const person = validateInput(body);
  if (person.error) return json({ error: person.error }, 400, cors);

  const fate = await computeFate(person);
  const reading = {
    zodiac: zodiacFor(person.day, person.month),
    arcana: { number: ROMAN[fate.arcanaIndex], name: ARCANA[fate.arcanaIndex] },
  };
  const art = { style: pickStyle(fate), hero: HEROES[fate.heroIndex](reading.zodiac, fate) };
  const llmQueue = candidates(LLM_MODELS, fate.llmIndex);
  const imageQueue = candidates(IMAGE_MODELS, fate.imageIndex);

  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  const send = (event) => writer.write(encoder.encode(JSON.stringify(event) + "\n"));
  // Gdy fal trzyma zlecenie w kolejce, telefon dostaje miejsce w kolejce (1 = następny), a po starcie 0.
  const queueReporter = (stage) => {
    let last = 0;
    return (status) => {
      const position = status?.status === "IN_QUEUE" ? Math.max(0, Number(status.queue_position) || 0) + 1 : 0;
      if (position === last) return;
      last = position;
      send({ type: "queue", stage, position }).catch(() => {});
    };
  };

  const run = async () => {
    try {
      await send({ type: "meta", ...reading, style: art.style.label, llm: publicModel(llmQueue[0]), image: publicModel(imageQueue[0]) });

      // 1) Wróżba
      let fortune = null;
      let llmUsed = null;
      for (const model of llmQueue) {
        try {
          fortune = await writeFortune(env, model, person, reading, art, queueReporter("fortune"));
          llmUsed = model;
          break;
        } catch (err) {
          console.error(`[fortune] ${model.id} failed:`, err?.message || err);
        }
      }
      if (!fortune) {
        await send({ type: "error", stage: "fortune", message: "Wszyscy wróżbici są na callu. Spróbuj za chwilę." });
        return;
      }
      let speechToken = null;
      try {
        speechToken = await signSpeech(env, { llm: llmUsed.id, text: speechText(fortune) });
      } catch (err) {
        console.error("[speech] podpis wróżby nie wyszedł:", err?.message || err);
      }
      await send({
        type: "fortune",
        fortune,
        llm: publicModel(llmUsed),
        substituteFor: llmUsed === llmQueue[0] ? null : publicModel(llmQueue[0]),
        ...(speechToken ? { speechToken } : {}),
      });

      // 2) Ilustracja karty
      let url = null;
      let imageUsed = null;
      for (const model of imageQueue) {
        try {
          url = await paintCard(env, model, fortune.image_prompt, fate.seed, art.style.prompt, queueReporter("image"));
          imageUsed = model;
          break;
        } catch (err) {
          console.error(`[image] ${model.id} failed:`, err?.message || err);
        }
      }
      if (!url) {
        await send({ type: "error", stage: "image", message: "Malarzom skończyła się farba. Spróbuj ponownie." });
        return;
      }
      // Podpisana karta: dopiero gdy ktoś kliknie „Dodaj do galerii zespołu”, trafi z nią do /gallery/add.
      let galleryToken = null;
      if (galleryEnabled(env)) {
        try {
          galleryToken = await signGalleryCard(env, {
            v: 1,
            iat: Date.now(),
            id: await galleryPersonId(env, person),
            person: { firstName: person.firstName, lastName: person.lastName },
            zodiac: reading.zodiac,
            arcana: reading.arcana,
            style: art.style.label,
            fortune: {
              card_title: fortune.card_title, motto: fortune.motto, intro: fortune.intro,
              fortune: fortune.fortune, omens: fortune.omens,
            },
            llm: publicModel(llmUsed),
            image: publicModel(imageUsed),
            imageUrl: url,
          });
        } catch (err) {
          console.error("[gallery] podpis karty nie wyszedł:", err?.message || err);
        }
      }
      await send({
        type: "image",
        url,
        image: publicModel(imageUsed),
        substituteFor: imageUsed === imageQueue[0] ? null : publicModel(imageQueue[0]),
        ...(galleryToken ? { galleryToken } : {}),
      });
      await send({ type: "done" });
    } catch (err) {
      console.error("[run] unexpected:", err?.stack || err);
      try {
        await send({ type: "error", stage: "internal", message: "Kryształowa kula się zawiesiła. Spróbuj ponownie." });
      } catch {
        /* klient już się rozłączył */
      }
    } finally {
      try {
        await writer.close();
      } catch {
        /* jw. */
      }
    }
  };

  ctx.waitUntil(run());
  return new Response(readable, {
    headers: { ...cors, "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}

// Proxy obrazków z CDN fal — przeglądarka potrzebuje nagłówków CORS, żeby narysować obraz na canvasie (eksport PNG).
function isFalMediaUrl(url) {
  if (url.protocol !== "https:") return false;
  const host = url.hostname;
  if (host === "fal.media" || host.endsWith(".fal.media")) return true;
  return host === "storage.googleapis.com" && url.pathname.startsWith("/falserverless/");
}

async function handleImage(request, cors) {
  let target;
  try {
    target = new URL(new URL(request.url).searchParams.get("u") || "");
  } catch {
    return json({ error: "Brak lub zły adres obrazka." }, 400, cors);
  }
  if (!isFalMediaUrl(target)) return json({ error: "Ten adres nie pochodzi z fal.ai." }, 403, cors);

  const upstream = await fetch(target.toString());
  const type = upstream.headers.get("Content-Type") || "";
  if (!upstream.ok || !type.startsWith("image/")) return json({ error: "Nie udało się pobrać obrazka." }, 502, cors);
  return new Response(upstream.body, {
    headers: { ...cors, "Content-Type": type, "Cache-Control": "public, max-age=86400" },
  });
}

// ─── Galeria zespołu (opcjonalna: D1 na dane kart, KV na obrazki) ───────────
// Zapisujemy wyłącznie karty, które ktoś sam doda przyciskiem — bez daty urodzin.
// Worker podpisuje każdą wygenerowaną kartę (HMAC), więc do galerii trafi tylko karta z tego Workera:
// nie da się podmienić tekstu ani wrzucić własnego obrazka.
// Wiązania (wrangler.toml): DB — baza D1, GALLERY_IMAGES — przestrzeń KV.
const GALLERY_TOKEN_TTL_MS = 48 * 3600 * 1000; // na dodanie karty jest 48 h
const GALLERY_MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const GALLERY_LIMIT = 500;
const GALLERY_ID_RE = /^[0-9a-f]{24}$/;

const galleryEnabled = (env) => Boolean(env.DB && env.GALLERY_IMAGES && (env.GALLERY_SECRET || env.FAL_KEY));

function bytesToB64url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlToBytes(text) {
  const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

async function sha256Hex(text) {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}

// Klucz HMAC wyprowadzony z GALLERY_SECRET albo (domyślnie) z FAL_KEY — nie trzeba ustawiać nowego sekretu.
function galleryKey(env) {
  const secret = env.GALLERY_SECRET || env.FAL_KEY;
  return crypto.subtle.importKey(
    "raw", new TextEncoder().encode(`ezoezo-gallery|${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"],
  );
}

// Stały identyfikator osoby w galerii (ponowne dodanie podmienia kartę). HMAC, więc z identyfikatora
// nie da się odgadnąć daty urodzin.
async function galleryPersonId(env, person) {
  const sig = await crypto.subtle.sign("HMAC", await galleryKey(env), new TextEncoder().encode(`person|${fateKey(person)}`));
  return toHex(new Uint8Array(sig).slice(0, 12));
}

async function signGalleryCard(env, card) {
  const payload = new TextEncoder().encode(JSON.stringify(card));
  const sig = await crypto.subtle.sign("HMAC", await galleryKey(env), payload);
  return `${bytesToB64url(payload)}.${bytesToB64url(new Uint8Array(sig))}`;
}

async function verifyGalleryToken(env, token) {
  if (typeof token !== "string" || token.length > 30000) return null;
  const [p, s, extra] = token.split(".");
  if (!p || !s || extra !== undefined) return null;
  try {
    const payload = b64urlToBytes(p);
    const ok = await crypto.subtle.verify("HMAC", await galleryKey(env), b64urlToBytes(s), payload);
    return ok ? JSON.parse(new TextDecoder().decode(payload)) : null;
  } catch {
    return null;
  }
}

let gallerySchemaReady = false;
async function ensureGallerySchema(db) {
  if (gallerySchemaReady) return;
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS cards (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, data TEXT NOT NULL, " +
        "image_key TEXT NOT NULL, delete_hash TEXT NOT NULL)",
    )
    .run();
  gallerySchemaReady = true;
}

const galleryImagePath = (row) => `/gallery/img/${row.id}/${row.created_at}`;

async function handleGallery(request, env, cors, action) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Nieprawidłowe dane." }, 400, cors);
  }
  if (!passwordOk(body, env)) {
    return json({ error: "Złe hasło zespołu — gwiazdy milczą.", code: "bad_password" }, 401, cors);
  }
  if (!galleryEnabled(env)) {
    return json({ error: "Galeria zespołu nie jest jeszcze skonfigurowana.", code: "no_gallery" }, 503, cors);
  }
  await ensureGallerySchema(env.DB);
  if (action === "list") return galleryList(env, cors);
  if (action === "add") return galleryAdd(env, body, cors);
  return galleryDelete(env, body, cors);
}

async function galleryList(env, cors) {
  const { results } = await env.DB
    .prepare("SELECT id, created_at, data FROM cards ORDER BY created_at DESC LIMIT ?")
    .bind(GALLERY_LIMIT)
    .all();
  const cards = [];
  for (const row of results || []) {
    try {
      cards.push({ ...JSON.parse(row.data), id: row.id, createdAt: row.created_at, imagePath: galleryImagePath(row) });
    } catch {
      /* uszkodzony wiersz pomijamy */
    }
  }
  return json({ cards }, 200, cors);
}

async function galleryAdd(env, body, cors) {
  const card = await verifyGalleryToken(env, body.token);
  if (!card || card.v !== 1 || !GALLERY_ID_RE.test(card.id)) {
    return json({ error: "Ta karta nie pochodzi z naszej talii." }, 400, cors);
  }
  if (!(Date.now() - card.iat < GALLERY_TOKEN_TTL_MS)) {
    return json({ error: "Ta karta jest już za stara, żeby trafić do galerii — postaw nową.", code: "expired" }, 410, cors);
  }
  let imageUrl;
  try {
    imageUrl = new URL(card.imageUrl);
  } catch {
    return json({ error: "Karta nie ma obrazka." }, 400, cors);
  }
  if (!isFalMediaUrl(imageUrl)) return json({ error: "Ten obrazek nie pochodzi z fal.ai." }, 400, cors);

  // Kopia obrazka u nas — pliki na CDN fal nie muszą żyć wiecznie.
  const res = await fetch(imageUrl.toString(), { signal: AbortSignal.timeout(30_000) });
  const type = (res.headers.get("Content-Type") || "").split(";")[0].trim();
  if (!res.ok || !type.startsWith("image/")) return json({ error: "Nie udało się pobrać obrazka karty." }, 502, cors);
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength > GALLERY_MAX_IMAGE_BYTES) return json({ error: "Obrazek karty jest za duży." }, 413, cors);

  const createdAt = Date.now();
  const imageKey = `img:${card.id}:${createdAt}`;
  await env.GALLERY_IMAGES.put(imageKey, bytes, { metadata: { type } });

  const previous = await env.DB.prepare("SELECT image_key FROM cards WHERE id = ?").bind(card.id).first();
  const deleteToken = toHex(crypto.getRandomValues(new Uint8Array(16)));
  const { v, iat, id, imageUrl: _source, ...data } = card;
  await env.DB
    .prepare("INSERT OR REPLACE INTO cards (id, created_at, data, image_key, delete_hash) VALUES (?, ?, ?, ?, ?)")
    .bind(id, createdAt, JSON.stringify(data), imageKey, await sha256Hex(deleteToken))
    .run();
  if (previous?.image_key && previous.image_key !== imageKey) {
    await env.GALLERY_IMAGES.delete(previous.image_key).catch(() => {});
  }
  return json({ id, createdAt, deleteToken, imagePath: galleryImagePath({ id, created_at: createdAt }) }, 200, cors);
}

async function galleryDelete(env, body, cors) {
  const id = String(body.id || "");
  const token = String(body.deleteToken || "");
  if (!GALLERY_ID_RE.test(id) || !token) return json({ error: "Nieprawidłowe dane." }, 400, cors);
  const row = await env.DB.prepare("SELECT image_key, delete_hash FROM cards WHERE id = ?").bind(id).first();
  if (!row) return json({ ok: true }, 200, cors);
  if (row.delete_hash !== (await sha256Hex(token))) {
    return json({ error: "Tę kartę może usunąć tylko osoba, która ją dodała (z tego samego telefonu)." }, 403, cors);
  }
  await env.DB.prepare("DELETE FROM cards WHERE id = ?").bind(id).run();
  await env.GALLERY_IMAGES.delete(row.image_key).catch(() => {});
  return json({ ok: true }, 200, cors);
}

// Obrazki galerii są publiczne pod niezgadywalnym adresem (identyfikator HMAC + znacznik czasu),
// więc <img> działa bez hasła. Same obrazki nie zawierają imion — te są tylko w liście za hasłem.
async function galleryImage(env, id, createdAt, cors) {
  if (!galleryEnabled(env) || !GALLERY_ID_RE.test(id) || !/^\d{1,15}$/.test(createdAt)) {
    return json({ error: "Nie ma takiej karty w galerii." }, 404, cors);
  }
  const { value, metadata } = await env.GALLERY_IMAGES.getWithMetadata(`img:${id}:${createdAt}`, { type: "stream" });
  if (!value) {
    // Świeżo dodany obrazek mógł jeszcze nie dotrzeć do tej lokalizacji KV — przeglądarka spróbuje ponownie.
    return new Response("Brak obrazka", { status: 404, headers: { ...cors, "Cache-Control": "no-store" } });
  }
  return new Response(value, {
    headers: {
      ...cors,
      "Content-Type": metadata?.type || "image/jpeg",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}


export default {
  async fetch(request, env, ctx) {
    const { headers: cors, ok: originOk } = corsHeaders(request, env);
    const { pathname } = new URL(request.url);

    // Obrazki galerii ładuje zwykły <img>, a przeglądarka nie wysyła wtedy nagłówka Origin — dlatego ta trasa
    // jest przed kontrolą Origin. Bezpieczeństwo daje niezgadywalny adres, a sam obrazek nie zawiera imion.
    const galleryImg = pathname.match(/^\/gallery\/img\/([0-9a-f]+)\/(\d+)$/);
    if (galleryImg && request.method === "GET") return galleryImage(env, galleryImg[1], galleryImg[2], cors);

    if (request.method === "OPTIONS") return new Response(null, { status: originOk ? 204 : 403, headers: cors });
    if (!originOk) return json({ error: "Ta strona nie ma wstępu do zaświatów." }, 403, cors);

    if (pathname === "/fortune" && request.method === "POST") return handleFortune(request, env, ctx, cors);
    if (pathname === "/img" && request.method === "GET") return handleImage(request, cors);
    if (pathname === "/speech" && request.method === "POST") return handleSpeech(request, env, cors);
    if (request.method === "POST" && pathname === "/gallery/list") return handleGallery(request, env, cors, "list");
    if (request.method === "POST" && pathname === "/gallery/add") return handleGallery(request, env, cors, "add");
    if (request.method === "POST" && pathname === "/gallery/delete") return handleGallery(request, env, cors, "delete");
    if (pathname === "/" && request.method === "GET") return json({ ok: true, name: "ezoezo" }, 200, cors);
    return json({ error: "Nie ma takiej karty w talii." }, 404, cors);
  },
};
