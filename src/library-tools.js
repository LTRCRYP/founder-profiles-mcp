import { z } from 'zod';
import { rankCommonGround, resolveTheme, searchPassages, themeLabel, THEMES } from './analysis.js';
import { formatCandidates } from './format.js';
import { flattenIndex, resolveFounder } from './match.js';
import { failure, guarded, READ_ONLY, text } from './respond.js';

const SIGNALS_NOTE =
  'Themes are keyword signals, not conclusions: each one points at a passage. Read the biographies (get_biography) before asserting a parallel.';

const para = (p) => `¶${p + 1}`;

function factsLine(doc) {
  const f = doc.facts;
  const parts = [];
  if (f.birthYear) parts.push(`born ${f.birthYear}${f.birthPlace ? ` in ${f.birthPlace}` : ''}`);
  if (doc.founded) parts.push(`${doc.company} founded ${doc.founded}${f.ageAtFounding ? ` (at about ${f.ageAtFounding})` : ''}`);
  return parts.join(' · ');
}

const heading = (doc) => `${doc.name} — ${doc.company} (${doc.decade})`;

function coverageLine(loaded, verb) {
  return loaded.saved === loaded.total
    ? `${verb} all ${loaded.total} biographies.`
    : `${verb} ${loaded.saved} of ${loaded.total} biographies; the other ${loaded.total - loaded.saved} are not saved yet (see sync_library).`;
}

/**
 * Tools that work across the saved library.
 * @param {import('@modelcontextprotocol/sdk/server/mcp.js').McpServer} server
 * @param {{ reader: object, library: import('./library.js').Library, sync: import('./library.js').LibrarySync }} deps
 */
