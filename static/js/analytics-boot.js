// Starts the scripts that the pages without main.js need (the plain page
// copies, the résumé and the 404 page): analytics (see analytics.js), and the
// "Get in touch" card and copy buttons (see contact.js).
import { initAnalytics } from './analytics.js';
import { initContact, initCopyButtons } from './contact.js';
import { addCopyButtons } from './code-copy.js';

initContact();
initCopyButtons();
addCopyButtons(); // code blocks on the plain post pages
initAnalytics();
