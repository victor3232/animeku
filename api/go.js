// Vercel Serverless Function: pengalih tautan unduhan internal aplikasi.
// URL asli dienkode dan hanya host yang diizinkan yang dapat diteruskan.

const ALLOWED_HOSTS = new Set(
  [
    "YWNlZmlsZS5jbw==",
    "ZmlsZWRvbi5jbw==",
    "Z29maWxlLmlv",
    "bGltZXdpcmUuY29t",
    "bWVnYS5ueg==",
    "bWlyLmNy",
    "bW9yZW5jaXVzLmNvbQ==",
    "cGl4ZWxkcmFpbi5jb20=",
    "cGxheWVyLmFieXNzcGxheWVyLmNvbQ==",
    "dmlkaGlkZXByby5jb20=",
    "YmxvZ2dlci5jb20=",
    "bWVkaWFmaXJlLmNvbQ==",
    "eW91cnVwbG9hZC5jb20=",
    "ZHJpdmUuZ29vZ2xlLmNvbQ==",
    "ZHJpdmUudXNlcmNvbnRlbnQuZ29vZ2xlLmNvbQ==",
    "bXlnYXZpbGFuLW15LnNoYXJlcG9pbnQuY29t",
    "bGlua2JveC50bw==",
    "MTAyNHRlcmEuY29t",
    "dGVyYWJveC5jb20=",
    "aHhmaWxlLmNv",
    "bmFuaWZpbGUuY29t",
    "ZmVtYmVkLmNvbQ==",
    "ZmV1cmwuY29t",
    "dmlkb3phLm5ldA==",
    "dmlkb3phLmNv",
    "YmVzdHguc3RyZWFt",
    "c2hvcnQuaW5r",
    "YWJ5c3NwbGF5ZXIuY29t",
    "dXNlcnZpZGVvLnh5eg==",
    "dXNlcnZpZGVvLm5hbmltZS54eXo=",
    "bmFuaW1lLmlu",
    "b2sucnU=",
    "ZGFpbHltb3Rpb24uY29t",
    "eW91dHViZS5jb20=",
    "eW91dHUuYmU=",
    "b3VvLmlv",
  ].map((value) => Buffer.from(value, "base64").toString("utf8"))
);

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
      return res.status(400).json({ status: "error", message: "Tautan tidak valid." });
    }
    res.setHeader("Location", target.toString());
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.status(302).send("");
  } catch {
    return res.status(400).json({ status: "error", message: "Tautan tidak valid." });
  }
}
