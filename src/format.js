const entryLine = (e) => (e.company ? `- ${e.name} — ${e.company}` : `- ${e.name}`);

/** Renders grouped founders as a short Markdown list, newest decade first. */
export function formatGroups(groups) {
  return groups
    .filter((g) => g.entries.length)
    .map((g) => `## ${g.decade}\n${g.entries.map(entryLine).join('\n')}`)
    .join('\n\n');
}

export function formatCandidates(candidates) {
  return candidates.map((c) => `- ${c.name}${c.company ? ` — ${c.company}` : ''} (${c.decade})`).join('\n');
}

export function formatSources(sources) {
  if (!sources.length) return '_No sources are listed for this biography._';
  return sources.map((s) => `${s.n}. ${s.title ? `${s.title} — ` : ''}${s.url}`).join('\n');
}

/**
 * Renders one biography as Markdown.
 * @param {object} bio result of SiteReader.getBiography
 * @param {{ includeSources?: boolean, siteUrl: string }} opts
 */
export function formatBiography(bio, opts) {
  const facts = [];
  if (bio.company) facts.push(`**Company:** ${bio.company}`);
  if (bio.founded) facts.push(`**Founded:** ${bio.founded}`);
  else if (bio.subtitle) facts.push(`**Site header:** ${bio.subtitle}`);
  if (bio.decade) facts.push(`**Decade:** ${bio.decade}`);
  if (bio.wordCount) facts.push(`**Length:** ${bio.wordCount.toLocaleString('en-US')} words`);
  if (bio.readingMinutes) facts.push(`**Reading time:** ${bio.readingMinutes} min`);

  const parts = [`# ${bio.name}`];
  if (facts.length) parts.push(facts.join(' · '));
  parts.push(bio.paragraphs.join('\n\n'));
  if (opts.includeSources !== false) parts.push(`## Sources\n${formatSources(bio.sources)}`);
  parts.push(
    `_Biography written by Nova Global. Read the original at ${opts.siteUrl} (read on ${new Date(bio.fetchedAt).toISOString().slice(0, 10)}). ` +
      'Bracketed numbers point to the sources list._',
  );
  return parts.join('\n\n');
}
