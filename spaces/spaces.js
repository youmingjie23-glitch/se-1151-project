const SVG_NS = "http://www.w3.org/2000/svg";
const BASE_W = 1000;
const BASE_H = 684;
const MAX_ZOOM = 6;
const TOKEN_KEY = "se1151_access_token";

let token = sessionStorage.getItem(TOKEN_KEY) || "";
let currentUser = null;

let floorMaps = [];
let dbRooms = [];
let roomByCode = new Map();
let activeFloor = "2F";
let selectedSlotCode = null;
let listTab = "filled";
let editingRoomId = null;
let panoViewer = null;
let mediaMode = "photo";     // "photo" | "pano"
let activePhotoIndex = 0;
let formPhotos = [];         // Up to 4 regular photo URLs in modal
let mediaVersion = Date.now();
const MAX_PHOTOS = 4;

function resolveMediaUrl(url) {
  if (!url) return "";
  if (!url.startsWith("/static/")) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}v=${mediaVersion}`;
}

// Native SVG viewBox zoom & pan state (always razor-sharp!)
let vb = { x: 0, y: 0, w: BASE_W, h: BASE_H };
let isDragging = false;
let dragMoved = false;
let dragStartX = 0;
let dragStartY = 0;
let dragStartVb = { ...vb };
let suppressClickUntil = 0;

const $ = (sel) => document.querySelector(sel);
const workspace = $("#workspace");
const detailDrawer = $("#detail-drawer");
const detailPanel = $("#detail-panel");
const mapBody = $("#map-body");
const floorTabs = $("#floor-tabs");
const floorHeading = $("#floor-heading");
const mapViewport = $("#map-viewport");
const floorSvg = $("#floor-svg");
const mapCount = $("#map-count");
const btnZoomReset = $("#btn-zoom-reset");
const zoomToolbar = $(".zoom-toolbar");
const btnToggle3D = $("#btn-toggle-3d");
const btnToggle3DLabel = $("#btn-toggle-3d-label");
const iconToggle3D = btnToggle3D?.querySelector(".icon-3d");
const iconToggle2D = btnToggle3D?.querySelector(".icon-2d");
const map3DToolbar = $("#map-3d-toolbar");
const map3DStage = $("#map-3d-stage");
const map3DTooltip = $("#map-3d-tooltip");
const btn3DSingle = $("#btn-3d-single");
const btn3DStack = $("#btn-3d-stack");
const btn3DIso = $("#btn-3d-iso");
const btn3DTop = $("#btn-3d-top");
const btn3DFront = $("#btn-3d-front");
const btn3DShadows = $("#btn-3d-shadows");

let mapMode = "2d"; // "2d" | "3d"
let viewer3d = null;
let viewer3dLoading = false;
let viewer3dState = { viewMode: "single", stackShowAll: false, shadowsEnabled: true };
let btnAllFloorsTab = null;

const roomGrid = $("#room-grid");
const listStatus = $("#list-status");
const detailTitle = $("#detail-title");
const detailSubtitle = $("#detail-subtitle");
const detailBody = $("#detail-body");
const detailEmptyBox = $("#detail-empty-box");
const detailEmptyText = $("#detail-empty-text");
const detailEmptyAdmin = $("#detail-empty-admin");
const detailAdminActions = $("#detail-admin-actions");
const btnBorrowRoom = $("#btn-borrow-room");
const panoContainer = $("#panorama");
const panoEmpty = $("#pano-empty");
const mediaSwitchBar = $("#media-switch-bar");
const mediaSwitchLabel = $("#media-switch-label");
const mediaModeSwitch = $("#media-mode-switch");
const switchLblPhoto = $("#switch-lbl-photo");
const switchLblPano = $("#switch-lbl-pano");
const switchLockHint = $("#switch-lock-hint");
const photoGallery = $("#photo-gallery");
const galleryMainImg = $("#gallery-main-img");
const btnPhotoPrev = $("#btn-photo-prev");
const btnPhotoNext = $("#btn-photo-next");
const photoCounter = $("#photo-counter");
const photoThumbs = $("#photo-thumbs");

const loginDialog = $("#login-dialog");
const loginForm = $("#login-form");
const loginStatus = $("#login-status");

const roomDialog = $("#room-dialog");
const roomForm = $("#room-form");
const roomFormStatus = $("#room-form-status");
const panoFileInput = $("#panorama-file");
const photosFileInput = $("#photos-file");
const formPhotosLabel = $("#form-photos-label");
const formPhotoList = $("#form-photo-list");

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) el.setAttribute(k, String(v));
  }
  return el;
}

function isAdmin() {
  return currentUser && currentUser.role === "admin";
}

function normalizeCode(code) {
  return (code || "").trim().replace(/^管/, "");
}

function getFloorMap(floor = activeFloor) {
  return floorMaps.find(f => f.floor === floor) || floorMaps[0] || null;
}

function findSlotByCode(code) {
  for (const fm of floorMaps) {
    const slot = fm.slots.find(s => s.code === code);
    if (slot) return { floor: fm.floor, slot };
  }
  return null;
}

function getRoomForSlot(slot) {
  return roomByCode.get(slot.code) || roomByCode.get(normalizeCode(slot.code)) || null;
}

// Native viewBox zoom & pan (smoothly widens horizontally when >100% while locking height)
let zoomScale = 1;
let lockedZoomHeight = 0;
let fitBaseWidth = 0;
let resizeRafId = 0;
let focusAnimId = 0;

function cancelFocusAnim() {
  if (focusAnimId) {
    cancelAnimationFrame(focusAnimId);
    focusAnimId = 0;
  }
}

function getViewportAspect() {
  const rect = mapViewport.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 ? rect.width / rect.height : BASE_W / BASE_H;
}

function getFullFocusWidth() {
  const bodyW = mapBody.getBoundingClientRect().width;
  const tabsW = floorTabs.getBoundingClientRect().width;
  const rawGap = parseFloat(getComputedStyle(mapBody).columnGap || getComputedStyle(mapBody).gap);
  const gapPx = Number.isFinite(rawGap) ? rawGap : 0;
  return Math.max(200, bodyW - tabsW - gapPx);
}

function clearZoomInlineSize() {
  mapBody.classList.remove("is-zoomed");
  mapViewport.style.width = "";
  mapViewport.style.height = "";
  lockedZoomHeight = 0;
  fitBaseWidth = 0;
}

function syncZoomLayout(nextScale, { animate = true } = {}) {
  if (mapMode === "3d") {
    clearZoomInlineSize();
    return;
  }
  const zoomed = nextScale > 1.001;
  const inFocusMode = !workspace.classList.contains("detail-open") && window.innerWidth > 640;

  if (!inFocusMode) {
    clearZoomInlineSize();
    return;
  }

  if (zoomed) {
    const fullW = getFullFocusWidth();
    if (!mapBody.classList.contains("is-zoomed")) {
      const rect = mapViewport.getBoundingClientRect();
      fitBaseWidth = rect.width;
      lockedZoomHeight = rect.height;
      if (lockedZoomHeight > 0) {
        mapViewport.style.height = `${lockedZoomHeight}px`;
        mapViewport.style.width = `${fitBaseWidth}px`;
        mapBody.classList.add("is-zoomed");
        if (animate) {
          // Force reflow so browser smoothly interpolates width from fitBaseWidth -> fullW
          void mapViewport.offsetWidth;
        }
        mapViewport.style.width = `${fullW}px`;
      }
    } else {
      mapViewport.style.width = `${fullW}px`;
    }
  } else if (mapBody.classList.contains("is-zoomed")) {
    if (animate && fitBaseWidth > 0) {
      const targetFitW = Math.min(getFullFocusWidth(), fitBaseWidth);
      mapViewport.style.width = `${targetFitW}px`;
    } else {
      clearZoomInlineSize();
    }
  }
}

mapViewport.addEventListener("transitionend", (e) => {
  if (e.propertyName === "width" && zoomScale <= 1.001) {
    clearZoomInlineSize();
    vb = getResetViewBox();
    applyViewBox();
  }
});

// Keep SVG viewBox aspect ratio synced at 60fps during smooth width expand/collapse
const mapResizeObserver = new ResizeObserver(() => {
  if (resizeRafId) return;
  resizeRafId = requestAnimationFrame(() => {
    resizeRafId = 0;
    if (focusAnimId || mapMode === "3d") return;
    const cx = vb.x + vb.w / 2;
    const cy = vb.y + vb.h / 2;
    const nextH = BASE_H / zoomScale;
    const nextW = nextH * getViewportAspect();
    vb = clampViewBox({ x: cx - nextW / 2, y: cy - nextH / 2, w: nextW, h: nextH });
    applyViewBox();
  });
});
mapResizeObserver.observe(mapViewport);

// Keep zoomed map width locked to available space while workspace smoothly widens on drawer close
const mapBodyResizeObserver = new ResizeObserver(() => {
  if (zoomScale > 1.001 && mapBody.classList.contains("is-zoomed") && !workspace.classList.contains("detail-open") && window.innerWidth > 640) {
    mapViewport.style.width = `${getFullFocusWidth()}px`;
  }
});
mapBodyResizeObserver.observe(mapBody);

function clampViewBox(next) {
  const aspect = getViewportAspect();
  const h = Math.max(BASE_H / MAX_ZOOM, Math.min(BASE_H, next.h));
  const w = h * aspect;
  const x = w >= BASE_W
    ? (BASE_W - w) / 2
    : Math.max(0, Math.min(BASE_W - w, next.x));
  const y = Math.max(0, Math.min(BASE_H - h, next.y));
  return { x, y, w, h };
}

function applyViewBox() {
  floorSvg.setAttribute("viewBox", `${vb.x.toFixed(2)} ${vb.y.toFixed(2)} ${vb.w.toFixed(2)} ${vb.h.toFixed(2)}`);
  btnZoomReset.textContent = Math.round(zoomScale * 100) + "%";
}

function getResetViewBox() {
  const nextH = BASE_H;
  const nextW = nextH * getViewportAspect();
  return clampViewBox({ x: (BASE_W - nextW) / 2, y: 0, w: nextW, h: nextH });
}

function resetZoom() {
  cancelFocusAnim();
  zoomScale = 1;
  syncZoomLayout(1, { animate: true });
  vb = getResetViewBox();
  applyViewBox();
}

function animateResetZoom({ syncLayout = true, duration = 340 } = {}) {
  if (zoomScale <= 1.001) return;
  cancelFocusAnim();
  const startScale = zoomScale;
  const startCx = vb.x + vb.w / 2;
  const startCy = vb.y + vb.h / 2;
  const targetCx = BASE_W / 2;
  const targetCy = BASE_H / 2;

  if (syncLayout) {
    // Trigger smooth width collapse in sync with viewBox zoom-out
    syncZoomLayout(1, { animate: true });
  } else {
    clearZoomInlineSize();
  }

  const startTime = performance.now();

  function step(now) {
    const t = Math.max(0, Math.min(1, (now - startTime) / duration));
    const ease = 1 - Math.pow(1 - t, 3);
    zoomScale = startScale + (1 - startScale) * ease;
    const cx = startCx + (targetCx - startCx) * ease;
    const cy = startCy + (targetCy - startCy) * ease;
    const nextH = BASE_H / zoomScale;
    const nextW = nextH * getViewportAspect();
    vb = clampViewBox({
      x: cx - nextW / 2,
      y: cy - nextH / 2,
      w: nextW,
      h: nextH,
    });
    applyViewBox();
    if (t < 1) {
      focusAnimId = requestAnimationFrame(step);
    } else {
      zoomScale = 1;
      focusAnimId = 0;
      if (!mapBody.classList.contains("is-zoomed")) {
        vb = getResetViewBox();
        applyViewBox();
      }
    }
  }
  focusAnimId = requestAnimationFrame(step);
}

function getFocusTargetScale(slot) {
  if (slot.w < 5) return 2.6;
  if (slot.w > 18) return 1.65;
  return 2.05;
}

function focusOnSlotImmediate(slot) {
  cancelFocusAnim();
  zoomScale = getFocusTargetScale(slot);
  clearZoomInlineSize();
  const cx = ((slot.x + slot.w / 2) / 100) * BASE_W;
  const cy = ((slot.y + slot.h / 2) / 100) * BASE_H;
  const curH = BASE_H / zoomScale;
  const curW = curH * getViewportAspect();
  vb = clampViewBox({
    x: cx - curW / 2,
    y: cy - curH / 2,
    w: curW,
    h: curH,
  });
  applyViewBox();
}

function animateFocusOnSlot(slot) {
  cancelFocusAnim();
  const targetScale = getFocusTargetScale(slot);
  const startScale = zoomScale;
  const startVb = { ...vb };

  const cx = ((slot.x + slot.w / 2) / 100) * BASE_W;
  const cy = ((slot.y + slot.h / 2) / 100) * BASE_H;
  const startCx = startVb.x + startVb.w / 2;
  const startCy = startVb.y + startVb.h / 2;

  const duration = 420;
  const startTime = performance.now();

  function step(now) {
    const t = Math.max(0, Math.min(1, (now - startTime) / duration));
    const ease = 1 - Math.pow(1 - t, 3);
    zoomScale = startScale + (targetScale - startScale) * ease;
    const curCx = startCx + (cx - startCx) * ease;
    const curCy = startCy + (cy - startCy) * ease;
    const curH = BASE_H / zoomScale;
    const curW = curH * getViewportAspect();
    vb = clampViewBox({
      x: curCx - curW / 2,
      y: curCy - curH / 2,
      w: curW,
      h: curH,
    });
    applyViewBox();
    if (t < 1) {
      focusAnimId = requestAnimationFrame(step);
    } else {
      focusAnimId = 0;
    }
  }
  focusAnimId = requestAnimationFrame(step);
}

function zoomAt(factor, clientX, clientY) {
  cancelFocusAnim();
  const prevRect = mapViewport.getBoundingClientRect();
  const prevRx = clientX !== undefined && prevRect.width > 0 ? (clientX - prevRect.left) / prevRect.width : 0.5;
  const prevRy = clientY !== undefined && prevRect.height > 0 ? (clientY - prevRect.top) / prevRect.height : 0.5;
  const focusX = vb.x + prevRx * vb.w;
  const focusY = vb.y + prevRy * vb.h;

  const nextScale = Math.max(1, Math.min(MAX_ZOOM, zoomScale * factor));
  if (nextScale <= 1.001) {
    resetZoom();
    return;
  }

  zoomScale = nextScale;
  syncZoomLayout(zoomScale, { animate: true });

  const nextRect = mapViewport.getBoundingClientRect();
  const nextRx = clientX !== undefined && nextRect.width > 0
    ? Math.max(0, Math.min(1, (clientX - nextRect.left) / nextRect.width))
    : 0.5;
  const nextRy = clientY !== undefined && nextRect.height > 0
    ? Math.max(0, Math.min(1, (clientY - nextRect.top) / nextRect.height))
    : 0.5;
  const nextH = BASE_H / zoomScale;
  const nextW = nextH * getViewportAspect();
  vb = clampViewBox({
    x: focusX - nextRx * nextW,
    y: focusY - nextRy * nextH,
    w: nextW,
    h: nextH,
  });
  applyViewBox();
}

function resyncViewBoxForResize() {
  if (mapMode === "3d") {
    clearZoomInlineSize();
    viewer3d?.resize();
    return;
  }
  if (focusAnimId) return;
  if (zoomScale <= 1.001) {
    clearZoomInlineSize();
    vb = getResetViewBox();
    applyViewBox();
    return;
  }
  const cx = vb.x + vb.w / 2;
  const cy = vb.y + vb.h / 2;
  syncZoomLayout(zoomScale, { animate: false });
  const nextH = BASE_H / zoomScale;
  const nextW = nextH * getViewportAspect();
  vb = clampViewBox({ x: cx - nextW / 2, y: cy - nextH / 2, w: nextW, h: nextH });
  applyViewBox();
}

window.addEventListener("resize", () => {
  if (zoomScale > 1.001) {
    clearZoomInlineSize();
  }
  resyncViewBoxForResize();
});

mapViewport.addEventListener("wheel", (e) => {
  if (mapMode === "3d") return;
  if (e.target.closest(".map-mode-toggle, .map-3d-toolbar")) return;
  e.preventDefault();
  zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX, e.clientY);
}, { passive: false });

mapViewport.addEventListener("pointerdown", (e) => {
  if (mapMode === "3d") return;
  if (e.target.closest(".map-mode-toggle, .map-3d-toolbar")) return;
  if (e.button !== 0) return;
  cancelFocusAnim();
  isDragging = true;
  dragMoved = false;
  dragStartX = e.clientX;
  dragStartY = e.clientY;
  dragStartVb = { ...vb };
});

window.addEventListener("pointermove", (e) => {
  if (!isDragging) return;
  const dxPx = e.clientX - dragStartX;
  const dyPx = e.clientY - dragStartY;
  if (!dragMoved && Math.hypot(dxPx, dyPx) > 5) {
    dragMoved = true;
    mapViewport.classList.add("dragging");
  }
  if (dragMoved && zoomScale > 1.001) {
    const rect = mapViewport.getBoundingClientRect();
    const dxSvg = (dxPx / rect.width) * dragStartVb.w;
    const dySvg = (dyPx / rect.height) * dragStartVb.h;
    vb = clampViewBox({
      x: dragStartVb.x - dxSvg,
      y: dragStartVb.y - dySvg,
      w: dragStartVb.w,
      h: dragStartVb.h,
    });
    applyViewBox();
  }
});

window.addEventListener("pointerup", () => {
  if (!isDragging) return;
  if (dragMoved) suppressClickUntil = Date.now() + 180;
  isDragging = false;
  dragMoved = false;
  mapViewport.classList.remove("dragging");
});

mapViewport.addEventListener("dblclick", (e) => {
  if (mapMode === "3d") return;
  if (zoomScale <= 1.001) return;
  if (e.target.closest(".svg-room, .map-mode-toggle, .map-3d-toolbar")) return;
  e.preventDefault();
  animateResetZoom();
});

$("#btn-zoom-in").addEventListener("click", () => zoomAt(1.35));
$("#btn-zoom-out").addEventListener("click", () => zoomAt(1 / 1.35));
btnZoomReset.addEventListener("click", animateResetZoom);

// Shape builders
function makeShapeElement(x, y, w, h, shape, className, extraAttrs = {}, cornerR = 3) {
  const cr = Math.max(0.8, cornerR);
  if (shape === "stadium-right") {
    const r = h / 2;
    const straightEnd = Math.max(x + cr, x + w - r);
    const d = [
      `M ${x + cr} ${y}`,
      `L ${straightEnd} ${y}`,
      `A ${r} ${r} 0 0 1 ${straightEnd} ${y + h}`,
      `L ${x + cr} ${y + h}`,
      `Q ${x} ${y + h} ${x} ${y + h - cr}`,
      `L ${x} ${y + cr}`,
      `Q ${x} ${y} ${x + cr} ${y}`,
      "Z",
    ].join(" ");
    return svgEl("path", { d, class: className, ...extraAttrs });
  }
  return svgEl("rect", { x, y, width: w, height: h, rx: cr, ry: cr, class: className, ...extraAttrs });
}

function wrapTextLines(text, maxCharsPerLine, maxLines) {
  if (!text) return [];
  const clean = text.trim();
  const lines = [];
  let cur = "";
  for (const ch of clean) {
    cur += ch;
    if (cur.length >= maxCharsPerLine) {
      lines.push(cur);
      cur = "";
      if (lines.length === maxLines) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  if (lines.length === maxLines && clean.length > maxCharsPerLine * maxLines) {
    const last = lines[maxLines - 1];
    lines[maxLines - 1] = last.slice(0, Math.max(1, last.length - 1)) + "…";
  }
  return lines;
}

function appendCenteredLines(parent, cx, cy, lines, fontSize, lineHeight, className, extraAttrs = {}) {
  if (!lines.length) return;
  const totalH = (lines.length - 1) * lineHeight;
  const startY = cy - totalH / 2;
  lines.forEach((line, i) => {
    const t = svgEl("text", {
      x: cx,
      y: startY + i * lineHeight,
      "text-anchor": "middle",
      "dominant-baseline": "central",
      "font-size": fontSize,
      class: className,
      ...extraAttrs,
    });
    t.textContent = line;
    parent.append(t);
  });
}

// Auth UI
function updateAuthUI() {
  const loggedIn = Boolean(currentUser);
  $("#user-pill").hidden = !loggedIn;
  if (loggedIn) {
    const roleMap = { admin: "管理員", teacher: "教師", user: "一般帳號" };
    $("#user-pill").textContent = `${currentUser.username}（${roleMap[currentUser.role] || currentUser.role}）`;
  }
  $("#btn-open-login").hidden = loggedIn;
  $("#btn-logout").hidden = !loggedIn;
  $("#map-legend").hidden = !isAdmin();
  renderDetail();
}

async function apiRequest(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (token) headers.Authorization = "Bearer " + token;
  if (options.body && !(options.body instanceof Blob) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(path, { ...options, headers });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const msg = typeof body.detail === "string"
      ? body.detail
      : body.detail?.[0]?.msg || `請求失敗（${res.status}）`;
    throw new Error(msg);
  }
  return res.status === 204 ? null : res.json();
}

async function checkSession() {
  if (!token) {
    currentUser = null;
    updateAuthUI();
    return;
  }
  try {
    currentUser = await apiRequest("/auth/me");
  } catch {
    token = "";
    sessionStorage.removeItem(TOKEN_KEY);
    currentUser = null;
  }
  updateAuthUI();
}

function syncFloorTabsUI() {
  const showAllBtn = mapMode === "3d" && viewer3dState.viewMode === "stack";
  const isAllActive = showAllBtn && viewer3dState.stackShowAll;
  if (btnAllFloorsTab) {
    btnAllFloorsTab.hidden = !showAllBtn;
    btnAllFloorsTab.classList.toggle("active", isAllActive);
  }
  for (const btn of floorTabs.querySelectorAll("button[data-floor]")) {
    if (btn.dataset.floor === "__ALL__") continue;
    btn.classList.toggle("active", !isAllActive && btn.dataset.floor === activeFloor);
  }
}

function buildFloorTabs() {
  floorTabs.replaceChildren();
  for (const fm of floorMaps) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.floor = fm.floor;
    btn.textContent = fm.floor;
    floorTabs.append(btn);
  }
  btnAllFloorsTab = document.createElement("button");
  btnAllFloorsTab.type = "button";
  btnAllFloorsTab.dataset.floor = "__ALL__";
  btnAllFloorsTab.className = "tab-all-floors";
  btnAllFloorsTab.textContent = "全樓層";
  btnAllFloorsTab.hidden = true;
  floorTabs.append(btnAllFloorsTab);
  syncFloorTabsUI();
}

function renderAllFloorsHeader() {
  floorHeading.replaceChildren();
  const code = document.createElement("span");
  code.className = "floor-code-badge";
  code.textContent = "全樓層";
  floorHeading.append(code);

  const main = document.createElement("span");
  main.className = "floor-name-main";
  main.textContent = "管理學院 B1–5F 3D 疊層";
  floorHeading.append(main);

  let total = 0;
  let filled = 0;
  for (const fm of floorMaps) {
    total += fm.slots.length;
    for (const slot of fm.slots) {
      if (getRoomForSlot(slot)) filled++;
    }
  }
  mapCount.textContent = `全棟共 ${floorMaps.length} 層、${total} 間固定空間｜有資料 ${filled} 間・無資料 ${total - filled} 間`;
}

function setActiveFloor(floor, rerender = true) {
  if (!floorMaps.some(f => f.floor === floor)) return;
  const wasFocused = Boolean(selectedSlotCode);
  activeFloor = floor;
  if (mapMode === "3d") {
    viewer3dState.stackShowAll = false;
    viewer3d?.selectFloor(floor, true, { recenter: rerender && wasFocused });
    syncFloorTabsUI();
    if (rerender) renderAll();
    return;
  }
  if (rerender && wasFocused) {
    cancelFocusAnim();
    zoomScale = 1;
    clearZoomInlineSize();
    syncFloorTabsUI();
    renderAll();
    vb = getResetViewBox();
    applyViewBox();
    return;
  }
  if (zoomScale > 1.001) {
    cancelFocusAnim();
    zoomScale = 1.2;
    syncZoomLayout(zoomScale, { animate: true });
    const nextH = BASE_H / zoomScale;
    const nextW = nextH * getViewportAspect();
    vb = clampViewBox({
      x: (BASE_W - nextW) / 2,
      y: (BASE_H - nextH) / 2,
      w: nextW,
      h: nextH,
    });
    applyViewBox();
  } else {
    resetZoom();
  }
  syncFloorTabsUI();
  if (rerender) renderAll();
}

async function loadData() {
  try {
    if (!floorMaps.length) {
      floorMaps = await apiRequest("/rooms/map-layout");
      buildFloorTabs();
    }
    dbRooms = await apiRequest("/rooms");
    mediaVersion = Date.now();
    roomByCode = new Map();
    for (const r of dbRooms) {
      roomByCode.set(r.code, r);
      roomByCode.set(normalizeCode(r.code), r);
    }
    renderAll();
  } catch (err) {
    listStatus.textContent = "載入失敗：" + err.message;
  }
}

// Pure vector SVG rendering (colors controlled via CSS variables for light/dark themes)
const ARCH_KINDS = new Set(["corridor", "stair", "restroom", "terrace", "utility", "entrance", "note"]);

function renderFloorHeading(fm) {
  floorHeading.replaceChildren();
  const match = fm.title.match(/^(\S+)\s+([^（(]+)(?:[（(]([^）)]+)[）)])?/);
  const code = document.createElement("span");
  code.className = "floor-code-badge";
  code.textContent = match ? match[1] : fm.floor;
  floorHeading.append(code);

  const main = document.createElement("span");
  main.className = "floor-name-main";
  main.textContent = match ? match[2].trim() : fm.title;
  floorHeading.append(main);

  if (match && match[3]) {
    const sub = document.createElement("span");
    sub.className = "floor-name-sub";
    sub.textContent = match[3].trim();
    floorHeading.append(sub);
  }
}

function renderFloorPlan() {
  const fm = getFloorMap();
  if (!fm) return;

  renderFloorHeading(fm);
  floorSvg.replaceChildren();

  // Background
  floorSvg.append(svgEl("rect", { x: 0, y: 0, width: BASE_W, height: BASE_H, class: "svg-canvas-bg" }));

  // 1. Architectural structures layer (corridors first, then blocks, then entrances/notes)
  const order = { corridor: 0, terrace: 1, utility: 2, restroom: 3, stair: 4, note: 5, entrance: 6 };
  const sortedArch = [...(fm.structures || [])].sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9));

  for (const item of sortedArch) {
    const x = (item.x / 100) * BASE_W;
    const y = (item.y / 100) * BASE_H;
    const w = (item.w / 100) * BASE_W;
    const h = (item.h / 100) * BASE_H;
    const kind = ARCH_KINDS.has(item.kind) ? item.kind : "corridor";

    if (kind !== "note") {
      const shapeClass = `svg-arch-shape arch-${kind}`;
      const shape = kind === "entrance"
        ? svgEl("rect", { x, y, width: w, height: h, rx: h / 2, ry: h / 2, class: shapeClass })
        : makeShapeElement(x, y, w, h, item.shape, shapeClass);
      floorSvg.append(shape);
    }

    if (item.label) {
      const cx = x + w / 2;
      const cy = y + h / 2;
      const textClass = `svg-arch-text arch-${kind}`;
      if (kind === "entrance") {
        appendCenteredLines(floorSvg, cx, cy, [item.label], 7.5, 9, textClass, { "font-weight": 700 });
      } else if (kind === "note") {
        appendCenteredLines(floorSvg, cx, cy, [item.label], 10.5, 13, textClass, { "font-weight": 500 });
      } else {
        const isTallNarrow = h > w * 1.6 && w < 28;
        let fs, lines, lineH;
        if (isTallNarrow) {
          const charCount = Math.max(1, item.label.length);
          fs = Math.max(6.5, Math.min(10, w * 0.72, (h - 6) / (charCount * 1.16)));
          lineH = fs * 1.16;
          lines = Array.from(item.label);
        } else {
          fs = Math.max(6.8, Math.min(10, Math.min(w, h) * 0.28));
          lineH = fs * 1.22;
          const maxChars = Math.max(1, Math.floor((w - 4) / (fs * 1.05)));
          const maxLines = Math.max(1, Math.floor((h - 4) / (fs * 1.25)));
          lines = wrapTextLines(item.label, maxChars, maxLines);
        }
        appendCenteredLines(floorSvg, cx, cy, lines, fs, lineH, textClass, {
          "font-weight": kind === "stair" ? 700 : 500,
        });
      }
    }
  }

  // 2. Interactive fixed rooms layer
  let filledCount = 0;
  let emptyCount = 0;

  for (const slot of fm.slots) {
    const room = getRoomForSlot(slot);
    if (room) filledCount++; else emptyCount++;

    const x = (slot.x / 100) * BASE_W;
    const y = (slot.y / 100) * BASE_H;
    const w = (slot.w / 100) * BASE_W;
    const h = (slot.h / 100) * BASE_H;

    const g = svgEl("g", {
      class: [
        "svg-room",
        room ? "has-data" : "is-empty",
        `cat-${slot.category || "classroom"}`,
        selectedSlotCode === slot.code ? "is-selected" : "",
      ].filter(Boolean).join(" "),
      role: "button",
      tabindex: "0",
    });

    const labelName = room ? room.name : slot.label;
    const statusLabel = room
      ? `有資料｜${room.capacity ? room.capacity + " 人" : "未填人數"}`
      : "無資料（未建檔）";
    const titleEl = svgEl("title");
    titleEl.textContent = `${slot.code} ${labelName}（${statusLabel}）`;
    g.append(titleEl);

    g.append(makeShapeElement(x, y, w, h, slot.shape, "room-bg"));
    const isSelected = selectedSlotCode === slot.code;
    const inset = isSelected ? 1.2 : (room ? 0.9 : 0.6);
    g.append(makeShapeElement(
      x + inset,
      y + inset,
      Math.max(2, w - inset * 2),
      Math.max(2, h - inset * 2),
      slot.shape,
      "room-border",
      {},
      3 - inset
    ));

    // Crisp vector room label + code
    const cx = slot.shape === "stadium-right" ? x + w * 0.45 : x + w / 2;
    const cy = y + h / 2;

    if (w < 40 || h < 38) {
      // Compact rooms (e.g., 5F offices, narrow equipment rooms): show crisp code cleanly
      const codeFs = Math.max(6.8, Math.min(9.5, w * 0.26, h * 0.36));
      appendCenteredLines(g, cx, cy, [slot.code], codeFs, codeFs * 1.15, "room-code-txt");
    } else {
      // Standard & large rooms: show wrapped name + bold code
      const labelFs = Math.max(7.2, Math.min(10.5, Math.min(w, h) * 0.16));
      const codeFs = Math.max(7.4, Math.min(10.5, labelFs * 1.05));
      const maxChars = Math.max(2, Math.floor((w - 8) / (labelFs * 1.06)));
      const availLines = Math.max(1, Math.min(3, Math.floor((h - codeFs * 2.1) / (labelFs * 1.24))));
      const displayLabel = room
        ? room.name.replace(new RegExp(`^管?${slot.code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*`), "") || room.name
        : slot.label;
      const lines = wrapTextLines(displayLabel, maxChars, availLines);
      const blockH = lines.length * (labelFs * 1.22) + codeFs * 1.25;
      let curY = cy - blockH / 2 + labelFs * 0.6;
      for (const line of lines) {
        const t = svgEl("text", {
          x: cx, y: curY, "text-anchor": "middle", "dominant-baseline": "central",
          "font-size": labelFs, class: "room-label",
        });
        t.textContent = line;
        g.append(t);
        curY += labelFs * 1.22;
      }
      const codeT = svgEl("text", {
        x: cx, y: curY + codeFs * 0.15, "text-anchor": "middle", "dominant-baseline": "central",
        "font-size": codeFs, class: "room-code-txt",
      });
      codeT.textContent = slot.code;
      g.append(codeT);
    }

    // Vector status badge for rooms with data
    if (room) {
      const isPano = Boolean(room.panorama_url);
      const bw = isPano ? 22 : 11;
      const bh = 10;
      const bx = slot.shape === "stadium-right" ? x + 4 : x + w - bw - 2.5;
      const by = y + 2.5;
      g.append(svgEl("rect", {
        x: bx, y: by, width: bw, height: bh, rx: bh / 2, ry: bh / 2,
        class: isPano ? "svg-room-badge-bg is-pano" : "svg-room-badge-bg",
      }));
      const bt = svgEl("text", {
        x: bx + bw / 2, y: by + bh / 2 + 0.3,
        "text-anchor": "middle", "dominant-baseline": "central",
        "font-size": isPano ? 6.5 : 7, "font-weight": 800,
        class: "svg-room-badge-txt",
      });
      bt.textContent = isPano ? "360°" : "✓";
      g.append(bt);
    }

    g.addEventListener("click", (e) => {
      e.stopPropagation();
      if (Date.now() < suppressClickUntil) return;
      handleSlotClick(fm.floor, slot);
    });
    g.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        handleSlotClick(fm.floor, slot);
      }
    });
    floorSvg.append(g);
  }

  mapCount.textContent = `${fm.floor} 共 ${fm.slots.length} 間固定空間｜有資料 ${filledCount} 間・無資料 ${emptyCount} 間`;
  applyViewBox();
}

function handleSlotClick(floor, slot) {
  if (selectedSlotCode === slot.code) {
    closeDetailPanel();
    return;
  }
  selectedSlotCode = slot.code;
  renderAll();
  if (mapMode === "3d") {
    viewer3d?.setSelectedSlot(slot.code, { focusCamera: true });
  } else {
    animateFocusOnSlot(slot);
  }
}

function renderRoomList() {
  const filledEntries = [];
  const emptyOnFloorEntries = [];

  for (const fm of floorMaps) {
    for (const slot of fm.slots) {
      const room = getRoomForSlot(slot);
      if (room) {
        filledEntries.push({ floor: fm.floor, slot, room });
      } else if (fm.floor === activeFloor) {
        emptyOnFloorEntries.push({ floor: fm.floor, slot, room: null });
      }
    }
  }

  $("#count-filled").textContent = filledEntries.length;
  $("#count-empty").textContent = emptyOnFloorEntries.length;
  $("#tab-list-filled").classList.toggle("active", listTab === "filled");
  $("#tab-list-empty").classList.toggle("active", listTab === "empty");

  const entries = listTab === "filled" ? filledEntries : emptyOnFloorEntries;
  roomGrid.replaceChildren();

  if (!entries.length) {
    listStatus.textContent = listTab === "filled"
      ? "目前尚無已建檔的教室資料，管理員登入後可直接點選上方平面圖新增。"
      : `${activeFloor} 的所有空間都已有資料。`;
    return;
  }

  listStatus.textContent = `顯示 ${entries.length} 間`;

  for (const { floor, slot, room } of entries) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "room-card" + (room ? "" : " empty-card") + (selectedSlotCode === slot.code ? " selected" : "");
    card.addEventListener("click", () => {
      if (floor !== activeFloor && !(mapMode === "3d" && viewer3dState.viewMode === "stack" && viewer3dState.stackShowAll)) {
        setActiveFloor(floor, false);
        selectedSlotCode = slot.code;
        renderAll();
        if (mapMode === "3d") {
          viewer3d?.setSelectedSlot(slot.code, { focusCamera: true });
        } else {
          animateFocusOnSlot(slot);
        }
        return;
      }
      handleSlotClick(floor, slot);
    });

    const top = document.createElement("div");
    top.className = "card-top";
    const codeEl = document.createElement("span");
    codeEl.className = "room-code";
    codeEl.textContent = slot.code;
    top.append(codeEl);

    const badges = document.createElement("div");
    badges.style.display = "flex";
    badges.style.gap = "0.25rem";

    const floorBadge = document.createElement("span");
    floorBadge.className = "badge" + (room ? "" : " empty");
    floorBadge.textContent = floor;
    badges.append(floorBadge);

    if (room?.panorama_url) {
      const panoBadge = document.createElement("span");
      panoBadge.className = "badge pano";
      panoBadge.textContent = "360°";
      badges.append(panoBadge);
    } else if (!room) {
      const emptyBadge = document.createElement("span");
      emptyBadge.className = "badge empty";
      emptyBadge.textContent = "無資料";
      badges.append(emptyBadge);
    }
    top.append(badges);

    const title = document.createElement("strong");
    title.textContent = room ? room.name : slot.label;

    const meta = document.createElement("div");
    meta.className = "card-meta";
    meta.textContent = room
      ? `${room.room_type}｜${room.capacity ? room.capacity + " 人" : "未填人數"}`
      : `${slot.default_type}｜尚未建置資料`;

    card.append(top, title, meta);

    if (room && room.equipment) {
      const chips = document.createElement("div");
      chips.className = "chips";
      const items = room.equipment.split(/[、,，/]/).map(s => s.trim()).filter(Boolean).slice(0, 3);
      for (const eq of items) {
        const chip = document.createElement("span");
        chip.className = "chip";
        chip.textContent = eq;
        chips.append(chip);
      }
      card.append(chips);
    }

    roomGrid.append(card);
  }
}

let lastRenderedMediaKey = "";

function getMediaRenderKey(room) {
  if (!room) return "empty";
  const photos = Array.isArray(room.photo_urls) ? room.photo_urls.filter(Boolean) : [];
  return JSON.stringify([
    room.id ?? room.code,
    mediaVersion,
    room.panorama_url || "",
    photos,
  ]);
}

function destroyPanorama() {
  if (panoViewer) {
    try { panoViewer.destroy(); } catch {}
    panoViewer = null;
  }
}

function renderPhotoGallery(photos) {
  if (!photos.length) {
    photoGallery.hidden = true;
    return;
  }
  activePhotoIndex = Math.max(0, Math.min(photos.length - 1, activePhotoIndex));
  galleryMainImg.src = resolveMediaUrl(photos[activePhotoIndex]);
  photoCounter.textContent = `${activePhotoIndex + 1} / ${photos.length}`;
  const multi = photos.length > 1;
  btnPhotoPrev.hidden = !multi;
  btnPhotoNext.hidden = !multi;
  photoThumbs.hidden = !multi;
  photoThumbs.replaceChildren();
  if (multi) {
    photos.forEach((url, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "photo-thumb-btn" + (idx === activePhotoIndex ? " active" : "");
      const img = document.createElement("img");
      img.src = resolveMediaUrl(url);
      img.alt = `教室照片 ${idx + 1}`;
      btn.append(img);
      btn.addEventListener("click", () => {
        activePhotoIndex = idx;
        renderPhotoGallery(photos);
      });
      photoThumbs.append(btn);
    });
  }
  photoGallery.hidden = false;
}

function renderMedia(room) {
  lastRenderedMediaKey = getMediaRenderKey(room);
  destroyPanorama();
  const photos = Array.isArray(room?.photo_urls) ? room.photo_urls.filter(Boolean) : [];
  const hasPhotos = photos.length > 0;
  const hasPano = Boolean(room?.panorama_url);

  if (!room || (!hasPhotos && !hasPano)) {
    mediaSwitchBar.hidden = true;
    panoContainer.hidden = true;
    photoGallery.hidden = true;
    panoEmpty.hidden = false;
    panoEmpty.textContent = room
      ? "此空間尚未上傳一般照片或 360° 全景照片（管理員可點「修改」上傳）。"
      : "點選平面圖上有資料的空間，即可查看照片或 360° 全景";
    return;
  }

  // Lock switch if either regular photos or 360° panorama is missing
  const canSwitch = hasPhotos && hasPano;
  if (!canSwitch) {
    mediaMode = hasPano ? "pano" : "photo";
  }

  mediaSwitchBar.hidden = false;
  mediaModeSwitch.checked = mediaMode === "pano";
  mediaModeSwitch.disabled = !canSwitch;
  mediaSwitchLabel.classList.toggle("is-locked", !canSwitch);
  switchLblPhoto.classList.toggle("active", mediaMode === "photo");
  switchLblPano.classList.toggle("active", mediaMode === "pano");
  switchLblPhoto.textContent = hasPhotos ? `一般照片 (${photos.length})` : "一般照片";
  if (!canSwitch) {
    switchLockHint.textContent = hasPano ? "尚未上傳一般照片（鎖定）" : "尚未上傳 360° 全景（鎖定）";
  } else {
    switchLockHint.textContent = "";
  }

  if (mediaMode === "photo") {
    panoContainer.hidden = true;
    panoEmpty.hidden = true;
    renderPhotoGallery(photos);
    return;
  }

  photoGallery.hidden = true;
  if (typeof window.pannellum === "undefined") {
    panoContainer.hidden = true;
    panoEmpty.hidden = false;
    panoEmpty.textContent = "Pannellum 360° 元件載入中或無法連線至 CDN。";
    return;
  }
  panoEmpty.hidden = true;
  panoContainer.hidden = false;
  const panoTitle = room.name.startsWith(room.code) ? room.name : `${room.code} ${room.name}`;
  panoViewer = window.pannellum.viewer("panorama", {
    type: "equirectangular",
    panorama: resolveMediaUrl(room.panorama_url),
    autoLoad: true,
    compass: true,
    title: panoTitle,
    strings: {
      loadButtonLabel: "載入 360° 全景",
      loadingLabel: "載入全景中…",
      bylineLabel: "管院空間查詢",
    },
  });
}

function buildBorrowUrl(room) {
  return `/ui?room_id=${encodeURIComponent(room.id)}`;
}

let detailCloseTimer = 0;
let resettingZoomOnClose = false;

function finalizeDetailClosed() {
  if (detailCloseTimer) {
    clearTimeout(detailCloseTimer);
    detailCloseTimer = 0;
  }
  workspace.classList.remove("is-drawer-animating");
  if (workspace.classList.contains("detail-open")) return;
  detailDrawer.classList.add("is-settled-closed");
  destroyPanorama();
  lastRenderedMediaKey = "";
  resyncViewBoxForResize();
}

workspace.addEventListener("transitionend", (e) => {
  if (e.target === workspace && e.propertyName === "grid-template-columns") {
    workspace.classList.remove("is-drawer-animating");
    if (!workspace.classList.contains("detail-open")) {
      finalizeDetailClosed();
    } else {
      resyncViewBoxForResize();
    }
  }
});

function setDetailDrawerVisible(open) {
  if (detailCloseTimer) {
    clearTimeout(detailCloseTimer);
    detailCloseTimer = 0;
  }
  const wasOpen = workspace.classList.contains("detail-open");
  if (open) {
    const wasSettledClosed = detailDrawer.classList.contains("is-settled-closed");
    detailDrawer.classList.remove("is-settled-closed");
    detailDrawer.setAttribute("aria-hidden", "false");
    if (wasSettledClosed && !wasOpen) {
      // Force reflow so browser smoothly animates 0px -> 410px & opacity 0 -> 1
      void workspace.offsetWidth;
    }
    if (!wasOpen && window.innerWidth > 1120) {
      workspace.classList.add("is-drawer-animating");
      detailCloseTimer = setTimeout(() => {
        workspace.classList.remove("is-drawer-animating");
        detailCloseTimer = 0;
      }, 400);
    }
    workspace.classList.add("detail-open");
    resyncViewBoxForResize();
  } else {
    detailDrawer.setAttribute("aria-hidden", "true");
    if (!wasOpen) {
      workspace.classList.remove("detail-open");
      finalizeDetailClosed();
      return;
    }
    workspace.classList.add("is-drawer-animating");
    workspace.classList.remove("detail-open");
    if (zoomScale > 1.001 && !resettingZoomOnClose) {
      // Re-enter zoomed focus layout immediately so mapViewport widens smoothly rightward with the grid
      syncZoomLayout(zoomScale, { animate: false });
    }
    // Fallback timer in case transitionend doesn't fire (e.g. mobile single-column or reduced motion)
    detailCloseTimer = setTimeout(finalizeDetailClosed, 400);
  }
}

function closeDetailPanel({ recenter3D = true } = {}) {
  selectedSlotCode = null;
  if (mapMode === "3d") {
    viewer3d?.setSelectedSlot(null, { recenterIfCleared: recenter3D });
    renderAll();
    return;
  }
  const shouldAnimateOut = zoomScale > 1.001;
  resettingZoomOnClose = shouldAnimateOut;
  renderAll();
  resettingZoomOnClose = false;
  if (shouldAnimateOut) {
    animateResetZoom({ syncLayout: false, duration: 360 });
  }
}

function renderDetail() {
  if (!selectedSlotCode) {
    setDetailDrawerVisible(false);
    return;
  }

  const found = findSlotByCode(selectedSlotCode);
  if (!found) {
    setDetailDrawerVisible(false);
    return;
  }

  setDetailDrawerVisible(true);

  const { floor, slot } = found;
  const room = getRoomForSlot(slot);

  if (!room) {
    detailTitle.textContent = `${slot.code} ${slot.label}`;
    detailSubtitle.textContent = `管理學院 ${floor}｜地圖預設類型：${slot.default_type}`;
    btnBorrowRoom.hidden = true;
    detailAdminActions.hidden = true;
    detailBody.hidden = true;
    detailEmptyBox.hidden = false;
    detailEmptyText.textContent = isAdmin()
      ? "此空間目前尚未建置資料，點擊下方按鈕即可新增此空間資料。"
      : "此空間目前尚未建置詳細資料。";
    detailEmptyAdmin.hidden = !isAdmin();
    if (lastRenderedMediaKey !== "empty") {
      renderMedia(null);
    }
    return;
  }

  detailTitle.textContent = room.name;
  detailSubtitle.textContent = `空間編號：${room.code}｜有資料`;
  btnBorrowRoom.href = buildBorrowUrl(room);
  btnBorrowRoom.hidden = false;
  detailAdminActions.hidden = !isAdmin();
  detailEmptyBox.hidden = true;
  detailBody.hidden = false;

  $("#spec-location").textContent = `${room.building} ${room.floor}`;
  $("#spec-type").textContent = room.room_type;
  $("#spec-capacity").textContent = room.capacity ? `${room.capacity} 人` : "未指定";
  $("#spec-manager").textContent = room.manager_unit || "管理學院辦公室";

  const eqBox = $("#detail-equipment");
  eqBox.replaceChildren();
  const items = (room.equipment || "").split(/[、,，/]/).map(s => s.trim()).filter(Boolean);
  if (items.length) {
    for (const eq of items) {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.textContent = eq;
      eqBox.append(chip);
    }
  } else {
    eqBox.textContent = "尚未填寫設備資訊";
  }

  $("#detail-description").textContent = room.description || "無特別備註。";
  const mediaKey = getMediaRenderKey(room);
  if (mediaKey !== lastRenderedMediaKey) {
    mediaMode = "photo";
    activePhotoIndex = 0;
    renderMedia(room);
  }
}

function renderAll() {
  renderFloorPlan();
  if (mapMode === "3d" && viewer3dState.viewMode === "stack" && viewer3dState.stackShowAll) {
    renderAllFloorsHeader();
  }
  if (viewer3d) {
    viewer3d.refreshData();
    viewer3d.setSelectedSlot(selectedSlotCode, { focusCamera: false, recenterIfCleared: false });
  }
  renderRoomList();
  renderDetail();
}

floorTabs.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-floor]");
  if (!btn) return;
  if (btn.dataset.floor === "__ALL__") {
    if (mapMode === "3d" && viewer3d) {
      viewer3d.selectAllFloors(true, { recenter: Boolean(selectedSlotCode) });
    }
    return;
  }
  setActiveFloor(btn.dataset.floor);
});

// Wheel scrolling on the right-side vertical floor buttons (focus mode only, non-wrapping)
let lastFloorWheelAt = 0;
floorTabs.addEventListener("wheel", (e) => {
  const isRightVertical = !workspace.classList.contains("detail-open") && window.innerWidth > 640;
  if (!isRightVertical || !floorMaps.length) return;
  if (Math.abs(e.deltaY) < 4) return;
  e.preventDefault();

  const now = Date.now();
  if (now - lastFloorWheelAt < 160) return;
  lastFloorWheelAt = now;

  const hasAllTop = mapMode === "3d" && viewer3dState.viewMode === "stack";
  if (hasAllTop && viewer3dState.stackShowAll) {
    if (e.deltaY > 0) {
      setActiveFloor(floorMaps[floorMaps.length - 1].floor);
    }
    return;
  }

  const idx = floorMaps.findIndex(f => f.floor === activeFloor);
  if (idx === -1) return;
  // Visually 5F is top (with 全樓層 above it in 3D stack mode) and B1 is bottom
  if (e.deltaY < 0 && idx === floorMaps.length - 1 && hasAllTop) {
    viewer3d?.selectAllFloors(true);
    return;
  }
  const nextIdx = e.deltaY < 0
    ? Math.min(floorMaps.length - 1, idx + 1)
    : Math.max(0, idx - 1);
  if (nextIdx !== idx) {
    setActiveFloor(floorMaps[nextIdx].floor);
  }
}, { passive: false });

$("#tab-list-filled").addEventListener("click", () => { listTab = "filled"; renderRoomList(); });
$("#tab-list-empty").addEventListener("click", () => { listTab = "empty"; renderRoomList(); });
$("#btn-close-detail").addEventListener("click", closeDetailPanel);
btnBorrowRoom.addEventListener("click", (e) => {
  if (btnBorrowRoom.getAttribute("href") === "#") {
    e.preventDefault();
  }
});
mediaModeSwitch.addEventListener("change", () => {
  if (mediaModeSwitch.disabled) return;
  mediaMode = mediaModeSwitch.checked ? "pano" : "photo";
  const found = findSlotByCode(selectedSlotCode);
  const room = found ? getRoomForSlot(found.slot) : null;
  renderMedia(room);
});
btnPhotoPrev.addEventListener("click", () => {
  const found = findSlotByCode(selectedSlotCode);
  const photos = found ? (getRoomForSlot(found.slot)?.photo_urls || []) : [];
  if (photos.length <= 1) return;
  activePhotoIndex = (activePhotoIndex - 1 + photos.length) % photos.length;
  renderPhotoGallery(photos);
});
btnPhotoNext.addEventListener("click", () => {
  const found = findSlotByCode(selectedSlotCode);
  const photos = found ? (getRoomForSlot(found.slot)?.photo_urls || []) : [];
  if (photos.length <= 1) return;
  activePhotoIndex = (activePhotoIndex + 1) % photos.length;
  renderPhotoGallery(photos);
});
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && selectedSlotCode && !roomDialog.open && !loginDialog.open && !guideDialog?.open) {
    closeDetailPanel();
  }
});

// Login / Logout
$("#btn-open-login").addEventListener("click", () => {
  loginForm.reset();
  loginStatus.textContent = "";
  loginStatus.classList.remove("error");
  loginDialog.showModal();
});
$("#btn-cancel-login").addEventListener("click", () => loginDialog.close());

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginStatus.textContent = "登入中…";
  loginStatus.classList.remove("error");
  try {
    const data = await apiRequest("/auth/login", {
      method: "POST",
      body: JSON.stringify({
        username: loginForm.elements.username.value.trim(),
        password: loginForm.elements.password.value,
      }),
    });
    token = data.access_token;
    sessionStorage.setItem(TOKEN_KEY, token);
    await checkSession();
    loginDialog.close();
  } catch (err) {
    loginStatus.textContent = err.message;
    loginStatus.classList.add("error");
  }
});

$("#btn-logout").addEventListener("click", async () => {
  try { await apiRequest("/auth/logout", { method: "POST" }); } catch {}
  token = "";
  sessionStorage.removeItem(TOKEN_KEY);
  currentUser = null;
  updateAuthUI();
});

// Admin Room Form (strictly tied to clicked map slot, NO X/Y inputs)
function renderFormPhotos() {
  formPhotosLabel.textContent = `一般照片（最多 ${MAX_PHOTOS} 張，目前已上傳 ${formPhotos.length} / ${MAX_PHOTOS} 張）`;
  photosFileInput.disabled = formPhotos.length >= MAX_PHOTOS;
  formPhotoList.replaceChildren();
  formPhotoList.hidden = formPhotos.length === 0;
  formPhotos.forEach((url, idx) => {
    const item = document.createElement("div");
    item.className = "form-photo-item";
    const img = document.createElement("img");
    img.src = resolveMediaUrl(url);
    img.alt = `已上傳照片 ${idx + 1}`;
    const del = document.createElement("button");
    del.type = "button";
    del.className = "form-photo-remove";
    del.title = "移除此照片";
    del.textContent = "✕";
    del.addEventListener("click", () => {
      formPhotos.splice(idx, 1);
      renderFormPhotos();
    });
    item.append(img, del);
    formPhotoList.append(item);
  });
}

function openRoomForm(floor, slot, room = null) {
  editingRoomId = room ? room.id : null;
  roomForm.reset();
  panoFileInput.value = "";
  photosFileInput.value = "";
  formPhotos = Array.isArray(room?.photo_urls) ? [...room.photo_urls].slice(0, MAX_PHOTOS) : [];
  renderFormPhotos();
  roomFormStatus.textContent = "";
  roomFormStatus.classList.remove("error");

  $("#room-form-title").textContent = room
    ? `修改空間資料：${slot.code}`
    : `新增空間資料：${slot.code}`;

  roomForm.elements.code.value = room ? room.code : slot.code;
  roomForm.elements.floor.value = room ? room.floor : floor;
  roomForm.elements.name.value = room ? room.name : `${slot.code} ${slot.label}`;
  roomForm.elements.room_type.value = room ? room.room_type : slot.default_type;
  roomForm.elements.capacity.value = room?.capacity ?? "";
  roomForm.elements.manager_unit.value = room ? room.manager_unit : "管理學院辦公室";
  roomForm.elements.equipment.value = room?.equipment ?? "";
  roomForm.elements.description.value = room?.description ?? "";
  roomForm.elements.panorama_url.value = room?.panorama_url ?? "";

  roomDialog.showModal();
}

$("#btn-create-selected-slot").addEventListener("click", () => {
  const found = findSlotByCode(selectedSlotCode);
  if (found) openRoomForm(found.floor, found.slot, null);
});

$("#btn-edit-room").addEventListener("click", () => {
  const found = findSlotByCode(selectedSlotCode);
  if (!found) return;
  const room = getRoomForSlot(found.slot);
  if (room) openRoomForm(found.floor, found.slot, room);
});

$("#btn-cancel-room").addEventListener("click", () => roomDialog.close());

panoFileInput.addEventListener("change", async () => {
  const file = panoFileInput.files?.[0];
  if (!file) return;
  roomFormStatus.textContent = "上傳 360° 全景圖中…";
  roomFormStatus.classList.remove("error");
  try {
    const res = await apiRequest("/rooms/upload-panorama", {
      method: "POST",
      headers: { "Content-Type": file.type || "image/jpeg" },
      body: file,
    });
    roomForm.elements.panorama_url.value = res.panorama_url;
    roomFormStatus.textContent = "全景圖上傳成功！記得點擊「儲存」套用到此空間。";
  } catch (err) {
    roomFormStatus.textContent = "上傳失敗：" + err.message;
    roomFormStatus.classList.add("error");
  }
});

photosFileInput.addEventListener("change", async () => {
  const files = Array.from(photosFileInput.files || []);
  photosFileInput.value = "";
  if (!files.length) return;

  const remaining = MAX_PHOTOS - formPhotos.length;
  if (remaining <= 0) {
    roomFormStatus.textContent = `一般照片最多只能上傳 ${MAX_PHOTOS} 張，請先移除既有照片。`;
    roomFormStatus.classList.add("error");
    return;
  }

  const toUpload = files.slice(0, remaining);
  const skipped = files.length - toUpload.length;
  roomFormStatus.textContent = `上傳一般照片中（0 / ${toUpload.length}）…`;
  roomFormStatus.classList.remove("error");
  $("#btn-save-room").disabled = true;

  let uploaded = 0;
  try {
    for (const file of toUpload) {
      const res = await apiRequest("/rooms/upload-photo", {
        method: "POST",
        headers: { "Content-Type": file.type || "image/jpeg" },
        body: file,
      });
      formPhotos.push(res.photo_url);
      uploaded++;
      renderFormPhotos();
      roomFormStatus.textContent = `上傳一般照片中（${uploaded} / ${toUpload.length}）…`;
    }
    roomFormStatus.textContent = skipped > 0
      ? `已上傳 ${uploaded} 張照片（達上限 ${MAX_PHOTOS} 張，略過其餘 ${skipped} 張）。記得點擊「儲存」。`
      : `已成功上傳 ${uploaded} 張一般照片！記得點擊「儲存」套用到此空間。`;
  } catch (err) {
    roomFormStatus.textContent = "部分照片上傳失敗：" + err.message;
    roomFormStatus.classList.add("error");
  } finally {
    $("#btn-save-room").disabled = false;
  }
});

roomForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  roomFormStatus.textContent = "儲存中…";
  roomFormStatus.classList.remove("error");
  $("#btn-save-room").disabled = true;

  const f = roomForm.elements;
  const payload = {
    code: f.code.value.trim(),
    floor: f.floor.value.trim(),
    name: f.name.value.trim(),
    room_type: f.room_type.value.trim(),
    capacity: f.capacity.value ? Number(f.capacity.value) : null,
    manager_unit: f.manager_unit.value.trim(),
    equipment: f.equipment.value.trim(),
    description: f.description.value.trim(),
    panorama_url: f.panorama_url.value.trim() || null,
    photo_urls: [...formPhotos],
  };

  try {
    const saved = editingRoomId === null
      ? await apiRequest("/rooms", { method: "POST", body: JSON.stringify(payload) })
      : await apiRequest(`/rooms/${editingRoomId}`, { method: "PATCH", body: JSON.stringify(payload) });
    selectedSlotCode = normalizeCode(saved.code);
    roomDialog.close();
    await loadData();
  } catch (err) {
    roomFormStatus.textContent = err.message;
    roomFormStatus.classList.add("error");
  } finally {
    $("#btn-save-room").disabled = false;
  }
});

$("#btn-delete-room").addEventListener("click", async () => {
  const found = findSlotByCode(selectedSlotCode);
  if (!found) return;
  const room = getRoomForSlot(found.slot);
  if (!room) return;
  if (!window.confirm(`確定要清空「${room.name}」的資料嗎？（清空後地圖上的此空間會回到「無資料」狀態）`)) return;
  try {
    await apiRequest(`/rooms/${room.id}`, { method: "DELETE" });
    await loadData();
  } catch (err) {
    window.alert("清空失敗：" + err.message);
  }
});

// Topbar module switcher dropdown with Material 3 Expressive Spring physics
// (stiffness + damping + velocity-preserving interruption & retargeting)
const moduleSwitcher = $("#module-switcher");
const btnModuleMenu = $("#btn-module-menu");
const moduleMenu = $("#module-menu");
const moduleChevron = btnModuleMenu.querySelector(".module-chevron");
const moduleMenuItems = Array.from(moduleMenu.querySelectorAll("a"));

function createSpring({ stiffness = 420, dampingRatio = 0.65, value = 0, precision = 0.001 } = {}) {
  const damping = 2 * dampingRatio * Math.sqrt(stiffness);
  return { value, target: value, velocity: 0, stiffness, damping, precision };
}

function stepSpring(s, dt) {
  let rem = Math.min(dt, 0.05);
  while (rem > 0) {
    const h = Math.min(rem, 0.008);
    const force = -s.stiffness * (s.value - s.target) - s.damping * s.velocity;
    s.velocity += force * h;
    s.value += s.velocity * h;
    rem -= h;
  }
  const done = Math.abs(s.value - s.target) < s.precision && Math.abs(s.velocity) < s.precision * 10;
  if (done) {
    s.value = s.target;
    s.velocity = 0;
  }
  return !done;
}

const reducedMotionQuery = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
const menuSpatialSpring = createSpring({ stiffness: 420, dampingRatio: 0.64, value: 0 });
const menuEffectsSpring = createSpring({ stiffness: 900, dampingRatio: 1.0, value: 0 });
const chevronSpring = createSpring({ stiffness: 520, dampingRatio: 0.56, value: 0 });
const triggerScaleSpring = createSpring({ stiffness: 720, dampingRatio: 0.55, value: 1 });
const itemSprings = moduleMenuItems.map((_, idx) => ({
  spring: createSpring({ stiffness: 380, dampingRatio: 0.66, value: 0 }),
  delayMs: idx * 38,
  pendingTarget: 0,
  activatedAt: 0,
}));

let moduleMenuOpen = false;
let moduleSpringRaf = 0;
let moduleSpringLastTs = 0;

function renderModuleSpringFrame() {
  const p = menuSpatialSpring.value;
  const op = Math.max(0, Math.min(1, menuEffectsSpring.value));
  const visible = moduleMenuOpen || op > 0.01;

  moduleMenu.style.visibility = visible ? "visible" : "hidden";
  moduleMenu.style.opacity = op.toFixed(3);
  const ty = (1 - p) * -14;
  const sx = 0.92 + 0.08 * p;
  const sy = 0.82 + 0.18 * p;
  moduleMenu.style.transform = `translateY(${ty.toFixed(2)}px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;

  if (moduleChevron) {
    const deg = chevronSpring.value * 180;
    moduleChevron.style.transform = `rotate(${deg.toFixed(2)}deg)`;
  }

  btnModuleMenu.style.transform = Math.abs(triggerScaleSpring.value - 1) > 0.0005
    ? `scale(${triggerScaleSpring.value.toFixed(4)})`
    : "";

  moduleMenuItems.forEach((item, idx) => {
    const ip = itemSprings[idx].spring.value;
    const itemTy = (1 - ip) * -8;
    const itemScale = 0.96 + 0.04 * ip;
    item.style.transform = `translateY(${itemTy.toFixed(2)}px) scale(${itemScale.toFixed(4)})`;
    item.style.opacity = Math.max(0, Math.min(1, ip * 1.15)).toFixed(3);
  });
}

function runModuleSprings(now) {
  const dt = moduleSpringLastTs ? (now - moduleSpringLastTs) / 1000 : 1 / 60;
  moduleSpringLastTs = now;

  let active = false;
  active = stepSpring(menuSpatialSpring, dt) || active;
  active = stepSpring(menuEffectsSpring, dt) || active;
  active = stepSpring(chevronSpring, dt) || active;
  active = stepSpring(triggerScaleSpring, dt) || active;

  for (const entry of itemSprings) {
    if (now >= entry.activatedAt) {
      entry.spring.target = entry.pendingTarget;
    } else {
      active = true;
    }
    active = stepSpring(entry.spring, dt) || active;
  }

  renderModuleSpringFrame();

  if (active) {
    moduleSpringRaf = requestAnimationFrame(runModuleSprings);
  } else {
    moduleSpringRaf = 0;
    moduleSpringLastTs = 0;
  }
}

function kickModuleSprings() {
  if (reducedMotionQuery?.matches) {
    menuSpatialSpring.value = menuSpatialSpring.target;
    menuSpatialSpring.velocity = 0;
    menuEffectsSpring.value = menuEffectsSpring.target;
    menuEffectsSpring.velocity = 0;
    chevronSpring.value = chevronSpring.target;
    chevronSpring.velocity = 0;
    triggerScaleSpring.value = triggerScaleSpring.target;
    triggerScaleSpring.velocity = 0;
    for (const entry of itemSprings) {
      entry.spring.target = entry.pendingTarget;
      entry.spring.value = entry.pendingTarget;
      entry.spring.velocity = 0;
    }
    renderModuleSpringFrame();
    return;
  }
  if (!moduleSpringRaf) {
    moduleSpringLastTs = 0;
    moduleSpringRaf = requestAnimationFrame(runModuleSprings);
  }
}

function setModuleMenuOpen(open) {
  moduleMenuOpen = open;
  moduleSwitcher.classList.toggle("is-open", open);
  btnModuleMenu.setAttribute("aria-expanded", String(open));

  const target = open ? 1 : 0;
  menuSpatialSpring.target = target;
  menuEffectsSpring.target = target;
  chevronSpring.target = target;

  const now = performance.now();
  itemSprings.forEach((entry, idx) => {
    entry.pendingTarget = target;
    // Stagger only when opening; collapse together cleanly on close
    entry.activatedAt = open ? now + entry.delayMs : now;
    if (!open) entry.spring.target = 0;
    else if (idx === 0) entry.spring.target = 1;
  });

  kickModuleSprings();
}

btnModuleMenu.addEventListener("pointerdown", () => {
  triggerScaleSpring.target = 0.96;
  kickModuleSprings();
});
window.addEventListener("pointerup", () => {
  if (triggerScaleSpring.target !== 1) {
    triggerScaleSpring.target = 1;
    kickModuleSprings();
  }
});
btnModuleMenu.addEventListener("pointercancel", () => {
  triggerScaleSpring.target = 1;
  kickModuleSprings();
});

btnModuleMenu.addEventListener("click", (e) => {
  e.stopPropagation();
  setModuleMenuOpen(!moduleMenuOpen);
});

document.addEventListener("click", (e) => {
  if (!moduleSwitcher.contains(e.target) && moduleMenuOpen) setModuleMenuOpen(false);
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && moduleMenuOpen) {
    setModuleMenuOpen(false);
  }
});

