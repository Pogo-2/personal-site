// "Get in touch" buttons open a small contact card (#contact-card in
// index.html) instead of going straight to mailto:. Many visitors use webmail
// with no mail app set up, and for them a mailto: link does nothing visible.
// The card shows the address, a Copy button and an "Open mail app" link.
//
// Uses the native popover API: it gives the card the top layer, Escape and
// click-outside to close, for free. Browsers without it keep the plain
// mailto: link.

const card = () => document.getElementById('contact-card');

/** Whether "Get in touch" opens the card here (popover API available). */
export const contactCardSupported = () => typeof HTMLElement.prototype.showPopover === 'function';

let open = false;

/** Whether the contact card is open (so Escape closes it, not the page). */
export const contactCardOpen = () => open;

export function initContact() {
  const el = card();
  if (!el || !contactCardSupported()) return;

  let opener = null;
  el.addEventListener('toggle', (e) => {
    open = e.newState === 'open';
    // Put focus back where it was, as a dialog would.
    if (!open && opener?.isConnected) opener.focus();
  });

  // Delegated, so the buttons on pages loaded later (Experience, Projects,
  // Hire me) open it too. Only the big "Get in touch" buttons (and links
  // marked data-contact): an email address written out as a link already
  // shows what to copy.
  document.addEventListener('click', (e) => {
    const link = e.target.closest('a.button[href^="mailto:"], a[data-contact]');
    if (!link || el.contains(link)) return;
    // Let modified clicks (open in new tab/window) do their usual thing.
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    opener = link;
    // "Open mail app" uses the opener's address and subject (a reply to a
    // post gets "Re: your post" rather than "Contract enquiry").
    const mailApp = el.querySelector('a[href^="mailto:"]');
    if (mailApp) mailApp.href = link.href;
    el.showPopover();
    el.querySelector('[data-copy]')?.focus();
  });
}

/**
 * "Copy email" buttons (data-copy="text"), anywhere on the page: copy, and
 * say so for a moment. Without clipboard access, show the text to copy by hand.
 */
export function initCopyButtons() {
  document.addEventListener('click', async (e) => {
    const button = e.target.closest('[data-copy]');
    if (!button) return;
    const label = button.dataset.label ?? button.textContent;
    button.dataset.label = label;
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      button.textContent = 'Copied ✓';
    } catch {
      button.textContent = button.dataset.copy;
    }
    clearTimeout(button.resetTimer);
    button.resetTimer = setTimeout(() => { button.textContent = label; }, 1800);
  });
}
