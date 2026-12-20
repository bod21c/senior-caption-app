// 잘 들리는 대화: 실시간 자막 + 키워드 요약 프로토타입
// - 음성 인식: 브라우저 내장 Web Speech API (Chrome 권장)
// - 요약: Claude API (사용자가 설정에 넣은 키, 이 기기의 localStorage 에만 저장)

const $ = (id) => document.getElementById(id);

const els = {
  toggle: $("toggleBtn"),
  lines: $("lines"),
  interim: $("interim"),
  hint: $("hint"),
  captions: $("captions"),
  status: $("status"),
  topic: $("topic"),
  keywords: $("keywords"),
  settings: $("settings"),
  apiKey: $("apiKey"),
  model: $("model"),
  interval: $("interval"),
  theme: $("theme"),
};

// ---------- 설정 ----------
const STORE = "seniorCaption.settings";
const defaults = { apiKey: "", model: "claude-opus-5-5", interval: 45, theme: "dark", fontSize: 34 };
let settings = { ...defaults, ...JSON.parse(localStorage.getItem(STORE) || "{}") };

function saveSettings() {
  localStorage.setItem(STORE, JSON.stringify(settings));
}

function applySettings() {
  document.body.className = settings.theme === "dark" ? "" : `theme-${settings.theme}`;
  document.documentElement.style.setProperty("--font-size", `${settings.fontSize}px`);
}

$("settingsBtn").addEventListener("click", () => {
  els.apiKey.value = settings.apiKey;
  els.model.value = settings.model;
  els.interval.value = String(settings.interval);
  els.theme.value = settings.theme;
  els.settings.showModal();
});

$("saveBtn").addEventListener("click", () => {
  settings.apiKey = els.apiKey.value.trim();
  settings.model = els.model.value;
  settings.interval = Number(els.interval.value);
  settings.theme = els.theme.value;
  saveSettings();
  applySettings();
  client = null; // 키가 바뀌었을 수 있으니 다시 만든다
  if (listening) scheduleSummary();
  setStatus(settings.apiKey ? "설정을 저장했어요." : "설정을 저장했어요. 요약을 보려면 API 키를 넣어 주세요.");
});

$("clearBtn").addEventListener("click", () => {
  transcript.length = 0;
  els.lines.innerHTML = "";
  els.interim.textContent = "";
  lastSummarizedCount = 0;
  showSummary({ topic: "대화를 시작하면 여기에 주제가 나와요", keywords: [] });
  els.hint.hidden = false;
  els.settings.close();
  setStatus("대화 내용을 지웠어요.");
});

$("fontUp").addEventListener("click", () => changeFont(4));
$("fontDown").addEventListener("click", () => changeFont(-4));
function changeFont(delta) {
  settings.fontSize = Math.min(64, Math.max(22, settings.fontSize + delta));
  saveSettings();
  applySettings();
}

function setStatus(text, isError = false) {
  els.status.textContent = text;
  els.status.classList.toggle("error", isError);
}

// ---------- 자막 ----------
const transcript = []; // { time: Date, text: string }
const MAX_LINES_ON_SCREEN = 60;

function timeLabel(d) {
  return d.toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });
}

function addLine(text) {
  text = text.trim();
  if (!text) return;
  const entry = { time: new Date(), text };
  transcript.push(entry);
  els.hint.hidden = true;

  els.lines.querySelector(".latest")?.classList.remove("latest");
  const p = document.createElement("p");
  p.className = "line latest";
  const t = document.createElement("span");
  t.className = "time";
  t.textContent = timeLabel(entry.time);
  p.append(t, document.createTextNode(text));
  els.lines.append(p);
  while (els.lines.children.length > MAX_LINES_ON_SCREEN) els.lines.firstChild.remove();
  scrollToBottom();
}

function scrollToBottom() {
  els.captions.scrollTop = els.captions.scrollHeight;
}

