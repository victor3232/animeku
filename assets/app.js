const app = document.getElementById("app");
const toastEl = document.getElementById("toast");
const searchForm = document.getElementById("search-form");
const searchInput = document.getElementById("search-input");
const menuToggle = document.getElementById("menu-toggle");
const genreDrawer = document.getElementById("genre-drawer");
const genreOverlay = document.getElementById("genre-overlay");
const genreClose = document.getElementById("genre-close");
const genreSearchInput = document.getElementById("genre-search-input");
const genreList = document.getElementById("genre-list");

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
  if (/^\/(?!\/)/.test(raw)) return esc(raw);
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
    <span class="trend-thumb">${poster ? `<img loading="lazy" referrerpolicy="no-referrer" src="${poster}" alt="" onerror="this.remove()">` : ""}</span>
    <div class="trend-info">
      <div class="trend-title">${esc(item.title)}</div>
      <div class="trend-score">${meta}</div>
    </div>
  </a>`;
}

function initHero(hero) {
  const slides = [...hero.querySelectorAll(".hero-slide")];
  const dots = [...hero.querySelectorAll(".hero-dot")];
  if (slides.length < 2) return;
  const toggle = hero.querySelector(".hero-toggle");
  let paused = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let index = 0;
  const show = (next) => {
    index = (next + slides.length) % slides.length;
    slides.forEach((slide, i) => {
      slide.inert = i !== index;
      slide.classList.toggle("active", i === index);
      dots[i].classList.toggle("active", i === index);
      dots[i].setAttribute("aria-pressed", String(i === index));
    });
  };
  const updateRotation = () => {
    clearInterval(heroTimer);
    toggle.innerHTML = uiIcon(paused ? "play" : "pause");
    toggle.setAttribute("aria-label", paused ? "Putar rekomendasi" : "Jeda rekomendasi");
    if (paused) return;
    heroTimer = setInterval(() => {
      if (document.hidden || app.inert || hero.querySelector(".hero-slide:focus-within")) return;
      if (matchMedia("(hover: hover)").matches && hero.matches(":hover")) return;
      show(index + 1);
    }, 7000);
  };
  hero.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button === toggle) paused = !paused;
    else if (button.hasAttribute("data-slide")) show(Number(button.dataset.slide));
    else show(index + Number(button.dataset.step));
    updateRotation();
  });
  show(0);
  updateRotation();
}

function cardGrid(items, options = {}) {
  if (!Array.isArray(items) || items.length === 0) {
    return `<div class="panel"><p style="margin:0;color:var(--muted)">Belum ada data.</p></div>`;
  }
  return `<div class="grid">${items.map((item) => animeCard(item, options)).join("")}</div>`;
}

const UI_ICONS = {
  pause: '<path d="M8 5v14M16 5v14" stroke-width="3"/>',
  filter: '<path d="M3 7h4m4 0h10M3 17h10m4 0h4"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/>',
  list: '<path d="M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  sort: '<path d="M8 4v16m0 0-3-3m3 3 3-3M16 20V4m0 0-3 3m3-3 3 3"/>',
  external: '<path d="M14 4h6v6m0-6-9 9M18 14v5H5V6h5"/>',
  reload: '<path d="M20 11a8 8 0 1 0-2.3 6.7M20 4v7h-7"/>',
  chevronLeft: '<path d="m15 18-6-6 6-6"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  play: '<path d="m8 5 11 7-11 7z"/>',
  flame:
    '<path d="M12 22c4.2 0 7-2.9 7-7 0-3.2-2-5.6-4.1-7.2.2 1.9-.6 3.4-2.1 4.2C12.6 9 11 6 8.5 3 8 7.1 5 9.8 5 15c0 4.1 2.8 7 7 7Z"/><path d="M12 18.5c1.6 0 2.7-1.1 2.7-2.7 0-1.2-.7-2.1-1.7-2.8-.4.8-.9 1.2-1.4 1.5-.6-.6-1.1-1.3-1.3-2.2-.8 1.1-1.3 2.2-1.3 3.5 0 1.6 1.3 2.7 3 2.7Z"/>',
  playCircle:
    '<circle cx="12" cy="12" r="9"/><path d="m10 8.5 5.5 3.5-5.5 3.5z"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/>',
  film:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
};

function uiIcon(name) {
  return `<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true">${UI_ICONS[name] || ""}</svg>`;
}

function qualityName(title) {
  const raw = decodeEntities(title ?? "").trim();
  const low = raw.toLowerCase();
  if (!low || low === "unknown") return "Default";
  if (/^\d{3,4}p$/i.test(raw)) return raw.toUpperCase();
  if (low === "4k") return "4K";
  return raw;
}

function formatMeta(title) {
  const raw = decodeEntities(title ?? "").trim() || "Download";
  const bracket = raw.match(/^([^[]+?)\s*\[(.+)\]$/);
  if (bracket) {
    return { group: "", label: bracket[1].trim(), note: bracket[2].trim() };
  }
  const batch = raw.match(/^(.+?)\s+(MKV|MP4|x265)\b(?:\s*\(([^)]+)\))?$/i);
  if (batch) {
    return {
      group: batch[1].trim(),
      label: batch[2].trim(),
      note: (batch[3] || "").trim(),
    };
  }
  return { group: "", label: raw, note: "" };
}

function shortGroup(group) {
  const match = String(group).match(/\bEpisode\s+(.+)$/i);
  return match ? `Episode ${match[1]}` : group;
}

