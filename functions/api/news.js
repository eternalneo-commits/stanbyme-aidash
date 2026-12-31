export async function onRequestGet(context) {
  var url = new URL(context.request.url);
  var topic = (url.searchParams.get("topic") || "top").trim();
  var customQuery = (url.searchParams.get("q") || "").trim();

  var rssUrl = "";
  var label = "주요 뉴스";

  if (customQuery) {
    rssUrl = "https://news.google.com/rss/search?q=" + encodeURIComponent(customQuery) + "&hl=ko&gl=KR&ceid=KR:ko";
    label = customQuery.slice(0, 20);
  } else if (topic === "it") {
    rssUrl = "https://news.google.com/rss/search?q=" + encodeURIComponent("AI OR 인공지능 OR IT 기술 OR 반도체") + "&hl=ko&gl=KR&ceid=KR:ko";
    label = "IT·AI";
  } else if (topic === "market") {
    rssUrl = "https://news.google.com/rss/search?q=" + encodeURIComponent("증시 OR 코스피 OR 미국 주식 OR 나스닥 OR 경제") + "&hl=ko&gl=KR&ceid=KR:ko";
    label = "증시·경제";
  } else if (topic === "life") {
    rssUrl = "https://news.google.com/rss/search?q=" + encodeURIComponent("과학 OR 건강 OR 생활 정보 OR 교육") + "&hl=ko&gl=KR&ceid=KR:ko";
    label = "과학·생활";
  } else {
    rssUrl = "https://news.google.com/rss?hl=ko&gl=KR&ceid=KR:ko";
    label = "주요 뉴스";
  }

  try {
    var resp = await fetch(rssUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; StanbyME-AI-Dashboard/1.0)",
        "Accept": "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8"
      }
    });

    if (!resp.ok) {
      throw new Error("RSS HTTP " + resp.status);
    }

    var xml = await resp.text();
    var items = parseRssItems(xml, 6);

    return new Response(JSON.stringify({
      ok: true,
      topic: topic,
      label: label,
      updatedAt: new Date().toISOString(),
      items: items
    }), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=300",
        "Access-Control-Allow-Origin": "*"
      }
    });
  } catch (err) {
    return new Response(JSON.stringify({
      ok: false,
      topic: topic,
      label: label,
      error: String(err && err.message ? err.message : err),
      items: []
    }), {
      status: 502,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*"
      }
    });
  }
}

function parseRssItems(xml, limit) {
  var items = [];
  var itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  var match;

  while ((match = itemRegex.exec(xml)) !== null && items.length < limit) {
    var block = match[1];
    var rawTitle = extractTag(block, "title");
    var link = extractTag(block, "link");
    var pubDate = extractTag(block, "pubDate");
    var source = extractTag(block, "source");

    var cleanTitle = decodeEntities(stripCdata(rawTitle)).trim();
    var cleanSource = decodeEntities(stripCdata(source)).trim();

    if (!cleanSource && cleanTitle.indexOf(" - ") !== -1) {
      var lastDash = cleanTitle.lastIndexOf(" - ");
      cleanSource = cleanTitle.slice(lastDash + 3).trim();
      cleanTitle = cleanTitle.slice(0, lastDash).trim();
    } else if (cleanSource && cleanTitle.endsWith(" - " + cleanSource)) {
      cleanTitle = cleanTitle.slice(0, -(cleanSource.length + 3)).trim();
    }

    if (cleanTitle) {
      items.push({
        title: cleanTitle,
        source: cleanSource || "뉴스",
        link: decodeEntities(stripCdata(link)).trim(),
        pubDate: pubDate ? new Date(pubDate).toISOString() : null
      });
    }
  }

  return items;
}

function extractTag(block, tag) {
  var re = new RegExp("<" + tag + "(?:\\s[^>]*)?>([\\s\\S]*?)<\\/" + tag + ">", "i");
  var m = re.exec(block);
  return m ? m[1] : "";
}

function stripCdata(str) {
  if (!str) return "";
  return str.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
}

function decodeEntities(str) {
  if (!str) return "";
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, function (_, code) {
      return String.fromCharCode(parseInt(code, 10));
    });
}
