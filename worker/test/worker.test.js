// Testy Workera bez prawdziwego fal.ai — fetch jest podmieniony na atrapę.
// Uruchom: cd worker && npm test   (wystarczy Node 18+, bez instalowania paczek)
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";

if (!globalThis.crypto?.subtle) globalThis.crypto = webcrypto;
const { default: worker } = await import("../src/index.js");

const ENV = { FAL_KEY: "test-key", ALLOWED_ORIGINS: "*", TEAM_CONTEXT: "zespołowi testowemu" };
const ORIGIN = "https://team.github.io";

const FORTUNE = {
  intro: "Widzę… widzę…!",
  card_title: "Gwiazda Mediaplanu",
  motto: "Kto planuje w Q4, ten zbiera w Q1.",
  fortune: "Akapit pierwszy.\n\nAkapit drugi.",
  omens: { lucky_kpi: "CTR 7%", talisman: "żółta karteczka", avoid: "reply all", best_time: "wtorek 10:17" },
  image_prompt: "A whimsical tarot card illustration: a hooded figure holding a glowing media plan",
};

const jsonResponse = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

let calls; // zlecenia wysłane do kolejki fal: { endpoint, url, body, headers }
let requests; // wszystkie fetch-e (np. do sprawdzenia odpytywania statusu)
let behavior;

beforeEach(() => {
  calls = [];
  requests = [];
  behavior = {
    failLlm: [], failImage: [], nsfw: {}, nsfwDown: false,
    override: {}, // endpoint → funkcja zwracająca własną odpowiedź modelu
    queueAhead: 0, // ile osób „przed nami” w kolejce fal
    noStream: false, // strumień statusów niedostępny → Worker musi odpytywać
  };
});

// Wynik modelu fal (to, co zwróciłby endpoint), niezależnie od mechaniki kolejki.
function falEndpoint(endpoint, body) {
  if (behavior.override[endpoint]) return behavior.override[endpoint](body);
  if (endpoint === "openrouter/router") {
    if (behavior.failLlm.includes(body.model)) return new Response("boom", { status: 500 });
    return jsonResponse({ output: "Oto karta:\n```json\n" + JSON.stringify(FORTUNE) + "\n```" });
  }
  if (endpoint === "fal-ai/imageutils/nsfw") {
    if (behavior.nsfwDown) return new Response("down", { status: 503 });
    return jsonResponse({ nsfw_probability: behavior.nsfw[body.image_url] ?? 0.01 });
  }
  if (endpoint.startsWith("fal-ai/elevenlabs/")) {
    if ((behavior.failTts || []).includes(endpoint)) return new Response("hoarse", { status: 500 });
    return jsonResponse({ audio: { url: `https://v3.fal.media/files/${endpoint.replaceAll("/", "_")}.mp3` } });
  }
  if (behavior.failImage.includes(endpoint)) return new Response("nope", { status: 422 });
  return jsonResponse({ images: [{ url: `https://v3.fal.media/files/${endpoint.replaceAll("/", "_")}.jpg` }] });
}

// Atrapa kolejki fal: POST queue.fal.run/<endpoint> → adresy zlecenia; …/status/stream → SSE; …/requests/<id> → wynik.
const QUEUE = "https://queue.fal.run/";
const JOB_RE = /^https:\/\/queue\.fal\.run\/mock-app\/requests\/(\w+)(\/status\/stream|\/status|\/cancel)?$/;
const jobs = new Map();
let jobSeq = 0;

globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  const method = init.method || "GET";
  requests.push({ url, method });

  if (url.startsWith(QUEUE) && method === "POST") {
    const endpoint = url.slice(QUEUE.length);
    const body = JSON.parse(init.body);
    calls.push({ endpoint, url, body, headers: init.headers || {} });
    const id = `req${++jobSeq}`;
    jobs.set(id, await falEndpoint(endpoint, body));
    const base = `${QUEUE}mock-app/requests/${id}`;
    return jsonResponse({
      request_id: id, status_url: `${base}/status`, response_url: base, cancel_url: `${base}/cancel`,
      queue_position: behavior.queueAhead,
    });
  }
  const job = url.match(JOB_RE);
  if (job) {
    const [, id, suffix] = job;
    if (suffix === "/status/stream") {
      if (behavior.noStream) return new Response("nope", { status: 404 });
      const statuses = [];
      for (let p = behavior.queueAhead - 1; p >= 0; p--) statuses.push({ status: "IN_QUEUE", queue_position: p });
      statuses.push({ status: "IN_PROGRESS" }, { status: "COMPLETED" });
      const sse = statuses.map((st) => `event: status\ndata: ${JSON.stringify(st)}\n\n`).join("");
      return new Response(sse, { headers: { "Content-Type": "text/event-stream" } });
    }
    if (suffix === "/status") return jsonResponse({ status: "COMPLETED" });
    if (suffix === "/cancel") return jsonResponse({ status: "CANCELLATION_REQUESTED" });
    return jobs.get(id);
  }
  if (url.startsWith("https://v3.fal.media/")) {
    return new Response(new Uint8Array([0xff, 0xd8, 0xff]), { headers: { "Content-Type": "image/jpeg" } });
  }
  throw new Error(`Nieoczekiwany fetch: ${method} ${url}`);
};