function normalizeDownloads(downloadUrl) {
  return (downloadUrl?.formats || [])
    .map((format) => {
      const meta = formatMeta(format.title);
      const qualities = (format.qualities || [])
        .map((quality) => ({
          title: qualityName(quality.title),
          urls: (quality.urls || []).filter((link) => safeUrl(link?.url)),
        }))
        .filter((quality) => quality.urls.length);
      return { ...meta, qualities };
    })
    .filter((format) => format.qualities.length);
}

function downloadGroups(formats) {
  const seen = new Set();
  const groups = [];
  formats.forEach((format) => {
    if (format.group && !seen.has(format.group)) {
      seen.add(format.group);
      groups.push(format.group);
    }
  });
  return groups;
}

function pickChip(attr, index, label, active) {
  return `<button class="pick-chip ${active ? "active" : ""}" type="button" data-${attr}="${index}" aria-pressed="${active}">${esc(label)}</button>`;
}

function episodeNumber(title) {
  return String(title ?? "").trim().replace(/^(?:eps?\.?|episode)\s+/i, "");
}

function navEpisodeLabel(ep, episodes) {
  const match = episodes.find((item) => item.episodeId === ep.episodeId);
  const title = String(match?.title || ep.title || "").trim();
  if (!title || /^(prev|next|previous|episode)$/i.test(title)) return "Buka episode";
  if (/^\d+(?:\.\d+)?$/.test(title)) return `Episode ${title}`;
  return title;
}

function downloadLinkHtml(urls) {
  return (urls || [])
    .map((link, index) => {
      const url = safeUrl(link?.url);
      if (!url) return "";
      const label = decodeEntities(link.title || `Link ${index + 1}`).trim();
      const badge = label.charAt(0).toUpperCase() || "↓";
      return `<a class="dl-link" href="${url}" target="_blank" rel="noopener noreferrer">
        <span class="dl-link-badge" aria-hidden="true">${esc(badge)}</span>
        <span class="dl-link-name">${esc(label)}</span>
        ${uiIcon("external")}
      </a>`;
    })
    .join("");
}

function downloadsHtml(downloadUrl) {
  const formats = normalizeDownloads(downloadUrl);
  if (!formats.length) {
    return `<p class="empty-note">Belum ada link download untuk episode ini.</p>`;
  }

  const groups = downloadGroups(formats);
  const firstGroup = groups[0] || "";
  const groupFormats = groups.length
    ? formats.filter((format) => format.group === firstGroup)
    : formats;
  const first = groupFormats[0];

  return `<div class="dl-picker" data-dl-picker>
    ${
      groups.length
        ? `<div class="picker-row">
            <span class="picker-label">Batch</span>
            <div class="picker-chips" data-dl-groups role="group" aria-label="Pilih batch">
              ${groups.map((group, i) => pickChip("dl-group", i, shortGroup(group), i === 0)).join("")}
            </div>
          </div>`
        : ""
    }
    <div class="picker-row">
      <span class="picker-label">Format</span>
      <div class="picker-chips" data-dl-formats role="group" aria-label="Format download">
        ${groupFormats.map((format, i) => pickChip("format-index", i, format.label, i === 0)).join("")}
      </div>
    </div>
    <p class="format-note" data-dl-note ${first.note ? "" : "hidden"}>${esc(first.note)}</p>
    <div class="picker-row">
      <span class="picker-label">Resolusi</span>
      <div class="picker-chips" data-dl-qualities role="group" aria-label="Resolusi download">
        ${first.qualities.map((quality, i) => pickChip("quality-index", i, quality.title, i === 0)).join("")}
      </div>
    </div>
    <div class="dl-links" data-dl-links>
      ${downloadLinkHtml(first.qualities[0].urls)}
    </div>
  </div>`;
}

