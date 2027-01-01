// Vercel Serverless Function: proksi media streaming internal aplikasi.
// URL asli dienkode; hanya host yang diizinkan yang dapat diteruskan.

const ALLOWED_HOSTS = new Set(
  [
    "YXBpLm5vbnRvbmRyYWtvci53ZWIuaWQ=",
    "ZHJha29yLmNj",
    "c3VicGxheXRzLmNvbQ==",
    "c25zc2IuY29t",
    "bG9rbG9rLnR2",
    "bG9rbG9rLmNvbQ==",
  ].map((value) => Buffer.from(value, "base64").toString("utf8"))
);

const NO_REFERER_HOSTS = new Set(
  [
    "c3VicGxheXRzLmNvbQ==",
    "bG9rbG9rLnR2",
    "bG9rbG9rLmNvbQ==",
  ].map((value) => Buffer.from(value, "base64").toString("utf8"))
);

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

function normalizeHost(hostname) {
  return String(hostname || "").toLowerCase().replace(/^www\./, "");
}

function isAllowedHost(hostname) {
  const host = normalizeHost(hostname);
  if (ALLOWED_HOSTS.has(host)) return true;
  return [...ALLOWED_HOSTS].some((allowed) => host.endsWith(`.${allowed}`));
}

function decodeTarget(value) {
  try {
    const raw = Buffer.from(String(value || ""), "base64url").toString("utf8");
    const url = new URL(raw);
    if (!/^https?:$/.test(url.protocol)) return null;
    if (url.username || url.password) return null;
    if (!isAllowedHost(url.hostname)) return null;
    return url;
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  try {
    const url = new URL(req.url, "http://localhost");
    const target = decodeTarget(url.searchParams.get("u") || "");
    if (!target) {
      return res.status(400).json({ status: "error", message: "Permintaan tidak valid." });
    }

    const host = normalizeHost(target.hostname);
    const skipReferer = [...NO_REFERER_HOSTS].some(
      (allowed) => host === allowed || host.endsWith(`.${allowed}`)
    );
    const headers = {
      "user-agent": USER_AGENT,
      accept: "*/*",
      ...(skipReferer ? {} : { referer: `${target.origin}/` }),
    };

    const fetchUpstream = async (url, extraHeaders = {}) => {
      try {
        return await fetch(url.toString(), {
          headers: { ...headers, ...extraHeaders },
          redirect: "follow",
        });
      } catch {
        return null;
      }
    };

    const fetchWithFallback = async (extraHeaders = {}) => {
      let upstream = await fetchUpstream(target, extraHeaders);
      if ((!upstream || !upstream.ok) && target.protocol === "https:") {
        try {
          const fallback = new URL(target.toString());
          fallback.protocol = "http:";
          const retryHeaders = {
            ...extraHeaders,
            ...(skipReferer ? {} : { referer: `${fallback.origin}/` }),
          };
          const retry = await fetch(fallback, retryHeaders);
          if (retry.ok || !upstream) upstream = retry;
        } catch {
          // pakai hasil pertama
        }
      }
      return upstream;
    };

    const isHlsPlaylist = /\.m3u8?$/i.test(target.pathname);

    if (isHlsPlaylist) {
      const playlistRes = await fetchWithFallback();
      const playlistType = playlistRes?.headers.get("content-type") || "";
      if (!playlistRes || !playlistRes.ok) {
        return res.status(502).json({ status: "error", message: "Media tidak tersedia." });
      }
      if (!/mpegurl|m3u/i.test(playlistType)) {
        return res.status(502).json({ status: "error", message: "Media tidak tersedia." });
      }
      const text = await playlistRes.text();
      const encodeTarget = (value) =>
        Buffer.from(String(value), "utf8").toString("base64url");
      const rewritten = text
        .split(/\r?\n/)
        .map((line) => {
          const trimmed = line.trim();
          if (!trimmed) return line;
          if (trimmed.startsWith("#")) {
            return line.replace(/URI="([^"]+)"/g, (match, uri) => {
              try {
                const absolute = new URL(uri, target).toString();
                return `URI="/api/media?u=${encodeTarget(absolute)}"`;
              } catch {
                return match;
              }
            });
          }
          try {
            const absolute = new URL(trimmed, target).toString();
            return `/api/media?u=${encodeTarget(absolute)}`;
          } catch {
            return line;
          }
        })
        .join("\n");
      res.setHeader("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8");
      res.setHeader("Cache-Control", "public, max-age=60, s-maxage=60");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.status(200);
      if (req.method === "HEAD") return res.end();
      return res.end(rewritten);
    }

    if (req.headers?.range) headers.range = req.headers.range;
    let upstream = await fetchWithFallback();

    if (!upstream || !upstream.ok) {
      return res.status(502).json({ status: "error", message: "Media tidak tersedia." });
    }

    const contentType = upstream.headers.get("content-type") || "application/octet-stream";
    if (!/^(?:video\/|application\/octet-stream)/i.test(contentType)) {
      return res.status(502).json({ status: "error", message: "Media tidak tersedia." });
    }

    res.setHeader("Content-Type", contentType);
    for (const header of ["content-length", "content-range", "accept-ranges", "last-modified", "etag"]) {
      const value = upstream.headers.get(header);
      if (value) res.setHeader(header.replace(/(^|-)([a-z])/g, (m, a, b) => a + b.toUpperCase()), value);
    }
    if (!upstream.headers.get("accept-ranges")) res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800");
    res.setHeader("X-Content-Type-Options", "nosniff");

    res.status(upstream.status === 206 ? 206 : 200);
    if (req.method === "HEAD" || !upstream.body) {
      return res.end();
    }

    const reader = upstream.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || !value.length) continue;
      const chunk = Buffer.from(value);
      const canContinue = res.write ? res.write(chunk) : false;
      if (res.write && canContinue === false && res.once) {
        await new Promise((resolve) => res.once("drain", resolve));
      }
      if (!res.write) {
        // fallback untuk adapter respons sederhana
        res.end(chunk);
        return;
      }
    }
    return res.end();
  } catch {
    try {
      return res.status(502).json({ status: "error", message: "Media tidak tersedia." });
    } catch {
      return undefined;
    }
  }
}
