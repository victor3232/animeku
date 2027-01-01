// Katalog film & series. Berjalan di server; klien memakai ID netral.

const MOVIE_BASE = Buffer.from("aHR0cHM6Ly90djE0LmxrMjFvZmZpY2lhbC5jYw==", "base64").toString("utf8");
const SERIES_BASE = Buffer.from("aHR0cHM6Ly90djEubm9udG9uZHJhbWEudmlw", "base64").toString("utf8");
const MIRROR_BASE = Buffer.from("aHR0cHM6Ly90djIubGF5YXJrYWNhMjEuZGFk", "base64").toString("utf8");
const SEARCH_BASE = Buffer.from("aHR0cHM6Ly9ndWRhbmd2YXBlLmNvbS9zZWFyY2gucGhw", "base64").toString("utf8");
const POSTER_BASE = Buffer.from(
  "aHR0cHM6Ly9wb3N0ZXIuYXNzZXRzeS5kZS93cC1jb250ZW50L3VwbG9hZHMv",
  "base64"
).toString("utf8");
const VIDEO_API_HOST = Buffer.from("dmlkZW9ub2RlLmRl", "base64").toString("utf8");
const BRAND_WORD = Buffer.from("bGsyMQ==", "base64").toString("utf8");

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const CACHE_TTL = 180000;
const CACHE_LIMIT = 100;
const NEW_BLOCK_MS = 5 * 60 * 1000;
const cache = new Map();
let newBlockedUntil = 0;

function cacheSet(key, promise, ttl = CACHE_TTL) {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
  cache.set(key, { expires: Date.now() + ttl, promise });
}

async function fetchHtml(base, pathname, options = {}) {
  const key = `${options.prefix || "f"}:${base}:${pathname}`;
  const cached = cache.get(key);
  if (!options.fresh && cached && cached.expires > Date.now()) return cached.promise;

  const promise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeout || 9000);
    let response;
    try {
      response = await fetch(`${base}${pathname}`, {
        headers: {
          "user-agent": USER_AGENT,
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "accept-language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
          referer: `${base}/`,
        },
        redirect: "follow",
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      const error = new Error(`Halaman sumber merespons HTTP ${response.status}.`);
      error.statusCode = response.status;
      throw error;
    }
    const text = await response.text();
    if (
      /<title[^>]*>\s*(?:Just a moment|Tunggu sebentar|Performing security verification)/i.test(text)
    ) {
      const error = new Error("Halaman sumber meminta verifikasi.");
      error.statusCode = 403;
      error.challenge = true;
      throw error;
    }
    return text;
  })();

  cacheSet(key, promise);
  try {
    return await promise;
  } catch (err) {
    const current = cache.get(key);
    if (current && current.promise === promise) cache.delete(key);
    throw err;
  }
}

async function withProviders(task) {
  let firstError = null;
  if (Date.now() >= newBlockedUntil) {
    try {
      return await task("new");
    } catch (err) {
      firstError = err;
      const code = Number(err?.statusCode || 0);
      if (code === 0 || code === 403 || err?.challenge || err?.name === "AbortError") {
        newBlockedUntil = Date.now() + NEW_BLOCK_MS;
      }
    }
  }
  try {
    return await task("mirror");
  } catch (err) {
    if (firstError && firstError.message) throw firstError;
    throw err;
  }
}

/* ---------- Text helpers ---------- */

function decodeEntities(value) {
  return String(value ?? "")
    .replace(/&#(x?[0-9a-f]+);/gi, (match, code) => {
      const isHex = code[0].toLowerCase() === "x";
      const num = parseInt(isHex ? code.slice(1) : code, isHex ? 16 : 10);
      if (!Number.isFinite(num) || num < 0 || num > 0x10ffff) return match;
      try {
        return String.fromCodePoint(num);
      } catch {
        return match;
      }
    })
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&hellip;/gi, "…")
    .replace(/&mdash;/gi, "—")
    .replace(/&ndash;/gi, "–")
    .replace(/&amp;/gi, "&");
}

function htmlToLines(html) {
  let text = String(html ?? "");
  text = text
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6]|tr|ul|ol)>/gi, "\n")
    .replace(/<[^>]*>/g, " ");
  return decodeEntities(text)
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function oneLine(html) {
  return htmlToLines(html).join(" ").trim();
}

