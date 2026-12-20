import type { ExtensionMessage, PageFetchPayload, PageFetchResult } from '../types/messages';
import type { CaseFile, ObservedNetworkRequest, UyapPageContext } from '../types/uyap';
import { parseDosyaMetaFromHtml } from '../services/uyapTreeParser';

const UYAP_ORIGIN = 'https://vatandas.uyap.gov.tr';
const SOURCE_TO_PAGE = 'uyap-ext:to-page';
const SOURCE_FROM_PAGE = 'uyap-ext:from-page';
const LAUNCHER_ID = 'uyap-evrak-indirici-launcher';

interface PageGlobals {
  dosyaId?: string;
  birimAdi?: string;
  dosyaNo?: string;
  yargiTuru?: string;
}

function mountSidePanelLauncher(): void {
  if (document.getElementById(LAUNCHER_ID)) return;

  const host = document.createElement('div');
  host.id = LAUNCHER_ID;
  const shadow = host.attachShadow({ mode: 'closed' });

  const style = document.createElement('style');
  style.textContent = `
    .uyap-btn {
      position: fixed;
      right: 20px;
      bottom: 20px;
      z-index: 2147483640;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 10px 14px;
      border-radius: 9999px;
      border: 1px solid rgba(255, 255, 255, 0.22);
      background: linear-gradient(135deg, #172554 0%, #1e40af 100%);
      color: #f8fafc;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 13px;
      font-weight: 600;
      line-height: 1;
      cursor: pointer;
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.32);
      transition: transform 0.15s ease, box-shadow 0.15s ease;
    }
    .uyap-btn:hover {
      transform: translateY(-1px);
      box-shadow: 0 10px 28px rgba(15, 23, 42, 0.42);
    }
    .uyap-btn:active {
      transform: translateY(0);
    }
    .dot {
      width: 8px;
      height: 8px;
      border-radius: 9999px;
      background: #38bdf8;
    }
  `;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'uyap-btn';
  button.title = 'UYAP Evrak İndirici yan panelini aç';

  const dot = document.createElement('span');
  dot.className = 'dot';

  const label = document.createElement('span');
  label.textContent = 'Evrak İndirici';

  button.appendChild(dot);
  button.appendChild(label);
  button.addEventListener('click', () => {
    const message: ExtensionMessage = { type: 'OPEN_SIDEPANEL' };
    void chrome.runtime.sendMessage(message);
  });

  shadow.appendChild(style);
  shadow.appendChild(button);
  document.documentElement.appendChild(host);
}

function requestPageGlobals(timeoutMs = 800): Promise<PageGlobals> {
  return new Promise((resolve) => {
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let done = false;

    const timer = window.setTimeout(() => {
      if (done) return;
      done = true;
      window.removeEventListener('message', onMessage);
      resolve({});
    }, timeoutMs);

    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as
        | { source?: string; type?: string; requestId?: string; payload?: PageGlobals }
        | undefined;
      if (
        data?.source === SOURCE_FROM_PAGE &&
        data.type === 'PAGE_GLOBALS_RESULT' &&
        data.requestId === requestId
      ) {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        window.removeEventListener('message', onMessage);
        resolve(data.payload ?? {});
      }
    };

    window.addEventListener('message', onMessage);
    window.postMessage(
      {
        source: SOURCE_TO_PAGE,
        type: 'GET_PAGE_GLOBALS',
        requestId,
      },
      window.location.origin
    );
  });
}

function scrapeVisibleCases(): CaseFile[] {
  const select = document.querySelector('#yargiTuru') as HTMLSelectElement | null;
  const currentYargiTuru = select?.value ?? '1';
  const rows = Array.from(document.querySelectorAll('table tbody tr')).filter((tr) =>
    Array.from(tr.querySelectorAll('button, a, input')).some((el) =>
      /Dosya Görüntüle/i.test(el.textContent || (el as HTMLInputElement).value || '')
    )
  );

  const cases: CaseFile[] = [];
  for (let i = 0; i < rows.length; i++) {
    const cells = Array.from(rows[i].querySelectorAll('td')).map((td) =>
      (td.textContent || '').replace(/\s+/g, ' ').trim()
    );
    const viewBtn = rows[i].querySelector('[dosya_id], [data-dosya-id]');
    const dosyaId =
      viewBtn?.getAttribute('dosya_id') ||
      viewBtn?.getAttribute('data-dosya-id') ||
      `row-${i}`;
    const mahkemeAdi = cells[0] || 'Bilinmeyen Birim';
    const esasNo = cells[1] || `Dosya-${i + 1}`;
    const dosyaTuru = cells[2] || '';
    const durum = cells[3] || undefined;

    cases.push({
      dosyaId,
      mahkemeAdi,
      esasNo,
      dosyaTuru,
      yargiTuru: currentYargiTuru,
      durum,
    });
  }
  return cases;
}

