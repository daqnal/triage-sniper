const KEY = "refreshState";

function stripHash(url) {
  return (url || "").split("#")[0];
}

async function getState() {
  const { [KEY]: state } = await chrome.storage.local.get(KEY);
  return state;
}

async function handle(message, sender) {
  if (message.action === "start") {
    const tab = await chrome.tabs.get(message.tabId);
    const state = {
      tabId: message.tabId,
      url: stripHash(tab.url),
      intervalMs: message.intervalMs,
      nextRefreshAt: Date.now() + message.intervalMs
    };
    await chrome.storage.local.set({ [KEY]: state });
    // Inject into the already-open tab; later page loads get it from the manifest.
    await chrome.scripting.executeScript({
      target: { tabId: state.tabId, allFrames: true },
      files: ["content.js"]
    });
    return { ok: true };
  }

  if (message.action === "stop") {
    const state = await getState();
    await chrome.storage.local.remove(KEY);
    if (state?.tabId != null) {
      chrome.tabs.sendMessage(state.tabId, { action: "stop" }).catch(() => {});
    }
    return { ok: true };
  }

  if (message.action === "status") {
    const state = await getState();
    if (!state) return { active: false };
    const tab = await chrome.tabs.get(state.tabId).catch(() => null);
    if (!tab) return { active: false };
    return {
      active: true,
      paused: stripHash(tab.url) !== state.url,
      intervalMs: state.intervalMs,
      nextRefreshAt: state.nextRefreshAt
    };
  }

  // Sent by content.js on every page load: arm the timer only in the chosen tab.
  if (message.action === "hello") {
    const state = await getState();
    if (!state || sender.tab?.id !== state.tabId) return {};
    // Only arm on the exact page refreshing was started on.
    if (stripHash(sender.tab?.url) !== state.url) return {};
    if (sender.frameId === 0) {
      state.nextRefreshAt = Date.now() + state.intervalMs;
      await chrome.storage.local.set({ [KEY]: state });
    }
    return { intervalMs: state.intervalMs, url: state.url };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handle(message, sender).then(sendResponse, (err) =>
    sendResponse({ ok: false, error: String(err?.message || err) })
  );
  return true;
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const state = await getState();
  if (state?.tabId === tabId) await chrome.storage.local.remove(KEY);
});
