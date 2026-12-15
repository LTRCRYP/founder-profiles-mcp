/** Lower-cases, strips accents and punctuation: "Özlem Türeci" -> "ozlem tureci". */
export function normalize(text) {
  return String(text || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function editDistance(a, b) {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/**
 * Finds which founder a free-text name refers to.
 * @param {string} query
 * @param {{ name: string, company: string|null, decade: string }[]} entries
 * @returns {{ match: object|null, candidates: object[] }}
 *   `match` is set only when the query identifies exactly one founder.
 */
export function resolveFounder(query, entries) {
  const q = normalize(query);
  if (!q) return { match: null, candidates: [] };

  const exact = entries.filter((e) => normalize(e.name) === q);
  if (exact.length === 1) return { match: exact[0], candidates: exact };
  if (exact.length > 1) return { match: null, candidates: exact };

  const tokens = q.split(' ');
  const inName = entries.filter((e) => {
    const words = normalize(e.name).split(' ');
    return tokens.every((t) => words.includes(t));
  });
  if (inName.length === 1) return { match: inName[0], candidates: inName };
  if (inName.length > 1) return { match: null, candidates: inName };

  const inAny = entries.filter((e) => {
    const hay = `${normalize(e.name)} ${normalize(e.company)}`;
    return tokens.every((t) => hay.includes(t));
  });
  if (inAny.length === 1) return { match: inAny[0], candidates: inAny };
  if (inAny.length > 1) return { match: null, candidates: inAny };

  // Nothing contains the query: offer near misses (typos, transliterations).
  const scored = entries
    .map((e) => ({ e, d: editDistance(q, normalize(e.name)) }))
    .filter((s) => s.d <= Math.max(2, Math.floor(q.length / 4)))
    .sort((a, b) => a.d - b.d);
  if (scored.length && scored[0].d <= 2 && (scored.length === 1 || scored[1].d > scored[0].d)) {
    return { match: scored[0].e, candidates: [scored[0].e] };
  }
  return { match: null, candidates: scored.slice(0, 5).map((s) => s.e) };
}

/** Flattens the grouped index into a single list that carries the decade. */
export function flattenIndex(index) {
  return index.groups.flatMap((g) => g.entries.map((e) => ({ ...e, decade: g.decade })));
}
