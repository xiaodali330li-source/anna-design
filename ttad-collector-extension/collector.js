// src/messages.ts
var FIND_IMAGE_REQUEST = "ttad-collector-find-image";
var AREA_CAPTURE_BEGIN = "ttad-collector-area-capture-begin";
var FULL_PAGE_BEGIN = "ttad-collector-full-page-begin";
var SHOW_DISCONNECTED_DIALOG = "ttad-collector-show-disconnected-dialog";
var SHOW_TOAST = "ttad-collector-show-toast";
var CAPTURE_VIEWPORT = "ttad-collector-capture-viewport";
var IMPORT_DATA_URL = "ttad-collector-import-data-url";
var COLLECT_SOURCE = "ttad-collector-collect-source";
var LIST_INSPIRATION_BOARDS = "ttad-collector-list-inspiration-boards";
var DRAG_ENABLED_KEY = "dragEnabled";
var HOVER_ENABLED_KEY = "hoverEnabled";
var LAUNCH_DESKTOP_URL = "taoart://open";
function hasType(message, type) {
  return typeof message === "object" && message !== null && message.type === type;
}
function isFindImageRequest(message) {
  return hasType(message, FIND_IMAGE_REQUEST);
}
function isAreaCaptureBegin(message) {
  return hasType(message, AREA_CAPTURE_BEGIN);
}
function isFullPageBegin(message) {
  return hasType(message, FULL_PAGE_BEGIN);
}
function isShowDisconnectedDialog(message) {
  return hasType(message, SHOW_DISCONNECTED_DIALOG) && typeof message.paired === "boolean" && typeof message.targetName === "string" && typeof message.launchable === "boolean";
}
function isShowToast(message) {
  return hasType(message, SHOW_TOAST) && typeof message.ok === "boolean" && typeof message.message === "string";
}

// src/content-host.ts
function parseBoardsList(value) {
  if (typeof value !== "object" || value === null) {
    return { ok: false, message: "\u753B\u677F\u5217\u8868\u8BFB\u53D6\u5931\u8D25" };
  }
  const record = value;
  if (record.ok === false && typeof record.message === "string") {
    return { ok: false, message: record.message };
  }
  if (record.ok === true && typeof record.defaultBoardId === "string" && Array.isArray(record.boards) && record.boards.every(
    (board) => typeof board === "object" && board !== null && typeof board.id === "string" && typeof board.name === "string"
  )) {
    return {
      ok: true,
      defaultBoardId: record.defaultBoardId,
      boards: record.boards.map((board) => {
        const entry = board;
        return { id: entry.id, name: entry.name };
      })
    };
  }
  return { ok: false, message: "\u753B\u677F\u5217\u8868\u683C\u5F0F\u4E0D\u6B63\u786E" };
}
var chromeHost = {
  // Chrome 悬停只留一枚收藏按钮；对话目的地仍走右键、拖拽和截图。内置浏览器另配双图标。
  sendMessage: (message) => chrome.runtime.sendMessage(message),
  listInspirationBoards: async () => parseBoardsList(await chrome.runtime.sendMessage({ type: LIST_INSPIRATION_BOARDS })),
  readSettings: (keys) => chrome.storage.local.get(keys),
  subscribeSettings(listener) {
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }
};
var host = chromeHost;
function contentCollectionDestinations() {
  return host.collectionDestinations;
}
function sendContentMessage(message) {
  return host.sendMessage(message);
}
function listContentInspirationBoards() {
  return host.listInspirationBoards?.() ?? Promise.resolve(null);
}
function readContentSettings(keys) {
  return host.readSettings(keys);
}
function subscribeContentSettings(listener) {
  return host.subscribeSettings(listener);
}
function usesWorkspaceSuccessFeedback() {
  return host.workspaceSuccessFeedback === true;
}

// src/screenshot-geometry.ts
var MAX_CANVAS_DIMENSION = 16384;
function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}
function cropRectToDevice(rect, devicePixelRatio, imageWidth, imageHeight) {
  const dpr = devicePixelRatio > 0 ? devicePixelRatio : 1;
  const x = clamp(Math.round(rect.x * dpr), 0, imageWidth);
  const y = clamp(Math.round(rect.y * dpr), 0, imageHeight);
  const right = clamp(Math.round((rect.x + rect.width) * dpr), 0, imageWidth);
  const bottom = clamp(Math.round((rect.y + rect.height) * dpr), 0, imageHeight);
  if (right - x < 1 || bottom - y < 1) return null;
  return { x, y, width: right - x, height: bottom - y };
}
function planFullPageCapture(input) {
  const dpr = input.devicePixelRatio > 0 ? input.devicePixelRatio : 1;
  const maxDimension = input.maxCanvasDimension ?? MAX_CANVAS_DIMENSION;
  const scrollHeight = Math.max(0, Math.round(input.scrollHeight));
  const viewportHeight = Math.max(1, Math.round(input.viewportHeight));
  const canvasWidth = Math.max(1, Math.round(input.viewportWidth * dpr));
  const canvasHeight = Math.max(1, Math.round(scrollHeight * dpr));
  if (canvasHeight > maxDimension || scrollHeight > maxDimension) {
    return { status: "too-tall", pageHeight: scrollHeight };
  }
  const slices = [];
  let covered = 0;
  while (covered < scrollHeight) {
    const scrollY = Math.min(covered, Math.max(0, scrollHeight - viewportHeight));
    const usableTop = Math.max(scrollY, covered);
    const usableBottom = Math.min(scrollY + viewportHeight, scrollHeight);
    slices.push({
      scrollY,
      sourceY: Math.round((usableTop - scrollY) * dpr),
      height: Math.round((usableBottom - usableTop) * dpr),
      targetY: Math.round(usableTop * dpr)
    });
    covered = scrollY + viewportHeight;
  }
  return { status: "ok", canvasWidth, canvasHeight, slices };
}
var KIND_LABELS = {
  area: "\u533A\u57DF\u622A\u56FE",
  visible: "\u53EF\u89C6\u8303\u56F4\u622A\u56FE",
  "full-page": "\u6574\u9875\u622A\u56FE"
};
function pad2(value) {
  return String(value).padStart(2, "0");
}
function screenshotFileName(kind, now) {
  const stamp = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
  return `${KIND_LABELS[kind]}-${stamp}.png`;
}

// src/content/ui-root.ts
var MAX_Z_INDEX = "2147483647";
function createShadowHost(id, options) {
  const host2 = document.createElement("div");
  host2.id = id;
  host2.style.position = "fixed";
  host2.style.inset = "0";
  host2.style.zIndex = MAX_Z_INDEX;
  host2.style.pointerEvents = "none";
  let inTopLayer = false;
  if (options?.topLayer) {
    host2.setAttribute("popover", "manual");
    host2.style.width = "100%";
    host2.style.height = "100%";
    host2.style.margin = "0";
    host2.style.padding = "0";
    host2.style.border = "0";
    host2.style.background = "transparent";
    host2.style.overflow = "visible";
  }
  const root = host2.attachShadow({ mode: "open" });
  document.documentElement.append(host2);
  if (options?.topLayer && typeof host2.showPopover === "function") {
    host2.showPopover();
    inTopLayer = true;
  }
  return {
    host: host2,
    root,
    inTopLayer,
    remove() {
      host2.remove();
    }
  };
}

