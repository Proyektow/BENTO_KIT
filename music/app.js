const DB_NAME = "BentoMusicDB_v1";
const STORE_NAME = "tracks";
const SETTINGS_KEY = "bentomusic_settings_v1";
const STREAM_LINKS_KEY = "bentomusic_streams_v1";
const SEARCH_HIST_KEY = "bentomusic_search_hist_v1";

let dynamicInstances = [
  "https://inv.nadeko.net",
  "https://invidious.nerdvpn.de",
  "https://pipedapi.kavin.rocks",
  "https://pipedapi.adminforge.de",
  "https://vid.puffyan.us"
];
let instancesRefreshed = false;

const audio = new Audio();
audio.preload = "auto";
audio.setAttribute("playsinline", "");

let savedTracks = [];
let externalTracks = [];
let streamLinks = BentoCore.storage.getJson(STREAM_LINKS_KEY, []);
let searchHistory = BentoCore.storage.getJson(SEARCH_HIST_KEY, []);
if (!Array.isArray(searchHistory)) searchHistory = [];

let tracks = [];
let queue = [];
let onlineQueue = [];
let currentTrackId = null;
let currentBlobUrl = null;
let currentOnlineMeta = null;

let ytPlayer = null;
let ytReady = false;
let ytTimer = null;
let activeMode = "local"; // "local" | "online-audio" | "yt-fallback" | "spotify"

let settings = BentoCore.storage.getJson(SETTINGS_KEY, {});
const initialLoopMode = settings.loopMode || (settings.loop ? "one" : "none");
settings = {
  rate: Number(settings.rate) || 1,
  loopMode: ["none", "one", "all"].includes(initialLoopMode) ? initialLoopMode : "none",
  shuffle: !!settings.shuffle
};

let sleepTimerId = null;
let sleepTimerEndTs = 0;

let navStack = [];
let currentScreen = {
  id: "root",
  title: "BENTO MUSIC",
  items: [],
  cursor: 0
};
let activeScreenMode = "menu"; // "menu" | "nowplaying" | "search" | "inline"
let inlinePromptCallback = null;
let searchCategoryFilter = "all"; // "all" | "songs" | "albums" | "free"
let lastSearchResults = [];

const headerTitleEl = document.getElementById("screenHeaderTitle");
const statusRightEl = document.getElementById("screenStatusRight");
const menuViewEl = document.getElementById("menuView");
const menuListEl = document.getElementById("menuList");
const nowPlayingViewEl = document.getElementById("nowPlayingView");
const searchViewEl = document.getElementById("searchView");
const inlineInputViewEl = document.getElementById("inlineInputView");
const inlinePromptTitleEl = document.getElementById("inlinePromptTitle");
const inlinePromptMainEl = document.getElementById("inlinePromptMain");
const inlinePromptExtraEl = document.getElementById("inlinePromptExtra");
const lcdSearchInput = document.getElementById("lcdSearchInput");
const lcdSearchResultsEl = document.getElementById("lcdSearchResults");
const ctxLeftEl = document.getElementById("ctxLeft");
const ctxRightEl = document.getElementById("ctxRight");

const usbPicker = document.createElement("input");
usbPicker.type = "file";
usbPicker.setAttribute("webkitdirectory", "");
usbPicker.setAttribute("directory", "");
usbPicker.multiple = true;
usbPicker.hidden = true;
document.body.appendChild(usbPicker);

function hapticTick() {
  try {
    if (navigator.vibrate) navigator.vibrate(8);
  } catch (e) {}
}

function notify(text) {
  const el = document.getElementById("toast");
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove("show"), 2600);
}

function saveSettings() {
  BentoCore.storage.setJson(SETTINGS_KEY, settings);
}

function saveStreamLinks() {
  BentoCore.storage.setJson(STREAM_LINKS_KEY, streamLinks);
}

function saveSearchHistory(term) {
  const clean = term.trim();
  if (!clean) return;
  searchHistory = [clean, ...searchHistory.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 10);
  BentoCore.storage.setJson(SEARCH_HIST_KEY, searchHistory);
}

function syncCombinedTracks() {
  tracks = [...externalTracks, ...savedTracks].sort((a, b) =>
    a.title.localeCompare(b.title, "es")
  );
  if (!queue.length) queue = [...tracks];
}

// =========================================================================
// MEDIASESSION API (REPRODUCCIÓN EN SEGUNDO PLANO Y PANTALLA BLOQUEADA)
// =========================================================================
function updateMediaSession(title, artist, album = "Bento Music") {
  if (!("mediaSession" in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: title || "Bento Music",
      artist: artist || "Audio local",
      album,
      artwork: [
        { src: "./icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "./icon-512.png", sizes: "512x512", type: "image/png" }
      ]
    });
    navigator.mediaSession.playbackState = isAnyPlaying() ? "playing" : "paused";

    navigator.mediaSession.setActionHandler("play", () => {
      if (activeMode === "yt-fallback" && ytPlayer && ytReady) ytPlayer.playVideo();
      else audio.play().catch(() => {});
      renderScreen();
    });
    navigator.mediaSession.setActionHandler("pause", () => {
      if (activeMode === "yt-fallback" && ytPlayer && ytReady) ytPlayer.pauseVideo();
      else audio.pause();
      renderScreen();
    });
    navigator.mediaSession.setActionHandler("previoustrack", () => playPrevTrack());
    navigator.mediaSession.setActionHandler("nexttrack", () => playNextTrack());
    navigator.mediaSession.setActionHandler("seekbackward", (details) => {
      const skip = (details && details.seekOffset) || 10;
      if (isFinite(audio.duration)) audio.currentTime = Math.max(0, audio.currentTime - skip);
    });
    navigator.mediaSession.setActionHandler("seekforward", (details) => {
      const skip = (details && details.seekOffset) || 10;
      if (isFinite(audio.duration)) audio.currentTime = Math.min(audio.duration, audio.currentTime + skip);
    });
    navigator.mediaSession.setActionHandler("seekto", (details) => {
      if (details && typeof details.seekTime === "number" && isFinite(audio.duration)) {
        audio.currentTime = Math.max(0, Math.min(audio.duration, details.seekTime));
      }
    });
  } catch (e) {}
}

function updateMediaSessionPosition() {
  if (!("mediaSession" in navigator) || typeof navigator.mediaSession.setPositionState !== "function") return;
  if ((activeMode === "local" || activeMode === "online-audio") && isFinite(audio.duration) && audio.duration > 0) {
    try {
      navigator.mediaSession.setPositionState({
        duration: audio.duration,
        playbackRate: audio.playbackRate || 1,
        position: Math.min(audio.duration, Math.max(0, audio.currentTime || 0))
      });
    } catch (e) {}
  }
}

// =========================================================================
// MOTOR DE BÚSQUEDA MUSICAL PARALELO + HISTORIAL LCD
// =========================================================================
async function refreshLiveInstances() {
  if (instancesRefreshed) return;
  instancesRefreshed = true;
  try {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 2200);
    const res = await fetch("https://api.invidious.io/instances.json?sort_by=health", { signal: controller.signal });
    if (!res.ok) return;
    const list = await res.json();
    const healthy = list
      .filter((entry) => Array.isArray(entry) && entry[1] && entry[1].api === true && entry[1].type === "https")
      .map((entry) => entry[1].uri)
      .slice(0, 5);
    if (healthy.length) {
      dynamicInstances = [...new Set([...healthy, ...dynamicInstances])];
    }
  } catch (e) {}
}

