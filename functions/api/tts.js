/* =========================================================
   Cloudflare Pages Function: /api/tts
   Proxies Korean & English MP3 TTS audio for LG StanbyME
   (with MP3 silence padding for StanbyME audio wake-up)
   ========================================================= */

var ALLOWED_LANGS = {
  "ko": "ko",
  "ko-KR": "ko",
  "en": "en-US",
  "en-US": "en-US",
  "en-GB": "en-GB"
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

  var cleanText = rawText.replace(/\s+/g, " ").slice(0, 190);
  var upstreamUrl =
    "https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=" +
    encodeURIComponent(tl) +
    "&q=" + encodeURIComponent(cleanText);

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