async function callWorker(path, { method = "GET", payload, env = ENV, origin = ORIGIN } = {}) {
  const pending = [];
  const ctx = { waitUntil: (p) => pending.push(p) };
  const headers = { "Content-Type": "application/json" };
  if (origin) headers.Origin = origin;
  const req = new Request(`https://ezoezo.test${path}`, {
    method,
    headers,
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const res = await worker.fetch(req, env, ctx);
  const text = method === "OPTIONS" ? "" : await res.text();
  await Promise.all(pending);
  return { res, text };
}

async function fortune(payload, opts = {}) {
  const { res, text } = await callWorker("/fortune", { method: "POST", payload, ...opts });
  const isStream = (res.headers.get("Content-Type") || "").includes("ndjson");
  const events = isStream ? text.trim().split("\n").map((l) => JSON.parse(l)) : null;
  return { res, events, json: isStream ? null : JSON.parse(text) };
}

const ANNA = { firstName: "Anna", lastName: "Kowalska", day: 15, month: 11 };

test("pełny przebieg: meta → fortune → image → done", async () => {
  const { res, events } = await fortune(ANNA);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "*");
  assert.deepEqual(events.map((e) => e.type), ["meta", "fortune", "image", "done"]);

  const [meta, fort, img] = events;
  assert.deepEqual(meta.zodiac, { name: "Skorpion", symbol: "♏" });
  assert.equal(meta.birthdayNumber, undefined);
  assert.ok(meta.arcana.number && meta.arcana.name);
  assert.ok(meta.llm.persona, "LLM ma personę wróżbity");

  assert.equal(fort.fortune.card_title, "Gwiazda Mediaplanu");
  assert.equal(fort.fortune.intro, "Widzę… widzę…!");
  assert.equal(fort.llm.id, meta.llm.id);
  assert.equal(fort.substituteFor, null);

  assert.match(img.url, /^https:\/\/v3\.fal\.media\//);
  assert.equal(img.image.id, meta.image.id);

  const llmCall = calls.find((c) => c.endpoint === "openrouter/router");
  assert.equal(llmCall.headers.Authorization, "Key test-key");
  assert.equal(llmCall.body.model, meta.llm.id);
  assert.match(llmCall.body.system_prompt, new RegExp(meta.llm.persona));
  assert.match(llmCall.body.system_prompt, /zespołowi testowemu/);
  assert.match(llmCall.body.prompt, /Skorpion/);
  assert.match(llmCall.body.prompt, /Bohater ilustracji/);
  assert.equal(typeof meta.style, "string");
  assert.match(llmCall.body.prompt, new RegExp(`Styl ilustracji.*${meta.style}`));

  const imgCall = calls.find((c) => c.endpoint === meta.image.id);
  assert.match(imgCall.body.prompt, /safe for work/i);
  assert.match(imgCall.body.prompt, /Art style: /);
  assert.match(imgCall.body.prompt, /hooded figure holding a glowing media plan/);
  assert.doesNotMatch(imgCall.body.prompt, /tarot|\bcard\b/i, "do malarza nie trafia „tarot card”");
  const nsfwCall = calls.find((c) => c.endpoint === "fal-ai/imageutils/nsfw");
  assert.equal(nsfwCall.body.image_url, img.url);
});

test("los przesądzony: te same dane (inaczej zapisane) → te same modele i karta", async () => {
  const a = await fortune({ firstName: "Łukasz", lastName: "Żółć-Nowak", day: 3, month: 7 });
  const b = await fortune({ firstName: "  lukasz ", lastName: "ZOLC-NOWAK", day: "3", month: "7" });
  assert.deepEqual(
    { llm: a.events[0].llm, image: a.events[0].image, arcana: a.events[0].arcana, style: a.events[0].style },
    { llm: b.events[0].llm, image: b.events[0].image, arcana: b.events[0].arcana, style: b.events[0].style },
  );
});

test("pula jest wykorzystywana — różne osoby trafiają na różne modele", async () => {
  const llms = new Set();
  const images = new Set();
  const styles = new Set();
  let mixes = 0;
  for (let i = 1; i <= 28; i++) {
    const { events } = await fortune({ firstName: "Osoba", lastName: `Testowa`, day: i, month: 1 });
    llms.add(events[0].llm.id);
    images.add(events[0].image.id);
    styles.add(events[0].style);
    if (events[0].style.split(" × ").length === 3) mixes++;
  }
  assert.ok(styles.size >= 15, `za mało różnych stylów: ${styles.size}`);
  const heroes = new Set(
    calls.filter((c) => c.endpoint === "openrouter/router").map((c) => c.body.prompt.match(/Bohater ilustracji.*$/m)[0]),
  );
  assert.ok(heroes.size >= 10, `za mało różnych bohaterów: ${heroes.size}`);
  assert.ok(mixes >= 4 && mixes <= 20, `mieszanki klimatów powinny być częste, ale nie zawsze: ${mixes}/28`);
  assert.ok(llms.size >= 6, `za mało różnych LLM-ów: ${llms.size}`);
  assert.ok(images.size >= 5, `za mało różnych modeli obrazów: ${images.size}`);
});

test("gdy wylosowany LLM zawiedzie, wróży zastępca", async () => {
  const first = await fortune(ANNA);
  const chosen = first.events[0].llm;
  behavior.failLlm = [chosen.id];
  const { events } = await fortune(ANNA);
  const fort = events.find((e) => e.type === "fortune");
  assert.notEqual(fort.llm.id, chosen.id);
  assert.equal(fort.substituteFor.id, chosen.id);
  assert.equal(events.at(-1).type, "done");
});

test("obraz oznaczony przez klasyfikator jako NSFW jest odrzucany — maluje następny model", async () => {
  const first = await fortune(ANNA);
  const badUrl = first.events.find((e) => e.type === "image").url;
  behavior.nsfw[badUrl] = 0.97;
  const { events } = await fortune(ANNA);
  const img = events.find((e) => e.type === "image");
  assert.notEqual(img.url, badUrl);
  assert.equal(img.substituteFor.id, first.events[0].image.id);
});

test("obraz z flagą has_nsfw_concepts jest odrzucany", async () => {
  const first = await fortune(ANNA);
  const chosenId = first.events[0].image.id;
  behavior.override[chosenId] = () =>
    jsonResponse({ images: [{ url: "https://v3.fal.media/files/flagged.jpg" }], has_nsfw_concepts: [true] });
  const { events } = await fortune(ANNA);
  const img = events.find((e) => e.type === "image");
  assert.notEqual(img.url, "https://v3.fal.media/files/flagged.jpg");
});

test("kolejka fal: telefon dostaje miejsce w kolejce, a karta i tak powstaje", async () => {
  behavior.queueAhead = 3;
  const { events } = await fortune(ANNA);
  const positions = (stage) => events.filter((e) => e.type === "queue" && e.stage === stage).map((e) => e.position);
  assert.deepEqual(positions("fortune"), [3, 2, 1, 0]);
  assert.deepEqual(positions("image"), [3, 2, 1, 0], "klasyfikator NSFW nie miesza w komunikatach kolejki");
  assert.equal(events.at(-1).type, "done");
});

test("gdy strumień statusów nie działa, Worker odpytuje status zlecenia", async () => {
  behavior.noStream = true;
  const { events } = await fortune(ANNA);
  assert.equal(events.at(-1).type, "done");
  assert.ok(requests.some((r) => r.url.endsWith("/status")), "było odpytywanie statusu");
});

test("do fal idą tylko zlecenia kolejki — nigdy synchroniczne fal.run", async () => {
  await fortune(ANNA);
  assert.ok(requests.length > 0);
  assert.ok(requests.every((r) => !r.url.startsWith("https://fal.run/")));
});

test("fail-closed: gdy klasyfikator NSFW nie działa, żaden obraz nie przechodzi", async () => {
  behavior.nsfwDown = true;
  const { events } = await fortune(ANNA);
  assert.deepEqual(events.map((e) => e.type), ["meta", "fortune", "error"]);
  assert.equal(events.at(-1).stage, "image");
});

test("gdy wszyscy wróżbici zawiodą — błąd etapu fortune", async () => {
  behavior.failLlm = [
    "anthropic/claude-sonnet-5.5", "anthropic/claude-haiku-5.5", "openai/gpt-6.2-sol", "openai/gpt-6-luna",
    "google/gemini-3.8-flash", "x-ai/grok-4.7", "deepseek/deepseek-v4.1-flash", "qwen/qwen4-max",
    "z-ai/glm-5.3", "moonshotai/kimi-k3", "mistralai/mistral-large-4-0", "minimax/minimax-m3",
  ];
  const { events } = await fortune(ANNA);
  assert.deepEqual(events.map((e) => e.type), ["meta", "error"]);
  assert.equal(events[1].stage, "fortune");
});

test("walidacja danych", async () => {
  assert.equal((await fortune({ ...ANNA, day: 31, month: 2 })).res.status, 400);
  assert.equal((await fortune({ ...ANNA, day: 30, month: 2 })).res.status, 400);
  assert.equal((await fortune({ ...ANNA, month: 13 })).res.status, 400);
  assert.equal((await fortune({ ...ANNA, firstName: "R2D2" })).res.status, 400);
  assert.equal((await fortune({ ...ANNA, lastName: "" })).res.status, 400);
  assert.equal((await fortune({ ...ANNA, firstName: "a".repeat(41) })).res.status, 400);
  assert.equal((await fortune({ ...ANNA, day: 29, month: 2 })).res.status, 200);
  assert.equal((await fortune({ ...ANNA, firstName: "Anna-Maria", lastName: "O'Neil" })).res.status, 200);
});

test("znaki zodiaku na granicach", async () => {
  const cases = [
    [19, 1, "Koziorożec"], [20, 1, "Wodnik"], [18, 2, "Wodnik"], [19, 2, "Ryby"],
    [20, 3, "Ryby"], [21, 3, "Baran"], [21, 12, "Strzelec"], [22, 12, "Koziorożec"], [31, 12, "Koziorożec"],
  ];
  for (const [day, month, sign] of cases) {
    const { events } = await fortune({ ...ANNA, day, month });
    assert.equal(events[0].zodiac.name, sign, `${day}.${month}`);
  }
});

test("CORS: obca strona dostaje 403, dozwolona przechodzi", async () => {
  const env = { ...ENV, ALLOWED_ORIGINS: "https://team.github.io, http://localhost:8765" };
  const bad = await fortune(ANNA, { env, origin: "https://evil.example" });
  assert.equal(bad.res.status, 403);
  const noOrigin = await fortune(ANNA, { env, origin: null });
  assert.equal(noOrigin.res.status, 403);
  const good = await fortune(ANNA, { env, origin: "http://localhost:8765" });
  assert.equal(good.res.status, 200);
  assert.equal(good.res.headers.get("Access-Control-Allow-Origin"), "http://localhost:8765");
  const pre = await callWorker("/fortune", { method: "OPTIONS", env, origin: "https://team.github.io" });
  assert.equal(pre.res.status, 204);
});

test("hasło zespołu: wymagane, gdy ustawiony TEAM_PASSWORD (wielkość liter i spacje bez znaczenia)", async () => {
  const env = { ...ENV, TEAM_PASSWORD: "one" };
  const none = await fortune(ANNA, { env });
  assert.equal(none.res.status, 401);
  assert.equal(none.json.code, "bad_password");
  assert.equal(calls.length, 0, "bez hasła nie ma żadnego wywołania fal");
  assert.equal((await fortune({ ...ANNA, password: "two" }, { env })).res.status, 401);
  assert.equal((await fortune({ ...ANNA, password: " One " }, { env })).res.status, 200);
  // bez sekretu — wstęp wolny
  assert.equal((await fortune({ ...ANNA }, { env: ENV })).res.status, 200);
});

test("brak FAL_KEY → czytelny błąd 500", async () => {
  const { res, json } = await fortune(ANNA, { env: { ALLOWED_ORIGINS: "*" } });
  assert.equal(res.status, 500);
  assert.match(json.error, /FAL_KEY/);
});

test("/img przepuszcza tylko obrazki z CDN fal", async () => {
  const ok = await callWorker(`/img?u=${encodeURIComponent("https://v3.fal.media/files/x.jpg")}`);
  assert.equal(ok.res.status, 200);
  assert.equal(ok.res.headers.get("Content-Type"), "image/jpeg");
  assert.equal(ok.res.headers.get("Access-Control-Allow-Origin"), "*");

  for (const u of ["https://evil.example/x.jpg", "http://v3.fal.media/x.jpg", "https://fal.media.evil.example/x.jpg", "nope"]) {
    const r = await callWorker(`/img?u=${encodeURIComponent(u)}`);
    assert.ok([400, 403].includes(r.res.status), `${u} → ${r.res.status}`);
  }
});

// ─── Galeria zespołu ─────────────────────────────────────────────────────────
// Atrapa D1: zna tylko zapytania, których używa Worker (nieznane SQL = błąd testu).
function fakeD1() {
  const rows = new Map();
  const exec = (sql, args) => {
    if (sql.startsWith("CREATE TABLE IF NOT EXISTS cards")) return { results: [] };
    if (sql === "SELECT id, created_at, data FROM cards ORDER BY created_at DESC LIMIT ?") {
      return { results: [...rows.values()].sort((a, b) => b.created_at - a.created_at).slice(0, args[0]) };
    }
    if (sql === "SELECT data FROM cards WHERE id = ?") {
      return { results: rows.has(args[0]) ? [rows.get(args[0])] : [] };
    }
    if (sql === "SELECT image_key FROM cards WHERE id = ?" || sql === "SELECT image_key, delete_hash FROM cards WHERE id = ?") {
      return { results: rows.has(args[0]) ? [rows.get(args[0])] : [] };
    }
    if (sql === "INSERT OR REPLACE INTO cards (id, created_at, data, image_key, delete_hash) VALUES (?, ?, ?, ?, ?)") {
      const [id, created_at, data, image_key, delete_hash] = args;
      rows.set(id, { id, created_at, data, image_key, delete_hash });
      return { results: [] };
    }
    if (sql === "DELETE FROM cards WHERE id = ?") {
      rows.delete(args[0]);
      return { results: [] };
    }
    throw new Error(`Atrapa D1 nie zna zapytania: ${sql}`);
  };
  const statement = (sql, args = []) => ({
    bind: (...a) => statement(sql, a),
    all: async () => exec(sql, args),
    run: async () => ({ success: true, ...exec(sql, args) }),
    first: async () => exec(sql, args).results[0] ?? null,
  });
  return { rows, prepare: (sql) => statement(sql.replace(/\s+/g, " ").trim()) };
}

function fakeKV() {
  const map = new Map();
  return {
    map,
    put: async (key, value, opts) => void map.set(key, { value: new Uint8Array(value), metadata: opts?.metadata ?? null }),
    getWithMetadata: async (key) => {
      const entry = map.get(key);
      return entry ? { value: new Response(entry.value).body, metadata: entry.metadata } : { value: null, metadata: null };
    },
    delete: async (key) => void map.delete(key),
  };
}

const galleryEnv = () => ({ ...ENV, TEAM_PASSWORD: "one", DB: fakeD1(), GALLERY_IMAGES: fakeKV() });
const PASS = { password: "one" };
const tokenFor = async (env, person = ANNA) =>
  (await fortune({ ...person, ...PASS }, { env })).events.find((e) => e.type === "image").galleryToken;
const post = async (path, payload, env) => {
  const { res, text } = await callWorker(path, { method: "POST", payload, env });
  return { status: res.status, data: JSON.parse(text) };
};

test("galeria: bez wiązań D1/KV nie ma przycisku (tokenu), a /gallery/* odpowiada 503", async () => {
  const { events } = await fortune(ANNA);
  assert.equal(events.find((e) => e.type === "image").galleryToken, undefined);
  assert.equal((await post("/gallery/list", {}, ENV)).status, 503);
});

test("galeria: dodanie karty → lista → obrazek → usunięcie", async () => {
  const env = galleryEnv();
  const token = await tokenFor(env);
  assert.ok(token, "Worker wysyła podpisaną kartę");

  assert.equal((await post("/gallery/list", {}, env)).status, 401, "galeria wymaga hasła");
  assert.equal((await post("/gallery/add", { token }, env)).status, 401);

  const added = await post("/gallery/add", { ...PASS, token }, env);
  assert.equal(added.status, 200);
  assert.match(added.data.id, /^[0-9a-f]{24}$/);
  assert.ok(added.data.deleteToken);

  const list = await post("/gallery/list", PASS, env);
  assert.equal(list.data.cards.length, 1);
  const card = list.data.cards[0];
  assert.equal(card.person.firstName, "Anna");
  assert.equal(card.fortune.card_title, FORTUNE.card_title);
  assert.equal(card.zodiac.name, "Skorpion");
  assert.ok(card.llm.persona && card.image.label && card.style);
  const stored = JSON.stringify(card);
  assert.doesNotMatch(stored, /"day"|"month"|imageUrl|fal\.media|image_prompt/, "bez daty urodzin i adresu z fal");

  // <img> nie wysyła nagłówka Origin, więc obrazek musi działać także bez niego
  const img = await callWorker(card.imagePath, { env: { ...env, ALLOWED_ORIGINS: ORIGIN }, origin: null });
  assert.equal(img.res.status, 200);
  assert.equal(img.res.headers.get("Content-Type"), "image/jpeg");
  const foreign = await callWorker("/gallery/list", { method: "POST", payload: PASS, env: { ...env, ALLOWED_ORIGINS: ORIGIN }, origin: null });
  assert.equal(foreign.res.status, 403, "reszta galerii nadal tylko z dozwolonej strony");

  const wrong = await post("/gallery/delete", { ...PASS, id: card.id, deleteToken: "cudzy" }, env);
  assert.equal(wrong.status, 403);
  const removed = await post("/gallery/delete", { ...PASS, id: card.id, deleteToken: added.data.deleteToken }, env);
  assert.equal(removed.status, 200);
  assert.equal((await post("/gallery/list", PASS, env)).data.cards.length, 0);
  assert.equal(env.GALLERY_IMAGES.map.size, 0, "obrazek też znika");
  assert.equal((await callWorker(card.imagePath, { env })).res.status, 404);
});

test("galeria: podrobiona albo obca karta jest odrzucana", async () => {
  const env = galleryEnv();
  const token = await tokenFor(env);
  const [payload, sig] = token.split(".");
  const fake = JSON.parse(Buffer.from(payload, "base64url").toString());
  fake.fortune.card_title = "Podmieniony tytuł";
  const forged = `${Buffer.from(JSON.stringify(fake)).toString("base64url")}.${sig}`;
  assert.equal((await post("/gallery/add", { ...PASS, token: forged }, env)).status, 400);

  const otherWorker = { ...galleryEnv(), FAL_KEY: "inny-klucz" };
  const foreign = await tokenFor(otherWorker);
  assert.equal((await post("/gallery/add", { ...PASS, token: foreign }, env)).status, 400);
  assert.equal((await post("/gallery/add", { ...PASS, token: "śmieci" }, env)).status, 400);
  assert.equal(env.DB.rows.size, 0);
});

test("galeria: ponowne dodanie tej samej osoby podmienia jej kartę", async () => {
  const env = galleryEnv();
  const first = await tokenFor(env);
  await new Promise((r) => setTimeout(r, 5));
  const second = await tokenFor(env, { firstName: " anna ", lastName: "KOWALSKA", day: 15, month: 11 });
  assert.equal((await post("/gallery/add", { ...PASS, token: first }, env)).status, 200);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await post("/gallery/add", { ...PASS, token: second }, env)).status, 200);
  await post("/gallery/add", { ...PASS, token: await tokenFor(env, { firstName: "Jan", lastName: "Nowak", day: 1, month: 2 }) }, env);
  const cards = (await post("/gallery/list", PASS, env)).data.cards;
  assert.equal(cards.length, 2, "Anna raz, Jan raz");
  assert.equal(cards[0].person.firstName, "Jan", "najnowsze na górze");
  assert.equal(env.GALLERY_IMAGES.map.size, 2, "stary obrazek Anny usunięty");
});

