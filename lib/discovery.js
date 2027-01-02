// Utilitas deteksi alamat sumber saat domain berubah.
// Semua alamat berasal dari data yang dikonfigurasi dalam base64 di modul masing-masing.

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export function isPrivateDiscoveryHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "0.0.0.0" ||
    host === "[::1]" ||
    host === "::1"
  ) {
    return true;
  }
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) {
    return true;
  }
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  return false;
}

export function originFromUrl(raw, fallback = "") {
  try {
    const url = new URL(String(raw || ""));
    if (!/^https?:$/.test(url.protocol)) return fallback;
    if (isPrivateDiscoveryHost(url.hostname)) return fallback;
    return url.origin;
  } catch {
    return fallback;
  }
}

export function normalizeDiscoveryBase(raw, origin) {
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

export async function fetchDiscoveryResource(url, timeout = 4500) {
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
    const text = await response.text().catch(() => "");
    const finalUrl = response.url || url;
    let origin = "";
    try {
      origin = originFromUrl(finalUrl);
    } catch {
      origin = "";
    }
    return {
      ok: Boolean(response.ok),
      status: Number(response.status || 0),
      text,
      url: finalUrl,
      origin,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function discoveryScriptUrls(html, origin) {
  const rows = [];
  const seen = new Set();
  for (const match of String(html || "").matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)) {
    try {
      const url = new URL(match[1], `${origin}/`);
      if (!/^https?:$/.test(url.protocol)) continue;
      if (isPrivateDiscoveryHost(url.hostname)) continue;
      const host = url.hostname.toLowerCase();
      if (
        host.includes("googletagmanager") ||
        host.includes("google-analytics") ||
        host.includes("cloudflareinsights")
      ) {
        continue;
      }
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

export function findDiscoveryBase(text, patterns, origin) {
  for (const pattern of patterns) {
    const match = String(text || "").match(pattern);
    if (!match || !match[1]) continue;
    const base = normalizeDiscoveryBase(match[1], origin);
    if (base) return base;
  }
  return "";
}

export function extractCanonicalOrigin(html, fallbackOrigin = "") {
  const text = String(html || "");
  const patterns = [
    /<link\b[^>]*rel=["']https:\/\/api\.w\.org\/["'][^>]*href=["']([^"']+)["']/i,
    /<link\b[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)["']/i,
    /<meta\b[^>]*property=["']og:url["'][^>]*content=["']([^"']+)["']/i,
    /<meta\b[^>]*http-equiv=["']refresh["'][^>]*content=["'][^"']*url=([^"';]+)/i,
    /(?:location\.href|location\.replace)\s*(?:=|\()\s*["'](https?:\/\/[^"']+)["']/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (!match || !match[1]) continue;
    const origin = originFromUrl(match[1]);
    if (origin) return origin;
  }
  return fallbackOrigin;
}