// src/content/dialogs.ts
var activeDialog = null;
var activeToast = null;
var toastTimer;
function launchDesktopApp() {
  const iframe = document.createElement("iframe");
  iframe.style.display = "none";
  iframe.src = LAUNCH_DESKTOP_URL;
  document.documentElement.append(iframe);
  setTimeout(() => iframe.remove(), 2e3);
}
var DIALOG_CSS = `
  .backdrop {
    position: fixed; inset: 0; background: rgba(0, 0, 0, 0.45);
    display: flex; align-items: center; justify-content: center;
    pointer-events: auto;
  }
  .card {
    width: 400px; padding: 28px 28px 22px; border-radius: 14px;
    background: #fff; border: 1px solid rgba(0, 0, 0, 0.06);
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.28);
    font: 13px/1.7 -apple-system, "PingFang SC", sans-serif; color: #18181b;
    -webkit-font-smoothing: antialiased;
  }
  .head { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
  .title { font-size: 16px; font-weight: 600; letter-spacing: 0.01em; }
  .body { margin: 0 0 22px; color: #52525b; }
  .actions { display: flex; justify-content: center; gap: 12px; }
  button {
    min-width: 108px; padding: 8px 20px; border-radius: 8px; cursor: pointer;
    font: inherit; font-weight: 500;
    border: 1px solid #e4e4e7; background: #fff; color: #18181b;
    transition: background 0.15s, border-color 0.15s;
  }
  button:hover { background: #f4f4f5; }
  button.primary { background: #18181b; border-color: #18181b; color: #fff; }
  button.primary:hover { background: #27272a; border-color: #27272a; }
`;
function setText(root, selector, text) {
  const element = root.querySelector(selector);
  if (element) element.textContent = text;
}
function showDisconnectedDialog(paired, targetName, launchable) {
  activeDialog?.remove();
  const ui = createShadowHost("ttad-collector-disconnected-dialog");
  activeDialog = ui;
  const style = document.createElement("style");
  style.textContent = DIALOG_CSS;
  const backdrop = document.createElement("div");
  backdrop.className = "backdrop";
  const title = `\u5C1A\u672A\u6253\u5F00${targetName}`;
  const body = paired ? `\u9700\u8981\u5148\u6253\u5F00${targetName}\u624D\u80FD\u91C7\u96C6\u56FE\u7247\u3002\u82E5\u5DF2\u7ECF\u6253\u5F00\u8FD8\u662F\u4E0D\u884C\uFF0C\u53EF\u80FD\u662F\u4EE3\u7406\u5DE5\u5177\u9020\u6210\u7684\u7F51\u7EDC\u5F02\u5E38\uFF0C\u5EFA\u8BAE\u5173\u6389\u4EE3\u7406\u518D\u8BD5\u3002` : `\u9700\u8981\u5148\u6253\u5F00${targetName}\u624D\u80FD\u91C7\u96C6\u56FE\u7247\u3002\u8BF7\u5148\u5728\u6D4F\u89C8\u5668\u91CC\u6253\u5F00\u5B83\uFF0C\u7136\u540E\u91CD\u8BD5\u3002`;
  backdrop.innerHTML = `
    <div class="card" role="dialog" aria-modal="true">
      <div class="head">
        <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden="true">
          <circle cx="11" cy="11" r="10" fill="#18181b"></circle>
          <rect x="10" y="5.5" width="2" height="7" rx="1" fill="#fff"></rect>
          <circle cx="11" cy="15.5" r="1.2" fill="#fff"></circle>
        </svg>
        <span class="title"></span>
      </div>
      <p class="body"></p>
      <div class="actions">
        <button type="button" data-action="cancel">${launchable ? "\u53D6\u6D88" : "\u77E5\u9053\u4E86"}</button>
        ${launchable ? '<button type="button" class="primary" data-action="launch"></button>' : ""}
      </div>
    </div>`;
  backdrop.querySelector(".card")?.setAttribute("aria-label", title);
  setText(backdrop, ".title", title);
  setText(backdrop, ".body", body);
  if (launchable) setText(backdrop, '[data-action="launch"]', `\u6253\u5F00${targetName}`);
  ui.root.append(style, backdrop);
  const close = () => {
    if (activeDialog === ui) activeDialog = null;
    ui.remove();
  };
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) close();
  });
  backdrop.querySelector('[data-action="cancel"]')?.addEventListener("click", close);
  backdrop.querySelector('[data-action="launch"]')?.addEventListener("click", () => {
    launchDesktopApp();
    close();
  });
}
var TOAST_CSS = `
  .toast {
    position: fixed; top: 20px; left: 50%; transform: translateX(-50%);
    padding: 8px 16px; border-radius: 8px; pointer-events: none;
    background: rgba(24, 24, 27, 0.92); color: #fafafa;
    font: 13px/1.5 -apple-system, "PingFang SC", sans-serif;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25);
  }
  .toast.error { background: rgba(153, 27, 27, 0.94); }
`;
function showToast(message, ok) {
  if (ok && usesWorkspaceSuccessFeedback()) return;
  activeToast?.remove();
  if (toastTimer !== void 0) clearTimeout(toastTimer);
  const ui = createShadowHost("ttad-collector-toast");
  activeToast = ui;
  const style = document.createElement("style");
  style.textContent = TOAST_CSS;
  const toast = document.createElement("div");
  toast.className = ok ? "toast" : "toast error";
  toast.textContent = message;
  ui.root.append(style, toast);
  toastTimer = setTimeout(() => {
    if (activeToast === ui) activeToast = null;
    ui.remove();
  }, 2600);
}

// src/content/raster.ts
function loadImage(dataUrl) {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = dataUrl;
  });
}
async function cropDataUrl(dataUrl, rect, devicePixelRatio) {
  const image = await loadImage(dataUrl);
  if (!image) return null;
  const device = cropRectToDevice(rect, devicePixelRatio, image.naturalWidth, image.naturalHeight);
  if (!device) return null;
  const canvas = document.createElement("canvas");
  canvas.width = device.width;
  canvas.height = device.height;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(
    image,
    device.x,
    device.y,
    device.width,
    device.height,
    0,
    0,
    device.width,
    device.height
  );
  return canvas.toDataURL("image/png");
}

