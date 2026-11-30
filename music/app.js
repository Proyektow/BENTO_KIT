const DB_NAME = "BentoMusicDB_v1";
const STORE_NAME = "tracks";
const SETTINGS_KEY = "bentomusic_settings_v1";

const audio = new Audio();
let tracks = [];
let queue = [];
let currentTrackId = null;
let currentBlobUrl = null;

let settings = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
settings = {
  theme: settings.theme || "light",
  rate: settings.rate || 1,
  loop: !!settings.loop
};

if (settings.theme === "dark") {
  document.body.classList.add("theme-dark");
}

// Estado de navegación de la mini pantalla
let navStack = [];
let currentScreen = {
  id: "root",
  title: "BENTOMUSIC",
  items: [],
  cursor: 0
};
let isNowPlayingScreen = false;

const headerTitleEl = document.getElementById("screenHeaderTitle");
const statusRightEl = document.getElementById("screenStatusRight");
const menuViewEl = document.getElementById("menuView");
const menuListEl = document.getElementById("menuList");
const nowPlayingViewEl = document.getElementById("nowPlayingView");

function notify(text) {
  const el = document.getElementById("toast");
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove("show"), 2600);
}

function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadTracksFromDb() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      tracks = (req.result || []).sort((a, b) => a.title.localeCompare(b.title, "es"));
      resolve(tracks);
    };
    req.onerror = () => reject(req.error);
  });
}

async function putTrackInDb(track) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(track);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function clearDbTracks() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function formatTime(sec) {
  if (!isFinite(sec) || sec < 0) return "00:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function buildRootMenu() {
  const folderSet = new Set(tracks.map((t) => t.folder || "General"));
  return [
    { label: "Reproduciendo ahora", meta: currentTrackId ? "ACTIVO" : "-", action: () => openNowPlaying() },
    { label: "Canciones descargadas", meta: `${tracks.length}`, action: () => openAllTracksMenu() },
    { label: "Carpetas / Albumes", meta: `${folderSet.size}`, action: () => openFoldersMenu() },
    { label: "Mas escuchadas", meta: "TOP", action: () => openMostPlayedMenu() },
    { label: "Importar archivos", meta: "+ MP3", action: () => document.getElementById("filePicker").click() },
    { label: "Importar carpeta", meta: "+ DIR", action: () => document.getElementById("folderPicker").click() },
    { label: "Opciones BentoMusic", meta: ">", action: () => openOptionsMenu() }
  ];
}

function pushScreen(id, title, items) {
  navStack.push({ ...currentScreen });
  isNowPlayingScreen = false;
  currentScreen = { id, title, items, cursor: 0 };
  renderScreen();
}

function goRoot() {
  navStack = [];
  isNowPlayingScreen = false;
  currentScreen = {
    id: "root",
    title: "BENTOMUSIC",
    items: buildRootMenu(),
    cursor: 0
  };
  renderScreen();
}

function openAllTracksMenu() {
  const items = tracks.length
    ? tracks.map((t) => ({
        label: t.title,
        meta: t.folder || "General",
        action: () => playFromList(tracks, t.id)
      }))
    : [{ label: "Sin canciones guardadas", meta: "", action: () => document.getElementById("filePicker").click() }];
  pushScreen("all", "DESCARGADAS", items);
}

function openFoldersMenu() {
  const map = new Map();
  tracks.forEach((t) => {
    const f = t.folder || "General";
    map.set(f, (map.get(f) || 0) + 1);
  });

  const items = map.size
    ? [...map.entries()].map(([folderName, count]) => ({
        label: folderName,
        meta: `${count}`,
        action: () => {
          const list = tracks.filter((t) => (t.folder || "General") === folderName);
          pushScreen(
            `folder-${folderName}`,
            folderName.toUpperCase(),
            list.map((t) => ({
              label: t.title,
              meta: `${t.plays || 0}x`,
              action: () => playFromList(list, t.id)
            }))
          );
        }
      }))
    : [{ label: "No hay carpetas", meta: "", action: () => document.getElementById("folderPicker").click() }];

  pushScreen("folders", "CARPETAS", items);
}

function openMostPlayedMenu() {
  const sorted = [...tracks].filter((t) => (t.plays || 0) > 0).sort((a, b) => (b.plays || 0) - (a.plays || 0));
  const items = sorted.length
    ? sorted.slice(0, 30).map((t) => ({
        label: t.title,
        meta: `${t.plays} rep`,
        action: () => playFromList(sorted, t.id)
      }))
    : [{ label: "Aun sin reproducciones", meta: "", action: () => {} }];
  pushScreen("top", "MAS ESCUCHADAS", items);
}

