// Application installable sur téléphone (Android et iPhone) et ordinateur.
// Chargé par toutes les pages : enregistre le « service worker » (sw.js), et sur l'accueil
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

  document.addEventListener('DOMContentLoaded', () => {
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