function fetchRaceYtCatalog(query) {
  const encoded = encodeURIComponent(query);
  const candidates = dynamicInstances.slice(0, 5).map(async (base) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2800);
    try {
      const isPiped = base.includes("piped");
      const endpoint = isPiped
        ? `${base}/search?q=${encoded}&filter=music_songs`
        : `${base}/api/v1/search?q=${encoded}&type=video`;
      const res = await fetch(endpoint, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      const rawItems = isPiped ? (data.items || []) : (Array.isArray(data) ? data : []);
      const normalized = rawItems
        .map((it) => {
          if (isPiped) {
            const match = (it.url || "").match(/v=([a-zA-Z0-9_-]{11})/);
            if (!match) return null;
            return {
              source: "yt",
              videoId: match[1],
              title: it.title || "Sin título",
              author: it.uploaderName || "En línea",
              duration: it.duration || 0
            };
          }
          if (!it.videoId) return null;
          return {
            source: "yt",
            videoId: it.videoId,
            title: it.title || "Sin título",
            author: it.author || "En línea",
            duration: it.lengthSeconds || 0
          };
        })
        .filter(Boolean)
        .slice(0, 18);
      if (!normalized.length) throw new Error("Vacío");
      return normalized;
    } catch (e) {
      clearTimeout(timer);
      throw e;
    }
  });
  return Promise.any(candidates).catch(() => []);
}

async function fetchAudiusCatalog(query) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2800);
  try {
    const res = await fetch(
      `https://discoveryprovider.audius.co/v1/tracks/search?query=${encodeURIComponent(query)}&limit=10`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (!res.ok) return [];
    const audData = await res.json();
    return (audData.data || []).map((t) => ({
      source: "audius",
      videoId: `aud-${t.id}`,
      streamUrl: `https://discoveryprovider.audius.co/v1/tracks/${t.id}/stream`,
      title: t.title || "Sin título",
      author: (t.user && t.user.name) || "Audius",
      duration: t.duration || 0
    }));
  } catch (e) {
    clearTimeout(timer);
    return [];
  }
}

async function searchOnlineCatalog(query, filter) {
  refreshLiveInstances(); // no bloquea la primera búsqueda
  const q = filter === "albums" && !/album|sesion|mix/i.test(query) ? `${query} album completo` : query;
  const [ytList, audList] = await Promise.all([
    filter === "free" ? Promise.resolve([]) : fetchRaceYtCatalog(q),
    fetchAudiusCatalog(query)
  ]);

  let combined = filter === "free" ? audList : [...ytList, ...audList];
  if (filter === "songs") {
    combined = combined.filter((x) => !x.duration || x.duration <= 660);
  } else if (filter === "albums") {
    const longOnes = combined.filter((x) => x.duration >= 600);
    if (longOnes.length) combined = longOnes;
  }
  return combined;
}

async function resolveDirectAudioStream(item) {
  if (item.source === "audius" && item.streamUrl) return item.streamUrl;
  const attempts = dynamicInstances.slice(0, 5).map(async (base) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const isPiped = base.includes("piped");
      const endpoint = isPiped ? `${base}/streams/${item.videoId}` : `${base}/api/v1/videos/${item.videoId}`;
      const res = await fetch(endpoint, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error("Fail");
      const data = await res.json();
      if (isPiped && Array.isArray(data.audioStreams) && data.audioStreams.length) {
        const m4a = data.audioStreams.find((s) => (s.mimeType || "").includes("mp4"));
        const chosen = m4a || data.audioStreams[0];
        if (chosen && chosen.url) return chosen.url;
      } else if (!isPiped && Array.isArray(data.adaptiveFormats) && data.adaptiveFormats.length) {
        const audioOnly = data.adaptiveFormats.filter((f) => (f.type || "").startsWith("audio/"));
        const m4a = audioOnly.find((f) => (f.type || "").includes("mp4"));
        const chosen = m4a || audioOnly[0];
        if (chosen && chosen.url) return chosen.url;
      }
      throw new Error("Sin stream");
    } catch (e) {
      clearTimeout(timer);
      throw e;
    }
  });
  return Promise.any(attempts).catch(() => null);
}

function openLcdSearch(prefill = "") {
  activeScreenMode = "search";
  renderScreen();
  if (prefill) {
    lcdSearchInput.value = prefill;
    runLcdSearch();
  } else {
    renderLcdSearchList();
    setTimeout(() => lcdSearchInput.focus(), 40);
  }
}

