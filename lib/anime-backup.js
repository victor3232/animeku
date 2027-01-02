// Sumber cadangan anime. Berjalan di server; klien hanya melihat ID netral.

import {
  extractCanonicalOrigin,
  fetchDiscoveryResource,
  normalizeDiscoveryBase,
  originFromUrl,
} from "./discovery.js";

const BASE = Buffer.from("aHR0cHM6Ly9hbm9ib3kub3IuYXQ=", "base64").toString("utf8");
const ID_PREFIX = "x:";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const CACHE_TTL = 120000;
const CACHE_LIMIT = 80;
const DISCOVERY_TTL = 6 * 60 * 60 * 1000;
const DISCOVERY_RETRY_TTL = 10 * 60 * 1000;
const cache = new Map();
const DEFAULT_CONTEXT = { base: BASE, origin: originFromUrl(BASE, BASE) };
let backupContext = null;
let backupContextExpires = 0;
let backupDiscoveryAt = 0;
let backupDiscoveryPromise = null;

function currentContext() {
  if (backupContext && backupContextExpires > Date.now()) return backupContext;
  return backupContext || DEFAULT_CONTEXT;
}

async function discoverContext() {
  const page = await fetchDiscoveryResource(`${BASE}/`, 4500);
  const finalOrigin = page.origin || DEFAULT_CONTEXT.origin;
  const origin = page.ok ? extractCanonicalOrigin(page.text, finalOrigin) : finalOrigin;
  const base = normalizeDiscoveryBase(origin, BASE);
  if (!base) throw new Error("Alamat sumber tidak ditemukan.");
  return { base, origin };
}

async function resolveContext(force = false) {
  if (!force && backupContext && backupContextExpires > Date.now()) return backupContext;
  if (backupContext && Date.now() - backupDiscoveryAt < 2 * 60 * 1000) return backupContext;
  if (backupDiscoveryPromise) return backupDiscoveryPromise;
  backupDiscoveryPromise = (async () => {
    try {
      const found = await discoverContext();
      backupContext = found;
      backupContextExpires = Date.now() + DISCOVERY_TTL;
      return found;
    } catch {
      if (!backupContext) backupContext = DEFAULT_CONTEXT;
      backupContextExpires = Date.now() + DISCOVERY_RETRY_TTL;
      return backupContext;
    } finally {
      backupDiscoveryAt = Date.now();
      backupDiscoveryPromise = null;
    }
  })();
  return backupDiscoveryPromise;
}

function cacheSet(key, promise) {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
  cache.set(key, { expires: Date.now() + CACHE_TTL, promise });
}

