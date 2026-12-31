/* =========================================================
   Cloudflare Pages Function: /api/article
   Fetches & extracts readable Korean news article text for
   in-app reader view so StanbyME users never lose the Back key
   ========================================================= */

var ALLOWED_HOSTS = [
  "www.yna.co.kr",
  "yna.co.kr",
  "news.sbs.co.kr",
  "www.hankyung.com",
  "www.etnews.com",
  "m.yna.co.kr",
  "n.news.naver.com",
  "news.google.com"
];

function isAllowedUrl(urlStr) {
  try {
    var u = new URL(urlStr);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    var host = u.hostname.toLowerCase();
    for (var i = 0; i < ALLOWED_HOSTS.length; i++) {
      if (host === ALLOWED_HOSTS[i] || host.endsWith("." + ALLOWED_HOSTS[i])) {
        return true;
      }
    }
    return false;
  } catch (e) {
    return false;
  }
}

function decodeEntities(str) {
  if (!str) return "";
  return str
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, function (_, hex) {
      return String.fromCharCode(parseInt(hex, 16));
    })
    .replace(/&#(\d+);/g, function (_, code) {
      return String.fromCharCode(parseInt(code, 10));
    });
}

function stripTags(html) {
  return decodeEntities(
    String(html || "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n\n")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractMeta(html, key) {
  var re1 = new RegExp('<meta[^>]+(?:property|name)=["\']' + key + '["\'][^>]+content=["\']([^"\']*)["\']', "i");
  var m1 = re1.exec(html);
  if (m1 && m1[1]) return decodeEntities(m1[1]).trim();
  var re2 = new RegExp('<meta[^>]+content=["\']([^"\']*)["\'][^>]+(?:property|name)=["\']' + key + '["\']', "i");
  var m2 = re2.exec(html);
  return m2 && m2[1] ? decodeEntities(m2[1]).trim() : "";
}

function extractParagraphs(html) {
  // Prefer semantic article body containers if present
  var container = html;
  var patterns = [
    /<div[^>]+class="[^"]*story-news[^"]*"[^>]*>([\s\S]*?)<\/div>\s*(?:<div[^>]+class="[^"]*(?:keyword-zone|writer-zone|adrs|copyright))/i,
    /<article[^>]*>([\s\S]*?)<\/article>/i,
    /<div[^>]+id="articletxt"[^>]*>([\s\S]*?)<\/div>/i,
    /<div[^>]+itemprop="articleBody"[^>]*>([\s\S]*?)<\/div>/i
  ];
  for (var i = 0; i < patterns.length; i++) {
    var m = patterns[i].exec(html);
    if (m && m[1] && m[1].length > 200) {
      container = m[1];
      break;
    }
  }

  var paras = [];
  var pRe = /<p[^>]*>([\s\S]*?)<\/p>/gi;
  var pm;
  while ((pm = pRe.exec(container)) !== null && paras.length < 18) {
    var txt = stripTags(pm[1]);
    // Skip short boilerplate, photo captions, email/copyright lines
    if (txt.length < 28) continue;
    if (/^(?:\(사진|이미지|자료사진|ⓒ|저작권자|무단전재|제보)/.test(txt)) continue;
    if (/@[a-z0-9.-]+\.[a-z]{2,}$/i.test(txt) && txt.length < 60) continue;
    paras.push(txt);
  }
  return paras;
}

export async function onRequestGet(context) {
  var reqUrl = new URL(context.request.url);
  var target = (reqUrl.searchParams.get("url") || "").trim();

  var corsHeaders = {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*"
  };

  if (!target || !isAllowedUrl(target)) {
    return new Response(JSON.stringify({
      ok: false,
      error: "지원하지 않는 기사 주소입니다."
    }), { status: 400, headers: corsHeaders });
  }

  try {
    var res = await fetch(target, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "ko-KR,ko;q=0.9"
      },
      redirect: "follow"
    });

    if (!res.ok) {
      throw new Error("HTTP " + res.status);
    }

    var html = await res.text();
    var title = extractMeta(html, "og:title") || stripTags((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || ["", ""])[1]);
    var description = extractMeta(html, "og:description") || extractMeta(html, "description");
    var image = extractMeta(html, "og:image");
    var paragraphs = extractParagraphs(html);

    if (!paragraphs.length && description) {
      paragraphs = [description];
    }

    return new Response(JSON.stringify({
      ok: true,
      url: target,
      title: title,
      description: description,
      image: image,
      paragraphs: paragraphs
    }), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=600",
        "Access-Control-Allow-Origin": "*"
      }
    });
  } catch (err) {
    return new Response(JSON.stringify({
      ok: false,
      url: target,
      error: String(err && err.message ? err.message : err)
    }), { status: 502, headers: corsHeaders });
  }
}