// src/content/area-overlay.ts
var MIN_SELECTION_PX = 4;
var OVERLAY_CSS = `
  /* \u6253\u5F00\u5373\u8986\u76D6\u534A\u900F\u660E\u7070\uFF0C\u660E\u786E\u544A\u77E5\u300C\u5DF2\u8FDB\u5165\u622A\u56FE\u6A21\u5F0F\u300D\uFF1B\u5F00\u59CB\u62D6\u62FD\u540E\u5207\u6362\u4E3A\u7531\u9009\u533A
     \u7684\u53CD\u5411\u9634\u5F71\u8C03\u6697\u9009\u533A\u5916\u533A\u57DF\uFF08clear \u72B6\u6001\uFF09\uFF0C\u9009\u533A\u5185\u6062\u590D\u539F\u4EAE\u5EA6\u3002 */
  .shade {
    position: fixed; inset: 0; cursor: crosshair; pointer-events: auto;
    background: rgba(0, 0, 0, 0.28); transition: background-color 0.15s ease;
  }
  .shade.clear { background: transparent; }
  .line { position: fixed; background: rgba(255, 255, 255, 0.65); pointer-events: none; }
  .line.v { top: 0; bottom: 0; width: 1px; }
  .line.h { left: 0; right: 0; height: 1px; }
  .selection {
    position: fixed; border: 1px solid rgba(255, 255, 255, 0.9);
    box-shadow: 0 0 0 99999px rgba(0, 0, 0, 0.28); pointer-events: none;
  }
  .handle {
    position: absolute; width: 7px; height: 7px; background: #fff;
    border: 1px solid rgba(0, 0, 0, 0.45); border-radius: 1px;
  }
  .toolbar {
    position: fixed; display: flex; gap: 6px; pointer-events: auto;
    font: 12px/1.5 -apple-system, "PingFang SC", sans-serif;
  }
  .toolbar button {
    padding: 5px 14px; border-radius: 6px; border: none; cursor: pointer;
    font: inherit; color: #fff; background: rgba(24, 24, 27, 0.85);
  }
  .toolbar button.save { background: #fff; color: #18181b; }
  [hidden] { display: none !important; }
`;
var HANDLE_POSITIONS = [
  { left: "-4px", top: "-4px" },
  { left: "calc(50% - 4px)", top: "-4px" },
  { right: "-4px", top: "-4px" },
  { left: "-4px", top: "calc(50% - 4px)" },
  { right: "-4px", top: "calc(50% - 4px)" },
  { left: "-4px", bottom: "-4px" },
  { left: "calc(50% - 4px)", bottom: "-4px" },
  { right: "-4px", bottom: "-4px" }
];
function normalizeRect(startX, startY, endX, endY) {
  return {
    x: Math.min(startX, endX),
    y: Math.min(startY, endY),
    width: Math.abs(endX - startX),
    height: Math.abs(endY - startY)
  };
}
async function waitForRepaint() {
  await new Promise((resolve) => setTimeout(resolve, 40));
}
async function captureSelection(rect, signal) {
  const shot = await sendContentMessage({
    type: CAPTURE_VIEWPORT
  });
  if (signal?.aborted) return;
  if (!shot?.ok) {
    showToast(shot && !shot.ok ? shot.message : "\u622A\u56FE\u5931\u8D25\uFF0C\u8BF7\u5237\u65B0\u9875\u9762\u540E\u91CD\u8BD5", false);
    return;
  }
  const cropped = await cropDataUrl(shot.dataUrl, rect, window.devicePixelRatio || 1);
  if (signal?.aborted) return;
  if (!cropped) {
    showToast("\u9009\u533A\u8D85\u51FA\u53EF\u622A\u56FE\u8303\u56F4", false);
    return;
  }
  const result = await sendContentMessage({
    type: IMPORT_DATA_URL,
    dataUrl: cropped,
    name: screenshotFileName("area", /* @__PURE__ */ new Date()),
    destination: "canvas"
  });
  showToast(result?.message ?? "\u91C7\u96C6\u5931\u8D25", result?.ok === true);
}
function startAreaCaptureOverlay(active, signal) {
  active?.remove();
  const ui = createShadowHost("ttad-collector-area-capture");
  const style = document.createElement("style");
  style.textContent = OVERLAY_CSS;
  const shade = document.createElement("div");
  shade.className = "shade";
  const lineV = document.createElement("div");
  lineV.className = "line v";
  const lineH = document.createElement("div");
  lineH.className = "line h";
  const selection = document.createElement("div");
  selection.className = "selection";
  selection.hidden = true;
  for (const position of HANDLE_POSITIONS) {
    const handle = document.createElement("div");
    handle.className = "handle";
    Object.assign(handle.style, position);
    selection.append(handle);
  }
  const toolbar = document.createElement("div");
  toolbar.className = "toolbar";
  toolbar.hidden = true;
  toolbar.innerHTML = `
    <button type="button" class="save">\u4FDD\u5B58</button>
    <button type="button" class="cancel">\u53D6\u6D88</button>`;
  ui.root.append(style, shade, lineV, lineH, selection, toolbar);
  const removeHost = () => ui.remove();
  const teardown = () => {
    window.removeEventListener("keydown", onKeydown, true);
    removeHost();
  };
  const onKeydown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      teardown();
    }
  };
  window.addEventListener("keydown", onKeydown, true);
  let startX = 0;
  let startY = 0;
  let dragging = false;
  let rect = null;
  const renderRect = (next) => {
    selection.hidden = false;
    selection.style.left = `${next.x}px`;
    selection.style.top = `${next.y}px`;
    selection.style.width = `${next.width}px`;
    selection.style.height = `${next.height}px`;
  };
  const showToolbar = (next) => {
    toolbar.hidden = false;
    const left = Math.max(8, Math.min(next.x + next.width - 108, window.innerWidth - 116));
    const below = next.y + next.height + 8;
    const top = below + 32 > window.innerHeight ? Math.max(8, next.y - 40) : below;
    toolbar.style.left = `${left}px`;
    toolbar.style.top = `${top}px`;
  };
  shade.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    dragging = true;
    startX = event.clientX;
    startY = event.clientY;
    rect = null;
    toolbar.hidden = true;
    shade.classList.add("clear");
    renderRect({ x: startX, y: startY, width: 0, height: 0 });
    event.preventDefault();
  });
  shade.addEventListener("mousemove", (event) => {
    lineV.style.left = `${event.clientX}px`;
    lineH.style.top = `${event.clientY}px`;
    if (!dragging) return;
    rect = normalizeRect(startX, startY, event.clientX, event.clientY);
    renderRect(rect);
  });
  shade.addEventListener("mouseup", () => {
    if (!dragging) return;
    dragging = false;
    if (rect && rect.width >= MIN_SELECTION_PX && rect.height >= MIN_SELECTION_PX) {
      showToolbar(rect);
      return;
    }
    rect = null;
    selection.hidden = true;
    shade.classList.remove("clear");
  });
  shade.addEventListener("wheel", (event) => event.preventDefault(), { passive: false });
  shade.addEventListener("contextmenu", (event) => event.preventDefault());
  toolbar.querySelector(".cancel")?.addEventListener("click", teardown);
  toolbar.querySelector(".save")?.addEventListener("click", () => {
    if (!rect) return;
    const selected = rect;
    teardown();
    void waitForRepaint().then(() => captureSelection(selected, signal));
  });
  return { ...ui, remove: teardown };
}

// src/image-lookup.ts
var SRCSET_DESCRIPTOR_PATTERN = /^(\d+(?:\.\d+)?)[wx]$/u;
var MAX_ANCESTOR_STEPS = 4;
function largestSrcsetUrl(srcset) {
  let bestUrl = null;
  let bestValue = -1;
  for (const candidate of srcset.split(",")) {
    const parts = candidate.trim().split(/\s+/u);
    const url = parts[0];
    if (!url) continue;
    const raw = SRCSET_DESCRIPTOR_PATTERN.exec(parts[1] ?? "")?.[1];
    const value = raw !== void 0 ? Number(raw) : 1;
    if (value > bestValue) {
      bestValue = value;
      bestUrl = url;
    }
  }
  return bestUrl;
}
function pickImageUrl(img) {
  const fromSrcset = largestSrcsetUrl(img.srcset);
  if (fromSrcset !== null) return fromSrcset;
  return img.currentSrc || img.src;
}
function firstImageUrlIn(element) {
  const img = element instanceof HTMLImageElement ? element : element.querySelector("img");
  if (!(img instanceof HTMLImageElement)) return null;
  const url = pickImageUrl(img);
  return url.length > 0 ? url : null;
}
function findImageUrlNear(target) {
  let current = target;
  for (let step = 0; step <= MAX_ANCESTOR_STEPS && current !== null; step += 1) {
    const url = firstImageUrlIn(current);
    if (url !== null) return url;
    current = current.parentElement;
  }
  return null;
}

// src/content/collect-action.ts
async function collectSource(srcUrl, destination, boardId) {
  const result = await sendContentMessage({
    type: COLLECT_SOURCE,
    srcUrl,
    ...destination ? { destination } : {},
    ...boardId ? { boardId } : {}
  });
  const ok = result?.ok === true;
  showToast(result?.message ?? "\u91C7\u96C6\u5931\u8D25", ok);
  return ok;
}