test("galeria: karta starsza niż 48 h nie wejdzie do galerii", async () => {
  const env = galleryEnv();
  const token = await tokenFor(env);
  const realNow = Date.now;
  Date.now = () => realNow() + 49 * 3600 * 1000;
  try {
    assert.equal((await post("/gallery/add", { ...PASS, token }, env)).status, 410);
  } finally {
    Date.now = realNow;
  }
});

// ─── Lektor (/speech) ────────────────────────────────────────────────────────
const speechTokenFor = async (env, person = ANNA) =>
  (await fortune({ ...person, ...PASS }, { env })).events.find((e) => e.type === "fortune");

test("lektor: wróżba czytana głosem wylosowanego wróżbity (Eleven v3, po polsku)", async () => {
  const env = { ...ENV, TEAM_PASSWORD: "one" };
  const fort = await speechTokenFor(env);
  assert.ok(fort.speechToken, "Worker wysyła podpis wróżby do czytania");

  assert.equal((await post("/speech", { token: fort.speechToken }, env)).status, 401, "wymaga hasła");
  calls = [];
  const r = await post("/speech", { ...PASS, token: fort.speechToken }, env);
  assert.equal(r.status, 200);
  assert.match(r.data.url, /^https:\/\/v3\.fal\.media\/.+\.mp3$/);

  assert.equal(calls.length, 1);
  const tts = calls[0];
  assert.equal(tts.endpoint, "fal-ai/elevenlabs/tts/eleven-v3");
  assert.equal(tts.body.language_code, "pl");
  assert.equal(typeof tts.body.voice, "string");
  for (const piece of [FORTUNE.intro, FORTUNE.card_title, FORTUNE.motto, "Akapit drugi.", "Szczęśliwy KPI: CTR 7%", "Unikaj: reply all"]) {
    assert.ok(tts.body.text.includes(piece), `czyta: ${piece}`);
  }
  assert.match(tts.body.text, /^\[[^\]]+\] /, "tag sposobu mówienia na początku");
});

