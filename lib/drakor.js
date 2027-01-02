// Katalog drama seri. Berjalan di server; klien memakai ID netral.

import crypto from "node:crypto";

const PROVIDER_A = Buffer.from("aHR0cHM6Ly9ub250b25kcmFrb3Iud2ViLmlk", "base64").toString("utf8");
const PROVIDER_B = Buffer.from("aHR0cDovL2RyYWtvcmlkLm15Lmlk", "base64").toString("utf8");
const PROVIDER_B_SECURE = Buffer.from("aHR0cHM6Ly9kcmFrb3JpZC5teS5pZA==", "base64").toString("utf8");
const IMAGE_HOST_B = Buffer.from("ZHVuaWEyMS5ldS5vcmc=", "base64").toString("utf8");
const PROVIDER_C = Buffer.from("aHR0cHM6Ly9oNS1hcGkuaGVoZWthbmcuY29t", "base64").toString("utf8");
const PROVIDER_C_ORIGIN = Buffer.from("aHR0cHM6Ly9oNS5sb2tsb2suY29t", "base64").toString("utf8");
const C_BLOCKED_PLAY_HOST = Buffer.from("Z2ctY2RuLXBsYXkubG9rbG9rLnR2", "base64").toString("utf8");
const C_PUBLIC_KEY =
  "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC7GW1zgx9/ssgCjoZhuCvISy5Ns9T2UgAzjJqS2uTGuCVtZsN3TE5wd4OIeiVG2TVDH2Gxlzrxd5jg7P6IiUKqsliSdZxx/ceqLDawKgvO8mJ+hJJsuIxSL7Bi6T0p+xH6ibw4orGfCFUJhGryE9hqp9qTRiHOMvgC2si1VqrgaQIDAQAB";
const C_PAGE_KEYWORDS = [
  "love",
  "the",
  "my",
  "game",
  "queen",
  "secret",
  "king",
  "family",
  "revenge",
  "destiny",
  "heart",
  "spring",
];

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const CACHE_TTL = 180000;
const CACHE_LIMIT = 120;
const PAGE_SIZE_A = 24;
const PAGE_SIZE_B = 18;
const cache = new Map();
const DISCOVERY_TTL = 6 * 60 * 60 * 1000;
const DISCOVERY_RETRY_TTL = 10 * 60 * 1000;
const DEFAULT_A_CONTEXT = { base: `${PROVIDER_A}/api`, origin: PROVIDER_A };
const DEFAULT_C_CONTEXT = { base: PROVIDER_C, origin: PROVIDER_C_ORIGIN };
let aContext = null;
let aContextExpires = 0;
let aDiscoveryAt = 0;
let aDiscoveryPromise = null;
let cContext = null;
let cContextExpires = 0;
let cDiscoveryAt = 0;
let cDiscoveryPromise = null;
let bContext = null;
let bContextExpires = 0;
let bDiscoveryPromise = null;

function cacheSet(key, promise, ttl = CACHE_TTL) {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
  cache.set(key, { expires: Date.now() + ttl, promise });
}

async function fetchText(url, options = {}) {
  const key = `${options.prefix || "d"}:${url}`;
  const cached = cache.get(key);
  if (!options.fresh && cached && cached.expires > Date.now()) return cached.promise;

  const promise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeout || 10000);
    let response;
    try {
      response = await fetch(url, {
        headers: {
          "user-agent": USER_AGENT,
          accept: options.accept || "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "accept-language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
          referer: options.referer || `${new URL(url).origin}/`,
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
    return { text: await response.text(), headers: response.headers };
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

async function fetchJson(url, options = {}) {
  const result = await fetchText(url, {
    ...options,
    accept: "application/json, text/plain, */*",
  });
  try {
    return { data: JSON.parse(result.text), headers: result.headers };
  } catch {
    const error = new Error("Respon sumber tidak valid.");
    error.statusCode = 502;
    throw error;
  }
}

function isPrivateDiscoveryHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost") || host === "0.0.0.0" || host === "[::1]" || host === "::1") return true;
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  return false;
}

function normalizeDiscoveryBase(raw, origin) {
  try {
    const value = String(raw || "").trim();
    if (!value) return "";
    const url = new URL(value, origin ? `${origin}/` : undefined);
    if (!/^https?:$/.test(url.protocol)) return "";
    if (isPrivateDiscoveryHost(url.hostname)) return "";
    url.hash = "";
    url.search = "";
    const path = url.pathname.replace(/\/+$/, "");
    return `${url.origin}${path}`;
  } catch {
    return "";
  }
}

async function fetchDiscoveryResource(url, timeout = 6500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, {
      headers: {
        "user-agent": USER_AGENT,
        accept: "text/html,application/javascript,text/javascript,*/*;q=0.8",
      },
      redirect: "follow",
      signal: controller.signal,
    });
    if (!response.ok) {
      const error = new Error(`Halaman sumber merespons HTTP ${response.status}.`);
      error.statusCode = response.status;
      throw error;
    }
    const text = await response.text();
    const finalUrl = response.url || url;
    let origin = "";
    try {
      origin = new URL(finalUrl).origin;
    } catch {
      origin = "";
    }
    return { text, url: finalUrl, origin };
  } finally {
    clearTimeout(timer);
  }
}

function discoveryScriptUrls(html, origin) {
  const rows = [];
  const seen = new Set();
  for (const match of String(html || "").matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)) {
    try {
      const url = new URL(match[1], `${origin}/`);
      if (!/^https?:$/.test(url.protocol)) continue;
      const host = url.hostname.toLowerCase();
      if (host.includes("googletagmanager") || host.includes("google-analytics") || host.includes("cloudflareinsights")) continue;
      if (host === "telegram.org" || host.endsWith(".telegram.org")) continue;
      const value = url.toString();
      if (seen.has(value)) continue;
      seen.add(value);
      rows.push(value);
      if (rows.length >= 4) break;
    } catch {
      // abaikan URL skrip yang tidak valid
    }
  }
  return rows;
}

function findDiscoveryBase(text, patterns, origin) {
  for (const pattern of patterns) {
    const match = String(text || "").match(pattern);
    if (!match || !match[1]) continue;
    const base = normalizeDiscoveryBase(match[1], origin);
    if (base) return base;
  }
  return "";
}