function renderLcdSearchList(loadingMsg = "") {
  lcdSearchResultsEl.innerHTML = "";
  const frag = document.createDocumentFragment();

  if (loadingMsg) {
    const div = document.createElement("div");
    div.style.cssText = "padding:12px 6px;font-family:var(--mono);font-size:0.68rem;color:var(--ok);";
    div.textContent = loadingMsg;
    lcdSearchResultsEl.appendChild(div);
    return;
  }

  if (lastSearchResults.length) {
    lastSearchResults.forEach((r) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "lcd-res-item";
      const durText = r.duration > 0 ? formatTime(r.duration) : "ESCUCHAR";
      const srcBadge = r.source === "audius" ? "LIBRE" : durText;
      btn.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(r.title)}</span><span class="lcd-res-meta">${escapeHtml(srcBadge)}</span>`;
      btn.onclick = () => {
        onlineQueue = [...lastSearchResults];
        playOnlineVideoResult(r);
      };
      frag.appendChild(btn);
    });
    lcdSearchResultsEl.appendChild(frag);
    return;
  }

  if (searchHistory.length) {
    const hdr = document.createElement("div");
    hdr.style.cssText = "padding:5px 4px;font-family:var(--mono);font-size:0.56rem;color:var(--muted);text-transform:uppercase;";
    hdr.textContent = "Búsquedas recientes";
    frag.appendChild(hdr);

    searchHistory.forEach((term) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "lcd-res-item";
      btn.innerHTML = `<span>${escapeHtml(term)}</span><span class="lcd-res-meta">REP.</span>`;
      btn.onclick = () => {
        lcdSearchInput.value = term;
        runLcdSearch();
      };
      frag.appendChild(btn);
    });
  } else {
    const emp = document.createElement("div");
    emp.style.cssText = "padding:14px 6px;font-family:var(--mono);font-size:0.66rem;color:var(--muted);";
    emp.textContent = "Escribe un artista, canción o disco y pulsa Buscar. Se reproducirá en cola continua.";
    frag.appendChild(emp);
  }
  lcdSearchResultsEl.appendChild(frag);
}

async function runLcdSearch() {
  const term = lcdSearchInput.value.trim();
  if (!term) {
    lastSearchResults = [];
    renderLcdSearchList();
    return;
  }

  // Coincidencias locales instantáneas si no hay red
  const qLower = term.toLowerCase();
  const localHits = tracks.filter(
    (t) => t.title.toLowerCase().includes(qLower) || (t.folder && t.folder.toLowerCase().includes(qLower))
  );

  if (!navigator.onLine) {
    if (localHits.length) {
      lcdSearchResultsEl.innerHTML = "";
      localHits.forEach((tr) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "lcd-res-item";
        btn.innerHTML = `<span>${escapeHtml(tr.title)}</span><span class="lcd-res-meta">LOCAL</span>`;
        btn.onclick = () => playFromList(localHits, tr.id);
        lcdSearchResultsEl.appendChild(btn);
      });
    } else {
      renderLcdSearchList("Sin conexión a internet. Prueba con tus pistas locales o pendrive.");
    }
    return;
  }

  saveSearchHistory(term);
  renderLcdSearchList(`Buscando "${term}" en paralelo...`);
  const res = await searchOnlineCatalog(term, searchCategoryFilter);

  if (!res.length && !localHits.length) {
    lcdSearchResultsEl.innerHTML = "";
    const msg = document.createElement("div");
    msg.style.cssText = "padding:10px 6px;font-family:var(--mono);font-size:0.66rem;color:var(--muted);display:grid;gap:6px;";
    msg.innerHTML = `<span>Sin resultados directos de red para "${escapeHtml(term)}".</span>`;
    const spBtn = document.createElement("button");
    spBtn.type = "button";
    spBtn.className = "lcd-res-item";
    spBtn.innerHTML = `<span>Abrir "${escapeHtml(term)}" en Spotify</span><span class="lcd-res-meta">EXT</span>`;
    spBtn.onclick = () => openInSpotify(term);
    msg.appendChild(spBtn);
    lcdSearchResultsEl.appendChild(msg);
    return;
  }

  lastSearchResults = res;
  renderLcdSearchList();
}

document.getElementById("lcdSearchBtn").onclick = () => {
  hapticTick();
  runLcdSearch();
};
lcdSearchInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    runLcdSearch();
  } else if (e.key === "Escape") {
    activeScreenMode = "menu";
    renderScreen();
  }
});

document.querySelectorAll("#lcdSearchCats .lcd-cat").forEach((chip) => {
  chip.onclick = () => {
    document.querySelectorAll("#lcdSearchCats .lcd-cat").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    searchCategoryFilter = chip.dataset.scat;
    if (lcdSearchInput.value.trim()) runLcdSearch();
  };
});

// =========================================================================
// PANEL EN LINEA PARA PEGAR URL
// =========================================================================
function openInlinePrompt({ title, placeholder, extraPlaceholder = "", confirmLabel = "Aceptar", onConfirm }) {
  activeScreenMode = "inline";
  inlinePromptCallback = onConfirm;
  inlinePromptTitleEl.textContent = title;
  inlinePromptMainEl.value = "";
  inlinePromptMainEl.placeholder = placeholder || "Escribe aquí...";
  if (extraPlaceholder) {
    inlinePromptExtraEl.classList.remove("hidden");
    inlinePromptExtraEl.value = "";
    inlinePromptExtraEl.placeholder = extraPlaceholder;
  } else {
    inlinePromptExtraEl.classList.add("hidden");
    inlinePromptExtraEl.value = "";
  }
  document.getElementById("inlinePromptConfirm").textContent = confirmLabel;
  renderScreen();
  setTimeout(() => inlinePromptMainEl.focus(), 40);
}

function closeInlinePrompt() {
  activeScreenMode = "menu";
  inlinePromptCallback = null;
  renderScreen();
}

document.getElementById("inlinePromptCancel").onclick = closeInlinePrompt;
document.getElementById("inlinePromptConfirm").onclick = () => {
  const val = inlinePromptMainEl.value.trim();
  const extra = inlinePromptExtraEl.value.trim();
  if (!val) {
    notify("Escribe algo antes de continuar.");
    return;
  }
  const cb = inlinePromptCallback;
  closeInlinePrompt();
  if (typeof cb === "function") cb(val, extra);
};

// =========================================================================
// RESPALDO YOUTUBE IFRAME (SOLO SI EL FLUJO DIRECTO NO RESPONDE)
// =========================================================================
function ensureYtApi() {
  if (window.YT && window.YT.Player) {
    if (!ytPlayer) initYtPlayer();
    return;
  }
  if (document.getElementById("yt-iframe-api")) return;
  const tag = document.createElement("script");
  tag.id = "yt-iframe-api";
  tag.src = "https://www.youtube.com/iframe_api";
  document.head.appendChild(tag);
}

window.onYouTubeIframeAPIReady = function () {
  initYtPlayer();
};

function initYtPlayer() {
  ytPlayer = new YT.Player("ytPlayerFrame", {
    height: "1",
    width: "1",
    playerVars: { playsinline: 1, controls: 0, disablekb: 1 },
    events: {
      onReady: () => { ytReady = true; },
      onStateChange: (e) => {
        if (activeMode !== "yt-fallback") return;
        if (e.data === YT.PlayerState.PLAYING) {
          startYtProgressLoop();
          renderScreen();
        } else if (e.data === YT.PlayerState.PAUSED) {
          stopYtProgressLoop();
          renderScreen();
        } else if (e.data === YT.PlayerState.ENDED) {
          if (settings.loopMode === "one" && ytPlayer) {
            ytPlayer.seekTo(0);
            ytPlayer.playVideo();
          } else {
            playNextTrack();
          }
        }
      },
      onError: () => notify("Pista restringida o sin conexión")
    }
  });
}

function startYtProgressLoop() {
  stopYtProgressLoop();
  ytTimer = setInterval(() => {
    if (activeMode !== "yt-fallback" || !ytPlayer || !ytReady) return;
    const dur = ytPlayer.getDuration ? ytPlayer.getDuration() : 0;
    const cur = ytPlayer.getCurrentTime ? ytPlayer.getCurrentTime() : 0;
    if (dur > 0) {
      document.getElementById("npBarFill").style.width = `${(cur / dur) * 100}%`;
      document.getElementById("npCurrentTime").textContent = formatTime(cur);
      document.getElementById("npDuration").textContent = formatTime(dur);
    }
  }, 600);
}

function stopYtProgressLoop() {
  if (ytTimer) {
    clearInterval(ytTimer);
    ytTimer = null;
  }
}

function stopAllPlayback() {
  audio.pause();
  stopYtProgressLoop();
  if (ytPlayer && ytReady && typeof ytPlayer.stopVideo === "function") {
    try { ytPlayer.stopVideo(); } catch (e) {}
  }
  document.getElementById("spotifyEmbedBox").innerHTML = "";
}

async function playOnlineVideoResult(item) {
  if (!navigator.onLine) {
    notify("Sin conexión a internet");
    return;
  }
  stopAllPlayback();
  currentTrackId = `yt-${item.videoId}`;
  currentOnlineMeta = item;
  activeMode = "online-audio";
  openNowPlaying();
  notify("Conectando audio en segundo plano...");

  const streamUrl = await resolveDirectAudioStream(item);
  if (streamUrl) {
    if (currentBlobUrl) {
      URL.revokeObjectURL(currentBlobUrl);
      currentBlobUrl = null;
    }
    audio.src = streamUrl;
    audio.playbackRate = settings.rate;
    audio.loop = settings.loopMode === "one";
    try {
      await audio.play();
      updateMediaSession(item.title, item.author || "Bento Music", "En línea");
      renderScreen();
      return;
    } catch (e) {}
  }

  if (item.source === "audius") {
    notify("No se pudo reproducir la pista de Audius");
    return;
  }

  activeMode = "yt-fallback";
  ensureYtApi();
  renderScreen();

  const launch = () => {
    if (!ytReady || !ytPlayer) {
      setTimeout(launch, 300);
      return;
    }
    ytPlayer.setPlaybackRate(settings.rate);
    ytPlayer.loadVideoById(item.videoId);
  };
  launch();
}

function saveCurrentOnlineTrack() {
  if (!currentOnlineMeta) {
    notify("No hay ninguna pista en línea sonando");
    return;
  }
  const exists = streamLinks.some((s) => s.videoId === currentOnlineMeta.videoId);
  if (exists) {
    notify("Ya estaba guardada en Favoritos");
    return;
  }
  streamLinks.unshift({
    id: `stream-${Date.now()}`,
    name: currentOnlineMeta.title,
    author: currentOnlineMeta.author || "",
    source: currentOnlineMeta.source || "yt",
    type: currentOnlineMeta.source === "audius" ? "audius-track" : "yt-video",
    videoId: currentOnlineMeta.videoId,
    streamUrl: currentOnlineMeta.streamUrl || null,
    url: currentOnlineMeta.streamUrl || `https://www.youtube.com/watch?v=${currentOnlineMeta.videoId}`
  });
  saveStreamLinks();
  notify("Guardada en Favoritos en línea");
}

