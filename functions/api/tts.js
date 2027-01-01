/* =========================================================
   Cloudflare Pages Function: /api/tts
   - GET:  Proxies Korean & English MP3 TTS (zero-key default,
           with MP3 silence padding for StanbyME audio wake-up)
   - POST: Optional Gemini AI TTS (bright & cute female voice
           'Leda' / 'Zephyr') when GEMINI_API_KEY or X-Gemini-Key
           is provided; client gracefully falls back to GET MP3.
   ========================================================= */

var ALLOWED_LANGS = {
  "ko": "ko",
  "ko-KR": "ko",
  "en": "en-US",
  "en-US": "en-US",
  "en-GB": "en-GB"
};

var ALLOWED_VOICES = {
  "cute": "Leda",      // Youthful, bright, cute female voice
  "bright": "Zephyr",  // Bright, cheerful female voice
  "calm": "Aoede"      // Breezy, calm female voice
};

var SILENT_FRAME_SIZE = 192; // MPEG-2 Layer III, 24kHz, 64kbps, mono = 24ms/frame
var LEADING_SILENCE_FRAMES = 24; // 576ms lead-in for StanbyME audio wake-up
var TRAILING_SILENCE_FRAMES = 6; // 144ms tail so final syllable isn't clipped

function buildSilentFrames(count) {
  var buf = new Uint8Array(count * SILENT_FRAME_SIZE);
  for (var i = 0; i < count; i++) {
    var offset = i * SILENT_FRAME_SIZE;
    buf[offset] = 0xff;
    buf[offset + 1] = 0xf3;
    buf[offset + 2] = 0x84;
    buf[offset + 3] = 0xc4;
  }
  return buf;
}

function padMp3IfMatching(rawBytes) {
  if (
    rawBytes.length < SILENT_FRAME_SIZE ||
    rawBytes[0] !== 0xff ||
    rawBytes[1] !== 0xf3 ||
    rawBytes[2] !== 0x84
  ) {
    return rawBytes;
  }
  var lead = buildSilentFrames(LEADING_SILENCE_FRAMES);
  var tail = buildSilentFrames(TRAILING_SILENCE_FRAMES);
  var out = new Uint8Array(lead.length + rawBytes.length + tail.length);
  out.set(lead, 0);
  out.set(rawBytes, lead.length);
  out.set(tail, lead.length + rawBytes.length);
  return out;
}

function base64ToBytes(b64) {
  var binary = atob(b64);
  var len = binary.length;
  var bytes = new Uint8Array(len);
  for (var i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function pcm16ToWav(pcmBytes, sampleRate) {
  // Add subtle 300ms leading silence for StanbyME speaker wake-up
  var leadSamples = Math.floor(sampleRate * 0.3);
  var leadBytes = leadSamples * 2;
  var dataLen = leadBytes + pcmBytes.length;
  var buffer = new ArrayBuffer(44 + dataLen);
  var view = new DataView(buffer);

  function writeStr(offset, str) {
    for (var i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  }

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataLen, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataLen, true);

  var outBytes = new Uint8Array(buffer);
  outBytes.set(pcmBytes, 44 + leadBytes);
  return outBytes;
}

async function fetchPollyFreeMp3(text, tl) {
  var speaker = tl.indexOf("en") === 0 ? "Joanna" : "Seoyeon";
  var formBody =
    "msg=" + encodeURIComponent(text) +
    "&lang=" + encodeURIComponent(speaker) +
    "&source=ttsmp3";

  var apiRes = await fetch("https://ttsmp3.com/makemp3_new.php", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
      "Referer": "https://ttsmp3.com/"
    },
    body: formBody
  });

  if (!apiRes.ok) return null;
  var json = await apiRes.json();
  if (!json || json.Error !== 0 || !json.URL) return null;

  var mp3Res = await fetch(json.URL, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      "Referer": "https://ttsmp3.com/"
    }
  });
  if (!mp3Res.ok) return null;

  var bytes = new Uint8Array(await mp3Res.arrayBuffer());
  if (bytes.length < 500) return null;
  return { bytes: bytes, speaker: speaker };
}

