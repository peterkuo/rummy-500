const codes = 'en zh-TW zh-CN ja ko es pt fr de it ru tr ar hi bn id vi th'.split(' ');
const scripts = {
  'zh-TW': /\p{Script=Han}/u, 'zh-CN': /\p{Script=Han}/u,
  ja: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u,
  ko: /\p{Script=Hangul}/u, ru: /\p{Script=Cyrillic}/u, ar: /\p{Script=Arabic}/u,
  hi: /\p{Script=Devanagari}/u, bn: /\p{Script=Bengali}/u, th: /\p{Script=Thai}/u
};
const normalize = text => text.normalize('NFKC').trim().toLowerCase();
const localNames = new Set(['de:Timer', 'it:Timer']);
function isProjectId(text, code, project) {
  if (normalize(text) !== normalize(project)) return false;
  return !((code === 'en' || localNames.has(code + ':' + text.trim())) && /^[a-z]+$/.test(project) &&
    text.trim() === project[0].toUpperCase() + project.slice(1));
}

export function validateDirectoryNames(labels, project = 'rummy-500') {
  const problems = [];
  if (!labels || typeof labels !== 'object' || Array.isArray(labels))
    throw Error('Expected a locale map in tools/directory-names.json');
  for (const code of Object.keys(labels)) {
    if (!codes.includes(code)) problems.push(code + ' (unexpected locale)');
  }
  for (const code of codes) {
    const text = labels[code];
    if (typeof text !== 'string' || !text.trim()) {
      problems.push(code + ' (missing)');
    } else if (text.length > 100 || /[\x00-\x1f<>|\[\]]|localhost|127\.0\.0\.1|192\.168\.|https?:|[\\/]/i.test(text)) {
      problems.push(code + ' (invalid text)');
    } else if (isProjectId(text, code, project) || /^__\w+__$/.test(text.trim())) {
      problems.push(code + ' (project ID or placeholder)');
    } else if (scripts[code] && !scripts[code].test(text)) {
      problems.push(code + ' (add a local-language description)');
    }
  }
  if (problems.length)
    throw Error('Check public labels in tools/directory-names.json: ' + problems.join(', '));
}
