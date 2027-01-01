// Server lokal untuk development (meniru static + /api/data di Vercel)
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import handler from "./api/data.js";
import imageHandler from "./api/image.js";
import goHandler from "./api/go.js";
import mediaHandler from "./api/media.js";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const PORT = Number(process.env.PORT || 3000);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function wrapRes(res) {
  return {
    setHeader: (k, v) => res.setHeader(k, v),
    status(code) {
      res.statusCode = code;
      return this;
    },
    send(body) {
      res.end(body);
      return this;
    },
    write(chunk) {
      return res.write(chunk);
    },
    end(chunk) {
      res.end(chunk);
      return this;
    },
    once(event, listener) {
      res.once(event, listener);
      return this;
    },
    json(obj) {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify(obj));
      return this;
    },
  };
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);

    if (url.pathname === "/api/data") {
      await handler(req, wrapRes(res));
      return;
    }

    if (url.pathname === "/api/image" || url.pathname === "/api/image.js") {
      await imageHandler(req, wrapRes(res));
      return;
    }

    if (url.pathname === "/api/go" || url.pathname === "/api/go.js") {
      await goHandler(req, wrapRes(res));
      return;
    }

    if (url.pathname === "/api/media" || url.pathname === "/api/media.js") {
      await mediaHandler(req, wrapRes(res));
      return;
    }

    let pathname = decodeURIComponent(url.pathname);
    if (pathname === "/") pathname = "/index.html";
    const filePath = normalize(join(ROOT, pathname));
    if (!filePath.startsWith(ROOT)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    try {
      const info = await stat(filePath);
      if (info.isDirectory()) throw new Error("dir");
      const data = await readFile(filePath);
      res.writeHead(200, {
        "Content-Type": MIME[extname(filePath)] || "application/octet-stream",
        "Cache-Control": "no-cache",
      });
      res.end(data);
    } catch {
      // SPA fallback ke index.html
      const html = await readFile(join(ROOT, "index.html"));
      res.writeHead(200, { "Content-Type": MIME[".html"] });
      res.end(html);
    }
  } catch (err) {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Internal Server Error: " + err.message);
  }
});

server.listen(PORT, () => {
  console.log(`Animekuy dev server: http://localhost:${PORT}`);
});
