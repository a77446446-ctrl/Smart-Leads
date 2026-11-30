import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const strict = process.argv.includes('--strict');
const excluded = new Set(['node_modules', '.next', '.git']);
const localDevEnvFiles = new Set(['.env.local', '.env.operator.local']);
const debugArtifactFiles = new Set(['output.txt', 'error.txt', 'last_error.txt', 'leads_check.json', 'script_dump.js']);
const buildExcludes = new Set(['sessions', 'backups', 'debug_screenshots', '.venv', 'uploads', 'data', '.next-commercial', 'runtime-preview-test']);
const requiredIgnoreRules = [
  '.env',
  '.env.*',
  '.venv',
  'data',
  'sessions',
  'backups',
  'uploads',
  'public/uploads',
  'debug_screenshots',
  '__pycache__',
  '*.log',
  '.next-commercial',
  'runtime-preview-test',
];

function normalizeRule(line) {
  return line.trim().replace(/^\/+/, '').replace(/\/+$/, '').replace(/^\*\*\/+/, '');
}

async function readIgnoreSet(filename) {
  const content = await readFile(path.join(root, filename), 'utf8');
  return new Set(
    content
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(line => line && !line.startsWith('#') && !line.startsWith('!'))
      .map(normalizeRule),
  );
}

const [dockerRules, gitRules] = await Promise.all([
  readIgnoreSet('.dockerignore'),
  readIgnoreSet('.gitignore'),
]);

const violations = [];

for (const rule of requiredIgnoreRules) {
  if (!dockerRules.has(rule)) violations.push(`.dockerignore (отсутствует исключение: ${rule})`);
}
for (const rule of ['.env.*', '.venv', 'data', 'sessions', 'backups', 'debug_screenshots', '__pycache__', '*.log', '.next-commercial', 'runtime-preview-test', 'public/uploads']) {
  if (!gitRules.has(rule)) violations.push(`.gitignore (отсутствует исключение: ${rule})`);
}

async function walk(directory, relative = '') {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) {
      violations.push(name);
      continue;
    }
    if (excluded.has(entry.name) && entry.isDirectory()) continue;

    if (entry.isDirectory()) {
      if (!relative && entry.name === '.venv' && !strict) continue;
      if ((!relative && buildExcludes.has(entry.name))
        || name === 'public/uploads'
        || entry.name === '__pycache__'
        || entry.name === '.pytest_cache') {
        violations.push(name);
      } else {
        await walk(path.join(directory, entry.name), name);
      }
      continue;
    }

    if (!relative && !strict && localDevEnvFiles.has(entry.name)) continue;

    if ((entry.name.startsWith('.env') && entry.name !== '.env.example')
      || (!relative && debugArtifactFiles.has(entry.name))
      || /\.(db|sqlite|sqlite3|log|pyc|rar|zip)(-|$)/i.test(entry.name)) {
      violations.push(name);
    }
  }
}

await walk(root);

if (violations.length) {
  console.error('Перед поставкой исключите приватные файлы, логи и временные кэши:\n' + violations.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Правила сборки и рабочая папка чисты: лишние логи, кэши и незащищённые приватные файлы не обнаружены.');
}
