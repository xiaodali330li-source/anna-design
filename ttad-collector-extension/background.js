// Anna 素材收藏 — background service worker.
//
// 采集来源：
//   1) 网页图片 —— 右键 / 拖拽 / 悬停，由 collector content script 给出 srcUrl，这里下载后转 dataUrl；
//   2) 截图     —— 区域 / 可视范围 / 整页。
// 所有结果都转发给已打开的 Anna 页面，由页面里的 App 落进素材库。
//
// 与 collector 之间沿用 TTAD 的消息协议（下面那批 `ttad-collector-*` 常量），
// 因此 collector.js 可以原样复用；只有「投递」这一层换成了 Anna 页面。

const MESSAGE_TYPE = "anna-design:import-image";
const MAX_BYTES = 64 * 1024 * 1024;
const ANNA_NAME = "Anna 设计工作台";

// 能接收素材的 Anna 页面：平台域名与本地开发环境。
const ANNA_TAB = [
  /^https?:\/\/([a-z0-9-]+\.)*anna\.partners\//i,
  /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i,
];

// —— 与 collector content script 的消息协议 ——
const FIND_IMAGE_REQUEST = "ttad-collector-find-image";
const AREA_CAPTURE_BEGIN = "ttad-collector-area-capture-begin";
const FULL_PAGE_BEGIN = "ttad-collector-full-page-begin";
const SHOW_DISCONNECTED_DIALOG = "ttad-collector-show-disconnected-dialog";
const SHOW_TOAST = "ttad-collector-show-toast";
const CAPTURE_VIEWPORT = "ttad-collector-capture-viewport";
const IMPORT_DATA_URL = "ttad-collector-import-data-url";
const COLLECT_SOURCE = "ttad-collector-collect-source";
const LIST_INSPIRATION_BOARDS = "ttad-collector-list-inspiration-boards";
const START_SCREENSHOT = "ttad-collector-start-screenshot";

const SCREENSHOT_COMMANDS = {
  "area-screenshot": "area",
  "visible-screenshot": "visible",
  "full-page-screenshot": "full-page",
};

function hasType(message, type) {
  return typeof message === "object" && message !== null && message.type === type;
}
function isStartScreenshot(message) {
  if (!hasType(message, START_SCREENSHOT)) return false;
  return message.kind === "area" || message.kind === "visible" || message.kind === "full-page";
}
function isCaptureViewportRequest(message) {
  return hasType(message, CAPTURE_VIEWPORT);
}
function isImportDataUrl(message) {
  if (!hasType(message, IMPORT_DATA_URL)) return false;
  return (
    typeof message.dataUrl === "string" &&
    message.dataUrl.startsWith("data:image/") &&
    typeof message.name === "string" &&
    message.name.length > 0
  );
}
function isCollectSource(message) {
  if (!hasType(message, COLLECT_SOURCE)) return false;
  return typeof message.srcUrl === "string" && message.srcUrl.length > 0;
}
function isListInspirationBoards(message) {
  return hasType(message, LIST_INSPIRATION_BOARDS);
}

// ---------------------------------------------------------------------------
// 投递到 Anna 页面
// ---------------------------------------------------------------------------
async function findAnnaTabs() {
  const tabs = await chrome.tabs.query({});
  return tabs.filter(
    (tab) =>
      typeof tab.id === "number" &&
      typeof tab.url === "string" &&
      ANNA_TAB.some((pattern) => pattern.test(tab.url)),
  );
}
async function findDesignTarget() {
  const tabs = await findAnnaTabs();
  const targets = await Promise.all(tabs.map(async (tab) => {
    const frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id }).catch(() => []);
    return Promise.all((frames || []).map(async ({ documentId }) => {
      if (!documentId) return null;
      const info = await chrome.tabs.sendMessage(tab.id, { type: "anna-design:probe" }, { documentId }).catch(() => null);
      return info?.docId ? { tabId: tab.id, documentId, docId: info.docId, recent: Math.max(tab.lastAccessed || 0, info.activeAt || 0), activeAt: info.activeAt || 0 } : null;
    }));
  }));
  return targets.flat().filter(Boolean).sort((a, b) => b.recent - a.recent || b.activeAt - a.activeAt)[0];
}
async function deliver(dataUrl, name, pageUrl) {
  const target = await findDesignTarget();
  if (!target) return { ok: false, message: "请先打开 Anna 设计工作台" };
  return await chrome.tabs.sendMessage(target.tabId, {
    type: MESSAGE_TYPE, dataUrl, name, pageUrl, docId: target.docId,
  }, { documentId: target.documentId }).catch(() => null) || { ok: false, message: "设计页没有响应，请刷新后重试" };
}

