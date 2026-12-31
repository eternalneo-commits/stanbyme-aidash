export async function onRequestGet(context) {
  var url = new URL(context.request.url);
  var lat = parseFloat(url.searchParams.get("lat") || "37.5665");
  var lon = parseFloat(url.searchParams.get("lon") || "126.9780");
  var city = (url.searchParams.get("city") || "서울").slice(0, 30);

  if (isNaN(lat) || isNaN(lon)) {
    lat = 37.5665;
    lon = 126.9780;
  }

  var weatherUrl =
    "https://api.open-meteo.com/v1/forecast" +
    "?latitude=" + encodeURIComponent(lat) +
    "&longitude=" + encodeURIComponent(lon) +
    "&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,is_day" +
    "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max" +
    "&timezone=Asia%2FSeoul" +
    "&forecast_days=1";

  var airUrl =
    "https://air-quality-api.open-meteo.com/v1/air-quality" +
    "?latitude=" + encodeURIComponent(lat) +
    "&longitude=" + encodeURIComponent(lon) +
    "&current=pm10,pm2_5" +
    "&timezone=Asia%2FSeoul";

  try {
    var results = await Promise.all([
      fetch(weatherUrl, { headers: { "User-Agent": "StanbyME-AI-Dashboard/1.0" } }),
      fetch(airUrl, { headers: { "User-Agent": "StanbyME-AI-Dashboard/1.0" } })
    ]);

    if (!results[0].ok) {
      throw new Error("Weather API HTTP " + results[0].status);
    }

    var w = await results[0].json();
    var a = results[1].ok ? await results[1].json() : null;

    var cur = w.current || {};
    var daily = w.daily || {};
    var airCur = (a && a.current) ? a.current : {};

    var temp = typeof cur.temperature_2m === "number" ? Math.round(cur.temperature_2m) : null;
    var feelsLike = typeof cur.apparent_temperature === "number" ? Math.round(cur.apparent_temperature) : temp;
    var humidity = typeof cur.relative_humidity_2m === "number" ? Math.round(cur.relative_humidity_2m) : null;
    var wind = typeof cur.wind_speed_10m === "number" ? Math.round(cur.wind_speed_10m * 10) / 10 : null;
    var code = typeof cur.weather_code === "number" ? cur.weather_code : 0;
    var isDay = cur.is_day === 1;

    var maxTemp = daily.temperature_2m_max && typeof daily.temperature_2m_max[0] === "number"
      ? Math.round(daily.temperature_2m_max[0]) : temp;
    var minTemp = daily.temperature_2m_min && typeof daily.temperature_2m_min[0] === "number"
      ? Math.round(daily.temperature_2m_min[0]) : temp;
    var rainProb = daily.precipitation_probability_max && typeof daily.precipitation_probability_max[0] === "number"
      ? Math.round(daily.precipitation_probability_max[0]) : 0;

    var pm10 = typeof airCur.pm10 === "number" ? Math.round(airCur.pm10) : null;
    var pm25 = typeof airCur.pm2_5 === "number" ? Math.round(airCur.pm2_5) : null;

    var cond = describeWeatherCode(code, isDay);
    var pm10Grade = gradePm10(pm10);
    var pm25Grade = gradePm25(pm25);
    var outfit = recommendOutfit(temp, minTemp, maxTemp, rainProb);

    var payload = {
      ok: true,
      city: city,
      updatedAt: new Date().toISOString(),
      current: {
        temp: temp,
        feelsLike: feelsLike,
        humidity: humidity,
        wind: wind,
        code: code,
        isDay: isDay,
        condition: cond.label,
        icon: cond.icon
      },
      today: {
        maxTemp: maxTemp,
        minTemp: minTemp,
        rainProb: rainProb
      },
      air: {
        pm10: pm10,
        pm10Grade: pm10Grade,
        pm25: pm25,
        pm25Grade: pm25Grade
      },
      outfit: outfit
    };

    return new Response(JSON.stringify(payload), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=300",
        "Access-Control-Allow-Origin": "*"
      }
    });
  } catch (err) {
    return new Response(JSON.stringify({
      ok: false,
      error: String(err && err.message ? err.message : err)
    }), {
      status: 502,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*"
      }
    });
  }
}

function describeWeatherCode(code, isDay) {
  if (code === 0) return { label: "맑음", icon: isDay ? "☀️" : "🌙" };
  if (code === 1) return { label: "대체로 맑음", icon: isDay ? "🌤️" : "🌙" };
  if (code === 2) return { label: "구름 조금", icon: isDay ? "⛅" : "☁️" };
  if (code === 3) return { label: "흐림", icon: "☁️" };
  if (code === 45 || code === 48) return { label: "안개", icon: "🌫️" };
  if (code >= 51 && code <= 57) return { label: "이슬비", icon: "🌦️" };
  if (code >= 61 && code <= 65) return { label: "비", icon: "🌧️" };
  if (code === 66 || code === 67) return { label: "진눈깨비", icon: "🌨️" };
  if (code >= 71 && code <= 77) return { label: "눈", icon: "❄️" };
  if (code >= 80 && code <= 82) return { label: "소나기", icon: "🌦️" };
  if (code === 85 || code === 86) return { label: "눈 소나기", icon: "🌨️" };
  if (code >= 95) return { label: "뇌우", icon: "⛈️" };
  return { label: "맑음", icon: isDay ? "🌤️" : "🌙" };
}

function gradePm10(val) {
  if (val === null) return { label: "정보 없음", level: "unknown" };
  if (val <= 30) return { label: "좋음", level: "good" };
  if (val <= 80) return { label: "보통", level: "moderate" };
  if (val <= 150) return { label: "나쁨", level: "bad" };
  return { label: "매우 나쁨", level: "very-bad" };
}

function gradePm25(val) {
  if (val === null) return { label: "정보 없음", level: "unknown" };
  if (val <= 15) return { label: "좋음", level: "good" };
  if (val <= 35) return { label: "보통", level: "moderate" };
  if (val <= 75) return { label: "나쁨", level: "bad" };
  return { label: "매우 나쁨", level: "very-bad" };
}

function recommendOutfit(temp, minTemp, maxTemp, rainProb) {
  var t = typeof temp === "number" ? temp : 15;
  var diff = (typeof maxTemp === "number" && typeof minTemp === "number") ? (maxTemp - minTemp) : 0;
  var tip = "";

  if (t <= 4) tip = "패딩·두꺼운 코트, 목도리·장갑";
  else if (t <= 8) tip = "울 코트, 경량 패딩, 니트 레이어드";
  else if (t <= 11) tip = "트렌치코트, 자켓, 맨투맨";
  else if (t <= 16) tip = "가디건, 얇은 자켓, 긴팔 셔츠";
  else if (t <= 19) tip = "얇은 니트, 긴팔 티, 면바지";
  else if (t <= 22) tip = "얇은 긴팔, 셔츠, 가벼운 겉옷";
  else if (t <= 27) tip = "반팔, 얇은 셔츠, 반바지";
  else tip = "시원한 반팔, 린넨, 모자·양산";

  if (diff >= 10) tip += " (일교차 큼)";
  if (rainProb >= 40) tip += " · 우산 챙기기";
  return tip;
}