function bindDownloads(downloadUrl) {
  const picker = app.querySelector("[data-dl-picker]");
  if (!picker) return;

  const formats = normalizeDownloads(downloadUrl);
  if (!formats.length) return;

  const groups = downloadGroups(formats);
  const groupWrap = picker.querySelector("[data-dl-groups]");
  const formatWrap = picker.querySelector("[data-dl-formats]");
  const qualityWrap = picker.querySelector("[data-dl-qualities]");
  const linksWrap = picker.querySelector("[data-dl-links]");
  const noteEl = picker.querySelector("[data-dl-note]");
  let groupIndex = 0;
  let formatList = [];
  let formatIndex = 0;
  let qualityIndex = 0;

  function paintFormats() {
    formatList = groups.length
      ? formats.filter((format) => format.group === groups[groupIndex])
      : formats;
    formatIndex = 0;
    qualityIndex = 0;
    formatWrap.innerHTML = formatList
      .map((format, i) => pickChip("format-index", i, format.label, i === 0))
      .join("");
    paintQuality();
  }

  function paintQuality() {
    const format = formatList[formatIndex];
    qualityIndex = Math.min(qualityIndex, format.qualities.length - 1);
    qualityWrap.innerHTML = format.qualities
      .map((quality, i) => pickChip("quality-index", i, quality.title, i === qualityIndex))
      .join("");
    linksWrap.innerHTML = downloadLinkHtml(format.qualities[qualityIndex].urls);
    if (noteEl) {
      noteEl.textContent = format.note || "";
      noteEl.hidden = !format.note;
    }
  }

  picker.addEventListener("click", (event) => {
    const target = event.target.closest("button");
    if (!target) return;
    const data = target.dataset;
    if (data.dlGroup !== undefined) {
      groupIndex = Number(data.dlGroup);
      groupWrap.querySelectorAll("button").forEach((btn, i) => {
        btn.classList.toggle("active", i === groupIndex);
        btn.setAttribute("aria-pressed", String(i === groupIndex));
      });
      paintFormats();
    } else if (data.formatIndex !== undefined) {
      formatIndex = Number(data.formatIndex);
      qualityIndex = 0;
      formatWrap.querySelectorAll("button").forEach((btn, i) => {
        btn.classList.toggle("active", i === formatIndex);
        btn.setAttribute("aria-pressed", String(i === formatIndex));
      });
      paintQuality();
    } else if (data.qualityIndex !== undefined) {
      qualityIndex = Number(data.qualityIndex);
      qualityWrap.querySelectorAll("button").forEach((btn, i) => {
        btn.classList.toggle("active", i === qualityIndex);
        btn.setAttribute("aria-pressed", String(i === qualityIndex));
      });
      linksWrap.innerHTML = downloadLinkHtml(formatList[formatIndex].qualities[qualityIndex].urls);
    }
  });

  paintFormats();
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

let genresPromise = null;

function fetchGenres() {
  if (!genresPromise) {
    genresPromise = api("/genres")
      .then((data) => data.genreList || [])
      .catch((err) => {
        genresPromise = null;
        throw err;
      });
  }
  return genresPromise;
}

function fillGenreOptions(select, genres) {
  if (!select) return;
  const current = select.value;
  select.innerHTML =
    `<option value="">Semua Genre</option>` +
    (genres || [])
      .map((genre) => `<option value="${esc(genre.genreId)}">${esc(genre.title)}</option>`)
      .join("");
  if (current && (genres || []).some((genre) => genre.genreId === current)) {
    select.value = current;
  }
}

let genresCache = [];

function activeGenreId() {
  const raw = (location.hash || "#/").slice(1);
  const [pathPart, queryPart = ""] = raw.split("?");
  if (pathPart.startsWith("/genre/")) {
    try {
      return decodeURIComponent(pathPart.slice("/genre/".length));
    } catch {
      return "";
    }
  }
  if (pathPart === "/search") return new URLSearchParams(queryPart).get("genre") || "";
  return "";
}

function renderGenreList(filter = "") {
  if (!genreList) return;
  const query = filter.trim().toLowerCase();
  const active = activeGenreId();
  const items = genresCache.filter(
    (genre) => !query || String(genre.title || "").toLowerCase().includes(query)
  );

  const allLink = query
    ? ""
    : `<a class="genre-link all ${active ? "" : "active"}" href="#/" data-genre="">
        <span>Semua Genre</span>${uiIcon("chevronRight")}
      </a>`;

  genreList.innerHTML =
    allLink +
    items
      .map(
        (genre) => `<a class="genre-link ${genre.genreId === active ? "active" : ""}" href="#/genre/${encodeURIComponent(genre.genreId)}" data-genre="${esc(genre.genreId)}">
          <span>${esc(genre.title)}</span>${uiIcon("chevronRight")}
        </a>`
      )
      .join("") +
    (items.length
      ? ""
      : `<p class="genre-empty">Genre “${esc(filter.trim())}” tidak ditemukan.</p>`);
}

function syncGenreDrawerActive() {
  if (!genreList) return;
  const active = activeGenreId();
  genreList.querySelectorAll(".genre-link").forEach((link) => {
    link.classList.toggle("active", (link.dataset.genre || "") === active);
  });
}

function openGenreDrawer() {
  if (!genreDrawer) return;
  if (genreSearchInput?.value) {
    genreSearchInput.value = "";
    renderGenreList();
  }
  genreDrawer.classList.add("open");
  genreDrawer.setAttribute("aria-hidden", "false");
  genreOverlay.hidden = false;
  menuToggle?.setAttribute("aria-expanded", "true");
  document.body.classList.add("drawer-open");
  genreClose?.focus();
  document.querySelectorAll(".site-header, main, .footer").forEach((el) => { el.inert = true; });
  genreList.querySelector(".active")?.scrollIntoView({ block: "nearest" });
}

function closeGenreDrawer(restoreFocus = false) {
  if (!genreDrawer?.classList.contains("open")) return;
  document.querySelectorAll(".site-header, main, .footer").forEach((el) => { el.inert = false; });
  if (restoreFocus) menuToggle?.focus();
  else if (genreDrawer.contains(document.activeElement)) document.activeElement.blur();
  genreDrawer.classList.remove("open");
  genreDrawer.setAttribute("aria-hidden", "true");
  genreOverlay.hidden = true;
  menuToggle?.setAttribute("aria-expanded", "false");
  document.body.classList.remove("drawer-open");
}

async function initGenreDrawer() {
  if (!genreList) return;
  genreList.innerHTML = `<div class="loading"><span class="spinner"></span> Memuat genre...</div>`;
  try {
    genresCache = await fetchGenres();
    renderGenreList();
    syncGenreDrawerActive();
  } catch {
    genreList.innerHTML = `<p class="genre-empty">Gagal memuat daftar genre. Coba muat ulang halaman.</p>`;
  }
}

/* ---------- Views ---------- */

const compactHome = matchMedia("(max-width: 900px)");
function placeHomeFilter() {
  const panel = document.getElementById("home-filter");
  if (!panel) return;
  if (compactHome.matches) app.querySelector(".section-bar").after(panel);
  else app.querySelector(".sidebar").prepend(panel);
}
compactHome.addEventListener("change", placeHomeFilter);

async function renderHome(token, params) {
  const tabs = [
    ["recent", "Terbaru"],
    ["ongoing", "Ongoing"],
    ["completed", "Completed"],
    ["movie", "Movie"],
    ["schedule", "Jadwal"],
  ];
  const visibleTabs = tabs.filter(([key]) => key !== "schedule");
  const tabIcons = {
    recent: "flame",
    ongoing: "playCircle",
    completed: "checkCircle",
    movie: "film",
  };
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
    recent: "Rilis Terbaru",
    ongoing: "Anime Ongoing",
    completed: "Anime Completed",
    movie: "Anime Movie",
    schedule: "Jadwal Rilis",
  };

  app.innerHTML = `
    <div class="home-layout">
      <div class="home-main">
        <div class="hero-slider" id="hero-slider" role="region" aria-label="Rekomendasi anime" ${activeTab === "schedule" ? "hidden" : ""}>
          <div class="loading"><span class="spinner"></span> Memuat rekomendasi...</div>
        </div>
        <div class="section-bar">
          <h2>${titles[activeTab]}</h2>
          <button class="btn filter-toggle" type="button" aria-expanded="false" aria-controls="home-filter">${uiIcon("filter")} Filter</button>
          <div class="section-tabs">
            ${visibleTabs
              .map(
                ([key, label]) =>
                  `<a class="section-tab ${key === activeTab ? "active" : ""}" ${key === activeTab ? 'aria-current="page"' : ""} href="#/?tab=${key}">${uiIcon(tabIcons[key])}<span>${label}</span></a>`
              )
              .join("")}
          </div>
        </div>
        <div id="home-content">${skeletonGrid(10)}</div>
      </div>

      <aside class="sidebar">
        <div class="side-panel" id="home-filter">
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
            <input class="full" id="filter-query" type="search" aria-label="Judul anime" placeholder="Judul anime (opsional)" autocomplete="off" />
            <button type="submit">Terapkan Filter</button>
            <p class="filter-note">Pilih status atau cari berdasarkan judul dan genre.</p>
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
  placeHomeFilter();
  const toggleFilter = app.querySelector(".filter-toggle");
  toggleFilter.addEventListener("click", () => {
    const open = document.getElementById("home-filter").classList.toggle("open");
    toggleFilter.setAttribute("aria-expanded", String(open));
  });
  if (filterForm) {
    const statusSel = document.getElementById("filter-status");
    if (statusSel && ["ongoing", "completed", "movie", "schedule"].includes(activeTab)) {
      statusSel.value = activeTab;
    }
    const syncStatus = () => {
      statusSel.disabled = Boolean(filterForm.querySelector("#filter-query").value.trim() || filterForm.querySelector("#filter-genre").value);
      if (statusSel.disabled) statusSel.value = "";
    };
    filterForm.addEventListener("input", syncStatus);
    filterForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const query = document.getElementById("filter-query")?.value.trim() || "";
      const genre = document.getElementById("filter-genre")?.value || "";
      const status = document.getElementById("filter-status")?.value || "";
      if (query) {
        location.hash = `#/search?q=${encodeURIComponent(query)}${genre ? `&genre=${encodeURIComponent(genre)}` : ""}`;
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
    fetchGenres(),
  ]);
  if (token !== renderToken) return;

  if (tabResult.status === "rejected") throw tabResult.reason;
  const data = tabResult.value;
  const homeData = homeResult.status === "fulfilled" ? homeResult.value : null;
  const genres = genreResult.status === "fulfilled" ? genreResult.value || [] : [];

  fillGenreOptions(document.getElementById("filter-genre"), genres);
  if (!genresCache.length && genres.length) {
    genresCache = genres;
    renderGenreList(genreSearchInput?.value || "");
    syncGenreDrawerActive();
  }

  const box = document.getElementById("home-content");
  if (!box) return;

  if (activeTab === "schedule") {
    const days = data.days || [];
    if (!days.length) {
      box.innerHTML = `<div class="panel"><p style="margin:0;color:var(--muted)">Jadwal belum tersedia.</p></div>`;
    } else {
      const today = new Intl.DateTimeFormat("id-ID", { weekday: "long", timeZone: "Asia/Jakarta" }).format();
      box.innerHTML = `<div class="day-picker" role="group" aria-label="Pilih hari">
        <button class="pick-chip active" type="button" aria-pressed="true">Semua</button>
        ${days.map(({ day }) => `<button type="button" class="pick-chip" aria-pressed="false">${esc(day)}</button>`).join("")}
      </div>` + days.map(({ day, animeList }) => `<section class="day-block">
        <h2>${esc(day)}${day === today ? '<span class="pill accent">Hari ini</span>' : ""}</h2>
        ${animeList?.length ? cardGrid(animeList, { tab: activeTab }) : '<p class="empty-note">Belum ada jadwal rilis.</p>'}
      </section>`).join("");
      const sections = box.querySelectorAll(".day-block");
      const buttons = box.querySelectorAll(".day-picker button");
      buttons.forEach((btn, index) => btn.addEventListener("click", () => {
        buttons.forEach((item) => {
          item.classList.toggle("active", item === btn);
          item.setAttribute("aria-pressed", String(item === btn));
        });
        sections.forEach((section, i) => section.hidden = index !== 0 && index !== i + 1);
      }));
    }
  } else {
    box.innerHTML = cardGrid(data.animeList || [], { tab: activeTab });
  }

  const top10 = homeData?.top10?.animeList || [];
  const movies = (homeData?.movie?.animeList || []).slice(0, 5);
  document.getElementById("trend-list").innerHTML = top10.length
    ? top10.map((item, i) => trendRow(item, i)).join("")
    : `<p class="empty-note">Trending belum tersedia.</p>`;
  document.getElementById("movie-list").innerHTML = movies.length
    ? movies.map((item, i) => trendRow(item, i, true)).join("")
    : `<p class="empty-note">Movie belum tersedia.</p>`;

  const heroEl = document.getElementById("hero-slider");
  const heroItems = top10.slice(0, 3);
  if (!heroItems.length || heroEl.hidden) {
    heroEl.hidden = true;
    return;
  }
  await renderHero(heroEl, heroItems, token);
}

