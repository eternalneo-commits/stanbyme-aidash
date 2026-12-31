export async function onRequestPost(context) {
  var corsHeaders = {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*"
  };

  var body;
  try {
    body = await context.request.json();
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: "Invalid JSON" }), {
      status: 400,
      headers: corsHeaders
    });
  }

  var headerKey = (context.request.headers.get("X-Gemini-Key") || "").trim();
  var serverKey = (context.env && context.env.GEMINI_API_KEY) ? String(context.env.GEMINI_API_KEY).trim() : "";
  var apiKey = headerKey || serverKey;

  var prompt = (body && body.prompt) ? String(body.prompt).trim() : "";
  var task = (body && body.task) ? String(body.task).trim() : "general";
  var tone = (body && body.tone) ? String(body.tone).trim() : "warm";

  if (!prompt) {
    return new Response(JSON.stringify({ ok: false, error: "Missing prompt" }), {
      status: 400,
      headers: corsHeaders
    });
  }

  if (!apiKey) {
    return new Response(JSON.stringify({
      ok: true,
      mode: "local",
      text: "",
      reason: "no_api_key"
    }), { headers: corsHeaders });
  }

  var toneGuide = "다정하고 차분한 한국어 존댓말";
  if (tone === "concise") toneGuide = "핵심만 간결하고 명확한 한국어 존댓말";
  else if (tone === "kids") toneGuide = "초등학생 아이도 쉽게 이해할 수 있는 친절하고 밝은 한국어";

  var systemInstruction =
    "당신은 거실의 LG 스탠바이미(StanbyME) 화면에 띄워두는 가족용 AI 대시보드 비서입니다. " +
    "말투: " + toneGuide + ". " +
    "규칙: 화면에서 멀리서도 한눈에 읽히도록 짧고 명확하게 작성하세요. 마크다운 별표(**)나 불필요한 서론/인사말을 빼세요.";

  if (task === "news_digest") {
    systemInstruction += " 제공된 뉴스 제목을 바탕으로 핵심만 정확히 3줄(각 줄은 '1. ', '2. ', '3. '로 시작)로 요약하세요.";
  } else if (task === "briefing") {
    systemInstruction += " 날씨, 일교차, 옷차림, 미세먼지를 묶어 1~2문장(공백 포함 110자 내외)으로 자연스럽게 브리핑하세요.";
  } else if (task === "learning") {
    systemInstruction += " JSON 형식으로만 답하세요: {\"tag\":\"주제\",\"title\":\"표현 또는 질문\",\"meaning\":\"뜻 또는 정답\",\"example\":\"예문 또는 해설\"}.";
  }

  var models = [
    "gemini-3.5-flash-lite",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.1-flash-lite",
    "gemini-2.5-flash"
  ];
  var lastStatus = 0;
  var lastError = "";

  for (var i = 0; i < models.length; i++) {
    var model = models[i];
    var endpoint = "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent?key=" + encodeURIComponent(apiKey);
    try {
      var res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: task === "news_digest" ? 0.35 : 0.7,
            maxOutputTokens: 512
          }
        })
      });

      if (!res.ok) {
        lastStatus = res.status;
        try {
          var errJson = await res.json();
          lastError = (errJson && errJson.error && errJson.error.message)
            ? String(errJson.error.message).slice(0, 120)
            : ("Gemini " + model + " HTTP " + res.status);
        } catch (e) {
          lastError = "Gemini " + model + " HTTP " + res.status;
        }
        continue;
      }

      var data = await res.json();
      var text = "";
      if (data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) {
        text = data.candidates[0].content.parts.map(function (p) { return p.text || ""; }).join("").trim();
      }

      if (text) {
        return new Response(JSON.stringify({
          ok: true,
          mode: "gemini",
          model: model,
          text: text
        }), { headers: corsHeaders });
      }
    } catch (err) {
      lastError = String(err && err.message ? err.message : err).slice(0, 120);
    }
  }

  return new Response(JSON.stringify({
    ok: false,
    mode: "local",
    status: lastStatus,
    error: lastError || "Gemini API request failed"
  }), {
    status: 502,
    headers: corsHeaders
  });
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Gemini-Key"
    }
  });
}