// Topbar room quick search & jump-to-room
const roomSearchBox = $("#room-search");
const roomSearchInput = $("#room-search-input");
const roomSearchResults = $("#room-search-results");
const btnSearchClear = $("#btn-search-clear");
let searchMatches = [];
let searchActiveIdx = -1;
let searchCompleted = false;

function scoreSearchEntry(floor, slot, room, rawQuery) {
  const q = rawQuery.trim().toLowerCase();
  const qNoPrefix = q.replace(/^管/, "");
  const code = slot.code.toLowerCase();
  const displayName = (room ? room.name : `${slot.code} ${slot.label}`).toLowerCase();
  const label = slot.label.toLowerCase();
  const roomType = (room ? room.room_type : slot.default_type).toLowerCase();
  const equip = (room?.equipment || "").toLowerCase();
  const floorLower = floor.toLowerCase();

  if (code === q || code === qNoPrefix) return 100;
  if (displayName === q) return 95;
  if (code.startsWith(qNoPrefix) && qNoPrefix.length > 0) return 85;
  if (displayName.startsWith(q) || label.startsWith(q)) return 75;
  if (code.includes(qNoPrefix) && qNoPrefix.length > 0) return 65;
  if (displayName.includes(q) || label.includes(q)) return 55;
  if (`${floorLower} ${displayName}`.includes(q)) return 45;
  if (roomType.includes(q)) return 35;
  if (equip.includes(q)) return 25;
  return 0;
}

