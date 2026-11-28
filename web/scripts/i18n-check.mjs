// Checks the interface translation: every Ukrainian text in src must be passed through t()
// (or be a label in lib/labels.ts, which translates its own values) and must have an English translation.
// Usage: npm run i18n:check
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve('src');
const CYRILLIC = /[А-ЯҐЄІЇа-яґєії]/;
// The language's own name and the dictionary itself stay as they are
const SKIP_FILES = new Set(['lib/i18n.ts', 'lib/messages/en.ts']);
// Files whose Ukrainian values are translated by helpers when read
const LABEL_FILES = new Set(['lib/labels.ts']);

async function files(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await files(p)));
    else if (/\.(tsx?|mjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Keys of the English dictionary, read from the object literal in lib/messages/en.ts */
async function englishKeys() {
  const src = await readFile('src/lib/messages/en.ts', 'utf8');
  const keys = new Set();
  for (const m of src.matchAll(/^\s*(['"])((?:\\.|(?!\1).)*)\1\s*:/gm)) keys.add(m[2].replace(/\\(['"\\])/g, '$1'));
  return keys;
}

/** Removes the code parts of a template literal body, including nested braces. */
function stripExpressions(body) {
  let out = '';
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '$' && body[i + 1] === '{') {
      let depth = 1;
      i += 2;
      while (i < body.length && depth) {
        if (body[i] === '{') depth++;
        else if (body[i] === '}') depth--;
        i++;
      }
      i--;
    } else out += body[i];
  }
  return out;
}

const en = await englishKeys();
const missing = new Map();
const unwrapped = [];
for (const file of await files(root)) {
  const rel = path.relative(root, file).replaceAll('\\', '/');
  if (SKIP_FILES.has(rel)) continue;
  let src = await readFile(file, 'utf8');
  // Comments are not shown to users
  src = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:])\/\/.*$/gm, '$1');
  // Server error texts shown in the Ukrainian interface stay Ukrainian on purpose
  const errorMap = rel === 'lib/labels.ts' ? [src.indexOf('const ERROR_TRANSLATIONS'), src.indexOf('export const OPTIMIZATION_METHOD_LABELS')] : null;
  const lineOf = (i) => src.slice(0, i).split('\n').length;

  for (const m of src.matchAll(/(['"`])((?:\\.|(?!\1)[^\\])*?)\1/g)) {
    const text = m[2];
    const literal = m[1] === '`' ? stripExpressions(text) : text;
    if (!CYRILLIC.test(literal)) continue;
    if (errorMap && ((m.index > errorMap[0] && m.index < errorMap[1]) || text.startsWith('Новий код можна запросити'))) continue;
    const before = src.slice(Math.max(0, m.index - 40), m.index);
    const wrapped = /\bt\(\s*$/.test(before) || LABEL_FILES.has(rel);
    const key = text.replace(/\\(['"\\])/g, '$1');
    if (!wrapped) unwrapped.push(`${rel}:${lineOf(m.index)}  ${text}`);
    else if (!en.has(key)) missing.set(key, `${rel}:${lineOf(m.index)}`);
  }
  // t() calls nested in template literals are skipped above, so every t('...') key is checked once more
  for (const m of src.matchAll(/\bt\(\s*(['"])((?:\\.|(?!\1)[^\\])*?)\1/g)) {
    const key = m[2].replace(/\\(['"\\])/g, '$1');
    if (CYRILLIC.test(key) && !en.has(key)) missing.set(key, `${rel}:${lineOf(m.index)}`);
  }
  // Text written straight into JSX: <Text>Скасувати</Text>
  for (const m of src.matchAll(/>([^<>{}`'"]*?[А-ЯҐЄІЇа-яґєії][^<>{}`'"]*?)</g)) {
    unwrapped.push(`${rel}:${lineOf(m.index)}  ${m[1].trim()}`);
  }
}

for (const u of unwrapped) console.log(`not in t(): ${u}`);
for (const [text, where] of missing) console.log(`no English: ${where}  ${text}`);
console.log(`\n${unwrapped.length} texts outside t(), ${missing.size} without English translation`);
process.exit(unwrapped.length || missing.size ? 1 : 0);
