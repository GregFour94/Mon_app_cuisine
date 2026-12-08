// Identité de la personne connectée.
// En ligne, Cloudflare Access ajoute à chaque requête un jeton signé (en-tête Cf-Access-Jwt-Assertion).
// Le Worker vérifie sa signature, son émetteur (TEAM_DOMAIN) et son audience (POLICY_AUD, une ou
// plusieurs valeurs séparées par des virgules) avant de faire confiance à l'e-mail qu'il contient.
// En développement local seulement (DEV_AUTH=1 et adresse localhost), l'en-tête x-dev-user suffit.
import { jwtVerify, createRemoteJWKSet } from 'jose';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
const keySets = new Map();

function remoteKeys(teamDomain) {
  if (!keySets.has(teamDomain)) {
    keySets.set(teamDomain, createRemoteJWKSet(new URL(teamDomain.replace(/\/$/, '') + '/cdn-cgi/access/certs')));
  }
  return keySets.get(teamDomain);
}

const cleanEmail = value => {
  const email = String(value || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '';
};

// Renvoie { email } ou null. options.jwks remplace les clés publiques de Cloudflare (tests).
export async function identify(request, env, options = {}) {
  const url = new URL(request.url);
  if (env.DEV_AUTH === '1' && LOCAL_HOSTS.has(url.hostname)) {
    const email = cleanEmail(request.headers.get('x-dev-user'));
    if (email) return { email };
  }

  const token = request.headers.get('cf-access-jwt-assertion');
  const teamDomain = String(env.TEAM_DOMAIN || '').replace(/\/$/, '');
  const audiences = String(env.POLICY_AUD || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!token || !teamDomain || !audiences.length) return null;
  try {
    const { payload } = await jwtVerify(token, options.jwks || remoteKeys(teamDomain), {
      issuer: teamDomain,
      audience: audiences
    });
    const email = cleanEmail(payload.email);
    return email ? { email } : null;
  } catch (e) {
    return null;
  }
}