function findRoomSuggestions(query) {
  const q = query.trim();
  if (!q) return [];
  const results = [];
  for (const fm of floorMaps) {
    for (const slot of fm.slots) {
      const room = getRoomForSlot(slot);
      const score = scoreSearchEntry(fm.floor, slot, room, q);
      if (score > 0) {
        results.push({ floor: fm.floor, slot, room, score });
      }
    }
  }
  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (Boolean(b.room) !== Boolean(a.room)) return b.room ? 1 : -1;
    return a.slot.code.localeCompare(b.slot.code, "zh-Hant", { numeric: true });
  });
  return results.slice(0, 8);
}

function closeSearchDropdown() {
  roomSearchResults.hidden = true;
  searchActiveIdx = -1;
}

function renderSearchDropdown() {
  const q = roomSearchInput.value.trim();
  btnSearchClear.hidden = !q;
  if (!q) {
    searchMatches = [];
    closeSearchDropdown();
    return;
  }

  searchMatches = findRoomSuggestions(q);
  searchActiveIdx = searchMatches.length ? 0 : -1;
  roomSearchResults.replaceChildren();

  if (!searchMatches.length) {
    const empty = document.createElement("div");
    empty.className = "search-empty";
    empty.textContent = "無該教室";
    roomSearchResults.append(empty);
    roomSearchResults.hidden = false;
    return;
  }

  searchMatches.forEach(({ floor, slot, room }, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.role = "option";
    btn.className = "search-item" + (idx === searchActiveIdx ? " is-active" : "");

    const main = document.createElement("div");
    main.className = "search-item-main";
    const floorTag = document.createElement("span");
    floorTag.className = "search-floor";
    floorTag.textContent = floor;
    const nameEl = document.createElement("span");
    nameEl.className = "search-name";
    nameEl.textContent = room ? room.name : `${slot.code} ${slot.label}`;
    main.append(floorTag, nameEl);

    const meta = document.createElement("div");
    meta.className = "search-meta";
    if (room) {
      const b = document.createElement("span");
      b.className = "badge";
      b.textContent = "有資料";
      meta.append(b);
      if (room.panorama_url) {
        const p = document.createElement("span");
        p.className = "badge pano";
        p.textContent = "360°";
        meta.append(p);
      }
    } else {
      const b = document.createElement("span");
      b.className = "badge empty";
      b.textContent = "無資料";
      meta.append(b);
    }

    btn.append(main, meta);
    btn.addEventListener("click", () => selectSearchedRoom(floor, slot, room));
    roomSearchResults.append(btn);
  });

  roomSearchResults.hidden = false;
}

