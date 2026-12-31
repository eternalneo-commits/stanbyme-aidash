(function () {
  "use strict";

  var STORAGE_KEY = "stanbyme_aidash_v1";
  var DATA = window.AIDASH_DATA;
  var WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
  var WEEKDAYS_FULL = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"];
  var CITY_ORDER = Object.keys(DATA.cities);

  var state = {
    theme: "dark",
    city: "서울",
    intervalMin: 15,
    tone: "warm",
    topic: "top",
    customKeyword: "",
    geminiKey: "",
    memo: "우산·텀블러 챙기기\n저녁 장보기: 두부, 애호박",
    learnKind: "english",
    learnIndex: 0,
    learnMasked: false,
    weather: null,
    newsItems: [],
    briefingText: "",
    aiMode: "local",
    activePrompt: null,
    activeResultText: "",
    promptVariant: {},
    nextRefreshAt: Date.now() + 15 * 60 * 1000
  };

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
      if (saved.tone) state.tone = saved.tone;
      if (saved.topic) state.topic = saved.topic;
      if (typeof saved.customKeyword === "string") state.customKeyword = saved.customKeyword;
      if (typeof saved.geminiKey === "string") state.geminiKey = saved.geminiKey;
      if (typeof saved.memo === "string") state.memo = saved.memo;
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
        tone: state.tone,
        topic: state.topic,
        customKeyword: state.customKeyword,
        geminiKey: state.geminiKey,
        memo: state.memo,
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
    }, 2400);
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
    var dateFull = now.getFullYear() + "년 " + (now.getMonth() + 1) + "월 " + now.getDate() + "일 " + WEEKDAYS_FULL[now.getDay()];

    el("rail-time").textContent = timeText;
    el("rail-ampm").textContent = ampm;
    el("rail-date").textContent = dateShort;
    el("standby-clock").textContent = pad2(h) + ":" + pad2(m);
    el("standby-date").textContent = dateFull;

    var period = getDayPeriod(h);
    el("day-mode-badge").textContent = period.badge;
    el("briefing-title").textContent = period.title;
    el("rail-greeting").textContent = period.greeting;

    var leftMs = state.nextRefreshAt - Date.now();
    if (leftMs <= 0) {
      refreshAll(true);
    } else {
      var leftMin = Math.max(1, Math.ceil(leftMs / 60000));
      el("refresh-countdown").textContent = leftMin + "분";
    }
  }

  function setAiStatus(mode) {
    state.aiMode = mode;
    var pill = el("ai-status-pill");
    if (!pill) return;
    if (mode === "gemini") {
      pill.textContent = "Gemini 연결됨";
      pill.className = "status-pill status-gemini";
    } else {
      pill.textContent = "스마트 요약";
      pill.className = "status-pill status-local";
    }
  }

  function callAI(task, prompt) {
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
      if (!res.ok) throw new Error("AI HTTP " + res.status);
      return res.json();
    }).then(function (data) {
      if (data && data.ok && data.mode === "gemini" && data.text) {
        setAiStatus("gemini");
        return { mode: "gemini", text: cleanMarkdown(data.text) };
      }
      return { mode: "local", text: "" };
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

    el("top-weather-icon").textContent = cur.icon;
    el("top-weather-city").textContent = w.city;
    el("top-weather-temp").textContent = cur.temp !== null ? cur.temp + "°" : "--°";
    el("top-pm-label").textContent = "초미세먼지 " + (air.pm25Grade ? air.pm25Grade.label : "-");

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

    el("chip-outfit").textContent = w.outfit;
    el("chip-feels").textContent = cur.feelsLike !== null ? cur.feelsLike + "°" : "--°";
    el("chip-hum-wind").textContent = (cur.humidity !== null ? cur.humidity + "%" : "--%") + " · " + (cur.wind !== null ? cur.wind + "m/s" : "--");

    var now = new Date();
    el("briefing-time").textContent = pad2(now.getHours()) + ":" + pad2(now.getMinutes());
    el("standby-weather").textContent = cur.icon + " " + w.city + " " + cur.temp + "° · 초미세먼지 " + air.pm25Grade.label;

    var localBrief = buildLocalBriefing(w);
    state.briefingText = localBrief;
    el("briefing-summary").textContent = localBrief;
    el("briefing-source").textContent = "실시간 기상";
    el("standby-brief").textContent = localBrief;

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
        el("standby-brief").textContent = res.text;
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

  function speakText(text, lang) {
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
      showToast("이 브라우저는 음성 읽기를 지원하지 않아요.");
      return;
    }
    try {
      window.speechSynthesis.cancel();
      var utter = new SpeechSynthesisUtterance(text);
      utter.lang = lang || "ko-KR";
      utter.rate = 0.96;
      window.speechSynthesis.speak(utter);
    } catch (e) {
      showToast("음성 재생에 실패했어요.");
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

  function renderTonePills() {
    var pills = document.querySelectorAll(".tone-pill");
    for (var i = 0; i < pills.length; i++) {
      var active = pills[i].getAttribute("data-tone") === state.tone;
      if (active) pills[i].classList.add("active");
      else pills[i].classList.remove("active");
    }
  }

  function openModal(id) {
    var m = el(id);
    if (m) m.classList.remove("hidden");
  }

  function closeModal(id) {
    var m = el(id);
    if (m) m.classList.add("hidden");
    if (window.speechSynthesis) {
      try { window.speechSynthesis.cancel(); } catch (e) {}
    }
  }

  function closeTopOverlay() {
    if (!el("standby-overlay").classList.contains("hidden")) {
      el("standby-overlay").classList.add("hidden");
      return true;
    }
    var modals = ["modal-result", "modal-news", "modal-memo", "modal-settings"];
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
      list.innerHTML = '<div class="news-modal-item">불러온 기사가 없습니다.</div>';
    } else {
      for (var i = 0; i < state.newsItems.length; i++) {
        var item = state.newsItems[i];
        var box = document.createElement("div");
        box.className = "news-modal-item";
        var a = document.createElement("a");
        a.href = item.link || "#";
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = item.title;
        var meta = document.createElement("span");
        meta.textContent = item.source + (item.pubDate ? " · " + formatTimeAgo(item.pubDate) : "");
        box.appendChild(a);
        box.appendChild(meta);
        list.appendChild(box);
      }
    }
    openModal("modal-news");
  }

  function requestExit() {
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
    state.nextRefreshAt = Date.now() + state.intervalMin * 60 * 1000;
    if (!isAuto) showToast("최신 정보를 새로고침하고 있어요...");
    fetchWeather();
    fetchNews();
  }

  function bindEvents() {
    el("btn-refresh").addEventListener("click", function () {
      refreshAll(false);
    });

    el("btn-standby").addEventListener("click", function () {
      el("standby-overlay").classList.remove("hidden");
    });

    el("standby-overlay").addEventListener("click", function () {
      el("standby-overlay").classList.add("hidden");
    });

    el("btn-theme").addEventListener("click", function () {
      state.theme = state.theme === "dark" ? "light" : "dark";
      applyTheme();
      saveSettings();
    });

    el("btn-exit").addEventListener("click", requestExit);

    el("btn-cycle-city").addEventListener("click", function () {
      var idx = CITY_ORDER.indexOf(state.city);
      state.city = CITY_ORDER[(idx + 1) % CITY_ORDER.length];
      saveSettings();
      fetchWeather();
      showToast("지역이 '" + state.city + "'(으)로 변경되었어요.");
    });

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
      el("setting-gemini-key").value = state.geminiKey;
      openModal("modal-settings");
    });

    el("btn-clear-key").addEventListener("click", function () {
      el("setting-gemini-key").value = "";
      state.geminiKey = "";
      setAiStatus("local");
      saveSettings();
      showToast("저장된 Gemini API 키를 지웠어요.");
    });

    el("btn-save-settings").addEventListener("click", function () {
      state.city = el("setting-city").value;
      state.intervalMin = parseInt(el("setting-interval").value, 10) || 15;
      state.customKeyword = el("setting-keyword").value.trim();
      state.geminiKey = el("setting-gemini-key").value.trim();
      if (state.customKeyword) state.topic = "custom";
      if (!state.geminiKey) setAiStatus("local");
      saveSettings();
      renderTopicTabs();
      closeModal("modal-settings");
      refreshAll(false);
    });

    el("btn-news-all").addEventListener("click", openNewsModal);

    var topicBtns = el("news-topics").querySelectorAll(".topic-tab");
    for (var i = 0; i < topicBtns.length; i++) {
      topicBtns[i].addEventListener("click", function () {
        state.topic = this.getAttribute("data-topic");
        saveSettings();
        renderTopicTabs();
        fetchNews();
      });
    }

    var toneBtns = document.querySelectorAll(".tone-pill");
    for (var j = 0; j < toneBtns.length; j++) {
      toneBtns[j].addEventListener("click", function () {
        state.tone = this.getAttribute("data-tone");
        saveSettings();
        renderTonePills();
        if (state.weather) renderWeather(state.weather);
        showToast("AI 말투가 변경되었어요.");
      });
    }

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
      speakText(card.speak || card.title, state.learnKind === "english" ? "en-US" : "ko-KR");
    });

    el("btn-learn-next").addEventListener("click", function () {
      var deck = DATA.learning[state.learnKind] || DATA.learning.english;
      state.learnIndex = (state.learnIndex + 1) % deck.length;
      state.learnMasked = state.learnKind === "quiz";
      renderLearningCard();
    });

    el("btn-result-retry").addEventListener("click", function () {
      if (state.activePrompt) {
        runPromptChip(state.activePrompt, true);
      }
    });

    el("btn-result-speak").addEventListener("click", function () {
      if (state.activeResultText) {
        speakText(state.activeResultText, "ko-KR");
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
    el("memo-display").textContent = state.memo;
    renderTonePills();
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
