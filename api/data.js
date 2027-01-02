// Vercel Serverless Function: proxy data internal aplikasi.
// File ini berjalan di server; browser hanya memanggil /api/data?path=...

import { resolveFilmServer, isFilmPayload } from "../lib/film.js";
import { routeDrakor } from "../lib/drakor.js";
import { routeBackup, resolveBackupServer, isBackupPayload } from "../lib/anime-backup.js";
import {
  discoveryScriptUrls,
  extractCanonicalOrigin,
  fetchDiscoveryResource,
  findDiscoveryBase,
  normalizeDiscoveryBase,
  originFromUrl,
} from "../lib/discovery.js";

const UPSTREAM_BASE = Buffer.from("aHR0cHM6Ly92MTguYW5pbWFzdS5kb2c=", "base64").toString(
  "utf8"
);

const FALLBACK_BASE = Buffer.from(
  "aHR0cHM6Ly93d3cuc2Fua2F2b2xsZXJlaS53ZWIuaWQvYW5pbWUvc2FtZWhhZGFrdQ==",
  "base64"
).toString("utf8");
const FALLBACK_SOURCE_KEY = Buffer.from("c2FtZWhhZGFrdVVybA==", "base64").toString(
  "utf8"
);

const SOURCE_TERMS = [
  "YW5pbWFzdQ==",
  "c2FtZWhhZGFrdQ==",
  "c2Fua2F2b2xsZXJlaQ==",
  "c2FtZWhhZGFrdS5jYXJl",
  "c2FtZWhhZGFrdS5jYXNh",
  "YW5vYm95",
  "YW5vYm95Lm9yLmF0",
  "bGsyMQ==",
  "bGsyMW9mZmljaWFs",
  "bGF5YXJrYWNhMjE=",
  "bm9udG9uZHJhbWE=",
  "Z3VkYW5ndmFwZQ==",
  "YXNzZXRzeQ==",
  "bGsyMXN0YXRpYw==",
  "ZHJha29yaWQ=",
  "bm9udG9uZHJha29y",
  "ZHVuaWEyMQ==",
  "YWJ5c3NwbGF5ZXI=",
  "ZHJha29yLmNj",
  "bG9rbG9r",
  "aGVoZWthbmc=",
  "c25zc2I=",
  "c3VicGxheXRz",
  "c2hhbnhpeGk=",
  "ZHV0dW4=",
]
  .map((value) => Buffer.from(value, "base64").toString("utf8"))
  .sort((a, b) => b.length - a.length);

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

