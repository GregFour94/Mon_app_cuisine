// Environnement de test local : vraie D1 et vrai R2 simulés par Wrangler (Miniflare),
// en mémoire, avec le schéma de migrations/ appliqué. Rien n'est envoyé à Cloudflare.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { getPlatformProxy } from 'wrangler';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// Découpe un fichier SQL en instructions (les commentaires « -- » sont retirés).
function statements(sql) {
  return sql.replace(/--[^\n]*/g, '').split(';').map(s => s.trim()).filter(Boolean);
}

export async function createTestEnv(extra = {}) {
  const proxy = await getPlatformProxy({
    configPath: path.join(root, 'wrangler.jsonc'),
    persist: false,
    remoteBindings: false,
    envFiles: []
  });
  const env = { ...proxy.env, DEV_AUTH: '1', TEAM_DOMAIN: '', POLICY_AUD: '', ...extra };
  const dir = path.join(root, 'migrations');
  for (const file of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    const sql = readFileSync(path.join(dir, file), 'utf8');
    await env.DB.batch(statements(sql).map(s => env.DB.prepare(s)));
  }
  return { env, dispose: () => proxy.dispose() };
}

// Envoie une requête au Worker comme le ferait le navigateur de « user » en local.
// body : objet (envoyé en JSON) ou Uint8Array / ArrayBuffer (envoyé tel quel, ex. une photo).
export async function call(worker, env, method, urlPath, { user, body, headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (user) init.headers['x-dev-user'] = user;
  if (body instanceof Uint8Array || body instanceof ArrayBuffer) {
    init.body = body;
    init.headers['content-type'] ??= 'image/jpeg';
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['content-type'] = 'application/json';
  }
  const res = await worker.fetch(new Request('http://localhost' + urlPath, init), env);
  const type = res.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await res.json() : new Uint8Array(await res.arrayBuffer());
  return { status: res.status, data, headers: res.headers };
}
