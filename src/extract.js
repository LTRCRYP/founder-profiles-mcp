// Functions in this file run INSIDE the page (via page.evaluate), so each one
// must be self-contained: no imports, no references to anything outside its
// own body.
//
// They read the rendered reader the way a visitor sees it and deliberately
// rely on document semantics (headings, <article>, lists, buttons, visible
// text) instead of CSS class names, which change with every site build.

/**
 * Reads the founder index from the left-hand list.
 * @returns {{ total: number|null, groups: { decade: string, entries: { name: string, company: string|null }[] }[] }}
 */
export function readIndex() {
  const clean = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim();
  const BUTTON = 'button, [role="button"]';
  const SKIP_INSIDE = 'article, [role="article"], h1, h2, h3, [role="dialog"], ' + BUTTON;
  const out = { total: null, groups: [] };
  const all = document.querySelectorAll('body *');

  for (const el of all) {
    if (el.children.length !== 0) continue;
    const m = /^(\d[\d,]*)\s+biograph(?:y|ies)$/i.exec(clean(el));
    if (m) {
      out.total = Number(m[1].replace(/,/g, ''));
      break;
    }
  }

  // Decade labels ("2020s") head each group of rows.
  const labels = [];
  for (const el of all) {
    if (el.children.length !== 0 || !/^\d{4}s$/.test(clean(el))) continue;
    if (el.closest(SKIP_INSIDE)) continue;
    labels.push(el);
  }
  if (labels.length === 0) return out;

  // The list is the smallest element holding every label (and some rows).
  let list = labels[0].parentElement;
  while (list && list !== document.body) {
    const holdsAll = labels.every((l) => list.contains(l));
    if (holdsAll && list.querySelector(BUTTON)) break;
    list = list.parentElement;
  }
  if (!list) return out;

  // Walk the list in reading order: each row belongs to the label before it.
  const labelSet = new Set(labels);
  const seenEntries = new Set();
  let current = null;
  for (const el of list.querySelectorAll('*')) {
    if (labelSet.has(el)) {
      current = { decade: clean(el), entries: [] };
      out.groups.push(current);
      continue;
    }
    if (!current || !el.matches(BUTTON)) continue;
    const whole = clean(el);
    if (!whole) continue;
    const leaves = Array.from(el.querySelectorAll('*'))
      .filter((e) => e.children.length === 0)
      .map(clean)
      .filter(Boolean);
    // "7 more" unfolds the rest of a decade. Remember the button, because its
    // label changes once it has been pressed. A founder row has two texts.
    if (/^\d+\s+more$/i.test(whole)) {
      el.setAttribute('data-fp-mcp-fold', '1');
      continue;
    }
    if (leaves.length > 1) el.removeAttribute('data-fp-mcp-fold');
    else if (el.hasAttribute('data-fp-mcp-fold') || /^(show\s+)?(less|fewer)$|^(collapse|hide)$/i.test(whole)) continue;
    const name = leaves.length ? leaves[0] : whole;
    const company = leaves.length > 1 ? leaves.slice(1).join(' ') : null;
    const key = current.decade + '|' + name + '|' + (company || '');
    if (seenEntries.has(key)) continue;
    seenEntries.add(key);
    current.entries.push({ name, company });
  }
  out.groups = out.groups.filter((g) => g.entries.length);
  return out;
}

/**
 * Marks the list button for one founder so the driver can click it. If the
 * row's decade has a "N more" toggle (rows beyond the first few are folded
 * away), that toggle is marked too.
 * @param {{ name: string, company?: string|null }} wanted
 * @returns {{ found: boolean, visible: boolean, hasToggle: boolean }}
 */
