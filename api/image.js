// Vercel Serverless Function: proxy gambar internal aplikasi.
// Hanya host gambar yang diizinkan yang dapat diteruskan.

const ALLOWED_HOSTS = new Set(
  [
    "aTAud3AuY29t",
    "aTEud3AuY29t",
    "aTIud3AuY29t",
    "aTMud3AuY29t",
    "aS53cC5jb20=",
    "djE4LmFuaW1hc3UuZG9n",
    "c2FtZWhhZGFrdS5jYXNh",
    "c2FtZWhhZGFrdS5jYXJl",
    "Y2RuLm15YW5pbWVsaXN0Lm5ldA==",
    "Y2FjaGUyLWVib29ramFwYW4uYWthbWFpemVkLm5ldA==",
    "aTQud3AuY29t",
    "YW5vYm95Lm9yLmF0",
    "cG9zdGVyLmFzc2V0c3kuZGU=",
    "dHYyLmxheWFya2FjYTIxLmRhZA==",
    "b250eS53ZWJzaXRl",
    "bGsyMW9mZmljaWFsLmNsb3Vk",
    "bGsyMXN0YXRpYy5idXp6",
    "czAubGsyMXN0YXRpYy5idXp6",
    "YXNzZXRzLm5vbnRvbmRyYWtvci53ZWIuaWQ=",
    "ZHVuaWEyMS5ldS5vcmc=",
    "YXBpLm5vbnRvbmRyYWtvci53ZWIuaWQ=",
    "ZHJha29yaWQubXkuaWQ=",
    "aW1nLnNuc3NiLmNvbQ==",
    "aW1nLmhlaGVrYW5nLmNvbQ==",
    "aW1nLmxva2xvay5zaXRl",
  ].map((value) => Buffer.from(value, "base64").toString("utf8"))
);

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

function normalizeHost(hostname) {
  return String(hostname || "").toLowerCase().replace(/^www\./, "");
}

function decodeTarget(value) {
  try {
    const raw = Buffer.from(String(value || ""), "base64url").toString("utf8");
    const url = new URL(raw);
    if (!/^https?:$/.test(url.protocol)) return null;
    if (url.username || url.password) return null;
    if (!ALLOWED_HOSTS.has(normalizeHost(url.hostname))) return null;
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

    const fetchImage = async (url) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      try {
        return await fetch(url.toString(), {
          headers: {
            "user-agent": USER_AGENT,
            accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
            referer: `${url.origin}/`,
          },
          redirect: "follow",
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
    };

    let upstream = null;
    try {
      upstream = await fetchImage(target);
    } catch {
      upstream = null;
    }
    if ((!upstream || !upstream.ok) && target.protocol === "https:") {
      try {
        const fallback = new URL(target.toString());
        fallback.protocol = "http:";
        const retry = await fetchImage(fallback);
        if (retry.ok || !upstream) upstream = retry;
      } catch {
        // pakai hasil pertama
      }
    }

    if (!upstream || !upstream.ok) {
      return res.status(502).json({ status: "error", message: "Gambar tidak tersedia." });
    }

    const contentType = upstream.headers.get("content-type") || "";
    if (!/^image\//i.test(contentType)) {
      return res.status(502).json({ status: "error", message: "Gambar tidak tersedia." });
    }

    const declaredLength = Number(upstream.headers.get("content-length") || 0);
    if (declaredLength > 8 * 1024 * 1024) {
      return res.status(413).json({ status: "error", message: "Gambar terlalu besar." });
    }

    const buffer = Buffer.from(await upstream.arrayBuffer());
    if (buffer.length > 8 * 1024 * 1024) {
      return res.status(413).json({ status: "error", message: "Gambar terlalu besar." });
    }

    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Length", String(buffer.length));
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800");
    return res.status(200).send(buffer);
  } catch {
    return res.status(502).json({ status: "error", message: "Gambar tidak tersedia." });
  }
}