test("lektor: każdy wróżbita ma swój głos", async () => {
  const seen = new Map();
  for (const [i, name] of ["Ala", "Ola", "Ela", "Iza", "Ewa", "Ula", "Jan", "Piotr", "Kuba", "Zenon", "Adam", "Igor"].entries()) {
    const env = { ...ENV, TEAM_PASSWORD: "one" };
    const fort = await speechTokenFor(env, { firstName: name, lastName: "Test", day: (i % 28) + 1, month: (i % 12) + 1 });
    calls = [];
    await post("/speech", { ...PASS, token: fort.speechToken }, env);
    seen.set(fort.llm.persona, calls[0].body.voice);
  }
  assert.ok(seen.size >= 3);
  assert.equal(new Set(seen.values()).size, seen.size, "różne persony → różne głosy");
});

test("lektor: gdy Eleven v3 zawiedzie, czyta Multilingual v2 bez tagów", async () => {
  const env = { ...ENV, TEAM_PASSWORD: "one" };
  const fort = await speechTokenFor(env);
  behavior.failTts = ["fal-ai/elevenlabs/tts/eleven-v3"];
  calls = [];
  const r = await post("/speech", { ...PASS, token: fort.speechToken }, env);
  assert.equal(r.status, 200);
  const v2 = calls.find((c) => c.endpoint === "fal-ai/elevenlabs/tts/multilingual-v2");
  assert.ok(v2);
  assert.doesNotMatch(v2.body.text, /^\[/);

  behavior.failTts = ["fal-ai/elevenlabs/tts/eleven-v3", "fal-ai/elevenlabs/tts/multilingual-v2"];
  assert.equal((await post("/speech", { ...PASS, token: fort.speechToken }, env)).status, 502);
});

test("lektor: nie czyta podrobionego ani przeterminowanego tekstu", async () => {
  const env = { ...ENV, TEAM_PASSWORD: "one" };
  const { speechToken } = await speechTokenFor(env);
  const [payload, sig] = speechToken.split(".");
  const fake = JSON.parse(Buffer.from(payload, "base64url").toString());
  fake.text = "Dowolny tekst do przeczytania na koszt firmy";
  const forged = `${Buffer.from(JSON.stringify(fake)).toString("base64url")}.${sig}`;
  calls = [];
  assert.equal((await post("/speech", { ...PASS, token: forged }, env)).status, 400);
  assert.equal((await post("/speech", { ...PASS, token: "śmieci" }, env)).status, 400);
  assert.equal((await post("/speech", { ...PASS, text: "cokolwiek" }, env)).status, 400);
  assert.equal(calls.length, 0, "nic nie poszło do fal");

  const realNow = Date.now;
  Date.now = () => realNow() + 49 * 3600 * 1000;
  try {
    assert.equal((await post("/speech", { ...PASS, token: speechToken }, env)).status, 410);
  } finally {
    Date.now = realNow;
  }
});

test("lektor: czyta kartę z galerii zespołu", async () => {
  const env = galleryEnv();
  const added = await post("/gallery/add", { ...PASS, token: await tokenFor(env) }, env);
  calls = [];
  const r = await post("/speech", { ...PASS, galleryId: added.data.id }, env);
  assert.equal(r.status, 200);
  assert.ok(calls[0].body.text.includes(FORTUNE.motto));
  assert.equal((await post("/speech", { ...PASS, galleryId: "0".repeat(24) }, env)).status, 404);
});
