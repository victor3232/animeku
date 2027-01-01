const app = document.getElementById("app");
const toastEl = document.getElementById("toast");
const searchForm = document.getElementById("search-form");
const searchInput = document.getElementById("search-input");

let renderToken = 0;
let toastTimer = null;
let heroTimer = null;

/* ---------- Helpers ---------- */

function decodeEntities(value) {
  return String(value ?? "")
    .replace(/&#0*38;/g, "&")
    .replace(/&amp;/g, "&")
    .replace(/&#0*39;|&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
}

function esc(value) {
  return decodeEntities(value).replace(/[&<>"']/g, (c) => {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

function safeUrl(value) {
  const raw = decodeEntities(value || "").trim();
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return esc(raw);
  return "";
}

// Pakai resolusi asli gambar (hapus suffix ukuran WordPress seperti -300x169)
// agar thumbnail tidak pecah saat ditampilkan.
function posterUrl(value) {
  const raw = decodeEntities(value || "").trim();
  if (!raw) return "";
  try {
    const url = new URL(raw);
    url.pathname = url.pathname.replace(/-\d+x\d+(?=\.(?:jpe?g|png|webp)$)/i, "");
    return esc(url.toString());
  } catch {
    return safeUrl(raw);
  }
}

function scoreValue(score) {
  if (!score) return "";
  if (typeof score === "object") return score.value || "";
  return String(score).replace(/^★\s*/, "");
}

function truncate(value, max = 220) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? text.slice(0, max - 1).trim() + "…" : text;
}

function toast(message) {
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, 3200);
}

async function api(path, params = {}) {
  const qs = new URLSearchParams({ path });
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") qs.set(key, String(value));
  }

  let res;
  try {
    res = await fetch(`/api/data?${qs.toString()}`);
  } catch {
    throw new Error("Tidak dapat terhubung ke server.");
  }

  let payload;
  try {
    payload = await res.json();
  } catch {
    throw new Error("Respon server tidak valid.");
  }

  if (!res.ok || payload.status === "error" || !payload.data) {
    throw new Error(payload.message || `Gagal memuat data (HTTP ${res.status}).`);
  }
  return payload.data;
}

/* ---------- Shared views ---------- */

function skeletonGrid(count = 12) {
  return `<div class="skeleton-grid">${Array.from({ length: count })
    .map(() => '<div class="skeleton skeleton-card"></div>')
    .join("")}</div>`;
}

function errorView(message) {
  return `<div class="error-box">
    <p>⚠️ ${esc(message || "Terjadi kesalahan.")}</p>
    <button class="btn btn-primary" id="retry-btn" type="button">Coba Lagi</button>
  </div>`;
}

function bindRetry() {
  const btn = document.getElementById("retry-btn");
  if (btn) btn.addEventListener("click", () => handleRoute());
}

function statusRibbon(item, tab, isEpisode) {
  const status = String(item.status ?? "").trim().toLowerCase();
  let key = status;
  if (tab === "recent") key = "terbaru";
  else if (!["completed", "ongoing", "failed"].includes(status)) {
    if (tab === "schedule") key = "jadwal";
    else if (tab === "ongoing" || tab === "completed") key = tab;
    else if (isEpisode || item.episodeId) key = "episode";
    else key = "anime";
  }
  return `<span class="status-ribbon status-ribbon--${key}">${key}</span>`;
}

function animeCard(item, options = {}) {
  const rawType = String(item.type || "");
  const isEpisode = /^Eps\b/i.test(rawType);
  let href;

  if (options.tab === "recent" && item.episodeId) {
    href = `#/episode/${encodeURIComponent(item.episodeId)}`;
  } else if (isEpisode) {
    href = `#/episode/${encodeURIComponent(item.animeId)}`;
  } else {
    href = `#/anime/${encodeURIComponent(item.animeId)}`;
  }

  const poster = posterUrl(item.poster);
  const typeLabel = isEpisode ? "TV" : rawType || "TV";
  const typeClass = /movie/i.test(typeLabel) ? "movie" : "";
  let epLabel = item.status || item.releasedOn || typeLabel;
  if (options.tab === "schedule" && item.estimation) epLabel = item.estimation;
  else if (isEpisode) epLabel = rawType;
  else if (item.episodes) epLabel = `Eps ${item.episodes}`;
  else if (typeClass === "movie") epLabel = "Movie";
  const meta = item.score
    ? `★ ${esc(scoreValue(item.score))}`
    : item.releasedOn
      ? esc(item.releasedOn)
      : item.releaseDate
        ? esc(item.releaseDate)
        : item.status
          ? esc(item.status)
          : "";

  return `<article class="card">
    <a class="card-link" href="${href}">
      <div class="poster">
        ${poster ? `<img loading="lazy" referrerpolicy="no-referrer" src="${poster}" alt="${esc(item.title)}" onerror="this.remove()">` : ""}
        <span class="type-badge ${typeClass}">${esc(typeLabel)}</span>
        ${statusRibbon(item, options.tab, isEpisode)}
        <span class="play-overlay"><span class="play-circle">▶</span></span>
        <div class="poster-footer">
          <span class="ep-badge">${esc(epLabel)}</span>
          <span class="sub-badge">Sub</span>
        </div>
      </div>
      <div class="card-body">
        <h3 class="card-title">${esc(item.title)}</h3>
        <p class="card-meta">${meta}</p>
      </div>
    </a>
  </article>`;
}

function trendRow(item, index = 0, isMovie = false) {
  const poster = posterUrl(item.poster);
  const meta = item.score
    ? `★ ${esc(scoreValue(item.score))}`
    : esc(item.releaseDate || item.releasedOn || item.status || "");
  return `<a class="trend-item" href="#/anime/${encodeURIComponent(item.animeId)}">
    ${isMovie ? "" : `<span class="trend-rank">${index + 1}</span>`}
    ${poster ? `<img class="trend-thumb" loading="lazy" referrerpolicy="no-referrer" src="${poster}" alt="${esc(item.title)}" onerror="this.remove()">` : `<span class="trend-thumb"></span>`}
    <div class="trend-info">
      <div class="trend-title">${esc(item.title)}</div>
      <div class="trend-score">${meta}</div>
    </div>
  </a>`;
}

function initHero() {
  const slides = Array.from(document.querySelectorAll(".hero-slide"));
  const dots = Array.from(document.querySelectorAll(".hero-dot"));
  if (slides.length <= 1 || dots.length === 0) return;

  let index = 0;
  const show = (next) => {
    index = next;
    slides.forEach((slide, i) => slide.classList.toggle("active", i === index));
    dots.forEach((dot, i) => dot.classList.toggle("active", i === index));
  };
  const restart = () => {
    if (heroTimer) clearInterval(heroTimer);
    heroTimer = setInterval(() => show((index + 1) % slides.length), 7000);
  };

  dots.forEach((dot, i) => {
    dot.addEventListener("click", () => {
      show(i);
      restart();
    });
  });
  restart();
}

function cardGrid(items, options = {}) {
  if (!Array.isArray(items) || items.length === 0) {
    return `<div class="panel"><p style="margin:0;color:var(--muted)">Belum ada data.</p></div>`;
  }
  return `<div class="grid">${items.map((item) => animeCard(item, options)).join("")}</div>`;
}

function downloadsHtml(downloadUrl) {
  const formats = downloadUrl?.formats || [];
  if (!formats.length) {
    return `<p style="margin:0;color:var(--muted)">Belum ada link download.</p>`;
  }
  return formats
    .map(
      (format) => `<details class="dl-group">
        <summary>${esc(format.title)}</summary>
        <div class="dl-body">
          ${(format.qualities || [])
            .map(
              (quality) => `<div>
                <div class="dl-quality-title">${esc(quality.title)}</div>
                <div class="dl-links">
                  ${(quality.urls || [])
                    .map((link) => {
                      const url = safeUrl(link.url);
                      return url
                        ? `<a class="dl-link" href="${url}" target="_blank" rel="noopener noreferrer">${esc(link.title)}</a>`
                        : "";
                    })
                    .join("")}
                </div>
              </div>`
            )
            .join("")}
        </div>
      </details>`
    )
    .join("");
}

function genreChips(genres) {
  if (!Array.isArray(genres) || genres.length === 0) return "";
  return `<div class="genre-list">${genres
    .map(
      (genre) =>
        `<a class="genre-chip" href="#/genre/${encodeURIComponent(genre.genreId)}">${esc(genre.title)}</a>`
    )
    .join("")}</div>`;
}

/* ---------- Views ---------- */

async function renderHome(token, params) {
  const tabs = [
    ["recent", "Terbaru"],
    ["ongoing", "Ongoing"],
    ["completed", "Completed"],
    ["movie", "Movie"],
    ["schedule", "Jadwal"],
  ];
  const tab = params.get("tab") || "recent";
  const activeTab = tabs.some(([key]) => key === tab) ? tab : "recent";

  const endpoints = {
    recent: "/recent",
    ongoing: "/ongoing",
    completed: "/completed",
    movie: "/movies",
    schedule: "/schedule",
  };
  const titles = {
    recent: "Latest Release",
    ongoing: "Anime Ongoing",
    completed: "Anime Completed",
    movie: "Anime Movie",
    schedule: "Jadwal Rilis",
  };

  app.innerHTML = `
    <div class="home-layout">
      <div class="home-main">
        <div class="hero-slider" id="hero-slider">
          <div class="hero-info">
            <div class="loading"><span class="spinner"></span> Memuat rekomendasi...</div>
          </div>
        </div>
        <div class="section-bar">
          <h2>${titles[activeTab]}</h2>
          <div class="section-tabs">
            ${tabs
              .map(
                ([key, label]) =>
                  `<a class="section-tab ${key === activeTab ? "active" : ""}" href="#/?tab=${key}">${label}</a>`
              )
              .join("")}
          </div>
        </div>
        <div id="home-content">${skeletonGrid(10)}</div>
      </div>

      <aside class="sidebar">
        <div class="side-panel">
          <div class="side-head">Filter Anime</div>
          <form class="filter-form" id="filter-form">
            <select id="filter-genre" aria-label="Genre">
              <option value="">Semua Genre</option>
            </select>
            <select id="filter-status" aria-label="Status">
              <option value="">Semua Status</option>
              <option value="ongoing">Ongoing</option>
              <option value="completed">Completed</option>
              <option value="movie">Movie</option>
              <option value="schedule">Jadwal Rilis</option>
            </select>
            <input class="full" id="filter-query" type="search" placeholder="Judul anime (opsional)" autocomplete="off" />
            <button type="submit">Terapkan Filter</button>
            <p class="filter-note">Pilih genre/status atau ketik judul lalu tekan Terapkan.</p>
          </form>
        </div>

        <div class="side-panel">
          <div class="side-head">Trending Minggu Ini <span>Top 10</span></div>
          <div class="trend-list" id="trend-list">
            <div class="loading"><span class="spinner"></span> Memuat...</div>
          </div>
        </div>

        <div class="side-panel">
          <div class="side-head">Movie Pilihan <span>Terbaru</span></div>
          <div class="trend-list" id="movie-list">
            <div class="loading"><span class="spinner"></span> Memuat...</div>
          </div>
        </div>
      </aside>
    </div>
  `;

  const filterForm = document.getElementById("filter-form");
  if (filterForm) {
    const statusSel = document.getElementById("filter-status");
    if (statusSel && ["ongoing", "completed", "movie", "schedule"].includes(activeTab)) {
      statusSel.value = activeTab;
    }
    filterForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const query = document.getElementById("filter-query")?.value.trim() || "";
      const genre = document.getElementById("filter-genre")?.value || "";
      const status = document.getElementById("filter-status")?.value || "";
      if (query) {
        location.hash = `#/search?q=${encodeURIComponent(query)}`;
      } else if (genre) {
        location.hash = `#/genre/${encodeURIComponent(genre)}`;
      } else if (status === "schedule") {
        location.hash = "#/schedule";
      } else if (status) {
        location.hash = `#/?tab=${status}`;
      } else {
        location.hash = "#/";
      }
    });
  }

  const [tabResult, homeResult, genreResult] = await Promise.allSettled([
    api(endpoints[activeTab]),
    api("/home"),
    api("/genres"),
  ]);
  if (token !== renderToken) return;

  if (tabResult.status === "rejected") throw tabResult.reason;
  const data = tabResult.value;
  const homeData = homeResult.status === "fulfilled" ? homeResult.value : null;
  const genres = genreResult.status === "fulfilled" ? genreResult.value.genreList || [] : [];

  const genreSelect = document.getElementById("filter-genre");
  if (genreSelect && genres.length) {
    genreSelect.innerHTML =
      `<option value="">Semua Genre</option>` +
      genres
        .map((genre) => `<option value="${esc(genre.genreId)}">${esc(genre.title)}</option>`)
        .join("");
  }

  const box = document.getElementById("home-content");
  if (!box) return;

  if (activeTab === "schedule") {
    const days = data.days || [];
    if (!days.length) {
      box.innerHTML = `<div class="panel"><p style="margin:0;color:var(--muted)">Jadwal belum tersedia.</p></div>`;
      return;
    }
    box.innerHTML = days
      .map(
        (day) => `<section class="day-block">
          <h2>${esc(day.day)}</h2>
          ${cardGrid(day.animeList || [], { tab: activeTab })}
        </section>`
      )
      .join("");
  } else {
    box.innerHTML = cardGrid(data.animeList || [], { tab: activeTab });
  }

  if (!homeData) return;

  // Hero slider dari Top 10 + detail (sinopsis, genre, status)
  const top10 = homeData.top10?.animeList || [];
  const heroItems = top10.slice(0, 3);
  if (heroItems.length) {
    const detailResults = await Promise.allSettled(
      heroItems.map((item) => api(`/anime/${encodeURIComponent(item.animeId)}`))
    );
    if (token !== renderToken) return;

    const slides = heroItems
      .map((item, i) => {
        const detail = detailResults[i].status === "fulfilled" ? detailResults[i].value : null;
        const synopsis = (detail?.synopsis?.paragraphs || []).join(" ").trim();
        const heroGenres = (detail?.genreList || []).slice(0, 4);
        const metaParts = [detail?.season || detail?.aired, detail?.type, detail?.status].filter(Boolean);
        const poster = posterUrl(item.poster);
        const href = `#/anime/${encodeURIComponent(item.animeId)}`;

        return `<div class="hero-slide ${i === 0 ? "active" : ""}">
          <div class="hero-info">
            <a class="hero-poster" href="${href}">
              ${poster ? `<img src="${poster}" alt="${esc(item.title)}" referrerpolicy="no-referrer">` : ""}
            </a>
            <div class="hero-text">
              <span class="hero-kicker">Trending #${esc(item.rank || i + 1)}</span>
              <h1>${esc(item.title)}</h1>
              <p class="hero-meta">${esc(metaParts.join(" • ") || "Anime Populer")}</p>
              ${synopsis ? `<p class="hero-synopsis">${esc(truncate(synopsis, 240))}</p>` : ""}
              ${
                heroGenres.length
                  ? `<div class="hero-genres">${heroGenres.map((g) => `<span>${esc(g.title)}</span>`).join("")}</div>`
                  : ""
              }
              <div class="hero-actions">
                <a class="btn btn-primary" href="${href}">Lihat Detail</a>
                <a class="btn" href="#/search?q=${encodeURIComponent(item.title)}">Cari Serupa</a>
                ${
                  item.score
                    ? `<span class="pill accent" style="align-self:center">★ ${esc(scoreValue(item.score))}</span>`
                    : ""
                }
              </div>
            </div>
          </div>
          <a class="hero-banner" href="${href}">
            ${poster ? `<img src="${poster}" alt="${esc(item.title)}" referrerpolicy="no-referrer">` : ""}
            <span class="hero-banner-tag">Trending #${esc(item.rank || i + 1)}</span>
            <span class="hero-banner-label">${esc(item.title)}</span>
          </a>
        </div>`;
      })
      .join("");

    const heroEl = document.getElementById("hero-slider");
    if (heroEl) {
      heroEl.innerHTML =
        slides +
        `<div class="hero-dots">${heroItems
          .map(
            (_, i) =>
              `<button class="hero-dot ${i === 0 ? "active" : ""}" type="button" aria-label="Slide ${i + 1}" data-slide="${i}"></button>`
          )
          .join("")}</div>`;
      initHero();
    }

    const trendEl = document.getElementById("trend-list");
    if (trendEl) {
      trendEl.innerHTML = top10.length
        ? top10.map((item, i) => trendRow(item, i)).join("")
        : `<div class="loading">Belum ada data trending.</div>`;
    }

    const movieEl = document.getElementById("movie-list");
    if (movieEl) {
      const movies = (homeData.movie?.animeList || []).slice(0, 5);
      movieEl.innerHTML = movies.length
        ? movies.map((item, i) => trendRow(item, i, true)).join("")
        : `<div class="loading">Belum ada data movie.</div>`;
    }
  }
}

