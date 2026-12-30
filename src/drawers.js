/** The library (left), notebook and dictation (right) drawers. One is open at a time. */

import { $ } from './dom.js';
import { closeTranslation } from './translation-popup.js';

/** Each drawer and the header button that opens it. */
const DRAWERS = { libraryPanel: 'libraryToggle', notesPanel: 'notesToggle', dictatePanel: 'dictateToggle' };
/** What to do when a drawer closes, by drawer. */
const closing = {};

/** Calls `callback` whenever the drawer `panelId` closes. */
export const onDrawerClosed = (panelId, callback) => { closing[panelId] = callback; };

export const isDrawerOpen = () => !$('scrim').hidden;

export function openDrawer(panelId) {
  closeTranslation();
  closeDrawers();
  $(panelId).hidden = false;
  $('scrim').hidden = false;
  $(DRAWERS[panelId]).setAttribute('aria-expanded', 'true');
  $(panelId).querySelector('button').focus();
}

/** Closes any open drawer; `restoreFocus` returns focus to its header button. */
export function closeDrawers({ restoreFocus = false } = {}) {
  for (const [panelId, toggleId] of Object.entries(DRAWERS)) {
    const wasOpen = !$(panelId).hidden;
    $(panelId).hidden = true;
    $(toggleId).setAttribute('aria-expanded', 'false');
    if (wasOpen) closing[panelId]?.();
    if (wasOpen && restoreFocus) $(toggleId).focus();
  }
  $('scrim').hidden = true;
}

export function initDrawers() {
  $('closeLibrary').onclick = () => closeDrawers({ restoreFocus: true });
  $('closeNotes').onclick = () => closeDrawers({ restoreFocus: true });
  $('closeDictate').onclick = () => closeDrawers({ restoreFocus: true });
  $('scrim').onclick = () => closeDrawers();
}