// src/content/drop-zone-boards.ts
var DEFAULT_BOARD_NAME = "\u6211\u7684\u753B\u677F";
function resolveDefaultBoardId(boards) {
  return boards.find((board) => board.name === DEFAULT_BOARD_NAME)?.id ?? boards.at(-1)?.id;
}
function classicZoneHtml(label, hint, hintError = false) {
  return `
    <div class="folder" aria-hidden="true">
      <div class="back"></div>
      <div class="photo"></div>
      <div class="front"></div>
    </div>
    <span class="label">${label}</span>
    <span class="hint${hintError ? " error" : ""}">${hint}</span>`;
}
var BOARD_ICON_LINE = `<svg class="icon-line" width="14" height="14" viewBox="0 0 16 15.2896" fill="none" aria-hidden="true"><path d="M2.56836 14.6899H13.4316C14.5187 14.6899 15.4004 13.8082 15.4004 12.7211V5.99846C15.4003 4.91149 14.5186 4.03069 13.4316 4.03069H8.78613C7.54124 4.03069 6.49626 3.26597 5.98047 2.19963C5.51009 1.22717 4.50125 0.566236 3.34277 0.600999C1.82141 0.646671 0.599819 1.98733 0.599609 3.57366V12.7211C0.599609 13.8082 1.48131 14.6899 2.56836 14.6899Z" stroke="currentColor" stroke-width="1.2"/><rect x="3.46631" y="5.29267" width="1.47667" height="2.54978" rx="0.27435" stroke="currentColor" stroke-width="1"/><rect x="6.52368" y="5.29267" width="1.47667" height="2.54978" rx="0.27435" stroke="currentColor" stroke-width="1"/></svg>`;
var BOARD_ICON_FILL = `<svg class="icon-fill" width="14" height="14" viewBox="0 0 16 15.29" aria-hidden="true"><path d="M6.52 1.94C5.95.76 4.73-.04 3.32 0 1.45.06 0 1.7 0 3.57v9.15c0 1.42 1.15 2.57 2.57 2.57h10.86c1.42 0 2.57-1.15 2.57-2.57V6c0-1.42-1.15-2.57-2.57-2.57H8.79c-.99 0-1.84-.6-2.27-1.49Z" fill="currentColor"/><path d="M7.02 7.84h.48c.28 0 .5-.22.5-.5V5.79c0-.27-.22-.5-.5-.5h-.48c-.27 0-.5.23-.5.5v1.55c0 .28.23.5.5.5Z" fill="#fff"/><path d="M3.96 7.84h.49c.27 0 .5-.22.5-.5V5.79c0-.27-.23-.5-.5-.5h-.49c-.27 0-.49.23-.49.5v1.55c0 .28.22.5.49.5Z" fill="#fff"/></svg>`;
function boardsZoneHtml(boards) {
  const rows = boards.map(
    (board) => `<button type="button" class="board-row" data-board-id="${board.id}" data-board-name="${escapeAttr(board.name)}">${BOARD_ICON_LINE}${BOARD_ICON_FILL}<span class="name">${escapeHtml(board.name)}</span></button>`
  ).join("");
  return `
    ${classicZoneHtml("\u62D6\u5230\u753B\u677F\u6536\u85CF", "\u677E\u624B\u52A0\u5165\u6240\u9009\u753B\u677F")}
    <div class="board-scroller">
      <button type="button" class="board-prev" hidden aria-label="\u524D\u9762\u7684\u753B\u677F"><svg class="icon-prev" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M10 3.5 5.5 8 10 12.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      <div class="board-track">${rows}</div>
      <button type="button" class="board-next" hidden aria-label="\u66F4\u591A\u753B\u677F"><svg class="icon-next" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    </div>`;
}
function bindBoardScroller(zoneEl) {
  const track = zoneEl.querySelector(".board-track");
  const prev = zoneEl.querySelector(".board-prev");
  const next = zoneEl.querySelector(".board-next");
  if (!(track instanceof HTMLElement) || !(prev instanceof HTMLButtonElement) || !(next instanceof HTMLButtonElement)) {
    return () => {
    };
  }
  const canScrollRight = () => track.scrollLeft + track.clientWidth < track.scrollWidth - 1;
  const canScrollLeft = () => track.scrollLeft > 0;
  const syncArrows = () => {
    prev.hidden = !canScrollLeft();
    next.hidden = !canScrollRight();
  };
  syncArrows();
  let sliding = 0;
  let step = 0;
  const stop = () => {
    window.clearInterval(sliding);
    sliding = 0;
    step = 0;
  };
  const start = (delta) => {
    if (sliding !== 0 && step === delta) return;
    stop();
    step = delta;
    sliding = window.setInterval(() => {
      track.scrollLeft += step;
      syncArrows();
      if (step > 0 && !canScrollRight() || step < 0 && !canScrollLeft()) stop();
    }, 16);
  };
  const arrowContains = (el, x, y) => {
    const rect = el.getBoundingClientRect();
    return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  };
  const onDragOver = (event) => {
    if (!(event instanceof DragEvent)) return;
    const { clientX, clientY } = event;
    if (!next.hidden && arrowContains(next, clientX, clientY)) {
      start(4);
      return;
    }
    if (!prev.hidden && arrowContains(prev, clientX, clientY)) {
      start(-4);
      return;
    }
    stop();
  };
  prev.addEventListener("mouseenter", () => start(-4));
  prev.addEventListener("mouseleave", stop);
  next.addEventListener("mouseenter", () => start(4));
  next.addEventListener("mouseleave", stop);
  document.addEventListener("dragover", onDragOver, true);
  return () => {
    stop();
    document.removeEventListener("dragover", onDragOver, true);
  };
}
function escapeHtml(value) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
function escapeAttr(value) {
  return escapeHtml(value).replaceAll("'", "&#39;");
}

