import type { ActiveUyapTabInfo, ExtensionMessage } from '../types/messages';
import { DiscoveryStore } from '../services/discoveryStore';

const UYAP_ORIGIN = 'https://vatandas.uyap.gov.tr';
const SIDEPANEL_PATH = 'sidepanel/index.html';
const OFFSCREEN_PATH = 'offscreen/index.html';

const discoveryStore = new DiscoveryStore();

function isUyapUrl(url?: string): boolean {
  try { return Boolean(url && new URL(url).origin === UYAP_ORIGIN); } catch { return false; }
}

async function syncSidePanelForTab(tabId: number, url?: string): Promise<void> {
  try {
    await chrome.sidePanel.setOptions({
      tabId,
      path: SIDEPANEL_PATH,
      enabled: isUyapUrl(url),
    });
  } catch {
    // Sekme kapanmış veya erişilemez olabilir
  }
}

export async function ensureOffscreenDocument(): Promise<void> {
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
  });

  if (existingContexts.length > 0) {
    return;
  }

  await chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: [chrome.offscreen.Reason.BLOBS],
    justification:
      'Yerel UDF ve TIFF dosyalarını ana sekmeyi dondurmadan PDF formatına dönüştürmek için kullanılır.',
  });
}

chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  void discoveryStore.hydrate().catch(() => { /* retry when diagnostics are opened */ });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url || changeInfo.status === 'complete') {
    void syncSidePanelForTab(tabId, tab.url);
  }
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  chrome.tabs.get(tabId, (tab) => {
    if (chrome.runtime.lastError || !tab) return;
    void syncSidePanelForTab(tabId, tab.url);
  });
});

chrome.runtime.onMessage.addListener(
  (message: ExtensionMessage, sender, sendResponse) => {
    if (message.type === 'PING') {
      sendResponse({ ok: true, message: 'pong' });
      return false;
    }

    if (message.type === 'OPEN_SIDEPANEL') {
      const tabId = sender.tab?.id;
      if (tabId === undefined) {
        sendResponse({ ok: false, error: 'Aktif sekme bilgisi bulunamadı.' });
        return false;
      }
      chrome.sidePanel
        .open({ tabId })
        .then(() => sendResponse({ ok: true }))
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: String(err) })
        );
      return true;
    }

    if (message.type === 'GET_ACTIVE_UYAP_TAB') {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const active = tabs[0];
        const info: ActiveUyapTabInfo = {
          isUyap: isUyapUrl(active?.url),
          tabId: active?.id,
          url: active?.url,
          title: active?.title,
        };
        sendResponse({ ok: true, tab: info });
      });
      return true;
    }

    if (message.type === 'DISCOVERY_EVENT') {
      if (!isUyapUrl(sender.tab?.url)) { sendResponse({ ok: false }); return false; }
      discoveryStore
        .record(message.payload)
        .then(() => sendResponse({ ok: true }))
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: String(err) })
        );
      return true;
    }

    if (message.type === 'GET_DISCOVERY_EVENTS') {
      discoveryStore
        .getRequests()
        .then((events) => sendResponse({ ok: true, events: [...events] }))
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: String(err) })
        );
      return true;
    }

    if (message.type === 'CLEAR_DISCOVERY_EVENTS') {
      discoveryStore
        .clear()
        .then(() => sendResponse({ ok: true }))
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: String(err) })
        );
      return true;
    }

    if (message.type === 'CONVERT_TO_PDF_REQUEST') {
      ensureOffscreenDocument()
        .then(() =>
          chrome.runtime.sendMessage({
            type: 'OFFSCREEN_CONVERT_TO_PDF',
            payload: message.payload,
          } satisfies ExtensionMessage)
        )
        .then((response) => sendResponse(response))
        .catch((err: unknown) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      return true;
    }

    return false;
  }
);