const A_BASE_PATTERNS = [
  /(?:window\.)?API_BASE\s*=\s*["'`]([^"'`]+)["'`]/i,
  /["']?API_BASE["']?\s*[:=]\s*["'`]([^"'`]+)["'`]/i,
  /(?:apiBase|api_base)\s*[:=]\s*["'`]([^"'`]+)["'`]/i,
];
const C_BASE_PATTERNS = [
  /BASE_URL\s*[:=]\s*["'`]([^"'`]+)["'`]/i,
  /["']BASE_URL["']\s*:\s*["'`]([^"'`]+)["'`]/i,
];

async function discoverA() {
  const page = await fetchDiscoveryResource(`${PROVIDER_A}/`, 4500);
  const origin = page.origin || PROVIDER_A;
  let base = findDiscoveryBase(page.text, A_BASE_PATTERNS, origin);
  if (!base) {
    const scripts = discoveryScriptUrls(page.text, origin);
    const results = await Promise.allSettled(
      scripts.map((script) => fetchDiscoveryResource(script, 3500).catch(() => null))
    );
    for (const result of results) {
      if (result.status !== "fulfilled" || !result.value) continue;
      base = findDiscoveryBase(result.value.text, A_BASE_PATTERNS, origin);
      if (base) break;
    }
  }
  if (!base) base = normalizeDiscoveryBase("/api", origin);
  if (!base) throw new Error("Alamat API tidak ditemukan.");
  return { base, origin };
}

async function discoverC() {
  const page = await fetchDiscoveryResource(`${PROVIDER_C_ORIGIN}/`, 4500);
  const origin = page.origin || PROVIDER_C_ORIGIN;
  let base = findDiscoveryBase(page.text, C_BASE_PATTERNS, origin);
  if (!base) {
    const scripts = discoveryScriptUrls(page.text, origin);
    const results = await Promise.allSettled(
      scripts.slice(0, 2).map((script) => fetchDiscoveryResource(script, 3500).catch(() => null))
    );
    for (const result of results) {
      if (result.status !== "fulfilled" || !result.value) continue;
      base = findDiscoveryBase(result.value.text, C_BASE_PATTERNS, origin);
      if (base) break;
    }
  }
  if (!base) base = PROVIDER_C;
  return { base, origin };
}

async function discoverB() {
  const candidates = [`${PROVIDER_B_SECURE}/`, `${PROVIDER_B}/`];
  try {
    const page = await Promise.any(
      candidates.map((candidate) => fetchDiscoveryResource(candidate, 3000))
    );
    return page?.origin ? { origin: page.origin } : null;
  } catch {
    return null;
  }
}

async function resolveAContext(force = false) {
  if (!force && aContext && aContextExpires > Date.now()) return aContext;
  if (aContext && Date.now() - aDiscoveryAt < 2 * 60 * 1000) return aContext;
  if (aDiscoveryPromise) return aDiscoveryPromise;
  aDiscoveryPromise = (async () => {
    try {
      const found = await discoverA();
      aContext = found;
      aContextExpires = Date.now() + DISCOVERY_TTL;
      return found;
    } catch {
      if (!aContext) aContext = DEFAULT_A_CONTEXT;
      aContextExpires = Date.now() + DISCOVERY_RETRY_TTL;
      return aContext;
    } finally {
      aDiscoveryAt = Date.now();
      aDiscoveryPromise = null;
    }
  })();
  return aDiscoveryPromise;
}

async function resolveCContext(force = false) {
  if (!force && cContext && cContextExpires > Date.now()) return cContext;
  if (cContext && Date.now() - cDiscoveryAt < 2 * 60 * 1000) return cContext;
  if (cDiscoveryPromise) return cDiscoveryPromise;
  cDiscoveryPromise = (async () => {
    try {
      const found = await discoverC();
      cContext = found;
      cContextExpires = Date.now() + DISCOVERY_TTL;
      return found;
    } catch {
      if (!cContext) cContext = DEFAULT_C_CONTEXT;
      cContextExpires = Date.now() + DISCOVERY_RETRY_TTL;
      return cContext;
    } finally {
      cDiscoveryAt = Date.now();
      cDiscoveryPromise = null;
    }
  })();
  return cDiscoveryPromise;
}

async function resolveBContext(force = false) {
  if (!force && bContext && bContextExpires > Date.now()) return bContext;
  if (!bDiscoveryPromise) {
    bDiscoveryPromise = (async () => {
      const found = await discoverB();
      if (found) {
        bContext = found;
        bContextExpires = Date.now() + DISCOVERY_TTL;
        return found;
      }
      if (bContext) {
        bContextExpires = Date.now() + DISCOVERY_RETRY_TTL;
        return bContext;
      }
      return null;
    })().finally(() => {
      bDiscoveryPromise = null;
    });
  }
  return bDiscoveryPromise;
}

async function fetchAJson(pathname, options = {}) {
  const context = aContext && aContextExpires > Date.now() ? aContext : aContext || DEFAULT_A_CONTEXT;
  const attempt = (ctx) =>
    fetchJson(`${ctx.base}${pathname}`, {
      prefix: "a",
      ...options,
      referer: `${ctx.origin}/`,
    });
  try {
    return await attempt(context);
  } catch (err) {
    const discovered = await resolveAContext(true).catch(() => null);
    if (discovered && (discovered.base !== context.base || discovered.origin !== context.origin)) {
      return attempt(discovered);
    }
    throw err;
  }
}

function providerBBase() {
  return bContext?.origin || PROVIDER_B;
}

async function providerBText(pathname, options = {}) {
  const bases = [];
  if (bContext?.origin) bases.push([bContext.origin, "bd"]);
  for (const [base, prefix] of [
    [PROVIDER_B, "b"],
    [PROVIDER_B_SECURE, "bs"],
  ]) {
    if (!bases.some(([existing]) => existing === base)) bases.push([base, prefix]);
  }
  let lastError = null;
  for (const [base, prefix] of bases) {
    try {
      return await fetchText(`${base}${pathname}`, {
        ...options,
        prefix,
        timeout: options.timeout || (prefix === "b" ? 9000 : 6000),
      });
    } catch (err) {
      lastError = err;
    }
  }
  const discovered = await resolveBContext(true).catch(() => null);
  if (discovered?.origin && !bases.some(([base]) => base === discovered.origin)) {
    try {
      return await fetchText(`${discovered.origin}${pathname}`, {
        ...options,
        prefix: "bd",
        timeout: options.timeout || 8000,
      });
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error("Halaman sumber tidak ditemukan.");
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

function cleanTitle(value) {
  return oneLine(value)
    .replace(/^Nonton\s+(?:Drama\s+|Drakor\s+)?/i, "")
    .replace(/\s+Sub(?:title)?\s+Indo(?:nesia)?.*$/i, "")
    .replace(/\s+streaming\s+gratis$/i, "")
    .trim();
}

function seriesTitle(value) {
  return cleanTitle(value)
    .replace(/\s+(?:Episode|Eps\.?)\s*\d+.*$/i, "")
    .trim();
}

function tokenFor(payload) {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function directServer(url, label = "Streaming", useMediaProxy = true) {
  const payload = { f: "fl", k: "direct", u: url };
  if (useMediaProxy) payload.m = "media";
  return {
    title: label,
    serverId: tokenFor(payload),
  };
}

function proxiedMedia(url) {
  if (!/^https?:\/\//i.test(String(url || ""))) return "";
  return `/api/media?u=${Buffer.from(String(url), "utf8").toString("base64url")}`;
}

function baseFields() {
  return {
    japanese: "",
    synonyms: "",
    english: "",
    source: "",
    season: "",
    studios: "",
    producers: "",
    trailer: "",
    batchList: [],
    score: "",
  };
}

function episodeNoFromText(text) {
  const value = oneLine(text);
  const match =
    value.match(/Episode\s*([\d.]+)/i) ||
    value.match(/Eps(?:isode)?\s*([\d.]+)/i) ||
    value.match(/\bE(\d{1,4})\b/i) ||
    value.match(/(\d{1,4})\s*$/);
  return match ? match[1] : "";
}

/* ---------- Provider A (JSON API) ---------- */

function mapAItem(row) {
  const id = Number(row?.id);
  if (!id) return null;
  const kind = String(row.kind || "").toLowerCase() === "movie" ? "movie" : "series";
  const animeId = `${kind === "movie" ? "m" : "s"}_a_${id}`;
  const title = (kind === "movie" ? cleanTitle(row.title || "") : seriesTitle(row.title || ""));
  if (!title) return null;
  const item = {
    id: animeId,
    animeId,
    slug: String(row.slug || row.id || ""),
    title,
    poster: /^https?:\/\//i.test(String(row.posterUrl || "")) ? String(row.posterUrl) : "",
    type: kind === "movie" ? "Movie" : "Series",
    status: kind === "movie" ? "Completed" : "",
  };
  if (row.year) item.year = String(row.year);
  if (kind !== "movie" && row.episodeCount) item.episodes = String(row.episodeCount);
  if (row.tag) item.genre = String(row.tag);
  if (row.viewCount !== undefined && row.viewCount !== null && Number.isFinite(Number(row.viewCount))) {
    item.views = Number(row.viewCount);
  }
  if (row.country) item.country = String(row.country);
  if (row.platformId) item.platformId = String(row.platformId);
  if (row.platformName) item.platformName = String(row.platformName);
  if (row.platformSlug) item.platformSlug = String(row.platformSlug);
  return item;
}

const SORT_VALUES = new Set(["new", "popular", "title", "random"]);

async function listA(page, genre, query, options = {}) {
  const pageSize = Math.min(48, Math.max(1, Number(options.pageSize) || PAGE_SIZE_A));
  const kind = options.kind === undefined ? "series" : String(options.kind || "").toLowerCase();
  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  if (kind === "series" || kind === "movie") params.set("kind", kind);
  if (options.sort && SORT_VALUES.has(options.sort)) params.set("sort", options.sort);
  if (options.platformId) params.set("platformId", String(options.platformId));
  if (query) params.set("search", query);
  if (genre) params.set("genre", genre);
  const { data } = await fetchAJson(`/dramas/browse?${params.toString()}`, {
    timeout: 11000,
  });
  const rows = Array.isArray(data?.items) ? data.items : [];
  const items = rows
    .filter((row) => {
      const rowKind = String(row?.kind || "").toLowerCase() === "movie" ? "movie" : "series";
      if (kind === "series") return rowKind === "series";
      if (kind === "movie") return rowKind === "movie";
      return true;
    })
    .map(mapAItem)
    .filter(Boolean);
  const total = Number(data?.total || rows.length);
  const currentPage = Number(data?.page || page);
  return {
    items,
    hasNext: currentPage * pageSize < total,
  };
}

async function listPlatformsA() {
  const { data } = await fetchAJson("/platforms", {
    timeout: 9000,
  });
  const rows = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
  return rows
    .map((row) => ({
      id: String(row?.id ?? "").trim(),
      name: cleanTitle(row?.name || ""),
      slug: String(row?.slug || "").trim(),
      count: Number(row?.dramaCount || 0),
    }))
    .filter((row) => /^\d+$/.test(row.id) && row.name);
}

function mapADetail(data, id) {
  const kind = String(data?.kind || "").toLowerCase() === "movie" ? "movie" : "series";
  const title = (kind === "movie" ? cleanTitle(data?.title || "") : seriesTitle(data?.title || ""));
  if (!title) {
    const error = new Error("Judul tidak ditemukan.");
    error.statusCode = 404;
    throw error;
  }
  const info = data?.info && typeof data.info === "object" ? data.info : {};
  const genres = (Array.isArray(data?.genres) ? data.genres : [])
    .map((genre) => ({
      title: cleanTitle(genre?.name || genre?.title || ""),
      genreId: String(genre?.slug || genre?.id || "").trim(),
    }))
    .filter((genre) => genre.title && genre.genreId);
  const castList = Array.isArray(data?.artists)
    ? data.artists.map((artist) => artist?.name || artist?.title || "").filter(Boolean)
    : Array.isArray(data?.cast)
      ? data.cast.map((name) => (typeof name === "string" ? name : name?.name || "")).filter(Boolean)
      : [];
  const rawEpisodes = Array.isArray(data?.episodes) ? [...data.episodes] : [];
  rawEpisodes.sort((a, b) => Number(a?.vid || 0) - Number(b?.vid || 0));
  const episodeList = rawEpisodes
    .map((ep) => {
      const vid = String(ep?.vid ?? "").trim();
      if (!vid) return null;
      const number = Number(vid);
      return {
        title: cleanTitle(ep?.title || `Episode ${number || vid}`),
        episodeId: `e_a_${id}_${vid}`,
        episode: Number.isFinite(number) ? number : 0,
      };
    })
    .filter(Boolean)
    .reverse();
  const totalEpisodes = Number(String(info.Episodes || "").match(/\d+/)?.[0] || 0);
  const releasedEpisodes = Number(data?.episodeCount || rawEpisodes.length || 0);
  let status = kind === "movie" ? "Completed" : "Ongoing";
  if (kind !== "movie" && totalEpisodes > 0 && releasedEpisodes >= totalEpisodes) status = "Completed";
  const description = String(data?.description || "").trim();
  const detail = {
    ...baseFields(),
    title,
    poster: /^https?:\/\//i.test(String(data?.posterUrl || "")) ? String(data.posterUrl) : "",
    status,
    type: kind === "movie" ? "Movie" : "Series",
    duration: String(info.Duration || ""),
    episodes: episodeList.length || data?.episodeCount || "",
    aired: String(data?.year || ""),
    synopsis: { paragraphs: description ? [description] : [], connections: [] },
    genreList: genres,
    episodeList,
    filmKind: kind,
    country: String(data?.country || info.Country || ""),
    director: String(info.Director || ""),
    casts: castList.join(", ") || String(info.Cast || ""),
    quality: "HD",
    year: String(data?.year || ""),
    nativeTitle: String(data?.nativeTitle || ""),
  };
  if (kind === "movie") detail.watchId = `m_a_${id}`;
  return detail;
}

async function detailA(id) {
  const { data } = await fetchAJson(`/dramas/${encodeURIComponent(id)}`, {
    timeout: 11000,
  });
  return mapADetail(data, id);
}

async function playA(dramaId, vid) {
  const { data } = await fetchAJson(
    `/dramas/${encodeURIComponent(dramaId)}/episodes/${encodeURIComponent(vid)}/play`,
    { timeout: 11000 }
  );
  const qualities = [];
  if (Array.isArray(data?.qualities)) {
    for (const item of data.qualities) {
      const url = String(item?.url || "").trim();
      if (!/^https?:\/\//i.test(url)) continue;
      if (qualities.some((q) => q.url === url)) continue;
      qualities.push({ label: String(item?.quality || "Streaming"), url });
    }
  }
  if (!qualities.length && /^https?:\/\//i.test(String(data?.url || ""))) {
    qualities.push({ label: String(data?.defaultQuality || "Streaming"), url: String(data.url) });
  }
  if (!qualities.length) {
    const error = new Error("Link streaming tidak tersedia.");
    error.statusCode = 404;
    throw error;
  }
  return qualities;
}

async function episodeA(dramaId, vid) {
  const [detail, qualities] = await Promise.all([detailA(dramaId), playA(dramaId, vid)]);
  const ascending = [...(detail.episodeList || [])].reverse();
  const currentIndex = ascending.findIndex((ep) => ep.episodeId === `e_a_${dramaId}_${vid}`);
  const prev = currentIndex > 0 ? ascending[currentIndex - 1] : null;
  const next = currentIndex >= 0 && currentIndex < ascending.length - 1 ? ascending[currentIndex + 1] : null;
  const current = currentIndex >= 0 ? ascending[currentIndex] : null;
  return {
    title: current
      ? `${detail.title} - ${/^episode\b/i.test(current.title) ? current.title : `Episode ${current.title}`}`
      : detail.title,
    animeId: `s_a_${dramaId}`,
    poster: detail.poster,
    releasedOn: detail.aired || "",
    defaultStreamingUrl: proxiedMedia(qualities[0].url),
    hasPrevEpisode: Boolean(prev),
    prevEpisode: prev,
    hasNextEpisode: Boolean(next),
    nextEpisode: next,
    synopsis: detail.synopsis,
    genreList: detail.genreList,
    episodeList: detail.episodeList,
    server: {
      qualities: [
        {
          title: "Default",
          serverList: qualities.map((quality) => directServer(quality.url, quality.label)),
        },
      ],
    },
    downloadUrl: { formats: [] },
  };
}

async function movieA(dramaId) {
  const [detail, qualities] = await Promise.all([detailA(dramaId), playA(dramaId, "1")]);
  return {
    title: detail.title,
    animeId: `m_a_${dramaId}`,
    poster: detail.poster,
    releasedOn: detail.aired || "",
    defaultStreamingUrl: proxiedMedia(qualities[0].url),
    hasPrevEpisode: false,
    prevEpisode: null,
    hasNextEpisode: false,
    nextEpisode: null,
    synopsis: detail.synopsis,
    genreList: detail.genreList,
    episodeList: [],
    server: {
      qualities: [
        {
          title: "Default",
          serverList: qualities.map((quality) => directServer(quality.url, quality.label)),
        },
      ],
    },
    downloadUrl: { formats: [] },
  };
}

/* ---------- Provider B (WordPress + halaman detail) ---------- */

function normalizeImageUrl(raw) {
  let url = String(raw || "").trim();
  if (!/^https?:\/\//i.test(url)) return "";
  try {
    const parsed = new URL(url);
    if (parsed.hostname.toLowerCase().replace(/^www\./, "") === IMAGE_HOST_B) {
      parsed.protocol = "http:";
      url = parsed.toString();
    }
  } catch {
    // biarkan URL asli
  }
  return url;
}

function extractFeatured(post) {
  const media = post?._embedded?.["wp:featuredmedia"];
  if (Array.isArray(media) && media[0]) {
    const url = media[0].source_url || media[0]?.media_details?.sizes?.full?.source_url;
    if (url) return normalizeImageUrl(url);
  }
  const html = String(post?.content?.rendered || "");
  const img = html.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i);
  return img ? normalizeImageUrl(img[1]) : "";
}

function mapBPost(post) {
  const id = Number(post?.id);
  if (!id) return null;
  const animeId = `s_b_${id}`;
  const title = cleanTitle(post?.title?.rendered || "");
  if (!title) return null;
  const classList = Array.isArray(post?.class_list) ? post.class_list : [];
  let status = "";
  if (classList.some((name) => /category-completed\b/i.test(name))) status = "Completed";
  else if (classList.some((name) => /category-ongoing\b/i.test(name))) status = "Ongoing";
  const item = {
    id: animeId,
    animeId,
    slug: String(post?.slug || id),
    title,
    poster: extractFeatured(post),
    type: "Series",
    status,
  };
  const yearMatch = title.match(/\((\d{4})\)/);
  if (yearMatch) item.year = yearMatch[1];
  return item;
}

async function listB(page, query) {
  const params = new URLSearchParams({
    per_page: String(PAGE_SIZE_B),
    page: String(page),
    _embed: "1",
    orderby: "date",
    order: "desc",
  });
  if (query) params.set("search", query);
  const result = await providerBText(`/wp-json/wp/v2/tv?${params.toString()}`, {
    prefix: "b",
    timeout: 10000,
  });
  let rows;
  try {
    rows = JSON.parse(result.text);
  } catch {
    throw new Error("Respon sumber tidak valid.");
  }
  const totalPages = Number(result.headers.get("x-wp-totalpages") || page);
  const items = (Array.isArray(rows) ? rows : []).map(mapBPost).filter(Boolean);
  return { items, hasNext: page < totalPages };
}

async function fetchBPost(id) {
  const result = await providerBText(`/wp-json/wp/v2/tv/${encodeURIComponent(id)}?_embed=1`, {
    prefix: "b",
    timeout: 10000,
  });
  try {
    return JSON.parse(result.text);
  } catch {
    return null;
  }
}

function parseBMeta(html) {
  const meta = {};
  const re = /<div\b[^>]*class=["'][^"']*gmr-moviedata[^"']*["'][^>]*>\s*<strong>([\s\S]*?)<\/strong>([\s\S]*?)<\/div>/gi;
  let match;
  while ((match = re.exec(html))) {
    const key = oneLine(match[1]).replace(/[:\s]+$/g, " ").trim().toLowerCase();
    if (!key || key in meta) continue;
    meta[key] = oneLine(match[2]);
  }
  return meta;
}

function parseBEpisodes(html, parentId) {
  const episodes = [];
  const seen = new Set();
  const block = html.match(/<div\b[^>]*class=["'][^"']*gmr-listseries[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  if (!block) return episodes;
  const re = /<a\b[^>]*href=["']([^"']*detail\.php\?id=(\d+)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = re.exec(block[1]))) {
    const epId = match[2];
    if (!epId || epId === String(parentId) || seen.has(epId)) continue;
    seen.add(epId);
    const tag = match[0];
    const titleAttr = tag.match(/\btitle=["']Permalink to:\s*([^"']+)["']/i);
    const label = oneLine(match[3]);
    const titleText = titleAttr ? decodeEntities(titleAttr[1]) : label;
    const number = episodeNoFromText(titleText) || episodeNoFromText(label);
    const seasonMatch = label.match(/^S(\d+)/i);
    const title = number ? `Episode ${number}` : label || "Episode";
    episodes.push({
      title,
      episodeId: `e_b_${epId}`,
      episode: Number(number) || 0,
      ...(seasonMatch ? { season: Number(seasonMatch[1]) } : {}),
    });
  }
  episodes.sort((a, b) => (a.season || 0) - (b.season || 0) || (a.episode || 0) - (b.episode || 0));
  return episodes;
}

function parseBDetail(html, post, id) {
  const titleMatch = html.match(/<h1\b[^>]*class=["'][^"']*entry-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i);
  const title = cleanTitle(titleMatch ? titleMatch[1] : post?.title?.rendered || "");
  if (!title) {
    const error = new Error("Judul tidak ditemukan.");
    error.statusCode = 404;
    throw error;
  }
  const meta = parseBMeta(html);
  const contentStart = html.search(/<div\b[^>]*class=["'][^"']*entry-content[^"']*["'][^>]*>/i);
  let synopsisLines = [];
  if (contentStart >= 0) {
    const rest = html.slice(contentStart);
    const metaStart = rest.search(/<div\b[^>]*class=["'][^"']*(?:clearfix\s+)?content-moviedata[^"']*["'][^>]*>/i);
    const fragment = metaStart > 0 ? rest.slice(0, metaStart) : rest.slice(0, 5000);
    synopsisLines = paragraphs(fragment.replace(/^<div\b[^>]*>/i, ""));
  }
  const genreList = [];
  const seenGenres = new Set();
  const genreBlock = html.match(
    /<div\b[^>]*class=["'][^"']*gmr-moviedata[^"']*["'][^>]*>\s*<strong>\s*Genre\s*:?\s*<\/strong>([\s\S]*?)<\/div>/i
  );
  const genreRe = /<a\b[^>]*href=["'][^"']*\/([^/"']+)\/["'][^>]*>([\s\S]*?)<\/a>/gi;
  let genreMatch;
  const genreRegion = genreBlock ? genreBlock[1] : "";
  while ((genreMatch = genreRe.exec(genreRegion))) {
    const slug = decodeURIComponent(genreMatch[1]).toLowerCase();
    const name = oneLine(genreMatch[2]);
    if (!name || !slug || seenGenres.has(slug)) continue;
    if (/^(?:ongoing|completed|upcoming)$/i.test(name)) continue;
    seenGenres.add(slug);
    genreList.push({ title: name, genreId: slug });
  }
  const episodes = parseBEpisodes(html, id);
  const ratingMatch = html.match(/itemprop=["']ratingValue["'][^>]*>([\d.]+)</i);
  const statusText = meta.status || (meta.genre || "");
  let status = "";
  if (/completed|tamat|selesai/i.test(statusText)) status = "Completed";
  else if (/ongoing|airing/i.test(statusText)) status = "Ongoing";
  const yearMatch = title.match(/\((\d{4})\)/) || String(meta.year || meta.release || "").match(/(\d{4})/);
  const typeMatch = (Array.isArray(post?.class_list) ? post.class_list : []).join(" ");
  const kind = /single-movie|category-movie\b/.test(typeMatch) || (!episodes.length && /movie/i.test(typeMatch)) ? "movie" : "series";
  const poster = extractFeatured(post || {}) || (() => {
    const img = html.match(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*class=["'][^"']*wp-post-image/i) ||
      html.match(/<img\b[^>]*class=["'][^"']*wp-post-image[^"']*["'][^>]*\bsrc=["']([^"']+)["']/i);
    return img ? normalizeImageUrl(absoluteWithBase(img[1], providerBBase())) : "";
  })();
  const detail = {
    ...baseFields(),
    title,
    poster,
    score: ratingMatch ? { value: ratingMatch[1], users: "" } : "",
    status: status || (kind === "movie" ? "Completed" : ""),
    type: kind === "movie" ? "Movie" : "Series",
    duration: meta.duration || meta.durasi || "",
    episodes: episodes.length || meta["number of episode"] || "",
    aired: yearMatch ? yearMatch[1] : "",
    synopsis: { paragraphs: synopsisLines, connections: [] },
    genreList,
    episodeList: [...episodes].reverse(),
    filmKind: kind,
    country: meta.country || meta.negara || "",
    director: meta.director || meta.sutradara || "",
    casts: meta.cast || meta.stars || meta.pemeran || "",
    quality: meta.quality || "HD",
    year: yearMatch ? yearMatch[1] : "",
  };
  if (kind === "movie") detail.watchId = `m_b_${id}`;
  return detail;
}

async function detailB(id) {
  const [page, post] = await Promise.all([
    providerBText(`/detail.php?id=${encodeURIComponent(id)}`, { prefix: "b", timeout: 10000 }),
    fetchBPost(id).catch(() => null),
  ]);
  return parseBDetail(page.text, post, id);
}

async function parseBPlayers(html, pageUrl) {
  const players = [];
  const seen = new Set();
  const add = (rawUrl, label) => {
    const url = absoluteWithBase(rawUrl, providerBBase());
    if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) return;
    if (/youtube\.com|youtu\.be/i.test(url)) return;
    seen.add(url);
    players.push({ title: label || "Server", url });
  };

  let tabs = [];
  const tabBlock = html.match(/<ul\b[^>]*class=["'][^"']*muvipro-player-tabs[^"']*["'][^>]*>([\s\S]*?)<\/ul>/i);
  if (tabBlock) {
    const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let match;
    while ((match = re.exec(tabBlock[1]))) {
      const href = absoluteWithBase(match[1], providerBBase());
      if (!href) continue;
      tabs.push({ url: href, label: oneLine(match[2]) || `Server ${tabs.length + 1}` });
    }
  }
  if (!tabs.length) tabs = [{ url: pageUrl, label: "Server 1" }];

  const currentIframe = html.match(
    /<div\b[^>]*class=["'][^"']*(?:gmr-pagi-player|gmr-embed-responsive)[^"']*["'][^>]*>[\s\S]{0,1200}?<iframe\b[^>]*\bsrc=["']([^"']+)["']/i
  );
  if (currentIframe) add(currentIframe[1], tabs[0]?.label || "Server 1");

  for (const tab of tabs) {
    let same = false;
    try {
      same = new URL(tab.url).pathname === new URL(pageUrl).pathname && new URL(tab.url).search === new URL(pageUrl).search;
    } catch {
      same = false;
    }
    if (same) {
      if (currentIframe) add(currentIframe[1], tab.label);
      continue;
    }
    try {
      const page = await providerBText(
        `${new URL(tab.url).pathname}${new URL(tab.url).search}`,
        { prefix: "b", timeout: 9000 }
      );
      const iframe = page.text.match(
        /<div\b[^>]*class=["'][^"']*(?:gmr-pagi-player|gmr-embed-responsive)[^"']*["'][^>]*>[\s\S]{0,1200}?<iframe\b[^>]*\bsrc=["']([^"']+)["']/i
      );
      if (iframe) add(iframe[1], tab.label);
    } catch {
      // lanjut server lain
    }
  }
  return players;
}

async function episodeB(epId) {
  const pageUrl = `${providerBBase()}/detail.php?id=${encodeURIComponent(epId)}`;
  const page = await providerBText(`/detail.php?id=${encodeURIComponent(epId)}`, {
    prefix: "b",
    timeout: 10000,
  });
  const html = page.text;
  const titleMatch = html.match(/<h1\b[^>]*class=["'][^"']*entry-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i);
  const title = cleanTitle(titleMatch ? titleMatch[1] : "") || `Episode ${epId}`;
  let parentId = "";
  const parentMatch =
    html.match(/<a\b[^>]*class=["'][^"']*gmr-all-serie[^"']*["'][^>]*href=["'][^"']*detail\.php\?id=(\d+)/i) ||
    html.match(/<a\b[^>]*href=["'][^"']*detail\.php\?id=(\d+)[^"']*["'][^>]*class=["'][^"']*gmr-all-serie/i);
  if (parentMatch) parentId = parentMatch[1];
  let parent = null;
  if (parentId) {
    try {
      parent = await detailB(parentId);
    } catch {
      parent = null;
    }
  }
  const episodes = parent?.filmKind === "series"
    ? [...(parent.episodeList || [])].reverse()
    : parentId
      ? parseBEpisodes(html, parentId)
      : [];
  const currentIndex = episodes.findIndex((ep) => ep.episodeId === `e_b_${epId}`);
  const prev = currentIndex > 0 ? episodes[currentIndex - 1] : null;
  const next = currentIndex >= 0 && currentIndex < episodes.length - 1 ? episodes[currentIndex + 1] : null;
  const players = await parseBPlayers(html, pageUrl);
  if (!players.length) {
    const error = new Error("Link streaming tidak tersedia.");
    error.statusCode = 404;
    throw error;
  }
  return {
    title,
    animeId: parentId ? `s_b_${parentId}` : "",
    poster: parent?.poster || "",
    releasedOn: "",
    defaultStreamingUrl: players[0].url,
    hasPrevEpisode: Boolean(prev),
    prevEpisode: prev,
    hasNextEpisode: Boolean(next),
    nextEpisode: next,
    synopsis: parent?.synopsis || { paragraphs: [], connections: [] },
    genreList: parent?.genreList || [],
    episodeList: parent ? parent.episodeList : [...episodes].reverse(),
    server: {
      qualities: [
        {
          title: "Default",
          serverList: players.map((player) => directServer(player.url, player.title, false)),
        },
      ],
    },
    downloadUrl: { formats: [] },
  };
}

async function movieB(id) {
  const detail = await detailB(id);
  const pageUrl = `${providerBBase()}/detail.php?id=${encodeURIComponent(id)}`;
  const page = await providerBText(`/detail.php?id=${encodeURIComponent(id)}`, {
    prefix: "b",
    timeout: 10000,
  });
  const players = await parseBPlayers(page.text, pageUrl);
  if (!players.length) {
    const error = new Error("Link streaming tidak tersedia.");
    error.statusCode = 404;
    throw error;
  }
  return {
    title: detail.title,
    animeId: `m_b_${id}`,
    poster: detail.poster,
    releasedOn: detail.aired || "",
    defaultStreamingUrl: players[0].url,
    hasPrevEpisode: false,
    prevEpisode: null,
    hasNextEpisode: false,
    nextEpisode: null,
    synopsis: detail.synopsis,
    genreList: detail.genreList,
    episodeList: [],
    server: {
      qualities: [
        {
          title: "Default",
          serverList: players.map((player) => directServer(player.url, player.title, false)),
        },
      ],
    },
    downloadUrl: { formats: [] },
  };
}

/* ---------- Provider C (API publik bertanda tangan) ---------- */

const C_RSA_PEM = `-----BEGIN PUBLIC KEY-----\n${C_PUBLIC_KEY.match(/.{1,64}/g).join("\n")}\n-----END PUBLIC KEY-----`;

function cConvertObj(value, sortValue = false) {
  const parts = [];
  for (const key of Object.keys(value || {})) {
    const raw = value[key];
    if (raw === null || raw === undefined) continue;
    if (Array.isArray(raw)) {
      raw.forEach((item, index) => {
        if (Object.prototype.toString.call(item) === "[object Object]") {
          parts.push(`${key}=${cConvertObj(item, true)}`);
        } else if (Array.isArray(item)) {
          parts.push(`${key}=${cConvertObj({ key: item }, false)}`);
        } else {
          parts.push(`${key}[${index}]=${item}`);
        }
      });
    } else if (Object.prototype.toString.call(raw) === "[object Object]") {
      parts.push(`${key}=${cConvertObj(raw, true)}`);
    } else {
      parts.push(`${key}=${raw}`);
    }
  }
  if (sortValue) {
    const grouped = new Map();
    for (const part of parts) {
      const pos = part.indexOf("=");
      const k = part.slice(0, pos);
      const v = part.slice(pos + 1);
      if (!grouped.has(k)) grouped.set(k, []);
      grouped.get(k).push(v);
    }
    return [...grouped.keys()]
      .sort()
      .map((k) => grouped.get(k).join(""))
      .join("");
  }
  return parts.map((part) => part.slice(part.indexOf("=") + 1)).join("");
}

function cHeaders(params = {}, origin = PROVIDER_C_ORIGIN) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let key = "";
  for (let i = 0; i < 16; i += 1) key += chars.charAt(Math.floor(62 * Math.random()));

  const time = Date.now().toString();
  const encoded = Buffer.from(cConvertObj(params, true), "utf8").toString("base64");
  const raw = `${time}${encoded}`.replace(/\+/g, "-").replace(/\//g, "_");
  const cipher = crypto.createCipheriv("aes-128-ecb", Buffer.from(key, "utf8"), null);
  cipher.setAutoPadding(true);
  const encrypted = Buffer.concat([cipher.update(raw, "utf8"), cipher.final()]).toString("base64");
  const sign = crypto.createHash("md5").update(encrypted).digest("hex");
  const aesKey = crypto
    .publicEncrypt(
      { key: C_RSA_PEM, padding: crypto.constants.RSA_PKCS1_PADDING },
      Buffer.from(key, "utf8")
    )
    .toString("base64");

  return {
    currentTime: time,
    sign,
    aesKey,
    lang: "en",
    clientType: "H5",
    versionCode: "32",
    adid: "",
    deviceid: "animekuy12345678",
    origin,
    referer: `${origin}/`,
    "user-agent": USER_AGENT,
    accept: "application/json, text/plain, */*",
  };
}

async function fetchCJson(pathname, options = {}) {
  const method = options.method || "GET";
  const params = options.params || {};
  const key = `c:${method}:${pathname}:${JSON.stringify(params)}`;
  const cached = cache.get(key);
  if (!options.fresh && cached && cached.expires > Date.now()) return cached.promise;

  const promise = (async () => {
    const search = new URLSearchParams();
    if (method === "GET") {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== "") search.set(k, String(v));
      }
    }
    const query = search.toString();
    const body = method === "POST" ? JSON.stringify(params) : undefined;

    const attempt = async (ctx) => {
      const url = `${ctx.base}${pathname}${query ? `?${query}` : ""}`;
      const headers = cHeaders(params, ctx.origin);
      if (method === "POST") headers["content-type"] = "application/json";

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), options.timeout || 11000);
      let response;
      try {
        response = await fetch(url, { method, headers, body, signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
      if (!response.ok) {
        const error = new Error(`Halaman sumber merespons HTTP ${response.status}.`);
        error.statusCode = response.status;
        throw error;
      }
      let payload;
      try {
        payload = await response.json();
      } catch {
        const error = new Error("Respon sumber tidak valid.");
        error.statusCode = 502;
        throw error;
      }
      if (!payload || (payload.code && payload.code !== "00000")) {
        const error = new Error("Data sumber tidak ditemukan.");
        error.statusCode = 404;
        throw error;
      }
      return payload;
    };

    const context = cContext && cContextExpires > Date.now() ? cContext : cContext || DEFAULT_C_CONTEXT;
    try {
      return await attempt(context);
    } catch (err) {
      const discovered = await resolveCContext(true).catch(() => null);
      if (discovered && (discovered.base !== context.base || discovered.origin !== context.origin)) {
        return attempt(discovered);
      }
      throw err;
    }
  })();

  cacheSet(key, promise, options.ttl || CACHE_TTL);
  try {
    return await promise;
  } catch (err) {
    const current = cache.get(key);
    if (current && current.promise === promise) cache.delete(key);
    throw err;
  }
}

function mapCItem(row) {
  const rawId = String(row?.id ?? row?.contentId ?? "").trim();
  if (!rawId || !/^\d+$/.test(rawId)) return null;
  const domainType = Number(row?.domainType ?? row?.category ?? 1);
  if (domainType === 2) return null;
  const kind = domainType === 0 ? "movie" : "series";
  const animeId = `${kind === "movie" ? "m" : "s"}_c_${rawId}`;
  const title = cleanTitle(row?.name || row?.title || "");
  if (!title) return null;
  const item = {
    id: animeId,
    animeId,
    slug: rawId,
    title,
    poster: /^https?:\/\//i.test(String(row?.coverVerticalUrl || row?.cover || ""))
      ? String(row.coverVerticalUrl || row.cover)
      : "",
    type: kind === "movie" ? "Movie" : "Series",
    status: kind === "movie" ? "Completed" : "",
  };
  const year = String(row?.releaseTime || "").match(/\d{4}/);
  if (year) item.year = year[0];
  if (row?.score) item.score = String(row.score);
  if (Array.isArray(row?.episodeVo) && row.episodeVo.length) item.episodes = String(row.episodeVo.length);
  if (Array.isArray(row?.categoryTag) && row.categoryTag[0]?.name) {
    item.genre = row.categoryTag[0].name;
  }
  return item;
}

async function searchC(query, size = 24) {
  const { data } = await fetchCJson("/cms/v2/h5/search/searchWithKeyWord", {
    method: "POST",
    params: { searchKeyWord: String(query || ""), size },
    timeout: 10000,
  });
  const rows = Array.isArray(data) ? data : [];
  const items = [];
  const seen = new Set();
  for (const row of rows) {
    const item = mapCItem(row);
    if (!item || !item.id.startsWith("s_c_") || seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  return items;
}

async function leaderboardC() {
  const { data } = await fetchCJson("/cms/app/search/v1/searchLeaderboard", {
    params: {},
    timeout: 9000,
  });
  const rows = Array.isArray(data?.list) ? data.list : [];
  const items = [];
  const seen = new Set();
  for (const row of rows) {
    const item = mapCItem(row);
    if (!item || !item.id.startsWith("s_c_") || seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  return items;
}

async function listC(page, query) {
  if (query) {
    return { items: await searchC(query, 30), hasNext: false };
  }
  const p = Math.max(1, Number(page) || 1);
  const start = (p - 1) * 2;
  const keywords = C_PAGE_KEYWORDS.slice(start, start + 2);
  const tasks = keywords.map((word) => searchC(word, 30).catch(() => []));
  if (p === 1) tasks.unshift(leaderboardC().catch(() => []));
  const groups = await Promise.all(tasks);
  const items = [];
  const seen = new Set();
  for (const group of groups) {
    for (const item of group) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
      if (items.length >= 24) break;
    }
    if (items.length >= 24) break;
  }
  return {
    items,
    hasNext: start + 2 < C_PAGE_KEYWORDS.length && keywords.length > 0,
  };
}

function mapCDetail(data, contentId, category) {
  const kind = Number(data?.category ?? category) === 0 ? "movie" : "series";
  const title = cleanTitle(data?.name || data?.enName || "");
  if (!title) {
    const error = new Error("Judul tidak ditemukan.");
    error.statusCode = 404;
    throw error;
  }
  const genreRows = Array.isArray(data?.genreList) && data.genreList.length
    ? data.genreList
    : Array.isArray(data?.tagList)
      ? data.tagList
      : [];
  const genreList = genreRows
    .map((genre) => ({
      title: cleanTitle(genre?.name || genre?.title || ""),
      genreId: String(genre?.id || genre?.slug || "").trim(),
    }))
    .filter((genre) => genre.title && genre.genreId);
  const rawEpisodes = Array.isArray(data?.episodeVo) ? [...data.episodeVo] : [];
  rawEpisodes.sort((a, b) => Number(a?.seriesNo || 0) - Number(b?.seriesNo || 0));
  const ascending = rawEpisodes
    .map((ep, index) => {
      const epId = String(ep?.id ?? "").trim();
      if (!epId) return null;
      const number = Number(ep?.seriesNo || index + 1);
      return {
        title: cleanTitle(ep?.name || `Episode ${number}`),
        episodeId: `e_c_${Number(category) === 0 ? 0 : 1}_${contentId}_${epId}`,
        episode: Number.isFinite(number) ? number : 0,
        _rawId: epId,
      };
    })
    .filter(Boolean);
  const episodeList = [...ascending].reverse().map(({ _rawId, ...ep }) => ep);
  const areas = (Array.isArray(data?.areaNameList) ? data.areaNameList : [])
    .filter(Boolean)
    .join(", ");
  const description = String(data?.introduction || "").trim();
  const detail = {
    ...baseFields(),
    title,
    poster: /^https?:\/\//i.test(String(data?.coverVerticalUrl || data?.coverHorizontalUrl || ""))
      ? String(data.coverVerticalUrl || data.coverHorizontalUrl)
      : "",
    status: kind === "movie" ? "Completed" : "Ongoing",
    type: kind === "movie" ? "Movie" : "Series",
    duration: String(data?.duration || ""),
    episodes: episodeList.length || data?.episodeCount || "",
    aired: String(data?.year || data?.releaseTime || "").match(/\d{4}/)?.[0] || "",
    synopsis: { paragraphs: description ? [description] : [], connections: [] },
    genreList,
    episodeList,
    filmKind: kind,
    country: areas,
    director: String(data?.director || ""),
    casts: Array.isArray(data?.actorList)
      ? data.actorList.map((actor) => actor?.name || actor?.localName || "").filter(Boolean).join(", ")
      : "",
    quality: "HD",
    score: data?.score ? { value: String(data.score), users: "" } : "",
    year: String(data?.year || data?.releaseTime || "").match(/\d{4}/)?.[0] || "",
    nativeTitle: String(data?.aliasName || ""),
  };
  if (kind === "movie") detail.watchId = `m_c_${contentId}`;
  return { detail, rawEpisodes };
}

async function rawDetailC(contentId, category) {
  const { data } = await fetchCJson("/cms/app/movieDrama/get", {
    params: { id: String(contentId), category: Number(category) === 0 ? 0 : 1 },
    timeout: 11000,
  });
  if (!data || typeof data !== "object") {
    const error = new Error("Judul tidak ditemukan.");
    error.statusCode = 404;
    throw error;
  }
  return data;
}

async function detailC(contentId, category) {
  const data = await rawDetailC(contentId, category);
  return mapCDetail(data, contentId, Number(category) === 0 ? 0 : 1).detail;
}

function cDefinitions(rawEpisode) {
  const list = Array.isArray(rawEpisode?.definitionList) ? [...rawEpisode.definitionList] : [];
  const score = (item) => {
    const desc = String(item?.description || "").toLowerCase();
    const num = Number(desc.match(/\d+/)?.[0] || 0);
    if (num) return num;
    if (/hd/i.test(String(item?.code || ""))) return 1080;
    if (/sd/i.test(String(item?.code || ""))) return 720;
    if (/ld/i.test(String(item?.code || ""))) return 540;
    return 0;
  };
  return list
    .filter((item) => item && item.code)
    .sort((a, b) => score(b) - score(a));
}

async function playC(contentId, category, episodeId, definitions) {
  const tried = new Set();
  const candidates = [...definitions];
  for (const definition of candidates) {
    const code = String(definition.code || "").trim();
    if (!code || tried.has(code)) continue;
    tried.add(code);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const { data } = await fetchCJson("/cms/app/media/previewInfo", {
          params: {
            category: Number(category) === 0 ? 0 : 1,
            contentId: String(contentId),
            episodeId: String(episodeId),
            definition: code,
          },
          timeout: 11000,
        });
        const url = String(data?.mediaUrl || "").trim();
        if (!/^https?:\/\//i.test(url)) continue;
        try {
          if (new URL(url).hostname.toLowerCase() === C_BLOCKED_PLAY_HOST && attempt === 0) continue;
        } catch {
          // biarkan validasi URL di bawah menolak alamat tidak valid
        }
        return {
          url,
          label: String(definition.description || definition.fullDescription || "HD"),
        };
      } catch {
        break;
      }
    }
  }
  const error = new Error("Link streaming tidak tersedia.");
  error.statusCode = 404;
  throw error;
}

async function episodeC(category, contentId, episodeId) {
  const cat = Number(category) === 0 ? 0 : 1;
  const data = await rawDetailC(contentId, cat);
  const { detail, rawEpisodes } = mapCDetail(data, contentId, cat);
  const currentIndex = detail.episodeList.findIndex((ep) => ep.episodeId === `e_c_${cat}_${contentId}_${episodeId}`);
  const ascending = [...detail.episodeList].reverse();
  const ascIndex = ascending.findIndex((ep) => ep.episodeId === `e_c_${cat}_${contentId}_${episodeId}`);
  const prev = ascIndex > 0 ? ascending[ascIndex - 1] : null;
  const next = ascIndex >= 0 && ascIndex < ascending.length - 1 ? ascending[ascIndex + 1] : null;
  const current = currentIndex >= 0 ? detail.episodeList[currentIndex] : null;
  const rawEpisode =
    rawEpisodes.find((ep) => String(ep?.id) === String(episodeId)) ||
    rawEpisodes.find((ep) => `e_c_${cat}_${contentId}_${ep?.id}` === current?.episodeId);
  const stream = await playC(contentId, cat, episodeId, cDefinitions(rawEpisode));
  const proxied = proxiedMedia(stream.url);
  return {
    title: current
      ? `${detail.title} - ${/^episode\b/i.test(current.title) ? current.title : `Episode ${current.title}`}`
      : detail.title,
    animeId: `s_c_${contentId}`,
    poster: detail.poster,
    releasedOn: detail.aired || "",
    defaultStreamingUrl: proxied,
    hasPrevEpisode: Boolean(prev),
    prevEpisode: prev,
    hasNextEpisode: Boolean(next),
    nextEpisode: next,
    synopsis: detail.synopsis,
    genreList: detail.genreList,
    episodeList: detail.episodeList,
    server: {
      qualities: [
        {
          title: "Default",
          serverList: [directServer(stream.url, stream.label)],
        },
      ],
    },
    downloadUrl: { formats: [] },
  };
}

async function movieC(contentId) {
  const data = await rawDetailC(contentId, 0);
  const { detail } = mapCDetail(data, contentId, 0);
  const rawEpisode = Array.isArray(data?.episodeVo) && data.episodeVo[0] ? data.episodeVo[0] : null;
  if (!rawEpisode?.id) {
    const error = new Error("Link streaming tidak tersedia.");
    error.statusCode = 404;
    throw error;
  }
  const stream = await playC(contentId, 0, rawEpisode.id, cDefinitions(rawEpisode));
  return {
    title: detail.title,
    animeId: `m_c_${contentId}`,
    poster: detail.poster,
    releasedOn: detail.aired || "",
    defaultStreamingUrl: proxiedMedia(stream.url),
    hasPrevEpisode: false,
    prevEpisode: null,
    hasNextEpisode: false,
    nextEpisode: null,
    synopsis: detail.synopsis,
    genreList: detail.genreList,
    episodeList: [],
    server: {
      qualities: [
        {
          title: "Default",
          serverList: [directServer(stream.url, stream.label)],
        },
      ],
    },
    downloadUrl: { formats: [] },
  };
}

/* ---------- Aggregated operations ---------- */

async function drakorList(type, page, genre, options = {}) {
  const p = Math.max(1, Number(page) || 1);
  const g = String(genre || "").trim().replace(/[^a-z0-9-]/gi, "");
  const kindRaw = options.kind === undefined ? "series" : String(options.kind || "").toLowerCase();
  const kind = kindRaw === "movie" ? "movie" : kindRaw === "all" || kindRaw === "" ? "" : "series";
  const sort = SORT_VALUES.has(options.sort) ? options.sort : "";
  const platformId = /^\d+$/.test(String(options.platformId || "")) ? String(options.platformId) : "";
  let result = null;
  try {
    result = await listA(p, g, "", { kind, sort, platformId });
  } catch {
    result = null;
  }
  if (!result || !Array.isArray(result.items) || result.items.length === 0) {
    try {
      result = await listB(p, "");
    } catch {
      result = null;
    }
  }
  if (!result || !Array.isArray(result.items) || result.items.length === 0) {
    result = await listC(p, "");
  }
  return {
    page: p,
    type: ["latest", "drakor"].includes(type) ? "drakor" : "drakor",
    animeList: result.items,
    hasNext: Boolean(result.hasNext),
  };
}

async function drakorHome() {
  try {
    const [latest, popular, korea, platforms] = await Promise.all([
      listA(1, "", "", { kind: "", sort: "new", pageSize: 12 }),
      listA(1, "", "", { kind: "", sort: "popular", pageSize: 12 }),
      listA(1, "", "", { kind: "", sort: "new", pageSize: 12, platformId: "1" }),
      listPlatformsA().catch(() => []),
    ]);
    if (!latest.items.length && !popular.items.length) throw new Error("Data kosong.");
    return {
      latest: { animeList: latest.items },
      popular: { animeList: popular.items },
      korea: { animeList: korea.items },
      drakor: { animeList: latest.items },
      movies: { animeList: latest.items.filter((item) => item.type === "Movie") },
      series: { animeList: latest.items.filter((item) => item.type === "Series") },
      platforms,
    };
  } catch {
    const fallback = await drakorList("drakor", 1).catch(() => ({ animeList: [] }));
    const items = fallback.animeList || [];
    return {
      latest: { animeList: items },
      popular: { animeList: items },
      korea: { animeList: [] },
      drakor: { animeList: items },
      movies: { animeList: [] },
      series: { animeList: items },
      platforms: [],
    };
  }
}

function normalizeSearchText(value) {
  return decodeEntities(String(value ?? ""))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function searchMeaningfulTokens(value) {
  const stop = new Set(["the", "a", "an", "and", "of", "dan", "di", "ke"]);
  return normalizeSearchText(value)
    .split(" ")
    .filter((token) => token.length >= 2 && !stop.has(token));
}

function drakorQueryVariants(query) {
  const base = String(query || "").trim().replace(/\s+/g, " ");
  if (!base) return [];
  const values = [];
  const add = (value) => {
    const clean = String(value || "").trim().replace(/\s+/g, " ");
    if (clean && !values.some((item) => item.toLowerCase() === clean.toLowerCase())) values.push(clean);
  };
  const noPunct = base.replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim();
  const noArticle = base.replace(/^(?:the|a|an)\s+/i, "");
  const noYear = base.replace(/\s*\(?(?:19|20)\d{2}\)?\s*$/i, "");
  add(base);
  add(noPunct);
  add(noArticle);
  add(noArticle.replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim());
  add(noYear);
  add(noYear.replace(/^(?:the|a|an)\s+/i, ""));
  add(noYear.replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim());
  add(
    noYear
      .replace(/^(?:the|a|an)\s+/i, "")
      .replace(/[^\p{L}\p{N}\s]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
  return values;
}

function searchScore(item, query) {
  const title = normalizeSearchText(item?.title);
  const target = normalizeSearchText(query);
  if (!title || !target) return 0;
  if (title === target) return 100;
  if (title.startsWith(`${target} `) || title.startsWith(target)) return 80;
  if (title.includes(target)) return 60;
  const tokens = searchMeaningfulTokens(target);
  if (!tokens.length) return 0;
  const hits = tokens.filter((token) => title.includes(token)).length;
  if (hits === tokens.length) return 40;
  return hits * 12;
}

function rankSearchItems(items, query) {
  return items
    .map((item, index) => ({ item, index, score: searchScore(item, query) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((row) => row.item);
}

function filterRelevantSearchItems(items, query) {
  const tokens = searchMeaningfulTokens(query);
  if (!tokens.length) return items;
  return items.filter((item) => {
    const title = normalizeSearchText(item?.title);
    return tokens.every((token) => title.includes(token));
  });
}

async function searchDrakorProvider(fetcher, query, filterRelevant = false) {
  for (const variant of drakorQueryVariants(query)) {
    try {
      const result = await fetcher(variant);
      let items = Array.isArray(result?.items) ? result.items : [];
      if (filterRelevant) items = filterRelevantSearchItems(items, variant);
      if (items.length) return rankSearchItems(items, variant);
    } catch {
      // coba variasi berikutnya atau sumber cadangan
    }
  }
  return [];
}

async function drakorSearch(query) {
  const q = String(query || "").trim();
  if (!q) return [];
  const fromA = await searchDrakorProvider((variant) => listA(1, "", variant), q);
  if (fromA.length) return fromA;
  const fromB = await searchDrakorProvider((variant) => listB(1, variant), q);
  if (fromB.length) return fromB;
  return searchDrakorProvider((variant) => listC(1, variant), q, true);
}

async function drakorGenres() {
  try {
    const { data } = await fetchAJson("/genres", {
      timeout: 9000,
    });
    const rows = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
    return rows
      .map((genre) => ({
        title: cleanTitle(genre?.name || genre?.title || ""),
        genreId: String(genre?.slug || genre?.id || "").trim(),
      }))
      .filter((genre) => genre.title && genre.genreId);
  } catch {
    return [];
  }
}

/* ---------- Public routes ---------- */

export async function routeDrakor(parts, params) {
  const first = parts[0];
  if (first === "home") {
    return drakorHome();
  }
  if (first === "platforms") {
    return { platformList: await listPlatformsA().catch(() => []) };
  }
  if (first === "list") {
    const kindRaw = params.get("kind");
    const sortRaw = String(params.get("sort") || "").toLowerCase();
    const platformRaw = String(params.get("platform") || params.get("platformId") || "").match(/^\d+/)?.[0] || "";
    const hasFilter = Boolean(sortRaw || platformRaw);
    const kind =
      kindRaw === null
        ? hasFilter
          ? "all"
          : "series"
        : kindRaw === "all" || kindRaw === ""
          ? "all"
          : kindRaw === "movie"
            ? "movie"
            : "series";
    return drakorList(
      String(params.get("type") || "drakor"),
      params.get("page") || 1,
      params.get("genre") || "",
      { kind, sort: sortRaw, platformId: platformRaw }
    );
  }
  if (first === "search") {
    return { animeList: await drakorSearch(params.get("q") || "") };
  }
  if (first === "genres") {
    if (parts.length === 2) {
      const slug = decodeURIComponent(parts[1]);
      return { animeList: (await drakorList("drakor", 1, slug)).animeList };
    }
    return { genreList: await drakorGenres() };
  }
  if (first === "detail" && parts.length === 2) {
    const id = decodeURIComponent(parts[1]);
    const match = id.match(/^([sm])_([abc])_(\d+)$/i);
    if (!match) {
      const error = new Error("Judul tidak ditemukan.");
      error.statusCode = 404;
      throw error;
    }
    const provider = match[2].toLowerCase();
    const numericId = match[3];
    if (provider === "a") return detailA(numericId);
    if (provider === "b") return detailB(numericId);
    return detailC(numericId, match[1].toLowerCase() === "m" ? 0 : 1);
  }
  if (first === "episode" && parts.length === 2) {
    const id = decodeURIComponent(parts[1]);
    const epA = id.match(/^e_a_(\d+)_([A-Za-z0-9._-]+)$/i);
    if (epA) return episodeA(epA[1], epA[2]);
    const movieAId = id.match(/^m_a_(\d+)$/i);
    if (movieAId) return movieA(movieAId[1]);
    const epB = id.match(/^e_b_(\d+)$/i);
    if (epB) return episodeB(epB[1]);
    const movieBId = id.match(/^m_b_(\d+)$/i);
    if (movieBId) return movieB(movieBId[1]);
    const epC = id.match(/^e_c_([01])_(\d+)_(\d+)$/i);
    if (epC) return episodeC(epC[1], epC[2], epC[3]);
    const movieCId = id.match(/^m_c_(\d+)$/i);
    if (movieCId) return movieC(movieCId[1]);
    const error = new Error("Episode tidak ditemukan.");
    error.statusCode = 404;
    throw error;
  }
  if (first === "server" && parts.length === 2) {
    let payload = null;
    try {
      payload = JSON.parse(Buffer.from(decodeURIComponent(parts[1]), "base64url").toString("utf8"));
    } catch {
      payload = null;
    }
    if (!payload || payload.f !== "fl" || payload.k !== "direct" || !/^https?:\/\//i.test(String(payload.u || ""))) {
      const error = new Error("Server tidak ditemukan.");
      error.statusCode = 404;
      throw error;
    }
    return { url: String(payload.u) };
  }
  return null;
}