function updateSearchHighlight() {
  const items = roomSearchResults.querySelectorAll(".search-item");
  items.forEach((el, idx) => {
    el.classList.toggle("is-active", idx === searchActiveIdx);
    if (idx === searchActiveIdx) el.scrollIntoView({ block: "nearest" });
  });
}

function selectSearchedRoom(floor, slot, room) {
  roomSearchInput.value = room ? room.name : `${slot.code} ${slot.label}`;
  btnSearchClear.hidden = false;
  searchCompleted = true;
  closeSearchDropdown();
  roomSearchInput.blur();

  if (mapMode === "3d") {
    if (!(viewer3dState.viewMode === "stack" && viewer3dState.stackShowAll) && floor !== activeFloor) {
      setActiveFloor(floor, false);
    }
    selectedSlotCode = slot.code;
    renderAll();
    if (mapViewport.getBoundingClientRect().top < 64) {
      mapViewport.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    viewer3d?.setSelectedSlot(slot.code, { focusCamera: true });
    return;
  }

  if (floor !== activeFloor) {
    setActiveFloor(floor, false);
  }
  selectedSlotCode = slot.code;
  // Open (or update) right detail panel first so mapViewport settles at its final 2-column aspect ratio
  renderAll();
  if (mapViewport.getBoundingClientRect().top < 64) {
    mapViewport.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  // Then smoothly zoom and center the floor map onto the matched room
  animateFocusOnSlot(slot);
}

roomSearchInput.addEventListener("input", () => {
  searchCompleted = false;
  renderSearchDropdown();
});
roomSearchInput.addEventListener("focus", () => {
  if (searchCompleted) {
    searchCompleted = false;
    roomSearchInput.value = "";
    btnSearchClear.hidden = true;
    searchMatches = [];
    closeSearchDropdown();
    return;
  }
  if (roomSearchInput.value.trim()) renderSearchDropdown();
});

roomSearchInput.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") {
    if (!searchMatches.length) return;
    e.preventDefault();
    searchActiveIdx = (searchActiveIdx + 1) % searchMatches.length;
    updateSearchHighlight();
  } else if (e.key === "ArrowUp") {
    if (!searchMatches.length) return;
    e.preventDefault();
    searchActiveIdx = (searchActiveIdx - 1 + searchMatches.length) % searchMatches.length;
    updateSearchHighlight();
  } else if (e.key === "Enter") {
    e.preventDefault();
    if (!roomSearchInput.value.trim()) return;
    if (roomSearchResults.hidden) renderSearchDropdown();
    if (searchMatches.length) {
      const target = searchMatches[Math.max(0, searchActiveIdx)];
      selectSearchedRoom(target.floor, target.slot, target.room);
    }
  } else if (e.key === "Escape") {
    closeSearchDropdown();
    roomSearchInput.blur();
  }
});

