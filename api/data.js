// Vercel Serverless Function: proxy data internal aplikasi.
// File ini berjalan di server; browser hanya memanggil /api/data?path=...

const UPSTREAM_BASE = Buffer.from(
  "aHR0cHM6Ly93d3cuc2Fua2F2b2xsZXJlaS53ZWIuaWQvYW5pbWUvc2FtZWhhZGFrdQ==",
  "base64"
).toString("utf8");

const SOURCE_URL_KEY = Buffer.from("c2FtZWhhZGFrdVVybA==", "base64").toString("utf8");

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
          "user-agent": "Mozilla/5.0 (compatible; Animekuy/1.0)",
          accept: "application/json",
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    let body = await upstream.text();
    const contentType = upstream.headers.get("content-type") || "application/json; charset=utf-8";

    // Bersihkan metadata sumber dari respons agar tidak ikut terekspos ke klien.
    if (contentType.includes("json")) {
      try {
        const json = JSON.parse(body);
        const scrub = (node) => {
          if (Array.isArray(node)) {
            node.forEach(scrub);
            return;
          }
          if (node && typeof node === "object") {
            delete node.creator;
            delete node[SOURCE_URL_KEY];
            delete node.href;
            Object.keys(node).forEach((key) => scrub(node[key]));
          }
        };
        scrub(json);
        body = JSON.stringify(json);
      } catch {
        // biarkan body asli jika bukan JSON valid
      }
    }

    res.setHeader("Content-Type", contentType);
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
