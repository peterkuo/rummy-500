'use strict';

// Only fetch the list on demand. Each archived HTML is independent of the app cache.
(() => {
  const panel = document.getElementById('versions');
  if (!panel) return;
  const list = document.getElementById('pastVersions');
  const notice = document.getElementById('versionNotice');
  const more = document.getElementById('allVersions');
  const recent = 3;
  let rows = [], state = '', expanded = false;
  const number = version => Number(version.slice(1));
  const make = (tag, text) => {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  };

  function render() {
    const lang = document.documentElement.lang;
    const words = messages[lang] || messages.en;
    notice.textContent = state ? words[state] : '';
    notice.hidden = !state;
    more.hidden = rows.length <= recent || expanded;
    list.replaceChildren();
    for (const { version, date } of rows.slice(0, expanded ? rows.length : recent)) {
      const row = document.createElement('li');
      const meta = document.createElement('div');
      const stamp = make('time', date);
      stamp.dateTime = date;
      const tag = make('bdi', version);
      tag.dir = stamp.dir = 'ltr';
      meta.append(tag, stamp);
      const path = './history/' + version + '.html';
      const open = make('a', words.openPast);
      open.setAttribute('href', path + '?lang=' + encodeURIComponent(lang));
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      const download = make('a', words.savePast);
      download.setAttribute('href', path);
      download.download = 'rummy-500-' + version + '.html';
      for (const link of [open, download]) link.setAttribute('aria-label', link.textContent + ' ' + version);
      const actions = document.createElement('span');
      actions.append(open, download);
      row.append(meta, actions);
      list.append(row);
    }
  }

  async function load() {
    if (!panel.open || state === 'pastLoading') return;
    expanded = false;
    rows = [];
    state = 'pastLoading';
    render();
    const request = new AbortController();
    const timer = setTimeout(() => request.abort(), 10000);
    try {
      const response = await fetch('./history/index.json', { cache: 'no-store', signal: request.signal });
      if (!response.ok) throw Error();
      const releases = await response.json();
      if (!Array.isArray(releases) || releases.some(item => typeof item?.version !== 'string' || typeof item.date !== 'string' ||
          !/^v\d{3,}$/.test(item.version) ||
          !/^\d{4}-\d{2}-\d{2}$/.test(item.date))) throw Error();
      rows = releases.filter(item => number(item.version) < number(RELEASE));
      state = rows.length ? '' : 'pastEmpty';
    } catch {
      state = 'pastUnavailable';
    } finally {
      clearTimeout(timer);
      render();
    }
  }
  const active = document.getElementById('activeVersion');
  if (active) active.textContent = RELEASE;
  panel.addEventListener('toggle', load);
  more.onclick = () => {
    expanded = true;
    render();
    list.children[recent]?.querySelector('a')?.focus({ preventScroll: true });
  };
  new MutationObserver(() => { if (panel.open) render(); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
})();
