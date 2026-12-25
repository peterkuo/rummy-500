import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { archiveRelease } from './history.mjs';
import { nextVersion } from './prepare-preview.mjs';
export { nextVersion };
import { validateDirectoryNames } from './directory-names.mjs';

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] }).trim();
}

export const directoryTool = new URL('../../webapp-kit/tools/public-directory.mjs', import.meta.url);

function syncDirectory() {
  const origin = git('remote', 'get-url', 'origin');
  if (!/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)/i.test(origin)) return;
  if (/\/webApps(?:\.git)?$/i.test(origin)) return;
  const script = fileURLToPath(directoryTool);
  if (!existsSync(script)) throw Error('App pushed. Restore the sibling webapp-kit and retry to sync the public directory.');
  execFileSync(process.execPath, [script], { stdio: 'inherit' });
}

function publish() {
  process.chdir(fileURLToPath(new URL('../', import.meta.url)));
  if (git('branch', '--show-current') !== 'main' || git('status', '--porcelain')) {
    throw Error('Commit the intended changes on main before publishing.');
  }
  validateDirectoryNames(JSON.parse(readFileSync('tools/directory-names.json', 'utf8')), 'rummy-500');
  const heads = git('ls-remote', '--heads', 'origin');
  const hasMain = heads.split('\n').some(row => row.endsWith('\trefs/heads/main'));
  if (heads && !hasMain) throw Error('Remote already has another branch. Check destination.');
  if (hasMain) git('fetch', 'origin', 'main');
  const remote = hasMain ? git('rev-parse', 'FETCH_HEAD') : null;
  if (remote === git('rev-parse', 'HEAD')) {
    console.log('Already published at', remote);
    return syncDirectory();
  }
  if (remote) git('merge-base', '--is-ancestor', remote, 'HEAD');
  const prior = remote && git('ls-tree', '--name-only', remote, '--', 'version.js')
    ? git('show', remote + ':version.js') : null;
  const release = nextVersion(prior);
  const source = "const RELEASE = '" + release + "';";
  if (readFileSync('version.js', 'utf8').trim() !== source) {
    throw Error('Prepare and review ' + release + ' with node tools/prepare-preview.mjs before publishing');
  }
  const releaseFiles = prior ? archiveRelease(remote) : [];
  execFileSync(process.execPath, ['--test', 'tools/verify.mjs'], { stdio: 'inherit' });
  if (releaseFiles.length && git('status', '--porcelain', '--', ...releaseFiles)) {
    git('add', '--', ...releaseFiles);
    git('diff', '--cached', '--check');
    const identity = [];
    const settings = git('config', '--name-only', '--list').split('\n');
    if (!settings.includes('user.name')) identity.push('-c', 'user.name=TaiOne');
    if (!settings.includes('user.email')) identity.push('-c', 'user.email=taione@users.invalid');
    git(...identity, 'commit', '-m', 'release: ' + release, '--', ...releaseFiles);
  }
  git('push', '-u', 'origin', 'main');
  const sha = git('rev-parse', 'HEAD');
  if (git('ls-remote', 'origin', 'refs/heads/main').split(/\s/)[0] !== sha) {
    throw Error('The remote HEAD could not be verified.');
  }
  console.log(release, sha);
  syncDirectory();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) publish();