async function renderHero(heroEl, heroItems, token) {
  const detailResults = await Promise.allSettled(
    heroItems.map((item) => api(`/anime/${encodeURIComponent(item.animeId)}`))
  );
  if (token !== renderToken) return;

  const slides = heroItems.map((item, i) => {
    const detail = detailResults[i].value;
    const synopsis = (detail?.synopsis?.paragraphs || []).join(" ").trim();
    const genres = (detail?.genreList || []).slice(0, 4);
    const rating = scoreValue(detail?.score) || scoreValue(item.score);
    const meta = [detail?.season || detail?.aired, detail?.type || item.type, detail?.status || item.status];
    const poster = posterUrl(item.poster || detail?.poster);
    const href = `#/anime/${encodeURIComponent(item.animeId)}`;

    return `<div class="hero-slide ${i === 0 ? "active" : ""}">
      ${poster ? `<a class="hero-banner" href="${href}" tabindex="-1" aria-label="Lihat detail ${esc(item.title)}">
        <img src="${poster}" alt="" fetchpriority="${i === 0 ? "high" : "low"}" referrerpolicy="no-referrer" onerror="this.remove()">
      </a>` : ""}
      <div class="hero-info">
        <div class="hero-kicker">${uiIcon("flame")} Trending #${esc(item.rank || i + 1)}</div>
        <h1>${esc(item.title)}</h1>
        <p class="hero-meta">${rating ? `<strong>★ ${esc(rating)}</strong>` : ""}${esc(meta.filter(Boolean).join(" • ") || "Anime Populer")}</p>
        ${synopsis ? `<p class="hero-synopsis">${esc(truncate(synopsis, 240))}</p>` : ""}
        ${genres.length ? `<div class="hero-genres">${genres.map((g) => `<span>${esc(g.title)}</span>`).join("")}</div>` : ""}
        <div class="hero-actions">
          <a class="btn btn-primary" href="${href}">Lihat Detail ${uiIcon("chevronRight")}</a>
          <a class="btn" href="#/search?q=${encodeURIComponent(item.title)}">${uiIcon("search")} Cari Serupa</a>
        </div>
      </div>
    </div>`;
  }).join("");

  heroEl.innerHTML = slides + (heroItems.length > 1 ? `<div class="hero-controls">
    <div class="hero-dots">${heroItems.map((item, i) =>
      `<button class="hero-dot" type="button" aria-label="Tampilkan ${esc(item.title)}" data-slide="${i}"></button>`
    ).join("")}</div>
    <button class="btn hero-toggle" type="button"></button>
    <button class="btn" type="button" data-step="-1" aria-label="Rekomendasi sebelumnya">${uiIcon("chevronLeft")}</button>
    <button class="btn" type="button" data-step="1" aria-label="Rekomendasi berikutnya">${uiIcon("chevronRight")}</button>
  </div>` : "");
  initHero(heroEl);
}

