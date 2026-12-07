/**
 * Margin as an installed, offline app: registers the service worker (sw.js),
 * offers a new version when one is ready, and offers to install the app.
 *
 * A new version is downloaded in the background and waits; the reader
 * chooses when to reload into it, and nothing is lost by reloading, since
 * everything is saved as it changes.
 */

import { $ } from './dom.js';

/** How often an app left open checks for a new version, when it comes back into view. */
const UPDATE_CHECK_MS = 60 * 60 * 1000;

let installPrompt = null;
let updating = false;

/** Whether the service worker serves the app, so it opens without a connection. */
export const worksOffline = () => Boolean(navigator.serviceWorker?.controller);

/** Running as an installed app rather than in a browser tab. */
const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

/** iPhone and iPad Safari install from the Share menu; they never offer an install prompt. */
const isAppleMobile = () => /iP(hone|ad|od)/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function offerUpdate(worker) {
  $('updateBar').hidden = false;
  $('updateNow').onclick = () => {
    updating = true;
    $('updateNow').disabled = true;
    worker.postMessage({ type: 'update' });
  };
}

async function registerServiceWorker() {
  let registration;
  try {
    registration = await navigator.serviceWorker.register('sw.js');
  } catch (error) {
    // Private windows in some browsers refuse; the app still works online.
    console.warn('Margin will not work offline:', error);
    return;
  }
  // A browser blocking service workers may answer with none.
  if (!registration) return;
  const hasController = () => Boolean(navigator.serviceWorker.controller);
  if (registration.waiting && hasController()) offerUpdate(registration.waiting);
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing;
    worker?.addEventListener('statechange', () => {
      // Without a controller this is the first install, which takes over by itself.
      if (worker.state === 'installed' && hasController()) offerUpdate(worker);
    });
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (updating) location.reload();
  });

  let lastCheck = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || Date.now() - lastCheck < UPDATE_CHECK_MS) return;
    lastCheck = Date.now();
    registration.update().catch(() => {});
  });
}

/** Shows the install button where the browser offers installing, or how to install on iPhone and iPad. */
function offerInstall() {
  if (isInstalled()) return;
  if (isAppleMobile()) {
    $('installHint').hidden = false;
    return;
  }
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    $('install').hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    $('install').hidden = true;
  });
  $('install').onclick = async () => {
    if (!installPrompt) return;
    const prompt = installPrompt;
    installPrompt = null;
    // A prompt can be shown once; the browser offers a new one later if it wants to.
    $('install').hidden = true;
    await prompt.prompt();
  };
}

export function initOffline() {
  offerInstall();
  if ('serviceWorker' in navigator) registerServiceWorker();
}
