import { isStorageOk, read, write } from '../core/storage.js';

const KEY = 'bt:v1:nostats';
const toggle = document.getElementById('stats-switch');
const note = document.getElementById('stats-note');

const signal = Boolean(navigator.globalPrivacyControl);
const blocked = !isStorageOk();

function render() {
  const counted = !signal && !blocked && read(KEY) !== true;
  toggle.setAttribute('aria-checked', String(counted));
  toggle.disabled = signal || blocked;
  if (signal) note.textContent = 'Your browser asks websites not to share your information (Global Privacy Control), so your visits aren’t counted.';
  else if (blocked) note.textContent = 'Your browser doesn’t let this site save anything, so your visits aren’t counted.';
  else note.textContent = counted ? 'Your visits are counted.' : 'Your visits aren’t counted.';
}

toggle.addEventListener('click', () => {
  const saved = write(KEY, toggle.getAttribute('aria-checked') === 'true');
  render();
  if (!saved) note.textContent = 'Your browser couldn’t save that choice. Free up some space on your device, then try again.';
});

render();
document.getElementById('stats-choice').hidden = false;
