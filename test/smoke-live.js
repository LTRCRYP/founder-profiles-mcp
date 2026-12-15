// Live check against the real site. Run it on a machine that can reach
// founderprofiles.ai:   npm run smoke   (optionally: npm run smoke -- "Jensen Huang")
//
// It loads the page once, reads the list, runs one search and opens two
// biographies, then reports whether what it read is self-consistent. It prints
// counts and a short excerpt, never whole biographies.
import { buildDocument } from '../src/analysis.js';
import { DiskCache } from '../src/cache.js';
import { flattenIndex, resolveFounder } from '../src/match.js';
import { SiteReader } from '../src/site.js';

const url = process.env.FOUNDER_PROFILES_URL || 'https://www.founderprofiles.ai/';
const wantedName = process.argv[2] || 'Jensen Huang';
const reader = new SiteReader({
  url,
  cache: new DiskCache({ enabled: false }),
  headless: !process.env.FOUNDER_PROFILES_HEADFUL,
});

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
};

function checkBiography(bio, expectedName) {
  const body = bio.paragraphs.join(' ');
  const words = body.replace(/\[\d+\]/g, ' ').split(/\s+/).filter(Boolean).length;
  const markers = [...body.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
  const known = new Set(bio.sources.map((s) => s.n));
  const runOns = (body.match(/[a-z][.!?]["”]?(?:\[\d+\])*[A-Z][a-z]/g) || []).length;

  check(bio.name === expectedName, `heading is "${expectedName}"`, `got "${bio.name}"`);
  check(Boolean(bio.company && bio.founded), 'company and founding date parsed', bio.subtitle || 'no header line');
  check(bio.paragraphs.length >= 5, 'biography text found', `${bio.paragraphs.length} paragraphs`);
  if (bio.wordCount) {
    const drift = Math.abs(words - bio.wordCount) / bio.wordCount;
    check(drift <= 0.05, 'extracted length matches the word count the site shows', `${words} read vs ${bio.wordCount} shown`);
  } else {
    check(false, 'site word count found');
  }
  check(bio.sources.length > 0, 'sources found', `${bio.sources.length}`);
  check(markers.length > 0 && markers.every((n) => known.has(n)), 'every [n] marker has a source', `${markers.length} markers`);
  check(runOns <= 2, 'sentences are separated by spaces', `${runOns} possible run-ons`);
  console.log(`      excerpt: ${bio.paragraphs[0].slice(0, 110)}…`);

  // What the comparison tools will make of this biography.
  const doc = buildDocument({ name: bio.name, company: bio.company, decade: bio.decade }, bio);
  check(Boolean(doc.facts.birthYear), 'birth year found in the opening paragraphs', JSON.stringify(doc.facts));
  check(doc.themes.size > 0, 'life themes detected', [...doc.themes.keys()].join(', ') || 'none');
}

try {
  console.log(`Reading ${url}\n`);
  const index = await reader.getIndex({ refresh: true });
  const entries = flattenIndex(index);
  check(entries.length > 0, 'founder list read', `${entries.length} founders, ${index.groups.length} decades`);
  check(index.total === entries.length, 'row count equals the count the site shows', `${entries.length} read vs ${index.total} shown`);
  check(entries.every((e) => e.company), 'every row has a company');

  const europe = await reader.search('Europe');
  const hits = europe.groups.reduce((n, g) => n + g.entries.length, 0);
  check(hits > 0 && hits < entries.length, 'search for "Europe" narrows the list', `${hits} founders`);
  const after = await reader.getIndex({ refresh: true });
  check(flattenIndex(after).length === entries.length, 'list is complete again after the search');

  const { match } = resolveFounder(wantedName, entries);
  if (!match) {
    check(false, `"${wantedName}" is in the list`);
  } else {
    console.log(`\n${match.name} (${match.company}, ${match.decade})`);
    checkBiography(await reader.getBiography(match, { refresh: true }), match.name);
  }

  // A founder from the folded part of the largest decade (not one of the first five rows).
  const largest = [...index.groups].sort((a, b) => b.entries.length - a.entries.length)[0];
  const folded = largest.entries.at(-1);
  console.log(`\n${folded.name} (${folded.company}, ${largest.decade}; folded row)`);
  checkBiography(await reader.getBiography({ ...folded, decade: largest.decade }, { refresh: true }), folded.name);
} catch (err) {
  failures++;
  console.log(`FAIL  ${err.message}`);
} finally {
  await reader.close();
}

console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
