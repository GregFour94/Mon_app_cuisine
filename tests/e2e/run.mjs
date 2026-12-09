// Tests de bout en bout : démarre le site en local (wrangler dev, D1 et R2 simulés, connexion de
// développement), applique le schéma, puis pilote Chromium. Usage : npm run test:e2e [motif]
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const here = path.join(root, 'tests/e2e');
const port = 8799;
const baseURL = `http://localhost:${port}`;
const state = mkdtempSync(path.join(tmpdir(), 'cuisine-e2e-'));
const wrangler = path.join(root, 'node_modules/.bin/wrangler');
const globalRoot = execFileSync('npm', ['root', '-g']).toString().trim();
const { chromium } = await import(pathToFileURL(path.join(globalRoot, 'playwright/index.mjs')).href);

execFileSync(wrangler, ['d1', 'migrations', 'apply', 'mon-app-cuisine', '--local', '--persist-to', state], { cwd: root, stdio: 'ignore', env: { ...process.env, CI: '1' } });
const server = spawn(wrangler, ['dev', '--port', String(port), '--ip', '127.0.0.1', '--var', 'DEV_AUTH:1', '--persist-to', state], { cwd: root, env: { ...process.env, CI: '1' } });
let log = '';
server.stdout.on('data', d => { log += d; });
server.stderr.on('data', d => { log += d; });

async function waitForServer() {
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(baseURL + '/index.html')).ok) return; } catch (e) { /* pas encore prêt */ }
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error('wrangler dev ne démarre pas :\n' + log.slice(-2000));
}

// Appel direct à l'API au nom d'une personne (préparer des données de test).
async function api(user, method, urlPath, body) {
  const res = await fetch(baseURL + urlPath, {
    method,
    headers: { 'x-dev-user': user, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${urlPath} → ${res.status} ${JSON.stringify(data)}`);
  return data;
}

let failed = 0;
const filter = process.argv[2] || '';
try {
  await waitForServer();
  const browser = await chromium.launch();
  // Page ouverte au nom d'une personne : toutes ses requêtes portent l'en-tête de connexion de développement.
  const pageAs = async (user, viewport = { width: 1280, height: 900 }) => {
    const context = await browser.newContext({ baseURL, viewport, extraHTTPHeaders: { 'x-dev-user': user } });
    const page = await context.newPage();
    page.errors = [];
    page.on('pageerror', e => page.errors.push(e.message));
    page.on('dialog', d => d.dismiss());
    return page;
  };
  for (const file of readdirSync(here).filter(f => f.endsWith('.spec.mjs') && f.includes(filter)).sort()) {
    const { tests } = await import(pathToFileURL(path.join(here, file)).href);
    for (const [name, fn] of tests) {
      try {
        await fn({ pageAs, api, baseURL });
        console.log(`ok - ${file} › ${name}`);
      } catch (e) {
        failed++;
        console.log(`not ok - ${file} › ${name}\n  ${String(e.stack || e).split('\n').slice(0, 4).join('\n  ')}`);
      }
    }
  }
  await browser.close();
} finally {
  server.kill();
  rmSync(state, { recursive: true, force: true });
}
console.log(failed ? `# fail ${failed}` : '# all e2e tests passed');
process.exit(failed ? 1 : 0);
