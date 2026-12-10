// A "Copy" button on each code block in a blog post, for readers who want to
// try the snippet. Used by the normal blog view (js/blog/standard.js) after it
// renders a post, and by the plain post pages (js/analytics-boot.js).

/** Add a Copy button to every code block under `root` (once each). */
export function addCopyButtons(root = document) {
  for (const pre of root.querySelectorAll('.post-body pre')) {
    if (pre.querySelector('.code-copy')) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'code-copy';
    button.textContent = 'Copy';
    button.setAttribute('aria-label', 'Copy this code');
    button.addEventListener('click', async () => {
      const code = pre.querySelector('code') ?? pre;
      try {
        await navigator.clipboard.writeText(code.textContent);
        button.textContent = 'Copied ✓';
      } catch {
        // No clipboard access: select the code so it can be copied by hand.
        const range = document.createRange();
        range.selectNodeContents(code);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        button.textContent = 'Selected';
      }
      clearTimeout(button.resetTimer);
      button.resetTimer = setTimeout(() => { button.textContent = 'Copy'; }, 1800);
    });
    pre.append(button);
  }
}
