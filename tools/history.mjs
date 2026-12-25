// Archive a confirmed published commit, never the live DOM or the working copy.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const index = 'history/index.json';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
const read = path => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const blocked = () => JSON.parse(read('tools/blocked-versions.json'));

function enableDownload() {
  if (!/^https?:$/.test(location.protocol)) return;
  const link = document.createElement('a');
  link.setAttribute('href', location.pathname);
  link.download = 'rummy-500-' + RELEASE + '.html';
  link.dataset.text = 'download';
  link.textContent = messages[document.documentElement.lang].download;
  document.querySelector('dialog footer')?.prepend(link);
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || !event.cancelable || event.altKey || event.shiftKey ||
        event.ctrlKey === event.metaKey || event.key.toLowerCase() !== 's') return;
    event.preventDefault();
    if (!event.repeat) link.click();
  });
}

function scrubAllowedOfflineLinks(html) {
  return html
    .replaceAll('href="https://peterkuo.github.io/webApps/"', '')
    .replace(/href="https:\/\/peterkuo\.github\.io\/webApps\/feedback\/\?[^"]*"/g, '');
}

export function fixedHTML(html, version, license) {
  const scrubbed = scrubAllowedOfflineLinks(html);
  if (!/^v\d{3,}$/.test(version) || !html.includes("const RELEASE = '" + version + "';") ||
      !html.includes('<head>') || !html.includes('</body>') ||
      !license.trim() || !html.includes(license.trim().replaceAll('&', '&amp;').replaceAll('<', '&lt;')) ||
      /(?:href|src)\s*=|serviceWorker|goatcounter|\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket/i.test(scrubbed))
    throw Error('Review offline content and license before archiving ' + version);

  const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; base-uri 'none'; form-action 'none'";
  const isolated = html.replace(/rummy-500:v1:/g, 'archive:rummy-500:' + version + ':');
  return isolated.replace('<head>', '<head>\n  <meta http-equiv="Content-Security-Policy" content="' + policy + '">')
    .replace('</body>', () => '<script>\n(' + enableDownload.toString().replaceAll('\r\n', '\n') + ')();\n</script>\n</body>');
}

export function archiveRelease(commit) {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw Error('Expected full published commit ID');
  const source = file => git('show', commit + ':' + file).replaceAll('\r\n', '\n');
  const version = source('version.js').trim().match(/^const RELEASE = '(v\d{3,})';$/)?.[1];
  if (!version) throw Error('Unrecognized release at ' + commit);
  if (blocked().includes(version)) return [];
  const rows = JSON.parse(read(index));
  const file = 'history/' + version + '.html';
  const prior = rows.find(row => row.version === version);
  const date = git('show', '-s', '--format=%cs', commit).trim();
  const html = fixedHTML(source('offline.html'), version, source('LICENSE'));
  if (prior) {
    if (prior.commit !== commit || prior.date !== date || !existsSync(file) || read(file) !== html)
      throw Error('Conflicting or missing archive ' + version);
    return [];
  }
  if (existsSync(file) && read(file) !== html) throw Error('Refusing to overwrite ' + file);
  rows.push({ version, date, commit });
  rows.sort((a, b) => Number(b.version.slice(1)) - Number(a.version.slice(1)));
  writeFileSync(file, html);
  writeFileSync(index, JSON.stringify(rows, null, 2) + '\n');
  return [index, file];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const commit of process.argv.slice(2)) {
    if (!/^[0-9a-f]{40}$/.test(commit)) throw Error('Expected full published commit ID');
    git('merge-base', '--is-ancestor', commit, 'origin/main');
    console.log(commit, archiveRelease(commit));
  }
}