btnSearchClear.addEventListener("click", () => {
  roomSearchInput.value = "";
  btnSearchClear.hidden = true;
  closeSearchDropdown();
  roomSearchInput.focus();
});

document.addEventListener("click", (e) => {
  if (!roomSearchBox.contains(e.target)) closeSearchDropdown();
});

// Light / Dark theme toggle
const THEME_KEY = "se1151_theme";
const btnThemeToggle = $("#btn-theme-toggle");

function getCurrentTheme() {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function applyTheme(theme, persist = false) {
  const normalized = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = normalized;
  if (persist) {
    try { localStorage.setItem(THEME_KEY, normalized); } catch {}
  }
  if (btnThemeToggle) {
    const isDark = normalized === "dark";
    const label = isDark ? "切換至淺色模式" : "切換至深色模式";
    btnThemeToggle.setAttribute("aria-label", label);
    btnThemeToggle.setAttribute("title", label);
    btnThemeToggle.setAttribute("aria-pressed", String(isDark));
  }
  viewer3d?.setTheme(normalized);
}

// 2D / 3D Floor Map Mode Toggle (lazy-loads Three.js only when user enters 3D)
function sync3DToolbarUI() {
  if (btn3DSingle) btn3DSingle.classList.toggle("active", viewer3dState.viewMode === "single");
  if (btn3DStack) btn3DStack.classList.toggle("active", viewer3dState.viewMode === "stack");
  if (btn3DShadows) {
    btn3DShadows.textContent = viewer3dState.shadowsEnabled ? "光影：開" : "光影：關";
    btn3DShadows.classList.toggle("active", viewer3dState.shadowsEnabled);
    btn3DShadows.setAttribute("aria-pressed", String(viewer3dState.shadowsEnabled));
  }
}

async function ensure3DViewer() {
  if (viewer3d) return viewer3d;
  if (!floorMaps.length) return null;
  const mod = await import("/spaces/spaces3d.js?v=8");
  viewer3d = mod.createFloorMap3DViewer({
    stageEl: map3DStage,
    tooltipEl: map3DTooltip,
    floorMaps,
    initialFloor: activeFloor,
    getRoomForSlot,
    getTheme: getCurrentTheme,
    onRoomClick(floor, slot) {
      if (!(viewer3dState.viewMode === "stack" && viewer3dState.stackShowAll) && floor !== activeFloor) {
        activeFloor = floor;
      }
      handleSlotClick(floor, slot);
    },
    onEmptyDblClick() {
      if (selectedSlotCode) {
        closeDetailPanel({ recenter3D: false });
      }
    },
    onStateChange(next) {
      viewer3dState = {
        viewMode: next.viewMode,
        stackShowAll: next.stackShowAll,
        shadowsEnabled: next.shadowsEnabled,
      };
      if (next.activeFloor && !next.stackShowAll) {
        activeFloor = next.activeFloor;
      }
      sync3DToolbarUI();
      syncFloorTabsUI();
      if (mapMode === "3d") {
        if (next.viewMode === "stack" && next.stackShowAll) {
          renderAllFloorsHeader();
        } else {
          const fm = getFloorMap(activeFloor);
          if (fm) {
            renderFloorHeading(fm);
            let filled = 0;
            for (const s of fm.slots) if (getRoomForSlot(s)) filled++;
            mapCount.textContent = `${fm.floor} 共 ${fm.slots.length} 間固定空間｜有資料 ${filled} 間・無資料 ${fm.slots.length - filled} 間`;
          }
        }
      }
    },
  });
  return viewer3d;
}

async function setMapMode(nextMode) {
  if (nextMode === mapMode || viewer3dLoading) return;
  if (nextMode === "3d") {
    viewer3dLoading = true;
    btnToggle3D.disabled = true;
    btnToggle3DLabel.textContent = "載入…";
    try {
      clearZoomInlineSize();
      mapBody.classList.add("is-3d");
      floorSvg.setAttribute("hidden", "");
      map3DStage.hidden = false;
      map3DToolbar.hidden = false;
      if (zoomToolbar) zoomToolbar.hidden = true;

      const v = await ensure3DViewer();
      if (!v) throw new Error("樓層資料尚未載入");

      mapMode = "3d";
      btnToggle3D.setAttribute("aria-pressed", "true");
      btnToggle3D.setAttribute("title", "切換回 2D 平面圖");
      btnToggle3DLabel.textContent = "2D";
      iconToggle3D?.setAttribute("hidden", "");
      iconToggle2D?.removeAttribute("hidden");

      const focused = selectedSlotCode ? findSlotByCode(selectedSlotCode) : null;
      const keepFocus = Boolean(focused && focused.floor === activeFloor);
      v.setTheme(getCurrentTheme());
      v.refreshData();
      v.enterFrom2D(activeFloor, {
        focusSlotCode: keepFocus ? focused.slot.code : null,
        selectedSlotCode: selectedSlotCode || null,
      });
      sync3DToolbarUI();
      syncFloorTabsUI();
    } catch (err) {
      mapMode = "2d";
      mapBody.classList.remove("is-3d");
      floorSvg.removeAttribute("hidden");
      map3DStage.hidden = true;
      map3DToolbar.hidden = true;
      if (zoomToolbar) zoomToolbar.hidden = false;
      btnToggle3DLabel.textContent = "3D";
      iconToggle3D?.removeAttribute("hidden");
      iconToggle2D?.setAttribute("hidden", "");
      window.alert("3D 平面圖載入失敗（請確認網路可連線至 CDN）：" + err.message);
    } finally {
      viewer3dLoading = false;
      btnToggle3D.disabled = false;
    }
    return;
  }

  // Switch back to 2D
  mapMode = "2d";
  viewer3d?.setActive(false);
  mapBody.classList.remove("is-3d");
  map3DStage.hidden = true;
  map3DToolbar.hidden = true;
  floorSvg.removeAttribute("hidden");
  if (zoomToolbar) zoomToolbar.hidden = false;

  btnToggle3D.setAttribute("aria-pressed", "false");
  btnToggle3D.setAttribute("title", "切換至 3D 立體平面圖");
  btnToggle3DLabel.textContent = "3D";
  iconToggle3D?.removeAttribute("hidden");
  iconToggle2D?.setAttribute("hidden", "");

  const wasStackAll = viewer3dState.viewMode === "stack" && viewer3dState.stackShowAll;
  const focused = selectedSlotCode ? findSlotByCode(selectedSlotCode) : null;
  const keepFocus = Boolean(focused && (focused.floor === activeFloor || wasStackAll));
  if (keepFocus) {
    activeFloor = focused.floor;
  }
  syncFloorTabsUI();
  renderFloorPlan();
  if (keepFocus) {
    focusOnSlotImmediate(focused.slot);
  } else {
    zoomScale = 1;
    resyncViewBoxForResize();
  }
}

if (btnToggle3D) {
  btnToggle3D.addEventListener("click", (e) => {
    e.stopPropagation();
    setMapMode(mapMode === "3d" ? "2d" : "3d");
  });
}
if (btn3DSingle) btn3DSingle.addEventListener("click", () => viewer3d?.setViewMode("single"));
if (btn3DStack) btn3DStack.addEventListener("click", () => viewer3d?.setViewMode("stack"));
if (btn3DIso) btn3DIso.addEventListener("click", () => viewer3d?.setPresetView("iso"));
if (btn3DTop) btn3DTop.addEventListener("click", () => viewer3d?.setPresetView("top"));
if (btn3DFront) btn3DFront.addEventListener("click", () => viewer3d?.setPresetView("front"));
if (btn3DShadows) btn3DShadows.addEventListener("click", () => viewer3d?.setShadowsEnabled(!viewer3dState.shadowsEnabled));

if (btnThemeToggle) {
  btnThemeToggle.addEventListener("click", () => {
    applyTheme(getCurrentTheme() === "dark" ? "light" : "dark", true);
  });
}

if (window.matchMedia) {
  const darkMedia = window.matchMedia("(prefers-color-scheme: dark)");
  darkMedia.addEventListener("change", (e) => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === "dark" || saved === "light") return;
    } catch {}
    applyTheme(e.matches ? "dark" : "light", false);
  });
}

