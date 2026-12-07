// Personalised links for job applications: bengermany.com/?for=Acme%20Corp
// greets that company on the home view, and tags "Get in touch" emails with
// its name, so a reply is easy to place. Without ?for= nothing changes.

const MAX_LENGTH = 40;

/** The company name from ?for=, cleaned up, or null. */
export function companyFromUrl(search = location.search) {
  const raw = new URLSearchParams(search).get('for');
  if (!raw) return null;
  // Letters (any language), digits, spaces and a little punctuation only.
  const name = raw.replace(/[^\p{L}\p{N} &.,'’-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, MAX_LENGTH).trim();
  return name || null;
}

/** Apply the greeting and email tagging, if the URL names a company. */
export function initGreeting() {
  const company = companyFromUrl();
  if (!company) return;

  const line = document.querySelector('.hero .availability');
  if (line) {
    const dot = line.querySelector('.dot');
    line.replaceChildren(...(dot ? [dot] : []), document.createTextNode(`Hello, ${company}: available for contract work`));
    line.classList.add('greeting');
  }

  // Every "Contract enquiry" email link, including ones in pages opened later.
  const tag = (root) => {
    for (const a of root.querySelectorAll('a[href^="mailto:"]')) {
      const url = new URL(a.href);
      if (url.searchParams.get('subject') === 'Contract enquiry') {
        url.searchParams.set('subject', `Contract enquiry (${company})`);
        // URLSearchParams encodes spaces as "+", which mail clients show literally.
        a.href = url.href.replace(/\+/g, '%20');
      }
    }
  };
  tag(document);
  const panel = document.querySelector('.panel-body');
  if (panel) new MutationObserver(() => tag(panel)).observe(panel, { childList: true });
}
