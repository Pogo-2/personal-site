// "Did you mean …?" for links that lead nowhere: the closest real page by
// edit distance, if it's close enough to be a typo (/projets/ → /projects/,
// #/expereince → #/experience). Used by the 404 page (js/not-found.js) and
// the interactive site's "Page not found" panel (js/pages.js).

/**
 * Edit distance counting single-character insertions, deletions,
 * substitutions and swaps of two neighbours ("abuot" is one edit from
 * "about"): the optimal string alignment distance.
 */
export function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

const normalize = (s) => s.toLowerCase().replace(/^[#/]+|\/+$/g, '');

/**
 * The candidate closest to `wanted`, or null when none is a plausible typo:
 * at most a third of the characters may differ (and never more than 6).
 */
export function closest(wanted, candidates) {
  const w = normalize(wanted);
  if (!w) return null;
  let best = null;
  let bestDistance = Infinity;
  for (const candidate of candidates) {
    const d = distance(w, normalize(candidate));
    if (d < bestDistance) {
      best = candidate;
      bestDistance = d;
    }
  }
  const allowed = Math.min(6, Math.max(1, Math.floor(w.length / 3)));
  return bestDistance > 0 && bestDistance <= allowed ? best : null;
}