export async function onRequestGet(context) {
  var url = new URL(context.request.url);
  var rawText = (url.searchParams.get("text") || "").trim();
  var langParam = (url.searchParams.get("lang") || "ko").trim();
  var tl = ALLOWED_LANGS[langParam] || "ko";

  if (!rawText) {
    return new Response(JSON.stringify({ error: "Missing text parameter" }), {
      status: 400,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*"
      }
    });
  }

  var cleanText = rawText.replace(/\s+/g, " ").slice(0, 320);

  // 1) Primary free voice: Amazon Polly Seoyeon (ko) / Joanna (en)
  try {
    var polly = await fetchPollyFreeMp3(cleanText, tl);
    if (polly && polly.bytes) {
      return new Response(polly.bytes, {
        status: 200,
        headers: {
          "Content-Type": "audio/mpeg",
          "Cache-Control": "public, max-age=604800",
          "Access-Control-Allow-Origin": "*",
          "X-TTS-Engine": "polly-free",
          "X-TTS-Voice": polly.speaker,
          "X-TTS-Lang": tl
        }
      });
    }
  } catch (e) {
    // Fall through to Google Translate backup
  }

  // 2) Backup: Google Translate MP3 (with silence padding for StanbyME)
  var backupText = cleanText.slice(0, 190);
  var upstreamUrl =
    "https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=" +
    encodeURIComponent(tl) +
    "&q=" + encodeURIComponent(backupText);

  try {
    var upstreamRes = await fetch(upstreamUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Referer": "https://translate.google.com/"
      }
    });

    if (!upstreamRes.ok) {
      return new Response(JSON.stringify({ error: "TTS upstream error", status: upstreamRes.status }), {
        status: 502,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Access-Control-Allow-Origin": "*"
        }
      });
    }

    var rawBytes = new Uint8Array(await upstreamRes.arrayBuffer());
    var paddedBytes = padMp3IfMatching(rawBytes);

    return new Response(paddedBytes, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "public, max-age=604800",
        "Access-Control-Allow-Origin": "*",
        "X-TTS-Engine": "google-fallback",
        "X-TTS-Lang": tl
      }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: "TTS proxy failed" }), {
      status: 500,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*"
      }
    });
  }
}

export async function onRequestPost(context) {
  var corsHeaders = {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*"
  };

  var headerKey = (context.request.headers.get("X-Gemini-Key") || "").trim();
  var serverKey = (context.env && context.env.GEMINI_API_KEY) ? String(context.env.GEMINI_API_KEY).trim() : "";
  var apiKey = headerKey || serverKey;

  if (!apiKey) {
    return new Response(JSON.stringify({ ok: false, fallback: true, reason: "no_api_key" }), {
      status: 200,
      headers: corsHeaders
    });
  }

  var body;
  try {
    body = await context.request.json();
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: "Invalid JSON" }), {
      status: 400,
      headers: corsHeaders
    });
  }