// System usage guide onboarding modal
const GUIDE_HIDE_KEY = "se1151_hide_guide";
const guideDialog = $("#guide-dialog");
const btnCloseGuide = $("#btn-close-guide");
const btnOpenGuide = $("#btn-open-guide");
const btnGuidePrev = $("#btn-guide-prev");
const btnGuideNext = $("#btn-guide-next");
const guideDontShow = $("#guide-dont-show");
const guideStepCounter = $("#guide-step-counter");
const guideSlides = Array.from(document.querySelectorAll("#guide-dialog .guide-slide"));
const guideDots = Array.from(document.querySelectorAll("#guide-dots .guide-dot"));
let guideSlideIndex = 0;

function isGuideHidden() {
  try {
    return localStorage.getItem(GUIDE_HIDE_KEY) === "1";
  } catch {
    return false;
  }
}

function setGuideHidden(hidden) {
  try {
    if (hidden) localStorage.setItem(GUIDE_HIDE_KEY, "1");
    else localStorage.removeItem(GUIDE_HIDE_KEY);
  } catch {}
}

function showGuideSlide(index) {
  if (!guideSlides.length) return;
  const clamped = Math.max(0, Math.min(guideSlides.length - 1, index));
  guideSlideIndex = clamped;
  guideSlides.forEach((slide, i) => {
    const active = i === clamped;
    slide.hidden = !active;
    slide.classList.toggle("is-active", active);
  });
  guideDots.forEach((dot, i) => {
    const active = i === clamped;
    dot.classList.toggle("active", active);
    dot.setAttribute("aria-selected", String(active));
  });
  if (btnGuidePrev) btnGuidePrev.disabled = clamped === 0;
  if (btnGuideNext) btnGuideNext.disabled = clamped === guideSlides.length - 1;
  if (guideStepCounter) guideStepCounter.textContent = `${clamped + 1} / ${guideSlides.length}`;
}