async function renderSearch(token, params) {
  const query = (params.get("q") || "").trim();
  if (!query) {
    app.innerHTML = `<div class="panel"><h2>Pencarian</h2><p style="margin:0;color:var(--muted)">Ketik judul anime di kolom pencarian atas.</p></div>`;
    return;
  }

  app.innerHTML = `
    <div class="crumbs"><a href="#/">Beranda</a><span>/</span><span>Pencarian</span></div>
    <div class="section-bar"><h2>Hasil untuk “${esc(query)}”</h2></div>
    ${skeletonGrid(10)}
  `;

  const data = await api("/search", { q: query });
  if (token !== renderToken) return;

  const list = data.animeList || [];
  app.innerHTML = `
    <div class="crumbs"><a href="#/">Beranda</a><span>/</span><span>Pencarian</span></div>
    <div class="section-bar">
      <h2>Hasil untuk “${esc(query)}”</h2>
      <span class="pill">${list.length} hasil</span>
    </div>
    ${cardGrid(list)}
  `;
}

async function renderGenre(token, genreId) {
  app.innerHTML = `
    <div class="crumbs"><a href="#/">Beranda</a><span>/</span><span>Genre</span></div>
    ${skeletonGrid(10)}
  `;

  const data = await api(`/genres/${encodeURIComponent(genreId)}`);
  if (token !== renderToken) return;

  const title = (data.genreList || []).find((g) => g.genreId === genreId)?.title || genreId;
  app.innerHTML = `
    <div class="crumbs"><a href="#/">Beranda</a><span>/</span><span>Genre</span></div>
    <div class="section-bar"><h2>Genre: ${esc(title)}</h2></div>
    ${cardGrid(data.animeList || [])}
  `;
}