// ---------- 음성 인식 ----------
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;
let listening = false;
let wakeLock = null;

if (!SpeechRecognition) {
  els.toggle.disabled = true;
  setStatus("이 브라우저는 음성 인식을 지원하지 않아요. 안드로이드나 PC의 Chrome에서 열어 주세요.", true);
}

function createRecognition() {
  const r = new SpeechRecognition();
  r.lang = "ko-KR";
  r.continuous = true;
  r.interimResults = true;

  r.onresult = (event) => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const res = event.results[i];
      if (res.isFinal) addLine(res[0].transcript);
      else interim += res[0].transcript;
    }
    els.interim.textContent = interim;
    if (interim) scrollToBottom();
  };

  r.onerror = (event) => {
    if (event.error === "no-speech" || event.error === "aborted") return; // 조용할 때는 그냥 다시 듣는다
    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      stopListening();
      setStatus("마이크 사용이 허용되지 않았어요. 주소창 옆 자물쇠를 눌러 마이크를 허용해 주세요.", true);
      return;
    }
    if (event.error === "network") {
      setStatus("인터넷 연결을 확인해 주세요. 다시 시도하는 중이에요.", true);
      return;
    }
    setStatus(`음성 인식 오류: ${event.error}`, true);
  };

  // Chrome은 조용하면 스스로 멈추므로, 듣기 중이면 자동으로 다시 시작한다.
  r.onend = () => {
    els.interim.textContent = "";
    if (listening) {
      setTimeout(() => {
        if (listening) {
          try { r.start(); } catch { /* 이미 시작됨 */ }
        }
      }, 250);
    }
  };
  return r;
}

async function startListening() {
  recognition ??= createRecognition();
  listening = true;
  try {
    recognition.start();
  } catch { /* 이미 시작됨 */ }
  els.toggle.textContent = "⏹ 멈추기";
  els.toggle.classList.add("listening");
  setStatus(settings.apiKey ? "듣고 있어요." : "듣고 있어요. (요약을 보려면 설정에서 API 키를 넣어 주세요)");
  scheduleSummary();
  try {
    wakeLock = await navigator.wakeLock?.request("screen"); // 화면이 꺼지지 않게
  } catch { /* 지원하지 않으면 무시 */ }
}

function stopListening() {
  listening = false;
  recognition?.stop();
  els.toggle.textContent = "🎤 듣기 시작";
  els.toggle.classList.remove("listening");
  els.interim.textContent = "";
  clearInterval(summaryTimer);
  summaryTimer = null;
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  setStatus("멈췄어요.");
  summarize(); // 마지막으로 한 번 요약
}

els.toggle.addEventListener("click", () => (listening ? stopListening() : startListening()));

document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState === "visible" && listening && !wakeLock) {
    try { wakeLock = await navigator.wakeLock?.request("screen"); } catch { /* 무시 */ }
  }
});

// ---------- 키워드 요약 (Claude) ----------
let client = null;
let summaryTimer = null;
let summarizing = false;
let lastSummarizedCount = 0;
let lastSummary = null;
const RECENT_MS = 3 * 60 * 1000; // 최근 3분 대화를 요약

const SUMMARY_SCHEMA = {
  type: "object",
  properties: {
    topic: { type: "string", description: "지금 나누는 이야기의 주제를 한 문장(20자 안팎)으로" },
    keywords: {
      type: "array",
      items: { type: "string" },
      description: "대화의 핵심 키워드 3~5개 (사람 이름, 장소, 날짜, 숫자 우선)",
    },
  },
  required: ["topic", "keywords"],
  additionalProperties: false,
};