export function registerLibraryTools(server, { reader, library, sync, siteUrl }) {
  const CREDIT = `_Passages are from biographies written by Nova Global. Read the originals at ${siteUrl}_`;

  async function loadLibrary() {
    const loaded = await library.load();
    if (loaded.saved === 0) {
      return {
        problem:
          `None of the ${loaded.total} biographies are saved yet, so there is nothing to search or compare. ` +
          `Call sync_library with action "start" (about ${sync.estimateMinutes(loaded.total)} minutes, one page every few seconds), ` +
          'or run "npm run sync" in the server folder.',
      };
    }
    return { loaded };
  }

  server.registerTool(
    'sync_library',
    {
      title: 'Save the whole library',
      description:
        'Report how many biographies are saved on disk, or start/stop a background pass that saves the rest. Search and ' +
        'comparison tools (search_biographies, find_common_ground, compare_founders, explore_themes) only see saved ' +
        'biographies. A pass reads the site one biography at a time with a pause in between, skips what is already ' +
        'saved, and can be resumed. Ask the user before starting one.',
      inputSchema: {
        action: z.enum(['status', 'start', 'stop']).optional().describe('"status" (default), "start" or "stop".'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    guarded(async ({ action }) => {
      if (action === 'start') {
        const { started, missing } = await sync.start();
        if (!started && sync.state.running) return text(`A pass is already running: ${sync.state.done} of ${sync.state.planned} done.`);
        if (!started) return text('Every biography is already saved. Nothing to do.');
        return text(
          `Started. Saving ${missing} biographies one at a time, about ${sync.estimateMinutes(missing)} minutes. ` +
            'The other tools keep working meanwhile and see whatever is saved so far. Call sync_library again for progress.',
        );
      }
      if (action === 'stop') {
        const wasRunning = sync.state.running;
        sync.stop();
        return text(wasRunning ? 'Stopping after the biography now being read. Saved biographies are kept.' : 'No pass is running.');
      }
      const coverage = await sync.coverage();
      const state = sync.state;
      const lines = [`Saved: ${coverage.saved} of ${coverage.total} biographies.`];
      if (state.running) {
        const left = state.planned - state.done;
        lines.push(`Sync: running, ${state.done} of ${state.planned} done${state.current ? `, now reading ${state.current}` : ''}, about ${sync.estimateMinutes(left)} min left.`);
      } else if (state.finishedAt) {
        lines.push(`Sync: last pass finished ${new Date(state.finishedAt).toISOString()}.${state.note ? ` ${state.note}` : ''}`);
      } else {
        lines.push('Sync: not running.');
      }
      if (state.failed.length) {
        lines.push(`Could not read ${state.failed.length}: ${state.failed.slice(0, 8).map((f) => f.name).join(', ')}${state.failed.length > 8 ? ', …' : ''}. Last reason: ${state.failed.at(-1).reason}`);
      }
      if (coverage.saved < coverage.total && !state.running) {
        lines.push(
          `To save the remaining ${coverage.total - coverage.saved}: call sync_library with action "start" ` +
            `(about ${sync.estimateMinutes(coverage.total - coverage.saved)} minutes), or run "npm run sync" in the server folder.`,
        );
      }
      return text(lines.join('\n'));
    }),
  );

  server.registerTool(
    'search_biographies',
    {
      title: 'Search inside the biographies',
      description:
        'Full-text search across the text of the saved biographies. Use it to find which founders share a specific ' +
        'experience, e.g. "adopted", "dishwasher night shift", "expelled from school", "father died". Put a phrase in ' +
        'double quotes to require it exactly. Returns the best-matching founders with short passages and paragraph numbers.',
      inputSchema: {
        query: z.string().min(2).max(300).describe('Words or "quoted phrases" to look for in the biography text.'),
        decade: z.string().optional().describe('Only founders from this founding decade, e.g. "1990s".'),
        limit: z.number().int().min(1).max(20).optional().describe('How many founders to return (default 8).'),
      },
      annotations: READ_ONLY,
    },
    guarded(async ({ query, decade, limit }) => {
      const { loaded, problem } = await loadLibrary();
      if (problem) return failure(problem);
      const results = searchPassages(loaded.corpus, query, { decade, limit: limit ?? 8 });
      const head = coverageLine(loaded, 'Searched the text of');
      if (results.length === 0) return text(`${head}\n\nNo passage matches "${query}". Try fewer or different words.`);
      const body = results
        .map((r) => `## ${heading(r.doc)}\n${r.passages.map((p) => `- ${para(p.p)}: ${p.snippet}`).join('\n')}`)
        .join('\n\n');
      return text(`${head} ${results.length} founder${results.length === 1 ? '' : 's'} match "${query}", best first.\n\n${body}\n\n${CREDIT}`);
    }),
  );

  server.registerTool(
    'find_common_ground',
    {
      title: 'Find founders who resemble a person',
      description:
        'Given a description of a person, rank the founders in the saved library whose early lives have the most in ' +
        'common with them, and show the evidence: shared life themes (for example moved countries, lost a parent, left ' +
        'university early, night jobs, early programming) each with a passage, plus the passage closest to the ' +
        "description's own words. Write the description as plain facts about the person's origins, family, schooling, " +
        'early work, obsessions and setbacks; the more concrete, the better the match. Then read the top biographies ' +
        'with get_biography to judge how deep each parallel really is.',
      inputSchema: {
        person: z.string().min(30).max(8000).describe("Factual description of the person's background, in prose."),
        decade: z.string().optional().describe('Only compare with founders from this founding decade, e.g. "1970s".'),
        exclude: z.array(z.string()).max(50).optional().describe('Founder names to leave out (for example ones already discussed).'),
        limit: z.number().int().min(1).max(15).optional().describe('How many founders to return (default 6).'),
      },
      annotations: READ_ONLY,
    },
    guarded(async ({ person, decade, exclude, limit }) => {
      const { loaded, problem } = await loadLibrary();
      if (problem) return failure(problem);
      const { personThemes, ranked } = rankCommonGround(loaded.corpus, person, { decade, exclude, limit: limit ?? 6 });
      const lines = [coverageLine(loaded, 'Compared the description with'), SIGNALS_NOTE];
      lines.push(
        personThemes.length
          ? `Themes recognised in the description: ${personThemes.map(themeLabel).join('; ')}.`
          : 'No known life theme was recognised in the description, so the ranking rests on shared wording only. More concrete facts (where they grew up, family, schooling, first jobs, setbacks) will sharpen it.',
      );
      if (ranked.length === 0) {
        lines.push('No founder shares a theme or distinctive wording with the description.');
        return text(lines.join('\n\n'));
      }
      ranked.forEach((r, i) => {
        const block = [`## ${i + 1}. ${heading(r.doc)}`];
        const facts = factsLine(r.doc);
        if (facts) block.push(facts);
        if (r.sharedThemes.length) {
          block.push('Shared themes:');
          for (const t of r.sharedThemes) block.push(`- ${themeLabel(t.id)} (${para(t.evidence.p)}): ${t.evidence.snippet}`);
        } else {
          block.push('No shared theme; matched on wording only.');
        }
        if (r.passage) block.push(`Closest passage (${para(r.passage.p)}; shared words: ${r.sharedTerms.join(', ')}): ${r.passage.snippet}`);
        lines.push(block.join('\n'));
      });
      lines.push(CREDIT);
      return text(lines.join('\n\n'));
    }),
  );

  server.registerTool(
    'compare_founders',
    {
      title: 'Compare founders with each other',
      description:
        'Put two to six founders side by side: birth year and place, age at founding, the life themes they all share ' +
        '(with a passage from each), and the themes only some of them have.',
      inputSchema: {
        names: z.array(z.string().min(1).max(100)).min(2).max(6).describe('Founder names, e.g. ["Steve Jobs", "Jensen Huang"].'),
      },
      annotations: READ_ONLY,
    },
    guarded(async ({ names }) => {
      const entries = flattenIndex(await reader.getIndex({ allowStale: true }));
      const chosen = [];
      for (const name of names) {
        const { match, candidates } = resolveFounder(name, entries);
        if (!match) {
          return failure(
            candidates.length
              ? `"${name}" does not identify one founder. Use one of:\n${formatCandidates(candidates)}`
              : `No founder named "${name}" is in the library.`,
          );
        }
        if (!chosen.includes(match)) chosen.push(match);
      }
      if (chosen.length < 2) return failure('Give at least two different founders to compare.');
      for (const entry of chosen) await reader.getBiography(entry); // saves any that are missing
      const { corpus } = await library.load();
      const docs = chosen.map((e) => corpus.docs.find((d) => d.name === e.name && d.decade === e.decade)).filter(Boolean);
      if (docs.length < 2) return failure('Could not load the biographies to compare.');

      const lines = [SIGNALS_NOTE, docs.map((d) => `- **${heading(d)}**: ${factsLine(d) || 'no dates found'}`).join('\n')];
      const ids = THEMES.map((t) => t.id).filter((id) => docs.some((d) => d.themes.has(id)));
      const shared = ids.filter((id) => docs.every((d) => d.themes.has(id)));
      const partial = ids.filter((id) => !shared.includes(id));
      if (shared.length) {
        lines.push(
          `## Shared by ${docs.length === 2 ? 'both' : `all ${docs.length}`}\n` +
            shared
              .map((id) => `**${themeLabel(id)}**\n${docs.map((d) => `- ${d.name} (${para(d.themes.get(id)[0].p)}): ${d.themes.get(id)[0].snippet}`).join('\n')}`)
              .join('\n\n'),
        );
      } else {
        lines.push(`## Shared by ${docs.length === 2 ? 'both' : `all ${docs.length}`}\nNo theme was detected in every one of these biographies.`);
      }
      if (partial.length) {
        lines.push(
          '## Not shared by all\n' +
            partial.map((id) => `- ${themeLabel(id)}: ${docs.filter((d) => d.themes.has(id)).map((d) => d.name).join(', ')}`).join('\n'),
        );
      }
      lines.push(CREDIT);
      return text(lines.join('\n\n'));
    }),
  );

  server.registerTool(
    'explore_themes',
    {
      title: 'Explore recurring life themes',
      description:
        'Without a theme: list the early-life themes the server can detect and how many saved biographies show each. ' +
        'With a theme: list the founders who show it, by decade, with a passage for each. Useful for patterns across ' +
        'history, e.g. how many founders moved countries as children.',
      inputSchema: {
        theme: z.string().max(80).optional().describe('A theme id or words from its label, e.g. "dropout" or "lost a parent".'),
        decade: z.string().optional().describe('Only founders from this founding decade, e.g. "2010s".'),
      },
      annotations: READ_ONLY,
    },
    guarded(async ({ theme, decade }) => {
      const { loaded, problem } = await loadLibrary();
      if (problem) return failure(problem);
      const docs = loaded.corpus.docs.filter((d) => !decade || d.decade === decade);
      const head = `${coverageLine(loaded, 'Looked across')}${decade ? ` Showing ${decade} only (${docs.length}).` : ''}`;
      if (!theme) {
        const rows = THEMES.map((t) => ({ t, n: docs.filter((d) => d.themes.has(t.id)).length })).sort((a, b) => b.n - a.n);
        return text(`${head}\n${SIGNALS_NOTE}\n\n${rows.map((r) => `- ${r.t.label} (\`${r.t.id}\`): ${r.n}`).join('\n')}`);
      }
      const found = resolveTheme(theme);
      if (!found) return failure(`"${theme}" is not a known theme. Known ids: ${THEMES.map((t) => t.id).join(', ')}.`);
      const hits = docs.filter((d) => d.themes.has(found.id));
      if (hits.length === 0) return text(`${head}\n\nNo saved biography shows "${found.label}".`);
      const shown = hits.slice(0, 40);
      const body = shown.map((d) => `- **${heading(d)}** ${para(d.themes.get(found.id)[0].p)}: ${d.themes.get(found.id)[0].snippet}`).join('\n');
      return text(
        `${head}\n${SIGNALS_NOTE}\n\n${found.label}: ${hits.length} of ${docs.length} founders.\n\n${body}` +
          (hits.length > shown.length ? `\n\n…and ${hits.length - shown.length} more: ${hits.slice(40).map((d) => d.name).join(', ')}.` : '') +
          `\n\n${CREDIT}`,
      );
    }),
  );
}
