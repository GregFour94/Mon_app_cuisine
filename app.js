// Application installable sur téléphone (Android et iPhone) et ordinateur.
// Chargé par toutes les pages : enregistre le « service worker » (sw.js), affiche un bandeau
// quand la page montre les données gardées sur l'appareil (sans réseau), et sur l'accueil
// affiche l'encart « Installer l'application » adapté au téléphone.
(() => {
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => { /* connexion expirée ou navigateur trop ancien : le site marche comme avant */ });
    });
  }

  const installed = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ua = navigator.userAgent;
  // Les iPad récents se présentent comme des Mac : on les reconnaît à l'écran tactile.
  const apple = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const android = /Android/.test(ua);
  let prompt = null;

  function show() {
    const box = document.getElementById('install');
    if (!box) return;
    const mode = installed() ? null : prompt ? 'prompt' : apple ? 'apple' : android ? 'android' : null;
    box.hidden = !mode;
    box.querySelectorAll('[data-install]').forEach(part => { part.hidden = part.dataset.install !== mode; });
  }

  // Chrome, Edge, Samsung Internet… proposent l'installation en un clic : on garde la proposition pour notre bouton.
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    prompt = e;
    show();
  });
  window.addEventListener('appinstalled', () => {
    prompt = null;
    const box = document.getElementById('install');
    if (box) box.querySelectorAll('[data-install]').forEach(part => { part.hidden = part.dataset.install !== 'done'; });
  });

  // Bandeau en bas de l'écran quand la page montre les données gardées sur l'appareil (pas de réseau).
  let banner = null;
  let savedAt = '';
  function offlineBanner() {
    if (!banner) {
      const style = document.createElement('style');
      style.textContent = '.hors-ligne{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(14px + env(safe-area-inset-bottom,0px));' +
        'z-index:50;display:flex;gap:10px;align-items:center;justify-content:space-between;width:min(520px,calc(100% - 24px));padding:10px 12px 10px 16px;border-radius:16px;' +
        'background:#0b1a3a;color:#e6eeff;font:500 0.92rem/1.3 Figtree,system-ui,sans-serif;box-shadow:0 10px 30px -10px rgba(0,0,0,.5)}' +
        '.hors-ligne[hidden]{display:none}.hors-ligne button{border:0;border-radius:999px;padding:6px 12px;font:600 0.9rem Figtree,system-ui,sans-serif;cursor:pointer;background:#1f5bff;color:#fff}' +
        '.hors-ligne button.fermer{background:transparent;color:#9fb2d9;padding:6px 8px}';
      document.head.append(style);
      banner = document.createElement('div');
      banner.className = 'hors-ligne';
      banner.setAttribute('role', 'status');
      document.body.append(banner);
    }
    const when = savedAt ? new Date(savedAt) : null;
    const date = when && !isNaN(when) ? ' · données du ' + when.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) +
      ', ' + when.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '';
    const text = document.createElement('span');
    const buttons = [];
    if (navigator.onLine === false) {
      text.textContent = 'Hors connexion' + date;
    } else {
      text.textContent = (savedAt ? 'Le serveur ne répond pas' + date : 'Le réseau est revenu');
      const reload = document.createElement('button');
      reload.type = 'button';
      reload.textContent = 'Recharger';
      reload.addEventListener('click', () => location.reload());
      buttons.push(reload);
    }
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'fermer';
    close.textContent = '✕';
    close.setAttribute('aria-label', 'Fermer');
    close.addEventListener('click', () => { banner.hidden = true; });
    buttons.push(close);
    banner.replaceChildren(text, ...buttons);
    banner.hidden = false;
  }
  window.addEventListener('cuisine:hors-ligne', e => { savedAt = e.detail; offlineBanner(); });
  // Le réseau revient pendant qu'on regarde les données gardées : proposer de recharger.
  window.addEventListener('online', () => { if (banner) { savedAt = ''; offlineBanner(); } });
  window.addEventListener('offline', () => { if (banner) offlineBanner(); });

  // Version de test (prévisualisation d'une branche) : la fiche de l'application le dit (voir server/worker.js).
  // On change alors le nom et l'icône que l'iPhone reprend à l'installation, et on affiche un bandeau.
  async function markTest() {
    let data = null;
    try {
      const res = await fetch('/manifest.webmanifest', { credentials: 'same-origin' });
      data = res.ok ? await res.json() : null;
    } catch (e) { return; }
    if (!data || data.variante !== 'test') return;
    const set = (selector, attr, value) => { const node = document.querySelector(selector); if (node) node.setAttribute(attr, value); };
    set('meta[name="apple-mobile-web-app-title"]', 'content', data.short_name);
    set('link[rel="apple-touch-icon"]', 'href', 'icons/test/apple-touch-icon.png');
    set('link[rel="icon"]', 'href', 'icons/test/icon.svg');
    set('meta[name="theme-color"]', 'content', data.theme_color);
    if (!document.title.startsWith('[TEST]')) document.title = '[TEST] ' + document.title;
    document.querySelectorAll('.install img').forEach(img => { img.src = 'icons/test/icon-192.png'; });
    const strip = document.createElement('div');
    strip.className = 'version-test';
    strip.setAttribute('role', 'note');
    strip.textContent = 'Version de test · données d\'essai, pas tes vraies recettes';
    strip.style.cssText = 'background:#e8590c;color:#fff;text-align:center;padding:6px 12px;' +
      'padding-top:calc(6px + env(safe-area-inset-top, 0px));font:600 0.85rem/1.3 Figtree,system-ui,sans-serif;';
    document.body.prepend(strip);
  }

  document.addEventListener('DOMContentLoaded', () => {
    markTest();
    show();
    const button = document.getElementById('install-button');
    if (button) button.addEventListener('click', async () => {
      if (!prompt) return;
      const p = prompt;
      prompt = null;
      await p.prompt();
      await p.userChoice.catch(() => null);
      show();
    });
  });
})();
