// Anna 素材收藏 — popup。
// 首页：三种截图入口 + 拖拽/悬停开关 + 连接状态；连接面板：查看是否已打开 Anna 页面。

const START_SCREENSHOT = "ttad-collector-start-screenshot";
const DRAG_ENABLED_KEY = "dragEnabled";
const HOVER_ENABLED_KEY = "hoverEnabled";


// —— 设置读写 ——
async function readDragEnabled() {
  const stored = await chrome.storage.local.get([DRAG_ENABLED_KEY]);
  return stored[DRAG_ENABLED_KEY] !== false;
}
async function saveDragEnabled(enabled) {
  await chrome.storage.local.set({ [DRAG_ENABLED_KEY]: enabled });
}
async function readHoverEnabled() {
  const stored = await chrome.storage.local.get([HOVER_ENABLED_KEY]);
  return stored[HOVER_ENABLED_KEY] !== false;
}
async function saveHoverEnabled(enabled) {
  await chrome.storage.local.set({ [HOVER_ENABLED_KEY]: enabled });
}

// —— popup 交互 ——
function requiredElement(id) {
  const element = document.getElementById(id);
  if (!element) throw new Error(`popup 缺少元素 #${id}`);
  return element;
}
function setStatus(ok, message) {
  const element = requiredElement("status");
  element.hidden = false;
  element.textContent = message;
  element.classList.toggle("ok", ok);
  element.classList.toggle("error", !ok);
}
function showConnectionPanel(open) {
  requiredElement("home").hidden = open;
  requiredElement("connection").hidden = !open;
}
function setConnection(online, hint) {
  const dot = requiredElement("conn-dot");
  const text = requiredElement("conn-text");
  dot.classList.toggle("ok", online === true);
  dot.classList.toggle("error", online === false);
  text.classList.toggle("ok", online === true);
  text.classList.toggle("error", online === false);
  text.textContent = online === null ? "检查中…" : online ? "已打开" : "未打开";
  requiredElement("conn-hint").textContent = hint;
}
let renderSequence = 0;
async function renderConnection() {
  const sequence = (renderSequence += 1);
  setConnection(null, "正在检查 Anna 页面…");
  const status = await chrome.runtime.sendMessage({ type: "anna-design:status" });
  if (sequence !== renderSequence) return;
  const online = status?.ready === true;
  setConnection(
    online,
    online
      ? "采集的图片会出现在最近使用的设计稿左侧「样式 → 收藏」。"
      : "请先打开 Anna 设计工作台，再采集图片。",
  );
}
async function init() {
  requiredElement("drag-enabled").value = (await readDragEnabled()) ? "on" : "off";
  requiredElement("hover-enabled").value = (await readHoverEnabled()) ? "on" : "off";
  await renderConnection();
}
function startScreenshot(kind) {
  void chrome.runtime.sendMessage({ type: START_SCREENSHOT, kind });
  window.close();
}

document.addEventListener("DOMContentLoaded", () => {
  void init().catch((error) => {
    setStatus(false, error instanceof Error ? error.message : "初始化失败");
  });
  for (const row of document.querySelectorAll("[data-kind]")) {
    const kind = row.dataset["kind"];
    if (kind !== "area" && kind !== "visible" && kind !== "full-page") continue;
    row.addEventListener("click", () => startScreenshot(kind));
  }
  requiredElement("drag-enabled").addEventListener("change", (event) => {
    void saveDragEnabled(event.target.value !== "off");
  });
  requiredElement("hover-enabled").addEventListener("change", (event) => {
    void saveHoverEnabled(event.target.value !== "off");
  });
  requiredElement("open-connection").addEventListener("click", () => {
    showConnectionPanel(true);
    requiredElement("back-home").focus();
  });
  requiredElement("back-home").addEventListener("click", () => {
    showConnectionPanel(false);
    requiredElement("open-connection").focus();
  });
});
