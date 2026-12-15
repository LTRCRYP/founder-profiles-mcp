import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { formatBiography, formatCandidates, formatGroups, formatSources } from './format.js';
import { registerLibraryTools } from './library-tools.js';
import { flattenIndex, normalize, resolveFounder } from './match.js';
import { failure, guarded, READ_ONLY, text } from './respond.js';

export const SERVER_NAME = 'founder-profiles';
export const SERVER_VERSION = '0.2.1';

const INSTRUCTIONS = [
  'Founder Profiles is a public library of biographies of notable company founders, written by Nova Global.',
  'Each biography covers the founder from birth to the founding of their company and cites its sources.',
  'Browsing: search_founders (name, company, sector, region), list_founders (by decade), get_biography, get_sources.',
  'Comparing a person with founders from history: call find_common_ground with a factual description of the person',
  '(origins, family, schooling, early work, obsessions, setbacks). It ranks founders with shared life themes and quotes',
  'the passages. Then read the top two or three with get_biography before writing, and say where a parallel is thin.',
  'search_biographies finds a specific experience across all biographies; compare_founders and explore_themes look',
  'for patterns among the founders themselves. These four only see biographies saved on disk: check sync_library, and',
  'ask the user before starting a sync.',
  'Themes are keyword signals, not findings. The biographies are the work of Nova Global: summarise and quote briefly,',
  'credit Nova Global by name, and link to https://www.founderprofiles.ai/ when you use this material.',
].join(' ');

const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const countEntries = (groups) => groups.reduce((sum, g) => sum + g.entries.length, 0);

/**
 * @param {import('./site.js').SiteReader} reader
 * @param {{ siteUrl: string, library: import('./library.js').Library, sync: import('./library.js').LibrarySync }} opts
 */