// src/content/drop-zone.ts
var LEAVE_MS = 220;
var TOP_ASSERT_INTERVAL_MS = 120;
var ZONE_WIDTH = 400;
var ZONE_HEIGHT_ESTIMATE = 260;
var ZONE_HEIGHT_WITH_BOARDS = 360;
var HALO_PADDING = 120;
var VIEWPORT_MARGIN = 16;
var ANCHOR_GAP = 32;
var MAGNET_RANGE_PX = 180;
function zonePositionNear(anchor, heightEstimate = ZONE_HEIGHT_ESTIMATE) {
  let left = anchor.right + ANCHOR_GAP;
  if (left + ZONE_WIDTH > window.innerWidth - VIEWPORT_MARGIN) {
    left = anchor.left - ANCHOR_GAP - ZONE_WIDTH;
  }
  left = Math.min(
    Math.max(left, VIEWPORT_MARGIN),
    Math.max(VIEWPORT_MARGIN, window.innerWidth - VIEWPORT_MARGIN - ZONE_WIDTH)
  );
  const top = (anchor.top + anchor.bottom) / 2 - heightEstimate / 2;
  return {
    left,
    top: Math.min(
      Math.max(top, VIEWPORT_MARGIN),
      Math.max(VIEWPORT_MARGIN, window.innerHeight - VIEWPORT_MARGIN - heightEstimate)
    )
  };
}
var ZONE_CSS = `
  .panel {
    /* left/top \u7531 showZone \u6309\u88AB\u62D6\u56FE\u7247\u4F4D\u7F6E\u8BA1\u7B97\u5E76\u4EE5\u5185\u8054\u6837\u5F0F\u5199\u5165\u3002 */
    position: fixed; left: 0; top: 0;
    pointer-events: none;
    font: 13px/1.5 -apple-system, "PingFang SC", sans-serif;
  }
  /* \u611F\u5E94\u5708\uFF1A\u9762\u677F\u5916\u56F4\u4E00\u5708\u900F\u660E\u70ED\u533A\uFF0C\u62D6\u5230\u9644\u8FD1\u5373\u9AD8\u4EAE\u5E76\u53EF\u677E\u624B\u91C7\u96C6\uFF0C
     \u4E0D\u8981\u6C42\u7CBE\u786E\u8FDB\u5165\u9762\u677F\u5185\u90E8\u3002 */
  .halo {
    padding: 120px; border-radius: 44px; pointer-events: auto;
  }
  .zone {
    box-sizing: border-box; width: 400px; padding: 46px 32px 30px;
    display: flex; flex-direction: column; align-items: center; gap: 12px;
    background: #fff; border: 1.5px dashed #a1a1aa; border-radius: 22px;
    box-shadow: 0 20px 56px rgba(0, 0, 0, 0.22); color: #52525b;
    pointer-events: auto;
    animation: zone-in 0.38s cubic-bezier(0.22, 1.4, 0.36, 1) both;
    transition: border-color 0.18s, background 0.18s, transform 0.18s;
  }
  .zone.boards-mode {
    padding: 20px 16px 16px; align-items: center; gap: 10px;
  }
  .zone.boards-mode .board-scroller { align-self: stretch; }
  .zone.leaving {
    animation: zone-out 0.2s cubic-bezier(0.5, 0, 0.75, 0) both;
  }
  .zone.over {
    border-color: #18181b; border-style: solid; background: #fafafa;
    transform: scale(1.05);
  }
  .zone.boards-mode.over {
    transform: none;
  }
  @keyframes zone-in {
    from { transform: translateY(12px) scale(0.94); opacity: 0; }
    to { transform: none; opacity: 1; }
  }
  @keyframes zone-out {
    from { transform: none; opacity: 1; }
    to { transform: translateY(8px) scale(0.96); opacity: 0; }
  }
  /* \u6587\u4EF6\u5939\uFF1Aback \u4E3A\u80CC\u677F\uFF08\u542B tab\uFF09\uFF0Cphoto \u662F\u5F85\u6536\u85CF\u7684\u56FE\u7247\u5361\u7247\uFF0Cfront \u662F\u524D\u76D6\u3002
     \u60AC\u505C\u65F6\u524D\u76D6\u7ED5\u5E95\u8FB9\u7FFB\u5F00\u3001\u56FE\u7247\u5361\u7247\u6ED1\u5165\u6587\u4EF6\u5939\u3002 */
  .folder { position: relative; width: 128px; height: 98px; margin-bottom: 14px; perspective: 540px; }
  .folder .back {
    position: absolute; left: 0; top: 14px; width: 128px; height: 84px;
    border-radius: 10px 17px 17px 17px; background: #e4e4e7;
    border: 1.5px solid #18181b;
  }
  .folder .back::before {
    content: ""; position: absolute; left: -1.5px; top: -14px;
    width: 46px; height: 14px; border-radius: 8px 10px 0 0;
    background: #e4e4e7; border: 1.5px solid #18181b; border-bottom: none;
  }
  .folder .photo {
    position: absolute; left: 31px; top: 0; width: 66px; height: 50px;
    border-radius: 7px; background: #fff; border: 1.5px solid #18181b;
    animation: photo-float 2.4s ease-in-out infinite;
    transition: transform 0.32s cubic-bezier(0.34, 1.56, 0.64, 1);
  }
  .folder .photo::before {
    content: ""; position: absolute; left: 10px; top: 10px; width: 10px; height: 10px;
    border-radius: 50%; background: #d4d4d8;
  }
  .folder .photo::after {
    content: ""; position: absolute; left: 8px; right: 8px; bottom: 8px; height: 14px;
    background: linear-gradient(135deg, transparent 49%, #e4e4e7 50%);
    border-radius: 2px;
  }
  @keyframes photo-float {
    0%, 100% { transform: translateY(0); }
    50% { transform: translateY(-6px); }
  }
  .folder .front {
    position: absolute; left: -1.5px; top: 26px; width: 128px; height: 72px;
    border-radius: 8px 16px 17px 17px; background: #fff;
    border: 1.5px solid #18181b;
    transform-origin: 50% 100%;
    transition: transform 0.32s cubic-bezier(0.34, 1.56, 0.64, 1);
  }
  /* \u524D\u76D6\u5F00\u5408\u7531\u62D6\u62FD\u8DDD\u79BB\u6E10\u8FDB\u9A71\u52A8\uFF08\u5185\u8054 transform\uFF09\uFF1B\u56FE\u7247\u5361\u7247\u59CB\u7EC8\u4FDD\u6301\u5F85\u673A\u6D6E\u52A8\uFF0C
     \u4E0D\u8DDF\u968F\u6307\u9488\u3002 */
  .label { font-size: 17px; font-weight: 600; color: #18181b; text-align: center; }
  .hint { font-size: 14px; color: #a1a1aa; text-align: center; }
  .hint.error { color: #b91c1c; }
  .board-list {
    display: flex; flex-direction: column; gap: 6px;
    max-height: 240px; overflow-y: auto; margin: 0; padding: 0; list-style: none;
  }
  .board-scroller {
    position: relative; display: flex; align-items: center; min-width: 0; width: 100%;
  }
  .board-track {
    display: flex; gap: 6px; min-width: 0; overflow: hidden; scroll-behavior: auto;
  }
  .board-row {
    box-sizing: border-box; display: inline-flex; align-items: center; gap: 6px;
    flex: none; max-width: 148px; margin: 0; padding: 6px 10px; border-radius: 999px;
    border: 1px solid #e4e4e7; background: #fafafa; color: #18181b;
    font-size: 13px; font-weight: 500; cursor: copy;
  }
  .board-row .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .board-row svg { flex: none; }
  .board-row .icon-fill { display: none; }
  .board-row:hover .icon-line,
  .board-row.over .icon-line { display: none; }
  .board-row:hover .icon-fill,
  .board-row.over .icon-fill { display: block; }
  .board-row.over { border-color: #18181b; background: #f4f4f5; }
  .board-prev,
  .board-next {
    position: absolute; top: 0; bottom: 0; z-index: 1;
    display: flex; align-items: center;
    width: 40px; border: none;
    color: #18181b; cursor: pointer;
  }
  .board-prev {
    left: 0; justify-content: flex-start; padding-left: 2px;
    background: linear-gradient(270deg, rgba(255, 255, 255, 0), #fff 55%);
  }
  .board-next {
    right: 0; justify-content: flex-end; padding-right: 2px;
    background: linear-gradient(90deg, rgba(255, 255, 255, 0), #fff 55%);
  }
  .board-prev svg,
  .board-next svg { display: block; flex: none; }
  .board-prev[hidden],
  .board-next[hidden] { display: none; }
  @media (prefers-reduced-motion: reduce) {
    .zone, .folder .photo { animation: none; }
  }
`;
async function readEnabled() {
  const stored = await readContentSettings([DRAG_ENABLED_KEY]);
  return stored[DRAG_ENABLED_KEY] !== false;
}
async function finishCollect(srcUrl, boardId) {
  await collectSource(srcUrl, "canvas", boardId);
}
function initDragCollect() {
  let enabled = false;
  let pendingUrl = null;
  let zone = null;
  let zoneElement = null;
  let topAssertTimer = null;
  let dragMoveListener = null;
  let zoneGeneration = 0;
  let boardsMode = false;
  let fallbackBoardId;
  let unbindBoardScroller = null;
  const removeZone = () => {
    unbindBoardScroller?.();
    unbindBoardScroller = null;
    if (topAssertTimer !== null) {
      clearInterval(topAssertTimer);
      topAssertTimer = null;
    }
    if (dragMoveListener !== null) {
      document.removeEventListener("dragover", dragMoveListener, true);
      dragMoveListener = null;
    }
    zone?.remove();
    zone = null;
    zoneElement = null;
    boardsMode = false;
    fallbackBoardId = void 0;
  };
  const hideZone = () => {
    unbindBoardScroller?.();
    unbindBoardScroller = null;
    if (!zone || !zoneElement) return;
    const leaving = zone;
    zoneElement.classList.add("leaving");
    setTimeout(() => {
      if (zone === leaving) removeZone();
    }, LEAVE_MS);
  };
  const showZone = (anchor) => {
    removeZone();
    zoneGeneration += 1;
    const generation = zoneGeneration;
    const ui = createShadowHost("ttad-collector-drop-zone", { topLayer: true });
    const style = document.createElement("style");
    style.textContent = ZONE_CSS;
    const panel = document.createElement("div");
    panel.className = "panel";
    const position = zonePositionNear(anchor);
    panel.style.left = `${position.left - HALO_PADDING}px`;
    panel.style.top = `${position.top - HALO_PADDING}px`;
    panel.innerHTML = `
      <div class="halo">
        <div class="zone">
          ${classicZoneHtml("拖拽到此处收藏", "松手加入「样式 → 收藏」")}
        </div>
      </div>`;
    ui.root.append(style, panel);
    zone = ui;
    zoneElement = panel.querySelector(".zone");
    if (!ui.inTopLayer) {
      topAssertTimer = setInterval(() => {
        if (zone !== ui) return;
        if (document.documentElement.lastElementChild !== ui.host) {
          document.documentElement.append(ui.host);
        }
      }, TOP_ASSERT_INTERVAL_MS);
    }
    if (!zoneElement) return;
    const zoneEl = zoneElement;
    const halo = panel.querySelector(".halo");
    if (!(halo instanceof HTMLElement)) return;
    let haloDepth = 0;
    let activeBoardRow = null;
    const clearBoardHighlight = () => {
      activeBoardRow?.classList.remove("over");
      activeBoardRow = null;
    };
    const boardRowAt = (target) => {
      if (!(target instanceof Element)) return null;
      const row = target.closest(".board-row");
      return row instanceof HTMLElement ? row : null;
    };
    halo.addEventListener("dragenter", (event) => {
      haloDepth += 1;
      zoneEl.classList.add("over");
      if (!boardsMode) return;
      const row = boardRowAt(event.target);
      if (row === activeBoardRow) return;
      clearBoardHighlight();
      if (row) {
        row.classList.add("over");
        activeBoardRow = row;
      }
    });
    halo.addEventListener("dragover", (event) => {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      zoneEl.classList.add("over");
      if (!boardsMode) return;
      const row = boardRowAt(event.target);
      if (row === activeBoardRow) return;
      clearBoardHighlight();
      if (row) {
        row.classList.add("over");
        activeBoardRow = row;
      }
    });
    halo.addEventListener("dragleave", () => {
      haloDepth = Math.max(0, haloDepth - 1);
      if (haloDepth === 0) {
        zoneEl.classList.remove("over");
        clearBoardHighlight();
      }
    });
    halo.addEventListener("drop", (event) => {
      event.preventDefault();
      haloDepth = 0;
      const srcUrl = pendingUrl;
      pendingUrl = null;
      const droppedBoardId = boardsMode ? activeBoardRow?.dataset["boardId"] ?? fallbackBoardId : void 0;
      clearBoardHighlight();
      hideZone();
      if (!srcUrl) return;
      void finishCollect(srcUrl, droppedBoardId);
    });
    const bindMagnet = () => {
      const front = zoneEl.querySelector(".front");
      if (!(front instanceof HTMLElement)) return;
      const applyProgress = (progress) => {
        front.style.transform = progress <= 0 ? "" : `rotateX(${(-36 * progress).toFixed(1)}deg)`;
      };
      if (dragMoveListener !== null) {
        document.removeEventListener("dragover", dragMoveListener, true);
      }
      dragMoveListener = (event) => {
        if (!(event instanceof MouseEvent)) return;
        const rect = halo.getBoundingClientRect();
        const dx = Math.max(rect.left - event.clientX, 0, event.clientX - rect.right);
        const dy = Math.max(rect.top - event.clientY, 0, event.clientY - rect.bottom);
        applyProgress(1 - Math.min(Math.hypot(dx, dy) / MAGNET_RANGE_PX, 1));
      };
      document.addEventListener("dragover", dragMoveListener, true);
    };
    bindMagnet();
    const renderBoards = (boards) => {
      boardsMode = true;
      fallbackBoardId = resolveDefaultBoardId(boards);
      zoneEl.classList.add("boards-mode");
      zoneEl.innerHTML = boardsZoneHtml(boards);
      const next = zonePositionNear(anchor, ZONE_HEIGHT_WITH_BOARDS);
      panel.style.left = `${next.left - HALO_PADDING}px`;
      panel.style.top = `${next.top - HALO_PADDING}px`;
      bindMagnet();
      unbindBoardScroller?.();
      unbindBoardScroller = bindBoardScroller(zoneEl);
    };
    void listContentInspirationBoards().then((listed) => {
      if (generation !== zoneGeneration || zone !== ui || !zoneElement) return;
      if (listed === null || !listed.ok) return;
      renderBoards(listed.boards);
    });
  };
  const onDragStart = (event) => {
    if (!enabled) return;
    const target = event.target;
    pendingUrl = target instanceof Element ? findImageUrlNear(target) : null;
    if (pendingUrl && target instanceof Element) showZone(target.getBoundingClientRect());
  };
  const onDragEnd = () => {
    pendingUrl = null;
    hideZone();
  };
  document.addEventListener("dragstart", onDragStart, true);
  document.addEventListener("dragend", onDragEnd, true);
  const onStorageChange = (changes, areaName) => {
    if (areaName !== "local" || !(DRAG_ENABLED_KEY in changes)) return;
    enabled = changes[DRAG_ENABLED_KEY]?.newValue !== false;
    if (!enabled) onDragEnd();
  };
  const unsubscribeSettings = subscribeContentSettings(onStorageChange);
  void readEnabled().then((initial) => {
    enabled = initial;
  });
  return () => {
    document.removeEventListener("dragstart", onDragStart, true);
    document.removeEventListener("dragend", onDragEnd, true);
    unsubscribeSettings();
    removeZone();
  };
}