export function markEntryButton(wanted) {
  const clean = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim();
  const MARK = 'data-fp-mcp-target';
  const TOGGLE = 'data-fp-mcp-toggle';
  const BUTTON = 'button, [role="button"]';
  for (const old of document.querySelectorAll('[' + MARK + '], [' + TOGGLE + ']')) {
    old.removeAttribute(MARK);
    old.removeAttribute(TOGGLE);
  }

  const candidates = [];
  for (const btn of document.querySelectorAll(BUTTON)) {
    if (btn.closest('article, [role="article"], [role="dialog"]')) continue;
    const leaves = Array.from(btn.querySelectorAll('*'))
      .filter((e) => e.children.length === 0)
      .map(clean)
      .filter(Boolean);
    if (leaves.length === 0 || leaves[0] !== wanted.name) continue;
    if (leaves.length === 1 && btn.hasAttribute('data-fp-mcp-fold')) continue;
    const company = leaves.length > 1 ? leaves.slice(1).join(' ') : null;
    candidates.push({ btn, company });
  }
  if (candidates.length === 0) return { found: false, visible: false, hasToggle: false };
  const exact = candidates.find((c) => wanted.company && c.company === wanted.company);
  const target = (exact || candidates[0]).btn;
  target.setAttribute(MARK, '1');
  const box = target.getBoundingClientRect();
  const style = getComputedStyle(target);
  const visible = box.width > 0 && box.height > 0 && style.visibility !== 'hidden';

  // The row's own decade group is the largest ancestor holding one decade label.
  const decadeLabels = (root) =>
    Array.from(root.querySelectorAll('*')).filter((e) => e.children.length === 0 && /^\d{4}s$/.test(clean(e))).length;
  let group = null;
  for (let node = target.parentElement; node && node !== document.body; node = node.parentElement) {
    const count = decadeLabels(node);
    if (count === 1) group = node;
    if (count > 1) break;
  }
  let hasToggle = false;
  if (group) {
    for (const btn of group.querySelectorAll(BUTTON)) {
      if (/^\d+\s+more$/i.test(clean(btn))) {
        btn.setAttribute(TOGGLE, '1');
        hasToggle = true;
        break;
      }
    }
  }
  return { found: true, visible, hasToggle };
}

/**
 * A cheap fingerprint of the biography pane, used to tell when a newly
 * selected biography has finished rendering.
 * @returns {{ heading: string, length: number, paragraphs: number }}
 */
export function biographySignature() {
  const clean = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '');
  const article = document.querySelector('article, [role="article"]');
  const headings = Array.from(document.querySelectorAll('h1, [role="heading"][aria-level="1"]'));
  const above = article
    ? headings.filter((h) => h.compareDocumentPosition(article) & Node.DOCUMENT_POSITION_FOLLOWING)
    : [];
  const h1 = above.length ? above[above.length - 1] : headings[0];
  return {
    heading: clean(h1),
    length: article ? (article.textContent || '').length : 0,
    paragraphs: article ? article.querySelectorAll('p, [role="paragraph"]').length : 0,
  };
}

/**
 * Reads the biography currently shown in the reading pane.
 * @returns {null | {
 *   name: string, subtitle: string|null, company: string|null, founded: string|null,
 *   wordCount: number|null, readingMinutes: number|null,
 *   paragraphs: string[], sources: { n: number, title: string|null, url: string }[]
 * }}
 */
