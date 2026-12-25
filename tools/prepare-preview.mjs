import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { buildOffline } from './offline.mjs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: 'pipe' }).trim();
const read = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
const source = 'version.js';

function versionOf(text) {
  const match = text.trim().match(/^const RELEASE = '(v\d+)';$/);
  if (!match) throw Error('Unrecognized version.js');
  return match[1];
}

export function nextVersion(previous) {
  const number = previous === null ? 0n : BigInt(versionOf(previous).slice(1));
  return 'v' + String(number + 1n).padStart(3, '0');
}

export function preparePreview() {
  const content = read(source);
  const current = versionOf(content);
  let previous = null;
  if (existsSync('.git')) {
    const remote = git('branch', '-r', '--list', 'origin/main', '--format=%(objectname)');
    if (remote) {
      git('merge-base', '--is-ancestor', remote, 'HEAD');
      if (remote === git('rev-parse', 'HEAD') && !git('status', '--porcelain')) {
        return current;
      }
      previous = git('show', remote + ':' + source);
    }
  }
  const candidate = nextVersion(previous);
  if (current !== candidate) {
    if (previous === null || current !== versionOf(previous)) {
      throw Error('Check origin/main and the local preview version. Refusing to overwrite ' + current);
    }
    writeFileSync(source, content.replace("const RELEASE = '" + current + "';", "const RELEASE = '" + candidate + "';"));
  }
  buildOffline();
  return candidate;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log('Preview', preparePreview());
}
