// Text analysis over saved biographies: passage search, rough life-theme
// signals, a few extracted facts, and ranking founders against a description
// of a person. Everything here is keyword-based and runs locally; it narrows
// the library down and points at passages, and the reading is left to the
// model that calls the tools.

// ------------------------------------------------------------------ text

const STOPWORDS = new Set(
  (
    'a an the and or but if then than that this these those of in on at to from by for with without into onto over ' +
    'under about as is are was were be been being have has had do does did not no nor so too very can could would ' +
    'should will just also it its he she they them his her their him i me my we our you your who whom which what ' +
    'when where why how all any both each few more most other some such only own same after before during while up ' +
    'down out off again once here there because until against between through above below one two later year years ' +
    'time first new old said say says made make like came come went go got get became become began begin ' +
    'founder founders company companies founded'
  ).split(/\s+/),
);

const fold = (text) =>
  String(text || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/** Very small stemmer: enough to make "washed dishes" meet "washing dishes". */
export function stem(word) {
  let w = word;
  if (w.length > 5 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  else if (w.length > 4 && w.endsWith('es')) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  if (w.length > 3 && /([b-df-hj-np-tv-z])\1$/.test(w) && !/(ll|ss|zz|ff)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 3 && w.endsWith('e')) w = w.slice(0, -1);
  return w;
}

export function tokenize(text) {
  const out = [];
  for (const raw of fold(text).match(/[a-z0-9]+/g) || []) {
    if (raw.length < 2 || STOPWORDS.has(raw)) continue;
    out.push(stem(raw));
  }
  return out;
}

/** Biography paragraph without citation markers or link syntax. */
export function plainText(paragraph) {
  return String(paragraph)
    .replace(/\[\d+\]/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sentences(text) {
  return String(text)
    .split(/(?<=[.!?]["”’)]?)\s+(?=["“‘(]?[A-Z0-9])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function clip(sentence, at = 0, max = 240) {
  if (sentence.length <= max) return sentence;
  const start = Math.max(0, Math.min(at - Math.floor(max / 3), sentence.length - max));
  const piece = sentence.slice(start, start + max);
  return `${start > 0 ? '…' : ''}${piece.trim()}${start + max < sentence.length ? '…' : ''}`;
}

// ---------------------------------------------------------------- themes

const P = '(?:his|her|their|my|our)';
const KIN = '(?:father|mother|dad|mom|mum|parents|stepfather|stepmother)';
const re = (source, flags = 'i') => new RegExp(source, flags);

/**
 * Recurring features of a founder's early life, each detected by phrases.
 * These are signals, not judgements: a match says "look at this passage".
 */
export const THEMES = [
  {
    id: 'immigration',
    label: 'Moved countries or grew up in an immigrant family',
    patterns: [
      re('\\b(?:immigra\\w+|emigra\\w+|refugees?|asylum|green card|naturali[sz]ed|exiled?)\\b'),
      re(`\\bfled\\b[^.]{0,40}\\b(?:country|war|regime|revolution|persecution|homeland)\\b`),
      re('\\bmoved\\b[^.]{0,40}\\bto (?:the United States|America|Canada|Britain|England|Australia|Israel|Germany|France)\\b'),
      re('\\b(?:moved|sent|came|arrived)\\b[^.]{0,30}\\b(?:a |an )?(?:new|another|different|foreign) country\\b'),
      re(`\\bleft ${P} (?:home country|homeland|native \\w+)\\b`),
    ],
  },
  {
    id: 'parent_loss',
    label: 'Adopted, orphaned or lost a parent young',
    patterns: [
      re(
        '\\b(?:adopted (?:as (?:a|an) (?:infant|baby|child|newborn)|at birth|son|daughter|child)|' +
          '(?:I|he|she|who) was adopted|adoptive (?:parents|mother|father|family)|(?:closed|open) adoption|' +
          '(?:put|given) up for adoption|orphan(?:ed|age)?|foster (?:care|home|family))\\b',
      ),
      re(`\\badopted by (?:a|an|the|${P}) (?:[\\w-]+ ){0,3}(?:couple|family|parents|aunt|uncle|grandparents)\\b`),
      re(`\\b${KIN} (?:had )?(?:died|passed away|was killed|were killed|committed suicide)\\b`),
      re(`\\b(?:death|loss|suicide) of ${P} ${KIN}\\b`),
      re(`\\blost ${P} ${KIN}\\b`),
    ],
  },
  {
    id: 'single_parent',
    label: 'Parents split, or raised by one parent or relatives',
    patterns: [
      re('\\b(?:divorc\\w+|separated when)\\b'),
      re('\\bsingle (?:mother|father|mom|mum|parent)\\b'),
      re(`\\braised by (?:${P}|a) (?:single |widowed )?(?:mother|father|grandmother|grandfather|grandparents|aunt|uncle)\\b`),
      re(`\\b${KIN} (?:left|abandoned|walked out)\\b`),
    ],
  },
  {
    id: 'modest_means',
    label: 'Grew up with little money',
    patterns: [
      re(
        "\\b(?:poverty|impoverished|working[- ]class|blue[- ]collar|food stamps|welfare|public housing|" +
          "hand-me-downs?|could(?:n't| not) afford|struggled financially|little money|no money|penniless|" +
          'money was tight|humble (?:beginnings|origins|means)|sold (?:nearly )?all their possessions|' +
          'grew up (?:poor|in poverty|with (?:very )?little)|(?:poor|low-income) (?:family|household|' +
          'neighbou?rhood|background|village|town))\\b',
      ),
      re('\\bon (?:a )?(?:full )?scholarship\\b'),
    ],
  },
  {
    id: 'affluent',
    label: 'Affluent or well-connected upbringing',
    patterns: [
      re(
        '\\b(?:wealthy|affluent|well[- ]off|well[- ]to[- ]do|prosperous family|privileged|upper[- ]middle[- ]class|' +
          'trust fund|prep school|private school|family fortune)\\b',
      ),
    ],
  },
  {
    id: 'technical_parent',
    label: 'A parent was an engineer, scientist or academic',
    patterns: [
      re(
        `\\b${KIN}\\b[^.]{0,80}\\b(?:engineers?|professors?|scientists?|physicists?|mathematicians?|programmers?|` +
          'chemists?|physicians?|doctors?|academics?|researchers?|surgeons?)\\b',
      ),
    ],
  },
  {
    id: 'business_family',
    label: 'A parent ran a business',
    patterns: [
      re('\\bfamily (?:business|firm|shop|store|company|farm|restaurant)\\b'),
      re(
        `\\b(?:${KIN}|grandfather|grandmother)\\b[^.]{0,60}\\b(?:entrepreneurs?|owned|ran (?:a|an|the|${P})|` +
          'founded|shopkeepers?|merchants?|businessm[ae]n|businesswom[ae]n|self-employed)\\b',
      ),
    ],
  },
  {
    id: 'rural',
    label: 'Grew up rural or in a small town',
    patterns: [
      re('\\b(?:grew up|raised|born|childhood|boyhood|girlhood)\\b[^.]{0,80}\\b(?:farm|village|rural|small town|countryside|ranch)\\b'),
    ],
  },
  {
    id: 'early_computing',
    label: 'Programming or electronics from childhood',
    patterns: [
      re('\\b(?:BASIC|Commodore|Apple II|TRS-80|ZX Spectrum|Heathkits?|Altair)\\b', ''),
      re('\\b(?:ham radio|soldering|circuit boards? at)\\b'),
      re('\\b(?:taught (?:himself|herself|themselves|myself)|learned|learning|began|started) (?:to |how to )?(?:program|code|coding|programming)\\b'),
      re(`\\b(?:first computer|wrote ${P} first (?:program|game|software|code))\\b`),
    ],
  },
  {
    id: 'gifted',
    label: 'Skipped grades, prodigy or competition winner',
    patterns: [
      re(
        '\\b(?:skipped (?:a |two |three |several )?grades?|prodig\\w+|olympiad|valedictorian|science fair|' +
          'gifted (?:student|child|pupil|program|class|and talented)|' +
          'spelling bee|math(?:ematics)? (?:competition|contest|team|club)|chess (?:champion|club|team|prodigy|master))\\b',
      ),
      re('\\b(?:graduated|finished school) (?:early|at (?:age )?(?:1[4-7]|fourteen|fifteen|sixteen|seventeen))\\b'),
    ],
  },
  {
    id: 'outsider',
    label: 'Bullied or an outsider at school',
    patterns: [
      re("\\b(?:bull(?:y|ied|ying)|outsider|loner|misfit|ostraci[sz]ed|teased|picked on|did(?:n't| not) fit in|kept (?:largely )?to (?:himself|herself|myself))\\b"),
    ],
  },
  {
    id: 'dropout',
    label: 'Left school or university early',
    patterns: [
      re('\\b(?:dropp?(?:ed|ing)? out|drop-?outs?|leave of absence)\\b'),
      re(`\\b(?:left|quit|abandoned) (?:Harvard|Stanford|MIT|college|university|school|graduate school|${P} (?:studies|degree|PhD|doctorate))\\b`),
      re(`\\bnever (?:graduated|finished (?:college|university|school|${P} degree))\\b`),
    ],
  },
  {
    id: 'elite_university',
    label: 'Attended a leading research university',
    patterns: [
      re(
        '\\b(?:Stanford|Harvard|MIT|Massachusetts Institute of Technology|Princeton|Yale|Caltech|Berkeley|' +
          'Carnegie Mellon|Oxford|Cambridge University|University of Cambridge|Imperial College|ETH Zurich|' +
          'École Polytechnique|Tsinghua|Peking University|IIT|Indian Institute of Technology|Technion|Waterloo)\\b',
        '',
      ),
    ],
  },
  {
    id: 'doctorate',
    label: 'Doctoral research or academic science',
    patterns: [re('(?:\\bPh\\.?D\\b|\\b(?:doctorate|doctoral|post-?doc\\w*|dissertation|thesis advis[eo]r)\\b)')],
  },
  {
    id: 'menial_jobs',
    label: 'Menial or night jobs when young',
    patterns: [
      re(
        "\\b(?:dishwasher|wash(?:ed|ing) dishes|busboy|waiter|waitress|janitor|paper route|newspaper route|" +
          "delivered newspapers|graveyard shift|night shift|mowed lawns|flipping burgers|McDonald's|Denny's|" +
          'clean(?:ed|ing) (?:toilets|bathrooms)|gas station|factory floor|stock(?:ed|ing) shelves|bartend\\w+|' +
          'cab driver|drove a taxi|apprenticed)\\b',
      ),
    ],
  },
  {
    id: 'young_hustle',
    label: 'Ran small ventures as a child or teenager',
    patterns: [
      re('\\b(?:sold|selling|resold|reselling)\\b[^.]{0,60}\\b(?:classmates|door[- ]to[- ]door|at school|neighbou?rs|schoolyard)\\b'),
      re(
        `\\b(?:first|started (?:a|${P})) (?:business|venture|company)\\b[^.]{0,60}\\b(?:at (?:age )?(?:\\d|ten|eleven|` +
          'twelve|thirteen|fourteen|fifteen|sixteen|seventeen)|as a (?:teenager|child|boy|girl|kid)|in high school)\\b',
      ),
      re('\\blemonade stand\\b'),
      re('\\bas a (?:teenager|child|boy|girl|kid)\\b[^.]{0,80}\\b(?:sold|business|profit|customers)\\b'),
    ],
  },
  {
    id: 'serial_founder',
    label: 'Started something before the company they are known for',
    patterns: [
      re('\\b(?:previous|earlier|first|prior) (?:startup|company|venture|business)\\b'),
      re('\\bserial entrepreneur\\b'),
    ],
  },
  {
    id: 'setback',
    label: 'Bankruptcy, firing or a failed venture',
    patterns: [
      re(
        '\\b(?:bankrupt\\w*|went under|(?:was|were|got) fired|laid off|ran out of money|shut (?:it |the company )?down|' +
          'insolven\\w+|was ousted|forced out|folded within|failed (?:startup|company|venture|business)|' +
          '(?:startup|company|venture|business) (?:had )?(?:failed|collapsed|folded))\\b',
      ),
    ],
  },
  {
    id: 'corporate_apprenticeship',
    label: 'Learned the trade inside an established company',
    patterns: [
      re(
        '\\b(?:worked|job|position|joined|interned|internship|engineer|hired) (?:at|for|with|by)\\b[^.]{0,40}\\b(?:Google|' +
          'Microsoft|Apple|IBM|Intel|Oracle|Amazon|Facebook|Meta|Netscape|Sun Microsystems|Hewlett-Packard|HP|AMD|' +
          'Bell Labs|Xerox|PayPal|Goldman Sachs|McKinsey|Fairchild|Atari|Tencent|Alibaba|Baidu|Siemens|Samsung)\\b',
        '',
      ),
    ],
  },
  {
    id: 'finance',
    label: 'Finance or trading background',
    patterns: [
      re(
        '\\b(?:hedge fund|investment bank\\w*|Wall Street|quant(?:itative)? (?:trader|fund|trading|analyst)|' +
          'trading (?:desk|floor|firm)|stockbroker|private equity)\\b',
      ),
    ],
  },
  {
    id: 'military',
    label: 'Military service',
    patterns: [
      re(
        '\\b(?:served|service|enlisted|conscripted|drafted|commissioned|officer)\\b[^.]{0,40}\\b(?:army|navy|air force|' +
          'marines|military|IDF|armed forces)\\b',
      ),
      re('\\b(?:military|national) service\\b'),
      re('\\bUnit 8200\\b', ''),
    ],
  },
  {
    id: 'spiritual',
    label: 'Religious upbringing or spiritual seeking',
    patterns: [
      re(
        '\\b(?:Zen|Buddhis\\w+|ashram|meditat\\w+|monaster\\w+|Mormon|missionary|devout\\w*|seminary|yeshiva|' +
          'Hare Krishna|pilgrimage|Quaker|Jesuit|church (?:choir|youth|every))\\b',
      ),
    ],
  },
  {
    id: 'athlete',
    label: 'Serious competitive sport',
    patterns: [
      re(
        '\\b(?:varsity|nationally ranked|national (?:team|champion\\w*)|team captain|Olympic\\w*|black belt|' +
          'competitive (?:swimmer|skier|runner|rower|gymnast|wrestler|cyclist|fencer|tennis)|' +
          '(?:swim|track|wrestling|rowing|football|basketball|hockey|ski|tennis|water polo) team)\\b',
      ),
    ],
  },
  {
    id: 'reader',
    label: 'Voracious reader or science-fiction fan',
    patterns: [
      re(
        '\\b(?:science fiction|sci-fi|voracious reader|read voraciously|devoured books|encyclopa?edias?|' +
          'read (?:everything|constantly|obsessively)|comic books|Tolkien|Asimov|Heinlein|Ayn Rand)\\b',
      ),
    ],
  },
  {
    id: 'hacker_gamer',
    label: 'Games, hacking or pranks',
    patterns: [
      re(
        '\\b(?:video ?games?|computer games?|hack(?:er|ers|ing|ed)|phreak\\w*|blue box(?:es)?|bulletin board|' +
          'modding|LAN part\\w+|arcade|pranks?)\\b',
      ),
    ],
  },
  {
    id: 'mentor',
    label: 'A pivotal teacher or mentor',
    patterns: [
      re(
        `\\b(?:mentor\\w*|took (?:him|her|them|me) under (?:his|her|their) wing|teacher (?:who|named)|` +
          `professor (?:who|named)|coach who|advis[eo]r who|changed ${P} life)\\b`,
      ),
    ],
  },
  {
    id: 'cofounder_bond',
    label: 'Met a co-founder at school or work',
    patterns: [
      re('\\bco-?founders?\\b[^.]{0,80}\\b(?:met|roommates?|classmates?|dorm|childhood friends?|high school|colleagues?)\\b'),
      re('\\b(?:roommates?|classmates?|childhood friends?|colleagues?)\\b[^.]{0,80}\\b(?:co-?found\\w+|started the company|future (?:partner|co-?founder))\\b'),
    ],
  },
  {
    id: 'health',
    label: 'Serious illness, disability or neurodivergence (their own or in the family)',
    patterns: [
      re(
        '\\b(?:dyslex\\w+|ADHD|autis\\w+|Asperger\\w*|stutter\\w*|polio|leukemia|cancer|tubercul\\w+|bedridden|' +
          'hospitali[sz]ed|chronic illness|(?<!Great )depression|bipolar|(?:went|was|legally|born) (?:deaf|blind))\\b',
      ),
    ],
  },
];

const THEME_BY_ID = new Map(THEMES.map((t) => [t.id, t]));
export const themeLabel = (id) => THEME_BY_ID.get(id)?.label || id;

/** Finds a theme by id or by words from its label. */
export function resolveTheme(text) {
  const q = fold(text).replace(/[^a-z0-9]+/g, ' ').trim();
  if (!q) return null;
  const byId = THEMES.find((t) => t.id === q.replace(/ /g, '_'));
  if (byId) return byId;
  const words = q.split(' ');
  const hits = THEMES.filter((t) => {
    const hay = fold(`${t.id.replace(/_/g, ' ')} ${t.label}`);
    return words.every((w) => hay.includes(w));
  });
  return hits.length === 1 ? hits[0] : null;
}

/**
 * @param {string[]} paragraphs plain text
 * @returns {Map<string, { p: number, snippet: string }[]>} theme id -> evidence (up to 3 passages)
 */
export function detectThemes(paragraphs) {
  const found = new Map();
  paragraphs.forEach((paragraph, p) => {
    for (const theme of THEMES) {
      const have = found.get(theme.id);
      if (have && have.length >= 3) continue;
      for (const sentence of sentences(paragraph)) {
        let hit = null;
        for (const pattern of theme.patterns) {
          hit = pattern.exec(sentence);
          if (hit) break;
        }
        if (!hit) continue;
        const list = have || [];
        list.push({ p, snippet: clip(sentence, hit.index) });
        found.set(theme.id, list);
        break;
      }
    }
  });
  return found;
}

// ----------------------------------------------------------------- facts

const MONTHS = /^(?:January|February|March|April|May|June|July|August|September|October|November|December)$/;

/**
 * Best-effort facts from the header and the opening paragraphs.
 * @returns {{ birthYear: number|null, birthPlace: string|null, foundedYear: number|null, ageAtFounding: number|null }}
 */
export function extractFacts(bio) {
  const years = String(bio.founded || '').match(/\b(1[6-9]\d\d|20\d\d)\b/g);
  const foundedYear = years ? Number(years[years.length - 1]) : null;

  let birthYear = null;
  let birthPlace = null;
  const ownName = new Set(
    String(bio.name || '')
      .toLowerCase()
      .split(/[^\p{L}]+/u)
      .filter((w) => w.length > 1),
  );
  for (const paragraph of bio.paragraphs.slice(0, 3).map(plainText)) {
    for (const sentence of sentences(paragraph)) {
      const born = /\bborn\b/i.exec(sentence);
      if (!born) continue;
      const rest = sentence.slice(born.index);
      const year = /\b(1[6-9]\d\d|20[01]\d)\b/.exec(rest);
      if (year && birthYear === null) birthYear = Number(year[1]);
      if (birthPlace === null) {
        const place = /\b(?:in|at|near)\s+((?:[A-Z\u00c0-\u00de][\w\u00c0-\u024f'\u2019.-]*)(?:(?:,\s+|\s+(?:de |del |la |le |am |upon |sur |of the |of )?)(?:[A-Z\u00c0-\u00de][\w\u00c0-\u024f'\u2019.-]*)){0,4})/g;
        for (let m = place.exec(rest); m; m = place.exec(rest)) {
          // "…, Taiwan" belongs to the place; "…, Ada Quill left" is the next clause.
          const parts = m[1].split(/,\s+/).map((part) => part.replace(/[,.]+$/, '').trim());
          while (parts.length > 1 && parts[parts.length - 1].split(/\s+/).some((w) => ownName.has(w.toLowerCase()))) parts.pop();
          const words = parts.filter(Boolean).join(', ');
          if (words && !MONTHS.test(words.split(/[ ,]/)[0])) {
            birthPlace = words;
            break;
          }
        }
      }
      if (birthYear !== null) break;
    }
    if (birthYear !== null) break;
  }

  let ageAtFounding = null;
  if (birthYear && foundedYear) {
    const age = foundedYear - birthYear;
    if (age >= 10 && age <= 90) ageAtFounding = age;
  }
  return { birthYear, birthPlace, foundedYear, ageAtFounding };
}

// ---------------------------------------------------------------- corpus

/**
 * Prepares one saved biography for analysis.
 * @param {{ name: string, company: string|null, decade: string }} entry
 * @param {object} bio saved biography
 */
export function buildDocument(entry, bio) {
  const paragraphs = bio.paragraphs.map(plainText);
  const paraTokens = paragraphs.map(tokenize);
  const tf = new Map();
  let length = 0;
  for (const tokens of paraTokens) {
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
    length += tokens.length;
  }
  return {
    name: entry.name,
    company: bio.company || entry.company,
    decade: entry.decade,
    founded: bio.founded || null,
    facts: extractFacts(bio),
    paragraphs,
    paraTokens,
    tf,
    length,
    themes: detectThemes(paragraphs),
  };
}

/** Collection statistics shared by search and ranking. */
export function buildCorpus(docs) {
  const df = new Map();
  let paragraphs = 0;
  let paragraphTokens = 0;
  let docTokens = 0;
  const themeDf = new Map();
  for (const doc of docs) {
    for (const term of doc.tf.keys()) df.set(term, (df.get(term) || 0) + 1);
    for (const tokens of doc.paraTokens) {
      paragraphs++;
      paragraphTokens += tokens.length;
    }
    docTokens += doc.length;
    for (const id of doc.themes.keys()) themeDf.set(id, (themeDf.get(id) || 0) + 1);
  }
  const N = docs.length;
  return {
    docs,
    N,
    df,
    themeDf,
    avgParagraph: paragraphs ? paragraphTokens / paragraphs : 1,
    avgDocument: N ? docTokens / N : 1,
    idf: (term) => {
      const n = df.get(term) || 0;
      return n ? Math.log(1 + (N - n + 0.5) / (n + 0.5)) : 0;
    },
    themeIdf: (id) => Math.log(1 + N / (1 + (themeDf.get(id) || 0))),
  };
}

const K1 = 1.2;
const B = 0.75;
const bm25 = (tf, length, average, idf) => (idf * tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * length) / average));

/** The sentence of a paragraph that carries the most of the wanted terms. */
function bestSentence(paragraph, wanted) {
  let best = { score: -1, text: paragraph };
  for (const sentence of sentences(paragraph)) {
    const seen = new Set(tokenize(sentence).filter((t) => wanted.has(t)));
    if (seen.size > best.score) best = { score: seen.size, text: sentence };
  }
  return clip(best.text, 0, 300);
}

/**
 * Full-text search over paragraphs. Text in "double quotes" must appear as written.
 * @returns {{ doc: object, score: number, passages: { p: number, score: number, snippet: string }[] }[]}
 */
export function searchPassages(corpus, query, opts = {}) {
  const perFounder = opts.perFounder ?? 2;
  const phrases = [...query.matchAll(/"([^"]+)"/g)].map((m) => fold(m[1]).replace(/\s+/g, ' ').trim()).filter(Boolean);
  const terms = [...new Set(tokenize(query.replace(/"/g, ' ')))];
  if (terms.length === 0 && phrases.length === 0) return [];
  const wanted = new Set(terms);

  const results = [];
  for (const doc of corpus.docs) {
    if (opts.decade && doc.decade !== opts.decade) continue;
    const passages = [];
    doc.paraTokens.forEach((tokens, p) => {
      if (phrases.length) {
        const folded = fold(doc.paragraphs[p]).replace(/\s+/g, ' ');
        if (!phrases.every((phrase) => folded.includes(phrase))) return;
      }
      const counts = new Map();
      for (const t of tokens) if (wanted.has(t)) counts.set(t, (counts.get(t) || 0) + 1);
      if (counts.size === 0 && phrases.length === 0) return;
      let score = phrases.length ? 0.5 : 0;
      for (const [term, tf] of counts) score += bm25(tf, tokens.length, corpus.avgParagraph, corpus.idf(term));
      // Prefer passages that cover more of the query, not one word many times.
      if (terms.length) score *= 0.5 + 0.5 * (counts.size / terms.length);
      if (score > 0) passages.push({ p, score, snippet: bestSentence(doc.paragraphs[p], wanted) });
    });
    if (passages.length === 0) continue;
    passages.sort((a, b) => b.score - a.score);
    results.push({ doc, score: passages[0].score + 0.25 * (passages[1]?.score || 0), passages: passages.slice(0, perFounder) });
  }
  results.sort((a, b) => b.score - a.score);
  return results.slice(0, opts.limit ?? 8);
}

/**
 * Ranks founders by how much their early life has in common with a described person.
 * @param {object} corpus
 * @param {string} description free text about the person
 * @returns {{ personThemes: string[], ranked: object[] }}
 */
export function rankCommonGround(corpus, description, opts = {}) {
  const personThemes = [...detectThemes(sentences(description).length ? [description] : []).keys()];
  const themeBudget = personThemes.reduce((sum, id) => sum + corpus.themeIdf(id), 0);

  // The description's most telling words: present in the library, but not everywhere.
  const terms = [...new Set(tokenize(description))]
    .map((term) => ({ term, idf: corpus.idf(term), df: corpus.df.get(term) || 0 }))
    .filter((t) => t.df > 0 && t.df <= Math.max(1, corpus.N * 0.6))
    .sort((a, b) => b.idf - a.idf)
    .slice(0, 40);
  const wanted = new Set(terms.map((t) => t.term));

  const exclude = new Set((opts.exclude || []).map((n) => fold(n)));
  const scored = [];
  let maxText = 0;
  for (const doc of corpus.docs) {
    if (opts.decade && doc.decade !== opts.decade) continue;
    if (exclude.has(fold(doc.name))) continue;
    let textScore = 0;
    const sharedTerms = [];
    for (const { term, idf } of terms) {
      const tf = doc.tf.get(term);
      if (!tf) continue;
      textScore += bm25(tf, doc.length, corpus.avgDocument, idf);
      sharedTerms.push(term);
    }
    const shared = personThemes.filter((id) => doc.themes.has(id));
    const themeScore = themeBudget ? shared.reduce((sum, id) => sum + corpus.themeIdf(id), 0) / themeBudget : 0;
    maxText = Math.max(maxText, textScore);
    scored.push({ doc, textScore, themeScore, shared, sharedTerms });
  }

  for (const s of scored) {
    const text = maxText ? s.textScore / maxText : 0;
    s.score = themeBudget ? 0.65 * s.themeScore + 0.35 * text : text;
  }
  scored.sort((a, b) => b.score - a.score);

  const ranked = scored
    .filter((s) => s.score > 0 && (!themeBudget || s.shared.length > 0 || s.textScore >= 0.5 * maxText))
    .slice(0, opts.limit ?? 6)
    .map((s) => {
      // The single passage closest to the description's own words.
      let passage = null;
      s.doc.paraTokens.forEach((tokens, p) => {
        const counts = new Map();
        for (const t of tokens) if (wanted.has(t)) counts.set(t, (counts.get(t) || 0) + 1);
        if (counts.size < 2) return;
        let score = 0;
        for (const [term, tf] of counts) score += bm25(tf, tokens.length, corpus.avgParagraph, corpus.idf(term));
        if (!passage || score > passage.score) passage = { p, score };
      });
      return {
        doc: s.doc,
        score: s.score,
        sharedThemes: s.shared
          .sort((a, b) => corpus.themeIdf(b) - corpus.themeIdf(a))
          .map((id) => ({ id, evidence: s.doc.themes.get(id)[0] })),
        sharedTerms: s.sharedTerms.slice(0, 6),
        passage: passage ? { p: passage.p, snippet: bestSentence(s.doc.paragraphs[passage.p], wanted) } : null,
      };
    });
  return { personThemes, ranked };
}
