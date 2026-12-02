// Puts the version at the right end of the mode bar on every page.
// Separate from version.js so that stays a plain constant with no DOM.
import { VERSION } from './version.js';

const bar = document.querySelector('.modebar');
if (bar) {
  const span = document.createElement('span');
  span.className = 'ver';
  span.textContent = `v${VERSION}`;
  bar.append(span);
}
