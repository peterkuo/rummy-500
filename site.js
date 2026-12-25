'use strict';

// Preserve an active card game when updating an installed copy.
function canApplyUpdate() {
  if (typeof window !== 'undefined' && typeof window.rummy500CanRefresh === 'function') {
    return window.rummy500CanRefresh();
  }
  return true;
}

const fromCatalog = typeof location !== 'undefined' &&
  new URLSearchParams(location.search).get('from') === 'webApps';
const installedMode = !fromCatalog && (navigator.standalone === true ||
  matchMedia('(display-mode: standalone), (display-mode: minimal-ui)').matches);

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const button = document.getElementById('update');
  const status = document.getElementById('updateStatus');
  const workers = navigator.serviceWorker;
  workers.register('./sw.js', { updateViaCache: 'none' })
    .catch(error => console.warn('Offline cache unavailable', error));

  function report(key) {
    if (!status) return;
    status.dataset.text = key;
    status.textContent = (messages[document.documentElement.lang] || messages.en)[key];
  }

  if (!workers.controller) {
    workers.ready.then(reg => reg.active.postMessage(installedMode ? 'prime-installed' : 'prime-browser'))
      .catch(() => {});
  }
  const hint = document.querySelector('[data-text="browserUpdates"]');
  if (installedMode && hint) {
    hint.dataset.text = 'updates';
    hint.textContent = (messages[document.documentElement.lang] || messages.en).updates;
  }
  if (button) {
    button.hidden = !installedMode;
    button.onclick = async () => {
      if (button.disabled) return;
      button.disabled = true;
      report('checking');
      const channel = new MessageChannel();
      let timer;
      try {
        const version = await new Promise((resolve, reject) => {
          timer = setTimeout(reject, 30000);
          channel.port1.onmessage = event => resolve(event.data);
          workers.ready.then(reg => {
            reg.active.postMessage('check-and-update', [channel.port2]);
          }).catch(reject);
        });
        if (!Number.isInteger(version)) throw Error('Update unavailable');
        if (version <= Number(RELEASE.slice(1))) report('latest');
        else {
          report('updated');
          const dlg = document.getElementById('helpDialog');
          if (document.visibilityState === 'visible' && dlg && dlg.open && canApplyUpdate()) {
            location.replace(location.href);
          }
        }
      } catch {
        report('updateFailed');
      } finally {
        clearTimeout(timer);
        channel.port1.close();
        button.disabled = false;
      }
    };
  }
}

// Count public page visits only. Keep URL parameters and application data private.
(() => {
  const path = '/rummy-500/';
  if (typeof window === 'undefined' || location.origin !== 'https://peterkuo.github.io' ||
      (location.pathname !== path && location.pathname !== path + 'index.html') ||
      window.top !== window.self || !navigator.onLine) return;

  function countVisit() {
    if (document.visibilityState !== 'visible' || document.prerendering) return;
    document.removeEventListener('visibilitychange', countVisit);
    if (!navigator.onLine) return;
    const endpoint = 'https://taione.goatcounter.com/count?p=' + path +
      '&t=rummy-500&rnd=' + Math.random().toString(36).slice(2);
    fetch(endpoint, {
      mode: 'no-cors', credentials: 'omit', referrerPolicy: 'origin',
      cache: 'no-store'
    }).catch(() => {});
  }
  document.addEventListener('visibilitychange', countVisit);
  countVisit();
})();
// End page count.

(() => {
  if (typeof window === 'undefined' || location.origin !== 'https://peterkuo.github.io' ||
      !['/rummy-500/', '/rummy-500/index.html'].includes(location.pathname)) return;
  const labels = {
    en: 'Online page views only', 'zh-TW': '只統計線上頁面瀏覽', 'zh-CN': '仅统计在线页面浏览',
    ja: 'オンラインのページ閲覧のみ', ko: '온라인 페이지 조회만 집계',
    es: 'Solo visitas en línea', pt: 'Apenas visitas online', fr: 'Consultations en ligne uniquement',
    de: 'Nur Online-Seitenaufrufe', it: 'Solo visualizzazioni online', ru: 'Только просмотры онлайн',
    tr: 'Yalnızca çevrimiçi sayfa görüntülemeleri', ar: 'مشاهدات الصفحة عبر الإنترنت فقط',
    hi: 'केवल ऑनलाइन पेज व्यू', bn: 'শুধু অনলাইন পৃষ্ঠা দর্শন',
    id: 'Hanya kunjungan halaman daring', vi: 'Chỉ đếm lượt xem trực tuyến', th: 'นับเฉพาะการเข้าชมหน้าออนไลน์'
  };
  function notice() {
    const status = document.getElementById('updateStatus');
    if (!status) return;
    const note = document.createElement('small');
    note.dir = 'auto';
    note.style.display = 'block';
    note.style.overflowWrap = 'anywhere';
    function translate() {
      const lang = document.documentElement.lang.replace(/^zh-Hant.*$/, 'zh-TW').replace(/^zh-Hans.*$/, 'zh-CN');
      note.textContent = (labels[lang] || labels.en) + ' · GoatCounter';
    }
    translate();
    status.after(note);
    new MutationObserver(translate).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', notice, { once: true });
  else notice();
})();