document.getElementById("btnQuickSaveFav").onclick = saveCurrentOnlineTrack;

function parseStreamUrl(rawUrl) {
  const url = rawUrl.trim();
  if (/youtu\.be|youtube\.com/i.test(url)) {
    const listMatch = url.match(/[?&]list=([a-zA-Z0-9_-]+)/);
    const vidMatch = url.match(/(?:v=|youtu\.be\/|shorts\/)([a-zA-Z0-9_-]{11})/);
    if (listMatch) return { type: "yt-list", listId: listMatch[1], videoId: vidMatch ? vidMatch[1] : null, url };
    if (vidMatch) return { type: "yt-video", videoId: vidMatch[1], url };
  }
  const spMatch = url.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?(track|playlist|album)\/([a-zA-Z0-9]+)/i);
  if (spMatch) return { type: "spotify", kind: spMatch[1].toLowerCase(), spotifyId: spMatch[2], url };
  return null;
}

function addAndPlayStreamPrompt() {
  if (!navigator.onLine) {
    notify("Necesitas conexión a internet para añadir enlaces.");
    return;
  }
  openInlinePrompt({
    title: "PEGAR ENLACE YT O SPOTIFY",
    placeholder: "https://youtu.be/... o open.spotify.com/...",
    extraPlaceholder: "Nombre para guardar (opcional)...",
    confirmLabel: "Guardar y abrir",
    onConfirm: (raw, labelInput) => {
      const parsed = parseStreamUrl(raw);
      if (!parsed) {
        notify("Enlace no válido");
        return;
      }
      const defaultName =
        parsed.type === "yt-list" ? `Lista YT (${parsed.listId.slice(0, 8)})` :
        parsed.type === "yt-video" ? `YouTube (${parsed.videoId})` :
        `Spotify ${parsed.kind}`;
      const item = {
        id: `stream-${Date.now()}`,
        name: labelInput || defaultName,
        ...parsed
      };
      streamLinks.unshift(item);
      saveStreamLinks();
      playStreamItem(item);
    }
  });
}

function playStreamItem(item) {
  if (!navigator.onLine) {
    notify("Sin conexión a internet");
    return;
  }
  stopAllPlayback();
  currentTrackId = item.id;

  if (item.type === "spotify") {
    activeMode = "spotify";
    const box = document.getElementById("spotifyEmbedBox");
    box.innerHTML = `<iframe style="border:0;width:100%;height:80px;" src="https://open.spotify.com/embed/${item.kind}/${item.spotifyId}?utm_source=generator&theme=0" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"></iframe>`;
    openNowPlaying();
    return;
  }

  if (item.type === "audius-track" && item.streamUrl) {
    playOnlineVideoResult({
      source: "audius",
      videoId: item.videoId,
      streamUrl: item.streamUrl,
      title: item.name,
      author: item.author || "Audius"
    });
    return;
  }

  if (item.type === "yt-video" && item.videoId) {
    playOnlineVideoResult({ source: "yt", videoId: item.videoId, title: item.name, author: item.author || "" });
    return;
  }

  activeMode = "yt-fallback";
  currentOnlineMeta = item.videoId ? { source: "yt", videoId: item.videoId, title: item.name } : null;
  ensureYtApi();
  openNowPlaying();

  const launch = () => {
    if (!ytReady || !ytPlayer) {
      setTimeout(launch, 300);
      return;
    }
    ytPlayer.setPlaybackRate(settings.rate);
    ytPlayer.loadPlaylist({ list: item.listId, listType: "playlist", index: 0 });
  };
  launch();
}

// =========================================================================
// INDEXEDDB CHUNKED + BIBLIOTECA
// =========================================================================
function openDb() {
  return BentoCore.idb.open(DB_NAME, 1, (db) => {
    if (!db.objectStoreNames.contains(STORE_NAME)) {
      db.createObjectStore(STORE_NAME, { keyPath: "id" });
    }
  });
}

async function loadTracksFromDb() {
  const db = await openDb();
  savedTracks = await BentoCore.idb.getAll(db, STORE_NAME);
  db.close();
  syncCombinedTracks();
  return tracks;
}

async function putTrackInDb(track) {
  if (track.isExternal) return;
  const db = await openDb();
  await BentoCore.idb.put(db, STORE_NAME, track);
  db.close();
}

async function putTracksChunkedInDb(trackArray) {
  const db = await openDb();
  const CHUNK = 15;
  for (let i = 0; i < trackArray.length; i += CHUNK) {
    const slice = trackArray.slice(i, i + CHUNK);
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      slice.forEach((t) => store.put(t));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    await new Promise((r) => setTimeout(r, 0));
  }
  db.close();
}

async function deleteTrackFromDb(id) {
  const db = await openDb();
  await BentoCore.idb.del(db, STORE_NAME, id);
  db.close();
}

async function clearDbTracks() {
  const db = await openDb();
  await BentoCore.idb.clear(db, STORE_NAME);
  db.close();
}

function formatTime(sec) {
  if (!isFinite(sec) || sec < 0) return "00:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function openInSpotify(query = "") {
  const cleanQuery = query.trim();
  if (!cleanQuery) {
    window.open("https://open.spotify.com/", "_blank", "noopener");
    return;
  }
  window.open(`https://open.spotify.com/search/${encodeURIComponent(cleanQuery)}`, "_blank", "noopener");
}

// =========================================================================
// JERARQUÍA CLÁSICA DE MENÚS IPOD (6 ENTRADAS LIMPIAS EN RAÍZ)
// =========================================================================
function openStreamsMenu() {
  const items = [
    { label: "Buscar en línea (motor rápido)", meta: "LUPA", action: () => openLcdSearch() },
    { label: "+ Pegar enlace YT o Spotify", meta: "ENLACE", action: () => addAndPlayStreamPrompt() },
    ...streamLinks.map((st) => ({
      label: st.name,
      meta: st.type === "spotify" ? "SPOTIFY" : (st.source === "audius" ? "LIBRE" : "EN LÍNEA"),
      isTrack: true,
      action: () => playStreamItem(st)
    }))
  ];
  pushScreen("streams", "FAVORITOS EN LÍNEA", items);
}