async function renderAnime(token, animeId) {
  app.innerHTML = `
    <div class="crumbs"><a href="#/">Beranda</a><span>/</span><span>Memuat anime...</span></div>
    <div class="panel"><div class="loading"><span class="spinner"></span> Memuat detail anime...</div></div>
  `;

  const data = await api(`/anime/${encodeURIComponent(animeId)}`);
  if (token !== renderToken) return;

  const episodes = Array.isArray(data.episodeList) ? data.episodeList : [];
  const batches = Array.isArray(data.batchList) ? data.batchList : [];
  const paragraphs = data.synopsis?.paragraphs || [];
  const synopsis = paragraphs.join("\n").trim();
  const score = scoreValue(data.score);

  const metaRows = [
    ["Status", data.status],
    ["Tipe", data.type],
    ["Skor", score],
    ["Studio", data.studios],
    ["Produser", data.producers],
    ["Musim", data.season],
    ["Durasi", data.duration],
    ["Sumber", data.source],
    ["Tayang", data.aired],
    ["Total Episode", data.episodes],
    ["Japanese", data.japanese],
    ["English", data.english],
  ].filter(([, value]) => value);

  app.innerHTML = `
    <div class="crumbs">
      <a href="#/">Beranda</a><span>/</span><span>${esc(data.title)}</span>
    </div>

    <section class="detail-head">
      <div class="detail-poster">
        ${posterUrl(data.poster) ? `<img src="${posterUrl(data.poster)}" alt="${esc(data.title)}" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}
      </div>
      <div>
        <h1>${esc(data.title)}</h1>
        ${data.english || data.japanese ? `<p class="alt-titles">${esc(data.english || data.japanese)}</p>` : ""}
        <div class="badges">
          ${data.status ? `<span class="pill accent">${esc(data.status)}</span>` : ""}
          ${data.type ? `<span class="pill">${esc(data.type)}</span>` : ""}
          ${score ? `<span class="pill">★ ${esc(score)}</span>` : ""}
          ${episodes.length ? `<span class="pill">${episodes.length} episode terbaru</span>` : ""}
        </div>
        ${metaRows.length ? `<ul class="meta-list">${metaRows.map(([k, v]) => `<li><span>${esc(k)}:</span> ${esc(v)}</li>`).join("")}</ul>` : ""}
        ${synopsis ? `<div class="synopsis">${synopsis.split("\n").filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join("")}</div>` : ""}
        ${genreChips(data.genreList)}
      </div>
    </section>

    ${
      episodes.length
        ? `<section class="panel">
            <h2>Daftar Episode</h2>
            <div class="ep-tools"><input id="ep-filter" type="search" placeholder="Cari nomor episode..." autocomplete="off"></div>
            <div class="ep-list" id="ep-list"></div>
          </section>`
        : ""
    }

    ${
      batches.length
        ? `<section class="panel">
            <h2>Download Batch</h2>
            <div class="batch-list">
              ${batches
                .map(
                  (batch) =>
                    `<a class="batch-item" href="#/batch/${encodeURIComponent(batch.batchId)}"><span>${esc(batch.title)}</span><span>Lihat →</span></a>`
                )
                .join("")}
            </div>
          </section>`
        : ""
    }
  `;

  if (episodes.length) {
    const listEl = document.getElementById("ep-list");
    const filterEl = document.getElementById("ep-filter");

    function paintEpisodes(keyword = "") {
      const q = keyword.trim().toLowerCase();
      const filtered = q
        ? episodes.filter((ep) => String(ep.title).toLowerCase().includes(q))
        : episodes;
      listEl.innerHTML = filtered.length
        ? filtered
            .map(
              (ep) =>
                `<a class="ep-chip" href="#/episode/${encodeURIComponent(ep.episodeId)}" title="${esc(ep.title)}">Eps ${esc(ep.title)}</a>`
            )
            .join("")
        : `<p style="margin:0;color:var(--muted);grid-column:1/-1">Episode tidak ditemukan.</p>`;
    }

    paintEpisodes();
    filterEl.addEventListener("input", () => paintEpisodes(filterEl.value));
  }
}

function setPlayerSource(src) {
  const iframe = document.getElementById("player");
  const loading = document.getElementById("player-loading");
  if (!iframe) return;

  if (!src) {
    toast("Link streaming tidak tersedia.");
    return;
  }

  if (loading) loading.hidden = false;
  iframe.onload = () => {
    if (loading) loading.hidden = true;
  };
  iframe.src = src;

  // Jaga-jaga bila event load tidak terpanggil (mis. iframe lambat/diblokir).
  setTimeout(() => {
    if (loading) loading.hidden = true;
  }, 1800);

  const openBtn = document.getElementById("open-new-tab");
  if (openBtn) openBtn.href = src;
}

function serverPriority(server) {
  const title = String(server.title || "").toLowerCase();
  if (title.includes("blogspot")) return 100;
  if (title.includes("wibufile") || title.includes("premium")) return 80;
  if (title.includes("mega")) return 40;
  if (title.includes("vidhide")) return 30;
  if (title.includes("nakama") || title.includes("pixeldrain")) return 20;
  if (title.includes("filedon") || title.includes("vip")) return 5;
  return 10;
}

function isBadEmbedUrl(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return (
      host === "sametv.online" ||
      host.startsWith("biji.") ||
      host === "filedon.co"
    );
  } catch {
    return true;
  }
}

function isDirectOrKnownGoodUrl(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, "");
    return (
      host === "blogger.com" ||
      host.endsWith(".blogger.com") ||
      /\.mp4$/i.test(u.pathname) ||
      /\.m3u8$/i.test(u.pathname)
    );
  } catch {
    return false;
  }
}

// Cari server default yang benar-benar bisa diputar.
// Prioritas: Blogspot -> Wibufile/Premium (sering direct MP4) -> Mega/embed lain.
async function chooseInitialStream(servers, fallbackUrl, token) {
  const sorted = [...servers].sort((a, b) => serverPriority(b) - serverPriority(a));
  let firstValid = null;

  for (const server of sorted.slice(0, 10)) {
    try {
      const data = await api(`/server/${encodeURIComponent(server.serverId)}`);
      if (token !== renderToken) return null;
      const url = safeUrl(data.url || data.serverUrl);
      if (!url || isBadEmbedUrl(url)) continue;

      const candidate = { url, serverId: server.serverId };
      if (isDirectOrKnownGoodUrl(url)) return candidate;
      if (!firstValid) firstValid = candidate;
    } catch {
      // lanjut ke server berikutnya
    }
  }

  if (firstValid) return firstValid;

  const fallback = safeUrl(fallbackUrl);
  return fallback
    ? { url: fallback, serverId: "" }
    : null;
}

async function renderEpisode(token, episodeId) {
  app.innerHTML = `<div class="panel"><div class="loading"><span class="spinner"></span> Memuat episode...</div></div>`;

  const data = await api(`/episode/${encodeURIComponent(episodeId)}`);
  if (token !== renderToken) return;

  const qualities = (data.server?.qualities || []).filter(
    (quality) => (quality.serverList || []).length > 0
  );
  const allServers = qualities.flatMap((quality) => quality.serverList || []);
  const synopsis = (data.synopsis?.paragraphs || []).join("\n").trim();

  // Pilih server default yang benar-benar playable (hindari sametv 403, Mega mati, dll).
  const picked = await chooseInitialStream(allServers, data.defaultStreamingUrl, token);
  if (token !== renderToken) return;
  const initialUrl = picked?.url || "";
  const activeServerId = picked?.serverId || "";

  let animeData = null;
  if (data.animeId) {
    try {
      animeData = await api(`/anime/${encodeURIComponent(data.animeId)}`);
    } catch {
      animeData = null;
    }
    if (token !== renderToken) return;
  }
  const allEpisodes = Array.isArray(animeData?.episodeList) ? animeData.episodeList : [];
  const animePoster = posterUrl(animeData?.poster || data.poster);

  app.innerHTML = `
    <div class="crumbs">
      <a href="#/">Beranda</a><span>/</span>
      ${
        data.animeId
          ? `<a href="#/anime/${encodeURIComponent(data.animeId)}">${esc(animeData?.title || data.animeId.replace(/-/g, " "))}</a><span>/</span>`
          : ""
      }
      <span>${esc(data.title)}</span>
    </div>

    <div class="episode-layout">
      <div class="episode-main">
        <div class="ep-head">
          <h1>${esc(data.title)}</h1>
          ${data.releasedOn ? `<p>Dirilis ${esc(data.releasedOn)}</p>` : ""}
        </div>

        <section class="panel player-panel">
          <div class="player-wrap">
            <iframe
              id="player"
              title="${esc(data.title)}"
              allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
              referrerpolicy="no-referrer"
            ></iframe>
            <div class="player-loading" id="player-loading" hidden><span class="spinner"></span>&nbsp;Memuat player...</div>
          </div>
          <div class="player-actions">
            <a class="btn btn-primary" id="open-new-tab" href="${initialUrl || "#"}" target="_blank" rel="noopener noreferrer">Buka di Tab Baru</a>
            <button class="btn" id="reload-player" type="button">Muat Ulang Player</button>
          </div>

          ${
            qualities.length
              ? `<div>
                  <h2 style="margin:14px 0 12px;font-size:15px">Pilih Server / Kualitas</h2>
                  ${qualities
                    .map(
                      (quality) => `<div class="server-group">
                        <h3>${esc(quality.title)}</h3>
                        <div class="server-btns">
                          ${quality.serverList
                            .map(
                              (server) =>
                                `<button class="server-btn ${server.serverId === activeServerId ? "active" : ""}" type="button" data-server-id="${esc(server.serverId)}">${esc(server.title)}</button>`
                            )
                            .join("")}
                        </div>
                      </div>`
                    )
                    .join("")}
                </div>`
              : ""
          }
        </section>

        <section class="panel">
          <h2>Link Download</h2>
          ${downloadsHtml(data.downloadUrl)}
        </section>

        ${
          synopsis
            ? `<section class="panel">
                <h2>Sinopsis</h2>
                <div class="synopsis">${synopsis.split("\n").filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join("")}</div>
              </section>`
            : ""
        }

        <div class="ep-nav">
          ${
            data.hasPrevEpisode && data.prevEpisode
              ? `<a href="#/episode/${encodeURIComponent(data.prevEpisode.episodeId)}">← ${esc(data.prevEpisode.title || "Episode Sebelumnya")}</a>`
              : `<a class="disabled" href="#">← Episode Sebelumnya</a>`
          }
          ${
            data.hasNextEpisode && data.nextEpisode
              ? `<a href="#/episode/${encodeURIComponent(data.nextEpisode.episodeId)}">${esc(data.nextEpisode.title || "Episode Berikutnya")} →</a>`
              : `<a class="disabled" href="#">Episode Berikutnya →</a>`
          }
        </div>
      </div>

      <aside class="episode-side">
        ${
          animeData || data.animeId
            ? `<div class="side-panel">
                <div class="side-head">Info Anime</div>
                <div class="side-anime">
                  <a href="#/anime/${encodeURIComponent(data.animeId)}">
                    ${animePoster ? `<img src="${animePoster}" alt="${esc(animeData?.title || data.title)}" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}
                  </a>
                  <div class="side-anime-info">
                    <a href="#/anime/${encodeURIComponent(data.animeId)}"><strong>${esc(animeData?.title || data.animeId.replace(/-/g, " "))}</strong></a>
                    <p>${[animeData?.status, animeData?.type].filter(Boolean).map(esc).join(" • ")}</p>
                    ${animeData?.score ? `<p class="side-score">★ ${esc(scoreValue(animeData.score))}</p>` : ""}
                    <p><a href="#/anime/${encodeURIComponent(data.animeId)}" style="color:var(--accent)">Lihat semua episode →</a></p>
                  </div>
                </div>
              </div>`
            : ""
        }
        ${
          allEpisodes.length
            ? `<div class="side-panel">
                <div class="side-head">Daftar Episode <span>${allEpisodes.length}</span></div>
                <div class="side-ep-list">
                  ${allEpisodes
                    .map(
                      (ep) =>
                        `<a class="side-ep-link ${ep.episodeId === episodeId ? "current" : ""}" href="#/episode/${encodeURIComponent(ep.episodeId)}">Eps ${esc(ep.title)}</a>`
                    )
                    .join("")}
                </div>
              </div>`
            : ""
        }
      </aside>
    </div>
  `;

  const reloadBtn = document.getElementById("reload-player");
  if (reloadBtn) {
    reloadBtn.addEventListener("click", () => {
      const iframe = document.getElementById("player");
      if (iframe && iframe.src) setPlayerSource(iframe.src);
    });
  }

  const servers = Array.from(document.querySelectorAll(".server-btn"));
  servers.forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (btn.classList.contains("active")) return;
      servers.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      btn.disabled = true;
      const original = btn.textContent;
      btn.textContent = "Memuat...";
      try {
        const server = await api(`/server/${encodeURIComponent(btn.dataset.serverId)}`);
        if (token !== renderToken) return;
        const url = safeUrl(server.url || server.serverUrl);
        if (!url) throw new Error("URL server kosong.");
        setPlayerSource(url);
      } catch (err) {
        toast(err.message || "Gagal memuat server.");
        btn.classList.remove("active");
      } finally {
        btn.disabled = false;
        btn.textContent = original;
      }
    });
  });

  // Muat player utama, atau fallback ke server pertama bila kosong.
  if (initialUrl) {
    setPlayerSource(initialUrl);
  } else if (servers.length) {
    servers[0].click();
  }
}