async function renderSearch(token, params) {
  const query = (params.get("q") || "").trim();
  const genreId = (params.get("genre") || "").trim();
  if (!query) {
    app.innerHTML = `<div class="panel"><h2>Pencarian</h2><p>Ketik judul anime di kolom pencarian atas.</p></div>`;
    return;
  }

  const dataPromise = genreId
    ? api(`/genres/${encodeURIComponent(genreId)}`)
    : api("/search", { q: query });
  const genresPromise = genreId ? fetchGenres().catch(() => []) : Promise.resolve([]);

  app.innerHTML = `
    <div class="crumbs"><a href="#/">Beranda</a><span>/</span><span>Pencarian</span></div>
    <div class="section-bar"><h2>Hasil untuk “${esc(query)}”</h2></div>
    ${skeletonGrid(10)}
  `;

  const [data, genres] = await Promise.all([dataPromise, genresPromise]);
  if (token !== renderToken) return;

  let list = data.animeList || [];
  let genreTitle = "";
  if (genreId) {
    genreTitle = genres.find((genre) => genre.genreId === genreId)?.title || genreId;
    const needle = query.toLowerCase();
    list = list.filter((item) => String(item.title || "").toLowerCase().includes(needle));
  }

  const heading = genreTitle
    ? `Hasil untuk “${query}” • ${genreTitle}`
    : `Hasil untuk “${query}”`;
  app.innerHTML = `
    <div class="crumbs"><a href="#/">Beranda</a><span>/</span><span>Pencarian</span></div>
    <div class="section-bar">
      <h2>${esc(heading)}</h2>
      <span class="pill">${list.length} hasil</span>
    </div>
    ${list.length ? cardGrid(list) : `<div class="panel empty-search" role="status">
      ${uiIcon("search")}<strong>Anime tidak ditemukan</strong>
      <p>Coba gunakan sebagian judul atau periksa ejaannya.</p>
      <button type="button" class="btn btn-primary" id="edit-search">Ubah pencarian</button>
      ${genreId ? `<a class="btn" href="#/search?q=${encodeURIComponent(query)}">Cari di semua genre</a>` : ""}
    </div>`}
  `;
  document.getElementById("edit-search")?.addEventListener("click", () => {
    searchInput.focus();
    searchInput.select();
  });
}