async function fetchHtml(pathname, options = {}) {
  const context = currentContext();
  const key = `${context.base}:${pathname}`;
  const cached = cache.get(key);
  if (!options.fresh && cached && cached.expires > Date.now()) return cached.promise;

  const promise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    let response;
    try {
      response = await fetch(`${context.base}${pathname}`, {
        headers: {
          "user-agent": USER_AGENT,
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "accept-language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
          referer: `${context.origin}/`,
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
    return response.text();
  })();

  cacheSet(key, promise);
  try {
    return await promise;
  } catch (err) {
    const current = cache.get(key);
    if (current && current.promise === promise) cache.delete(key);
    if (!options.retried) {
      const discovered = await resolveContext(true).catch(() => null);
      if (discovered && (discovered.base !== context.base || discovered.origin !== context.origin)) {
        return fetchHtml(pathname, { ...options, fresh: true, retried: true });
      }
    }
    throw err;
  }
}

/* ---------- HTML helpers ---------- */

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
  const lines = htmlToLines(html);
  if (!lines.length) return [];
  return lines;
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function pathOf(href) {
  const raw = decodeEntities(String(href ?? "").trim());
  if (!raw) return "";
  try {
    if (/^https?:\/\//i.test(raw)) return new URL(raw).pathname;
    if (raw.startsWith("//")) return new URL(`https:${raw}`).pathname;
    return raw.split(/[?#]/)[0];
  } catch {
    return raw.split(/[?#]/)[0];
  }
}

function absoluteUrl(raw) {
  let value = decodeEntities(String(raw ?? "").trim());
  if (!value) return "";
  if (value.startsWith("//")) value = `https:${value}`;
  if (value.startsWith("/")) value = `${currentContext().base}${value}`;
  return /^https?:\/\//i.test(value) ? value : "";
}

function animeSlugFromHref(href) {
  const match = pathOf(href).match(/\/anime\/([^/]+)\/?$/i);
  return match ? decodePart(match[1]) : "";
}

function episodeSlugFromHref(href) {
  const path = pathOf(href).replace(/\/+$/, "");
  const match = path.match(/\/([^/]+)$/);
  return match ? decodePart(match[1]) : "";
}

function hostLabel(raw) {
  try {
    const host = new URL(raw).hostname.replace(/^www\./i, "").toLowerCase();
    if (host.includes("blogger") || host.includes("blogspot")) return "Blogspot";
    if (host.includes("gofile")) return "Gofile";
    if (host.includes("mega.nz")) return "Mega";
    if (host.includes("pixeldrain")) return "Pixeldrain";
    if (host.includes("acefile")) return "Acefile";
    return host.split(".")[0].replace(/[^a-z0-9]/gi, "") || "Server";
  } catch {
    return "Server";
  }
}

function normalizeType(raw, fallback = "") {
  const value = oneLine(raw);
  if (!value) return fallback;
  const low = value.toLowerCase();
  if (/movie|film/.test(low)) return "Movie";
  if (/\bova\b/.test(low)) return "OVA";
  if (/\bona\b/.test(low)) return "ONA";
  if (/special/.test(low)) return "Special";
  if (/\btv\b|serial/.test(low)) return "TV";
  return value;
}

function normalizeStatus(raw) {
  const value = oneLine(raw);
  if (!value) return "";
  if (/selesai|tamat|completed|✓/i.test(value)) return "Completed";
  if (/sedang\s*tayang|ongoing|\braw\b|🔥/i.test(value)) return "Ongoing";
  if (/upcoming|segera/i.test(value)) return "Upcoming";
  return value;
}

function cleanTitle(value) {
  return oneLine(value)
    .replace(/^Nonton\s+/i, "")
    .replace(/\s+Sub(?:title)?\s*Indo(?:nesia)?\s*$/i, "")
    .trim();
}

/* ---------- Parsers ---------- */

function parseCards(html, opts = {}) {
  const cards = [];
  const seen = new Set();
  const re = /<div class="bsx">\s*<a\b([^>]*)>([\s\S]*?)<\/a>\s*<\/div>/gi;
  let match;
  while ((match = re.exec(html))) {
    const attrs = match[1];
    const body = match[2];
    const hrefMatch =
      attrs.match(/\bhref="([^"]+)"/i) || attrs.match(/\bhref='([^']+)'/i);
    const rawHref = decodeEntities(hrefMatch ? hrefMatch[1] : "");
    if (!rawHref) continue;

    const path = pathOf(rawHref);
    const isEpisodeCard = !/\/anime\//i.test(path);
    const slug = isEpisodeCard ? episodeSlugFromHref(rawHref) : animeSlugFromHref(rawHref);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);

    let title = "";
    const headlineMatch =
      body.match(/<h2[^>]*itemprop=["']headline["'][^>]*>([\s\S]*?)<\/h2>/i) ||
      body.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    if (headlineMatch) title = oneLine(headlineMatch[1]);
    if (!title) {
      const ttMatch = body.match(/<div class="tt"[^>]*>([\s\S]*?)<\/div>/i);
      if (ttMatch) title = oneLine(ttMatch[1]);
    }
    if (!title) {
      const attrTitle =
        attrs.match(/\btitle="([^"]*)"/i) || attrs.match(/\btitle='([^']*)'/i);
      title = decodeEntities(attrTitle ? attrTitle[1] : "").trim();
    }
    title = cleanTitle(title);
    if (!title) continue;

    const imgMatch =
      body.match(/<img[^>]+\b(?:src|data-src)="([^"]+)"/i) ||
      body.match(/<img[^>]+\b(?:src|data-src)='([^']+)'/i);
    const poster = absoluteUrl(imgMatch ? imgMatch[1] : "");

    let type = "";
    const typeMatch = body.match(/<div class="typez([^"]*)"[^>]*>([\s\S]*?)<\/div>/i);
    if (typeMatch) {
      const classValue = typeMatch[1].trim();
      const inner = oneLine(typeMatch[2]);
      type = normalizeType(classValue || inner, opts.defaultType || "");
    }
    if (!type) type = opts.defaultType || "";

    const epxMatch =
      body.match(/<span class=['"]epx([^'"]*)['"][^>]*>([\s\S]*?)<\/span>/i) ||
      body.match(/<span[^>]*class=['"][^'"]*\bepx\b[^'"]*['"][^>]*>([\s\S]*?)<\/span>/i);
    const epx = epxMatch ? oneLine(epxMatch[2] || epxMatch[1]) : "";
    let status = opts.schedule ? "" : normalizeStatus(epx);
    let estimation = "";
    let episodes = "";
    if (opts.schedule) {
      const timeMatch = epx.match(/(?:pukul\s*)?(\d{1,2}[:.]\d{2})/i);
      estimation = timeMatch ? `${timeMatch[1].replace(".", ":")} WIB` : epx;
      const sbMatch = body.match(/<span class="sb([^"]*)"[^>]*>([\s\S]*?)<\/span>/i);
      const number = oneLine(sbMatch ? sbMatch[2] : "").match(/\d+(?:\.\d+)?/);
      if (number) episodes = number[0];
    } else {
      if (!status) status = opts.defaultStatus || "";
      const epMatch = epx.match(/(?:episode|eps\.?)\s*([\d.]+)/i);
      if (epMatch) episodes = epMatch[1];
      else if (/upcoming/i.test(epx)) status = "Upcoming";
      if (!status && type === "Movie") status = "Completed";
    }

    const item = {
      title,
      poster,
      animeId: `${ID_PREFIX}${slug}`,
    };
    if (isEpisodeCard && !opts.schedule) item.episodeId = `${ID_PREFIX}${slug}`;
    if (type) item.type = type;
    if (status) item.status = status;
    if (episodes) item.episodes = episodes;
    if (estimation) item.estimation = estimation;
    cards.push(item);
  }
  return cards;
}

function parseSchedule(html) {
  const days = [];
  const blocks = html.split(/<div class="bixbox schedulepage[^"]*">/i).slice(1);
  for (const raw of blocks) {
    const titleMatch = raw.match(/<div class="releases"><h3><span>([\s\S]*?)<\/span><\/h3><\/div>/i);
    if (!titleMatch) continue;
    let day = oneLine(titleMatch[1]).replace(/^Jum.?at$/i, "Jumat");
    const clearIndex = raw.indexOf('<div class="clear"></div>');
    const block = clearIndex > 0 ? raw.slice(0, clearIndex) : raw;
    const items = parseCards(block, { schedule: true });
    if (day && items.length) days.push({ day, animeList: items });
  }
  const order = { Senin: 1, Selasa: 2, Rabu: 3, Kamis: 4, Jumat: 5, Sabtu: 6, Minggu: 7 };
  days.sort((a, b) => (order[a.day] || 99) - (order[b.day] || 99));
  return days;
}

function parseGenres(html) {
  const genres = [];
  const seen = new Set();
  const tagRe = /<input\b[^>]*name=["']genre\[\]["'][^>]*>/gi;
  let match;
  while ((match = tagRe.exec(html))) {
    const tag = match[0];
    const valueMatch = tag.match(/\bvalue=["']([^"']+)["']/i);
    if (!valueMatch) continue;
    const slug = decodePart(valueMatch[1]);
    if (!slug || seen.has(slug)) continue;
    const idMatch = tag.match(/\bid=["']([^"']+)["']/i);
    const labelRe = idMatch
      ? new RegExp(`<label[^>]*for=["']${idMatch[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*>([\\s\\S]*?)<\\/label>`, "i")
      : /<label[^>]*>([\s\S]*?)<\/label>/i;
    const after = html.slice(tagRe.lastIndex, tagRe.lastIndex + 300);
    const labelMatch = after.match(labelRe);
    const title = oneLine(labelMatch ? labelMatch[1] : slug.replace(/-/g, " "));
    if (!title) continue;
    seen.add(slug);
    genres.push({ title, genreId: `${ID_PREFIX}${slug}` });
  }
  return genres;
}

function parseFields(html) {
  const fields = {};
  const re = /<span[^>]*>\s*<b>\s*([^<:]+?)\s*:\s*<\/b>\s*([\s\S]*?)<\/span>/gi;
  let match;
  while ((match = re.exec(html))) {
    const key = oneLine(match[1]).toLowerCase();
    if (!key || key in fields) continue;
    fields[key] = oneLine(match[2]);
  }
  return fields;
}

function parseAnimePage(html, slug) {
  const titleMatch =
    html.match(/<h1[^>]*class=["'][^"']*entry-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i) ||
    html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const title = cleanTitle(titleMatch ? titleMatch[1] : "");
  if (!title) {
    const error = new Error("Anime tidak ditemukan.");
    error.statusCode = 404;
    throw error;
  }

  const altMatch = html.match(/<span class="alter">([\s\S]*?)<\/span>/i);
  const altTitle = oneLine(altMatch ? altMatch[1] : "");

  const infoStart = html.search(/<div class="info-content">/i);
  const infoBlock =
    infoStart >= 0 ? html.slice(infoStart, infoStart + 12000) : html;
  const fields = parseFields(infoBlock);

  const genreList = [];
  const seenGenres = new Set();
  const genreBlockMatch = html.match(/<div class="genxed">([\s\S]*?)<\/div>/i);
  const genreSource = genreBlockMatch ? genreBlockMatch[1] : "";
  const genreRe = /<a\b[^>]+href="[^"]*\/genres\/([^/"]+)\/?"[^>]*>([\s\S]*?)<\/a>/gi;
  let genreMatch;
  while ((genreMatch = genreRe.exec(genreSource))) {
    const genreId = decodePart(genreMatch[1]);
    if (!genreId || seenGenres.has(genreId)) continue;
    const genreTitle = oneLine(genreMatch[2]);
    if (!genreTitle) continue;
    seenGenres.add(genreId);
    genreList.push({ title: genreTitle, genreId: `${ID_PREFIX}${genreId}` });
  }

  const posterMatch =
    html.match(/<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i) ||
    html.match(/<meta\s+content=["']([^"']+)["']\s+property=["']og:image["']/i) ||
    html.match(/<div class="thumb"[^>]*>[\s\S]{0,400}?<img[^>]+\bsrc=["']([^"']+)["']/i);
  const poster = absoluteUrl(posterMatch ? posterMatch[1] : "");

  const ratingMatch = html.match(/<strong>\s*Rating\s*([\d.]+)\s*<\/strong>/i);
  const rating = ratingMatch && Number(ratingMatch[1]) > 0 ? ratingMatch[1] : "";

  let synopsisHtml = "";
  const synStart = html.indexOf('<div class="bixbox synp">');
  if (synStart >= 0) {
    const entryIndex = html.indexOf('<div class="entry-content"', synStart);
    if (entryIndex >= 0) {
      const closeIndex = html.indexOf("</div>", entryIndex);
      synopsisHtml = html.slice(entryIndex, closeIndex > entryIndex ? closeIndex : entryIndex + 12000);
    }
  }
  const synopsis = paragraphs(synopsisHtml);

  const episodeList = [];
  const seenEpisodes = new Set();
  const listMatch = html.match(/<div class="eplister">[\s\S]*?<ul>([\s\S]*?)<\/ul>/i);
  if (listMatch) {
    const itemRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
    let itemMatch;
    while ((itemMatch = itemRe.exec(listMatch[1]))) {
      const body = itemMatch[1];
      const hrefMatch = body.match(/<a\b[^>]+href=["']([^"']+)["']/i);
      if (!hrefMatch) continue;
      const episodeSlug = episodeSlugFromHref(hrefMatch[1]);
      if (!episodeSlug || seenEpisodes.has(episodeSlug)) continue;
      seenEpisodes.add(episodeSlug);
      const numMatch = body.match(/<div class="epl-num">([\s\S]*?)<\/div>/i);
      const titleMatch = body.match(/<div class="epl-title">([\s\S]*?)<\/div>/i);
      const rawNum = oneLine(numMatch ? numMatch[1] : "");
      const fallbackMatch = oneLine(titleMatch ? titleMatch[1] : "").match(/episode\s*([\d.]+)/i);
      const epTitle = rawNum || (fallbackMatch ? fallbackMatch[1] : "1");
      episodeList.push({ title: epTitle, episodeId: `${ID_PREFIX}${episodeSlug}` });
    }
  }

  const highestEpisode = episodeList.reduce((max, item) => {
    const value = Number(String(item.title).replace(",", "."));
    return Number.isFinite(value) && value > max ? value : max;
  }, 0);

  const trailerMatch =
    html.match(/class=["']trailerbutton["'][^>]*href=["']([^"']+)["']/i) ||
    html.match(/href=["']([^"']*youtube[^"']+)["'][^>]*class=["'][^"']*trailerbutton/i);

  return {
    title,
    poster,
    score: rating ? { value: rating, users: "" } : "",
    japanese: "",
    synonyms: "",
    english: altTitle,
    status: normalizeStatus(fields["status"]),
    type: normalizeType(fields["tipe"], ""),
    source: "",
    duration: fields["durasi"] || "",
    episodes: highestEpisode ? String(highestEpisode) : episodeList.length || "",
    season: fields["musim"] || "",
    studios: fields["studio"] || "",
    producers: fields["produser"] || "",
    aired: fields["rilis"] || "",
    trailer: absoluteUrl(trailerMatch ? trailerMatch[1] : ""),
    synopsis: { paragraphs: synopsis, connections: [] },
    genreList,
    batchList: [],
    episodeList,
  };
}

function findRelLink(block, rel) {
  const re = /<a\b[^>]*>/gi;
  let match;
  while ((match = re.exec(block))) {
    const tag = match[0];
    if (!new RegExp(`\\brel=["']${rel}["']`, "i").test(tag)) continue;
    const hrefMatch = tag.match(/\bhref=["']([^"']+)["']/i);
    if (hrefMatch) return decodeEntities(hrefMatch[1]);
  }
  return "";
}

function collectMirrors(html, episodeSlug) {
  const mirrors = [];
  const seen = new Set();
  const selectMatch = html.match(
    /<select[^>]*class=["'][^"']*\bmirror\b[^"']*["'][^>]*>([\s\S]*?)<\/select>/i
  );
  const decodePayload = (encoded) => {
    try {
      return Buffer.from(encoded.replace(/\s+/g, "+"), "base64").toString("utf8");
    } catch {
      return "";
    }
  };
  const extractSrc = (markup) => {
    const match =
      markup.match(/<(?:iframe|source)\b[^>]*\bsrc=["']([^"']+)["']/i) ||
      markup.match(/\bsrc=["']([^"']+)["']/i);
    return absoluteUrl(match ? match[1] : "");
  };
  const addMirror = (url, label) => {
    const streamUrl = absoluteUrl(url);
    if (!streamUrl || seen.has(streamUrl)) return;
    seen.add(streamUrl);
    const rawLabel = oneLine(label || "");
    let quality = rawLabel.replace(/\s*\[\d+\]\s*$/, "").trim();
    if (!quality || /^video(?:\s*\d+)?$/i.test(quality)) quality = "Default";
    mirrors.push({
      index: mirrors.length,
      quality,
      host: hostLabel(streamUrl),
      streamUrl,
      serverId: Buffer.from(
        JSON.stringify({ e: `${ID_PREFIX}${episodeSlug}`, i: mirrors.length }),
        "utf8"
      ).toString("base64url"),
    });
  };

  if (selectMatch) {
    const optionRe = /<option[^>]*\bvalue=["']([^"']+)["'][^>]*>([\s\S]*?)<\/option>/gi;
    let optionMatch;
    while ((optionMatch = optionRe.exec(selectMatch[1]))) {
      const encoded = decodeEntities(optionMatch[1]).trim();
      if (!encoded || encoded.length < 16) continue;
      const decoded = decodePayload(encoded);
      if (!/<(?:iframe|video|source)\b/i.test(decoded)) continue;
      const src = extractSrc(decoded);
      if (!src) continue;
      addMirror(src, optionMatch[2]);
    }
  }

  const pMatch = html.match(
    /id=["']pembed["'][\s\S]{0,400}?<iframe\b[^>]*\bsrc=["']([^"']+)["']/i
  );
  const defaultSrc = absoluteUrl(pMatch ? pMatch[1] : "");
  if (defaultSrc && !seen.has(defaultSrc)) {
    mirrors.unshift({
      index: 0,
      quality: "Default",
      host: hostLabel(defaultSrc),
      streamUrl: defaultSrc,
      serverId: "",
    });
    mirrors.forEach((mirror, index) => {
      mirror.index = index;
      mirror.serverId = Buffer.from(
        JSON.stringify({ e: `${ID_PREFIX}${episodeSlug}`, i: index }),
        "utf8"
      ).toString("base64url");
    });
  }
  return mirrors;
}

function parseEpisodePage(html, episodeSlug) {
  const lmIndex = html.indexOf('<div class="lm">');
  const lmBlock = lmIndex >= 0 ? html.slice(lmIndex, lmIndex + 5000) : html;
  const titleMatch = lmBlock.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const title = cleanTitle(titleMatch ? titleMatch[1] : "");
  if (!title) {
    const error = new Error("Episode tidak ditemukan.");
    error.statusCode = 404;
    throw error;
  }

  let animeId = "";
  const animeLinkMatch =
    lmBlock.match(/<a\b[^>]+href=["']([^"']*\/anime\/[^"']+)["']/i) ||
    html.match(/<a\b[^>]+href=["']([^"']*\/anime\/[^"']+)["'][^>]*aria-label=["']Semua Episode["']/i);
  if (animeLinkMatch) animeId = animeSlugFromHref(animeLinkMatch[1]);

  const posterMatch =
    html.match(/<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i) ||
    html.match(/<meta\s+content=["']([^"']+)["']\s+property=["']og:image["']/i) ||
    html.match(/<div class="single-info[\s\S]{0,1200}?<img[^>]+\bsrc=["']([^"']+)["']/i);
  const poster = absoluteUrl(posterMatch ? posterMatch[1] : "");

  const mirrors = collectMirrors(html, episodeSlug);
  const defaultMirror = mirrors.find((mirror) => mirror.quality === "Default") || mirrors[0];
  const defaultStreamingUrl = defaultMirror ? defaultMirror.streamUrl : "";

  const qualities = [];
  const qualityMap = new Map();
  const hostCounts = new Map();
  for (const mirror of mirrors) {
    if (!qualityMap.has(mirror.quality)) {
      const group = { title: mirror.quality, serverList: [] };
      qualityMap.set(mirror.quality, group);
      qualities.push(group);
    }
    const countKey = `${mirror.quality}|${mirror.host}`;
    const count = (hostCounts.get(countKey) || 0) + 1;
    hostCounts.set(countKey, count);
    qualityMap.get(mirror.quality).serverList.push({
      title: count > 1 ? `${mirror.host} ${count}` : mirror.host,
      serverId: mirror.serverId,
    });
  }

  const downloads = [];
  const downloadRe = /<a\b[^>]+href=["']([^"']+)["'][^>]*aria-label=["']Download["']/gi;
  let downloadMatch;
  while ((downloadMatch = downloadRe.exec(html))) {
    const url = absoluteUrl(downloadMatch[1]);
    if (!url || downloads.some((item) => item.url === url)) continue;
    downloads.push({ title: hostLabel(url), url });
  }

  const navIndex = html.indexOf('<div class="naveps');
  const navBlock = navIndex >= 0 ? html.slice(navIndex, navIndex + 3000) : "";
  const prevHref = findRelLink(navBlock, "prev");
  const nextHref = findRelLink(navBlock, "next");
  const prevSlug = prevHref ? episodeSlugFromHref(prevHref) : "";
  const nextSlug = nextHref ? episodeSlugFromHref(nextHref) : "";
  const prevEpisode = prevSlug ? { title: "Prev", episodeId: `${ID_PREFIX}${prevSlug}` } : null;
  const nextEpisode = nextSlug ? { title: "Next", episodeId: `${ID_PREFIX}${nextSlug}` } : null;

  let releasedOn = "";
  const dateMatch =
    html.match(/<time[^>]*itemprop=["']datePublished["'][^>]*>([\s\S]*?)<\/time>/i) ||
    html.match(/<meta\s+property=["']article:published_time["']\s+content=["']([^"']+)["']/i);
  if (dateMatch) {
    const rawDate = oneLine(dateMatch[1]);
    const parsed = new Date(rawDate);
    if (!Number.isNaN(parsed.getTime())) {
      try {
        releasedOn = new Intl.DateTimeFormat("id-ID", {
          day: "numeric",
          month: "long",
          year: "numeric",
          timeZone: "Asia/Jakarta",
        }).format(parsed);
      } catch {
        releasedOn = rawDate;
      }
    } else {
      releasedOn = rawDate;
    }
  }

  return {
    title,
    animeId: animeId ? `${ID_PREFIX}${animeId}` : "",
    poster,
    releasedOn,
    defaultStreamingUrl,
    hasPrevEpisode: Boolean(prevEpisode),
    prevEpisode,
    hasNextEpisode: Boolean(nextEpisode),
    nextEpisode,
    synopsis: { paragraphs: [], connections: [] },
    genreList: [],
    server: { qualities },
    downloadUrl: {
      formats: downloads.length
        ? [{ title: "MP4", qualities: [{ title: "Default", urls: downloads }] }]
        : [],
    },
  };
}

/* ---------- Lookup helpers ---------- */

function stripId(id) {
  const raw = String(id ?? "");
  return raw.startsWith(ID_PREFIX) ? raw.slice(ID_PREFIX.length) : raw;
}

function isSafeSlug(slug) {
  return Boolean(slug) && !/[\/\\]|\.\./.test(slug) && slug.length <= 200;
}

async function findAnimeByQuery(slug) {
  const query = stripId(slug)
    .replace(/^nonton-/i, "")
    .replace(/-sub(?:title)?-?indo(?:nesia)?$/i, "")
    .replace(/\bs(\d+)\b/gi, "season $1")
    .replace(/-/g, " ")
    .trim();
  if (!query) return "";
  const searchHtml = await fetchHtml(`/?s=${encodeURIComponent(query)}&post_type=anime`);
  const cards = parseCards(searchHtml);
  if (!cards.length) return "";
  const targetSlug = stripId(slug);
  const exact = cards.find((card) => stripId(card.animeId) === targetSlug);
  if (exact) return stripId(exact.animeId);
  const normalized = query.toLowerCase();
  const scored = cards
    .map((card) => {
      const title = card.title.toLowerCase();
      let score = 0;
      if (title === normalized) score += 10;
      if (title.includes(normalized)) score += 5;
      const tokens = normalized.split(/\s+/).filter((token) => token.length > 2);
      for (const token of tokens) {
        if (title.includes(token)) score += 2;
        else score -= 1;
      }
      return { slug: stripId(card.animeId), score };
    })
    .sort((a, b) => b.score - a.score);
  return scored[0]?.slug || "";
}

async function loadAnime(slug) {
  const clean = stripId(slug);
  if (!isSafeSlug(clean)) {
    const error = new Error("Anime tidak ditemukan.");
    error.statusCode = 404;
    throw error;
  }
  let target = clean;
  let html;
  let firstError = null;
  try {
    html = await fetchHtml(`/anime/${encodeURIComponent(target)}/`);
  } catch (err) {
    firstError = err;
    const found = await findAnimeByQuery(clean).catch(() => "");
    if (!found) throw firstError;
    target = found;
    html = await fetchHtml(`/anime/${encodeURIComponent(target)}/`);
  }
  return parseAnimePage(html, target);
}

async function loadEpisode(slug) {
  const clean = stripId(slug);
  if (!isSafeSlug(clean)) {
    const error = new Error("Episode tidak ditemukan.");
    error.statusCode = 404;
    throw error;
  }
  try {
    const html = await fetchHtml(`/${encodeURIComponent(clean)}/`);
    return { html, slug: clean };
  } catch (err) {
    const cleaned = clean
      .replace(/^nonton-/i, "")
      .replace(/-sub(?:title)?-?indo(?:nesia)?$/i, "");
    const match =
      cleaned.match(/^(.*?)-episode-([\d.]+)/i) ||
      cleaned.match(/^(.*?)-eps?-([\d.]+)/i);
    if (!match) throw err;
    const titleQuery = match[1].replace(/-/g, " ").trim();
    const needle = match[2];
    if (!titleQuery) throw err;
    const searchHtml = await fetchHtml(`/?s=${encodeURIComponent(titleQuery)}&post_type=anime`);
    const cards = parseCards(searchHtml).slice(0, 4);
    for (const card of cards) {
      try {
        const anime = await loadAnime(stripId(card.animeId));
        const found = anime.episodeList.find(
          (episode) => String(episode.title).replace(",", ".") === needle
        );
        if (!found) continue;
        const foundSlug = stripId(found.episodeId);
        const html = await fetchHtml(`/${encodeURIComponent(foundSlug)}/`);
        return { html, slug: foundSlug };
      } catch {
        // coba kandidat berikutnya
      }
    }
    throw err;
  }
}

/* ---------- Public routes ---------- */

export async function routeBackup(parts, params) {
  const first = parts[0];
  if (first === "home") {
    const [recentRes, movieRes, popularRes] = await Promise.allSettled([
      fetchHtml("/anime/?status=&type=&order=latest"),
      fetchHtml("/anime/?status=&type=Movie&order=update"),
      fetchHtml("/anime/?status=&type=&order=popular"),
    ]);
    if (
      recentRes.status === "rejected" &&
      movieRes.status === "rejected" &&
      popularRes.status === "rejected"
    ) {
      throw recentRes.reason;
    }
    const recent = recentRes.status === "fulfilled" ? parseCards(recentRes.value, {}) : [];
    const movies =
      movieRes.status === "fulfilled"
        ? parseCards(movieRes.value, { defaultType: "Movie", defaultStatus: "Completed" })
        : [];
    let top10 = popularRes.status === "fulfilled" ? parseCards(popularRes.value, {}) : [];
    if (!top10.length) top10 = recent;
    return {
      recent: { animeList: recent.slice(0, 12) },
      batch: { animeList: [] },
      movie: { animeList: movies.slice(0, 10) },
      top10: {
        animeList: top10.slice(0, 10).map((item, index) => ({ ...item, rank: index + 1 })),
      },
    };
  }
  if (first === "recent") {
    const html = await fetchHtml("/anime/?status=&type=&order=latest");
    return { animeList: parseCards(html, {}) };
  }
  if (first === "ongoing") {
    const html = await fetchHtml("/anime/?status=Ongoing&type=&order=update");
    return { animeList: parseCards(html, { defaultStatus: "Ongoing" }) };
  }
  if (first === "completed") {
    const html = await fetchHtml("/anime/?status=Completed&type=&order=update");
    return { animeList: parseCards(html, { defaultStatus: "Completed" }) };
  }
  if (first === "movies") {
    const html = await fetchHtml("/anime/?status=&type=Movie&order=update");
    return {
      animeList: parseCards(html, { defaultType: "Movie", defaultStatus: "Completed" }),
    };
  }
  if (first === "schedule") {
    const html = await fetchHtml("/jadwal-rilis/");
    return { days: parseSchedule(html) };
  }
  if (first === "genres") {
    if (parts.length === 1) {
      const html = await fetchHtml("/anime/");
      return { genreList: parseGenres(html) };
    }
    const rawGenreId = stripId(parts[1]);
    if (!isSafeSlug(rawGenreId)) return { animeList: [] };
    const aliases = {
      aksi: "action",
      komedi: "comedy",
      romansa: "romance",
      sekolahan: "school",
      olahraga: "sports",
      fantasi: "fantasy",
      petualangan: "adventure",
      horor: "horror",
      misteri: "mystery",
      "sains-fiksi": "sci-fi",
      "luar-angkasa": "space",
      "kehidupan-sehari-hari": "slice-of-life",
      "slice-of-life": "slice-of-life",
      medis: "medical",
      militer: "military",
      mitologi: "mythology",
      "anak-anak": "kids",
      "avant-garde": "avant-garde",
      musik: "music",
      olahraga: "sports",
      "live-action": "live-action",
      "martial-arts": "martial-arts",
      supernatural: "supernatural",
      suspense: "suspense",
      thriller: "thriller",
    };
    const genreId = aliases[rawGenreId.toLowerCase()] || rawGenreId;
    const html = await fetchHtml(
      `/anime/?genre%5B%5D=${encodeURIComponent(genreId)}&status=&type=&order=update`
    );
    return { animeList: parseCards(html, {}) };
  }
  if (first === "search") {
    const query = String(params.get("q") || "").trim();
    if (!query) return { animeList: [] };
    const html = await fetchHtml(`/?s=${encodeURIComponent(query)}&post_type=anime`);
    return { animeList: parseCards(html, {}) };
  }
  if (first === "anime" && parts.length === 2) {
    return loadAnime(parts[1]);
  }
  if (first === "episode" && parts.length === 2) {
    const { html, slug } = await loadEpisode(parts[1]);
    return parseEpisodePage(html, slug);
  }
  if (first === "server" && parts.length === 2) {
    return resolveServerToken(parts[1]);
  }
  return null;
}

export async function resolveBackupServer(payload) {
  if (
    !payload ||
    typeof payload !== "object" ||
    typeof payload.e !== "string" ||
    !Number.isInteger(Number(payload.i))
  ) {
    const error = new Error("Server tidak ditemukan.");
    error.statusCode = 404;
    throw error;
  }
  const index = Number(payload.i);
  const episodeSlug = payload.e.startsWith(ID_PREFIX) ? payload.e.slice(ID_PREFIX.length) : payload.e;
  if (!isSafeSlug(episodeSlug) || index < 0) {
    const error = new Error("Server tidak ditemukan.");
    error.statusCode = 404;
    throw error;
  }
  const { html } = await loadEpisode(episodeSlug);
  const mirrors = collectMirrors(html, episodeSlug);
  const mirror = mirrors.find((item) => item.index === index);
  if (!mirror || !mirror.streamUrl) {
    const error = new Error("Server tidak ditemukan.");
    error.statusCode = 404;
    throw error;
  }
  return { url: mirror.streamUrl };
}

function resolveServerToken(payloadOrToken) {
  if (payloadOrToken && typeof payloadOrToken === "object") {
    return resolveBackupServer(payloadOrToken);
  }
  let payload = null;
  try {
    payload = JSON.parse(Buffer.from(String(payloadOrToken || ""), "base64url").toString("utf8"));
  } catch {
    payload = null;
  }
  return resolveBackupServer(payload);
}

export function isBackupPayload(payload) {
  return Boolean(
    payload &&
      typeof payload === "object" &&
      typeof payload.e === "string" &&
      payload.e.startsWith(ID_PREFIX)
  );
}

export function stripBackupId(id) {
  return stripId(id);
}
