export async function onRequestGet(context) {
  var url = new URL(context.request.url);
  var topic = (url.searchParams.get("topic") || "top").trim();
  var customQuery = (url.searchParams.get("q") || "").trim();

  var label = "주요 뉴스";
  var sources = [];

  if (customQuery) {
    label = customQuery.slice(0, 20);
    sources = [
      { name: "Google 뉴스", url: "https://news.google.com/rss/search?q=" + encodeURIComponent(customQuery) + "&hl=ko&gl=KR&ceid=KR:ko" },
      { name: "연합뉴스", url: "https://www.yna.co.kr/rss/news.xml", filter: customQuery },
      { name: "한국경제", url: "https://www.hankyung.com/feed/all-news", filter: customQuery }
    ];
  } else if (topic === "it") {
    label = "IT·AI";
    sources = [
      { name: "연합뉴스 산업·IT", url: "https://www.yna.co.kr/rss/industry.xml" },
      { name: "전자신문", url: "https://rss.etnews.com/Section902.xml" },
      { name: "Google 뉴스", url: "https://news.google.com/rss/search?q=" + encodeURIComponent("AI OR 인공지능 OR IT OR 반도체") + "&hl=ko&gl=KR&ceid=KR:ko" }
    ];
  } else if (topic === "market") {
    label = "증시·경제";
    sources = [
      { name: "한국경제", url: "https://www.hankyung.com/feed/finance" },
      { name: "한국경제 전체", url: "https://www.hankyung.com/feed/all-news" },
      { name: "연합뉴스 경제", url: "https://www.yna.co.kr/rss/economy.xml" }
    ];
  } else if (topic === "life") {
    label = "과학·생활";
    sources = [
      { name: "연합뉴스 문화·생활", url: "https://www.yna.co.kr/rss/culture.xml" },
      { name: "SBS 생활", url: "https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=08&plink=RSSREADER" },
      { name: "연합뉴스", url: "https://www.yna.co.kr/rss/news.xml" }
    ];
  } else {
    label = "주요 뉴스";
    sources = [
      { name: "연합뉴스", url: "https://www.yna.co.kr/rss/news.xml" },
      { name: "SBS 뉴스", url: "https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=01&plink=RSSREADER" },
      { name: "한국경제", url: "https://www.hankyung.com/feed/all-news" }
    ];
  }

  var errors = [];
  for (var i = 0; i < sources.length; i++) {
    var src = sources[i];
    try {
      var resp = await fetch(src.url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          "Accept": "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
          "Accept-Language": "ko-KR,ko;q=0.9"
        }
      });

      if (!resp.ok) {
        errors.push(src.name + " HTTP " + resp.status);
        continue;
      }

      var xml = await resp.text();
      var parsed = parseRssItems(xml, src.name, src.filter ? 20 : 6);

      if (src.filter) {
        var kw = src.filter.toLowerCase();
        var filtered = parsed.filter(function (item) {
          return item.title.toLowerCase().indexOf(kw) !== -1;
        });
        parsed = filtered.length > 0 ? filtered.slice(0, 6) : parsed.slice(0, 6);
      }

      if (parsed.length > 0) {
        return new Response(JSON.stringify({
          ok: true,
          topic: topic,
          label: label,
          provider: src.name,
          updatedAt: new Date().toISOString(),
          items: parsed
        }), {
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "public, max-age=300",
            "Access-Control-Allow-Origin": "*"
          }
        });
      }
      errors.push(src.name + " empty");
    } catch (err) {
      errors.push(src.name + ": " + String(err && err.message ? err.message : err));
    }
  }

  return new Response(JSON.stringify({
    ok: false,
    topic: topic,
    label: label,
    error: errors.join(" | "),
    items: []
  }), {
    status: 502,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*"
    }
  });
}

function parseRssItems(xml, defaultSource, limit) {
  var items = [];
  var itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  var match;

  while ((match = itemRegex.exec(xml)) !== null && items.length < limit) {
    var block = match[1];
    var rawTitle = extractTag(block, "title");
    var link = extractTag(block, "link");
    var pubDate = extractTag(block, "pubDate");
    var source = extractTag(block, "source");

    var cleanTitle = decodeEntities(stripCdata(rawTitle)).replace(/<[^>]+>/g, "").trim();
    var cleanSource = decodeEntities(stripCdata(source)).trim() || defaultSource;

    if (cleanTitle.indexOf(" - " + cleanSource) !== -1 && cleanTitle.endsWith(" - " + cleanSource)) {
      cleanTitle = cleanTitle.slice(0, -(cleanSource.length + 3)).trim();
    }

    var isoDate = null;
    if (pubDate) {
      var d = new Date(stripCdata(pubDate).trim());
      if (!isNaN(d.getTime())) isoDate = d.toISOString();
    }

    if (cleanTitle) {
      items.push({
        title: cleanTitle,
        source: cleanSource || "뉴스",
        link: decodeEntities(stripCdata(link)).trim(),
        pubDate: isoDate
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