function openLibraryMenu() {
  const folderSet = new Set(tracks.map((t) => t.folder || "General"));
  const items = [
    { label: "Todas las canciones", meta: `${tracks.length}`, action: () => openAllTracksMenu() },
    { label: "Carpetas / Álbumes", meta: `${folderSet.size}`, action: () => openFoldersMenu() },
    { label: "Más escuchadas", meta: "TOP", action: () => openMostPlayedMenu() },
    { label: "Favoritos en línea", meta: `${streamLinks.length}`, action: () => openStreamsMenu() }
  ];
  pushScreen("library", "MI BIBLIOTECA", items);
}

function openAddMusicMenu() {
  const items = [
    { label: "Guardar carpeta completa sin red", meta: "+ DIR", action: () => document.getElementById("folderPicker").click() },
    { label: "Guardar archivos MP3 / M4A", meta: "+ MP3", action: () => document.getElementById("filePicker").click() }
  ];
  pushScreen("add-music", "AÑADIR MÚSICA", items);
}

function buildRootMenu() {
  return [
    { label: "Reproduciendo", meta: currentTrackId ? "VER" : "-", action: () => openNowPlaying() },
    { label: "Buscar música en línea", meta: "LUPA", action: () => openLcdSearch() },
    { label: "Mi Biblioteca", meta: `${tracks.length}`, action: () => openLibraryMenu() },
    { label: "Modo Pendrive (USB · 0 MB)", meta: externalTracks.length ? `${externalTracks.length} USB` : "USB", action: () => usbPicker.click() },
    { label: "Añadir música sin conexión", meta: "+ CARGAR", action: () => openAddMusicMenu() },
    { label: "Ajustes", meta: ">", action: () => openOptionsMenu() }
  ];
}

function pushScreen(id, title, items) {
  navStack.push({ ...currentScreen });
  activeScreenMode = "menu";
  currentScreen = { id, title, items, cursor: 0 };
  renderScreen();
}

function goRoot() {
  navStack = [];
  activeScreenMode = "menu";
  currentScreen = {
    id: "root",
    title: "BENTO MUSIC",
    items: buildRootMenu(),
    cursor: 0
  };
  renderScreen();
}

function openAllTracksMenu() {
  const items = tracks.length
    ? tracks.map((t) => ({
        label: t.title,
        meta: t.isExternal ? "USB" : (t.folder || "Local"),
        isTrack: true,
        action: () => playFromList(tracks, t.id)
      }))
    : [{ label: "Sin canciones cargadas", meta: "USB", action: () => usbPicker.click() }];
  pushScreen("all", "CANCIONES", items);
}

function openFoldersMenu() {
  const map = new Map();
  tracks.forEach((t) => {
    const f = t.folder || "General";
    const entry = map.get(f) || { count: 0, isUsb: false };
    entry.count += 1;
    if (t.isExternal) entry.isUsb = true;
    map.set(f, entry);
  });

  const items = map.size
    ? [...map.entries()].map(([folderName, info]) => ({
        label: folderName,
        meta: info.isUsb ? `${info.count} USB` : `${info.count}`,
        action: () => {
          const list = tracks.filter((t) => (t.folder || "General") === folderName);
          pushScreen(
            `folder-${folderName}`,
            folderName.toUpperCase(),
            list.map((t) => ({
              label: t.title,
              meta: t.isExternal ? "USB" : `${t.plays || 0}x`,
              isTrack: true,
              action: () => playFromList(list, t.id)
            }))
          );
        }
      }))
    : [{ label: "No hay carpetas", meta: "USB", action: () => usbPicker.click() }];

  pushScreen("folders", "CARPETAS", items);
}

function openMostPlayedMenu() {
  const sorted = [...tracks].filter((t) => (t.plays || 0) > 0).sort((a, b) => (b.plays || 0) - (a.plays || 0));
  const items = sorted.length
    ? sorted.slice(0, 40).map((t) => ({
        label: t.title,
        meta: `${t.plays}x`,
        isTrack: true,
        action: () => playFromList(sorted, t.id)
      }))
    : [{ label: "Aún sin reproducciones", meta: "", action: () => {} }];
  pushScreen("top", "MÁS ESCUCHADAS", items);
}

function setSleepTimer(minutes) {
  if (sleepTimerId) {
    clearTimeout(sleepTimerId);
    sleepTimerId = null;
  }
  if (!minutes) {
    sleepTimerEndTs = 0;
    notify("Temporizador de apagado desactivado");
    return;
  }
  sleepTimerEndTs = Date.now() + minutes * 60000;
  sleepTimerId = setTimeout(() => {
    stopAllPlayback();
    sleepTimerEndTs = 0;
    sleepTimerId = null;
    notify("Temporizador finalizado: música detenida");
    renderScreen();
  }, minutes * 60000);
  notify(`La música se apagará en ${minutes} minutos`);
}

function openManageDeleteMenuItems() {
  const items = [
    ...savedTracks.map((t) => ({
      label: `Borrar pista: ${t.title}`,
      meta: "✕",
      action: async () => {
        if (currentTrackId === t.id) {
          stopAllPlayback();
          currentTrackId = null;
        }
        await deleteTrackFromDb(t.id);
        await loadTracksFromDb();
        queue = [...tracks];
        notify("Pista eliminada");
        currentScreen.items = openManageDeleteMenuItems();
        renderScreen();
      }
    })),
    ...streamLinks.map((st) => ({
      label: `Borrar fav.: ${st.name}`,
      meta: "✕",
      action: () => {
        streamLinks = streamLinks.filter((x) => x.id !== st.id);
        saveStreamLinks();
        notify("Favorito eliminado");
        currentScreen.items = openManageDeleteMenuItems();
        renderScreen();
      }
    }))
  ];
  return items.length ? items : [{ label: "No hay elementos guardados", meta: "", action: () => {} }];
}

function loopModeLabel(mode) {
  if (mode === "one") return "Pista";
  if (mode === "all") return "Todo";
  return "Apagado";
}