const SYSTEM_PROMPT = `당신은 청력이 약한 어르신이 주변 대화를 따라가도록 돕는 도우미입니다.
음성 인식으로 받아 적은 대화 기록이 주어집니다. 받아쓰기라서 오타나 잘못 들린 단어가 있을 수 있으니 문맥으로 바로잡아 이해하세요.
어르신이 한눈에 알아보도록 "지금 무슨 이야기를 하는지"를 짧고 쉬운 우리말로 정리하세요.
- topic: 지금 나누는 이야기의 주제를 한 문장으로, 20자 안팎, 쉬운 말로.
- keywords: 핵심 키워드 3~5개. 사람 이름, 장소, 날짜와 시간, 숫자, 약속처럼 놓치면 안 되는 것을 먼저. 각 키워드는 짧게(1~3 단어).
대화가 거의 없거나 알아들을 수 없으면 topic에 "아직 대화가 적어요"라고 쓰고 keywords는 비워 두세요.`;

async function getClient() {
  if (client) return client;
  const { default: Anthropic } = await import("./vendor/anthropic-sdk.js");
  // 프로토타입: 키를 사용자의 기기에만 두고 브라우저에서 바로 호출한다.
  client = new Anthropic({ apiKey: settings.apiKey, dangerouslyAllowBrowser: true });
  return client;
}

function scheduleSummary() {
  clearInterval(summaryTimer);
  summaryTimer = setInterval(summarize, settings.interval * 1000);
}

function showSummary({ topic, keywords }) {
  els.topic.textContent = topic;
  els.keywords.innerHTML = "";
  for (const k of keywords.slice(0, 5)) {
    const li = document.createElement("li");
    li.textContent = k;
    els.keywords.append(li);
  }
}

async function summarize() {
  if (!settings.apiKey || summarizing) return;
  if (transcript.length === lastSummarizedCount) return; // 새 대화가 없으면 건너뜀
  const since = Date.now() - RECENT_MS;
  const recent = transcript.filter((e) => e.time.getTime() >= since);
  if (recent.length === 0) return;

  summarizing = true;
  const countAtStart = transcript.length;
  const text = recent.map((e) => `[${timeLabel(e.time)}] ${e.text}`).join("\n");
  const prev = lastSummary ? `\n\n(직전 요약: ${lastSummary.topic} / ${lastSummary.keywords.join(", ")})` : "";

  try {
    const anthropic = await getClient();
    const response = await anthropic.beta.messages.create({
      model: settings.model,
      max_tokens: 16000,
      system: SYSTEM_PROMPT,
      output_config: {
        effort: "low",
        format: { type: "json_schema", schema: SUMMARY_SCHEMA },
      },
      ...fallbackParams(settings.model),
      messages: [{ role: "user", content: `최근 대화 기록:\n${text}${prev}` }],
    });

    if (response.stop_reason === "refusal") {
      setStatus("이번 요약은 건너뛰었어요.");
      return;
    }
    const block = response.content.find((b) => b.type === "text");
    if (!block) return;
    const parsed = JSON.parse(block.text);
    lastSummary = { topic: String(parsed.topic || ""), keywords: (parsed.keywords || []).map(String) };
    lastSummarizedCount = countAtStart;
    showSummary(lastSummary);
    if (listening) setStatus(`요약 갱신: ${timeLabel(new Date())}`);
  } catch (err) {
    console.error(err);
    const status = err?.status;
    if (status === 401) setStatus("API 키가 올바르지 않아요. 설정에서 다시 확인해 주세요.", true);
    else if (status === 429) setStatus("요약 요청이 많아 잠시 쉬어요. 다음 주기에 다시 할게요.", true);
    else setStatus("요약을 가져오지 못했어요. 자막은 계속 나와요.", true);
  } finally {
    summarizing = false;
  }
}

// Opus 5.5 / Sonnet 5.5 는 안전 필터가 요청을 거절할 때 같은 요청을 다른 모델로 이어서 처리한다.
function fallbackParams(model) {
  if (model === "claude-opus-5-5" || model === "claude-sonnet-5-5") {
    return { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" };
  }
  return {};
}

applySettings();
