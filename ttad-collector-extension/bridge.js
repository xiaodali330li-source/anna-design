// 运行在 Anna 页面（含 iframe），把扩展转发的图片交给页面里运行的 App。
//
// content script 在隔离世界，无法直接调用页面函数——`window.postMessage` 是
// 唯一能跨进页面的通道；App 监听 `__annaDesignBridge` 标记后落进素材库。

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const docId = document.querySelector("[data-anna-design-doc]")?.dataset.annaDesignDoc;
  if (!docId) return;
  if (msg?.type === "anna-design:probe") {
    sendResponse({ docId, activeAt: Number(document.documentElement.dataset.annaDesignActive || 0) });
    return;
  }
  if (msg?.type !== "anna-design:import-image") return;
  if (msg.docId !== docId) {
    sendResponse({ ok: false, message: "设计稿已切换，请重新采集" });
    return;
  }
  const channel = new MessageChannel();
  const timer = setTimeout(() => {
    channel.port1.close();
    sendResponse({ ok: false, message: "设计页没有回应，请检查工作台" });
  }, 15000);
  channel.port1.onmessage = ({ data }) => {
    clearTimeout(timer);
    channel.port1.close();
    sendResponse(data);
  };
  window.postMessage(
    {
      __annaDesignBridge: true,
      kind: "import-image",
      docId,
      dataUrl: msg.dataUrl,
      name: msg.name,
      pageUrl: msg.pageUrl,
    },
    location.origin, [channel.port2],
  );
  return true;
});
