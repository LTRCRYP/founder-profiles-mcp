# founder-profiles-mcp

An MCP server that lets an AI assistant such as Claude read [Founder Profiles](https://www.founderprofiles.ai/) and compare a person's background with founders from history.

**Founder Profiles is the work of [Nova Global](https://www.nova.nexus/).** They researched, wrote and published every biography in the library. The original site is the place to read them: **[founderprofiles.ai](https://www.founderprofiles.ai/)**. This project only gives an assistant a way to read that site.

> **Unofficial.** This project is not affiliated with, endorsed by, or supported by Nova Global. The biographies are theirs; this repository contains none of their text.

> **Status: early.** The test suite runs against a synthetic page that mirrors the site's structure. The server has not yet been verified end to end against the live site, so run `npm run smoke` first and open an issue with its output if a check fails.

## What you can ask

Once the server is connected to your assistant:

- "Who in the library founded a company in the 1870s?"
- "Give me the biography of Jensen Huang and list its sources."
- "Which founders are tagged Europe?"
- "Which founders lost a parent young? Show me the passages."
- "Here is Maya's background: born in Lagos, moved to Toronto at nine, parents ran a corner shop, taught herself to code at twelve, left university in her second year. Which founders had the most similar start, and what exactly do they share?"
- "Compare Steve Jobs and Jensen Huang: what do their early lives have in common?"

## Quick start

Needs Node.js 20 or later.

```bash
git clone https://github.com/LTRCRYP/founder-profiles-mcp.git
cd founder-profiles-mcp
npm install
npx playwright install chromium   # one-time browser download
npm run smoke                     # checks the server can read the live site
```

Then connect a client.

**Claude Code**

```bash
claude mcp add founder-profiles -- node /absolute/path/to/founder-profiles-mcp/src/server.js
```

**Any client that takes a local server definition** (command plus arguments):

```json
{
  "mcpServers": {
    "founder-profiles": {
      "command": "node",
      "args": ["/absolute/path/to/founder-profiles-mcp/src/server.js"]
    }
  }
}
```

**Clients that connect to a URL** need the server hosted somewhere they can reach over HTTPS. See [Hosting](#hosting).

## Tools

### Reading the library

These read the site on demand and save what they read.

#### `list_founders`

Every founder and company, grouped by the decade the company was founded, newest first.

| Parameter | Type | |
| --- | --- | --- |
| `decade` | string, optional | Only this decade, e.g. `"1990s"` or `"1994"`. |
| `company` | string, optional | Only companies whose name contains this text. |
| `refresh` | boolean, optional | Reload the list from the site. |

#### `search_founders`

Runs a query through the site's own search box, which understands names, companies, sectors ("AI", "biotech") and regions ("Europe", "India").

| Parameter | Type | |
| --- | --- | --- |
| `query` | string | What to search for. |

#### `get_biography`

One biography: company, founding date, length, the full text with `[n]` citation markers, and the numbered sources. Partial names work when they identify one founder; otherwise the tool answers with the candidates.

| Parameter | Type | |
| --- | --- | --- |
| `name` | string | Founder name, e.g. `"Jensen Huang"`. |
| `include_sources` | boolean, optional | Append the source list. Default `true`. |
| `refresh` | boolean, optional | Reload from the site. |

#### `get_sources`

Only the numbered sources (title and link) cited in one biography.

| Parameter | Type | |
| --- | --- | --- |
| `name` | string | Founder name. |

### Comparing across the library

These work on biographies saved on your disk, so save the library first (see [Comparing a person with founders from history](#comparing-a-person-with-founders-from-history)). Each answer says how many biographies it covered.

#### `find_common_ground`

Given a description of a person, ranks the founders whose early lives have the most in common with theirs. For each founder it returns birth year and place, age at founding, the shared themes with the sentence behind each, and the passage closest to the description's own words.

| Parameter | Type | |
| --- | --- | --- |
| `person` | string | The person's background in plain prose: origins, family, schooling, early work, obsessions, setbacks. 30 to 8,000 characters. |
| `decade` | string, optional | Only compare with founders from this decade. |
| `exclude` | string[], optional | Founder names to leave out. |
| `limit` | integer, optional | How many founders to return, 1 to 15. Default 6. |

#### `search_biographies`

Full-text search inside the biographies. Put a phrase in double quotes to require it exactly.

| Parameter | Type | |
| --- | --- | --- |
| `query` | string | Words or `"quoted phrases"`, e.g. `dishwasher night shift` or `"expelled from school"`. |
| `decade` | string, optional | Only this decade. |
| `limit` | integer, optional | How many founders to return, 1 to 20. Default 8. |

#### `compare_founders`

Two to six founders side by side: birth year and place, age at founding, the themes they all share (with a passage from each) and the themes only some have.

| Parameter | Type | |
| --- | --- | --- |
| `names` | string[] | Two to six founder names. |

#### `explore_themes`

Without a theme, counts how many saved biographies show each early-life theme. With a theme, lists the founders who show it, with a passage for each.

| Parameter | Type | |
| --- | --- | --- |
| `theme` | string, optional | A theme id or words from its label, e.g. `"dropout"` or `"lost a parent"`. |
| `decade` | string, optional | Only this decade. |

#### `sync_library`

Reports how many biographies are saved, or starts or stops a background pass that saves the rest.

| Parameter | Type | |
| --- | --- | --- |
| `action` | `"status"`, `"start"` or `"stop"`, optional | Default `"status"`. |

## Comparing a person with founders from history

1. **Save the library once.** Comparison needs every biography on disk, so this reads each one from the site a single time, one page every few seconds (about half an hour for the full library). It skips what is already saved, and you can stop and resume it.

   ```bash
   npm run sync
   ```

   The assistant can also do this through `sync_library`; it is told to check with you first.

2. **Describe the person and ask who they resemble.** Plain facts work best: where they grew up, their family, schooling, first jobs, early obsessions, setbacks. The assistant calls `find_common_ground`, gets a ranked shortlist with the passages behind each parallel, and reads the top biographies before answering.

### How the matching works, and what it is not

The server looks for 28 recurring early-life themes using word patterns, and scores overlap of distinctive wording between the description and each biography. That narrows the library down to the handful of biographies worth reading, with the evidence attached.

It does not understand the text. It will miss a parallel that is phrased unusually, and it will sometimes flag a sentence that is about someone else in the story. Every theme therefore comes with the sentence that triggered it, so the reader can judge. Birth years, birthplaces and ages at founding are also pattern-based and approximate.

<details>
<summary>The 28 themes</summary>

| Id | Meaning |
| --- | --- |
| `immigration` | Moved countries or grew up in an immigrant family |
| `parent_loss` | Adopted, orphaned or lost a parent young |
| `single_parent` | Parents split, or raised by one parent or relatives |
| `modest_means` | Grew up with little money |
| `affluent` | Affluent or well-connected upbringing |
| `technical_parent` | A parent was an engineer, scientist or academic |
| `business_family` | A parent ran a business |
| `rural` | Grew up rural or in a small town |
| `early_computing` | Programming or electronics from childhood |
| `gifted` | Skipped grades, prodigy or competition winner |
| `outsider` | Bullied or an outsider at school |
| `dropout` | Left school or university early |
| `elite_university` | Attended a leading research university |
| `doctorate` | Doctoral research or academic science |
| `menial_jobs` | Menial or night jobs when young |
| `young_hustle` | Ran small ventures as a child or teenager |
| `serial_founder` | Started something before the company they are known for |
| `setback` | Bankruptcy, firing or a failed venture |
| `corporate_apprenticeship` | Learned the trade inside an established company |
| `finance` | Finance or trading background |
| `military` | Military service |
| `spiritual` | Religious upbringing or spiritual seeking |
| `athlete` | Serious competitive sport |
| `reader` | Voracious reader or science-fiction fan |
| `hacker_gamer` | Games, hacking or pranks |
| `mentor` | A pivotal teacher or mentor |
| `cofounder_bond` | Met a co-founder at school or work |
| `health` | Serious illness, disability or neurodivergence (their own or in the family) |

The patterns live in [`src/analysis.js`](src/analysis.js) and are meant to be extended.

</details>

## How it works

The site has no public API, so the server reads it the way a visitor does: it opens the public page in a headless browser (Playwright), uses the page's own search box, and clicks a founder to open the biography. It never signs in and never calls the site's back end directly.

- The first call starts headless Chromium and loads the page (a few seconds). Later calls reuse that page. The browser closes after five idle minutes.
- A biography takes a few seconds the first time and is then served from disk for a week. The founder list is saved for a day. Pass `refresh: true` to reload.
- Biographies are opened one at a time with a pause between them. Saving the whole library is a separate, explicit step, and each biography is read once.
- The reader looks for semantic landmarks (the level-1 heading, the `<article>`, the source list, decade labels such as "1990s") and not for CSS class names, so restyling should not break it, but a restructured page can. `npm run smoke` tells you.

## Settings

Set these as environment variables.

| Variable | Default | Meaning |
| --- | --- | --- |
| `FOUNDER_PROFILES_URL` | `https://www.founderprofiles.ai/` | Page to read. |
| `FOUNDER_PROFILES_CACHE_DIR` | `~/.cache/founder-profiles-mcp` | Where saved copies live. |
| `FOUNDER_PROFILES_CACHE` | on | `off` saves nothing to disk (and disables the comparison tools). |
| `FOUNDER_PROFILES_INDEX_TTL_HOURS` | `24` | How long the founder list is reused. |
| `FOUNDER_PROFILES_BIO_TTL_HOURS` | `168` | How long `get_biography` reuses a saved biography. |
| `FOUNDER_PROFILES_MIN_INTERVAL_MS` | `1500` | Minimum gap between opening biographies. |
| `FOUNDER_PROFILES_SYNC_INTERVAL_MS` | `3000` | Extra pause between biographies during a sync. |
| `FOUNDER_PROFILES_TIMEOUT_MS` | `30000` | How long to wait for the page. |
| `FOUNDER_PROFILES_HEADFUL` | off | `1` shows the browser window, for debugging. |
| `FOUNDER_PROFILES_MCP_TOKEN` | none | HTTP mode only: required token. |
| `PORT`, `HOST` | `3000`, `127.0.0.1` | HTTP mode only. `--port` and `--host` override them. |

## Hosting

For clients that connect to a URL, run the server in HTTP mode behind HTTPS:

```bash
docker build -t founder-profiles-mcp .
docker run -p 8080:8080 -e FOUNDER_PROFILES_MCP_TOKEN=choose-a-long-random-string founder-profiles-mcp
```

The MCP endpoint is `/mcp/<token>` (or `/mcp` with an `Authorization: Bearer <token>` header). Always set a token: without one the endpoint is `/mcp` and anyone who finds it can read through your server. The Dockerfile has not been built or deployed as part of this project's tests.

Without Docker: `npm run start:http` listens on `127.0.0.1:3000`.

## Limits

- It depends on how the page is built, and has not yet been run against the live site (see Status).
- Themes and extracted facts are keyword-based and approximate.
- The site's "Ask" chat and audio narration are not exposed.
- If the site starts refusing automated browsers or moves the library behind its sign-in, the tools return an error saying so. The server does not try to get around either.

## Development

```bash
npm test         # unit and end-to-end tests against a synthetic page; no network needed
npm run smoke    # live check against the real site
```

`test/fixture` holds the synthetic page. Every founder, company and source in it is invented.

| File | Role |
| --- | --- |
| `src/server.js` | Entry point: stdio, HTTP and the `sync` command. |
| `src/site.js` | Drives the page in a headless browser. |
| `src/extract.js` | Reads the list and a biography out of the rendered page. |
| `src/tools.js`, `src/library-tools.js` | The MCP tools. |
| `src/analysis.js` | Search, themes, facts and ranking. |
| `src/library.js` | The saved library and the sync. |

## Credits

- **[Founder Profiles](https://www.founderprofiles.ai/) by [Nova Global](https://www.nova.nexus/).** The library, the research and every biography are theirs. Nova Global is a talent investing firm, and Founder Profiles is its library of biographies of notable founders, each following its subject from birth to the founding of their company.
- **The sources behind each biography.** Every biography cites the articles, interviews and other sources it draws on. `get_sources` returns that list, so an assistant can credit them too.
- **Tools.** Built with the [Model Context Protocol TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) and [Playwright](https://playwright.dev/).

Every biography and every quoted passage the server returns ends with a line crediting Nova Global and linking to the site. If you share something an assistant wrote using this server, please keep that credit and link to [founderprofiles.ai](https://www.founderprofiles.ai/).

## Using it considerately

The biographies are written and published by Nova Global. This server is for reading and studying them through an assistant, the same way you would in a browser.

- Keep the default pacing. One sync is enough; do not run it on a schedule.
- A synced copy is for your own use. Do not publish it or serve it to others.
- If you want to republish or redistribute the text, ask Nova Global.

If you are from Nova Global and would like this project changed or taken down, please open an issue.

## License

The code in this repository is open source under the [MIT License](LICENSE).

The license covers this project's code only. It does not cover the Founder Profiles biographies, which belong to Nova Global and are not part of this repository.