function openOptionsItems() {
  const rates = [0.75, 1, 1.25, 1.5];
  const loops = ["none", "one", "all"];
  const sleepLeftMins = sleepTimerEndTs > Date.now() ? Math.ceil((sleepTimerEndTs - Date.now()) / 60000) : 0;
  return [
    {
      label: "Guardar pista en línea actual",
      meta: currentOnlineMeta ? "+ FAV" : "-",
      action: () => saveCurrentOnlineTrack()
    },
    {
      label: `Velocidad: ${settings.rate}x`,
      meta: "CAMBIAR",
      action: () => {
        const idx = rates.indexOf(settings.rate);
        settings.rate = rates[(idx + 1) % rates.length];
        audio.playbackRate = settings.rate;
        if (ytPlayer && ytReady && typeof ytPlayer.setPlaybackRate === "function") {
          ytPlayer.setPlaybackRate(settings.rate);
        }
        saveSettings();
        updateNowPlayingUi();
        currentScreen.items = openOptionsItems();
        renderScreen();
      }
    },
    {
      label: `Repetir: ${loopModeLabel(settings.loopMode)}`,
      meta: "CAMBIAR",
      action: () => {
        const idx = loops.indexOf(settings.loopMode);
        settings.loopMode = loops[(idx + 1) % loops.length];
        audio.loop = settings.loopMode === "one";
        saveSettings();
        updateNowPlayingUi();
        currentScreen.items = openOptionsItems();
        renderScreen();
      }
    },
    {
      label: `Aleatorio: ${settings.shuffle ? "SÍ" : "NO"}`,
      meta: "CAMBIAR",
      action: () => {
        settings.shuffle = !settings.shuffle;
        saveSettings();
        updateNowPlayingUi();
        currentScreen.items = openOptionsItems();
        renderScreen();
      }
    },
    {
      label: `Temporizador: ${sleepLeftMins ? sleepLeftMins + " min" : "Apagado"}`,
      meta: "TEMP",
      action: () => {
        const next = sleepLeftMins === 0 ? 15 : sleepLeftMins <= 15 ? 30 : sleepLeftMins <= 30 ? 60 : 0;
        setSleepTimer(next);
        currentScreen.items = openOptionsItems();
        renderScreen();
      }
    },
    {
      label: "Gestionar / Borrar pistas sueltas",
      meta: ">",
      action: () => pushScreen("manage-del", "BORRAR ELEMENTOS", openManageDeleteMenuItems())
    },
    {
      label: "Limpiar caché USB / Local",
      meta: "VACIAR",
      action: async () => {
        stopAllPlayback();
        audio.removeAttribute("src");
        currentTrackId = null;
        externalTracks = [];
        await clearDbTracks();
        await loadTracksFromDb();
        queue = [...tracks];
        notify("Caché USB y biblioteca local vaciadas");
        goRoot();
      }
    }
  ];
}

function openOptionsMenu() {
  pushScreen("opts", "AJUSTES", openOptionsItems());
}

function openNowPlaying() {
  activeScreenMode = "nowplaying";
  renderScreen();
}

function isAnyPlaying() {
  if (activeMode === "yt-fallback" && ytPlayer && ytReady && typeof ytPlayer.getPlayerState === "function") {
    return ytPlayer.getPlayerState() === 1;
  }
  if (activeMode === "spotify") return true;
  return !audio.paused;
}

// =========================================================================
// RENDERIZADO DE PANTALLA CON LISTAS VIRTUALIZADAS (> 120 PISTAS)
// =========================================================================
function renderScreen() {
  const playing = isAnyPlaying();
  if (activeMode === "online-audio" || activeMode === "yt-fallback") {
    statusRightEl.textContent = playing ? "EN LÍNEA" : "PAUSA";
  } else if (activeMode === "spotify") {
    statusRightEl.textContent = "SPOTIFY";
  } else if (playing) {
    const activeTr = tracks.find((t) => t.id === currentTrackId);
    statusRightEl.textContent = activeTr && activeTr.isExternal ? "USB ACTIVO" : "SONANDO";
  } else {
    statusRightEl.textContent = externalTracks.length ? "USB LISTO" : (navigator.onLine ? "EN LÍNEA" : "SIN RED");
  }

  menuViewEl.classList.toggle("hidden", activeScreenMode !== "menu");
  nowPlayingViewEl.classList.toggle("hidden", activeScreenMode !== "nowplaying");
  searchViewEl.classList.toggle("hidden", activeScreenMode !== "search");
  inlineInputViewEl.classList.toggle("hidden", activeScreenMode !== "inline");

  if (activeScreenMode === "inline") {
    headerTitleEl.textContent = "ENTRADA";
    ctxLeftEl.textContent = "MENÚ: CANCELAR";
    ctxRightEl.textContent = "OK: ACEPTAR";
    return;
  }

  if (activeScreenMode === "search") {
    headerTitleEl.textContent = "BUSCADOR PRO";
    ctxLeftEl.textContent = "MENÚ: VOLVER";
    ctxRightEl.textContent = "TOCA PARA REPRODUCIR";
    return;
  }

  if (activeScreenMode === "nowplaying") {
    headerTitleEl.textContent = "REPRODUCIENDO";
    ctxLeftEl.textContent = "◀◀ ▶▶ PISTA · MENÚ: ATRÁS";
    ctxRightEl.textContent = "▶❚❚ / OK: PAUSA";
    updateNowPlayingUi();
    return;
  }

  headerTitleEl.textContent = currentScreen.title;
  if (currentScreen.id === "root") {
    currentScreen.items = buildRootMenu();
  }

  const allItems = currentScreen.items || [];
  const activeItem = allItems[currentScreen.cursor];
  ctxLeftEl.textContent = navStack.length ? "◀◀ / MENÚ: VOLVER" : "RUEDA: MOVER";
  ctxRightEl.textContent = activeItem && activeItem.isTrack ? "OK: REPROD." : "OK / ▶▶: ENTRAR";

  menuListEl.innerHTML = "";
  const frag = document.createDocumentFragment();
  const VIRTUAL_THRESHOLD = 120;
  let start = 0;
  let end = allItems.length;

  if (allItems.length > VIRTUAL_THRESHOLD) {
    const half = 30;
    start = Math.max(0, currentScreen.cursor - half);
    end = Math.min(allItems.length, start + 60);
    if (end - start < 60) start = Math.max(0, end - 60);

    const rangeBanner = document.createElement("li");
    rangeBanner.className = "menu-item";
    rangeBanner.style.cssText = "font-size:0.58rem;opacity:0.75;padding:5px 11px;";
    rangeBanner.innerHTML = `<span>Lista virtualizada (${start + 1}–${end} de ${allItems.length})</span><span>⚡</span>`;
    frag.appendChild(rangeBanner);
  }

  for (let idx = start; idx < end; idx++) {
    const item = allItems[idx];
    const li = document.createElement("li");
    li.className = "menu-item" + (idx === currentScreen.cursor ? " active" : "");
    li.dataset.idx = String(idx);
    li.innerHTML = `<span class="menu-item-label">${escapeHtml(item.label)}</span><span class="menu-item-meta">${escapeHtml(item.meta || "")}</span>`;
    li.onclick = () => {
      hapticTick();
      currentScreen.cursor = idx;
      renderScreen();
      item.action();
    };
    frag.appendChild(li);
  }

  menuListEl.appendChild(frag);
  const activeEl = menuListEl.querySelector(".menu-item.active");
  if (activeEl) activeEl.scrollIntoView({ block: "nearest" });
}

