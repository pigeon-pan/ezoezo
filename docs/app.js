(() => {
  "use strict";

  const CFG = window.EZO_CONFIG || {};
  const DEMO = new URLSearchParams(location.search).has("demo");
  const WORKER_URL = String(CFG.workerUrl || "").trim().replace(/\/+$/, "");

  const MONTHS = [
    "styczeń", "luty", "marzec", "kwiecień", "maj", "czerwiec",
    "lipiec", "sierpień", "wrzesień", "październik", "listopad", "grudzień",
  ];
  const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M}' .\-]{0,39}$/u;
  const PASSWORD_KEY = "ezoezo-team-password";

  const storage = {
    get: () => { try { return localStorage.getItem(PASSWORD_KEY) || ""; } catch { return ""; } },
    set: (v) => { try { localStorage.setItem(PASSWORD_KEY, v); } catch { /* tryb prywatny */ } },
    clear: () => { try { localStorage.removeItem(PASSWORD_KEY); } catch { /* jw. */ } },
  };

  const SHUFFLE_MESSAGES = (persona) => [
    `${persona} tasuje karty…`,
    "Konsultuję się z Merkurym (jest w retrogradacji, ale odpisał na maila)…",
    "Robię rebrief u wszechświata…",
    "Liczę GRP Twojej aury…",
    "Szukam insightu w fusach po kawie…",
    "Czekam na feedback od gwiazd…",
    "Optymalizuję CPM przeznaczenia…",
  ];
  const PAINT_MESSAGES = (painter) => [
    `${painter} maluje Twoją kartę…`,
    "Dobieram złoto zgodne z brandbookiem…",
    "Malarz mówi, że to „tylko szybka poprawka”…",
    "Kalibruję kryształową kulę do formatu 3:4…",
    "Sprawdzam, czy aura mieści się w safe area…",
    "Nakładam ostatnią warstwę mistycyzmu…",
  ];
  const OMEN_LABELS = {
    lucky_kpi: "Szczęśliwy KPI",
    talisman: "Biurowy talizman",
    avoid: "Unikaj",
    best_time: "Pora na ważny call",
  };

  const $ = (id) => document.getElementById(id);
  const el = {
    form: $("fate-form"),
    formView: $("form-view"),
    formError: $("form-error"),
    readingView: $("reading-view"),
    card: $("card"),
    backNum: $("back-num"),
    cardNum: $("card-num"),
    cardImg: $("card-img"),
    cardName: $("card-name"),
    status: $("status"),
    cardActions: $("card-actions"),
    cardError: $("card-error"),
    btnDownload: $("btn-download"),
    btnShare: $("btn-share"),
    btnPdf: $("btn-pdf"),
    fortune: $("fortune"),
    forWhom: $("for-whom"),
    badges: $("badges"),
    intro: $("intro"),
    introBy: $("intro-by"),
    motto: $("motto"),
    fortuneText: $("fortune-text"),
    omens: $("omens"),
    credits: $("credits"),
    imagePrompt: $("image-prompt"),
    btnCopy: $("btn-copy"),
    btnAgain: $("btn-again"),
    errorBox: $("error-box"),
    errorText: $("error-text"),
    btnRetry: $("btn-retry"),
    btnBack: $("btn-back"),
    demoBadge: $("demo-badge"),
    btnGalleryAdd: $("btn-gallery-add"),
    galleryNote: $("gallery-note"),
    galleryView: $("gallery-view"),
    galleryAuth: $("gallery-auth"),
    galleryAuthError: $("gallery-auth-error"),
    galleryStatus: $("gallery-status"),
    galleryGrid: $("gallery-grid"),
    galleryCount: $("gallery-count"),
    btnGalleryBack: $("btn-gallery-back"),
    btnGalleryRefresh: $("btn-gallery-refresh"),
    galleryDialog: $("gallery-dialog"),
    galleryDetail: $("gallery-detail"),
    galleryDetailError: $("gallery-detail-error"),
    btnGalleryDelete: $("btn-gallery-delete"),
    btnGalleryClose: $("btn-gallery-close"),
    btnListen: $("btn-listen"),
    listenError: $("listen-error"),
    btnGalleryListen: $("btn-gallery-listen"),
  };

  let state = null;
  let runId = 0;
  let abort = null;
  let statusTimer = null;

  // ─── Formularz ─────────────────────────────────────────────────────────────
  function fillSelects() {
    const day = el.form.elements.day;
    const month = el.form.elements.month;
    day.append(new Option("dzień", ""));
    for (let d = 1; d <= 31; d++) day.append(new Option(String(d), String(d)));
    month.append(new Option("miesiąc", ""));
    MONTHS.forEach((name, i) => month.append(new Option(name, String(i + 1))));
  }

  function readForm() {
    const f = el.form.elements;
    const clean = (s) => s.normalize("NFC").replace(/\s+/g, " ").trim();
    const firstName = clean(f.firstName.value);
    const lastName = clean(f.lastName.value);
    const day = Number(f.day.value);
    const month = Number(f.month.value);
    if (!NAME_RE.test(firstName)) return { error: "Podaj imię — same litery, maks. 40 znaków." };
    if (!NAME_RE.test(lastName)) return { error: "Podaj nazwisko — same litery, maks. 40 znaków." };
    if (!day || !month) return { error: "Wybierz dzień i miesiąc urodzin." };
    if (day > DAYS_IN_MONTH[month - 1]) return { error: "Taki dzień nie istnieje nawet w kalendarzu agencyjnym." };
    const password = f.password.value.trim();
    if (!DEMO && !password) return { error: "Podaj hasło zespołu." };
    return { firstName, lastName, day, month, password };
  }

  function showFormError(msg) {
    el.formError.textContent = msg;
    el.formError.hidden = !msg;
  }

  el.form.addEventListener("submit", (e) => {
    e.preventDefault();
    const person = readForm();
    if (person.error) return showFormError(person.error);
    if (!DEMO && !WORKER_URL) {
      return showFormError("Brak adresu Workera w config.js. Podgląd bez AI: dopisz ?demo do adresu strony.");
    }
    showFormError("");
    if (person.password) storage.set(person.password);
    start(person);
  });

  // ─── Statusy ───────────────────────────────────────────────────────────────
  function setStatus(text) {
    el.status.classList.add("fade");
    setTimeout(() => {
      el.status.textContent = text;
      el.status.classList.remove("fade");
    }, 180);
  }

  function cycleStatus(messages) {
    stopStatus();
    let i = 0;
    setStatus(messages[0]);
    statusTimer = setInterval(() => {
      i = (i + 1) % messages.length;
      setStatus(messages[i]);
    }, 2800);
  }

  function stopStatus(finalText) {
    clearInterval(statusTimer);
    statusTimer = null;
    if (finalText !== undefined) setStatus(finalText);
  }

  // ─── Seans ─────────────────────────────────────────────────────────────────
  function resetReading() {
    el.card.className = "card shuffling";
    el.backNum.textContent = "";
    el.backNum.classList.remove("visible");
    el.cardNum.textContent = "";
    el.cardName.textContent = "";
    el.cardImg.removeAttribute("src");
    el.cardActions.hidden = true;
    el.btnShare.hidden = true;
    resetGalleryButton();
    el.cardError.hidden = true;
    stopSpeech();
    el.btnListen.hidden = true;
    el.listenError.hidden = true;
    el.fortune.hidden = true;
    el.errorBox.hidden = true;
    el.status.textContent = "";
  }

  async function start(person) {
    const id = ++runId;
    abort?.abort();
    abort = new AbortController();
    state = { person, meta: null, fortune: null, llm: null, image: null, imageUrl: null, png: null, cardCanvas: null, galleryToken: null, galleryCardId: null, finished: false, failed: false };

    resetReading();
    document.body.classList.add("in-reading");
    el.formView.hidden = true;
    el.readingView.hidden = false;
    window.scrollTo({ top: 0, behavior: "smooth" });
    cycleStatus(["Łączę się z zaświatami…"]);

    let res;
    try {
      res = DEMO
        ? demoResponse(person)
        : await fetch(`${WORKER_URL}/fortune`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(person),
            signal: abort.signal,
          });
    } catch (err) {
      if (err.name === "AbortError") return;
      return fail("Nie mogę połączyć się z zaświatami. Sprawdź internet i spróbuj ponownie.");
    }

    if (!res.ok) {
      let msg = "";
      try {
        msg = (await res.json()).error;
      } catch { /* brak treści */ }
      if (res.status === 401) {
        storage.clear();
        return backToForm({ error: msg || "Złe hasło zespołu.", keepInputs: true });
      }
      return fail(msg || `Zaświaty odpowiedziały błędem ${res.status}.`);
    }

    try {
      for await (const event of readNdjson(res)) {
        if (id !== runId) return;
        handleEvent(event);
      }
    } catch (err) {
      if (err.name === "AbortError" || id !== runId) return;
      return fail("Połączenie z zaświatami zostało zerwane. Spróbuj ponownie.");
    }
    if (id === runId && !state.imageUrl && !state.failed) {
      fail("Połączenie z zaświatami zostało zerwane. Spróbuj ponownie.");
    }
  }

  async function* readNdjson(response) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) yield JSON.parse(line);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) yield JSON.parse(buffer);
  }

  function handleEvent(ev) {
    switch (ev.type) {
      case "meta":
        state.meta = ev;
        el.backNum.textContent = ev.arcana.number;
        el.backNum.classList.add("visible");
        el.cardNum.textContent = ev.arcana.number;
        cycleStatus(SHUFFLE_MESSAGES(ev.llm.persona));
        break;
      case "fortune":
        state.fortune = ev.fortune;
        state.llm = { ...ev.llm, substituteFor: ev.substituteFor };
        state.speechToken = ev.speechToken || null;
        renderFortune();
        // starszy Worker nie podpisuje wróżby do czytania — wtedy przycisku po prostu nie ma
        el.btnListen.hidden = !(DEMO || state.speechToken);
        cycleStatus(paintMessages());
        break;
      case "queue":
        // fal trzyma zlecenie w kolejce (dużo osób naraz) — mówimy, które miejsce zajmujemy
        if (state.finished || state.failed) break;
        if (ev.position > 0) {
          cycleStatus([
            `Kolejka do kryształowej kuli — Twoje miejsce: ${ev.position}`,
            ev.stage === "image" ? "Malarze pracują po kolei. Pędzle schną…" : "Wróżbici przyjmują po kolei. Kawa się parzy ☕",
          ]);
        } else {
          cycleStatus(ev.stage === "image" ? paintMessages() : SHUFFLE_MESSAGES(state.meta.llm.persona));
        }
        break;
      case "image":
        state.image = { ...ev.image, substituteFor: ev.substituteFor };
        state.imageUrl = ev.url;
        state.galleryToken = ev.galleryToken || null;
        reveal();
        break;
      case "error":
        fail(ev.message || "Coś poszło nie tak w zaświatach.");
        break;
      default:
        break;
    }
  }

  function paintMessages() {
    const messages = PAINT_MESSAGES(state.meta.image.label);
    // na telefonie wróżba jest pod kartą — podpowiadamy, że już czeka
    if (window.matchMedia("(max-width: 899px)").matches) messages.splice(1, 0, "Twoja wróżba już czeka niżej ↓");
    return messages;
  }

  function buildOmens(omens) {
    const dl = document.createElement("dl");
    for (const [key, label] of Object.entries(OMEN_LABELS)) {
      if (!omens?.[key]) continue;
      const wrap = document.createElement("div");
      const dt = document.createElement("dt");
      const dd = document.createElement("dd");
      dt.textContent = label;
      dd.textContent = omens[key];
      wrap.append(dt, dd);
      dl.append(wrap);
    }
    return dl;
  }

  function renderFortune() {
    const { person, meta, fortune, llm } = state;
    el.cardName.textContent = fortune.card_title;
    el.forWhom.textContent = `Karta dla: ${person.firstName} ${person.lastName}`;

    el.badges.replaceChildren(
      badge(`${meta.zodiac.symbol} ${meta.zodiac.name}`),
      badge(`Arkan ${meta.arcana.number} · ${meta.arcana.name}`),
      // Starszy Worker nie wysyła stylu — wtedy plakietki po prostu nie ma.
      ...(meta.style ? [badge(`Styl: ${meta.style}`)] : []),
    );

    el.intro.textContent = fortune.intro || "Widzę… widzę…!";
    el.introBy.textContent = `— ${llm.persona}`;
    el.motto.textContent = fortune.motto ? `„${fortune.motto}”` : "";
    el.fortuneText.replaceChildren(
      ...fortune.fortune.split(/\n{2,}/).map((t) => {
        const p = document.createElement("p");
        p.textContent = t.trim();
        return p;
      }),
    );

    el.omens.replaceChildren(...buildOmens(fortune.omens).childNodes);
    el.imagePrompt.textContent = fortune.image_prompt || "";
    renderCredits();
    el.fortune.hidden = false;
  }

  function badge(text) {
    const span = document.createElement("span");
    span.className = "badge";
    span.textContent = text;
    return span;
  }

  function renderCredits() {
    const { llm, image, meta } = state;
    const parts = [];
    const strong = (t) => {
      const s = document.createElement("strong");
      s.textContent = t;
      return s;
    };
    const line = document.createDocumentFragment();
    if (llm.substituteFor) {
      line.append(`${llm.substituteFor.persona} ma dziś wolne — zastępstwo: `);
    } else {
      line.append("Wróżbita: ");
    }
    line.append(strong(llm.persona), ` (${llm.label})`);
    parts.push(line);

    const painter = image || meta.image;
    const line2 = document.createDocumentFragment();
    if (image?.substituteFor) {
      line2.append(`${image.substituteFor.label} odmówił współpracy — maluje `, strong(image.label));
    } else {
      line2.append(image ? "Malarz: " : "Maluje: ", strong(painter.label));
    }
    parts.push(line2);

    el.credits.replaceChildren(parts[0], " · ", parts[1]);
  }

  function reveal() {
    const current = state;
    const img = new Image();
    img.onload = () => {
      if (state !== current) return; // w międzyczasie ktoś zaczął nowy seans
      el.cardImg.src = state.imageUrl;
      el.cardImg.alt = `Ilustracja karty „${state.fortune.card_title}”`;
      el.card.classList.remove("shuffling");
      // pozwól przeglądarce wyrenderować obraz przed obrotem
      requestAnimationFrame(() => requestAnimationFrame(() => el.card.classList.add("revealed")));
      state.finished = true;
      stopStatus("Karty nie kłamią. Co najwyżej zaokrąglają.");
      renderCredits();
      el.cardActions.hidden = false;
      showGalleryButton();
      preparePng();
    };
    img.onerror = () => state === current && fail("Nie udało się wczytać ilustracji karty. Spróbuj ponownie.");
    img.src = state.imageUrl;
  }

  function fail(message) {
    if (!state) return;
    state.failed = true;
    stopStatus("");
    el.card.classList.remove("shuffling");
    el.errorText.textContent = message;
    el.errorBox.hidden = false;
  }

  function backToForm({ error = "", keepInputs = false } = {}) {
    runId++;
    stopSpeech();
    abort?.abort();
    stopStatus();
    state = null;
    document.body.classList.remove("in-reading");
    el.readingView.hidden = true;
    el.formView.hidden = false;
    if (!keepInputs) {
      el.form.reset();
      el.form.elements.password.value = storage.get();
    }
    showFormError(error);
    window.scrollTo({ top: 0, behavior: "smooth" });
    const focusOn = error && keepInputs ? el.form.elements.password : el.form.elements.firstName;
    focusOn.focus({ preventScroll: true });
    if (error && keepInputs) focusOn.select();
  }

  el.btnRetry.addEventListener("click", () => state && start(state.person));
  el.btnBack.addEventListener("click", () => backToForm());
  el.btnAgain.addEventListener("click", () => backToForm());

  // ─── Kopiowanie wróżby ─────────────────────────────────────────────────────
  el.btnCopy.addEventListener("click", async () => {
    const { person, meta, fortune, llm } = state;
    const omens = Object.entries(OMEN_LABELS)
      .filter(([k]) => fortune.omens?.[k])
      .map(([k, label]) => `${label}: ${fortune.omens[k]}`)
      .join("\n");
    const text = [
      `🔮 ${meta.arcana.number} · ${fortune.card_title} — karta dla: ${person.firstName} ${person.lastName}`,
      fortune.motto ? `„${fortune.motto}”` : "",
      "",
      fortune.intro,
      "",
      fortune.fortune,
      "",
      omens,
      "",
      `— ${llm.persona} (${llm.label})`,
    ].join("\n").replace(/\n{3,}/g, "\n\n").trim();
    try {
      await navigator.clipboard.writeText(text);
      flashLabel(el.btnCopy, "Skopiowano ✓");
    } catch {
      flashLabel(el.btnCopy, "Nie udało się skopiować");
    }
  });

  // ─── Lektor: wróżba czytana głosem wróżbity ────────────────────────────────
  // Nagranie robi Worker (ElevenLabs przez fal, głos dobrany do wróżbity). Każde nagranie kosztuje,
  // więc adres pliku trzymamy w pamięci i ponowne odsłuchanie nic już nie kosztuje.
  // W trybie demo czyta syntezator mowy przeglądarki.
  const LISTEN_LABELS = {
    idle: "🔊 Posłuchaj wróżby",
    loading: "Wróżbita odchrząkuje…",
    playing: "■ Zatrzymaj",
    ready: "▶ Nagranie gotowe — odtwórz",
    again: "🔊 Posłuchaj jeszcze raz",
  };
  // Krótka cisza (WAV) — odtworzona od razu po kliknięciu „odblokowuje” dźwięk na iPhone'ach,
  // zanim przyjdzie właściwe nagranie (Safari pozwala grać tylko w reakcji na dotknięcie).
  const SILENCE = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
  const player = new Audio();
  player.preload = "auto";
  const speechUrls = new Map(); // klucz wróżby → adres nagrania
  const speechPending = new Map(); // klucz wróżby → trwające zamówienie nagrania (żeby nie płacić dwa razy)
  const speech = { btn: null, key: null, seq: 0, done: new Set() };

  function listenLabel(btn, mode) {
    btn.textContent = LISTEN_LABELS[mode];
    btn.disabled = mode === "loading";
    btn.classList.toggle("playing", mode === "playing");
  }

  function stopSpeech() {
    speech.seq++;
    player.pause();
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    if (speech.btn) listenLabel(speech.btn, speech.done.has(speech.key) ? "again" : speechUrls.has(speech.key) ? "ready" : "idle");
    speech.btn = null;
    speech.key = null;
  }

  function speechFinished() {
    if (!speech.btn) return;
    speech.done.add(speech.key);
    listenLabel(speech.btn, "again");
    speech.btn = null;
    speech.key = null;
  }
  player.addEventListener("ended", () => {
    if (!player.currentSrc.startsWith("data:")) speechFinished(); // koniec ciszy to nie koniec wróżby
  });

  // Ten sam tekst, który czyta Worker (tu tylko dla trybu demo).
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
    return parts.join("\n\n");
  }

  async function fetchSpeechUrl(payload) {
    const res = await fetch(`${WORKER_URL}/speech`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, password: storage.get() }),
    });
    let data = {};
    try { data = await res.json(); } catch { /* pusta odpowiedź */ }
    if (res.status === 401) throw new Error("Złe hasło zespołu — wpisz je ponownie na stronie głównej.");
    if (!res.ok || !data.url) throw new Error(data.error || "Wróżbita zachrypł. Spróbuj za chwilę.");
    return data.url;
  }

  function demoSpeak(fortune, seq) {
    const synth = window.speechSynthesis;
    if (!synth) throw new Error("Ta przeglądarka nie umie czytać na głos.");
    const u = new SpeechSynthesisUtterance(speechText(fortune));
    u.lang = "pl-PL";
    const voice = synth.getVoices().find((v) => v.lang?.toLowerCase().startsWith("pl"));
    if (voice) u.voice = voice;
    u.onend = () => seq === speech.seq && speechFinished();
    synth.cancel();
    synth.speak(u);
  }

  // Klik w przycisk: zatrzymaj, jeśli ten gra; w przeciwnym razie pobierz (raz) i odtwórz.
  async function toggleSpeech({ btn, key, payload, fortune, errorEl }) {
    if (speech.btn === btn && speech.key === key) return stopSpeech();
    stopSpeech();
    errorEl.hidden = true;
    speech.btn = btn;
    speech.key = key;
    const seq = speech.seq;

    if (DEMO) {
      try {
        demoSpeak(fortune, seq);
        listenLabel(btn, "playing");
      } catch (err) {
        speech.btn = null;
        speech.key = null;
        errorEl.textContent = err.message;
        errorEl.hidden = false;
      }
      return;
    }

    let url = speechUrls.get(key);
    if (!url) {
      player.src = SILENCE;
      player.play().catch(() => {});
      listenLabel(btn, "loading");
      try {
        if (!speechPending.has(key)) {
          speechPending.set(key, fetchSpeechUrl(payload).finally(() => speechPending.delete(key)));
        }
        url = await speechPending.get(key);
        speechUrls.set(key, url);
      } catch (err) {
        if (seq !== speech.seq) return;
        stopSpeech();
        errorEl.textContent = networkMessage(err, "Wróżbita zachrypł. Spróbuj za chwilę.");
        errorEl.hidden = false;
        return;
      }
      if (seq !== speech.seq) return;
    }
    player.src = url;
    try {
      await player.play();
      if (seq === speech.seq) listenLabel(btn, "playing");
    } catch {
      // przeglądarka nie dała zagrać bez kolejnego dotknięcia — nagranie już jest, wystarczy kliknąć
      if (seq === speech.seq) stopSpeech();
    }
  }

  el.btnListen.addEventListener("click", () => {
    if (!state?.fortune) return;
    toggleSpeech({
      btn: el.btnListen,
      key: state.speechToken || `demo-${runId}`,
      payload: { token: state.speechToken },
      fortune: state.fortune,
      errorEl: el.listenError,
    });
  });

  el.btnGalleryListen.addEventListener("click", () => {
    const card = openCard;
    if (!card) return;
    toggleSpeech({
      btn: el.btnGalleryListen,
      key: `gallery-${card.id}-${card.createdAt}`,
      payload: { galleryId: card.id },
      fortune: card.fortune,
      errorEl: el.galleryDetailError,
    });
  });

  function flashLabel(btn, text) {
    const original = btn.dataset.label || btn.textContent;
    btn.dataset.label = original;
    btn.textContent = text;
    setTimeout(() => (btn.textContent = original), 1800);
  }

  // ─── Eksport karty do PNG ──────────────────────────────────────────────────
  const GOLD = "#d8b45a";
  const W = 1050;
  const H = 1800;

  function fileName(prefix = "karta", ext = "png") {
    const slug = (s) =>
      s.replace(/ł/g, "l").replace(/Ł/g, "L").normalize("NFD").replace(/\p{M}/gu, "")
        .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    return `${prefix}-${slug(state.person.firstName)}-${slug(state.person.lastName)}.${ext}`;
  }

  async function loadImageForCanvas(url) {
    let src = url;
    let objectUrl = null;
    if (!url.startsWith("data:")) {
      // Obraz z CDN fal pobieramy przez Workera, żeby canvas nie był „skażony” (CORS).
      const res = await fetch(`${WORKER_URL}/img?u=${encodeURIComponent(url)}`);
      if (!res.ok) throw new Error(`img ${res.status}`);
      objectUrl = URL.createObjectURL(await res.blob());
      src = objectUrl;
    }
    const img = new Image();
    img.src = src;
    await img.decode();
    return { img, release: () => objectUrl && URL.revokeObjectURL(objectUrl) };
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawCover(ctx, img, x, y, w, h) {
    const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    const sw = w / scale;
    const sh = h / scale;
    const sx = (img.naturalWidth - sw) / 2;
    const sy = (img.naturalHeight - sh) / 2;
    ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
  }

  function wrapLines(ctx, text, maxWidth, maxLines) {
    const words = text.split(/\s+/).filter(Boolean);
    const lines = [];
    let line = "";
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width <= maxWidth || !line) {
        line = test;
      } else {
        lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
    if (lines.length > maxLines) {
      const kept = lines.slice(0, maxLines);
      let last = kept[maxLines - 1];
      while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
      kept[maxLines - 1] = `${last.trimEnd()}…`;
      return kept;
    }
    return lines;
  }

  function fitFont(ctx, text, maxWidth, size, style) {
    let s = size;
    do {
      ctx.font = style(s);
      s -= 1;
    } while (ctx.measureText(text).width > maxWidth && s > 12);
  }

  const canvasToBlob = (canvas, type, quality) =>
    new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("toBlob"))), type, quality),
    );

  // Canvas karty liczymy raz — korzysta z niego i PNG, i PDF.
  function getCardCanvas() {
    const current = state;
    if (!current.cardCanvas) {
      current.cardCanvas = renderCardCanvas(current).catch((err) => {
        current.cardCanvas = null;
        throw err;
      });
    }
    return current.cardCanvas;
  }

  async function renderPng() {
    return canvasToBlob(await getCardCanvas(), "image/png");
  }

  async function renderCardCanvas(current) {
    const { person, meta, fortune, llm, image } = current;
    await Promise.allSettled([
      document.fonts.load('700 60px "Cinzel"'),
      document.fonts.load('italic 500 40px "Cormorant Garamond"'),
      document.fonts.load('600 32px "Cormorant Garamond"'),
    ]);
    const { img, release } = await loadImageForCanvas(current.imageUrl);

    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    // tło
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#2a1b52");
    bg.addColorStop(1, "#0f0922");
    ctx.fillStyle = bg;
    roundRect(ctx, 0, 0, W, H, 48);
    ctx.fill();

    // ramki
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 6;
    roundRect(ctx, 22, 22, W - 44, H - 44, 36);
    ctx.stroke();
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 2;
    roundRect(ctx, 42, 42, W - 84, H - 84, 24);
    ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    // numer arkanu
    ctx.fillStyle = GOLD;
    ctx.font = '700 64px "Cinzel", serif';
    ctx.fillText(meta.arcana.number, W / 2, 108);
    ctx.font = '700 30px "Cinzel", serif';
    ctx.fillText("✦", W / 2 - 150, 108);
    ctx.fillText("✦", W / 2 + 150, 108);

    // ilustracja 3:4
    const ax = 90, ay = 170, aw = 870, ah = 1160;
    ctx.save();
    roundRect(ctx, ax, ay, aw, ah, 18);
    ctx.clip();
    drawCover(ctx, img, ax, ay, aw, ah);
    ctx.restore();
    ctx.lineWidth = 4;
    ctx.strokeStyle = GOLD;
    roundRect(ctx, ax, ay, aw, ah, 18);
    ctx.stroke();
    release();

    // tytuł
    let y = ay + ah + 74;
    ctx.fillStyle = "#f6e7b8";
    ctx.font = '700 56px "Cinzel", serif';
    for (const line of wrapLines(ctx, fortune.card_title, 880, 2)) {
      ctx.fillText(line, W / 2, y);
      y += 64;
    }

    // motto
    if (fortune.motto) {
      y += 4;
      ctx.fillStyle = "#ddd2f6";
      ctx.font = 'italic 500 38px "Cormorant Garamond", serif';
      for (const line of wrapLines(ctx, `„${fortune.motto}”`, 860, 2)) {
        ctx.fillText(line, W / 2, y);
        y += 44;
      }
    }

    // dla kogo
    y += 14;
    ctx.fillStyle = GOLD;
    const whom = `${person.firstName} ${person.lastName} · ${meta.zodiac.symbol} ${meta.zodiac.name}`;
    fitFont(ctx, whom, 860, 32, (s) => `600 ${s}px "Cormorant Garamond", serif`);
    ctx.fillText(whom, W / 2, y);

    // autorzy
    ctx.fillStyle = "rgba(221, 210, 246, 0.7)";
    const credits = `Wróżbita: ${llm.persona} (${llm.label}) · Malarz: ${image.label}`;
    fitFont(ctx, credits, 880, 25, (s) => `500 ${s}px "Cormorant Garamond", serif`);
    ctx.fillText(credits, W / 2, H - 82);

    return canvas;
  }

  // PNG przygotowujemy od razu po odsłonięciu karty — wtedy „Udostępnij” działa od pierwszego kliknięcia.
  function preparePng() {
    const current = state;
    current.png = renderPng();
    current.png
      .then((blob) => {
        if (state !== current) return;
        const file = new File([blob], fileName(), { type: "image/png" });
        if (navigator.canShare?.({ files: [file] })) el.btnShare.hidden = false;
      })
      .catch(() => { /* błąd pokażemy dopiero przy kliknięciu */ });
  }

  async function getPng() {
    try {
      return await state.png;
    } catch {
      state.png = renderPng();
      return state.png;
    }
  }

  el.btnDownload.addEventListener("click", async () => {
    el.cardError.hidden = true;
    el.btnDownload.disabled = true;
    try {
      downloadBlob(await getPng(), fileName());
    } catch {
      el.cardError.textContent = "Nie udało się przygotować pliku PNG. Spróbuj jeszcze raz.";
      el.cardError.hidden = false;
    } finally {
      el.btnDownload.disabled = false;
    }
  });

  el.btnShare.addEventListener("click", async () => {
    try {
      const blob = await getPng();
      const file = new File([blob], fileName(), { type: "image/png" });
      await navigator.share({ files: [file], title: state.fortune.card_title });
    } catch (err) {
      if (err?.name !== "AbortError") {
        el.cardError.textContent = "Udostępnianie nie zadziałało — pobierz PNG.";
        el.cardError.hidden = false;
      }
    }
  });

  function downloadBlob(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  // ─── Cała wróżba do PDF ────────────────────────────────────────────────────
  // Stronę A4 rysujemy na canvasie (te same fonty co na stronie, polskie znaki bez kombinowania),
  // zapisujemy jako JPEG i owijamy w minimalny plik PDF — bez zewnętrznych bibliotek.
  const PDF_W = 1654; // A4 przy ok. 200 dpi
  const PDF_H = 2339;
  const PDF_TEXT = "#efe9ff";
  const PDF_SOFT = "#ddd2f6";
  const PDF_MUTED = "rgba(221, 210, 246, 0.7)";

  el.btnPdf.addEventListener("click", async () => {
    el.cardError.hidden = true;
    el.btnPdf.disabled = true;
    try {
      downloadBlob(await renderPdf(state), fileName("wrozba", "pdf"));
    } catch {
      el.cardError.textContent = "Nie udało się przygotować PDF. Spróbuj jeszcze raz.";
      el.cardError.hidden = false;
    } finally {
      el.btnPdf.disabled = false;
    }
  });

  async function renderPdf(current) {
    const card = await getCardCanvas();
    await Promise.allSettled([
      document.fonts.load('500 40px "Cinzel"'),
      document.fonts.load('700 60px "Cinzel"'),
      document.fonts.load('500 40px "Cormorant Garamond"'),
      document.fonts.load('600 40px "Cormorant Garamond"'),
      document.fonts.load('italic 500 40px "Cormorant Garamond"'),
      document.fonts.load('italic 600 40px "Cormorant Garamond"'),
    ]);
    const canvas = document.createElement("canvas");
    canvas.width = PDF_W;
    canvas.height = PDF_H;
    const ctx = canvas.getContext("2d");

    // Długie wróżby: zmniejszamy wszystko po trochu, aż zmieści się na jednej stronie.
    let k = 1;
    while (k > 0.62 && drawPdfPage(ctx, current, card, k, false) > PDF_H - 190) k -= 0.04;
    drawPdfPage(ctx, current, card, k, true);

    const jpeg = await canvasToBlob(canvas, "image/jpeg", 0.9);
    const title = `EzoEzo · ${current.fortune.card_title} — ${current.person.firstName} ${current.person.lastName}`;
    return buildPdf(new Uint8Array(await jpeg.arrayBuffer()), PDF_W, PDF_H, title);
  }

  // Rysuje stronę (draw = true) albo tylko mierzy (draw = false). Zwraca dolną krawędź treści.
  function drawPdfPage(ctx, current, card, k, draw) {
    const { person, meta, fortune, llm, image } = current;
    const M = 130;
    const innerW = PDF_W - 2 * M;
    const px = (n) => Math.round(n * k);
    ctx.textBaseline = "top";

    // tekst zawijany; zwraca y pod ostatnią linią
    const block = (text, x, y, width, font, size, lineHeight, color, align = "left") => {
      ctx.font = font(size);
      const lines = wrapLines(ctx, text, width, Infinity);
      if (draw) {
        ctx.fillStyle = color;
        ctx.textAlign = align;
        const ax = align === "center" ? x + width / 2 : x;
        lines.forEach((line, i) => ctx.fillText(line, ax, y + i * lineHeight));
      }
      return y + lines.length * lineHeight;
    };
    const cinzel = (w) => (s) => `${w} ${s}px "Cinzel", serif`;
    const cormorant = (style) => (s) => `${style} ${s}px "Cormorant Garamond", serif`;

    if (draw) {
      const bg = ctx.createLinearGradient(0, 0, 0, PDF_H);
      bg.addColorStop(0, "#2a1b52");
      bg.addColorStop(1, "#0f0922");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, PDF_W, PDF_H);
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 5;
      roundRect(ctx, 46, 46, PDF_W - 92, PDF_H - 92, 30);
      ctx.stroke();
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 2;
      roundRect(ctx, 66, 66, PDF_W - 132, PDF_H - 132, 20);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // nagłówek
    let y = 118;
    y = block("✦ TAROT STRATEGICZNY ✦", M, y, innerW, cinzel(500), 28, 40, GOLD, "center") + 6;
    y = block("EzoEzo", M, y, innerW, cinzel(700), 92, 104, GOLD, "center") + 8;
    y = block(`Karta dla: ${person.firstName} ${person.lastName}`, M, y, innerW, cormorant("italic 500"), 46, 56, PDF_SOFT, "center");
    y += px(56);

    // lewa kolumna: karta; prawa: tytuł, motto, plakietki, wejście wróżbity, omeny
    const cardW = px(600);
    const cardH = Math.round(cardW * (card.height / card.width));
    const gap = px(64);
    const colX = M + cardW + gap;
    const colW = PDF_W - M - colX;
    if (draw) {
      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
      ctx.shadowBlur = 40;
      ctx.shadowOffsetY = 14;
      ctx.drawImage(card, M, y, cardW, cardH);
      ctx.restore();
    }

    let cy = y + px(6);
    cy = block(fortune.card_title, colX, cy, colW, cinzel(700), px(52), px(62), "#f6e7b8") + px(10);
    if (fortune.motto) cy = block(`„${fortune.motto}”`, colX, cy, colW, cormorant("italic 600"), px(42), px(50), PDF_SOFT) + px(14);
    const badges = [`${meta.zodiac.symbol} ${meta.zodiac.name}`, `Arkan ${meta.arcana.number} · ${meta.arcana.name}`];
    if (meta.style) badges.push(`Styl: ${meta.style}`);
    cy = block(badges.join("  ·  "), colX, cy, colW, cormorant(600), px(32), px(40), GOLD) + px(24);

    if (draw) {
      ctx.fillStyle = "rgba(216, 180, 90, 0.5)";
      ctx.fillRect(colX, cy, colW, 2);
    }
    cy += px(28);
    if (fortune.intro) {
      cy = block(fortune.intro, colX, cy, colW, cormorant("italic 500"), px(36), px(44), PDF_TEXT) + px(6);
      cy = block(`— ${llm.persona}`, colX, cy, colW, cormorant(600), px(32), px(40), GOLD) + px(26);
    }

    for (const [key, label] of Object.entries(OMEN_LABELS)) {
      const value = fortune.omens?.[key];
      if (!value) continue;
      cy = block(label.toUpperCase(), colX, cy, colW, cinzel(500), px(22), px(32), GOLD);
      cy = block(value, colX, cy, colW, cormorant(500), px(34), px(40), PDF_TEXT) + px(16);
    }

    // przepowiednia na całą szerokość
    y = Math.max(y + cardH, cy) + px(58);
    y = block("✦ PRZEPOWIEDNIA ✦", M, y, innerW, cinzel(500), px(30), px(42), GOLD, "center") + px(18);
    for (const paragraph of fortune.fortune.split(/\n{2,}/)) {
      y = block(paragraph, M, y, innerW, cormorant(500), px(40), px(54), PDF_TEXT) + px(22);
    }

    // autorzy
    y += px(14);
    const painter = image || meta.image;
    const credits = `Wróżbita: ${llm.persona} (${llm.label}) · Malarz: ${painter.label}`;
    y = block(credits, M, y, innerW, cormorant(500), px(30), px(38), PDF_MUTED, "center");

    block("Karty stawiają losowe modele AI · wszystko dla zabawy", M, PDF_H - 140, innerW, cormorant("italic 500"), 28, 34, PDF_MUTED, "center");
    return y;
  }

  // Minimalny, poprawny PDF 1.4: jedna strona A4 z obrazem JPEG (filtr DCTDecode) na całą stronę.
  function buildPdf(jpeg, imgW, imgH, title) {
    const enc = new TextEncoder();
    const chunks = [];
    const offsets = [];
    let length = 0;
    const add = (part) => {
      const bytes = typeof part === "string" ? enc.encode(part) : part;
      chunks.push(bytes);
      length += bytes.length;
    };
    const pageW = 595.28; // A4 w punktach
    const pageH = 841.89;
    const content = `q ${pageW} 0 0 ${pageH} 0 0 cm /Im0 Do Q`;
    let titleHex = "FEFF"; // tytuł dokumentu jako UTF-16BE (polskie znaki)
    for (let i = 0; i < title.length; i++) titleHex += title.charCodeAt(i).toString(16).padStart(4, "0").toUpperCase();

    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`,
      null, // obraz — dopisywany binarnie
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      `<< /Title <${titleHex}> /Producer (EzoEzo) >>`,
    ];

    add("%PDF-1.4\n%âãÏÓ\n");
    objects.forEach((body, i) => {
      offsets.push(length);
      add(`${i + 1} 0 obj\n`);
      if (body === null) {
        add(`<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
        add(jpeg);
        add("\nendstream");
      } else {
        add(body);
      }
      add("\nendobj\n");
    });
    const xref = length;
    add(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
    for (const offset of offsets) add(`${String(offset).padStart(10, "0")} 00000 n \n`);
    add(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(chunks, { type: "application/pdf" });
  }

  // ─── Galeria zespołu ───────────────────────────────────────────────────────
  const MINE_KEY = "ezoezo-gallery-mine"; // { id karty: token usuwania } — karty dodane z tego telefonu
  const DEMO_GALLERY_KEY = "ezoezo-demo-gallery";
  const mine = {
    all() {
      try { return JSON.parse(localStorage.getItem(MINE_KEY) || "{}") || {}; } catch { return {}; }
    },
    save(map) {
      try { localStorage.setItem(MINE_KEY, JSON.stringify(map)); } catch { /* tryb prywatny */ }
    },
    set(id, token) { mine.save({ ...mine.all(), [id]: token }); },
    remove(id) { const map = mine.all(); delete map[id]; mine.save(map); },
  };
  let galleryCards = [];
  let openCard = null;
  let galleryFromApp = false; // czy do galerii weszliśmy z apki (wtedy „Wróć” = krok wstecz w historii)

  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const plural = (n, one, few, many) => {
    if (n === 1) return one;
    const d = n % 10;
    const dd = n % 100;
    return d >= 2 && d <= 4 && !(dd >= 12 && dd <= 14) ? few : many;
  };
  const networkMessage = (err, fallback) =>
    err instanceof TypeError ? "Brak połączenia z zaświatami — sprawdź internet i spróbuj ponownie." : err?.message || fallback;

  async function galleryApi(action, payload = {}) {
    if (DEMO) return demoGalleryApi(action, payload);
    const res = await fetch(`${WORKER_URL}/gallery/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, password: storage.get() }),
    });
    let data = {};
    try { data = await res.json(); } catch { /* pusta odpowiedź */ }
    return { status: res.status, data };
  }

  function resetGalleryButton() {
    el.btnGalleryAdd.hidden = true;
    el.btnGalleryAdd.disabled = false;
    el.btnGalleryAdd.textContent = "Dodaj do galerii zespołu";
    el.galleryNote.hidden = true;
  }

  function showGalleryButton() {
    if (!state?.galleryToken) return;
    el.btnGalleryAdd.hidden = false;
    el.galleryNote.hidden = false;
  }

  el.btnGalleryAdd.addEventListener("click", async () => {
    const current = state;
    if (!current) return;
    if (current.galleryCardId) {
      location.hash = "#galeria";
      return;
    }
    el.cardError.hidden = true;
    el.btnGalleryAdd.disabled = true;
    el.btnGalleryAdd.textContent = "Dodaję do galerii…";
    try {
      const { status, data } = await galleryApi("add", { token: current.galleryToken });
      if (status !== 200) throw new Error(data.error || "Nie udało się dodać karty do galerii.");
      mine.set(data.id, data.deleteToken);
      current.galleryCardId = data.id;
      if (state !== current) return;
      el.btnGalleryAdd.textContent = "W galerii ✓ Zobacz galerię →";
      el.galleryNote.textContent = "Karta jest w galerii zespołu. Dodanie jej jeszcze raz podmieni poprzednią.";
    } catch (err) {
      if (state !== current) return;
      el.btnGalleryAdd.textContent = "Dodaj do galerii zespołu";
      el.cardError.textContent = networkMessage(err, "Nie udało się dodać karty do galerii.");
      el.cardError.hidden = false;
    } finally {
      el.btnGalleryAdd.disabled = false;
    }
  });

  function route(fromHashChange = false) {
    if (location.hash === "#galeria") {
      if (fromHashChange) galleryFromApp = true;
      showGallery();
    } else {
      hideGallery();
    }
  }
  window.addEventListener("hashchange", () => route(true));

  function showGallery() {
    stopSpeech();
    document.body.classList.add("in-gallery");
    el.formView.hidden = true;
    el.readingView.hidden = true;
    el.galleryView.hidden = false;
    window.scrollTo({ top: 0 });
    loadGallery();
  }

  function hideGallery() {
    if (el.galleryView.hidden) return;
    if (el.galleryDialog.open) el.galleryDialog.close();
    document.body.classList.remove("in-gallery");
    el.galleryView.hidden = true;
    if (state) el.readingView.hidden = false;
    else el.formView.hidden = false;
  }

  el.btnGalleryBack.addEventListener("click", () => {
    if (galleryFromApp) {
      galleryFromApp = false;
      history.back();
    } else {
      history.replaceState(null, "", location.pathname + location.search);
      route();
    }
  });
  el.btnGalleryRefresh.addEventListener("click", () => loadGallery());

  function askGalleryPassword(error) {
    el.galleryStatus.textContent = "";
    el.galleryAuth.hidden = false;
    el.galleryAuthError.textContent = error;
    el.galleryAuthError.hidden = !error;
    el.galleryAuth.elements.password.focus({ preventScroll: true });
  }

  el.galleryAuth.addEventListener("submit", (e) => {
    e.preventDefault();
    const password = el.galleryAuth.elements.password.value.trim();
    if (!password) return askGalleryPassword("Wpisz hasło zespołu.");
    storage.set(password);
    el.form.elements.password.value = password;
    loadGallery();
  });

  async function loadGallery() {
    el.galleryAuth.hidden = true;
    el.galleryCount.textContent = "";
    if (!DEMO && !storage.get()) {
      el.galleryGrid.replaceChildren();
      return askGalleryPassword("");
    }
    el.galleryStatus.textContent = "Tasuję karty zespołu…";
    try {
      const { status, data } = await galleryApi("list");
      if (status === 401) {
        storage.clear();
        el.galleryGrid.replaceChildren();
        return askGalleryPassword(data.error || "Złe hasło zespołu.");
      }
      if (status !== 200) throw new Error(data.error || "Galeria chwilowo nie odpowiada.");
      galleryCards = Array.isArray(data.cards) ? data.cards : [];
      renderGallery();
    } catch (err) {
      el.galleryStatus.textContent = networkMessage(err, "Galeria chwilowo nie odpowiada.");
    }
  }

  function galleryImage(card) {
    const img = document.createElement("img");
    img.decoding = "async";
    img.alt = `Ilustracja karty „${card.fortune?.card_title || ""}”`;
    const src = DEMO ? card.imageSrc : `${WORKER_URL}${card.imagePath}`;
    // Świeżo dodany obrazek bywa przez chwilę niedostępny w innych lokalizacjach Cloudflare — ponawiamy.
    let tries = 0;
    img.addEventListener("error", () => {
      if (src.startsWith("data:") || ++tries > 3) return;
      setTimeout(() => (img.src = `${src}?r=${tries}`), 2500 * tries);
    });
    img.src = src;
    return img;
  }

  function renderGallery() {
    const n = galleryCards.length;
    el.galleryCount.textContent = n ? `${n} ${plural(n, "karta", "karty", "kart")} w talii zespołu` : "";
    el.galleryStatus.textContent = n
      ? ""
      : "Galeria czeka na pierwszą kartę. Postaw swoją i kliknij „Dodaj do galerii zespołu”.";
    const mineIds = mine.all();
    el.galleryGrid.replaceChildren(
      ...galleryCards.map((card) => {
        const item = make("button", "gallery-item");
        item.type = "button";
        const frame = make("div", "gallery-card");
        const art = make("div", "gallery-art");
        const img = galleryImage(card);
        img.loading = "lazy";
        art.append(img);
        frame.append(
          make("div", "gallery-num", card.arcana?.number ?? ""),
          art,
          make("div", "gallery-title", card.fortune?.card_title || ""),
        );
        const who = make("div", "gallery-who", `${card.person?.firstName || ""} ${card.person?.lastName || ""}`);
        if (mineIds[card.id]) who.append(make("span", "gallery-mine", " · Twoja"));
        item.append(frame, who);
        item.addEventListener("click", () => openGalleryCard(card));
        return item;
      }),
    );
  }

  function openGalleryCard(card) {
    openCard = card;
    const f = card.fortune || {};
    const nodes = [];
    const art = make("div", "gallery-detail-art");
    art.append(galleryImage(card));
    nodes.push(art);
    nodes.push(make("p", "for-whom", `Karta dla: ${card.person?.firstName || ""} ${card.person?.lastName || ""}`));
    nodes.push(make("h3", "gallery-detail-title", f.card_title || ""));
    const badges = make("div", "badges");
    if (card.zodiac) badges.append(badge(`${card.zodiac.symbol} ${card.zodiac.name}`));
    if (card.arcana) badges.append(badge(`Arkan ${card.arcana.number} · ${card.arcana.name}`));
    if (card.style) badges.append(badge(`Styl: ${card.style}`));
    nodes.push(badges);
    if (f.motto) nodes.push(make("p", "motto", `„${f.motto}”`));
    if (f.intro) {
      const intro = make("figure", "intro");
      intro.append(make("blockquote", "", f.intro), make("figcaption", "", `— ${card.llm?.persona || "Wróżbita"}`));
      nodes.push(intro);
    }
    const text = make("div", "fortune-text");
    text.append(...String(f.fortune || "").split(/\n{2,}/).map((t) => make("p", "", t.trim())));
    nodes.push(text);
    const omens = buildOmens(f.omens);
    omens.className = "omens";
    nodes.push(omens);
    nodes.push(make("p", "credits", `Wróżbita: ${card.llm?.persona || "?"} (${card.llm?.label || "?"}) · Malarz: ${card.image?.label || "?"}`));
    if (card.createdAt) {
      const when = new Date(card.createdAt).toLocaleString("pl-PL", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
      nodes.push(make("p", "gallery-date", `W galerii od: ${when}`));
    }
    el.galleryDetail.replaceChildren(...nodes);
    el.galleryDetailError.hidden = true;
    resetDeleteButton();
    el.btnGalleryDelete.hidden = !mine.all()[card.id];
    stopSpeech();
    const key = `gallery-${card.id}-${card.createdAt}`;
    listenLabel(el.btnGalleryListen, speech.done.has(key) ? "again" : speechUrls.has(key) ? "ready" : "idle");
    el.btnGalleryListen.hidden = !card.fortune?.fortune;
    el.galleryDialog.showModal();
    el.galleryDialog.scrollTop = 0;
  }

  function resetDeleteButton() {
    el.btnGalleryDelete.disabled = false;
    el.btnGalleryDelete.dataset.armed = "";
    el.btnGalleryDelete.textContent = "Usuń moją kartę z galerii";
  }

  el.btnGalleryClose.addEventListener("click", () => el.galleryDialog.close());
  el.galleryDialog.addEventListener("close", () => stopSpeech());
  // klik w tło (poza oknem) zamyka podgląd
  el.galleryDialog.addEventListener("click", (e) => {
    if (e.target === el.galleryDialog) el.galleryDialog.close();
  });

  el.btnGalleryDelete.addEventListener("click", async () => {
    const card = openCard;
    const token = card && mine.all()[card.id];
    if (!token) return;
    // dwa kliknięcia zamiast systemowego okienka „na pewno?”
    if (!el.btnGalleryDelete.dataset.armed) {
      el.btnGalleryDelete.dataset.armed = "1";
      el.btnGalleryDelete.textContent = "Na pewno? Kliknij jeszcze raz";
      return;
    }
    el.btnGalleryDelete.disabled = true;
    try {
      const { status, data } = await galleryApi("delete", { id: card.id, deleteToken: token });
      if (status !== 200) throw new Error(data.error || "Nie udało się usunąć karty.");
      mine.remove(card.id);
      if (state?.galleryCardId === card.id) {
        state.galleryCardId = null;
        resetGalleryButton();
        showGalleryButton();
      }
      galleryCards = galleryCards.filter((c) => c.id !== card.id);
      el.galleryDialog.close();
      renderGallery();
    } catch (err) {
      el.galleryDetailError.textContent = networkMessage(err, "Nie udało się usunąć karty.");
      el.galleryDetailError.hidden = false;
      resetDeleteButton();
    }
  });

  // Galeria w trybie demo: tylko w tej przeglądarce (localStorage), bez Workera.
  async function demoGalleryApi(action, payload) {
    const read = () => {
      try { return JSON.parse(localStorage.getItem(DEMO_GALLERY_KEY) || "[]") || []; } catch { return []; }
    };
    const write = (cards) => {
      try { localStorage.setItem(DEMO_GALLERY_KEY, JSON.stringify(cards)); } catch { /* jw. */ }
    };
    await new Promise((r) => setTimeout(r, 300));
    if (action === "list") return { status: 200, data: { cards: read() } };
    if (action === "delete") {
      write(read().filter((c) => c.id !== payload.id));
      return { status: 200, data: { ok: true } };
    }
    const { person, meta, fortune, llm, image, imageUrl } = state;
    const id = `demo-${person.firstName}-${person.lastName}`.toLowerCase().replace(/\s+/g, "-");
    const card = {
      id,
      createdAt: Date.now(),
      person: { firstName: person.firstName, lastName: person.lastName },
      zodiac: meta.zodiac,
      arcana: meta.arcana,
      style: meta.style,
      fortune: { card_title: fortune.card_title, motto: fortune.motto, intro: fortune.intro, fortune: fortune.fortune, omens: fortune.omens },
      llm: { persona: llm.persona, label: llm.label },
      image: { label: (image || meta.image).label },
      imageSrc: imageUrl,
    };
    write([card, ...read().filter((c) => c.id !== id)]);
    return { status: 200, data: { id, deleteToken: "demo" } };
  }

  // ─── Tryb demo (bez Workera i bez kosztów) ─────────────────────────────────
  function demoResponse(person) {
    const zodiac = demoZodiac(person.day, person.month);
    const events = [
      [400, {
        type: "meta",
        zodiac,
        arcana: { number: "XVII", name: "Gwiazda" },
        style: "plastelina × surrealizm",
        llm: { id: "demo/llm", label: "Claude Sonnet 5.5", persona: "Madame Algorytma" },
        image: { id: "demo/image", label: "FLUX.2 [max]" },
      }],
      [2600, {
        type: "fortune",
        llm: { id: "demo/llm", label: "Claude Sonnet 5.5", persona: "Madame Algorytma" },
        substituteFor: null,
        fortune: {
          intro: "Oh là là… Kula mi paruje… nie, to tylko Twoja kawa. Voilà, już widzę!",
          card_title: "Gwiazda Mediaplanu",
          motto: "Kto planuje w Q4, ten świętuje w Q1.",
          fortune:
            `${person.firstName}, ${zodiac.name} w Twoim znaku ustawia się w idealnej linii z kolumną „Budżet” w Excelu. ` +
            "Karta Gwiazdy mówi jasno: Twój najbliższy insight będzie tak świeży, że klient zapyta, czy można go wydrukować.\n\n" +
            "Uważaj na środy — wtedy rebriefy krążą nisko jak mewy nad Bałtykiem. " +
            "Za to piątkowe popołudnia przyniosą zaskakująco krótkiego calla i nieoczekiwanie długą przerwę na kawę.",
          omens: {
            lucky_kpi: "Zasięg 1+ — i to bez dopłaty",
            talisman: "Żółta karteczka z napisem „DONE”",
            avoid: "Odpowiadania „wszystkim” w piątek o 17:58",
            best_time: "Wtorek, 10:17 — gwiazdy i kalendarze są wtedy wolne",
          },
          image_prompt:
            "A hooded, gender-neutral figure in flowing midnight robes holds a glowing media plan beneath a sky of golden stars; " +
            "sticky notes float like lanterns, a laptop rests on a crescent moon. (tryb demo)",
        },
      }],
      [3200, { type: "image", url: demoArt(), image: { id: "demo/image", label: "FLUX.2 [max]" }, substituteFor: null, galleryToken: "demo" }],
      [50, { type: "done" }],
    ];
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        for (const [delay, event] of events) {
          await new Promise((r) => setTimeout(r, delay));
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        }
        controller.close();
      },
    });
    return new Response(stream, { headers: { "Content-Type": "application/x-ndjson" } });
  }

  function demoZodiac(day, month) {
    const signs = [
      [19, "Koziorożec", "♑"], [18, "Wodnik", "♒"], [20, "Ryby", "♓"], [19, "Baran", "♈"],
      [20, "Byk", "♉"], [20, "Bliźnięta", "♊"], [22, "Rak", "♋"], [22, "Lew", "♌"],
      [22, "Panna", "♍"], [22, "Waga", "♎"], [21, "Skorpion", "♏"], [21, "Strzelec", "♐"],
    ];
    const [last, name, symbol] = signs[month - 1];
    if (day <= last) return { name, symbol };
    const [, n2, s2] = signs[month % 12];
    return { name: n2, symbol: s2 };
  }

  function demoArt() {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="768" height="1024" viewBox="0 0 768 1024">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1b1446"/><stop offset="0.6" stop-color="#4a2a7a"/><stop offset="1" stop-color="#c77d4e"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="#ffe9a8" stop-opacity="0.95"/><stop offset="1" stop-color="#ffe9a8" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="768" height="1024" fill="url(#sky)"/>
  <g fill="#fff6d8">
    <circle cx="90" cy="120" r="3"/><circle cx="210" cy="70" r="2"/><circle cx="640" cy="140" r="3"/>
    <circle cx="520" cy="60" r="2"/><circle cx="700" cy="300" r="2"/><circle cx="60" cy="330" r="2"/>
    <circle cx="330" cy="180" r="2"/><circle cx="600" cy="420" r="2"/>
  </g>
  <circle cx="384" cy="250" r="170" fill="url(#glow)"/>
  <path d="M384 120 l22 70 74 0 -60 44 23 70 -59 -43 -59 43 23 -70 -60 -44 74 0z" fill="#ffd86b"/>
  <path d="M600 210 a70 70 0 1 0 40 120 a56 56 0 1 1 -40 -120z" fill="#f3dfa2" opacity="0.9"/>
  <path d="M384 470 c-70 0 -110 60 -120 150 l-40 330 h320 l-40 -330 c-10 -90 -50 -150 -120 -150z" fill="#160f33"/>
  <path d="M384 470 c-46 0 -78 40 -82 96 c30 -26 134 -26 164 0 c-4 -56 -36 -96 -82 -96z" fill="#2b1f5c"/>
  <rect x="300" y="640" width="168" height="120" rx="8" fill="#f3dfa2" transform="rotate(-6 384 700)"/>
  <g fill="#7a4fc0" transform="rotate(-6 384 700)">
    <rect x="322" y="720" width="22" height="28"/><rect x="352" y="700" width="22" height="48"/>
    <rect x="382" y="684" width="22" height="64"/><rect x="412" y="664" width="22" height="84"/>
  </g>
  <rect x="120" y="560" width="70" height="70" fill="#ffe27a" transform="rotate(-12 155 595)"/>
  <rect x="590" y="600" width="70" height="70" fill="#ff9fb2" transform="rotate(10 625 635)"/>
  <rect x="80" y="760" width="64" height="64" fill="#9fe3ff" transform="rotate(8 112 792)"/>
  <rect x="0" y="950" width="768" height="74" fill="#120b28" opacity="0.7"/>
</svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  // ─── Start ─────────────────────────────────────────────────────────────────
  fillSelects();
  el.form.elements.password.value = storage.get();
  route();
  if (DEMO) {
    el.demoBadge.hidden = false;
    $("password-field").hidden = true; // w demo hasło nie jest potrzebne
  }
})();