async function collectUyapPageContext(): Promise<UyapPageContext> {
  const globals = await requestPageGlobals();
  const container = document.querySelector('#dosya_evrak_bilgileri_result');
  const browser = container?.querySelector('#browser') ?? document.querySelector('#browser');
  const scriptText = container
    ? Array.from(container.querySelectorAll('script'))
        .map((s) => s.textContent || '')
        .join('\n')
    : '';

  const parsedMeta = parseDosyaMetaFromHtml(scriptText);
  const select = document.querySelector('#yargiTuru') as HTMLSelectElement | null;

  const dosyaId = parsedMeta.dosyaId || globals.dosyaId;
  const dosyaIdRaw = parsedMeta.dosyaIdRaw || globals.dosyaId;
  // Ceza davasında "0" geçerlidir; yalnızca undefined / null / "" durumunda fallback uygula
  const yargiTuru =
    globals.yargiTuru !== undefined && globals.yargiTuru !== ''
      ? globals.yargiTuru
      : parsedMeta.yargiTuru !== undefined && parsedMeta.yargiTuru !== ''
        ? parsedMeta.yargiTuru
        : select?.value !== undefined && select.value !== ''
          ? select.value
          : '1';

  return {
    pageUrl: window.location.href,
    dosyaId,
    dosyaIdRaw,
    yargiTuru,
    birimAdi: globals.birimAdi,
    dosyaNo: globals.dosyaNo,
    hasDocumentTree: Boolean(browser),
    cases: scrapeVisibleCases(),
  };
}

async function performPageFetch(payload: PageFetchPayload): Promise<PageFetchResult> {
  const resolved = new URL(payload.url, window.location.href);
  if (resolved.origin !== UYAP_ORIGIN) {
    return {
      requestId: payload.requestId,
      ok: false,
      status: 0,
      error: 'Güvenlik engeli: yalnızca vatandas.uyap.gov.tr adresine istek yapılabilir.',
    };
  }

  try {
    const response = await fetch(resolved.toString(), {
      method: payload.method,
      credentials: 'include',
      cache: 'no-store',
      headers: payload.headers,
      body: payload.method === 'POST' ? payload.body : undefined,
    });

    const contentType = response.headers.get('content-type') ?? undefined;
    const contentDisposition = response.headers.get('content-disposition') ?? undefined;

    if (payload.responseType === 'json') {
      const jsonData = await response.json();
      return {
        requestId: payload.requestId,
        ok: response.ok,
        status: response.status,
        finalUrl: response.url || resolved.toString(),
        contentType,
        contentDisposition,
        jsonData,
      };
    }

    if (payload.responseType === 'arrayBuffer') {
      const buffer = await response.arrayBuffer();
      return {
        requestId: payload.requestId,
        ok: response.ok,
        status: response.status,
        finalUrl: response.url || resolved.toString(),
        contentType,
        contentDisposition,
        buffer,
      };
    }

    const textData = await response.text();
    return {
      requestId: payload.requestId,
      ok: response.ok,
      status: response.status,
      finalUrl: response.url || resolved.toString(),
      contentType,
      contentDisposition,
      textData,
    };
  } catch (err) {
    return {
      requestId: payload.requestId,
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// MAIN world'den gelen pasif ağ keşif olaylarını background'a ilet
window.addEventListener('message', (event) => {
  if (event.source !== window || event.origin !== window.location.origin) return;
  const data = event.data as
    | { source?: string; type?: string; payload?: ObservedNetworkRequest }
    | undefined;
  if (
    data?.source === SOURCE_FROM_PAGE &&
    data.type === 'DISCOVERY_EVENT' &&
    data.payload
  ) {
    const message: ExtensionMessage = {
      type: 'DISCOVERY_EVENT',
      payload: data.payload,
    };
    void chrome.runtime.sendMessage(message);
  }
});

// Side Panel / Background'dan gelen komutları karşıla
chrome.runtime.onMessage.addListener(
  (message: ExtensionMessage, _sender, sendResponse) => {
    if (message.type === 'SET_DISCOVERY_MODE') {
      window.postMessage(
        {
          source: SOURCE_TO_PAGE,
          type: 'SET_DISCOVERY_MODE',
          enabled: message.enabled,
        },
        window.location.origin
      );
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'GET_UYAP_PAGE_CONTEXT') {
      collectUyapPageContext()
        .then((context) => sendResponse({ ok: true, context }))
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: String(err) })
        );
      return true;
    }

    if (message.type === 'PAGE_FETCH_REQUEST') {
      performPageFetch(message.payload)
        .then((result) => sendResponse({ ok: true, result }))
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: String(err) })
        );
      return true;
    }

    return false;
  }
);

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountSidePanelLauncher, {
    once: true,
  });
} else {
  mountSidePanelLauncher();
}