function updateNowPlayingUi() {
  const spotifyBox = document.getElementById("spotifyEmbedBox");
  const progWrap = document.getElementById("npProgressWrap");
  const flagsWrap = document.getElementById("npFooterFlags");
  const quickSaveFav = document.getElementById("btnQuickSaveFav");

  if (activeMode === "spotify") {
    const st = streamLinks.find((s) => s.id === currentTrackId);
    document.getElementById("npFolder").textContent = "EN LÍNEA · SPOTIFY";
    document.getElementById("npTitle").textContent = st ? st.name : "Spotify";
    document.getElementById("npArtist").textContent = "Controla desde el reproductor inferior";
    spotifyBox.classList.remove("hidden");
    progWrap.classList.add("hidden");
    flagsWrap.classList.add("hidden");
    quickSaveFav.classList.add("hidden");
    return;
  }

  spotifyBox.classList.add("hidden");
  progWrap.classList.remove("hidden");
  flagsWrap.classList.remove("hidden");

  if (activeMode === "online-audio" || activeMode === "yt-fallback") {
    const st = streamLinks.find((s) => s.id === currentTrackId);
    document.getElementById("npFolder").textContent =
      activeMode === "online-audio" ? "EN LÍNEA · 2DO PLANO (0 MB)" : "EN LÍNEA · MODO WEB";
    document.getElementById("npTitle").textContent = currentOnlineMeta
      ? currentOnlineMeta.title
      : st ? st.name : "Cargando...";
    document.getElementById("npArtist").textContent =
      currentOnlineMeta && currentOnlineMeta.author
        ? currentOnlineMeta.author
        : "Pulsa + FAV para guardarla";
    quickSaveFav.classList.toggle("hidden", !currentOnlineMeta);
  } else {
    quickSaveFav.classList.add("hidden");
    const tr = tracks.find((t) => t.id === currentTrackId);
    const originPrefix = tr && tr.isExternal ? "USB · " : "CARPETA: ";
    document.getElementById("npFolder").textContent = tr ? `${originPrefix}${(tr.folder || "General").toUpperCase()}` : "CARPETA: -";
    document.getElementById("npTitle").textContent = tr ? tr.title : "Sin pista seleccionada";
    document.getElementById("npArtist").textContent = tr
      ? (tr.isExternal ? "Lectura directa (0 MB usados)" : `Reproducciones: ${tr.plays || 0}`)
      : "Usa Buscar música en línea o Modo Pendrive";
  }

  document.getElementById("npStateFlag").textContent = isAnyPlaying() ? "SONANDO" : "PAUSA";
  document.getElementById("npShuffleFlag").textContent = `ALEAT: ${settings.shuffle ? "SÍ" : "NO"}`;
  document.getElementById("npLoopFlag").textContent = `REP: ${settings.loopMode === "one" ? "PISTA" : settings.loopMode === "all" ? "TODO" : "NO"}`;
  document.getElementById("npRateFlag").textContent = `${settings.rate}X`;
}

// =========================================================================
// CONTROL DE REPRODUCCIÓN Y RUEDA CLÁSICA
// =========================================================================
async function playFromList(list, trackId) {
  stopAllPlayback();
  activeMode = "local";
  currentOnlineMeta = null;
  queue = [...list];
  const tr = tracks.find((t) => t.id === trackId);
  if (!tr) return;

  currentTrackId = tr.id;
  tr.plays = (tr.plays || 0) + 1;
  if (!tr.isExternal) {
    await putTrackInDb(tr);
  }

  if (currentBlobUrl) URL.revokeObjectURL(currentBlobUrl);
  currentBlobUrl = URL.createObjectURL(tr.blob);

  audio.src = currentBlobUrl;
  audio.playbackRate = settings.rate;
  audio.loop = settings.loopMode === "one";
  audio.play()
    .then(() => {
      updateMediaSession(tr.title, tr.folder || "Bento Music", tr.isExternal ? "Pendrive USB" : "Sin conexión");
    })
    .catch(() => {
      notify("Error al leer el archivo de audio");
    });

  openNowPlaying();
}

function playNextTrack() {
  if ((activeMode === "online-audio" || activeMode === "yt-fallback") && onlineQueue.length && currentOnlineMeta) {
    const idx = onlineQueue.findIndex((t) => t.videoId === currentOnlineMeta.videoId);
    const nextIdx = settings.shuffle && onlineQueue.length > 1
      ? Math.floor(Math.random() * onlineQueue.length)
      : (idx + 1) % onlineQueue.length;
    const next = onlineQueue[nextIdx];
    if (next) playOnlineVideoResult(next);
    return;
  }
  if (!queue.length) queue = [...tracks];
  if (!queue.length) {
    notify("No hay canciones cargadas");
    return;
  }
  const idx = queue.findIndex((t) => t.id === currentTrackId);
  let nextIdx = idx + 1;
  if (nextIdx >= queue.length) {
    if (settings.loopMode === "all" || settings.shuffle) nextIdx = 0;
    else {
      stopAllPlayback();
      renderScreen();
      return;
    }
  }
  if (settings.shuffle && queue.length > 1) {
    do {
      nextIdx = Math.floor(Math.random() * queue.length);
    } while (nextIdx === idx);
  }
  const next = queue[nextIdx];
  if (next) playFromList(queue, next.id);
}

function playPrevTrack() {
  if ((activeMode === "online-audio" || activeMode === "yt-fallback") && onlineQueue.length && currentOnlineMeta) {
    if (audio.currentTime > 4) {
      audio.currentTime = 0;
      return;
    }
    const idx = onlineQueue.findIndex((t) => t.videoId === currentOnlineMeta.videoId);
    const prev = onlineQueue[(idx - 1 + onlineQueue.length) % onlineQueue.length];
    if (prev) playOnlineVideoResult(prev);
    return;
  }
  if (!queue.length) queue = [...tracks];
  if (!queue.length) {
    notify("No hay canciones cargadas");
    return;
  }
  if (audio.currentTime > 4) {
    audio.currentTime = 0;
    return;
  }
  const idx = queue.findIndex((t) => t.id === currentTrackId);
  const prev = queue[(idx - 1 + queue.length) % queue.length];
  if (prev) playFromList(queue, prev.id);
}

function moveCursor(step) {
  if (activeScreenMode === "inline" || activeScreenMode === "search") return;
  if (activeScreenMode === "nowplaying") {
    if (activeMode === "yt-fallback" && ytPlayer && ytReady && typeof ytPlayer.getCurrentTime === "function") {
      ytPlayer.seekTo(Math.max(0, ytPlayer.getCurrentTime() + step * 5), true);
      return;
    }
    if (isFinite(audio.duration) && audio.duration > 0) {
      audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + step * 5));
    }
    return;
  }
  const len = currentScreen.items.length;
  if (!len) return;
  currentScreen.cursor = (currentScreen.cursor + step + len) % len;
  hapticTick();
  renderScreen();
}

function stepBackMenu() {
  if (activeScreenMode === "inline") {
    closeInlinePrompt();
    return true;
  }
  if (activeScreenMode === "search") {
    activeScreenMode = "menu";
    renderScreen();
    return true;
  }
  if (activeScreenMode === "nowplaying") {
    activeScreenMode = "menu";
    renderScreen();
    return true;
  }
  if (navStack.length) {
    currentScreen = navStack.pop();
    renderScreen();
    return true;
  }
  return false;
}

document.getElementById("btnPrev").onclick = () => {
  hapticTick();
  if (activeScreenMode === "nowplaying") {
    playPrevTrack();
    return;
  }
  if (!stepBackMenu()) moveCursor(-1);
};

document.getElementById("btnNext").onclick = () => {
  hapticTick();
  if (activeScreenMode === "nowplaying") {
    playNextTrack();
    return;
  }
  if (activeScreenMode === "menu") {
    const item = currentScreen.items[currentScreen.cursor];
    if (item && item.action) item.action();
  }
};

