(function () {
  "use strict";

  var STORAGE_KEY = "stanbyme_aidash_v1";
  var DATA = window.AIDASH_DATA;
  var WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
  var CITY_ORDER = Object.keys(DATA.cities);

  var state = {
    theme: "dark",
    city: "서울",
    intervalMin: 15,
    tone: "warm",
    topic: "top",
    customKeyword: "",
    geminiKey: "",
    aiModePref: "smart",
    voice: "Leda",
    memo: "우산·텀블러 챙기기\n저녁 장보기: 두부, 애호박",
    events: {},
    calYear: new Date().getFullYear(),
    calMonth: new Date().getMonth(),
    selectedDateKey: "",
    learnKind: "english",
    learnIndex: 0,
    learnMasked: false,
    weather: null,
    newsItems: [],
    briefingText: "",
    aiMode: "local",
    activePrompt: null,
    activeResultText: "",
    activeArticleText: "",
    promptVariant: {},
    nextRefreshAt: Date.now() + 15 * 60 * 1000,
    refreshing: false
  };

  function isGeminiActive() {
    return state.aiModePref === "gemini" && Boolean(state.geminiKey);
  }

  // Audio TTS Player state (replaces broken webOS speechSynthesis)
  var ttsAudio = null;
  var ttsAudioCtx = null;
  var ttsSourceNode = null;
  var ttsQueue = [];
  var ttsLang = "ko";
  var ttsSession = 0;

  function el(id) {
    return document.getElementById(id);
  }

  function loadSettings() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      var saved = JSON.parse(raw);
      if (saved.theme === "light" || saved.theme === "dark") state.theme = saved.theme;
      if (saved.city && DATA.cities[saved.city]) state.city = saved.city;
      if (saved.intervalMin) state.intervalMin = parseInt(saved.intervalMin, 10) || 15;
      if (saved.topic) state.topic = saved.topic;
      if (typeof saved.customKeyword === "string") state.customKeyword = saved.customKeyword;
      if (typeof saved.geminiKey === "string") state.geminiKey = saved.geminiKey;
      if (saved.aiModePref === "gemini" || saved.aiModePref === "smart") {
        state.aiModePref = saved.aiModePref;
      } else {
        state.aiModePref = "smart";
      }
      if (typeof saved.voice === "string" && saved.voice) state.voice = saved.voice;
      if (typeof saved.memo === "string") state.memo = saved.memo;
      if (saved.events && typeof saved.events === "object") state.events = saved.events;
      if (saved.learnKind && DATA.learning[saved.learnKind]) state.learnKind = saved.learnKind;
    } catch (e) {
      // ignore storage error
    }
  }

  function saveSettings() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        theme: state.theme,
        city: state.city,
        intervalMin: state.intervalMin,
        topic: state.topic,
        customKeyword: state.customKeyword,
        geminiKey: state.geminiKey,
        aiModePref: state.aiModePref,
        voice: state.voice,
        memo: state.memo,
        events: state.events,
        learnKind: state.learnKind
      }));
    } catch (e) {
      // ignore storage error
    }
  }

  var toastTimer = null;
  function showToast(msg) {
    var box = el("toast");
    if (!box) return;
    box.textContent = msg;
    box.classList.remove("hidden");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      box.classList.add("hidden");
    }, 2200);
  }

  function applyTheme() {
    document.documentElement.setAttribute("data-theme", state.theme);
    var glyph = el("theme-glyph");
    if (glyph) glyph.textContent = state.theme === "dark" ? "☀️" : "🌙";
  }

  function getDayPeriod(hour) {
    if (hour >= 5 && hour < 11) {
      return { badge: "아침 브리핑", title: "아침 브리핑", greeting: "상쾌한 아침이에요. 오늘 일정을 가볍게 확인해 보세요." };
    }
    if (hour >= 11 && hour < 17) {
      return { badge: "오후 브리핑", title: "점심 · 오후 브리핑", greeting: "든든한 점심 드셨나요? 오후 날씨와 뉴스를 정리했어요." };
    }
    if (hour >= 17 && hour < 22) {
      return { badge: "저녁 브리핑", title: "저녁 브리핑", greeting: "오늘 하루 수고 많았어요. 편안한 저녁 보내세요." };
    }
    return { badge: "밤 브리핑", title: "밤 브리핑", greeting: "조용한 밤이에요. 내일 준비를 위해 가볍게 살펴보세요." };
  }

  function pad2(n) {
    return n < 10 ? "0" + n : String(n);
  }

  function updateClock() {
    var now = new Date();
    var h = now.getHours();
    var m = now.getMinutes();
    var ampm = h >= 12 ? "PM" : "AM";
    var h12 = h % 12;
    if (h12 === 0) h12 = 12;

    var timeText = pad2(h12) + ":" + pad2(m);
    var dateShort = now.getFullYear() + "년 " + (now.getMonth() + 1) + "월 " + now.getDate() + "일 (" + WEEKDAYS[now.getDay()] + ")";

    el("rail-time").textContent = timeText;
    el("rail-ampm").textContent = ampm;
    el("rail-date").textContent = dateShort;

    var period = getDayPeriod(h);
    el("day-mode-badge").textContent = period.badge;
    el("briefing-title").textContent = period.title;

    if (!state.refreshing && Date.now() >= state.nextRefreshAt) {
      refreshAll(true);
    }
  }

  function setAiStatus(mode) {
    var showGemini = (mode === "gemini" && isGeminiActive());
    state.aiMode = showGemini ? "gemini" : "local";
    var pill = el("ai-status-pill");
    if (!pill) return;
    if (showGemini) {
      pill.textContent = "Gemini 연결됨";
      pill.className = "status-pill status-gemini";
    } else {
      pill.textContent = "스마트 요약";
      pill.className = "status-pill status-local";
    }
  }

  function callAI(task, prompt) {
    if (!isGeminiActive()) {
      setAiStatus("local");
      return Promise.resolve({ mode: "local", text: "" });
    }

    var headers = { "Content-Type": "application/json" };
    if (state.geminiKey) {
      headers["X-Gemini-Key"] = state.geminiKey;
    }

    return fetch("/api/ai", {
      method: "POST",
      headers: headers,
      body: JSON.stringify({
        task: task,
        tone: state.tone,
        prompt: prompt
      })
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!isGeminiActive()) {
          setAiStatus("local");
          return { mode: "local", text: "" };
        }
        if (res.ok && data && data.ok && data.mode === "gemini" && data.text) {
          setAiStatus("gemini");
          return { mode: "gemini", text: cleanMarkdown(data.text) };
        }
        if (state.geminiKey && data && data.ok === false) {
          setAiStatus("local");
          return {
            mode: "local",
            text: "",
            status: data.status || res.status,
            error: data.error || "API 연결 실패"
          };
        }
        return { mode: "local", text: "" };
      });
    }).catch(function () {
      return { mode: "local", text: "" };
    });
  }

  function cleanMarkdown(str) {
    if (!str) return "";
    return String(str).replace(/\*\*/g, "").replace(/^#+\s*/gm, "").trim();
  }

  function applyPmClass(node, level) {
    node.className = "metric-v pm-badge";
    if (level === "good") node.className += " pm-good";
    else if (level === "moderate") node.className += " pm-moderate";
    else if (level === "bad") node.className += " pm-bad";
    else if (level === "very-bad") node.className += " pm-very-bad";
  }

  function buildLocalBriefing(w) {
    var cur = w.current;
    var today = w.today;
    var pm25 = w.air.pm25Grade ? w.air.pm25Grade.label : "정보 없음";
    var diff = (typeof today.maxTemp === "number" && typeof today.minTemp === "number") ? (today.maxTemp - today.minTemp) : 0;

    var line1 = state.city + "은 지금 " + cur.condition + ", " + cur.temp + "°예요. ";
    if (state.tone === "concise") {
      line1 = state.city + " " + cur.temp + "°(" + cur.condition + "), 최저 " + today.minTemp + "°/최고 " + today.maxTemp + "°입니다. ";
    } else if (state.tone === "kids") {
      line1 = "오늘 " + state.city + " 날씨는 '" + cur.condition + "'이고 기온은 " + cur.temp + "도예요! ";
    }

    var line2 = "";
    if (today.rainProb >= 40) {
      line2 = "비 소식(강수확률 " + today.rainProb + "%)이 있으니 외출할 때 우산을 꼭 챙기세요.";
    } else if (diff >= 10) {
      line2 = "일교차가 " + diff + "°로 크니 겉옷을 챙기시고, 초미세먼지는 '" + pm25 + "' 수준이에요.";
    } else if (w.air.pm25Grade.level === "bad" || w.air.pm25Grade.level === "very-bad") {
      line2 = "초미세먼지가 '" + pm25 + "'이라 외출 시 마스크를 챙기고 창문 환기는 짧게 해주세요.";
    } else {
      line2 = "초미세먼지는 '" + pm25 + "'이라 쾌적해요. " + w.outfit + " 차림을 추천합니다.";
    }

    return line1 + line2;
  }

  function renderWeather(w) {
    state.weather = w;
    var cur = w.current;
    var today = w.today;
    var air = w.air;

    el("btn-cycle-city").textContent = w.city + " ▾";
    el("env-icon").textContent = cur.icon;
    el("env-temp").textContent = cur.temp !== null ? cur.temp + "°" : "--°";
    el("env-cond").textContent = cur.condition;
    el("env-hl").textContent = today.maxTemp + "° / " + today.minTemp + "°";
    el("env-rain").textContent = today.rainProb + "%";

    var pm10El = el("env-pm10");
    pm10El.textContent = air.pm10 !== null ? (air.pm10Grade.label + " (" + air.pm10 + ")") : "정보 없음";
    applyPmClass(pm10El, air.pm10Grade.level);

    var pm25El = el("env-pm25");
    pm25El.textContent = air.pm25 !== null ? (air.pm25Grade.label + " (" + air.pm25 + ")") : "정보 없음";
    applyPmClass(pm25El, air.pm25Grade.level);

    el("env-feels").textContent = cur.feelsLike !== null ? cur.feelsLike + "°" : "--°";
    el("env-hum-wind").textContent = (cur.humidity !== null ? cur.humidity + "%" : "--%") + " · " + (cur.wind !== null ? cur.wind + "m/s" : "--");
    el("chip-outfit").textContent = w.outfit;

    var now = new Date();
    el("briefing-time").textContent = pad2(now.getHours()) + ":" + pad2(now.getMinutes());

    var localBrief = buildLocalBriefing(w);
    state.briefingText = localBrief;
    el("briefing-summary").textContent = localBrief;
    el("briefing-source").textContent = "실시간 기상";

    var aiPrompt =
      "지역: " + w.city +
      ", 현재: " + cur.temp + "°C " + cur.condition +
      ", 체감: " + cur.feelsLike + "°C" +
      ", 최저/최고: " + today.minTemp + "°C/" + today.maxTemp + "°C" +
      ", 강수확률: " + today.rainProb + "%" +
      ", 미세먼지(PM10): " + (air.pm10 !== null ? air.pm10 + " (" + air.pm10Grade.label + ")" : "정보없음") +
      ", 초미세먼지(PM2.5): " + (air.pm25 !== null ? air.pm25 + " (" + air.pm25Grade.label + ")" : "정보없음") +
      ", 기본 옷차림 참고: " + w.outfit +
      ". 이 정보로 1~2문장 브리핑을 작성해줘.";

    callAI("briefing", aiPrompt).then(function (res) {
      if (res.mode === "gemini" && res.text) {
        state.briefingText = res.text;
        el("briefing-summary").textContent = res.text;
        el("briefing-source").textContent = "Gemini 브리핑";
      }
    });
  }

  function fetchWeather() {
    var coords = DATA.cities[state.city] || DATA.cities["서울"];
    var url = "/api/weather?lat=" + encodeURIComponent(coords.lat) +
              "&lon=" + encodeURIComponent(coords.lon) +
              "&city=" + encodeURIComponent(state.city);

    return fetch(url).then(function (res) {
      if (!res.ok) throw new Error("Weather HTTP " + res.status);
      return res.json();
    }).then(function (data) {
      if (data && data.ok) {
        renderWeather(data);
      }
    }).catch(function () {
      el("briefing-summary").textContent = "날씨 서버에 잠시 연결하지 못했어요. 잠시 후 다시 새로고침해 주세요.";
      el("env-cond").textContent = "연결 대기 중";
    });
  }

  function formatTimeAgo(iso) {
    if (!iso) return "";
    var diffMin = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
    if (isNaN(diffMin) || diffMin < 1) return "방금 전";
    if (diffMin < 60) return diffMin + "분 전";
    var diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return diffHr + "시간 전";
    return Math.floor(diffHr / 24) + "일 전";
  }

  function renderNewsList(lines, sourceLabel) {
    var list = el("news-summary-list");
    list.innerHTML = "";
    el("news-source-tag").textContent = sourceLabel;

    if (!lines || !lines.length) {
      var empty = document.createElement("li");
      empty.className = "news-item loading-item";
      empty.textContent = "표시할 최신 뉴스가 아직 없어요.";
      list.appendChild(empty);
      return;
    }

    for (var i = 0; i < lines.length && i < 3; i++) {
      var entry = lines[i];
      var li = document.createElement("li");
      li.className = "news-item";
      li.innerHTML =
        '<span class="news-num">' + (i + 1) + '</span>' +
        '<div class="news-text-wrap">' +
          '<span class="news-line"></span>' +
          (entry.meta ? '<span class="news-src"></span>' : '') +
        '</div>';
      li.querySelector(".news-line").textContent = entry.text;
      if (entry.meta) {
        li.querySelector(".news-src").textContent = entry.meta;
      }
      li.addEventListener("click", openNewsModal);
      list.appendChild(li);
    }
  }

  function parseThreeLines(text) {
    var rawLines = String(text || "").split(/\r?\n/);
    var result = [];
    for (var i = 0; i < rawLines.length; i++) {
      var line = rawLines[i].replace(/^\s*(?:\d+[.)]|[-•·])\s*/, "").trim();
      if (line) {
        result.push({ text: line, meta: "Gemini AI 핵심 요약" });
      }
      if (result.length >= 3) break;
    }
    return result;
  }

  function fetchNews() {
    var url = "/api/news?topic=" + encodeURIComponent(state.topic);
    if (state.topic === "custom" && state.customKeyword) {
      url = "/api/news?q=" + encodeURIComponent(state.customKeyword);
    }

    el("news-summary-list").innerHTML = '<li class="news-item loading-item">최신 뉴스를 불러오는 중...</li>';

    return fetch(url).then(function (res) {
      if (!res.ok) throw new Error("News HTTP " + res.status);
      return res.json();
    }).then(function (data) {
      if (!data || !data.ok || !data.items) throw new Error("No news items");
      state.newsItems = data.items;

      var topThree = data.items.slice(0, 3).map(function (item) {
        var ago = formatTimeAgo(item.pubDate);
        return {
          text: item.title,
          meta: item.source + (ago ? " · " + ago : "")
        };
      });
      renderNewsList(topThree, "실시간 헤드라인");

      var titlesForAi = data.items.slice(0, 6).map(function (item, idx) {
        return (idx + 1) + ". " + item.title + " (" + item.source + ")";
      }).join("\n");

      callAI("news_digest", "아래 [" + data.label + "] 뉴스 제목들을 핵심만 3줄로 요약해줘:\n" + titlesForAi)
        .then(function (res) {
          if (res.mode === "gemini" && res.text) {
            var parsed = parseThreeLines(res.text);
            if (parsed.length > 0) {
              renderNewsList(parsed, "Gemini 3줄 요약");
            }
          }
        });
    }).catch(function () {
      renderNewsList([], "연결 대기");
    });
  }

  function renderPromptGrid() {
    var grid = el("prompt-grid");
    grid.innerHTML = "";

    for (var i = 0; i < DATA.prompts.length; i++) {
      (function (item) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "prompt-chip";
        btn.innerHTML =
          '<span class="prompt-emoji">' + item.emoji + '</span>' +
          '<span class="prompt-copy">' +
            '<span class="prompt-label"></span>' +
            '<span class="prompt-sub"></span>' +
          '</span>';
        btn.querySelector(".prompt-label").textContent = item.label;
        btn.querySelector(".prompt-sub").textContent = item.sub;
        btn.addEventListener("click", function () {
          runPromptChip(item, false);
        });
        grid.appendChild(btn);
      })(DATA.prompts[i]);
    }
  }

  function runPromptChip(item, rotateVariant) {
    state.activePrompt = item;
    el("result-badge").textContent = item.emoji + " 원터치 질문 결과";
    el("result-title").textContent = item.label;
    el("result-body").textContent = "정리하고 있어요...";
    el("result-meta").textContent = "불러오는 중";
    openModal("modal-result");

    var variant = state.promptVariant[item.id] || 0;
    if (rotateVariant) {
      variant = (variant + 1) % item.fallbacks.length;
      state.promptVariant[item.id] = variant;
    }

    var contextHint = "";
    if (state.weather && state.weather.current) {
      contextHint = " (참고: 현재 " + state.city + " " + state.weather.current.temp + "°C, " + state.weather.current.condition + ")";
    }

    callAI("prompt", item.prompt + contextHint).then(function (res) {
      if (res.mode === "gemini" && res.text) {
        state.activeResultText = res.text;
        el("result-body").textContent = res.text;
        el("result-meta").textContent = "Gemini AI 실시간 답변";
      } else {
        var fallback = item.fallbacks[variant] || item.fallbacks[0];
        state.activeResultText = fallback;
        el("result-body").textContent = fallback;
        el("result-meta").textContent = "스마트 추천 (설정에서 Gemini 키 입력 시 실시간 생성)";
      }
    });
  }

  function renderLearningCard() {
    var deck = DATA.learning[state.learnKind] || DATA.learning.english;
    if (state.learnIndex >= deck.length) state.learnIndex = 0;
    var card = deck[state.learnIndex];

    el("learn-tag").textContent = card.tag;
    el("learn-title").textContent = card.title;
    el("learn-meaning").textContent = card.meaning;
    el("learn-example").textContent = card.example;

    var ansBox = el("learn-answer-box");
    var toggleBtn = el("btn-learn-toggle");
    if (state.learnMasked) {
      ansBox.classList.add("is-masked");
      toggleBtn.textContent = "정답 보기";
    } else {
      ansBox.classList.remove("is-masked");
      toggleBtn.textContent = "정답 가리기";
    }

    var tabs = el("learning-tabs").querySelectorAll(".seg-tab");
    for (var i = 0; i < tabs.length; i++) {
      var isAct = tabs[i].getAttribute("data-kind") === state.learnKind;
      if (isAct) tabs[i].classList.add("active");
      else tabs[i].classList.remove("active");
    }
  }

  // ===== Server-proxied MP3 TTS (works reliably on LG StanbyME webOS 6.0) =====
  var ttsObjectUrl = null;

  function revokeTtsObjectUrl() {
    if (ttsObjectUrl) {
      try { URL.revokeObjectURL(ttsObjectUrl); } catch (e) {}
      ttsObjectUrl = null;
    }
  }

  function stopSpeaking() {
    ttsSession += 1;
    ttsQueue = [];
    if (ttsSourceNode) {
      try {
        ttsSourceNode.onended = null;
        ttsSourceNode.stop();
        ttsSourceNode.disconnect();
      } catch (e) {}
      ttsSourceNode = null;
    }
    if (ttsAudio) {
      try {
        ttsAudio.pause();
        ttsAudio.currentTime = 0;
      } catch (e) {}
    }
    revokeTtsObjectUrl();
    if (window.speechSynthesis) {
      try { window.speechSynthesis.cancel(); } catch (e) {}
    }
  }

  function ensureAudioContext() {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!ttsAudioCtx) {
      ttsAudioCtx = new AC();
    }
    if (ttsAudioCtx.state === "suspended" && typeof ttsAudioCtx.resume === "function") {
      try { ttsAudioCtx.resume(); } catch (e) {}
    }
    return ttsAudioCtx;
  }

  function splitTextForTts(text) {
    var cleaned = String(text || "")
      .replace(/[\r\n]+/g, ". ")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleaned) return [];

    var parts = cleaned.split(/(?<=[.!?])\s+/);
    var chunks = [];
    var current = "";

    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (!p) continue;
      if ((current + " " + p).trim().length <= 165) {
        current = (current + " " + p).trim();
      } else {
        if (current) chunks.push(current);
        if (p.length <= 165) {
          current = p;
        } else {
          for (var j = 0; j < p.length; j += 160) {
            chunks.push(p.slice(j, j + 160));
          }
          current = "";
        }
      }
    }
    if (current) chunks.push(current);
    return chunks.slice(0, 8);
  }

  function ensureTtsAudio() {
    if (!ttsAudio) {
      ttsAudio = new Audio();
      ttsAudio.preload = "auto";
    }
    return ttsAudio;
  }

  function applyVoiceTuning(audio, isNativeCuteVoice) {
    var pitchPreserve = isNativeCuteVoice ? true : false;
    try { audio.preservesPitch = pitchPreserve; } catch (e) {}
    try { audio.webkitPreservesPitch = pitchPreserve; } catch (e) {}
    try { audio.mozPreservesPitch = pitchPreserve; } catch (e) {}
    audio.playbackRate = isNativeCuteVoice ? 1.0 : (ttsLang.indexOf("en") === 0 ? 1.14 : 1.22);
  }

  var ttsCache = {};

  function parseWavToAudioBuffer(ctx, arrayBuf) {
    // Direct PCM16 little-endian parser — works on every webOS/Chromium version
    // even if <audio> blob: URLs or WAV decodeAudioData fail.
    var view = new DataView(arrayBuf);
    var sampleRate = 24000;
    var dataOffset = 0;
    var dataLen = arrayBuf.byteLength;

    if (
      arrayBuf.byteLength >= 44 &&
      view.getUint8(0) === 0x52 && // R
      view.getUint8(1) === 0x49 && // I
      view.getUint8(2) === 0x46 && // F
      view.getUint8(3) === 0x46    // F
    ) {
      var sr = view.getUint32(24, true);
      if (sr >= 8000 && sr <= 48000) sampleRate = sr;
      var pos = 12;
      while (pos + 8 <= arrayBuf.byteLength) {
        var cid0 = view.getUint8(pos);
        var cid1 = view.getUint8(pos + 1);
        var cid2 = view.getUint8(pos + 2);
        var cid3 = view.getUint8(pos + 3);
        var csize = view.getUint32(pos + 4, true);
        if (cid0 === 0x64 && cid1 === 0x61 && cid2 === 0x74 && cid3 === 0x61) { // "data"
          dataOffset = pos + 8;
          dataLen = Math.min(csize, arrayBuf.byteLength - dataOffset);
          break;
        }
        pos += 8 + csize + (csize % 2);
      }
      if (dataOffset === 0) {
        dataOffset = 44;
        dataLen = Math.max(0, arrayBuf.byteLength - 44);
      }
    }

    var sampleCount = Math.floor(dataLen / 2);
    if (sampleCount <= 0) return null;

    var audioBuf = ctx.createBuffer(1, sampleCount, sampleRate);
    var channel = audioBuf.getChannelData(0);
    for (var i = 0; i < sampleCount; i++) {
      var s = view.getInt16(dataOffset + i * 2, true);
      channel[i] = s < 0 ? s / 32768 : s / 32767;
    }
    return audioBuf;
  }

  function startAudioBuffer(ctx, audioBuf, sessionId, statusEl, label) {
    if (sessionId !== ttsSession) return;
    var src = ctx.createBufferSource();
    src.buffer = audioBuf;
    src.playbackRate.value = 1.0;
    src.connect(ctx.destination);
    ttsSourceNode = src;
    src.onended = function () {
      if (ttsSourceNode === src) ttsSourceNode = null;
    };
    try {
      src.start(0);
      if (statusEl && label) {
        statusEl.className = "form-help status-ok";
        statusEl.textContent = "✅ 재생 중: " + label;
      }
    } catch (e) {
      if (statusEl) {
        statusEl.className = "form-help status-err";
        statusEl.textContent = "⚠️ 오디오 재생 실패: " + (e && e.message ? e.message : "unknown");
      }
    }
  }

  function playGeminiArrayBuffer(arrayBuf, sessionId, statusEl, label) {
    if (sessionId !== ttsSession) return;
    var ctx = ensureAudioContext();
    if (!ctx) {
      // Very old browser fallback
      playGeminiBlobFallback(new Blob([arrayBuf], { type: "audio/wav" }), sessionId);
      return;
    }

    // Try direct PCM16 buffer first (zero codec latency, 100% reliable on webOS 6.0)
    try {
      var directBuf = parseWavToAudioBuffer(ctx, arrayBuf);
      if (directBuf) {
        startAudioBuffer(ctx, directBuf, sessionId, statusEl, label);
        return;
      }
    } catch (e) {}

    // Fallback to browser decodeAudioData
    if (typeof ctx.decodeAudioData === "function") {
      ctx.decodeAudioData(arrayBuf.slice(0), function (decoded) {
        startAudioBuffer(ctx, decoded, sessionId, statusEl, label);
      }, function () {
        if (statusEl) {
          statusEl.className = "form-help status-err";
          statusEl.textContent = "⚠️ 오디오 디코딩 실패";
        } else if (sessionId === ttsSession) {
          playNextTtsChunk(sessionId);
        }
      });
    }
  }

  function playGeminiBlobFallback(blob, sessionId) {
    if (sessionId !== ttsSession) return;
    var audio = ensureTtsAudio();
    revokeTtsObjectUrl();
    ttsObjectUrl = URL.createObjectURL(blob);
    audio.src = ttsObjectUrl;
    applyVoiceTuning(audio, true);
    audio.onended = function () { revokeTtsObjectUrl(); };
    audio.onerror = function () {
      revokeTtsObjectUrl();
      if (sessionId === ttsSession) playNextTtsChunk(sessionId);
    };
    var p = audio.play();
    if (p && typeof p.catch === "function") p.catch(function () {});
  }

  function playHtmlAudioFallback(audioUrl, sessionId) {
    var audio = ensureTtsAudio();
    revokeTtsObjectUrl();
    audio.src = audioUrl;
    applyVoiceTuning(audio, false);
    audio.onended = function () {
      if (sessionId === ttsSession) {
        playNextTtsChunk(sessionId);
      }
    };
    audio.onerror = function () {
      if (sessionId === ttsSession && ttsQueue.length) {
        playNextTtsChunk(sessionId);
      }
    };
    var playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(function () {});
    }
  }

  function playNextTtsChunk(sessionId) {
    if (sessionId !== ttsSession || !ttsQueue.length) return;
    var chunk = ttsQueue.shift();
    var audioUrl = "/api/tts?lang=" + encodeURIComponent(ttsLang) + "&text=" + encodeURIComponent(chunk);
    var ctx = ensureAudioContext();

    if (!ctx || typeof ctx.decodeAudioData !== "function") {
      playHtmlAudioFallback(audioUrl, sessionId);
      return;
    }

    fetch(audioUrl)
      .then(function (res) {
        if (!res.ok) throw new Error("TTS HTTP " + res.status);
        return res.arrayBuffer();
      })
      .then(function (buf) {
        if (sessionId !== ttsSession) return;
        ctx.decodeAudioData(buf, function (decoded) {
          if (sessionId !== ttsSession) return;
          var src = ctx.createBufferSource();
          src.buffer = decoded;
          src.playbackRate.value = ttsLang.indexOf("en") === 0 ? 1.02 : 1.06;
          if (src.detune) {
            src.detune.value = 0;
          }
          src.connect(ctx.destination);
          ttsSourceNode = src;
          src.onended = function () {
            if (ttsSourceNode === src) ttsSourceNode = null;
            if (sessionId === ttsSession) {
              playNextTtsChunk(sessionId);
            }
          };
          src.start(0);
        }, function () {
          if (sessionId === ttsSession) {
            playHtmlAudioFallback(audioUrl, sessionId);
          }
        });
      })
      .catch(function () {
        if (sessionId === ttsSession) {
          playHtmlAudioFallback(audioUrl, sessionId);
        }
      });
  }

  function tryGeminiCuteTts(text, lang, sessionId, overrideVoice, statusEl) {
    var voice = overrideVoice || state.voice || "Leda";
    var cleanText = String(text || "").replace(/[\r\n]+/g, " ").trim().slice(0, 1100);
    var cacheKey = (lang || "ko") + "|" + voice + "|" + cleanText;
    if (ttsCache[cacheKey]) {
      playGeminiArrayBuffer(ttsCache[cacheKey], sessionId, statusEl, voice + " (캐시 즉시 재생)");
      return Promise.resolve(true);
    }

    var headers = { "Content-Type": "application/json" };
    if (state.geminiKey) {
      headers["X-Gemini-Key"] = state.geminiKey;
    }

    if (statusEl) {
      statusEl.className = "form-help";
      statusEl.textContent = voice + " 음성을 생성하고 있습니다...";
    }

    return fetch("/api/tts", {
      method: "POST",
      headers: headers,
      body: JSON.stringify({
        text: cleanText,
        lang: lang || "ko",
        style: "cute",
        voice: voice
      })
    }).then(function (res) {
      var ct = (res.headers.get("Content-Type") || "").toLowerCase();
      var engine = res.headers.get("X-TTS-Engine") || "";
      var model = res.headers.get("X-TTS-Model") || "";
      var usedVoice = res.headers.get("X-TTS-Voice") || voice;

      if (!res.ok || ct.indexOf("audio/") === -1) {
        return res.json().then(function (info) {
          var msg = "잠시 후 다시 눌러주세요";
          if (info && info.status === 429) {
            msg = "Gemini 음성 할당량 초과(429) · 일일 무료 한도 소진(오후 5시 초기화)";
          } else if (info && info.status) {
            msg = "Gemini 음성 오류 (" + info.status + ")";
          }
          if (statusEl) {
            statusEl.className = "form-help status-err";
            statusEl.textContent = "⚠️ " + msg;
          } else {
            showToast(msg);
          }
          return false;
        }).catch(function () {
          if (statusEl) {
            statusEl.className = "form-help status-err";
            statusEl.textContent = "⚠️ Gemini 음성 응답을 읽지 못했습니다.";
          }
          return false;
        });
      }
      return res.arrayBuffer().then(function (buf) {
        ttsCache[cacheKey] = buf;
        var label = (model || engine || "Gemini") + " · " + usedVoice;
        playGeminiArrayBuffer(buf, sessionId, statusEl, label);
        return true;
      });
    }).catch(function () {
      if (statusEl) {
        statusEl.className = "form-help status-err";
        statusEl.textContent = "⚠️ 네트워크 오류로 음성을 불러오지 못했습니다.";
      } else {
        showToast("음성 요청에 실패했어요. 잠시 후 다시 눌러주세요.");
      }
      return false;
    });
  }

  function speakText(text, lang) {
    stopSpeaking();
    var chunks = splitTextForTts(text);
    if (!chunks.length) return;
    ttsLang = lang || "ko";
    ttsQueue = chunks;
    var sessionId = ttsSession;

    // Unlock AudioContext synchronously on user tap
    ensureAudioContext();

    if (isGeminiActive()) {
      // Do NOT silently fall back to the free voice when user explicitly selected Gemini mode
      tryGeminiCuteTts(text, ttsLang, sessionId);
    } else {
      playNextTtsChunk(sessionId);
    }
  }

  function renderTopicTabs() {
    var wrap = el("news-topics");
    var customBtn = wrap.querySelector('[data-topic="custom"]');
    if (state.customKeyword) {
      if (!customBtn) {
        customBtn = document.createElement("button");
        customBtn.type = "button";
        customBtn.className = "topic-tab";
        customBtn.setAttribute("data-topic", "custom");
        customBtn.addEventListener("click", function () {
          state.topic = "custom";
          saveSettings();
          renderTopicTabs();
          fetchNews();
        });
        wrap.appendChild(customBtn);
      }
      customBtn.textContent = "#" + state.customKeyword;
    } else if (customBtn) {
      wrap.removeChild(customBtn);
      if (state.topic === "custom") state.topic = "top";
    }

    var tabs = wrap.querySelectorAll(".topic-tab");
    for (var i = 0; i < tabs.length; i++) {
      var active = tabs[i].getAttribute("data-topic") === state.topic;
      if (active) tabs[i].classList.add("active");
      else tabs[i].classList.remove("active");
    }
  }

  function openCityModal() {
    var grid = el("city-grid");
    grid.innerHTML = "";
    for (var i = 0; i < CITY_ORDER.length; i++) {
      (function (city) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "city-option" + (city === state.city ? " active" : "");
        btn.textContent = city;
        btn.addEventListener("click", function () {
          state.city = city;
          saveSettings();
          closeModal("modal-city");
          fetchWeather();
        });
        grid.appendChild(btn);
      })(CITY_ORDER[i]);
    }
    openModal("modal-city");
  }

  function makeDateKey(y, m, d) {
    return y + "-" + pad2(m + 1) + "-" + pad2(d);
  }

  function renderCalendar() {
    var y = state.calYear;
    var m = state.calMonth;
    el("cal-title").textContent = y + "년 " + (m + 1) + "월";

    var firstDay = new Date(y, m, 1).getDay();
    var daysInMonth = new Date(y, m + 1, 0).getDate();
    var today = new Date();
    var todayKey = makeDateKey(today.getFullYear(), today.getMonth(), today.getDate());

    var grid = el("cal-grid");
    grid.innerHTML = "";

    for (var e = 0; e < firstDay; e++) {
      var empty = document.createElement("div");
      empty.className = "cal-cell is-empty";
      grid.appendChild(empty);
    }

    for (var d = 1; d <= daysInMonth; d++) {
      (function (day) {
        var key = makeDateKey(y, m, day);
        var dow = (firstDay + day - 1) % 7;
        var btn = document.createElement("button");
        btn.type = "button";
        var cls = "cal-cell";
        if (dow === 0) cls += " is-sun";
        else if (dow === 6) cls += " is-sat";
        if (key === todayKey) cls += " is-today";
        btn.className = cls;
        btn.textContent = String(day);

        if (state.events && state.events[key]) {
          var dot = document.createElement("span");
          dot.className = "cal-dot";
          btn.appendChild(dot);
          btn.title = state.events[key];
        }

        btn.addEventListener("click", function () {
          openEventModal(key, y, m, day);
        });
        grid.appendChild(btn);
      })(d);
    }
  }

  function openEventModal(key, y, m, day) {
    state.selectedDateKey = key;
    el("event-modal-title").textContent = y + "년 " + (m + 1) + "월 " + day + "일";
    el("event-input").value = (state.events && state.events[key]) ? state.events[key] : "";
    openModal("modal-event");
  }

  function openModal(id) {
    var m = el(id);
    if (m) m.classList.remove("hidden");
  }

  function closeModal(id) {
    var m = el(id);
    if (m) m.classList.add("hidden");
    stopSpeaking();
  }

  function closeTopOverlay() {
    // Unwind in strict top-to-bottom order so Back(461) works smoothly!
    var modals = ["modal-article", "modal-result", "modal-news", "modal-event", "modal-city", "modal-memo", "modal-settings"];
    for (var i = 0; i < modals.length; i++) {
      if (!el(modals[i]).classList.contains("hidden")) {
        closeModal(modals[i]);
        return true;
      }
    }
    return false;
  }

  function openNewsModal() {
    var list = el("news-modal-list");
    list.innerHTML = "";
    var activeTab = el("news-topics").querySelector(".topic-tab.active");
    el("news-modal-title").textContent = activeTab ? activeTab.textContent : "주요 뉴스";

    if (!state.newsItems.length) {
      list.innerHTML = '<div class="news-modal-item"><span class="news-modal-item-title">불러온 기사가 없습니다.</span></div>';
    } else {
      for (var i = 0; i < state.newsItems.length; i++) {
        (function (item) {
          var btn = document.createElement("button");
          btn.type = "button";
          btn.className = "news-modal-item";
          var titleSpan = document.createElement("span");
          titleSpan.className = "news-modal-item-title";
          titleSpan.textContent = item.title;
          var metaSpan = document.createElement("span");
          metaSpan.className = "news-modal-item-meta";
          metaSpan.textContent = item.source + (item.pubDate ? " · " + formatTimeAgo(item.pubDate) : "") + " · 터치해서 기사 읽기";
          btn.appendChild(titleSpan);
          btn.appendChild(metaSpan);
          btn.addEventListener("click", function () {
            openArticleReader(item);
          });
          list.appendChild(btn);
        })(state.newsItems[i]);
      }
    }
    openModal("modal-news");
  }

  function openArticleReader(item) {
    stopSpeaking();
    el("article-meta").textContent = item.source + (item.pubDate ? " · " + formatTimeAgo(item.pubDate) : "");
    el("article-title").textContent = item.title;
    el("article-body").innerHTML = "<p>기사 본문을 불러오고 있어요...</p>";
    state.activeArticleText = item.title;
    openModal("modal-article");

    if (!item.link) {
      el("article-body").innerHTML = "<p>이 기사는 요약 제목만 제공됩니다.</p>";
      return;
    }

    fetch("/api/article?url=" + encodeURIComponent(item.link))
      .then(function (res) {
        return res.json();
      })
      .then(function (data) {
        var bodyEl = el("article-body");
        bodyEl.innerHTML = "";
        if (data && data.ok && data.paragraphs && data.paragraphs.length) {
          state.activeArticleText = item.title + ". " + data.paragraphs.slice(0, 4).join(" ");
          for (var i = 0; i < data.paragraphs.length; i++) {
            var p = document.createElement("p");
            p.textContent = data.paragraphs[i];
            bodyEl.appendChild(p);
          }
        } else {
          var fallbackP = document.createElement("p");
          fallbackP.textContent = (data && data.description) ? data.description : "원문 본문을 자동으로 추출하지 못했습니다. 위 '← 목록' 또는 '대시보드 복귀' 버튼을 눌러 돌아갈 수 있습니다.";
          bodyEl.appendChild(fallbackP);
        }
      })
      .catch(function () {
        el("article-body").innerHTML = "<p>기사 본문을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.</p>";
      });
  }

  function requestExit() {
    stopSpeaking();
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: "STANBYME_EXIT" }, "*");
    } else if (window.webOSSystem && typeof window.webOSSystem.platformBack === "function") {
      window.webOSSystem.platformBack();
    } else if (window.PalmSystem && typeof window.PalmSystem.platformBack === "function") {
      window.PalmSystem.platformBack();
    } else {
      showToast("스탠바이미 런처에서 앱이 종료됩니다.");
    }
  }

  function refreshAll(isAuto) {
    state.refreshing = true;
    state.nextRefreshAt = Date.now() + state.intervalMin * 60 * 1000;
    var btn = el("btn-refresh");
    var lbl = el("refresh-label");
    if (btn) btn.classList.add("is-spinning");
    if (lbl) lbl.textContent = "갱신 중";
    if (!isAuto) showToast("최신 정보를 새로고침하고 있어요...");

    Promise.all([fetchWeather(), fetchNews()]).then(function () {
      state.refreshing = false;
      if (btn) btn.classList.remove("is-spinning");
      if (lbl) lbl.textContent = "새로고침";
      if (!isAuto) showToast("최신 정보로 업데이트했어요.");
    }).catch(function () {
      state.refreshing = false;
      if (btn) btn.classList.remove("is-spinning");
      if (lbl) lbl.textContent = "새로고침";
    });
  }

  function bindEvents() {
    el("btn-refresh").addEventListener("click", function () {
      if (state.refreshing) return;
      refreshAll(false);
    });

    el("btn-theme").addEventListener("click", function () {
      state.theme = state.theme === "dark" ? "light" : "dark";
      applyTheme();
      saveSettings();
    });

    el("btn-exit").addEventListener("click", requestExit);

    el("btn-cycle-city").addEventListener("click", openCityModal);

    el("btn-edit-memo").addEventListener("click", function () {
      el("memo-input").value = state.memo;
      openModal("modal-memo");
    });

    el("btn-save-memo").addEventListener("click", function () {
      state.memo = el("memo-input").value.trim() || "오늘의 메모를 입력해 보세요.";
      el("memo-display").textContent = state.memo;
      saveSettings();
      closeModal("modal-memo");
      showToast("메모를 저장했어요.");
    });

    el("btn-settings").addEventListener("click", function () {
      el("setting-city").value = state.city;
      el("setting-interval").value = String(state.intervalMin);
      el("setting-keyword").value = state.customKeyword;
      el("setting-mode").value = state.aiModePref || "smart";
      el("setting-gemini-key").value = state.geminiKey;
      el("setting-voice").value = state.voice || "Leda";
      var st = el("voice-test-status");
      if (st) {
        st.className = "form-help";
        st.textContent = "스마트 요약 모드는 서연(한국어)/조안나(영어) 무료 여성 음성으로, Gemini 모드는 선택한 AI 음성으로 재생됩니다.";
      }
      openModal("modal-settings");
    });

    el("btn-test-voice").addEventListener("click", function () {
      stopSpeaking();
      ensureAudioContext();
      var chosen = el("setting-voice").value || "Leda";
      var chosenMode = el("setting-mode").value || "smart";
      var keyInput = el("setting-gemini-key").value.trim();
      if (keyInput) {
        state.geminiKey = keyInput;
      }
      state.aiModePref = chosenMode;
      state.voice = chosen;
      saveSettings();

      var statusEl = el("voice-test-status");
      var sessionId = ttsSession;
      var sample = "안녕하세요! 오늘도 기분 좋은 하루 보내세요.";

      if (isGeminiActive()) {
        tryGeminiCuteTts(sample, "ko", sessionId, chosen, statusEl);
      } else {
        ttsLang = "ko";
        ttsQueue = [sample];
        statusEl.className = "form-help status-ok";
        statusEl.textContent = "✅ 재생 중: 무료 여성 음성 (서연 · Seoyeon)";
        playNextTtsChunk(sessionId);
      }
    });

    el("btn-clear-key").addEventListener("click", function () {
      el("setting-gemini-key").value = "";
      el("setting-mode").value = "smart";
      state.geminiKey = "";
      state.aiModePref = "smart";
      setAiStatus("local");
      saveSettings();
      showToast("저장된 Gemini API 키를 지우고 스마트 요약 모드로 전환했어요.");
    });

    function saveSettingsFromModal() {
      var kwEl = el("setting-keyword");
      var keyEl = el("setting-gemini-key");
      if (kwEl) kwEl.blur();
      if (keyEl) keyEl.blur();
      state.city = el("setting-city").value;
      state.intervalMin = parseInt(el("setting-interval").value, 10) || 15;
      state.customKeyword = kwEl.value.trim();
      state.aiModePref = el("setting-mode").value || "smart";
      state.geminiKey = keyEl.value.trim();
      state.voice = el("setting-voice").value || "Leda";
      if (state.customKeyword) state.topic = "custom";
      if (!isGeminiActive()) setAiStatus("local");
      saveSettings();
      renderTopicTabs();
      closeModal("modal-settings");
      if (state.aiModePref === "gemini" && !state.geminiKey) {
        showToast("Gemini 모드를 쓰려면 API 키를 입력해 주세요. (현재 스마트 요약 모드)");
      } else if (isGeminiActive()) {
        callAI("briefing", "안녕하세요. 연결 테스트입니다. 짧게 인사만 한 문장으로 해주세요.").then(function (res) {
          if (res.mode === "gemini") {
            showToast("Gemini 모드로 연결되었습니다.");
          } else {
            showToast("Gemini 연결 실패(" + (res.status || "오류") + "): " + (res.error || "키를 확인해 주세요."));
          }
        });
      } else {
        showToast("스마트 요약 모드 적용 완료 (API 키는 그대로 보관됨)");
      }
      refreshAll(false);
    }

    el("btn-save-settings").addEventListener("click", saveSettingsFromModal);

    var settingInputs = ["setting-keyword", "setting-gemini-key"];
    for (var sIdx = 0; sIdx < settingInputs.length; sIdx++) {
      el(settingInputs[sIdx]).addEventListener("keydown", function (e) {
        if (e.keyCode === 13) {
          e.preventDefault();
          saveSettingsFromModal();
        }
      });
    }

    el("btn-news-all").addEventListener("click", openNewsModal);

    el("btn-article-back-list").addEventListener("click", function () {
      closeModal("modal-article");
    });

    el("btn-article-home").addEventListener("click", function () {
      closeModal("modal-article");
      closeModal("modal-news");
    });

    el("btn-article-speak").addEventListener("click", function () {
      if (state.activeArticleText) {
        speakText(state.activeArticleText, "ko");
      }
    });

    var topicBtns = el("news-topics").querySelectorAll(".topic-tab");
    for (var i = 0; i < topicBtns.length; i++) {
      topicBtns[i].addEventListener("click", function () {
        state.topic = this.getAttribute("data-topic");
        saveSettings();
        renderTopicTabs();
        fetchNews();
      });
    }

    el("btn-cal-prev").addEventListener("click", function () {
      state.calMonth -= 1;
      if (state.calMonth < 0) {
        state.calMonth = 11;
        state.calYear -= 1;
      }
      renderCalendar();
    });

    el("btn-cal-next").addEventListener("click", function () {
      state.calMonth += 1;
      if (state.calMonth > 11) {
        state.calMonth = 0;
        state.calYear += 1;
      }
      renderCalendar();
    });

    el("btn-cal-today").addEventListener("click", function () {
      var now = new Date();
      state.calYear = now.getFullYear();
      state.calMonth = now.getMonth();
      renderCalendar();
    });

    el("btn-save-event").addEventListener("click", function () {
      var key = state.selectedDateKey;
      if (!key) return;
      var text = el("event-input").value.trim();
      if (text) state.events[key] = text;
      else delete state.events[key];
      saveSettings();
      renderCalendar();
      closeModal("modal-event");
    });

    el("btn-delete-event").addEventListener("click", function () {
      var key = state.selectedDateKey;
      if (key && state.events[key]) {
        delete state.events[key];
        saveSettings();
        renderCalendar();
      }
      closeModal("modal-event");
    });

    var learnTabs = el("learning-tabs").querySelectorAll(".seg-tab");
    for (var k = 0; k < learnTabs.length; k++) {
      learnTabs[k].addEventListener("click", function () {
        state.learnKind = this.getAttribute("data-kind");
        state.learnIndex = 0;
        state.learnMasked = state.learnKind === "quiz";
        saveSettings();
        renderLearningCard();
      });
    }

    el("learn-answer-box").addEventListener("click", function () {
      if (state.learnMasked) {
        state.learnMasked = false;
        renderLearningCard();
      }
    });

    el("btn-learn-toggle").addEventListener("click", function () {
      state.learnMasked = !state.learnMasked;
      renderLearningCard();
    });

    el("btn-learn-speak").addEventListener("click", function () {
      var deck = DATA.learning[state.learnKind] || DATA.learning.english;
      var card = deck[state.learnIndex];
      if (state.learnKind === "english") {
        speakText(card.speak || card.title, "en-US");
        return;
      }
      if (state.learnMasked) {
        speakText(card.title, "ko");
        return;
      }
      var cleanTitle = String(card.title || "").replace(/\([^)]*[\u4e00-\u9fff]+[^)]*\)/g, "").trim();
      var fullText = [cleanTitle, card.meaning || "", card.example || ""].join(" ").replace(/\s+/g, " ").trim();
      speakText(fullText, "ko");
    });

    el("btn-learn-next").addEventListener("click", function () {
      var deck = DATA.learning[state.learnKind] || DATA.learning.english;
      state.learnIndex = (state.learnIndex + 1) % deck.length;
      state.learnMasked = state.learnKind === "quiz";
      renderLearningCard();
      this.blur();
    });

    el("btn-result-retry").addEventListener("click", function () {
      if (state.activePrompt) {
        runPromptChip(state.activePrompt, true);
      }
    });

    el("btn-result-speak").addEventListener("click", function () {
      if (state.activeResultText) {
        speakText(state.activeResultText, "ko");
      }
    });

    var closeBtns = document.querySelectorAll("[data-close]");
    for (var c = 0; c < closeBtns.length; c++) {
      closeBtns[c].addEventListener("click", function () {
        closeModal(this.getAttribute("data-close"));
      });
    }

    var backdrops = document.querySelectorAll(".modal-backdrop");
    for (var b = 0; b < backdrops.length; b++) {
      backdrops[b].addEventListener("click", function (e) {
        if (e.target === this) {
          closeModal(this.id);
        }
      });
    }

    // webOS remote Back (461) / Escape (27)
    window.addEventListener("keydown", function (e) {
      if (e.keyCode === 461 || e.keyCode === 27) {
        e.preventDefault();
        if (!closeTopOverlay()) {
          requestExit();
        }
      }
    });
  }

  function init() {
    loadSettings();
    applyTheme();
    setAiStatus(isGeminiActive() ? "gemini" : "local");
    el("memo-display").textContent = state.memo;
    renderCalendar();
    renderTopicTabs();
    renderPromptGrid();
    state.learnMasked = state.learnKind === "quiz";
    renderLearningCard();
    bindEvents();
    updateClock();
    setInterval(updateClock, 1000);
    refreshAll(true);
  }

  init();
})();