async function renderBatch(token, batchId) {
  app.innerHTML = `<div class="panel"><div class="loading"><span class="spinner"></span> Memuat batch...</div></div>`;

  const data = await api(`/batch/${encodeURIComponent(batchId)}`);
  if (token !== renderToken) return;

  app.innerHTML = `
    <div class="crumbs">
      <a href="#/">Beranda</a><span>/</span>
      ${
        data.animeId
          ? `<a href="#/anime/${encodeURIComponent(data.animeId)}">${esc(data.animeId.replace(/-/g, " "))}</a><span>/</span>`
          : ""
      }
      <span>Batch</span>
    </div>

    <section class="detail-head">
      <div class="detail-poster">
        ${posterUrl(data.poster) ? `<img src="${posterUrl(data.poster)}" alt="${esc(data.title)}" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}
      </div>
      <div>
        <h1>${esc(data.title)}</h1>
        ${data.status || data.type || data.score ? `<div class="badges">
          ${data.status ? `<span class="pill accent">${esc(data.status)}</span>` : ""}
          ${data.type ? `<span class="pill">${esc(data.type)}</span>` : ""}
          ${data.score ? `<span class="pill">★ ${esc(scoreValue(data.score))}</span>` : ""}
        </div>` : ""}
        ${data.synopsis ? `<div class="synopsis">${esc(data.synopsis).split("\n").filter(Boolean).map((p) => `<p>${p}</p>`).join("")}</div>` : ""}
        ${genreChips(data.genreList)}
      </div>
    </section>

    <section class="panel">
      <h2>Link Download Batch</h2>
      ${downloadsHtml(data.downloadUrl)}
    </section>
  `;
}

function renderNotFound() {
  app.innerHTML = `<div class="panel">
    <h2>Halaman tidak ditemukan</h2>
    <p style="color:var(--muted)">Kembali ke <a href="#/" style="color:var(--accent-2)">Beranda</a>.</p>
  </div>`;
}

/* ---------- Router ---------- */

function getRoute() {
  const raw = (location.hash || "#/").slice(1);
  const [pathPart, queryPart = ""] = raw.split("?");
  return {
    path: pathPart || "/",
    params: new URLSearchParams(queryPart),
  };
}

async function handleRoute() {
  const token = ++renderToken;
  const route = getRoute();

  if (heroTimer) {
    clearInterval(heroTimer);
    heroTimer = null;
  }

  const currentHash = location.hash || "#/";
  document.querySelectorAll(".navbar a").forEach((link) => {
    link.classList.toggle("active", link.getAttribute("href") === currentHash);
  });

  searchInput.value = route.path === "/search" ? route.params.get("q") || "" : "";
  window.scrollTo(0, 0);

  try {
    if (route.path === "/" || route.path === "/home") {
      await renderHome(token, route.params);
    } else if (route.path === "/schedule") {
      await renderHome(token, new URLSearchParams({ tab: "schedule" }));
    } else if (route.path === "/search") {
      await renderSearch(token, route.params);
    } else if (route.path.startsWith("/anime/")) {
      await renderAnime(token, decodeURIComponent(route.path.slice("/anime/".length)));
    } else if (route.path.startsWith("/episode/")) {
      await renderEpisode(token, decodeURIComponent(route.path.slice("/episode/".length)));
    } else if (route.path.startsWith("/batch/")) {
      await renderBatch(token, decodeURIComponent(route.path.slice("/batch/".length)));
    } else if (route.path.startsWith("/genre/")) {
      await renderGenre(token, decodeURIComponent(route.path.slice("/genre/".length)));
    } else {
      renderNotFound();
    }
  } catch (err) {
    if (token !== renderToken) return;
    app.innerHTML = errorView(err.message);
    bindRetry();
  }
}

searchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const query = searchInput.value.trim();
  if (!query) return;
  location.hash = `#/search?q=${encodeURIComponent(query)}`;
});

window.addEventListener("hashchange", handleRoute);
window.addEventListener("DOMContentLoaded", handleRoute);
handleRoute();