document.getElementById("btnMenu").onclick = () => {
  hapticTick();
  if (!stepBackMenu()) goRoot();
};

document.getElementById("btnSelect").onclick = () => {
  hapticTick();
  if (activeScreenMode === "nowplaying") {
    togglePlayPause();
    return;
  }
  if (activeScreenMode === "menu") {
    const item = currentScreen.items[currentScreen.cursor];
    if (item && item.action) item.action();
  }
};

document.getElementById("btnPlayPause").onclick = () => {
  hapticTick();
  togglePlayPause();
};

function togglePlayPause() {
  if (activeMode === "yt-fallback" && ytPlayer && ytReady) {
    if (isAnyPlaying()) ytPlayer.pauseVideo();
    else ytPlayer.playVideo();
    renderScreen();
    return;
  }
  if (!audio.src) {
    if (tracks.length) playFromList(tracks, tracks[0].id);
    else if (streamLinks.length) playStreamItem(streamLinks[0]);
    else openLcdSearch();
    return;
  }
  if (audio.paused) audio.play().catch(() => {});
  else audio.pause();
  renderScreen();
}

(function setupWheelGesture() {
  const wheel = document.getElementById("clickWheel");
  let lastAngle = null;
  let deltaAcc = 0;

  function calcAngle(x, y) {
    const r = wheel.getBoundingClientRect();
    return (Math.atan2(y - (r.top + r.height / 2), x - (r.left + r.width / 2)) * 180) / Math.PI;
  }

  wheel.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    lastAngle = calcAngle(e.clientX, e.clientY);
    deltaAcc = 0;
  });

  wheel.addEventListener("pointermove", (e) => {
    if (lastAngle === null) return;
    const angle = calcAngle(e.clientX, e.clientY);
    let diff = angle - lastAngle;
    if (diff > 180) diff -= 360;
    if (diff < -180) diff += 360;
    lastAngle = angle;
    deltaAcc += diff;

    if (deltaAcc >= 22) {
      moveCursor(1);
      deltaAcc = 0;
    } else if (deltaAcc <= -22) {
      moveCursor(-1);
      deltaAcc = 0;
    }
  });

  window.addEventListener("pointerup", () => {
    lastAngle = null;
    deltaAcc = 0;
  });
})();

function mountExternalFiles(fileList) {
  const audioFiles = [...fileList].filter(
    (f) => f.type.startsWith("audio/") || /\.(mp3|m4a|wav|ogg|flac|aac)$/i.test(f.name)
  );
  if (!audioFiles.length) {
    notify("No se detectaron archivos de audio en el USB");
    return;
  }

  const now = Date.now();
  externalTracks = audioFiles.map((file, i) => {
    const relPath = file.webkitRelativePath || "";
    const parts = relPath.split("/").filter(Boolean);
    const folderName = parts.length >= 2 ? parts[parts.length - 2] : "Pendrive";
    const cleanTitle = file.name.replace(/\.[^/.]+$/, "");
    return {
      id: `usb-${now}-${i}`,
      title: cleanTitle,
      folder: folderName,
      plays: 0,
      isExternal: true,
      blob: file
    };
  });

  syncCombinedTracks();
  queue = [...externalTracks];
  notify(`${externalTracks.length} pistas listas desde USB (0 MB)`);
  openAllTracksMenu();
}

async function importAudioFiles(fileList) {
  const audioFiles = [...fileList].filter(
    (f) => f.type.startsWith("audio/") || /\.(mp3|m4a|wav|ogg|flac|aac)$/i.test(f.name)
  );
  if (!audioFiles.length) {
    notify("No se detectaron archivos de audio");
    return;
  }

  notify(`Guardando ${audioFiles.length} pistas en lotes...`);
  const now = Date.now();
  const payload = audioFiles.map((file, i) => {
    const relPath = file.webkitRelativePath || "";
    const parts = relPath.split("/").filter(Boolean);
    const folderName = parts.length >= 2 ? parts[parts.length - 2] : "General";
    const cleanTitle = file.name.replace(/\.[^/.]+$/, "");
    return {
      id: `${now}-${i}-${Math.random().toString(36).slice(2, 7)}`,
      title: cleanTitle,
      folder: folderName,
      plays: 0,
      isExternal: false,
      blob: file
    };
  });

  await putTracksChunkedInDb(payload);
  await loadTracksFromDb();
  queue = [...tracks];
  notify(`${audioFiles.length} canciones guardadas sin conexión`);
  goRoot();
}

usbPicker.onchange = (e) => {
  mountExternalFiles(e.target.files);
  e.target.value = "";
};

document.getElementById("filePicker").onchange = (e) => {
  importAudioFiles(e.target.files);
  e.target.value = "";
};

document.getElementById("folderPicker").onchange = (e) => {
  importAudioFiles(e.target.files);
  e.target.value = "";
};

audio.ontimeupdate = () => {
  if ((activeMode !== "local" && activeMode !== "online-audio") || !isFinite(audio.duration) || audio.duration <= 0) return;
  const pct = (audio.currentTime / audio.duration) * 100;
  document.getElementById("npBarFill").style.width = `${pct}%`;
  document.getElementById("npCurrentTime").textContent = formatTime(audio.currentTime);
  document.getElementById("npDuration").textContent = formatTime(audio.duration);
  updateMediaSessionPosition();
};

audio.onplay = () => {
  if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing";
  renderScreen();
};
audio.onpause = () => {
  if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused";
  renderScreen();
};
audio.onended = () => {
  if (settings.loopMode !== "one") playNextTrack();
};

document.getElementById("npBarBg").onclick = (e) => {
  const rect = e.currentTarget.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  if (activeMode === "yt-fallback" && ytPlayer && ytReady && typeof ytPlayer.getDuration === "function") {
    ytPlayer.seekTo(ratio * ytPlayer.getDuration(), true);
    return;
  }
  if (!isFinite(audio.duration) || audio.duration <= 0) return;
  audio.currentTime = ratio * audio.duration;
};

function escapeHtml(str) {
  return BentoCore.escapeHtml(str);
}

BentoCore.mountAppBar({
  appId: "music",
  appName: "Bento Music",
  compact: true,
  container: document.getElementById("musicTopBar"),
  onBack: () => stepBackMenu(),
  extraActions: [
    {
      label: "Buscar música en línea",
      desc: "Buscador rápido multi-fuente sin enlaces",
      badge: "Pro",
      onClick: () => openLcdSearch()
    },
    {
      label: "Abrir carpeta USB (0 MB)",
      desc: "Reproduce audio directamente desde almacenamiento externo",
      badge: "USB",
      onClick: () => usbPicker.click()
    },
    {
      label: "Vaciar biblioteca y caché local",
      desc: "Borra pistas almacenadas en IndexedDB",
      onClick: async () => {
        stopAllPlayback();
        audio.removeAttribute("src");
        currentTrackId = null;
        externalTracks = [];
        await clearDbTracks();
        await loadTracksFromDb();
        notify("Biblioteca local vaciada.");
        goRoot();
      }
    }
  ]
});

loadTracksFromDb().then(() => {
  goRoot();
  const act = BentoCore.getActionParam();
  if (act === "search") openLcdSearch();
  else if (act === "usb") notify("Pulsa OK en Modo Pendrive para montar tu carpeta USB.");
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