// src/content/full-page.ts
var SETTLE_AFTER_SCROLL_MS = 180;
async function settleAfterScroll() {
  await new Promise((resolve) => setTimeout(resolve, SETTLE_AFTER_SCROLL_MS));
}
async function captureSlice() {
  const shot = await sendContentMessage({
    type: CAPTURE_VIEWPORT
  });
  if (!shot) return null;
  if (!shot.ok) {
    showToast(shot.message, false);
    return null;
  }
  return loadImage(shot.dataUrl);
}
async function runFullPageCapture(signal) {
  const plan = planFullPageCapture({
    scrollHeight: document.documentElement.scrollHeight,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    devicePixelRatio: window.devicePixelRatio || 1
  });
  if (plan.status === "too-tall") {
    showToast(`\u9875\u9762\u8FC7\u957F\uFF08${plan.pageHeight}px\uFF09\uFF0C\u65E0\u6CD5\u6574\u9875\u622A\u56FE`, false);
    return;
  }
  const canvas = document.createElement("canvas");
  canvas.width = plan.canvasWidth;
  canvas.height = plan.canvasHeight;
  const context = canvas.getContext("2d");
  if (!context) {
    showToast("\u622A\u56FE\u5931\u8D25\uFF1A\u65E0\u6CD5\u521B\u5EFA\u753B\u5E03", false);
    return;
  }
  const originalX = window.scrollX;
  const originalY = window.scrollY;
  try {
    for (const slice of plan.slices) {
      if (signal?.aborted) return;
      window.scrollTo(0, slice.scrollY);
      await settleAfterScroll();
      if (signal?.aborted) return;
      const image = await captureSlice();
      if (!image || signal?.aborted) return;
      context.drawImage(
        image,
        0,
        slice.sourceY,
        plan.canvasWidth,
        slice.height,
        0,
        slice.targetY,
        plan.canvasWidth,
        slice.height
      );
    }
  } finally {
    window.scrollTo(originalX, originalY);
  }
  if (signal?.aborted) return;
  const result = await sendContentMessage({
    type: IMPORT_DATA_URL,
    dataUrl: canvas.toDataURL("image/png"),
    name: screenshotFileName("full-page", /* @__PURE__ */ new Date()),
    destination: "canvas"
  });
  showToast(result?.message ?? "\u91C7\u96C6\u5931\u8D25", result?.ok === true);
}

// src/content/hover-image.ts
function hoverImageAt(target, x, y) {
  if (target instanceof HTMLImageElement) return target;
  let node = target;
  for (let depth = 0; node && depth < 4; depth++, node = node.parentElement) {
    if (node === document.body || node === document.documentElement) break;
    for (const image of node.querySelectorAll("img")) {
      const rect = image.getBoundingClientRect();
      if (x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom) return image;
    }
  }
  return null;
}

// src/content/hover-destinations.ts
var CSS = `
  .destinations { position: fixed; display: flex; gap: 4px; height: 32px; }
  .destination { position: relative; width: 32px; height: 32px; }
  .destination .btn { position: static; width: 32px; height: 32px; padding: 8px;
    box-sizing: border-box; justify-content: center; animation: none; transition: none; }
  .destination .btn svg { width: 16px; height: 16px; flex: none; }
  .destination .label { display: none; }
  .destination .btn:focus-visible { outline: 2px solid white; outline-offset: -3px; }
`;
var ICONS = {
  conversation: '<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z"/>',
  canvas: '<path d="M2.56836 14.6899H13.4316C14.5187 14.6899 15.4004 13.8082 15.4004 12.7211V5.99846C15.4003 4.91149 14.5186 4.03069 13.4316 4.03069H8.78613C7.54124 4.03069 6.49626 3.26597 5.98047 2.19963C5.51009 1.22717 4.50125 0.566236 3.34277 0.600999C1.82141 0.646671 0.599819 1.98733 0.599609 3.57366V12.7211C0.599609 13.8082 1.48131 14.6899 2.56836 14.6899Z" stroke="currentColor" stroke-width="1.2"/><path d="M7.02064 7.84245H7.50339C7.77786 7.84245 8.00035 7.61996 8.00035 7.3455V5.78959C8.00035 5.51516 7.77786 5.29267 7.50339 5.29267H7.02064C6.74617 5.29267 6.52368 5.51516 6.52368 5.78959V7.3455C6.52368 7.61996 6.74617 7.84245 7.02064 7.84245Z" fill="currentColor"/><path d="M3.96327 7.84245H4.44602C4.72049 7.84245 4.94298 7.61996 4.94298 7.3455V5.78959C4.94298 5.51516 4.72049 5.29267 4.44602 5.29267H3.96327C3.6888 5.29267 3.46631 5.51516 3.46631 5.78959V7.3455C3.46631 7.61996 3.6888 7.84245 3.96327 7.84245Z" fill="currentColor"/>'
};
function createHoverDestinations(destinations, onCollect) {
  const toolbar = document.createElement("div");
  toolbar.className = "destinations";
  toolbar.setAttribute("role", "group");
  toolbar.setAttribute("aria-label", "\u6536\u85CF\u56FE\u7247");
  const style = document.createElement("style");
  style.textContent = CSS;
  toolbar.append(style);
  for (const destination of destinations) {
    const slot = document.createElement("div");
    slot.className = "destination";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn";
    const label = destination === "conversation" ? "收藏到对话" : "收藏到设计稿";
    button.setAttribute("aria-label", label);
    button.innerHTML = `<svg class="ic-up" viewBox="${destination === "canvas" ? "0 0 16 15.2896" : "0 0 24 24"}" fill="none" stroke="${destination === "canvas" ? "none" : "currentColor"}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[destination]}</svg>
      <svg class="ic-done" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2 6.4L4.8 9L10 3.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
      <span class="label">${label}</span>`;
    button.addEventListener("click", () => onCollect(button, destination), { once: true });
    slot.append(button);
    toolbar.append(slot);
  }
  return toolbar;
}