function openOptionsMenu() {
  const rates = [0.75, 1, 1.25, 1.5];
  const items = [
    {
      label: `Tema: ${settings.theme === "dark" ? "Oscuro" : "Claro"}`,
      meta: "CAMBIAR",
      action: () => {
        settings.theme = settings.theme === "dark" ? "light" : "dark";
        document.body.classList.toggle("theme-dark", settings.theme === "dark");
        saveSettings();
        currentScreen.items = openOptionsItems();
        renderScreen();
      }
    },
    {
      label: `Repetir pista: ${settings.loop ? "ON" : "OFF"}`,
      meta: "CAMBIAR",
      action: () => {
        settings.loop = !settings.loop;
        audio.loop = settings.loop;
        saveSettings();
        updateNowPlayingUi();
        currentScreen.items = openOptionsItems();
        renderScreen();
      }
    },
    {
      label: `Velocidad: ${settings.rate}x`,
      meta: "CAMBIAR",
      action: () => {
        const idx = rates.indexOf(settings.rate);
        settings.rate = rates[(idx + 1) % rates.length];
        audio.playbackRate = settings.rate;
        saveSettings();
        updateNowPlayingUi();
        currentScreen.items = openOptionsItems();
        renderScreen();
      }
    },
    {
      label: "Borrar biblioteca local",
      meta: "VACIAR",
      action: async () => {
        audio.pause();
        audio.removeAttribute("src");
        currentTrackId = null;
        await clearDbTracks();
        await loadTracksFromDb();
        notify("Biblioteca vaciada");
        goRoot();
      }
    }
  ];
  pushScreen("opts", "OPCIONES", items);
}

function openOptionsItems() {
  const rates = [0.75, 1, 1.25, 1.5];
  return [
    {
      label: `Tema: ${settings.theme === "dark" ? "Oscuro" : "Claro"}`,
      meta: "CAMBIAR",
      action: () => {
        settings.theme = settings.theme === "dark" ? "light" : "dark";
        document.body.classList.toggle("theme-dark", settings.theme === "dark");
        saveSettings();
        currentScreen.items = openOptionsItems();
        renderScreen();
      }
    },
    {
      label: `Repetir pista: ${settings.loop ? "ON" : "OFF"}`,
      meta: "CAMBIAR",
      action: () => {
        settings.loop = !settings.loop;
        audio.loop = settings.loop;
        saveSettings();
        updateNowPlayingUi();
        currentScreen.items = openOptionsItems();
        renderScreen();
      }
    },
    {
      label: `Velocidad: ${settings.rate}x`,
      meta: "CAMBIAR",
      action: () => {
        const idx = rates.indexOf(settings.rate);
        settings.rate = rates[(idx + 1) % rates.length];
        audio.playbackRate = settings.rate;
        saveSettings();
        updateNowPlayingUi();
        currentScreen.items = openOptionsItems();
        renderScreen();
      }
    },
    {
      label: "Borrar biblioteca local",
      meta: "VACIAR",
      action: async () => {
        audio.pause();
        audio.removeAttribute("src");
        currentTrackId = null;
        await clearDbTracks();
        await loadTracksFromDb();
        notify("Biblioteca vaciada");
        goRoot();
      }
    }
  ];
}

function openNowPlaying() {
  isNowPlayingScreen = true;
  renderScreen();
}

function renderScreen() {
  statusRightEl.textContent = audio.paused ? "OFFLINE" : "SONANDO";

  if (isNowPlayingScreen) {
    headerTitleEl.textContent = "REPRODUCIENDO";
    menuViewEl.classList.add("hidden");
    nowPlayingViewEl.classList.remove("hidden");
    updateNowPlayingUi();
    return;
  }

  headerTitleEl.textContent = currentScreen.title;
  nowPlayingViewEl.classList.add("hidden");
  menuViewEl.classList.remove("hidden");

  if (currentScreen.id === "root") {
    currentScreen.items = buildRootMenu();
  }

  menuListEl.innerHTML = "";
  currentScreen.items.forEach((item, idx) => {
    const li = document.createElement("li");
    li.className = "menu-item" + (idx === currentScreen.cursor ? " active" : "");
    li.innerHTML = `<span class="menu-item-label">${escapeHtml(item.label)}</span><span class="menu-item-meta">${escapeHtml(item.meta || "")}</span>`;
    li.onclick = () => {
      currentScreen.cursor = idx;
      renderScreen();
      item.action();
    };
    menuListEl.appendChild(li);
  });

  const activeEl = menuListEl.children[currentScreen.cursor];
  if (activeEl) activeEl.scrollIntoView({ block: "nearest" });
}

function updateNowPlayingUi() {
  const tr = tracks.find((t) => t.id === currentTrackId);
  document.getElementById("npFolder").textContent = tr ? `CARPETA: ${(tr.folder || "General").toUpperCase()}` : "CARPETA: -";
  document.getElementById("npTitle").textContent = tr ? tr.title : "Sin pista seleccionada";
  document.getElementById("npArtist").textContent = tr ? `Reproducciones: ${tr.plays || 0}` : "Importa archivos en el menu";
  document.getElementById("npStateFlag").textContent = audio.paused ? "PAUSA" : "PLAY";
  document.getElementById("npLoopFlag").textContent = `REP: ${settings.loop ? "ON" : "OFF"}`;
  document.getElementById("npRateFlag").textContent = `${settings.rate}X`;
}