var ALLOWED_VOICE_NAMES = {
  "Leda": "Leda",
  "Zephyr": "Zephyr",
  "Aoede": "Aoede",
  "Kore": "Kore",
  "Puck": "Puck",
  "Sulafat": "Sulafat",
  "Callirrhoe": "Callirrhoe",
  "Despina": "Despina",
  "Vindemiatrix": "Vindemiatrix",
  "Autonoe": "Autonoe"
};

  var text = (body && body.text) ? String(body.text).replace(/\s+/g, " ").trim().slice(0, 1200) : "";
  var style = (body && body.style) ? String(body.style).trim() : "cute";
  var reqVoice = (body && body.voice) ? String(body.voice).trim() : "";
  var voiceName = ALLOWED_VOICE_NAMES[reqVoice] || ALLOWED_VOICES[style] || "Leda";

  if (!text) {
    return new Response(JSON.stringify({ ok: false, error: "Missing text" }), {
      status: 400,
      headers: corsHeaders
    });
  }

  var styleText = "bright, cute, cheerful, youthful friendly female voice, slightly brisk natural pace";
  if (voiceName === "Despina" || voiceName === "Sulafat" || voiceName === "Callirrhoe" || voiceName === "Vindemiatrix" || voiceName === "Aoede") {
    styleText = "warm, smooth, slightly husky, intimate, relaxed conversational female voice, natural unhurried charm";
  } else if (style === "calm") {
    styleText = "warm, calm, clear friendly female voice, natural pace";
  }

  var models = [
    "gemini-3.8-flash-lite-tts",
    "gemini-3.8-flash-tts"
  ];
  var lastStatus = 0;
  var lastDetail = "";

  for (var i = 0; i < models.length; i++) {
    var model = models[i];
    var endpoint =
      "https://generativelanguage.googleapis.com/v1beta/models/" +
      model +
      ":generateContent?key=" +
      encodeURIComponent(apiKey);

    var attempts = [
      {
        contents: [{ parts: [{ text: text, speech_metadata: { style: styleText } }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: voiceName }
            }
          }
        }
      },
      {
        contents: [{ parts: [{ text: text }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: voiceName }
            }
          }
        }
      }
    ];

    var retried429 = false;
    for (var a = 0; a < attempts.length; a++) {
      try {
        var res = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey
          },
          body: JSON.stringify(attempts[a])
        });

        if (!res.ok) {
          lastStatus = res.status;
          try {
            var errJson = await res.json();
            lastDetail = (errJson && errJson.error && errJson.error.message)
              ? String(errJson.error.message).slice(0, 140)
              : ("HTTP " + res.status);
          } catch (e) {
            lastDetail = "HTTP " + res.status;
          }
          if (res.status === 429) {
            return new Response(JSON.stringify({
              ok: false,
              fallback: true,
              status: 429,
              detail: lastDetail
            }), {
              status: 200,
              headers: corsHeaders
            });
          }
          if (res.status === 503 && !retried429) {
            retried429 = true;
            await new Promise(function (resolve) { setTimeout(resolve, 900); });
            a -= 1;
            continue;
          }
          // Only retry without speech_metadata on 400
          if (res.status === 400 && a === 0) continue;
          break;
        }

        var data = await res.json();
        var inlineData =
          data &&
          data.candidates &&
          data.candidates[0] &&
          data.candidates[0].content &&
          data.candidates[0].content.parts &&
          data.candidates[0].content.parts[0] &&
          data.candidates[0].content.parts[0].inlineData;

        if (!inlineData || !inlineData.data) {
          lastDetail = "empty_audio";
          break;
        }

        var audioBytes = base64ToBytes(inlineData.data);
        var isAlreadyWav =
          audioBytes.length >= 12 &&
          audioBytes[0] === 0x52 &&
          audioBytes[1] === 0x49 &&
          audioBytes[2] === 0x46 &&
          audioBytes[3] === 0x46 &&
          audioBytes[8] === 0x57 &&
          audioBytes[9] === 0x41 &&
          audioBytes[10] === 0x56 &&
          audioBytes[11] === 0x45;

        var finalBytes = isAlreadyWav ? audioBytes : pcm16ToWav(audioBytes, 24000);

        return new Response(finalBytes, {
          status: 200,
          headers: {
            "Content-Type": "audio/wav",
            "Cache-Control": "no-store",
            "Access-Control-Allow-Origin": "*",
            "X-TTS-Engine": "gemini",
            "X-TTS-Model": model,
            "X-TTS-Voice": voiceName
          }
        });
      } catch (err) {
        lastDetail = String(err && err.message ? err.message : err).slice(0, 140);
      }
    }
  }

  return new Response(JSON.stringify({
    ok: false,
    fallback: true,
    status: lastStatus,
    detail: lastDetail
  }), {
    status: 200,
    headers: corsHeaders
  });
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Gemini-Key"
    }
  });
}
