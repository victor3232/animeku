// Vercel Serverless Function: proksi media streaming internal aplikasi.
// URL asli dienkode; hanya host yang diizinkan yang dapat diteruskan.

const ALLOWED_HOSTS = new Set(
  [
    "YXBpLm5vbnRvbmRyYWtvci53ZWIuaWQ=",
    "ZHJha29yLmNj",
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

    const headers = {
      "user-agent": USER_AGENT,
      accept: "*/*",
      referer: `${target.origin}/`,
    };
    if (req.headers?.range) headers.range = req.headers.range;

    let upstream = null;
    try {
      upstream = await fetch(target.toString(), {
        headers,
        redirect: "follow",
      });
    } catch {
      upstream = null;
    }

    if ((!upstream || !upstream.ok) && target.protocol === "https:") {
      try {
        const fallback = new URL(target.toString());
        fallback.protocol = "http:";
        const retryHeaders = { ...headers, referer: `${fallback.origin}/` };
        const retry = await fetch(fallback.toString(), {
          headers: retryHeaders,
          redirect: "follow",
        });
        if (retry.ok || !upstream) upstream = retry;
      } catch {
        // pakai hasil pertama
      }
    }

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
