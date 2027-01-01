// Vercel Serverless Function: proxy data internal aplikasi.
// File ini berjalan di server; browser hanya memanggil /api/data?path=...

const UPSTREAM_BASE = Buffer.from(
  "aHR0cHM6Ly93d3cuc2Fua2F2b2xsZXJlaS53ZWIuaWQvYW5pbWUvc2FtZWhhZGFrdQ==",
  "base64"
).toString("utf8");

export default async function handler(req, res) {
  try {
    const url = new URL(req.url, "http://localhost");
    const path = url.searchParams.get("path") || "";

    if (!/^\/[a-zA-Z0-9\-_/]+$/.test(path) || path.includes("..")) {
      return res.status(400).json({ status: "error", message: "Permintaan tidak valid." });
    }

    const params = new URLSearchParams(url.searchParams);
    params.delete("path");
    const qs = params.toString();
    const target = `${UPSTREAM_BASE}${path}${qs ? `?${qs}` : ""}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);

    let upstream;
    try {
      upstream = await fetch(target, {
        headers: {
          "user-agent": "Mozilla/5.0 (compatible; Animeku/1.0)",
          accept: "application/json",
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    const body = await upstream.text();
    res.setHeader(
      "Content-Type",
      upstream.headers.get("content-type") || "application/json; charset=utf-8"
    );
    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    return res.status(upstream.status).send(body);
  } catch (err) {
    return res.status(502).json({
      status: "error",
      message: "Gagal mengambil data. Coba lagi beberapa saat.",
      detail: err && err.name === "AbortError" ? "timeout" : undefined,
    });
  }
}