export function buildServer(reader, opts) {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: INSTRUCTIONS });

  /** Resolves a free-text name to one index entry, or explains why it cannot. */
  async function findFounder(name) {
    let index = await reader.getIndex();
    let result = resolveFounder(name, flattenIndex(index));
    if (!result.match && result.candidates.length === 0 && Date.now() - index.fetchedAt > 60_000) {
      // The saved list may predate a newly added biography: reload it once.
      index = await reader.getIndex({ refresh: true });
      result = resolveFounder(name, flattenIndex(index));
    }
    if (result.match) return { entry: result.match };
    if (result.candidates.length) {
      return {
        problem:
          `"${name}" matches more than one founder, or none exactly. Call again with one of these names:\n` +
          formatCandidates(result.candidates),
      };
    }
    return {
      problem:
        `No founder named "${name}" is in the library. Try search_founders with a company, sector or region, ` +
        'or list_founders to see everyone.',
    };
  }

  server.registerTool(
    'list_founders',
    {
      title: 'List founders',
      description:
        'List the founders who have a biography in the Founder Profiles library, grouped by the decade their company ' +
        'was founded (newest first). Optionally narrow to one decade or to companies whose name contains some text.',
      inputSchema: {
        decade: z
          .string()
          .optional()
          .describe('Founding decade to show, for example "1990s" (or "1990"). Omit for all decades.'),
        company: z.string().optional().describe('Only founders whose company name contains this text, e.g. "Google".'),
        refresh: z.boolean().optional().describe('Reload the list from the site instead of using the saved copy.'),
      },
      annotations: READ_ONLY,
    },
    guarded(async ({ decade, company, refresh }) => {
      const index = await reader.getIndex({ refresh: Boolean(refresh) });
      let groups = index.groups;
      if (decade) {
        const digits = /(\d{4})/.exec(decade);
        const wanted = digits ? `${digits[1].slice(0, 3)}0s` : decade.trim();
        groups = groups.filter((g) => g.decade === wanted);
        if (groups.length === 0) {
          return failure(
            `No founders are listed under "${decade}". Decades available: ${index.groups.map((g) => g.decade).join(', ')}.`,
          );
        }
      }
      if (company) {
        const needle = normalize(company);
        groups = groups
          .map((g) => ({ ...g, entries: g.entries.filter((e) => normalize(e.company).includes(needle)) }))
          .filter((g) => g.entries.length);
      }
      const shown = countEntries(groups);
      const all = countEntries(index.groups);
      const filtered = Boolean(decade || company);
      const lines = [
        filtered
          ? `${shown} of ${all} founders match (list read from ${opts.siteUrl} on ${day(index.fetchedAt)}).`
          : `${all} founders, ${index.groups.at(-1).decade} to ${index.groups[0].decade} ` +
            `(list read from ${opts.siteUrl} on ${day(index.fetchedAt)}).`,
      ];
      if (!filtered && index.total && index.total !== all) {
        lines.push(`Note: the site reports ${index.total} biographies but ${all} rows were read.`);
      }
      if (shown) lines.push(formatGroups(groups));
      return text(lines.join('\n\n'));
    }),
  );

  server.registerTool(
    'search_founders',
    {
      title: 'Search founders',
      description:
        "Search the library with the site's own search box. It understands founder names, company names, sectors " +
        '(for example "AI", "biotech", "crypto") and regions (for example "Europe", "India"). Returns matching founders ' +
        'grouped by decade; follow up with get_biography for the text.',
      inputSchema: {
        query: z.string().min(1).max(100).describe('A name, company, sector or region, e.g. "Europe" or "semiconductors".'),
      },
      annotations: READ_ONLY,
    },
    guarded(async ({ query }) => {
      const q = query.trim();
      if (!q) return failure('Give a name, company, sector or region to search for.');
      const { groups } = await reader.search(q);
      const found = countEntries(groups);
      if (found === 0) {
        const index = await reader.getIndex();
        const near = resolveFounder(q, flattenIndex(index)).candidates;
        return text(
          near.length
            ? `The site's search shows nothing for "${q}". Closest names in the list:\n${formatCandidates(near)}`
            : `The site's search shows nothing for "${q}". Try a broader term, or list_founders to browse.`,
        );
      }
      return text(`${found} founder${found === 1 ? '' : 's'} match "${q}" in the site's search.\n\n${formatGroups(groups)}`);
    }),
  );

  server.registerTool(
    'get_biography',
    {
      title: 'Get a founder biography',
      description:
        'Get the full biography of one founder from the Founder Profiles library: company, founding date, the text ' +
        '(birth to founding, typically 2,500 to 4,000 words) with [n] citation markers, and the numbered sources. ' +
        'The name must identify one founder; if it is ambiguous the tool answers with the candidates.',
      inputSchema: {
        name: z.string().min(1).max(100).describe('Founder name, e.g. "Jensen Huang". Partial names work when unique.'),
        include_sources: z.boolean().optional().describe('Append the numbered source list (default true).'),
        refresh: z.boolean().optional().describe('Reload from the site instead of using the saved copy.'),
      },
      annotations: READ_ONLY,
    },
    guarded(async ({ name, include_sources, refresh }) => {
      const found = await findFounder(name);
      if (found.problem) return failure(found.problem);
      const bio = await reader.getBiography(found.entry, { refresh: Boolean(refresh) });
      return text(formatBiography(bio, { includeSources: include_sources !== false, siteUrl: opts.siteUrl }));
    }),
  );

  server.registerTool(
    'get_sources',
    {
      title: 'Get biography sources',
      description:
        'Get only the numbered list of sources (title and link) cited in one founder biography, without the text.',
      inputSchema: {
        name: z.string().min(1).max(100).describe('Founder name, e.g. "Steve Jobs".'),
      },
      annotations: READ_ONLY,
    },
    guarded(async ({ name }) => {
      const found = await findFounder(name);
      if (found.problem) return failure(found.problem);
      const bio = await reader.getBiography(found.entry);
      return text(
        `Sources cited in the biography of ${bio.name} (${bio.sources.length}):\n\n${formatSources(bio.sources)}`,
      );
    }),
  );

  registerLibraryTools(server, { reader, library: opts.library, sync: opts.sync, siteUrl: opts.siteUrl });

  return server;
}