function openGuideDialog(startIndex = 0) {
  if (!guideDialog || guideDialog.open) return;
  if (guideDontShow) guideDontShow.checked = isGuideHidden();
  showGuideSlide(startIndex);
  guideDialog.showModal();
}

function closeGuideDialog() {
  if (!guideDialog?.open) return;
  if (guideDontShow) setGuideHidden(guideDontShow.checked);
  guideSlides.forEach((slide) => slide.classList.remove("is-active"));
  guideDialog.close();
}

if (btnCloseGuide) btnCloseGuide.addEventListener("click", closeGuideDialog);
if (btnOpenGuide) btnOpenGuide.addEventListener("click", () => openGuideDialog(0));
if (btnGuidePrev) btnGuidePrev.addEventListener("click", () => showGuideSlide(guideSlideIndex - 1));
if (btnGuideNext) btnGuideNext.addEventListener("click", () => showGuideSlide(guideSlideIndex + 1));
guideDots.forEach((dot) => {
  dot.addEventListener("click", () => showGuideSlide(Number(dot.dataset.slide) || 0));
});
if (guideDontShow) {
  guideDontShow.addEventListener("change", () => setGuideHidden(guideDontShow.checked));
}
if (guideDialog) {
  guideDialog.addEventListener("click", (e) => {
    if (e.target === guideDialog) closeGuideDialog();
  });
  guideDialog.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      showGuideSlide(guideSlideIndex - 1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      showGuideSlide(guideSlideIndex + 1);
    }
  });
}

// Init
window.addEventListener("DOMContentLoaded", async () => {
  applyTheme(getCurrentTheme(), false);
  await checkSession();
  await loadData();
  if (!isGuideHidden() && !loginDialog.open && !roomDialog.open) {
    openGuideDialog(0);
  }
});