const CACHE_TTL = 120000;
const DISCOVERY_TTL = 6 * 60 * 60 * 1000;
const DISCOVERY_RETRY_TTL = 10 * 60 * 1000;
const htmlCache = new Map();
const PRIMARY_ORIGIN = originFromUrl(UPSTREAM_BASE, UPSTREAM_BASE);
const DEFAULT_PRIMARY_CONTEXT = { base: UPSTREAM_BASE, origin: PRIMARY_ORIGIN };
const FALLBACK_URL = (() => {
  try {
    return new URL(FALLBACK_BASE);
  } catch {
    return null;
  }
})();
const FALLBACK_ORIGIN = FALLBACK_URL?.origin || "";
const FALLBACK_PATH = (FALLBACK_URL?.pathname || "").replace(/\/+$/, "");
const DEFAULT_FALLBACK_CONTEXT = { base: FALLBACK_BASE, origin: FALLBACK_ORIGIN };
const FALLBACK_BASE_PATTERNS = [
  /(?:window\.)?API_BASE\s*=\s*["'`]([^"'`]+)["'`]/i,
  /["']?API_BASE["']?\s*[:=]\s*["'`]([^"'`]+)["'`]/i,
  /BASE_URL\s*[:=]\s*["'`]([^"'`]+)["'`]/i,
  /["']BASE_URL["']\s*:\s*["'`]([^"'`]+)["'`]/i,
];
let primaryContext = null;
let primaryContextExpires = 0;
let primaryDiscoveryAt = 0;
let primaryDiscoveryPromise = null;
let fallbackContext = null;
let fallbackContextExpires = 0;
let fallbackDiscoveryAt = 0;
let fallbackDiscoveryPromise = null;

function currentPrimaryContext() {
  if (primaryContext && primaryContextExpires > Date.now()) return primaryContext;
  return primaryContext || DEFAULT_PRIMARY_CONTEXT;
}

function currentFallbackContext() {
  if (fallbackContext && fallbackContextExpires > Date.now()) return fallbackContext;
  return fallbackContext || DEFAULT_FALLBACK_CONTEXT;
}

async function discoverPrimary() {
  const page = await fetchDiscoveryResource(`${UPSTREAM_BASE}/`, 4500);
  const finalOrigin = page.origin || PRIMARY_ORIGIN;
  const origin = page.ok ? extractCanonicalOrigin(page.text, finalOrigin) : finalOrigin;
  const base = normalizeDiscoveryBase(origin, UPSTREAM_BASE);
  if (!base) throw new Error("Alamat sumber tidak ditemukan.");
  return { base, origin };
}

async function discoverFallback() {
  if (!FALLBACK_URL || !FALLBACK_ORIGIN) throw new Error("Alamat sumber tidak ditemukan.");
  const page = await fetchDiscoveryResource(`${FALLBACK_ORIGIN}/`, 4500);
  const finalOrigin = page.origin || FALLBACK_ORIGIN;
  const origin = page.ok ? extractCanonicalOrigin(page.text, finalOrigin) : finalOrigin;
  let base = normalizeDiscoveryBase(`${origin}${FALLBACK_PATH}`, origin);
  if (page.ok) {
    let marker = findDiscoveryBase(page.text, FALLBACK_BASE_PATTERNS, origin);
    if (!marker) {
      const scripts = discoveryScriptUrls(page.text, origin);
      const results = await Promise.allSettled(
        scripts.slice(0, 2).map((script) => fetchDiscoveryResource(script, 3500))
      );
      for (const result of results) {
        if (result.status !== "fulfilled" || !result.value?.ok) continue;
        marker = findDiscoveryBase(result.value.text, FALLBACK_BASE_PATTERNS, origin);
        if (marker) break;
      }
    }
    if (marker) {
      try {
        const parsed = new URL(marker);
        const originHost = new URL(origin).hostname.toLowerCase();
        if (parsed.pathname.length > 1 || parsed.hostname.toLowerCase() !== originHost) base = marker;
      } catch {
        // pakai alamat asal + path bawaan
      }
    }
  }
  if (!base) throw new Error("Alamat sumber tidak ditemukan.");
  return { base, origin };
}

async function resolvePrimaryContext(force = false) {
  if (!force && primaryContext && primaryContextExpires > Date.now()) return primaryContext;
  if (primaryContext && Date.now() - primaryDiscoveryAt < 2 * 60 * 1000) return primaryContext;
  if (primaryDiscoveryPromise) return primaryDiscoveryPromise;
  primaryDiscoveryPromise = (async () => {
    try {
      const found = await discoverPrimary();
      primaryContext = found;
      primaryContextExpires = Date.now() + DISCOVERY_TTL;
      return found;
    } catch {
      if (!primaryContext) primaryContext = DEFAULT_PRIMARY_CONTEXT;
      primaryContextExpires = Date.now() + DISCOVERY_RETRY_TTL;
      return primaryContext;
    } finally {
      primaryDiscoveryAt = Date.now();
      primaryDiscoveryPromise = null;
    }
  })();
  return primaryDiscoveryPromise;
}

async function resolveFallbackContext(force = false) {
  if (!force && fallbackContext && fallbackContextExpires > Date.now()) return fallbackContext;
  if (fallbackContext && Date.now() - fallbackDiscoveryAt < 2 * 60 * 1000) return fallbackContext;
  if (fallbackDiscoveryPromise) return fallbackDiscoveryPromise;
  fallbackDiscoveryPromise = (async () => {
    try {
      const found = await discoverFallback();
      fallbackContext = found;
      fallbackContextExpires = Date.now() + DISCOVERY_TTL;
      return found;
    } catch {
      if (!fallbackContext) fallbackContext = DEFAULT_FALLBACK_CONTEXT;
      fallbackContextExpires = Date.now() + DISCOVERY_RETRY_TTL;
      return fallbackContext;
    } finally {
      fallbackDiscoveryAt = Date.now();
      fallbackDiscoveryPromise = null;
    }
  })();
  return fallbackDiscoveryPromise;
}

function cacheSet(key, promise) {
  if (htmlCache.size >= 30) {
    const oldest = htmlCache.keys().next().value;
    htmlCache.delete(oldest);
  }
  htmlCache.set(key, { expires: Date.now() + CACHE_TTL, promise });
}

async function fetchHtml(pathname, options = {}) {
  const context = currentPrimaryContext();
  const key = `${context.base}:${pathname}`;
  const cached = htmlCache.get(key);
  if (!options.fresh && cached && cached.expires > Date.now()) {
    return cached.promise;
  }

  const promise = (async () => {
    const target = `${context.base}${pathname}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    let response;
    try {
      response = await fetch(target, {
        headers: {
          "user-agent": USER_AGENT,
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "accept-language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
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
    const current = htmlCache.get(key);
    if (current && current.promise === promise) htmlCache.delete(key);
    if (!options.retried) {
      const discovered = await resolvePrimaryContext(true).catch(() => null);
      if (discovered && (discovered.base !== context.base || discovered.origin !== context.origin)) {
        return fetchHtml(pathname, { ...options, fresh: true, retried: true });
      }
    }
    throw err;
  }
}

function scrubFallback(node, seen = new Set()) {
  if (!node || typeof node !== "object" || seen.has(node)) return;
  seen.add(node);
  if (Array.isArray(node)) {
    node.forEach((item) => scrubFallback(item, seen));
    return;
  }
  delete node.creator;
  delete node[FALLBACK_SOURCE_KEY];
  delete node.href;
  Object.keys(node).forEach((key) => scrubFallback(node[key], seen));
}

async function fetchFallbackAttempt(context, pathname, qs) {
  const target = `${context.base}${pathname}${qs ? `?${qs}` : ""}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  let response;
  try {
    response = await fetch(target, {
      headers: {
        "user-agent": "Mozilla/5.0 (compatible; Animekuy/1.0)",
        accept: "application/json",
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

  let payload;
  try {
    payload = await response.json();
  } catch {
    const error = new Error("Respon sumber cadangan tidak valid.");
    error.statusCode = 502;
    throw error;
  }

  if (!payload || payload.status === "error" || payload.data === undefined || payload.data === null) {
    const error = new Error("Data cadangan tidak ditemukan.");
    error.statusCode = payload && payload.status === "error" ? 404 : 502;
    throw error;
  }

  scrubFallback(payload);
  return payload.data;
}

async function fetchFallbackData(pathname, params) {
  const search = new URLSearchParams();
  if (params) {
    for (const [key, value] of params) {
      if (key !== "path" && value !== "") search.append(key, value);
    }
  }
  const qs = search.toString();
  const context = currentFallbackContext();
  try {
    return await fetchFallbackAttempt(context, pathname, qs);
  } catch (err) {
    const discovered = await resolveFallbackContext(true).catch(() => null);
    if (discovered && (discovered.base !== context.base || discovered.origin !== context.origin)) {
      return fetchFallbackAttempt(discovered, pathname, qs);
    }
    throw err;
  }
}

function sanitizeText(value) {
  let text = String(value ?? "");
  for (const term of SOURCE_TERMS) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    text = text.replace(new RegExp(escaped, "gi"), "Animekuy");
  }
  return text;
}

function proxyToken(url) {
  return Buffer.from(String(url), "utf8").toString("base64url");
}

function proxifyDownloadUrls(node) {
  if (Array.isArray(node)) {
    node.forEach((item) => proxifyDownloadUrls(item));
    return;
  }
  if (!node || typeof node !== "object") return;
  for (const key of Object.keys(node)) {
    const value = node[key];
    if (key === "url" && typeof value === "string" && /^https?:\/\//i.test(value)) {
      node[key] = `/api/go?u=${proxyToken(value)}`;
    } else if (typeof value === "string") {
      if (!/^https?:\/\//i.test(value) && !/Id$/.test(key)) {
        node[key] = sanitizeText(value);
      }
    } else if (value && typeof value === "object") {
      proxifyDownloadUrls(value);
    }
  }
}

function sanitizeResponseData(data) {
  const walk = (node) => {
    if (Array.isArray(node)) {
      for (let index = 0; index < node.length; index += 1) {
        const value = node[index];
        if (typeof value === "string") node[index] = sanitizeText(value);
        else if (value && typeof value === "object") walk(value);
      }
      return;
    }
    if (!node || typeof node !== "object") return;

    for (const key of Object.keys(node)) {
      const value = node[key];
      if (key === "poster" && typeof value === "string" && /^https?:\/\//i.test(value)) {
        node[key] = `/api/image?u=${proxyToken(value)}`;
      } else if (key === "downloadUrl" && value && typeof value === "object") {
        proxifyDownloadUrls(value);
      } else if (typeof value === "string") {
        if (!/^https?:\/\//i.test(value) && !/Id$/.test(key)) {
          node[key] = sanitizeText(value);
        }
      } else if (value && typeof value === "object") {
        walk(value);
      }
    }
  };

  if (data && typeof data === "object") walk(data);
  return data;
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

function htmlToText(html) {
  let text = String(html ?? "");
  text = text
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6]|tr|ul|ol)>/gi, "\n")
    .replace(/<[^>]*>/g, " ");
  text = decodeEntities(text);
  return text
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

function oneLine(html) {
  return htmlToText(html).replace(/\s+/g, " ").trim();
}

function paragraphsFromHtml(html) {
  const text = htmlToText(html);
  if (!text) return [];
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function normalizeUrl(raw) {
  let value = decodeEntities(String(raw ?? "").trim());
  if (!value) return "";
  if (value.startsWith("//")) value = `https:${value}`;
  if (value.startsWith("/")) value = `${currentPrimaryContext().base}${value}`;
  return /^https?:\/\//i.test(value) ? value : "";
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

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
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
    if (host.includes("yourupload")) return "Yourupload";
    if (host.includes("mega.nz")) return "Mega";
    if (host.includes("vidhide")) return "Vidhide";
    if (host.includes("morencius")) return "Morencius";
    if (host.includes("abyssplayer") || host.startsWith("short.")) return "Abyssplayer";
    if (host.includes("uservideo") || host.includes("nanime")) return "Uservideo";
    if (host.includes("bestx")) return "BestX";
    if (host.includes("nanifile")) return "Nanifile";
    if (host.includes("vidoza")) return "Vidoza";
    if (host.includes("fembed") || host.includes("feurl")) return "Fembed";
    if (host.includes("desustream")) return "Desustream";
    if (host.includes("ok.ru") || host.includes("okru")) return "OK";
    if (host.includes("dailymotion")) return "Dailymotion";
    if (host.includes("youtube") || host.includes("youtu.be")) return "YouTube";
    return host.split(".")[0].replace(/[^a-z0-9]/gi, "") || "Server";
  } catch {
    return "Server";
  }
}

function transformStreamUrl(raw) {
  let value = normalizeUrl(raw);
  if (!value) return "";
  if (value.includes("uservideo.in")) value = value.replace(/uservideo\.in/g, "uservideo.xyz");
  if (value.includes("short.ink")) value = value.replace(/short\.ink/g, "abyssplayer.com");
  if (value.includes("short.icu")) value = value.replace(/short\.icu/g, "abyssplayer.com");
  if (value.includes("vidhidepro.com")) {
    value = value.replace(/vidhidepro\.com/g, "morencius.com");
  }
  if (value.includes("uservideo.nanime.in")) {
    value = value.replace(/uservideo\.nanime\.in/g, "uservideo.nanime.xyz");
  }
  if (value.includes("uservideo.xyz") && !value.includes("new.uservideo.xyz")) {
    value = value
      .replace(/uservideo\.xyz/g, "new.uservideo.xyz")
      .replace(/\?embed=true/g, "/embed/?");
  }
  if (value.includes("nanime.yt")) value = value.replace(/nanime\.yt/g, "nanime.in");
  return value;
}

function deriveDownloadUrl(raw) {
  let value = normalizeUrl(raw);
  if (!value) return "";
  if (value.includes("uservideo")) {
    return value.replace(/\?embed=true/g, "?autoplay=true").replace("/embed/", "/");
  }
  if (value.includes("mega.nz/embed/")) {
    return value.replace("https://mega.nz/embed/", "https://mega.nz/file/");
  }
  if (value.includes("yourupload.com/embed/")) {
    return value.replace(
      "https://www.yourupload.com/embed/",
      "https://www.yourupload.com/watch/"
    );
  }
  if (value.includes("bestx.stream/v/")) {
    return value.replace("https://bestx.stream/v/", "https://bestx.stream/d/");
  }
  if (value.includes("nanifile.com")) return value.replace("embed/", "");
  if (value.includes("vidhidepro.com/v/")) return value.replace("/v/", "/d/");
  if (value.includes("fembed.com/v/") || value.includes("feurl.com/v/")) {
    return value.replace("/v/", "/f/");
  }
  if (value.includes("vidoza")) {
    return value.split("?")[0].replace("embed-", "");
  }
  return value;
}

/* ---------- Data normalizers ---------- */

function normalizeType(raw, fallback = "") {
  const value = oneLine(raw);
  if (!value) return fallback;
  const low = value.toLowerCase();
  if (/serial\s*tv/.test(low)) return "TV";
  if (/\btv\b/.test(low)) return "TV";
  if (/movie|film/.test(low)) return "Movie";
  if (/\bova\b/.test(low)) return "OVA";
  if (/\bona\b/.test(low)) return "ONA";
  if (/special/.test(low)) return "Special";
  if (/drama/.test(low)) return "Drama";
  return value;
}

function normalizeStatus(raw) {
  const value = oneLine(raw);
  if (!value) return "";
  if (/selesai|tamat|completed|✓/i.test(value)) return "Completed";
  if (/sedang\s*tayang|ongoing|\braw\b|🔥/i.test(value)) return "Ongoing";
  return value;
}

function parseScore(text) {
  const value = oneLine(text);
  const match = value.match(/★\s*([\d.]+)/) || value.match(/(\d+(?:\.\d+)?)/);
  return match ? match[1] : "";
}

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
    const animeId = animeSlugFromHref(hrefMatch ? hrefMatch[1] : "");
    if (!animeId || seen.has(animeId)) continue;
    seen.add(animeId);

    let title = "";
    const ttMatch = body.match(/<div class="tt"[^>]*>([\s\S]*?)<\/div>/i);
    if (ttMatch) title = oneLine(ttMatch[1]);
    if (!title) {
      const attrTitle =
        attrs.match(/\btitle="([^"]*)"/i) || attrs.match(/\btitle='([^']*)'/i);
      title = decodeEntities(attrTitle ? attrTitle[1] : "")
        .replace(/^Nonton Anime\s+/i, "")
        .trim();
    }
    if (!title) {
      const altMatch = body.match(/<img[^>]+\balt="([^"]*)"/i);
      title = decodeEntities(altMatch ? altMatch[1] : "").trim();
    }

    const imgMatch =
      body.match(/<img[^>]+\b(?:src|data-src)="([^"]+)"/i) ||
      body.match(/<img[^>]+\b(?:src|data-src)='([^']+)'/i);
    const poster = normalizeUrl(imgMatch ? imgMatch[1] : "");

    let type = "";
    let score = "";
    const typeMatch = body.match(/<div class="typez([^"]*)"[^>]*>([\s\S]*?)<\/div>/i);
    if (typeMatch) {
      const classValue = typeMatch[1].trim();
      const inner = oneLine(typeMatch[2]);
      if (classValue) type = normalizeType(classValue, opts.defaultType || "");
      else type = normalizeType(inner, opts.defaultType || "");
      if (/★/.test(inner)) score = parseScore(inner);
    }
    if (!type) type = opts.defaultType || "";
    if (!score) score = parseScore(body.match(/class="typez[^"]*"[^>]*>([\s\S]*?)<\/div>/i)?.[1] || "");

    const epxMatch = body.match(/<span class="epx[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    const epx = epxMatch ? oneLine(epxMatch[1]) : "";
    let episodes = "";
    let releasedOn = "";
    let estimation = "";
    if (epx) {
      if (opts.schedule) {
        estimation = epx;
      } else {
        const epMatch =
          epx.match(/^(?:Episode|Eps\.?)\s*([\d.]+)/i) ||
          epx.match(/^([\d.]+)\s+Episode/i);
        if (epMatch) episodes = epMatch[1];
        else if (
          !/^(movie|film|ona|ova|special)$/i.test(epx) &&
          /(?:yang lalu|ago|\b\d{4}\b|\b\d{1,2}\s+\w+)/i.test(epx)
        ) {
          releasedOn = epx;
        }
      }
    }

    const sbMatch = body.match(/<span class="sb[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    const sb = sbMatch ? oneLine(sbMatch[1]) : "";
    let status = opts.schedule ? "" : normalizeStatus(sb);
    if (!status && !opts.schedule) status = opts.defaultStatus || "";
    if (!status && !opts.schedule && type === "Movie") status = "Completed";

    const item = { title, poster, animeId };
    if (type) item.type = type;
    if (score) item.score = score;
    if (status) item.status = status;
    if (episodes) item.episodes = episodes;
    if (releasedOn) item.releasedOn = releasedOn;
    if (estimation) item.estimation = estimation;
    cards.push(item);
  }
  return cards;
}

function findSectionByHeading(html, titlePattern) {
  const headingRe = /<div class="releases">([\s\S]*?)<\/div>/gi;
  let match;
  while ((match = headingRe.exec(html))) {
    const label = oneLine(match[1]);
    if (!titlePattern.test(label)) continue;
    const start = html.indexOf('<div class="listupd"', headingRe.lastIndex);
    if (start < 0) return "";
    const nextHeading = html.indexOf('<div class="releases">', start + 1);
    const end = nextHeading > 0 ? nextHeading : html.length;
    return html.slice(start, end);
  }
  return "";
}

function parseHomeSections(html) {
  const ongoingBlock = findSectionByHeading(html, /sedang\s*tayang/i);
  const recentBlock = findSectionByHeading(html, /baru\s*ditambah/i);
  return {
    ongoing: parseCards(ongoingBlock, { defaultStatus: "Ongoing" }),
    recent: parseCards(recentBlock, {}),
  };
}

function parseSchedule(html) {
  const headingRe = /<div class="releases">([\s\S]*?)<\/div>/gi;
  const headings = [];
  let match;
  while ((match = headingRe.exec(html))) {
    const label = oneLine(match[1]);
    if (!/^(Senin|Selasa|Rabu|Kamis|Jum.?at|Sabtu|Minggu|Update Acak)$/i.test(label)) {
      continue;
    }
    const start = html.indexOf('<div class="listupd"', headingRe.lastIndex);
    if (start < 0) continue;
    headings.push({ label, start });
  }

  const days = [];
  for (let i = 0; i < headings.length; i += 1) {
    const current = headings[i];
    let end = i + 1 < headings.length ? headings[i + 1].start : html.length;
    const nextHeading = html.indexOf('<div class="releases">', current.start + 1);
    if (nextHeading > 0 && nextHeading < end) end = nextHeading;
    const block = html.slice(current.start, end);
    const items = parseCards(block, { schedule: true });
    let day = current.label.replace(/^Jum.?at$/i, "Jumat");
    if (/update acak/i.test(day)) day = "Update Acak";
    days.push({ day, animeList: items });
  }

  const order = {
    Senin: 1,
    Selasa: 2,
    Rabu: 3,
    Kamis: 4,
    Jumat: 5,
    Sabtu: 6,
    Minggu: 7,
    "Update Acak": 8,
  };
  days.sort((a, b) => (order[a.day] || 99) - (order[b.day] || 99));
  return days;
}

function parseGenres(html) {
  const blockMatch = html.match(/<div class="genrepage">([\s\S]*?)<\/div>/i);
  const block = blockMatch ? blockMatch[1] : html;
  const genres = [];
  const seen = new Set();
  const re = /<a\b[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = re.exec(block))) {
    const slugMatch = pathOf(match[1]).match(/\/genre\/([^/]+)\/?$/i);
    if (!slugMatch) continue;
    const genreId = decodePart(slugMatch[1]);
    if (!genreId || seen.has(genreId)) continue;
    const title = oneLine(match[2]);
    if (!title) continue;
    seen.add(genreId);
    genres.push({ title, genreId });
  }
  return genres;
}

function parseFields(infoBlock) {
  const fields = {};
  const re = /<b>\s*([^<:]+?)\s*:\s*<\/b>([\s\S]*?)<\/span>/gi;
  let match;
  while ((match = re.exec(infoBlock))) {
    const key = oneLine(match[1]).toLowerCase();
    if (!key || key in fields) continue;
    fields[key] = oneLine(match[2]);
  }
  return fields;
}

function parseEpisodeList(html, type) {
  const listStart = html.search(/<ul[^>]+id=["']daftarepisode["'][^>]*>/i);
  if (listStart < 0) return [];
  const openEnd = html.indexOf(">", listStart);
  if (openEnd < 0) return [];
  const close = html.indexOf("</ul>", openEnd);
  const block = html.slice(openEnd + 1, close >= 0 ? close : html.length);
  const episodes = [];
  const seen = new Set();
  const re =
    /<span[^>]*class=["'][^"']*\blchx\b[^"']*["'][^>]*>\s*<a\b[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = re.exec(block))) {
    const episodeId = episodeSlugFromHref(match[1]);
    if (!episodeId || seen.has(episodeId)) continue;
    seen.add(episodeId);
    const label = oneLine(match[2]);
    const numMatch = label.match(/episode\s*([\d.]+)/i) || label.match(/^([\d.]+)$/);
    const title = numMatch ? numMatch[1] : type === "Movie" ? "1" : label || "1";
    episodes.push({ title, episodeId });
  }
  return episodes;
}

function parseBatchBlocks(html) {
  const indexes = [];
  const marker = /<div class="soraddlx\b/gi;
  let markerMatch;
  while ((markerMatch = marker.exec(html))) indexes.push(markerMatch.index);

  const blocks = [];
  for (let i = 0; i < indexes.length; i += 1) {
    const start = indexes[i];
    const end = i + 1 < indexes.length ? indexes[i + 1] : html.length;
    const chunk = html.slice(start, end);
    const titleMatch = chunk.match(/<div class="sorattlx">\s*<h3>([\s\S]*?)<\/h3>/i);
    const title = oneLine(titleMatch ? titleMatch[1] : "") || "Download Batch";
    const qualities = [];
    const qRe = /<div class="soraurlx">\s*<strong>([\s\S]*?)<\/strong>([\s\S]*?)<\/div>/gi;
    let qMatch;
    while ((qMatch = qRe.exec(chunk))) {
      const qualityTitle = oneLine(qMatch[1]);
      const urls = [];
      const aRe = /<a\b[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
      let aMatch;
      while ((aMatch = aRe.exec(qMatch[2]))) {
        const url = normalizeUrl(aMatch[1]);
        if (!url) continue;
        urls.push({
          title: oneLine(aMatch[2]) || hostLabel(url),
          url,
        });
      }
      if (qualityTitle && urls.length) qualities.push({ title: qualityTitle, urls });
    }
    if (qualities.length) blocks.push({ title, qualities });
  }
  return blocks;
}

function parseAnimePage(html, animeId) {
  const infoxIndex = html.search(/<div class="infox">/i);
  let infoBlock = "";
  if (infoxIndex >= 0) {
    const rtIndex = html.indexOf('<div class="rt">', infoxIndex);
    infoBlock = html.slice(infoxIndex, rtIndex > infoxIndex ? rtIndex : infoxIndex + 15000);
  }

  const titleMatch = infoBlock.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  let title = oneLine(titleMatch ? titleMatch[1] : "");
  title = title
    .replace(/^Nonton Anime\s+/i, "")
    .replace(/\s+Sub(?:title)?\s*Indo(?:nesia)?\s*$/i, "")
    .trim();
  if (!title) {
    const err = new Error("Anime tidak ditemukan.");
    err.statusCode = 404;
    throw err;
  }

  const altMatch = infoBlock.match(/<span class="alter">([\s\S]*?)<\/span>/i);
  const altTitle = oneLine(altMatch ? altMatch[1] : "");

  const fields = parseFields(infoBlock);
  const genreList = [];
  const seenGenres = new Set();
  const genreRe = /<a\b[^>]+href="[^"]*\/genre\/([^/"]+)\/?"[^>]*>([\s\S]*?)<\/a>/gi;
  let genreMatch;
  while ((genreMatch = genreRe.exec(infoBlock))) {
    const genreId = decodePart(genreMatch[1]);
    if (!genreId || seenGenres.has(genreId)) continue;
    const genreTitle = oneLine(genreMatch[2]);
    if (!genreTitle) continue;
    seenGenres.add(genreId);
    genreList.push({ title: genreTitle, genreId });
  }

  const type = normalizeType(fields["jenis"], "");
  const status = normalizeStatus(fields["status"]);
  const episodeValue = fields["episode"] || "";
  const episodeNumberMatch = episodeValue.match(/\d+/);
  const episodes = episodeNumberMatch ? Number(episodeNumberMatch[0]) : episodeValue;
  const ratingMatch = html.match(/<strong>\s*Rating\s*([\d.]+)\s*<\/strong>/i);
  const score = ratingMatch ? ratingMatch[1] : "";

  const posterMatch =
    html.match(/<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i) ||
    html.match(/<meta\s+content=["']([^"']+)["']\s+property=["']og:image["']/i) ||
    infoBlock.match(/<img[^>]+\bsrc=["']([^"']+)["']/i);
  const poster = normalizeUrl(posterMatch ? posterMatch[1] : "");

  let synopsisHtml = "";
  const synStart = html.indexOf('<div class="sinopsis">');
  if (synStart >= 0) {
    const bottomIndex = html.indexOf('<div class="bottom">', synStart);
    const synEnd = bottomIndex > synStart ? bottomIndex : Math.min(html.length, synStart + 20000);
    synopsisHtml = html.slice(synStart, synEnd);
  }
  const paragraphs = paragraphsFromHtml(synopsisHtml);

  const episodeList = parseEpisodeList(html, type);
  const batchBlocks = parseBatchBlocks(html);
  const batchList = batchBlocks.map((block, index) => ({
    title: block.title,
    batchId: `${animeId}--batch-${index + 1}`,
  }));

  const detail = {
    title,
    poster,
    score: score ? { value: score, users: "" } : "",
    japanese: "",
    synonyms: "",
    english: altTitle,
    status,
    type,
    source: fields["pengarang"] || "",
    duration: fields["durasi"] || "",
    episodes,
    season: fields["musim"] || "",
    studios: fields["studio"] || "",
    producers: fields["produser"] || "",
    aired: fields["rilis"] || "",
    trailer: "",
    synopsis: { paragraphs, connections: [] },
    genreList,
    batchList,
    episodeList,
  };
  return { detail, batchBlocks };
}

function findNavLink(block, rel) {
  const re = /<a\b([^>]*)>/gi;
  let match;
  while ((match = re.exec(block))) {
    const attrs = match[1];
    if (!new RegExp(`rel=["']${rel}["']`, "i").test(attrs)) continue;
    const hrefMatch = attrs.match(/href=["']([^"']+)["']/i);
    if (hrefMatch) return hrefMatch[1];
  }
  return "";
}

function encodeServerId(episodeId, index) {
  return Buffer.from(JSON.stringify({ e: episodeId, i: index }), "utf8").toString(
    "base64url"
  );
}

function parseMirrors(html, episodeId) {
  const mirrors = [];
  const re = /<option[^>]*\bvalue=["']([^"']+)["'][^>]*>([\s\S]*?)<\/option>/gi;
  let match;
  let index = 0;
  while ((match = re.exec(html))) {
    const encoded = decodeEntities(match[1]).trim();
    if (!encoded || encoded.length < 16) continue;
    let decoded = "";
    try {
      decoded = Buffer.from(encoded, "base64").toString("utf8");
    } catch {
      continue;
    }
    if (!/<(?:iframe|video|source)\b/i.test(decoded)) continue;
    const srcMatch =
      decoded.match(/<(?:iframe|source)\b[^>]*\bsrc=["']([^"']+)["']/i) ||
      decoded.match(/\bsrc=["']([^"']+)["']/i);
    const originalUrl = normalizeUrl(srcMatch ? srcMatch[1] : "");
    if (!originalUrl) continue;

    const rawLabel = oneLine(match[2]);
    let quality = rawLabel.replace(/\s*\[\d+\]\s*$/, "").trim() || "Default";
    quality = quality.replace(/&/g, " & ").replace(/\s+/g, " ");
    const streamUrl = transformStreamUrl(originalUrl);
    const downloadUrl = deriveDownloadUrl(originalUrl);
    const host = hostLabel(originalUrl);
    mirrors.push({
      index,
      quality,
      host,
      streamUrl,
      downloadUrl,
      serverId: encodeServerId(episodeId, index),
    });
    index += 1;
  }
  return mirrors;
}

function parseEpisodePage(html, episodeId) {
  const lmIndex = html.indexOf('<div class="lm">');
  const lmBlock = lmIndex >= 0 ? html.slice(lmIndex, lmIndex + 4000) : html;
  const titleMatch = lmBlock.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  let title = oneLine(titleMatch ? titleMatch[1] : "");
  title = title
    .replace(/^Nonton\s+/i, "")
    .replace(/\s+Sub(?:title)?\s*Indo(?:nesia)?\s*$/i, "")
    .trim();
  if (!title) {
    const err = new Error("Episode tidak ditemukan.");
    err.statusCode = 404;
    throw err;
  }

  let animeId = "";
  const infoLinkMatch = lmBlock.match(
    /<a\b[^>]+href=["']([^"']*\/anime\/[^"']+)["']/i
  );
  if (infoLinkMatch) animeId = animeSlugFromHref(infoLinkMatch[1]);

  const posterMatch =
    html.match(/<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i) ||
    html.match(/<meta\s+content=["']([^"']+)["']\s+property=["']og:image["']/i) ||
    html.match(/<div class="tb"[^>]*>[\s\S]*?<img[^>]+\bsrc=["']([^"']+)["']/i);
  const poster = normalizeUrl(posterMatch ? posterMatch[1] : "");

  const yearMatch = html.match(
    /<span class="year">([\s\S]*?)<\/span>\s*<a\b/i
  );
  const releasedOn = yearMatch ? oneLine(yearMatch[1]) : "";

  const mirrors = parseMirrors(html, episodeId);

  const pembedMatch = html.match(
    /id=["']pembed["'][^>]*>[\s\S]*?<iframe\b[^>]*\bsrc=["']([^"']+)["']/i
  );
  let defaultStreamingUrl = transformStreamUrl(pembedMatch ? pembedMatch[1] : "");
  if (!defaultStreamingUrl && mirrors.length) defaultStreamingUrl = mirrors[0].streamUrl;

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

  const downloadQualities = [];
  const downloadMap = new Map();
  for (const mirror of mirrors) {
    if (!downloadMap.has(mirror.quality)) {
      const group = { title: mirror.quality, urls: [] };
      downloadMap.set(mirror.quality, group);
      downloadQualities.push(group);
    }
    if (mirror.downloadUrl) {
      const group = downloadMap.get(mirror.quality);
      const exists = group.urls.some((item) => item.url === mirror.downloadUrl);
      if (!exists) {
        const count = group.urls.filter((item) => item.title === mirror.host).length;
        group.urls.push({
          title: count ? `${mirror.host} ${count + 1}` : mirror.host,
          url: mirror.downloadUrl,
        });
      }
    }
  }

  const navIndex = html.indexOf('<div class="naveps">');
  const navBlock = navIndex >= 0 ? html.slice(navIndex, navIndex + 2500) : "";
  const prevHref = findNavLink(navBlock, "prev");
  const nextHref = findNavLink(navBlock, "next");
  const prevId = prevHref ? episodeSlugFromHref(prevHref) : "";
  const nextId = nextHref ? episodeSlugFromHref(nextHref) : "";
  const prevEpisode = prevId ? { title: "Prev", episodeId: prevId } : null;
  const nextEpisode = nextId ? { title: "Next", episodeId: nextId } : null;

  return {
    title,
    animeId,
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
      formats: downloadQualities.length
        ? [{ title: "MP4", qualities: downloadQualities }]
        : [],
    },
  };
}

/* ---------- Route handlers ---------- */

async function routeHome() {
  const [homeRes, popularRes, movieRes] = await Promise.allSettled([
    fetchHtml("/"),
    fetchHtml("/?pagename=populer"),
    fetchHtml("/?pagename=anime-movie"),
  ]);
  if (homeRes.status === "rejected") throw homeRes.reason;
  const sections = parseHomeSections(homeRes.value);

  let top10 =
    popularRes.status === "fulfilled"
      ? parseCards(popularRes.value, {})
      : [];
  if (!top10.length) top10 = sections.ongoing;
  top10 = top10.map((item, index) => ({ ...item, rank: index + 1 }));

  let movies =
    movieRes.status === "fulfilled"
      ? parseCards(movieRes.value, {
          defaultType: "Movie",
          defaultStatus: "Completed",
        })
      : [];
  if (!movies.length) {
    movies = [...sections.recent, ...sections.ongoing]
      .filter((item) => /movie/i.test(item.type || ""))
      .slice(0, 10);
  }

  return {
    recent: { animeList: sections.recent },
    batch: { animeList: [] },
    movie: { animeList: movies },
    top10: { animeList: top10 },
  };
}

async function routeRecent() {
  const html = await fetchHtml("/");
  return { animeList: parseHomeSections(html).recent };
}

async function routeOngoing() {
  const html = await fetchHtml("/?pagename=anime-sedang-tayang-terbaru");
  return { animeList: parseCards(html, { defaultStatus: "Ongoing" }) };
}

async function routeCompleted() {
  const html = await fetchHtml("/?pagename=selesai-tayang");
  return { animeList: parseCards(html, { defaultStatus: "Completed" }) };
}

async function routeMovies() {
  const html = await fetchHtml("/?pagename=anime-movie");
  return {
    animeList: parseCards(html, {
      defaultType: "Movie",
      defaultStatus: "Completed",
    }),
  };
}

async function routeSchedule() {
  const html = await fetchHtml("/?pagename=jadwal");
  return { days: parseSchedule(html) };
}

async function routeGenres() {
  const html = await fetchHtml("/?pagename=kumpulan-genre-anime-lengkap");
  return { genreList: parseGenres(html) };
}

async function routeGenre(genreId) {
  const html = await fetchHtml(`/?genres=${encodeURIComponent(genreId)}`);
  return { animeList: parseCards(html, {}) };
}

async function routeSearch(q) {
  const query = String(q || "").trim();
  if (!query) return { animeList: [] };
  const html = await fetchHtml(`/?s=${encodeURIComponent(query)}`);
  return { animeList: parseCards(html, {}) };
}

async function fetchAnimeHtml(animeId) {
  try {
    return await fetchHtml(`/?anime=${encodeURIComponent(animeId)}`);
  } catch {
    return fetchHtml(`/anime/${encodeURIComponent(animeId)}/`);
  }
}

async function fetchEpisodeHtml(episodeId) {
  try {
    return await fetchHtml(
      `/?name=${encodeURIComponent(episodeId)}&post_type=post&preview=true`
    );
  } catch {
    return fetchHtml(`/${encodeURIComponent(episodeId)}/`);
  }
}

async function routeAnime(animeId) {
  const html = await fetchAnimeHtml(animeId);
  return parseAnimePage(html, animeId).detail;
}

async function routeEpisode(episodeId) {
  const html = await fetchEpisodeHtml(episodeId);
  return parseEpisodePage(html, episodeId);
}

async function routeBatch(batchId) {
  const match = batchId.match(/^(.*)--batch-(\d+)$/);
  if (!match) {
    const err = new Error("Batch tidak ditemukan.");
    err.statusCode = 404;
    throw err;
  }
  const animeId = match[1];
  const index = Number(match[2]) - 1;
  const html = await fetchAnimeHtml(animeId);
  const { detail, batchBlocks } = parseAnimePage(html, animeId);
  const block = batchBlocks[index];
  if (!block) {
    const err = new Error("Batch tidak ditemukan.");
    err.statusCode = 404;
    throw err;
  }
  return {
    title: block.title,
    poster: detail.poster,
    synopsis: detail.synopsis,
    genreList: detail.genreList,
    status: detail.status,
    type: detail.type,
    score: detail.score,
    animeId,
    downloadUrl: {
      formats: [{ title: "MP4", qualities: block.qualities }],
    },
  };
}

async function routeServer(serverId) {
  let payload = null;
  try {
    const decoded = Buffer.from(serverId, "base64url").toString("utf8");
    payload = JSON.parse(decoded);
  } catch {
    payload = null;
  }

  if (isFilmPayload(payload)) return resolveFilmServer(payload);
  if (isBackupPayload(payload)) return resolveBackupServer(payload);

  const looksLikePrimaryId =
    payload &&
    typeof payload === "object" &&
    typeof payload.e === "string" &&
    Number.isInteger(Number(payload.i));

  if (!looksLikePrimaryId) {
    return fetchFallbackData(`/server/${encodeURIComponent(serverId)}`);
  }

  const episodeId = String(payload.e || "");
  const index = Number(payload.i);
  if (!episodeId || /[\/\\]|\.\./.test(episodeId) || !Number.isInteger(index) || index < 0) {
    const err = new Error("Server tidak ditemukan.");
    err.statusCode = 404;
    throw err;
  }
  const html = await fetchEpisodeHtml(episodeId);
  const mirrors = parseMirrors(html, episodeId);
  const mirror = mirrors.find((item) => item.index === index);
  if (!mirror || !mirror.streamUrl) {
    const err = new Error("Server tidak ditemukan.");
    err.statusCode = 404;
    throw err;
  }
  return { url: mirror.streamUrl };
}

async function routePrimary(parts, params) {
  if (parts.length === 1 && parts[0] === "home") return routeHome();
  if (parts.length === 1 && parts[0] === "recent") return routeRecent();
  if (parts.length === 1 && parts[0] === "ongoing") return routeOngoing();
  if (parts.length === 1 && parts[0] === "completed") return routeCompleted();
  if (parts.length === 1 && parts[0] === "movies") return routeMovies();
  if (parts.length === 1 && parts[0] === "schedule") return routeSchedule();
  if (parts.length === 1 && parts[0] === "genres") return routeGenres();
  if (parts.length === 2 && parts[0] === "genres") return routeGenre(parts[1]);
  if (parts.length === 1 && parts[0] === "search") return routeSearch(params.get("q") || "");
  if (parts.length === 2 && parts[0] === "anime") return routeAnime(parts[1]);
  if (parts.length === 2 && parts[0] === "episode") return routeEpisode(parts[1]);
  if (parts.length === 2 && parts[0] === "batch") return routeBatch(parts[1]);
  return null;
}

function shouldUseFallback(parts, data, params) {
  if (!data || typeof data !== "object") return true;
  const first = parts[0];

  if (first === "home") {
    const groups = [data.recent, data.top10, data.movie];
    return !groups.some((group) => (group?.animeList || []).length > 0);
  }
  if (first === "schedule") {
    return !(data.days || []).some((day) => (day.animeList || []).length > 0);
  }
  if (first === "genres") {
    if (parts.length === 1) return !(data.genreList || []).length;
    return !(data.animeList || []).length;
  }
  if (["recent", "ongoing", "completed", "movies"].includes(first)) {
    return !(data.animeList || []).length;
  }
  if (first === "search") {
    if (!String(params.get("q") || "").trim()) return false;
    return !(data.animeList || []).length;
  }
  if (first === "anime") return !data.title;
  if (first === "episode") {
    const hasServer = (data.server?.qualities || []).some(
      (quality) => (quality.serverList || []).length > 0
    );
    return !data.title || !hasServer;
  }
  if (first === "batch") {
    return !(data.downloadUrl?.formats || []).length;
  }
  return false;
}

/* ---------- Entrypoint ---------- */

export default async function handler(req, res) {
  try {
    const url = new URL(req.url, "http://localhost");
    const rawPath = url.searchParams.get("path") || "";

    if (
      !rawPath.startsWith("/") ||
      rawPath.includes("..") ||
      /[\u0000-\u001f\u007f\s\\?#]/.test(rawPath) ||
      rawPath.length > 2048
    ) {
      return res.status(400).json({ status: "error", message: "Permintaan tidak valid." });
    }

    const parts = rawPath
      .replace(/^\/+|\/+$/g, "")
      .split("/")
      .map(decodePart);

    const params = new URLSearchParams(url.searchParams);
    params.delete("path");

    const filmParts = parts[0] === "film" ? parts.slice(1) : null;
    const isFilmEndpoint = Boolean(
      filmParts &&
        ((filmParts.length === 1 &&
          ["home", "list", "search", "genres", "platforms"].includes(filmParts[0])) ||
          (filmParts.length === 2 &&
            ["detail", "episode", "genres", "server"].includes(filmParts[0])))
    );
    const hasBackupId =
      ["anime", "episode", "genres"].includes(parts[0]) &&
      parts.length === 2 &&
      typeof parts[1] === "string" &&
      parts[1].startsWith("x:");

    let data;
    if (parts.length === 2 && parts[0] === "server") {
      data = await routeServer(parts[1]);
    } else if (isFilmEndpoint) {
      data = await routeDrakor(filmParts, params);
      if (data === null) {
        return res.status(404).json({ status: "error", message: "Endpoint tidak ditemukan." });
      }
    } else if (hasBackupId) {
      data = await routeBackup(parts, params);
      if (data === null) {
        return res.status(404).json({ status: "error", message: "Data tidak ditemukan." });
      }
    } else {
      const fallbackPath = `/${parts.map(encodeURIComponent).join("/")}`;
      const isKnownEndpoint = [
        ["home"],
        ["recent"],
        ["ongoing"],
        ["completed"],
        ["movies"],
        ["schedule"],
        ["genres"],
        ["genres", parts[1]],
        ["search"],
        ["anime", parts[1]],
        ["episode", parts[1]],
        ["batch", parts[1]],
      ].some((pattern) => {
        if (pattern.length !== parts.length) return false;
        return pattern.every((value, index) => value === undefined || value === parts[index]);
      });

      if (!isKnownEndpoint) {
        return res.status(404).json({ status: "error", message: "Endpoint tidak ditemukan." });
      }

      let candidate = null;
      let lastError = null;
      try {
        const primary = await routePrimary(parts, params);
        if (primary !== null && primary !== undefined) {
          candidate = primary;
          if (!shouldUseFallback(parts, primary, params)) data = primary;
        }
      } catch (err) {
        lastError = err;
      }

      if (data === undefined) {
        try {
          const fallback = await fetchFallbackData(fallbackPath, params);
          if (fallback !== null && fallback !== undefined) {
            if (candidate === null) candidate = fallback;
            if (!shouldUseFallback(parts, fallback, params)) data = fallback;
          }
        } catch (err) {
          lastError = err;
        }
      }

      if (data === undefined) {
        try {
          const backup = await routeBackup(parts, params);
          if (backup !== null && backup !== undefined) {
            if (candidate === null) candidate = backup;
            if (!shouldUseFallback(parts, backup, params)) data = backup;
          }
        } catch (err) {
          lastError = err;
        }
      }

      if (data === undefined) {
        if (candidate !== null) data = candidate;
        else throw lastError || new Error("Data tidak ditemukan.");
      }
    }

    data = sanitizeResponseData(data);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    return res.status(200).json({ status: "success", message: "", data });
  } catch (err) {
    if (err && (err.name === "AbortError" || err.code === "ABORT_ERR")) {
      return res.status(504).json({
        status: "error",
        message: "Sumber data terlalu lama merespons. Coba lagi beberapa saat.",
        detail: "timeout",
      });
    }
    if (err && Number(err.statusCode) === 404) {
      return res.status(404).json({
        status: "error",
        message: "Data tidak ditemukan.",
      });
    }
    if (err && Number(err.statusCode) >= 400 && Number(err.statusCode) < 500) {
      return res.status(404).json({
        status: "error",
        message: "Data tidak ditemukan.",
      });
    }
    return res.status(502).json({
      status: "error",
      message: "Gagal mengambil data. Coba lagi beberapa saat.",
    });
  }
}