export function readBiography() {
  const clean = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim();
  const article = document.querySelector('article, [role="article"]');
  if (!article) return null;
  const before = (el) => Boolean(el.compareDocumentPosition(article) & Node.DOCUMENT_POSITION_FOLLOWING);
  const headings = Array.from(document.querySelectorAll('h1, [role="heading"][aria-level="1"]'));
  const above = headings.filter(before);
  const h1 = above.length ? above[above.length - 1] : headings[0];
  if (!h1) return null;

  const pane = (function findPane() {
    let node = article.parentElement;
    while (node && node !== document.body && !node.contains(h1)) node = node.parentElement;
    return node || document.body;
  })();

  // Header line, e.g. "Nvidia — Founded April 5, 1993".
  let subtitle = null;
  for (const p of pane.querySelectorAll('p, [role="paragraph"]')) {
    if (article.contains(p) || !before(p)) continue;
    const t = clean(p);
    if (t) {
      subtitle = t;
      break;
    }
  }
  let company = null;
  let founded = null;
  if (subtitle) {
    const m = /^(.*?)\s*[—–-]\s*Founded\s+(.+)$/i.exec(subtitle);
    if (m) {
      company = m[1].trim() || null;
      founded = m[2].trim() || null;
    }
  }

  // Word count and reading time shown above the text.
  let wordCount = null;
  let readingMinutes = null;
  for (const el of pane.querySelectorAll('*')) {
    if (el.children.length !== 0 || article.contains(el) || !before(el)) continue;
    const t = clean(el);
    if (wordCount === null && /^\d{1,3}(,\d{3})+$|^\d{2,6}$/.test(t)) wordCount = Number(t.replace(/,/g, ''));
    const m = /^(\d+)\s*min(?:ute)?s?$/i.exec(t);
    if (readingMinutes === null && m) readingMinutes = Number(m[1]);
  }

  // Body text. Footnote links become [n] markers; their targets are collected.
  const cited = new Map();
  const isMarker = (s) => /^\[\d+\]$/.test(s);
  function render(node) {
    const parts = [];
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        parts.push({ text: child.nodeValue || '', el: false });
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const tag = child.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'svg' || tag === 'button') continue;
      if (tag === 'br') {
        parts.push({ text: '\n', el: false });
        continue;
      }
      if (tag === 'a' && child.getAttribute('href')) {
        const label = clean(child);
        if (/^\d+$/.test(label)) {
          cited.set(Number(label), child.href);
          parts.push({ text: '[' + label + ']', el: true });
        } else if (label) {
          parts.push({ text: '[' + label + '](' + child.href + ')', el: true });
        }
        continue;
      }
      if (tag === 'sup') {
        const label = clean(child);
        parts.push({ text: /^\d+$/.test(label) ? '[' + label + ']' : label, el: true });
        continue;
      }
      parts.push({ text: render(child), el: true });
    }
    // Sentences are separate inline elements with no whitespace between them,
    // so re-insert the space a reader sees. Markers hug the text before them.
    let out = '';
    let prevWasEl = false;
    for (const part of parts) {
      if (!part.text) continue;
      if (
        out &&
        prevWasEl &&
        part.el &&
        !isMarker(part.text) &&
        !/\s$/.test(out) &&
        !/^[\s.,;:!?)\]’”]/.test(part.text)
      ) {
        out += ' ';
      }
      out += part.text;
      prevWasEl = part.el;
    }
    return out;
  }

  let blocks = Array.from(article.querySelectorAll('p, [role="paragraph"]'));
  if (blocks.length === 0) blocks = Array.from(article.children);
  const paragraphs = blocks
    .map((p) => render(p).replace(/[ \t ]+/g, ' ').replace(/ ?\n ?/g, '\n').trim())
    .filter(Boolean);

  // Numbered source list under the text.
  let list = null;
  const lists = Array.from(document.querySelectorAll('ul, ol, [role="list"]')).filter(
    (l) => !article.contains(l) && !before(l) && l.querySelector('a[href]'),
  );
  list = lists.find((l) => pane.contains(l)) || lists[0] || null;
  const listed = [];
  if (list) {
    for (const item of list.querySelectorAll('li, [role="listitem"]')) {
      const a = item.querySelector('a[href]');
      if (a) listed.push({ title: clean(a) || null, url: a.href });
    }
  }
  const byUrl = new Map(listed.map((s) => [s.url, s.title]));
  const numbers = new Set(cited.keys());
  listed.forEach((_, i) => numbers.add(i + 1));
  const sources = Array.from(numbers)
    .sort((a, b) => a - b)
    .map((n) => {
      const fromList = listed[n - 1] || null;
      const url = cited.get(n) || (fromList && fromList.url);
      const title = byUrl.get(url) || (fromList && fromList.url === url ? fromList.title : null);
      return { n, title: title || null, url };
    })
    .filter((s) => s.url);

  return {
    name: clean(h1),
    subtitle,
    company,
    founded,
    wordCount,
    readingMinutes,
    paragraphs,
    sources,
  };
}