function paragraphs(html) {
  return htmlToLines(html);
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const BRAND_RE = new RegExp(`^${escapeRegExp(BRAND_WORD)}\\s*`, "i");

function cleanFilmTitle(value) {
  return oneLine(value)
    .replace(/^Nonton\s+(?:Film\s+|Movie\s+|Series\s+)?/i, "")
    .replace(BRAND_RE, "")
    .replace(/\s+Sub(?:title)?\s*Indo(?:nesia)?.*$/i, "")
    .replace(/\s+streaming\s+gratis$/i, "")
    .trim();
}

function absoluteWithBase(raw, base) {
  let value = decodeEntities(String(raw ?? "").trim());
  if (!value) return "";
  if (value.startsWith("//")) value = `https:${value}`;
  if (value.startsWith("/")) value = `${base}${value}`;
  if (/^https?:\/\//i.test(value)) return value;
  try {
    return new URL(value, `${base}/`).toString();
  } catch {
    return "";
  }
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function pathSegments(url) {
  try {
    return new URL(url).pathname.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  } catch {
    return [];
  }
}

function normalizeType(raw, fallback = "") {
  const value = oneLine(raw);
  if (!value) return fallback;
  const low = value.toLowerCase();
  if (/tv\s*show|series/.test(low)) return "Series";
  if (/movie|film/.test(low)) return "Movie";
  return value;
}

function hostLabel(raw) {
  try {
    const host = new URL(raw).hostname.replace(/^www\./i, "").toLowerCase();
    if (host.includes("drive.google")) return "Google Drive";
    if (host.includes("vidmoly")) return "VidMoly";
    if (host.includes("firestream") || host.includes("firefreestream")) return "FireStream";
    if (host.includes("voe.sx")) return "Voe";
    if (host.includes("peeplayer")) return "PeePlayer";
    if (host.includes("frstream")) return "FrStream";
    if (host.includes("byse")) return "Byse";
    if (host.includes("ouo.io")) return "Ouo";
    return host.split(".")[0].replace(/[^a-z0-9]/gi, "") || "Server";
  } catch {
    return "Server";
  }
}

function serverRank(label) {
  const low = String(label || "").toLowerCase();
  if (low.includes("drive")) return 100;
  if (low.includes("firestream")) return 92;
  if (low.includes("frstream")) return 88;
  if (low.includes("vidmoly")) return 86;
  if (low.includes("peeplayer")) return 78;
  if (low.includes("p2p")) return 74;
  if (low.includes("cast")) return 70;
  if (low.includes("hydrax")) return 66;
  if (low.includes("voe")) return 60;
  if (low.includes("byse")) return 5;
  return 20;
}

function hasNextMirror(html) {
  return (
    /<a\b[^>]*class=["'][^"']*\bnext\b[^"']*page-numbers[^"']*["'][^>]*href=/i.test(html) ||
    /<a\b[^>]*href=["'][^"']+["'][^>]*class=["'][^"']*\bnext\b[^"']*page-numbers/i.test(html) ||
    /<a\b[^>]*rel=["']next["']/i.test(html)
  );
}

function hasNextNew(html, page, kind) {
  const totalMatch = html.match(/of\s+(\d{3,6})\b/i) || html.match(/halaman\s+\d+\s+dari\s+(\d+)/i);
  if (totalMatch && page >= Number(totalMatch[1])) return false;
  const nextRe = /<a\b[^>]*href=["'][^"']*(?:\/page\/|\?paged=|&paged=)(\d+)[^"']*["'][^>]*>/gi;
  let match;
  let found = false;
  while ((match = nextRe.exec(html))) {
    if (Number(match[1]) > page) {
      found = true;
      break;
    }
  }
  if (found) return true;
  const relNext = /<a\b[^>]*rel=["']next["']/i.test(html);
  if (relNext) return true;
  return page < 1 ? false : false;
}

/* ---------- Listing parsers ---------- */

function parseNewCards(html, kind, base) {
  const items = [];
  const seen = new Set();
  const re = /<article\b[^>]*>([\s\S]*?)<\/article>/gi;
  let match;
  while ((match = re.exec(html))) {
    const body = match[1];
    const linkMatch = body.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*>/i);
    if (!linkMatch) continue;
    const href = absoluteWithBase(linkMatch[1], base);
    if (!href) continue;
    let slug = "";
    const queryMatch = href.match(/[?&]page=([^&#]+)/i);
    if (queryMatch) {
      slug = decodePart(queryMatch[1]);
    } else {
      const segs = pathSegments(href);
      slug = decodePart(segs[segs.length - 1] || "");
    }
    if (!slug || seen.has(slug) || /^(?:genre|country|year|tag|quality)$/i.test(slug)) continue;
    seen.add(slug);

    let title = "";
    const titleMatch =
      body.match(/<h3\b[^>]*class=["'][^"']*poster-title[^"']*["'][^>]*>([\s\S]*?)<\/h3>/i) ||
      body.match(/<[^>]+\bitemprop=["']name["'][^>]*>([\s\S]*?)<\/[^>]+>/i) ||
      body.match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i);
    if (titleMatch) title = oneLine(titleMatch[1]);
    if (!title) {
      const attrTitle = linkMatch[0].match(/\btitle=["']([^"']*)["']/i);
      title = decodeEntities(attrTitle ? attrTitle[1] : "");
    }
    if (!title) {
      const altMatch = body.match(/<img[^>]+\balt=["']([^"']*)["']/i);
      title = decodeEntities(altMatch ? altMatch[1] : "");
    }
    title = cleanFilmTitle(title);
    if (!title) continue;

    let poster = "";
    const sourceMatch = body.match(/<source\b[^>]*srcset=["']([^"']+)["']/i);
    if (sourceMatch) {
      poster = absoluteWithBase(sourceMatch[1].split(",")[0].trim().split(/\s+/)[0], base);
    }
    if (!poster) {
      const imgMatch = body.match(/<img\b[^>]*\b(?:data-src|src)=["']([^"']+)["']/i);
      poster = absoluteWithBase(imgMatch ? imgMatch[1] : "", base);
    }

    const ratingMatch =
      body.match(/itemprop=["']ratingValue["'][^>]*>([\d.]+)</i) ||
      body.match(/itemprop=["']ratingValue["'][^>]*content=["']([\d.]+)["']/i) ||
      body.match(/class=["'][^"']*rating[^"']*["'][^>]*>[\s\S]{0,80}?([\d.]+)/i);
    const yearMatch =
      body.match(/class=["'][^"']*\byear\b[^"']*["'][^>]*>([\s\S]{0,30}?)</i) ||
      body.match(/itemprop=["']datePublished["'][^>]*>(\d{4})</i) ||
      title.match(/\((\d{4})\)/);
    const qualityMatch = body.match(/class=["'][^"']*\blabel\b[^"']*["'][^>]*>([\s\S]{0,30}?)</i);
    const episodeMatch = body.match(/class=["'][^"']*\bepisode\b[^"']*["'][^>]*>([\s\S]{0,30}?)</i);

    const cleanTitle = title;
    const year = yearMatch ? String(yearMatch[1]).replace(/\D/g, "").slice(0, 4) : "";
    const item = {
      id: `${kind === "series" ? "s" : "m"}_${slug}`,
      animeId: `${kind === "series" ? "s" : "m"}_${slug}`,
      slug,
      title: cleanTitle,
      poster,
      type: kind === "series" ? "Series" : "Movie",
      status: kind === "series" ? "" : "Completed",
    };
    if (ratingMatch) item.score = String(ratingMatch[1]);
    if (year) item.year = year;
    if (qualityMatch) item.quality = oneLine(qualityMatch[1]);
    if (episodeMatch) item.episodes = oneLine(episodeMatch[1]);
    items.push(item);
  }
  return items;
}

function parseMirrorCards(html) {
  const items = [];
  const seen = new Set();
  const re = /<article\b[^>]*>([\s\S]*?)<\/article>/gi;
  let match;
  while ((match = re.exec(html))) {
    const body = match[1];
    const linkMatch =
      body.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*itemprop=["']url["']/i) ||
      body.match(/<a\b[^>]*itemprop=["']url["'][^>]*href=["']([^"']+)["']/i) ||
      body.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*rel=["']bookmark["']/i) ||
      body.match(/<a\b[^>]*href=["']([^"']+)["']/i);
    if (!linkMatch) continue;
    const href = absoluteWithBase(linkMatch[1], MIRROR_BASE);
    const segs = pathSegments(href);
    if (!segs.length) continue;
    const kind = segs[0].toLowerCase();
    if (kind === "eps") continue;
    let slug = "";
    let type = "Movie";
    if (kind === "tv" && segs[1]) {
      slug = decodePart(segs[1]);
      type = "Series";
    } else if (kind !== "tv" && kind !== "eps") {
      slug = decodePart(segs[0]);
    }
    if (!slug || seen.has(slug)) continue;
    const id = `${type === "Series" ? "s" : "m"}_${slug}`;
    if (seen.has(id)) continue;
    seen.add(id);

    let title = "";
    const titleBlock = body.match(/<header\b[^>]*class=["'][^"']*entry-header[^"']*["'][^>]*>([\s\S]*?)<\/header>/i);
    if (titleBlock) {
      const headerText = titleBlock[1].match(/<a\b[^>]*title=["']Permalink to:\s*([^"']+)["']/i);
      title = headerText ? decodeEntities(headerText[1]) : oneLine(titleBlock[1]);
    }
    if (!title) {
      const attrTitle = body.match(/title=["']Permalink to:\s*([^"']+)["']/i);
      title = attrTitle ? decodeEntities(attrTitle[1]) : "";
    }
    if (!title) {
      const altMatch = body.match(/<img[^>]+\balt=["']([^"']*)["']/i);
      title = decodeEntities(altMatch ? altMatch[1] : "");
    }
    title = cleanFilmTitle(title);
    if (!title) continue;

    const imgMatch =
      body.match(/<img\b[^>]*\b(?:data-src|src)=["']([^"']+)["']/i) ||
      body.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i);
    const poster = absoluteWithBase(imgMatch ? imgMatch[1] : "", MIRROR_BASE);
    const ratingMatch = body.match(/class=["'][^"']*gmr-rating-item[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    const scoreText = ratingMatch ? oneLine(ratingMatch[1]).match(/([\d.]+)/) : null;
    const qualityMatch = body.match(/class=["'][^"']*gmr-quality-item[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    const episodeMatch = body.match(/class=["'][^"']*gmr-numbeps[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    const yearMatch = title.match(/\((\d{4})\)/);

    const item = {
      id,
      animeId: id,
      slug,
      title,
      poster,
      type,
      status: type === "Series" ? "" : "Completed",
    };
    if (scoreText) item.score = scoreText[1];
    if (qualityMatch) item.quality = oneLine(qualityMatch[1]);
    if (episodeMatch) {
      const number = oneLine(episodeMatch[1]).match(/\d+/);
      if (number) item.episodes = number[0];
    }
    if (yearMatch) item.year = yearMatch[1];
    items.push(item);
  }
  return items;
}

/* ---------- Detail parsers ---------- */

function parseLabeledValue(html, labels) {
  const pattern = labels.map(escapeRegExp).join("|");
  const match = html.match(
    new RegExp(`(?:${pattern})\\s*[:：-]\\s*(?:<[^>]+>\\s*)*([^<\\n]+)`, "i")
  );
  return match ? oneLine(match[1]) : "";
}

function parseNewDetail(html, slug, kind, base) {
  const titleMatch =
    html.match(/<h1\b[^>]*class=["'][^"']*entry-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i) ||
    html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  const title = cleanFilmTitle(titleMatch ? titleMatch[1] : "");
  if (!title) {
    const error = new Error("Film tidak ditemukan.");
    error.statusCode = 404;
    throw error;
  }

  const posterMatch =
    html.match(/<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i) ||
    html.match(/<meta\s+content=["']([^"']+)["']\s+property=["']og:image["']/i);
  const poster = absoluteWithBase(posterMatch ? posterMatch[1] : "", base);

  let synopsisLines = [];
  const synStart = html.search(/<div\b[^>]*class=["'][^"']*synopsis[^"']*["'][^>]*>/i);
  if (synStart >= 0) {
    const closeIndex = html.indexOf("</div>", synStart);
    synopsisLines = paragraphs(html.slice(synStart, closeIndex > synStart ? closeIndex : synStart + 6000));
  }
  if (!synopsisLines.length) {
    const descMatch = html.match(/<meta\s+property=["']og:description["']\s+content=["']([^"']+)["']/i);
    if (descMatch) synopsisLines = [decodeEntities(descMatch[1]).trim()].filter(Boolean);
  }

  const genreList = [];
  const seenGenres = new Set();
  const genreRe = /<a\b[^>]*href=["'][^"']*\/genre\/([^/"']+)\/?"[^>]*>([\s\S]*?)<\/a>/gi;
  let genreMatch;
  while ((genreMatch = genreRe.exec(html))) {
    const genreId = decodePart(genreMatch[1]);
    if (!genreId || seenGenres.has(genreId)) continue;
    seenGenres.add(genreId);
    genreList.push({ title: oneLine(genreMatch[2]), genreId });
  }

  const ratingMatch =
    html.match(/class=["'][^"']*rating-number[^"']*["'][^>]*data-base-rating=["']([^"']+)["']/i) ||
    html.match(/class=["'][^"']*rating-number[^"']*["'][^>]*>([\s\S]{0,40}?)</i) ||
    html.match(/itemprop=["']ratingValue["'][^>]*content=["']([^"']+)["']/i);
  const rating = ratingMatch ? String(ratingMatch[1]).replace(/[^\d.]/g, "") : "";

  const yearMatch =
    title.match(/\((\d{4})\)/) ||
    html.match(/(?:Year|Rilis|Release)\s*[:：]\s*(?:<[^>]+>\s*)*(\d{4})/i);
  const year = yearMatch ? yearMatch[1] : "";

  const infoText = oneLine(html.slice(0, Math.min(html.length, 40000)));
  let status = "";
  if (/\bcompleted\b|\btamat\b|\bselesai\b/i.test(infoText)) status = "Completed";
  else if (/\bongoing\b|\bairing\b/i.test(infoText)) status = "Ongoing";

  const duration = parseLabeledValue(html, ["Duration", "Runtime", "Durasi"]);
  const country = parseLabeledValue(html, ["Country", "Countries", "Negara"]);
  const director = parseLabeledValue(html, ["Director", "Sutradara"]);
  const quality = parseLabeledValue(html, ["Quality", "Kualitas"]);

  const actors = [];
  const seenActors = new Set();
  const actorRe = /<a\b[^>]*href=["'][^"']*(?:\/actor\/|\/cast\/|\/stars\/|\/people\/)[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi;
  let actorMatch;
  while ((actorMatch = actorRe.exec(html))) {
    const name = oneLine(actorMatch[1]);
    if (!name || seenActors.has(name)) continue;
    seenActors.add(name);
    actors.push(name);
  }

  const episodes = [];
  const seenEpisodes = new Set();
  if (kind === "series") {
    const seasonMatch = html.match(
      /<script\b[^>]*id=["']season-data["'][^>]*>([\s\S]*?)<\/script>/i
    );
    if (seasonMatch) {
      try {
        const data = JSON.parse(seasonMatch[1].trim());
        const seasonKeys = Object.keys(data || {}).sort((a, b) => Number(a) - Number(b));
        const multi = seasonKeys.length > 1;
        for (const key of seasonKeys) {
          const list = Array.isArray(data[key]) ? data[key] : [];
          for (const entry of list) {
            if (!entry || typeof entry !== "object") continue;
            let epSlug = String(entry.slug || "").trim();
            if (/^https?:\/\//i.test(epSlug)) epSlug = pathSegments(epSlug).pop() || "";
            else {
              const queryMatch = epSlug.match(/[?&]page=([^&#]+)/i);
              if (queryMatch) epSlug = decodePart(queryMatch[1]);
              epSlug = epSlug.replace(/^\/+|\/+$/g, "").split("/").pop() || "";
            }
            if (!epSlug || seenEpisodes.has(epSlug)) continue;
            seenEpisodes.add(epSlug);
            const epNo = Number(entry.episode_no || entry.episode || 0);
            const seasonNo = Number(entry.s || key || 1);
            const epTitle =
              entry.title && !/^episode\s*\d+/i.test(String(entry.title).trim())
                ? oneLine(entry.title)
                : multi
                  ? `S${seasonNo} Eps${epNo || episodes.length + 1}`
                  : String(epNo || episodes.length + 1);
            episodes.push({
              title: epTitle,
              episodeId: `e_${epSlug}`,
              season: seasonNo,
              episode: epNo,
            });
          }
        }
        episodes.sort(
          (a, b) => (b.season || 0) - (a.season || 0) || (b.episode || 0) - (a.episode || 0)
        );
      } catch {
        // biarkan kosong bila data musim tidak terbaca
      }
    }
  }

  const detail = {
    title,
    poster,
    score: rating ? { value: rating, users: "" } : "",
    japanese: "",
    synonyms: "",
    english: "",
    status: status || (kind === "movie" ? "Completed" : ""),
    type: kind === "series" ? "Series" : "Movie",
    source: "",
    duration,
    episodes: episodes.length || "",
    season: "",
    studios: director || "",
    producers: "",
    aired: year || "",
    trailer: "",
    synopsis: { paragraphs: synopsisLines, connections: [] },
    genreList,
    batchList: [],
    episodeList: episodes,
    filmKind: kind,
    country,
    director,
    casts: actors.join(", "),
    quality,
    year,
  };
  if (kind === "movie") detail.watchId = `m_${slug}`;
  return detail;
}

function parseMirrorDetail(html, slug, kind) {
  const titleMatch =
    html.match(/<h1\b[^>]*class=["'][^"']*entry-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i) ||
    html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  const title = cleanFilmTitle(titleMatch ? titleMatch[1] : "");
  if (!title) {
    const error = new Error("Film tidak ditemukan.");
    error.statusCode = 404;
    throw error;
  }

  const posterMatch =
    html.match(/<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i) ||
    html.match(/<meta\s+content=["']([^"']+)["']\s+property=["']og:image["']/i);
  const poster = absoluteWithBase(posterMatch ? posterMatch[1] : "", MIRROR_BASE);

  let synopsisLines = [];
  const contentMatch = html.match(
    /<div\b[^>]*class=["'][^"']*entry-content[^"']*["'][^>]*>([\s\S]*?)<div\b[^>]*class=["'][^"']*content-moviedata/i
  );
  if (contentMatch) synopsisLines = paragraphs(contentMatch[1]);

  const ratingMatch =
    html.match(/itemprop=["']ratingValue["'][^>]*>([\d.]+)</i) ||
    html.match(/itemprop=["']ratingValue["'][^>]*content=["']([\d.]+)["']/i);
  const rating = ratingMatch ? ratingMatch[1] : "";

  const metaStart = html.search(/<div\b[^>]*class=["'][^"']*content-moviedata\b/i);
  let metaRegion = "";
  if (metaStart >= 0) {
    const afterMeta = html.slice(metaStart);
    const stopMatch = afterMeta.slice(20).search(
      /<div\b[^>]*class=["'][^"']*(?:related|gmr-related|related-posts|gmr-grid|idmuvi-core)|<div\b[^>]*id=["']download["']|<\/article>/i
    );
    const endIndex = stopMatch >= 0 ? stopMatch + 20 : Math.min(afterMeta.length, 9000);
    metaRegion = afterMeta.slice(0, endIndex);
  }
  const genreList = [];
  const seenGenres = new Set();
  const genreRe = /<a\b[^>]*href=["'][^"']*\/genre\/([^/"']+)\/?"[^>]*>([\s\S]*?)<\/a>/gi;
  let genreMatch;
  while ((genreMatch = genreRe.exec(metaRegion))) {
    const genreId = decodePart(genreMatch[1]);
    if (!genreId || seenGenres.has(genreId)) continue;
    seenGenres.add(genreId);
    const genreTitle = oneLine(genreMatch[2]);
    if (!genreTitle) continue;
    genreList.push({ title: genreTitle, genreId });
  }
  const meta = {};
  const metaRe = /<div\b[^>]*class=["'][^"']*gmr-moviedata[^"']*["'][^>]*>\s*<strong>([\s\S]*?)<\/strong>([\s\S]*?)<\/div>/gi;
  let metaMatch;
  while ((metaMatch = metaRe.exec(metaRegion || html))) {
    const key = oneLine(metaMatch[1]).replace(/[:\s]+$/g, " ").trim().toLowerCase();
    if (key && !(key in meta)) meta[key] = oneLine(metaMatch[2]);
  }
  const yearMatch = title.match(/\((\d{4})\)/) || String(meta.year || "").match(/(\d{4})/);
  const year = yearMatch ? yearMatch[1] : "";
  const country = meta.country || meta.negara || "";
  const director = meta.director || meta.sutradara || "";
  const casts = meta.stars || meta.casts || meta.cast || meta.pemeran || meta.aktor || meta.actors || "";
  const quality = meta.quality || meta.kualitas || "";
  const duration = meta.duration || meta.durasi || "";
  let status = "";
  if (meta.status) {
    if (/complete|tamat|selesai|ended/i.test(meta.status)) status = "Completed";
    else if (/ongoing|airing/i.test(meta.status)) status = "Ongoing";
    else status = oneLine(meta.status);
  }

  const episodes = [];
  const seenEpisodes = new Set();
  if (kind === "series") {
    const listMatch = html.match(/<div\b[^>]*class=["'][^"']*gmr-listseries[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    if (listMatch) {
      const epRe = /<a\b[^>]*href=["']([^"']*\/eps\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
      let epMatch;
      while ((epMatch = epRe.exec(listMatch[1]))) {
        const segs = pathSegments(absoluteWithBase(epMatch[1], MIRROR_BASE));
        const epSlug = decodePart(segs[segs.length - 1] || "");
        if (!epSlug || seenEpisodes.has(epSlug)) continue;
        seenEpisodes.add(epSlug);
        const titleAttr = epMatch[0].match(/\btitle=["']Permalink to:\s*([^"']+)["']/i);
        const label = oneLine(epMatch[2]) || (titleAttr ? decodeEntities(titleAttr[1]) : "");
        const numberMatch =
          label.match(/Eps\s*([\d.]+)/i) ||
          (titleAttr ? titleAttr[1].match(/Episode\s*([\d.]+)/i) : null) ||
          epSlug.match(/(?:episode|eps)[- ]?([\d.]+)/i);
        const epNo = numberMatch ? numberMatch[1] : "";
        episodes.push({
          title: epNo || label || "1",
          episodeId: `e_${epSlug}`,
          episode: Number(epNo) || 0,
        });
      }
      episodes.sort((a, b) => (b.episode || 0) - (a.episode || 0));
    }
  }

  const detail = {
    title,
    poster,
    score: rating ? { value: rating, users: "" } : "",
    japanese: "",
    synonyms: "",
    english: "",
    status: status || (kind === "movie" ? "Completed" : ""),
    type: kind === "series" ? "Series" : "Movie",
    source: "",
    duration,
    episodes: episodes.length || "",
    season: "",
    studios: director || "",
    producers: "",
    aired: year || meta.release || "",
    trailer: "",
    synopsis: { paragraphs: synopsisLines, connections: [] },
    genreList,
    batchList: [],
    episodeList: episodes,
    filmKind: kind,
    country,
    director,
    casts,
    quality,
    year,
  };
  if (kind === "movie") detail.watchId = `m_${slug}`;
  return detail;
}

/* ---------- Playback parsers ---------- */

function ensureId(prefix, slug) {
  return `${prefix}_${slug}`;
}

function tokenFor(payload) {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function findNewPlayerRefs(html) {
  const players = [];
  const seen = new Set();
  const addPlayer = (serverRaw, rawUrl) => {
    const url = absoluteWithBase(rawUrl, MOVIE_BASE);
    if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) return;
    seen.add(url);
    const server = String(serverRaw || "").replace(/[^a-z0-9]/gi, "").toUpperCase() || hostLabel(url).toUpperCase();
    players.push({ server, url });
  };
  const anchorRe = /<a\b[^>]*>/gi;
  let match;
  while ((match = anchorRe.exec(html))) {
    const tag = match[0];
    const dataUrl = tag.match(/\bdata-url=["']([^"']+)["']/i);
    const href = tag.match(/\bhref=["']([^"']+)["']/i);
    const server = tag.match(/\bdata-server=["']([^"']+)["']/i);
    addPlayer(server ? server[1] : "", dataUrl ? dataUrl[1] : href ? href[1] : "");
  }
  const optionRe = /<option\b[^>]*>/gi;
  while ((match = optionRe.exec(html))) {
    const tag = match[0];
    const value = tag.match(/\bvalue=["']([^"']+)["']/i);
    if (!value) continue;
    const server = tag.match(/\bdata-server=["']([^"']+)["']/i);
    addPlayer(server ? server[1] : "", value[1]);
  }
  const mainIframe =
    html.match(/<iframe\b[^>]*id=["']main-player["'][^>]*\bsrc=["']([^"']+)["']/i) ||
    html.match(/<iframe\b[^>]*src=["']([^"']+)["'][^>]*id=["']main-player["']/i);
  if (mainIframe) addPlayer("", mainIframe[1]);
  const rank = { P2P: 0, CAST: 1, HYDRAX: 2 };
  players.sort((a, b) => (rank[a.server] ?? 9) - (rank[b.server] ?? 9));
  return players;
}

function parseNewServers(html) {
  const players = findNewPlayerRefs(html);
  const servers = players.map((player) => ({
    title: player.server,
    serverId: tokenFor({ f: "fl", k: "new", u: player.url, h: player.server }),
  }));
  return servers;
}

async function mirrorPlayers(html, pagePath) {
  let tabs = [];
  const tabBlock = html.match(/<ul\b[^>]*class=["'][^"']*muvipro-player-tabs[^"']*["'][^>]*>([\s\S]*?)<\/ul>/i);
  if (tabBlock) {
    const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let match;
    while ((match = re.exec(tabBlock[1]))) {
      const href = absoluteWithBase(match[1], MIRROR_BASE);
      if (!href) continue;
      try {
        const url = new URL(href);
        tabs.push({ path: `${url.pathname}${url.search}`, label: oneLine(match[2]) });
      } catch {
        // abaikan
      }
    }
  }
  if (!tabs.length) {
    tabs = [{ path: pagePath, label: "Server 1" }];
  }
  const unique = [];
  const seenTabs = new Set();
  for (const tab of tabs) {
    if (!tab.path || seenTabs.has(tab.path)) continue;
    seenTabs.add(tab.path);
    unique.push(tab);
  }

  const results = await Promise.all(
    unique.map(async (tab, index) => {
      try {
        const page = tab.path === pagePath ? html : await fetchHtml(MIRROR_BASE, tab.path, { prefix: "m" });
        const iframe =
          page.match(/<div\b[^>]*class=["'][^"']*gmr-pagi-player[^"']*["'][^>]*>[\s\S]{0,1200}?<iframe\b[^>]*\bsrc=["']([^"']+)["']/i) ||
          page.match(/<iframe\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/i);
        if (!iframe) return null;
        const url = absoluteWithBase(iframe[1], MIRROR_BASE);
        if (!url || /onty\.website/i.test(url)) return null;
        const label = hostLabel(url) || tab.label || `Server ${index + 1}`;
        return { title: label, url };
      } catch {
        return null;
      }
    })
  );
  const servers = [];
  const seen = new Set();
  for (const item of results) {
    if (!item || seen.has(item.url)) continue;
    seen.add(item.url);
    servers.push(item);
  }
  servers.sort((a, b) => serverRank(b.title) - serverRank(a.title));
  return servers.map((server) => ({
    title: server.title,
    serverId: tokenFor({ f: "fl", k: "direct", u: server.url }),
  }));
}

function mirrorDownloads(html) {
  const links = [];
  const blockMatch = html.match(/<div\b[^>]*id=["']download["'][^>]*>([\s\S]*?)<\/div>\s*(?:<div|<\/article>|<section|<footer)/i);
  if (!blockMatch) return links;
  const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = re.exec(blockMatch[1]))) {
    const url = absoluteWithBase(match[1], MIRROR_BASE);
    if (!url || links.some((item) => item.url === url)) continue;
    const label = oneLine(match[2]).replace(/^[^A-Za-z0-9]+/, "") || hostLabel(url);
    links.push({ title: label, url });
  }
  return links;
}

async function fetchMirrorEpisodePayload(slug) {
  const pagePath = `/eps/${slug}/`;
  const html = await fetchHtml(MIRROR_BASE, pagePath, { prefix: "m" });
  const titleMatch =
    html.match(/<h1\b[^>]*class=["'][^"']*entry-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i) ||
    html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  const title = cleanFilmTitle(titleMatch ? titleMatch[1] : "");
  if (!title) {
    const error = new Error("Episode tidak ditemukan.");
    error.statusCode = 404;
    throw error;
  }
  const posterMatch =
    html.match(/<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i) ||
    html.match(/<div\b[^>]*class=["'][^"']*gmr-movie-data[^"']*["'][\s\S]{0,1200}?<img\b[^>]*\bsrc=["']([^"']+)["']/i);
  const poster = absoluteWithBase(posterMatch ? posterMatch[1] : "", MIRROR_BASE);
  const contentMatch = html.match(
    /<div\b[^>]*class=["'][^"']*entry-content[^"']*["'][^>]*>([\s\S]*?)<div\b[^>]*class=["'][^"']*content-moviedata/i
  );
  const synopsisLines = contentMatch ? paragraphs(contentMatch[1]) : [];

  let seriesSlug = "";
  const seriesMatch =
    html.match(/<a\b[^>]*class=["'][^"']*gmr-all-serie[^"']*["'][^>]*href=["']([^"']+)["']/i) ||
    html.match(/<a\b[^>]*href=["']([^"']*\/tv\/[^"']+)["'][^>]*class=["'][^"']*gmr-all-serie/i);
  if (seriesMatch) {
    const segs = pathSegments(absoluteWithBase(seriesMatch[1], MIRROR_BASE));
    const idx = segs.findIndex((seg) => seg.toLowerCase() === "tv");
    if (idx >= 0 && segs[idx + 1]) seriesSlug = decodePart(segs[idx + 1]);
  }

  const episodes = [];
  const seenEpisodes = new Set();
  const listMatch = html.match(/<div\b[^>]*class=["'][^"']*gmr-listseries[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  if (listMatch) {
    const epRe = /<a\b[^>]*href=["']([^"']*\/eps\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let epMatch;
    while ((epMatch = epRe.exec(listMatch[1]))) {
      const segs = pathSegments(absoluteWithBase(epMatch[1], MIRROR_BASE));
      const epSlug = decodePart(segs[segs.length - 1] || "");
      if (!epSlug || seenEpisodes.has(epSlug)) continue;
      seenEpisodes.add(epSlug);
      const titleAttr = epMatch[0].match(/\btitle=["']Permalink to:\s*([^"']+)["']/i);
      const label = oneLine(epMatch[2]) || (titleAttr ? decodeEntities(titleAttr[1]) : "");
      const numberMatch =
        label.match(/Eps\s*([\d.]+)/i) ||
        (titleAttr ? titleAttr[1].match(/Episode\s*([\d.]+)/i) : null) ||
        epSlug.match(/(?:episode|eps)[- ]?([\d.]+)/i);
      const epNo = numberMatch ? numberMatch[1] : label || "1";
      episodes.push({ title: epNo, episodeId: `e_${epSlug}` });
    }
  }
  const currentIndex = episodes.findIndex((ep) => ep.episodeId === `e_${slug}`);
  const prevEpisode = currentIndex > 0 ? episodes[currentIndex - 1] : null;
  const nextEpisode =
    currentIndex >= 0 && currentIndex < episodes.length - 1 ? episodes[currentIndex + 1] : null;

  const servers = await mirrorPlayers(html, pagePath);
  const downloads = mirrorDownloads(html);

  return {
    title,
    animeId: seriesSlug ? `s_${seriesSlug}` : "",
    poster,
    releasedOn: "",
    defaultStreamingUrl: "",
    hasPrevEpisode: Boolean(prevEpisode),
    prevEpisode,
    hasNextEpisode: Boolean(nextEpisode),
    nextEpisode,
    synopsis: { paragraphs: synopsisLines, connections: [] },
    genreList: [],
    server: { qualities: [{ title: "Default", serverList: servers }] },
    downloadUrl: {
      formats: downloads.length
        ? [{ title: "MP4", qualities: [{ title: "Default", urls: downloads }] }]
        : [],
    },
  };
}

function parseNewEpisodePayload(html, slug, detail) {
  const servers = parseNewServers(html);
  let title = detail?.title || "";
  if (!title) {
    const titleMatch =
      html.match(/<h1\b[^>]*class=["'][^"']*entry-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i) ||
      html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
    title = cleanFilmTitle(titleMatch ? titleMatch[1] : "") || slug.replace(/-/g, " ");
  }
  const posterMatch =
    html.match(/<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i) ||
    html.match(/<meta\s+content=["']([^"']+)["']\s+property=["']og:image["']/i);
  const poster = absoluteWithBase(posterMatch ? posterMatch[1] : "", SERIES_BASE);
  const descMatch =
    html.match(/<div\b[^>]*class=["'][^"']*synopsis[^"']*["'][^>]*>([\s\S]*?)<\/div>/i) ||
    html.match(/<meta\s+property=["']og:description["']\s+content=["']([^"']+)["']/i);
  const synopsisLines = descMatch ? paragraphs(descMatch[1]) : [];

  return {
    title,
    animeId: detail?.filmKind === "series" ? `s_${slug}` : `m_${slug}`,
    poster,
    releasedOn: "",
    defaultStreamingUrl: "",
    hasPrevEpisode: false,
    prevEpisode: null,
    hasNextEpisode: false,
    nextEpisode: null,
    synopsis: { paragraphs: synopsisLines, connections: [] },
    genreList: detail?.genreList || [],
    server: { qualities: [{ title: "Default", serverList: servers }] },
    downloadUrl: { formats: [] },
  };
}

/* ---------- Search ---------- */

async function findMirrorSlug(kind, slug) {
  const query = String(slug || "")
    .replace(/-(?:19|20)\d{2}$/i, "")
    .replace(/-/g, " ")
    .trim();
  if (!query) return "";
  try {
    const html = await fetchHtml(MIRROR_BASE, `/?s=${encodeURIComponent(query)}`, { prefix: "m" });
    const cards = parseMirrorCards(html).filter((item) =>
      kind === "series" ? item.id.startsWith("s_") : item.id.startsWith("m_")
    );
    if (!cards.length) return "";
    const tokens = query.toLowerCase().split(/\s+/).filter((token) => token.length > 1);
    const scored = cards
      .map((card) => {
        const title = String(card.title || "").toLowerCase();
        let score = 0;
        for (const token of tokens) {
          if (title.includes(token)) score += 2;
          else score -= 1;
        }
        return { slug: card.slug, score };
      })
      .sort((a, b) => b.score - a.score);
    return scored[0] && scored[0].score > 0 ? scored[0].slug : "";
  } catch {
    return "";
  }
}

async function filmSearch(query) {
  const q = String(query || "").trim();
  if (!q) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    if (Date.now() < newBlockedUntil) throw new Error("Sumber utama sedang tidak tersedia");
    const response = await fetch(`${SEARCH_BASE}?s=${encodeURIComponent(q)}&page=1`, {
      headers: {
        "user-agent": USER_AGENT,
        accept: "application/json",
        referer: `${MOVIE_BASE}/`,
        origin: MOVIE_BASE,
      },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    const rows = Array.isArray(payload?.data) ? payload.data : [];
    const items = rows
      .map((row) => {
        const isSeries = String(row.type || "").toLowerCase() === "series";
        const slug = String(row.slug || "").trim().replace(/^\/+/, "");
        if (!slug) return null;
        const type = isSeries ? "Series" : "Movie";
        const poster = row.poster
          ? /^https?:\/\//i.test(String(row.poster))
            ? String(row.poster)
            : `${POSTER_BASE}${String(row.poster).replace(/^\/+/, "")}`
          : "";
        const title = cleanFilmTitle(
          String(row.title || slug)
            .replace(/\s*-\s*Series\s*$/i, "")
            .replace(/\s+-\s+Series\s*$/i, "")
        );
        const id = `${isSeries ? "s" : "m"}_${slug}`;
        const item = {
          id,
          animeId: id,
          slug,
          title,
          poster,
          type,
          status: isSeries ? (Number(row.is_complete) ? "Completed" : "Ongoing") : "Completed",
        };
        if (row.rating) item.score = String(row.rating);
        if (row.year) item.year = String(row.year);
        if (row.episode && isSeries) item.episodes = String(row.episode);
        if (row.quality) item.quality = String(row.quality);
        return item;
      })
      .filter(Boolean);
    if (items.length) return items;
  } catch {
    // lanjut ke pencarian cermin
  } finally {
    clearTimeout(timer);
  }

  try {
    const html = await fetchHtml(MIRROR_BASE, `/?s=${encodeURIComponent(q)}`, { prefix: "m" });
    return parseMirrorCards(html);
  } catch {
    return [];
  }
}

/* ---------- Listing ---------- */

async function filmList(type, page, genre) {
  const p = Math.max(1, Number(page) || 1);
  const t = ["latest", "movies", "series", "drakor", "cdrama"].includes(type) ? type : "latest";
  const g = String(genre || "").trim().replace(/[^a-z0-9-]/gi, "");

  const data = await withProviders(async (provider) => {
    if (provider === "new") {
      const pagePath = p <= 1 ? "" : `/page/${p}`;
      if (t === "movies") {
        const html = await fetchHtml(MOVIE_BASE, `/latest${pagePath}`, { prefix: "n" });
        return { items: parseNewCards(html, "movie", MOVIE_BASE), hasNext: hasNextNew(html, p, "movie") };
      }
      if (t === "series") {
        const html = await fetchHtml(SERIES_BASE, `/latest${pagePath}`, { prefix: "n" });
        return { items: parseNewCards(html, "series", SERIES_BASE), hasNext: hasNextNew(html, p, "series") };
      }
      if (t === "latest" || g) {
        const path = g ? `/genre/${encodeURIComponent(g)}${pagePath}` : `/latest${pagePath}`;
        const [movieRes, seriesRes] = await Promise.allSettled([
          fetchHtml(MOVIE_BASE, path, { prefix: "n" }),
          fetchHtml(SERIES_BASE, path, { prefix: "n" }),
        ]);
        if (movieRes.status === "rejected" && seriesRes.status === "rejected") {
          throw movieRes.reason;
        }
        const items = [];
        let hasNext = false;
        if (movieRes.status === "fulfilled") {
          items.push(...parseNewCards(movieRes.value, "movie", MOVIE_BASE));
          hasNext = hasNext || hasNextNew(movieRes.value, p, "movie");
        }
        if (seriesRes.status === "fulfilled") {
          items.push(...parseNewCards(seriesRes.value, "series", SERIES_BASE));
          hasNext = hasNext || hasNextNew(seriesRes.value, p, "series");
        }
        return { items, hasNext };
      }
      const country = t === "drakor" ? "south-korea" : "china";
      const fallbackGenre = t === "drakor" ? "drama-korea" : "c-drama";
      let html = "";
      try {
        html = await fetchHtml(SERIES_BASE, `/country/${country}${pagePath}`, { prefix: "n" });
      } catch {
        html = await fetchHtml(SERIES_BASE, `/genre/${fallbackGenre}${pagePath}`, { prefix: "n" });
      }
      return { items: parseNewCards(html, "series", SERIES_BASE), hasNext: hasNextNew(html, p, "series") };
    }

    let mirrorPath = "/";
    if (t === "movies") mirrorPath = p <= 1 ? "/" : `/page/${p}/`;
    else if (t === "series") mirrorPath = p <= 1 ? "/tv/" : `/tv/page/${p}/`;
    else if (t === "drakor") {
      mirrorPath = p <= 1 ? "/genre/drama-korea/" : `/genre/drama-korea/page/${p}/`;
    } else if (t === "cdrama") {
      mirrorPath = p <= 1 ? "/genre/c-drama/" : `/genre/c-drama/page/${p}/`;
    } else if (g) {
      mirrorPath = p <= 1 ? `/genre/${encodeURIComponent(g)}/` : `/genre/${encodeURIComponent(g)}/page/${p}/`;
    } else {
      mirrorPath = p <= 1 ? "/" : `/page/${p}/`;
    }
    const html = await fetchHtml(MIRROR_BASE, mirrorPath, { prefix: "m" });
    let items = parseMirrorCards(html);
    if (t === "movies") items = items.filter((item) => item.id.startsWith("m_"));
    if (["series", "drakor", "cdrama"].includes(t)) {
      items = items.filter((item) => item.id.startsWith("s_"));
    }
    return { items, hasNext: hasNextMirror(html) };
  });

  return {
    page: p,
    type: t,
    animeList: data.items,
    hasNext: Boolean(data.hasNext),
  };
}

/* ---------- Remote player resolver ---------- */

async function resolveVideoPlayer(playerUrl) {
  let parsed;
  try {
    parsed = new URL(playerUrl);
  } catch {
    return "";
  }
  if (parsed.hostname.replace(/^www\./i, "").toLowerCase() !== VIDEO_API_HOST) return "";
  const segments = parsed.pathname.split("/").filter(Boolean);
  const marker = segments.findIndex((seg) => /^iframe\d*$|^mobile$|^player$/i.test(seg));
  if (marker < 0 || !segments[marker + 1] || !segments[marker + 2]) return "";
  const host = decodePart(segments[marker + 1]);
  const id = decodePart(segments[marker + 2]);
  const origin = parsed.origin;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const response = await fetch(`${origin}/api.php`, {
      method: "POST",
      headers: {
        "user-agent": USER_AGENT,
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
        referer: playerUrl,
        origin,
        "x-requested-with": "XMLHttpRequest",
      },
      body: new URLSearchParams({ host, id }).toString(),
      signal: controller.signal,
    });
    if (!response.ok) return "";
    const text = await response.text();
    const payload = JSON.parse(text);
    const embed = String(payload?.embedUrl || "").replace(/\\\//g, "/");
    return /^https?:\/\//i.test(embed) ? embed : "";
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- Public routes ---------- */

export async function routeFilm(parts, params) {
  const first = parts[0];
  if (first === "home") {
    const results = await Promise.allSettled([
      filmList("latest", 1),
      filmList("movies", 1),
      filmList("series", 1),
      filmList("drakor", 1),
    ]);
    if (results[0].status === "rejected" && results[1].status === "rejected") {
      throw results[0].reason;
    }
    return {
      latest: { animeList: results[0].status === "fulfilled" ? results[0].value.animeList : [] },
      movies: { animeList: results[1].status === "fulfilled" ? results[1].value.animeList : [] },
      series: { animeList: results[2].status === "fulfilled" ? results[2].value.animeList : [] },
      drakor: { animeList: results[3].status === "fulfilled" ? results[3].value.animeList : [] },
    };
  }
  if (first === "list") {
    return filmList(
      String(params.get("type") || "latest"),
      params.get("page") || 1,
      params.get("genre") || ""
    );
  }
  if (first === "search") {
    return { animeList: await filmSearch(params.get("q") || "") };
  }
  if (first === "genres") {
    if (parts.length === 2) {
      const slug = decodePart(parts[1]);
      return { animeList: (await filmList("latest", 1, slug)).animeList };
    }
    try {
      const html = await fetchHtml(MIRROR_BASE, "/genre/drama/", { prefix: "m" });
      const genres = [];
      const seen = new Set();
      const re = /<a\b[^>]*href=["'][^"']*\/genre\/([^/"']+)\/?"[^>]*>([\s\S]*?)<\/a>/gi;
      let match;
      while ((match = re.exec(html))) {
        const genreId = decodePart(match[1]);
        if (!genreId || seen.has(genreId)) continue;
        seen.add(genreId);
        genres.push({ title: oneLine(match[2]), genreId });
      }
      return { genreList: genres };
    } catch {
      return { genreList: [] };
    }
  }
  if (first === "detail" && parts.length === 2) {
    const id = decodePart(parts[1]);
    const match = id.match(/^([ms])_([A-Za-z0-9._-]+)$/i);
    if (!match) {
      const error = new Error("Film tidak ditemukan.");
      error.statusCode = 404;
      throw error;
    }
    const kind = match[1].toLowerCase() === "s" ? "series" : "movie";
    const slug = match[2];
    return withProviders(async (provider) => {
      if (provider === "new") {
        if (kind === "movie") {
          const html = await fetchHtml(MOVIE_BASE, `/${encodeURIComponent(slug)}`, { prefix: "n" });
          return parseNewDetail(html, slug, "movie", MOVIE_BASE);
        }
        const html = await fetchHtml(SERIES_BASE, `/${encodeURIComponent(slug)}`, { prefix: "n" });
        return parseNewDetail(html, slug, "series", SERIES_BASE);
      }
      if (kind === "movie") {
        try {
          const html = await fetchHtml(MIRROR_BASE, `/${encodeURIComponent(slug)}/`, { prefix: "m" });
          return parseMirrorDetail(html, slug, "movie");
        } catch (err) {
          const found = await findMirrorSlug("movie", slug);
          if (!found || found === slug) throw err;
          const html = await fetchHtml(MIRROR_BASE, `/${encodeURIComponent(found)}/`, { prefix: "m" });
          return parseMirrorDetail(html, found, "movie");
        }
      }
      try {
        const html = await fetchHtml(MIRROR_BASE, `/tv/${encodeURIComponent(slug)}/`, { prefix: "m" });
        return parseMirrorDetail(html, slug, "series");
      } catch (err) {
        const found = await findMirrorSlug("series", slug);
        if (!found || found === slug) throw err;
        const html = await fetchHtml(MIRROR_BASE, `/tv/${encodeURIComponent(found)}/`, { prefix: "m" });
        return parseMirrorDetail(html, found, "series");
      }
    });
  }
  if (first === "episode" && parts.length === 2) {
    const id = decodePart(parts[1]);
    const match = id.match(/^([me])_([A-Za-z0-9._-]+)$/i);
    if (!match) {
      const error = new Error("Episode tidak ditemukan.");
      error.statusCode = 404;
      throw error;
    }
    const kind = match[1].toLowerCase();
    const slug = match[2];
    return withProviders(async (provider) => {
      if (provider === "new") {
        if (kind === "m") {
          const html = await fetchHtml(MOVIE_BASE, `/${encodeURIComponent(slug)}`, { prefix: "n" });
          const detail = parseNewDetail(html, slug, "movie", MOVIE_BASE);
          return parseNewEpisodePayload(html, slug, detail);
        }
        const html = await fetchHtml(SERIES_BASE, `/${encodeURIComponent(slug)}`, { prefix: "n" });
        const detail = {
          title: "",
          filmKind: "series",
          genreList: [],
        };
        const payload = parseNewEpisodePayload(html, slug, detail);
        payload.animeId = "";
        return payload;
      }
      if (kind === "m") {
        let activeSlug = slug;
        let pagePath = `/${encodeURIComponent(activeSlug)}/`;
        let html;
        try {
          html = await fetchHtml(MIRROR_BASE, pagePath, { prefix: "m" });
        } catch (err) {
          const found = await findMirrorSlug("movie", slug);
          if (!found || found === slug) throw err;
          activeSlug = found;
          pagePath = `/${encodeURIComponent(activeSlug)}/`;
          html = await fetchHtml(MIRROR_BASE, pagePath, { prefix: "m" });
        }
        const detail = parseMirrorDetail(html, activeSlug, "movie");
        const servers = await mirrorPlayers(html, pagePath);
        const downloads = mirrorDownloads(html);
        return {
          title: detail.title,
          animeId: `m_${activeSlug}`,
          poster: detail.poster,
          releasedOn: detail.aired || "",
          defaultStreamingUrl: "",
          hasPrevEpisode: false,
          prevEpisode: null,
          hasNextEpisode: false,
          nextEpisode: null,
          synopsis: detail.synopsis,
          genreList: detail.genreList,
          server: { qualities: [{ title: "Default", serverList: servers }] },
          downloadUrl: {
            formats: downloads.length
              ? [{ title: "MP4", qualities: [{ title: "Default", urls: downloads }] }]
              : [],
          },
        };
      }
      return fetchMirrorEpisodePayload(slug);
    });
  }
  if (first === "server" && parts.length === 2) {
    let payload = null;
    try {
      payload = JSON.parse(Buffer.from(decodePart(parts[1]), "base64url").toString("utf8"));
    } catch {
      payload = null;
    }
    return resolveFilmServer(payload);
  }
  return null;
}

export async function resolveFilmServer(payload) {
  if (!payload || typeof payload !== "object" || payload.f !== "fl") {
    const error = new Error("Server tidak ditemukan.");
    error.statusCode = 404;
    throw error;
  }
  if (payload.k === "direct" && typeof payload.u === "string" && /^https?:\/\//i.test(payload.u)) {
    if (payload.m === "media") {
      const token = Buffer.from(payload.u, "utf8").toString("base64url");
      return { url: `/api/media?u=${token}` };
    }
    return { url: payload.u };
  }
  if (payload.k === "new" && typeof payload.u === "string" && /^https?:\/\//i.test(payload.u)) {
    const embed = await resolveVideoPlayer(payload.u);
    return { url: embed || payload.u };
  }
  const error = new Error("Server tidak ditemukan.");
  error.statusCode = 404;
  throw error;
}

export function isFilmPayload(payload) {
  return Boolean(payload && typeof payload === "object" && payload.f === "fl");
}