// ---------------------------------------------------------------------------
// 网页图片 → dataUrl
// ---------------------------------------------------------------------------
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
async function fetchImageDataUrl(sourceUrl) {
  if (sourceUrl.startsWith("data:")) {
    return sourceUrl.startsWith("data:image/")
      ? { status: "ok", dataUrl: sourceUrl }
      : { status: "error", message: "该地址不是图片" };
  }
  if (!(sourceUrl.startsWith("http://") || sourceUrl.startsWith("https://"))) {
    return { status: "error", message: "该图片无法直接收藏（blob 地址），请刷新页面后重试" };
  }
  let response;
  try {
    response = await fetch(sourceUrl, { credentials: "include" });
  } catch {
    return { status: "error", message: "图片下载失败，请刷新页面后重试" };
  }
  if (!response.ok) {
    return { status: "error", message: `图片下载失败（HTTP ${response.status}）` };
  }
  const blob = await response.blob();
  if (!blob.type.startsWith("image/")) return { status: "error", message: "该地址不是图片" };
  if (blob.size === 0) return { status: "error", message: "图片内容为空" };
  if (blob.size > MAX_BYTES) return { status: "error", message: "图片超过 64 MiB 上限" };
  try {
    return { status: "ok", dataUrl: await blobToDataUrl(blob) };
  } catch {
    return { status: "error", message: "图片数据无法编码" };
  }
}
function nameFromUrl(sourceUrl) {
  if (sourceUrl.startsWith("data:")) return "采集图片";
  const tail = sourceUrl.split(/[?#]/u)[0]?.split("/").pop() ?? "";
  if (!tail) return "采集图片";
  try {
    return decodeURIComponent(tail).replace(/\.[^.]+$/u, "") || "采集图片";
  } catch {
    return "采集图片";
  }
}
async function collectImageFromSource(sourceUrl, pageUrl) {
  const image = await fetchImageDataUrl(sourceUrl);
  if (image.status === "error") {
    await flash("✕", "#d33");
    return { ok: false, message: image.message };
  }
  const result = await deliver(image.dataUrl, nameFromUrl(sourceUrl), pageUrl);
  await flash(result.ok ? "✓" : "✕", result.ok ? "#2a8" : "#d33");
  return result;
}

// ---------------------------------------------------------------------------
// 截图
// ---------------------------------------------------------------------------
const KIND_LABELS = {
  area: "区域截图",
  visible: "可视范围截图",
  "full-page": "整页截图",
};
function pad2(value) {
  return String(value).padStart(2, "0");
}
function screenshotName(kind, now) {
  const stamp = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
  return `${KIND_LABELS[kind]}-${stamp}`;
}

function isInjectableUrl(url) {
  return url !== undefined && (url.startsWith("http://") || url.startsWith("https://"));
}
async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab ?? null;
}
async function sendToTab(tabId, message) {
  try {
    await chrome.tabs.sendMessage(tabId, message);
    return true;
  } catch {
    return false;
  }
}
async function toastTab(tabId, ok, message) {
  await sendToTab(tabId, { type: SHOW_TOAST, ok, message });
}
/** 采集前确认有 Anna 页面可投递；没有就弹「请先打开」对话框。 */
async function requireAnna(tabId) {
  if (await findDesignTarget()) return true;
  const sent = await sendToTab(tabId, {
    type: SHOW_DISCONNECTED_DIALOG,
    paired: false,
    targetName: ANNA_NAME,
    launchable: false,
  });
  if (!sent) await flash("Anna", "#f0a020");
  return false;
}
async function captureViewportImage(windowId) {
  try {
    return await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
  } catch {
    return null;
  }
}
async function captureVisibleToCanvas(tabId, windowId, pageUrl) {
  const dataUrl = await captureViewportImage(windowId);
  if (!dataUrl) {
    await toastTab(tabId, false, "截图失败：当前页面不支持截图");
    return;
  }
  const result = await deliver(dataUrl, screenshotName("visible", new Date()), pageUrl);
  await toastTab(tabId, result.ok, result.message);
}
async function startScreenshot(kind) {
  const tab = await activeTab();
  if (typeof tab?.id !== "number" || typeof tab.windowId !== "number") {
    await flash("✕", "#d33");
    return;
  }
  if (!(await requireAnna(tab.id))) return;
  if (kind === "visible") {
    await captureVisibleToCanvas(tab.id, tab.windowId, tab.url ?? "");
    return;
  }
  if (!isInjectableUrl(tab.url)) return;
  await sendToTab(tab.id, {
    type: kind === "area" ? AREA_CAPTURE_BEGIN : FULL_PAGE_BEGIN,
  });
}
function senderPageUrl(sender) {
  if (sender === null || typeof sender !== "object") return "";
  const tab = sender.tab;
  if (tab === null || typeof tab !== "object") return "";
  return typeof tab.url === "string" ? tab.url : "";
}

// ---------------------------------------------------------------------------
// 消息入口
// ---------------------------------------------------------------------------
async function handleRuntimeMessage(message, sender) {
  if (message?.type === "anna-design:status") return { ready: Boolean(await findDesignTarget()) };
  if (isStartScreenshot(message)) {
    await startScreenshot(message.kind);
    return { ok: true };
  }
  if (isCaptureViewportRequest(message)) {
    const windowId = typeof sender?.tab?.windowId === "number" ? sender.tab.windowId : undefined;
    if (windowId === undefined) return { ok: false, message: "无法定位截图窗口" };
    const dataUrl = await captureViewportImage(windowId);
    return dataUrl
      ? { ok: true, dataUrl }
      : { ok: false, message: "截图失败，请刷新页面后重试" };
  }
  if (isImportDataUrl(message)) {
    return deliver(message.dataUrl, message.name, senderPageUrl(sender));
  }
  if (isCollectSource(message)) {
    return collectImageFromSource(message.srcUrl, senderPageUrl(sender));
  }
  if (isListInspirationBoards(message)) {
    // Anna 素材库直接收藏，没有「画板」概念，返回失败让落区退化为单目标。
    return { ok: false, message: "素材库直接收藏即可，无需选择画板" };
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// 右键菜单 / 快捷键 / 角标反馈
// ---------------------------------------------------------------------------
const MENU_ID = "anna-save-image";
const MENU_TITLE = "收藏到当前设计稿（样式 → 收藏）";

function flash(text, color) {
  chrome.action.setBadgeBackgroundColor({ color });
  chrome.action.setBadgeText({ text });
  setTimeout(() => chrome.action.setBadgeText({ text: "" }), 4000);
}
async function requestImageUrlFromTab(tabId) {
  if (tabId === undefined) return null;
  let response;
  try {
    response = await chrome.tabs.sendMessage(tabId, { type: FIND_IMAGE_REQUEST });
  } catch {
    return null;
  }
  const imageUrl = response?.imageUrl;
  return typeof imageUrl === "string" && imageUrl.length > 0 ? imageUrl : null;
}
async function handleMenuClick(info, tab) {
  const sourceUrl = info.srcUrl ?? (await requestImageUrlFromTab(tab?.id));
  if (!sourceUrl) {
    await flash("✕", "#d33");
    return;
  }
  await collectImageFromSource(sourceUrl, tab?.url ?? "");
}

chrome.contextMenus.removeAll(() => {
  chrome.contextMenus.create({ id: MENU_ID, title: MENU_TITLE, contexts: ["image", "link"] });
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  void handleMenuClick(info, tab).catch(() => flash("✕", "#d33"));
});
chrome.commands.onCommand.addListener((command) => {
  const kind = SCREENSHOT_COMMANDS[command];
  if (!kind) return;
  void startScreenshot(kind).catch(() => flash("✕", "#d33"));
});
chrome.runtime.onMessage.addListener((message, sender) => handleRuntimeMessage(message, sender));