// src/content/hover-collect.ts
var MIN_IMAGE_SIZE = 32;
var BUTTON_GAP = 8;
var FEEDBACK_HOLD_MS = 900;
var FEEDBACK_LEAVE_MS = 200;
var HOVER_CSS = `
  .btn {
    position: fixed;
    display: flex; align-items: center; gap: 6px;
    padding: 6px 12px; border-radius: 8px; cursor: pointer;
    border: none; background: rgba(24, 24, 27, 0.92); color: #fafafa;
    font: 600 12px/1.4 -apple-system, "PingFang SC", sans-serif;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25);
    pointer-events: auto;
    animation: btn-in 0.14s ease-out both;
    transition: background 0.18s, color 0.18s;
  }
  .btn:hover { background: #27272a; }
  /* \u53CD\u9988\u9636\u6BB5\u4E0D\u7981\u7528\u6309\u94AE\uFF1Adisabled \u5143\u7D20\u4E0D\u547D\u4E2D\u6307\u9488\uFF0CChrome \u4F1A\u5BF9\u5176\u6D3E\u53D1 mouseout\u3001
     \u5BF9\u4E0B\u65B9 img \u6D3E\u53D1 mouseover\uFF0C\u89E6\u53D1\u60AC\u505C\u903B\u8F91\u5728\u539F\u4F4D\u91CD\u5EFA\u65B0\u6309\u94AE\u76D6\u4F4F\u53CD\u9988\u3002
     \u80CC\u666F\u8272\u4FDD\u6301\u5E38\u6001\uFF08\u538B\u6389 hover \u53D8\u6DF1\uFF09\uFF0C\u5BBD\u5EA6\u7531\u70B9\u51FB\u65F6 inline \u9501\u5B9A\u4E0D\u968F\u6587\u6848\u8DF3\u53D8\u3002 */
  .btn.busy, .btn.done, .btn.fail {
    cursor: default;
    background: rgba(24, 24, 27, 0.92);
  }
  /* \u5BBD\u5EA6\u5DF2\u5728\u70B9\u51FB\u65F6\u9501\u5B9A\uFF08\u89C1 click handler\uFF09\uFF1A\u56FE\u6807\u4FDD\u6301\u539F\u5DE6\u4F4D\uFF0C\u6587\u6848\u5728\u5269\u4F59\u7A7A\u95F4\u5C45\u4E2D\u3002 */
  .btn.busy .label, .btn.done .label, .btn.fail .label {
    flex: 1;
    text-align: center;
  }
  @keyframes btn-in {
    from { opacity: 0; transform: translateY(-4px); }
    to { opacity: 1; transform: none; }
  }
  /* \u91C7\u96C6\u4E2D\uFF1A\u4E0A\u4F20\u56FE\u6807\u4E0A\u4E0B\u8F7B\u6D6E */
  .btn.busy .ic-up { animation: ic-bob 0.7s ease-in-out infinite; }
  @keyframes ic-bob {
    0%, 100% { transform: translateY(1.5px); opacity: 0.55; }
    50% { transform: translateY(-1.5px); opacity: 1; }
  }
  /* \u6210\u529F\uFF1A\u5F39\u6027 pop + \u5BF9\u52FE\u63CF\u8FB9\u753B\u5165\uFF0C\u80CC\u666F\u8272\u4E0D\u53D8 */
  .btn .ic-done { display: none; }
  .btn.done { animation: btn-pop 0.32s cubic-bezier(0.34, 1.56, 0.64, 1) both; }
  .btn.done .ic-up { display: none; }
  .btn.done .ic-done { display: block; }
  .btn.done .ic-done path {
    stroke-dasharray: 14; stroke-dashoffset: 14;
    animation: ic-draw 0.3s 0.05s cubic-bezier(0.65, 0, 0.35, 1) forwards;
  }
  @keyframes ic-draw { to { stroke-dashoffset: 0; } }
  @keyframes btn-pop {
    from { transform: scale(0.9); }
    to { transform: scale(1); }
  }
  /* \u5931\u8D25\uFF1A\u8F7B\u6643\u63D0\u793A */
  .btn.fail { animation: btn-shake 0.32s ease-in-out both; }
  @keyframes btn-shake {
    0%, 100% { transform: translateX(0); }
    25% { transform: translateX(-3px); }
    75% { transform: translateX(3px); }
  }
  /* \u53CD\u9988\u7ED3\u675F\uFF1A\u6DE1\u51FA\u7F29\u5C0F\u540E\u79FB\u9664 */
  .btn.leaving { animation: btn-out 0.2s cubic-bezier(0.5, 0, 0.75, 0) both; }
  @keyframes btn-out {
    from { opacity: 1; transform: none; }
    to { opacity: 0; transform: scale(0.9); }
  }
  /* Chrome \u60AC\u505C\u53EA\u7559\u8FD9\u4E00\u679A\uFF1A\u6BDB\u73BB\u7483\u5E95\u3001\u767D\u8272\u54C1\u724C\u6807\uFF0C\u4E0D\u8DDF\u53CC\u56FE\u6807\u62A2\u6837\u5F0F\u3002 */
  .btn.brand {
    width: 32px; height: 32px; padding: 0; justify-content: center;
    border-radius: 8px; color: #fff;
    background: rgba(255, 255, 255, 0.28);
    border: 1px solid rgba(255, 255, 255, 0.35);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
    backdrop-filter: blur(16px) saturate(1.5);
    -webkit-backdrop-filter: blur(16px) saturate(1.5);
  }
  .btn.brand:hover { background: rgba(255, 255, 255, 0.4); }
  .btn.brand.busy, .btn.brand.done, .btn.brand.fail { background: rgba(255, 255, 255, 0.28); }
  .btn.brand .label {
    position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
    overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;
  }
  .btn.brand .ic-up { width: 18px; height: 12px; }
  @media (prefers-reduced-motion: reduce) {
    .btn, .btn.busy .ic-up, .btn.done, .btn.fail, .btn.leaving { animation: none; }
    .btn.done .ic-done path { animation: none; stroke-dashoffset: 0; }
  }
`;
function initHoverCollect() {
  let enabled = false;
  let ui = null;
  let button = null;
  let currentImg = null;
  let settlingUi = null;
  const hide = () => {
    currentImg = null;
    document.removeEventListener("scroll", onScroll, true);
    ui?.remove();
    ui = null;
    button = null;
  };
  const place = (img) => {
    if (!button) return false;
    const rect = img.getBoundingClientRect();
    const visible = rect.width >= MIN_IMAGE_SIZE && rect.height >= MIN_IMAGE_SIZE && rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth;
    if (!visible) return false;
    button.style.top = `${Math.max(BUTTON_GAP, rect.top + BUTTON_GAP)}px`;
    button.style.right = `${Math.max(BUTTON_GAP, window.innerWidth - rect.right + BUTTON_GAP)}px`;
    return true;
  };
  const onScroll = () => {
    if (currentImg !== null && !place(currentImg)) hide();
  };
  const show = (img) => {
    hide();
    const hostUi = createShadowHost("ttad-collector-hover-collect");
    const style = document.createElement("style");
    style.textContent = HOVER_CSS;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn brand";
    btn.setAttribute("aria-label", "收藏到设计稿");
    btn.innerHTML = `
      <svg class="ic-up" viewBox="0 0 23.4598 16.002" aria-hidden="true">
        <path fill="currentColor" d="M7.88086 0.00195312C12.2328 0.0021829 15.7607 3.52482 15.7607 7.87012V14.582C15.7603 15.3658 15.1244 16.0019 14.3389 16.002H10.1426C9.79319 16.0017 9.50905 15.7182 9.50879 15.3682V14.2451C9.50864 13.3479 8.77979 12.6194 7.88086 12.6191C6.98174 12.6191 6.25211 13.3477 6.25195 14.2451V15.3682C6.25169 15.7169 5.96863 16.0018 5.61816 16.002H1.42188C0.636398 16.0018 0.000452905 15.3658 0 14.582V7.87012C0 3.52468 3.5287 0.00195312 7.88086 0.00195312ZM21.0078 11.6846C22.1991 11.6847 23.165 12.6511 23.165 13.8428C23.165 15.0342 22.1992 16.0009 21.0078 16.001H19.209C18.0172 16.001 17.0508 15.0342 17.0508 13.8428C17.0509 12.651 18.0172 11.6846 19.209 11.6846H21.0078ZM22.3965 0C23.0004 3.65029e-05 23.4831 0.501985 23.459 1.10449L23.165 8.30469C23.1649 9.98263 21.7901 11.3564 20.1084 11.3564C18.4277 11.3564 17.0509 9.98365 17.0508 8.30469L16.7578 1.10449C16.7337 0.501955 17.2164 0 17.8203 0H22.3965ZM8 5.64844C7.22018 5.64845 6.58789 6.28106 6.58789 7.06055C6.58835 7.83998 7.22046 8.47166 8 8.47168C8.77954 8.47166 9.41165 7.83998 9.41211 7.06055C9.41211 6.28106 8.77982 5.64845 8 5.64844Z"/>
      </svg>
      <svg class="ic-done" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
        <path d="M2 6.4L4.8 9L10 3.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
      <span class="label">收藏到设计稿</span>`;
    const destinations = contentCollectionDestinations();
    const surface = destinations ? createHoverDestinations(destinations, (button2, destination) => collect(button2, destination)) : btn;
    hostUi.root.append(style, surface);
    ui = hostUi;
    button = surface;
    currentImg = img;
    if (!place(img)) {
      hide();
      return;
    }
    const collect = (btn2, destination) => {
      if (currentImg === null) return;
      const url = currentImg !== null ? pickImageUrl(currentImg) : "";
      if (url.length === 0) {
        hide();
        return;
      }
      currentImg = null;
      document.removeEventListener("scroll", onScroll, true);
      ui = null;
      button = null;
      settlingUi = hostUi;
      hostUi.host.id = "ttad-collector-hover-collect-done";
      for (const other of hostUi.root.querySelectorAll("button")) {
        if (other !== btn2) other.style.visibility = "hidden";
      }
      btn2.style.width = `${btn2.getBoundingClientRect().width}px`;
      btn2.classList.add("busy");
      void collectSource(url, destination).then((ok) => {
        btn2.classList.remove("busy");
        btn2.classList.add(ok ? "done" : "fail");
        const label = btn2.querySelector("span");
        if (label !== null) label.textContent = ok ? "\u5DF2\u6536\u85CF" : "\u91C7\u96C6\u5931\u8D25";
        setTimeout(() => {
          btn2.classList.add("leaving");
          setTimeout(() => {
            if (settlingUi === hostUi) settlingUi = null;
            hostUi.remove();
          }, FEEDBACK_LEAVE_MS);
        }, FEEDBACK_HOLD_MS);
      });
    };
    if (!destinations) btn.addEventListener("click", () => collect(btn, "canvas"), { once: true });
    document.addEventListener("scroll", onScroll, true);
  };
  const isOwnUi = (target) => target !== null && ui !== null && (target === ui.host || ui.host.contains(target));
  const onOver = (event) => {
    if (!enabled) return;
    const target = event.target instanceof Element ? event.target : null;
    if (isOwnUi(target) || target === settlingUi?.host) return;
    const img = hoverImageAt(target, event.clientX, event.clientY);
    if (img && img === currentImg) return;
    if (img && pickImageUrl(img).length > 0) {
      show(img);
      return;
    }
    if (currentImg !== null) hide();
  };
  const onOut = (event) => {
    if (event.relatedTarget !== null) return;
    if (frame !== void 0) cancelAnimationFrame(frame);
    frame = void 0;
    const target = event.target instanceof Element ? event.target : null;
    if (target === currentImg || isOwnUi(target)) hide();
  };
  let frame;
  let lastMove;
  const onMove = (event) => {
    lastMove = event;
    frame ??= requestAnimationFrame(() => {
      frame = void 0;
      onOver(lastMove);
    });
  };
  document.addEventListener("mousemove", onMove, true);
  document.addEventListener("mouseover", onOver, true);
  document.addEventListener("mouseout", onOut, true);
  const onStorageChange = (changes, areaName) => {
    if (areaName !== "local" || !(HOVER_ENABLED_KEY in changes)) return;
    enabled = changes[HOVER_ENABLED_KEY]?.newValue !== false;
    if (!enabled) {
      hide();
      settlingUi?.remove();
      settlingUi = null;
    }
  };
  const unsubscribeSettings = subscribeContentSettings(onStorageChange);
  void readEnabled2().then((initial) => {
    enabled = initial;
  });
  return () => {
    if (frame !== void 0) cancelAnimationFrame(frame);
    document.removeEventListener("mousemove", onMove, true);
    document.removeEventListener("mouseover", onOver, true);
    document.removeEventListener("mouseout", onOut, true);
    unsubscribeSettings();
    hide();
    settlingUi?.remove();
    settlingUi = null;
  };
}
async function readEnabled2() {
  const stored = await readContentSettings([HOVER_ENABLED_KEY]);
  return stored[HOVER_ENABLED_KEY] !== false;
}