async function renderGenre(token, genreId) {
  app.innerHTML = `
    <div class="crumbs"><a href="#/">Beranda</a><span>/</span><span>Genre</span></div>
    ${skeletonGrid(10)}
  `;

  const data = await api(`/genres/${encodeURIComponent(genreId)}`);
  if (token !== renderToken) return;

  let genreList = data.genreList || [];
  if (!genreList.some((genre) => genre.genreId === genreId)) {
    genreList = await fetchGenres().catch(() => genreList);
    if (token !== renderToken) return;
  }
  const title =
    genreList.find((genre) => genre.genreId === genreId)?.title ||
    genreId.replace(/-/g, " ");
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
    ["Studio", data.studios],
    ["Produser", data.producers],
    ["Musim", data.season],
    ["Durasi", data.duration],
    ["Sumber", data.source],
    ["Tayang", data.aired],
    ["Total Episode", data.episodes],
    ["Judul Jepang", data.english && data.japanese],
  ].filter(([, value]) => value);

  app.innerHTML = `
    <div class="crumbs">
      <a href="#/">Beranda</a><span>/</span><span>${esc(data.title)}</span>
    </div>

    <section class="detail-head">
      <div class="detail-poster">
        ${posterUrl(data.poster) ? `<img src="${posterUrl(data.poster)}" alt="${esc(data.title)}" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}
      </div>
      <div class="detail-summary">
        <h1>${esc(data.title)}</h1>
        ${data.english || data.japanese ? `<p class="alt-titles">${esc(data.english || data.japanese)}</p>` : ""}
        <div class="badges">
          ${data.status ? `<span class="pill accent">${esc(data.status)}</span>` : ""}
          ${data.type ? `<span class="pill">${esc(data.type)}</span>` : ""}
          ${score ? `<span class="pill">★ ${esc(score)}</span>` : ""}
        </div>
        ${episodes.length ? `<button class="btn btn-primary" id="jump-episodes" type="button">${uiIcon("list")} Pilih Episode</button>` : ""}
      </div>
      <div class="detail-body">
        ${metaRows.length ? `<ul class="meta-list">${metaRows.map(([k, v]) => `<li><span>${esc(k)}:</span> ${esc(v)}</li>`).join("")}</ul>` : ""}
        ${synopsis ? `<div class="synopsis">${synopsis.split("\n").filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join("")}</div>` : ""}
        ${genreChips(data.genreList)}
      </div>
    </section>

    ${
      episodes.length
        ? `<section class="panel ep-panel" tabindex="-1">
            <h2>Daftar Episode <span class="count-pill" id="ep-count" aria-live="polite">${episodes.length}</span></h2>
            <div class="ep-tools">
              <label class="search-box">
                ${uiIcon("search")}
                <input id="ep-filter" type="search" aria-label="Cari episode" placeholder="Cari episode..." autocomplete="off" />
              </label>
              ${
                episodes.length > 1
                  ? `<button class="sort-btn" id="ep-sort" type="button" aria-label="Urutkan episode dari terlama">${uiIcon("sort")}<span>Terbaru</span></button>`
                  : ""
              }
            </div>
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
    document.getElementById("jump-episodes").addEventListener("click", () => {
      const panel = app.querySelector(".ep-panel");
      panel.focus({ preventScroll: true });
      panel.scrollIntoView({ block: "start" });
    });
    const listEl = document.getElementById("ep-list");
    const filterEl = document.getElementById("ep-filter");
    const sortEl = document.getElementById("ep-sort");
    const countEl = document.getElementById("ep-count");
    let reversed = false;

    function paintEpisodes() {
      const q = filterEl.value.trim().toLowerCase();
      const filtered = q
        ? episodes.filter((ep) => String(ep.title ?? "").toLowerCase().includes(q))
        : episodes;
      const ordered = reversed ? [...filtered].reverse() : filtered;
      listEl.innerHTML = ordered.length
        ? ordered
            .map((ep) => {
              const num = episodeNumber(ep.title);
              return `<a class="ep-chip" href="#/episode/${encodeURIComponent(ep.episodeId)}" title="Eps ${esc(num)}" aria-label="Episode ${esc(num)}"><span class="ep-chip-k">EPS</span><span class="ep-chip-n">${esc(num)}</span></a>`;
            })
            .join("")
        : `<p class="empty-note">Episode tidak ditemukan. Coba angka lain.</p>`;
      if (countEl) {
        countEl.textContent = q ? `${filtered.length}/${episodes.length}` : String(episodes.length);
      }
      if (sortEl) {
        sortEl.querySelector("span").textContent = reversed ? "Terlama" : "Terbaru";
        sortEl.setAttribute(
          "aria-label",
          reversed ? "Urutkan episode dari terbaru" : "Urutkan episode dari terlama"
        );
      }
    }

    filterEl.addEventListener("input", paintEpisodes);
    sortEl?.addEventListener("click", () => {
      reversed = !reversed;
      paintEpisodes();
    });
    paintEpisodes();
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

  const qualities = (data.server?.qualities || [])
    .map((quality) => ({
      ...quality,
      serverList: (quality.serverList || []).filter((server) => server?.serverId),
    }))
    .filter((quality) => quality.serverList.length > 0);
  const allServers = qualities.flatMap((quality) => quality.serverList || []);
  const synopsis = (data.synopsis?.paragraphs || []).join("\n").trim();

  // Pilih server default yang benar-benar playable (hindari sametv 403, Mega mati, dll).
  const picked = await chooseInitialStream(allServers, data.defaultStreamingUrl, token);
  if (token !== renderToken) return;
  const initialUrl = picked?.url || "";
  const activeServerId = picked?.serverId || "";
  const initialQualityIndex = Math.max(
    0,
    qualities.findIndex((quality) =>
      (quality.serverList || []).some((server) => server.serverId === activeServerId)
    )
  );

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
              ? `<div class="source-picker" id="source-picker">
                  <div class="picker-row">
                    <span class="picker-label">Resolusi</span>
                    <div class="picker-chips" role="group" aria-label="Pilih resolusi">
                      ${qualities
                        .map(
                          (quality, index) =>
                            `<button class="pick-chip quality-chip ${index === initialQualityIndex ? "active" : ""}" type="button" data-quality-index="${index}" aria-pressed="${index === initialQualityIndex}">${esc(qualityName(quality.title))}</button>`
                        )
                        .join("")}
                    </div>
                  </div>
                  <div class="picker-row">
                    <span class="picker-label">Server</span>
                    <div class="picker-chips" id="server-chips" role="group" aria-label="Pilih server">
                      ${(qualities[initialQualityIndex]?.serverList || [])
                        .map(
                          (server) =>
                            `<button class="pick-chip server-chip ${server.serverId === activeServerId ? "active" : ""}" type="button" data-server-id="${esc(server.serverId)}" aria-pressed="${server.serverId === activeServerId}">${esc(server.title || "Server")}</button>`
                        )
                        .join("")}
                    </div>
                  </div>
                  <p class="picker-note">Ganti server bila video tidak berputar.</p>
                </div>`
              : ""
          }
        </section>

        <nav class="ep-nav" aria-label="Navigasi episode">
          ${
            data.hasPrevEpisode && data.prevEpisode
              ? `<a href="#/episode/${encodeURIComponent(data.prevEpisode.episodeId)}">
                  <span class="ep-nav-dir">${uiIcon("chevronLeft")} Sebelumnya</span>
                  <strong>${esc(navEpisodeLabel(data.prevEpisode, allEpisodes))}</strong>
                </a>`
              : `<a class="disabled" aria-disabled="true">
                  <span class="ep-nav-dir">${uiIcon("chevronLeft")} Sebelumnya</span>
                  <strong>Tidak tersedia</strong>
                </a>`
          }
          ${
            data.hasNextEpisode && data.nextEpisode
              ? `<a href="#/episode/${encodeURIComponent(data.nextEpisode.episodeId)}">
                  <span class="ep-nav-dir">Berikutnya ${uiIcon("chevronRight")}</span>
                  <strong>${esc(navEpisodeLabel(data.nextEpisode, allEpisodes))}</strong>
                </a>`
              : `<a class="disabled" aria-disabled="true">
                  <span class="ep-nav-dir">Berikutnya ${uiIcon("chevronRight")}</span>
                  <strong>Belum tersedia</strong>
                </a>`
          }
        </nav>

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
            ? `<div class="side-panel side-ep-panel">
                <div class="side-head">Daftar Episode <span>${allEpisodes.length}</span></div>
                <div class="side-ep-tools">
                  <label class="search-box">
                    ${uiIcon("search")}
                    <input id="side-ep-filter" type="search" placeholder="Cari episode..." aria-label="Cari episode" autocomplete="off" />
                  </label>
                </div>
                <div class="side-ep-list" id="side-ep-list">
                  ${allEpisodes
                    .map((ep) => {
                      const current = ep.episodeId === episodeId;
                      const num = episodeNumber(ep.title);
                      return `<a class="side-ep-link ${current ? "current" : ""}" ${current ? 'aria-current="page"' : ""} href="#/episode/${encodeURIComponent(ep.episodeId)}" title="Eps ${esc(num)}">${esc(num)}</a>`;
                    })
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

  const picker = document.getElementById("source-picker");
  if (picker) {
    const qualityBtns = Array.from(picker.querySelectorAll(".quality-chip"));
    const serverWrap = document.getElementById("server-chips");
    let activeQuality = initialQualityIndex;
    let selectedServer = activeServerId;
    let loadSeq = 0;

    const markActiveServer = () => {
      serverWrap.querySelectorAll(".server-chip").forEach((btn) => {
        const isActive = btn.dataset.serverId === selectedServer;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-pressed", String(isActive));
      });
    };

    const renderServers = () => {
      const quality = qualities[activeQuality];
      serverWrap.innerHTML = (quality?.serverList || [])
        .map(
          (server) =>
            `<button class="pick-chip server-chip ${server.serverId === selectedServer ? "active" : ""}" type="button" data-server-id="${esc(server.serverId)}" aria-pressed="${server.serverId === selectedServer}">${esc(server.title || "Server")}</button>`
        )
        .join("");
    };

    const loadServer = async (btn) => {
      if (!btn || btn.disabled || btn.classList.contains("active")) return;
      const seq = ++loadSeq;
      const serverId = btn.dataset.serverId;
      const original = btn.textContent;
      serverWrap.querySelectorAll(".server-chip").forEach((b) => {
        b.disabled = true;
        b.classList.remove("active");
        b.setAttribute("aria-pressed", "false");
      });
      btn.textContent = "Memuat...";
      try {
        const server = await api(`/server/${encodeURIComponent(serverId)}`);
        if (token !== renderToken || seq !== loadSeq) return;
        const url = safeUrl(server.url || server.serverUrl);
        if (!url) throw new Error("Link streaming tidak tersedia.");
        if (isBadEmbedUrl(url)) throw new Error("Server ini tidak tersedia. Coba server lain.");
        selectedServer = serverId;
        markActiveServer();
        setPlayerSource(url);
      } catch (err) {
        if (token !== renderToken || seq !== loadSeq) return;
        markActiveServer();
        toast(err.message || "Gagal memuat server.");
      } finally {
        if (token === renderToken && seq === loadSeq) {
          serverWrap.querySelectorAll(".server-chip").forEach((b) => {
            b.disabled = false;
          });
          btn.textContent = original;
        }
      }
    };

    picker.addEventListener("click", (event) => {
      const target = event.target.closest("button");
      if (!target) return;
      if (target.classList.contains("quality-chip")) {
        const next = Number(target.dataset.qualityIndex);
        if (next === activeQuality) return;
        loadSeq++;
        activeQuality = next;
        selectedServer = "";
        qualityBtns.forEach((btn, i) => {
          btn.classList.toggle("active", i === activeQuality);
          btn.setAttribute("aria-pressed", String(i === activeQuality));
        });
        renderServers();
        const list = qualities[activeQuality]?.serverList || [];
        const best = [...list].sort((a, b) => serverPriority(b) - serverPriority(a))[0];
        const bestBtn = Array.from(serverWrap.children).find(
          (btn) => btn.dataset.serverId === best?.serverId
        );
        if (bestBtn) loadServer(bestBtn);
      } else if (target.classList.contains("server-chip")) {
        loadServer(target);
      }
    });
  }

  const sideList = document.getElementById("side-ep-list");
  const sideFilter = document.getElementById("side-ep-filter");
  if (sideList) {
    const paintSideEpisodes = () => {
      const q = sideFilter ? sideFilter.value.trim().toLowerCase() : "";
      const filtered = q
        ? allEpisodes.filter((ep) => String(ep.title ?? "").toLowerCase().includes(q))
        : allEpisodes;
      sideList.innerHTML = filtered.length
        ? filtered
            .map((ep) => {
              const current = ep.episodeId === episodeId;
              const num = episodeNumber(ep.title);
              return `<a class="side-ep-link ${current ? "current" : ""}" ${current ? 'aria-current="page"' : ""} href="#/episode/${encodeURIComponent(ep.episodeId)}" title="Eps ${esc(num)}">${esc(num)}</a>`;
            })
            .join("")
        : `<p class="empty-note">Episode tidak ditemukan.</p>`;
      const currentEl = sideList.querySelector(".side-ep-link.current");
      if (currentEl && !q) {
        const style = getComputedStyle(sideList);
        const gap = parseFloat(style.rowGap) || 0;
        const padTop = parseFloat(style.paddingTop) || 0;
        const step = currentEl.offsetHeight + gap;
        sideList.scrollTop = Math.max(0, currentEl.offsetTop - padTop - step);
      }
    };
    sideFilter?.addEventListener("input", paintSideEpisodes);
    paintSideEpisodes();
  }

  bindDownloads(data.downloadUrl);

  // Muat player utama, atau fallback ke server terbaik pada resolusi awal.
  if (initialUrl) {
    setPlayerSource(initialUrl);
  } else if (picker) {
    const list = qualities[initialQualityIndex]?.serverList || [];
    const best = [...list].sort((a, b) => serverPriority(b) - serverPriority(a))[0];
    const serverWrap = document.getElementById("server-chips");
    const bestBtn = serverWrap
      ? Array.from(serverWrap.children).find((btn) => btn.dataset.serverId === best?.serverId)
      : null;
    if (bestBtn) bestBtn.click();
  }
}

async function renderBatch(token, batchId) {
  app.innerHTML = `<div class="panel"><div class="loading"><span class="spinner"></span> Memuat batch...</div></div>`;

  const data = await api(`/batch/${encodeURIComponent(batchId)}`);
  if (token !== renderToken) return;

  const batchSynopsis =
    typeof data.synopsis === "string"
      ? data.synopsis.trim()
      : (data.synopsis?.paragraphs || []).join("\n").trim();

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
        ${batchSynopsis ? `<div class="synopsis">${batchSynopsis.split("\n").filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join("")}</div>` : ""}
        ${genreChips(data.genreList)}
      </div>
    </section>

    <section class="panel">
      <h2>Link Download Batch</h2>
      ${downloadsHtml(data.downloadUrl)}
    </section>
  `;
  bindDownloads(data.downloadUrl);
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
  closeGenreDrawer();
  const token = ++renderToken;
  const route = getRoute();

  if (heroTimer) {
    clearInterval(heroTimer);
    heroTimer = null;
  }

  const currentHash = location.hash || "#/";
  document.querySelector(".header-pill")?.classList.toggle("active", currentHash === "#/schedule");

  searchInput.value = route.path === "/search" ? route.params.get("q") || "" : "";
  syncGenreDrawerActive();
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
  if (!query) {
    searchInput.focus();
    return;
  }
  location.hash = `#/search?q=${encodeURIComponent(query)}`;
});

menuToggle?.addEventListener("click", () => {
  if (genreDrawer?.classList.contains("open")) {
    closeGenreDrawer(true);
  } else {
    openGenreDrawer();
  }
});

genreClose?.addEventListener("click", () => closeGenreDrawer(true));
genreOverlay?.addEventListener("click", () => closeGenreDrawer(false));

genreList?.addEventListener("click", (event) => {
  if (event.target.closest("a.genre-link")) closeGenreDrawer(false);
});

genreSearchInput?.addEventListener("input", () => renderGenreList(genreSearchInput.value));

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && genreDrawer?.classList.contains("open")) {
    closeGenreDrawer(true);
  }
});

window.addEventListener("hashchange", handleRoute);
initGenreDrawer();
handleRoute();