async function playFromList(list, trackId) {
  queue = [...list];
  const tr = tracks.find((t) => t.id === trackId);
  if (!tr) return;

  currentTrackId = tr.id;
  tr.plays = (tr.plays || 0) + 1;
  await putTrackInDb(tr);

  if (currentBlobUrl) URL.revokeObjectURL(currentBlobUrl);
  currentBlobUrl = URL.createObjectURL(tr.blob);

  audio.src = currentBlobUrl;
  audio.playbackRate = settings.rate;
  audio.loop = settings.loop;
  audio.play().catch(() => {});

  openNowPlaying();
}

function playNextTrack() {
  if (!queue.length) queue = [...tracks];
  if (!queue.length) return;
  const idx = queue.findIndex((t) => t.id === currentTrackId);
  const next = queue[(idx + 1) % queue.length];
  if (next) playFromList(queue, next.id);
}

function playPrevTrack() {
  if (!queue.length) queue = [...tracks];
  if (!queue.length) return;
  if (audio.currentTime > 4) {
    audio.currentTime = 0;
    return;
  }
  const idx = queue.findIndex((t) => t.id === currentTrackId);
  const prev = queue[(idx - 1 + queue.length) % queue.length];
  if (prev) playFromList(queue, prev.id);
}

function moveCursor(step) {
  if (isNowPlayingScreen) {
    if (isFinite(audio.duration) && audio.duration > 0) {
      audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + step * 5));
    }
    return;
  }
  const len = currentScreen.items.length;
  if (!len) return;
  currentScreen.cursor = (currentScreen.cursor + step + len) % len;
  renderScreen();
}

// Botones de la rueda
document.getElementById("btnMenu").onclick = () => {
  if (isNowPlayingScreen) {
    isNowPlayingScreen = false;
    renderScreen();
    return;
  }
  if (navStack.length) {
    currentScreen = navStack.pop();
    renderScreen();
  } else {
    goRoot();
  }
};

document.getElementById("btnSelect").onclick = () => {
  if (isNowPlayingScreen) {
    togglePlayPause();
    return;
  }
  const item = currentScreen.items[currentScreen.cursor];
  if (item && item.action) item.action();
};

document.getElementById("btnPlayPause").onclick = togglePlayPause;
document.getElementById("btnNext").onclick = playNextTrack;
document.getElementById("btnPrev").onclick = playPrevTrack;

function togglePlayPause() {
  if (!audio.src) {
    if (tracks.length) playFromList(tracks, tracks[0].id);
    return;
  }
  if (audio.paused) {
    audio.play().catch(() => {});
  } else {
    audio.pause();
  }
  renderScreen();
}

// Giro táctil en la rueda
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

    if (deltaAcc >= 24) {
      moveCursor(1);
      deltaAcc = 0;
    } else if (deltaAcc <= -24) {
      moveCursor(-1);
      deltaAcc = 0;
    }
  });

  window.addEventListener("pointerup", () => {
    lastAngle = null;
    deltaAcc = 0;
  });
})();

// Importación por lotes (archivos sueltos o carpeta entera)
async function importAudioFiles(fileList) {
  const audioFiles = [...fileList].filter((f) => f.type.startsWith("audio/") || /\.(mp3|m4a|wav|ogg|flac|aac)$/i.test(f.name));
  if (!audioFiles.length) {
    notify("No se detectaron archivos de audio");
    return;
  }

  notify(`Importando ${audioFiles.length} pistas...`);
  const now = Date.now();

  for (let i = 0; i < audioFiles.length; i++) {
    const file = audioFiles[i];
    const relPath = file.webkitRelativePath || "";
    const parts = relPath.split("/").filter(Boolean);
    const folderName = parts.length >= 2 ? parts[parts.length - 2] : "General";
    const cleanTitle = file.name.replace(/\.[^/.]+$/, "");

    await putTrackInDb({
      id: `${now}-${i}-${Math.random().toString(36).slice(2, 7)}`,
      title: cleanTitle,
      folder: folderName,
      plays: 0,
      blob: file
    });
  }

  await loadTracksFromDb();
  notify(`${audioFiles.length} canciones guardadas offline`);
  goRoot();
}

document.getElementById("filePicker").onchange = (e) => {
  importAudioFiles(e.target.files);
  e.target.value = "";
};

document.getElementById("folderPicker").onchange = (e) => {
  importAudioFiles(e.target.files);
  e.target.value = "";
};

// Eventos de audio
audio.ontimeupdate = () => {
  if (!isFinite(audio.duration) || audio.duration <= 0) return;
  const pct = (audio.currentTime / audio.duration) * 100;
  document.getElementById("npBarFill").style.width = `${pct}%`;
  document.getElementById("npCurrentTime").textContent = formatTime(audio.currentTime);
  document.getElementById("npDuration").textContent = formatTime(audio.duration);
};

audio.onplay = () => renderScreen();
audio.onpause = () => renderScreen();
audio.onended = () => {
  if (!settings.loop) playNextTrack();
};

document.getElementById("npBarBg").onclick = (e) => {
  if (!isFinite(audio.duration) || audio.duration <= 0) return;
  const rect = e.currentTarget.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  audio.currentTime = ratio * audio.duration;
};

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (m) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[m]));
}

// Inicializar
loadTracksFromDb().then(() => {
  goRoot();
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