// src/content-runtime.ts
function installCollectorContent() {
  const lifetime = new AbortController();
  let fullPageRunning = false;
  let lastContextMenuTarget = null;
  let activeAreaOverlay = null;
  const onContextMenu = (event) => {
    lastContextMenuTarget = event.target instanceof Element ? event.target : null;
  };
  document.addEventListener("contextmenu", onContextMenu, true);
  const removeDrag = initDragCollect();
  const removeHover = initHoverCollect();
  return {
    handleMessage(message) {
      if (isFindImageRequest(message)) return { imageUrl: findImageUrlNear(lastContextMenuTarget) };
      if (isAreaCaptureBegin(message))
        activeAreaOverlay = startAreaCaptureOverlay(activeAreaOverlay, lifetime.signal);
      if (isFullPageBegin(message) && !fullPageRunning) {
        fullPageRunning = true;
        void runFullPageCapture(lifetime.signal).catch(() => showToast("\u6574\u9875\u622A\u56FE\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5", false)).finally(() => {
          fullPageRunning = false;
        });
      }
      if (isShowDisconnectedDialog(message))
        showDisconnectedDialog(message.paired, message.targetName, message.launchable);
      if (isShowToast(message)) showToast(message.message, message.ok);
      return void 0;
    },
    dispose() {
      lifetime.abort();
      document.removeEventListener("contextmenu", onContextMenu, true);
      lastContextMenuTarget = null;
      activeAreaOverlay?.remove();
      removeDrag();
      removeHover();
    }
  };
}

// src/content.ts
var collector = installCollectorContent();
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const response = collector.handleMessage(message);
  if (response instanceof Promise) {
    void response.then(sendResponse);
    return true;
  }
  if (response) sendResponse(response);
});
