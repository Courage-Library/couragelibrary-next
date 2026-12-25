/**
 * LEGAL-PAGES-1: a parser for the ONE trusted file docs/legal/LEGAL_PAGES_v1.md (owner-approved legal text). It knows
 * only the subset that file uses: "## N. Title" pages, "### N.M Title" sections, paragraphs, "- " and "1. " lists,
 * pipe tables, the "**Last updated:** {{LAST_UPDATED}}" line, the Coins HTML comment and (ONBOARD-FIX-1 Part B, v2) the
 * two account-deletion comments, each placed on the line right before ONE block (paragraph, list or table) that renders
 * only while ACCOUNT_DELETION_ENABLED is on / off (the block gets when: "deletion-on" | "deletion-off"). Inline markers (**bold**,
 * [text](url)) stay in the strings; the page renderer formats them. Anything else throws, so a new construct in a future
 * text version cannot be silently dropped.
 * Used by scripts/content/legal-pages-1-gen.cjs (writes content/legal/legal-pages.ts) and the verbatim gate
 * scripts/test_legal_pages1.cjs. Not a general markdown parser; no dependency.
 */
const COINS_COMMENT = '<!-- RENDER ONLY WHEN THE COINS FEATURE FLAG IS ON -->';
const LAST_UPDATED_LINE = '**Last updated:** {{LAST_UPDATED}}';
const DELETION_ON_COMMENT = '<!-- RENDER ONLY WHEN ACCOUNT DELETION IS ON -->';
const DELETION_OFF_COMMENT = '<!-- RENDER ONLY WHEN ACCOUNT DELETION IS OFF -->';

const slug = (s) =>
  s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const cells = (line) => {
  const t = line.trim();
  if (!t.startsWith('|') || !t.endsWith('|')) throw new Error(`LEGAL-MD: not a table row: ${line}`);
  return t.slice(1, -1).split('|').map((c) => c.trim());
};

/** → [{ number, title, intro: Block[], sections: [{ number, title, id, coins, blocks: Block[] }] }] */
function parseLegalMarkdown(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const pages = [];
  let page = null;
  let section = null;
  let i = 0;
  let when = null;
  const target = () => {
    if (!page) throw new Error(`LEGAL-MD: content before the first page at line ${i + 1}`);
    const blocks = section ? section.blocks : page.intro;
    // a deletion marker applies to exactly the next block (added as the LAST key, so v1 output is unchanged)
    return { push: (b) => { blocks.push(when ? { ...b, when } : b); when = null; } };
  };
  // the preamble (title, notes) before the first "## " page is not page text
  while (i < lines.length && !/^## /.test(lines[i])) i++;
  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();
    if (t === '' || t === '---') {
      i++;
      continue;
    }
    let m;
    if (when && (/^#{2,3} /.test(t) || t === COINS_COMMENT || t === DELETION_ON_COMMENT || t === DELETION_OFF_COMMENT)) throw new Error(`LEGAL-MD: a deletion marker must be followed by a block (line ${i + 1})`);
    if (t === DELETION_ON_COMMENT || t === DELETION_OFF_COMMENT) {
      if (!section) throw new Error('LEGAL-MD: deletion marker outside a section');
      when = t === DELETION_ON_COMMENT ? 'deletion-on' : 'deletion-off';
      i++;
      continue;
    }
    if ((m = /^## (\d+)\. (.+)$/.exec(t))) {
      page = { number: m[1], title: m[2], intro: [], sections: [], lastUpdated: false };
      section = null;
      pages.push(page);
      i++;
      continue;
    }
    if ((m = /^### (\d+\.\d+) (.+)$/.exec(t))) {
      section = { number: m[1], title: m[2], id: slug(m[2]), coins: false, blocks: [] };
      page.sections.push(section);
      i++;
      continue;
    }
    if (t === COINS_COMMENT) {
      if (!section) throw new Error('LEGAL-MD: Coins marker outside a section');
      section.coins = true;
      i++;
      continue;
    }
    if (t === LAST_UPDATED_LINE) {
      if (section || page.intro.length) throw new Error('LEGAL-MD: "Last updated" must open its page');
      page.lastUpdated = true;
      i++;
      continue;
    }
    if (t.startsWith('|')) {
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(cells(lines[i++]));
      if (rows.length < 2 || !rows[1].every((c) => /^-+$/.test(c))) throw new Error(`LEGAL-MD: table without a separator row near line ${i}`);
      const head = rows[0];
      target().push({ type: 'table', head: head.every((c) => c === '') ? null : head, rows: rows.slice(2) });
      continue;
    }
    if (/^- /.test(t)) {
      const items = [];
      while (i < lines.length && /^- /.test(lines[i].trim())) items.push(lines[i++].trim().slice(2));
      target().push({ type: 'ul', items });
      continue;
    }
    if (/^\d+\. /.test(t)) {
      const items = [];
      while (i < lines.length && /^\d+\. /.test(lines[i].trim())) items.push(lines[i++].trim().replace(/^\d+\. /, ''));
      target().push({ type: 'ol', items });
      continue;
    }
    if (/^(#|<|>|```)/.test(t)) throw new Error(`LEGAL-MD: unsupported construct at line ${i + 1}: ${t.slice(0, 40)}`);
    target().push({ type: 'p', text: t });
    i++;
  }
  if (when) throw new Error('LEGAL-MD: a deletion marker at the end of the file');
  return pages;
}

/** Inline markers → plain text, as a reader sees it: "**x**" → "x", "[x](url)" → "x". */
const plainInline = (s) => s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1');

/** Every text unit of one page (paragraphs, list items, table cells), inline markers removed. */
function pageTexts(page, { coins, deletion = false }) {
  const out = [];
  const add = (blocks) => {
    for (const b of blocks) {
      if (b.when && (b.when === 'deletion-on') !== deletion) continue;
      if (b.type === 'p') out.push(plainInline(b.text));
      else if (b.type === 'ul' || b.type === 'ol') out.push(...b.items.map(plainInline));
      else if (b.type === 'table') out.push(...[...(b.head || []), ...b.rows.flat()].filter((c) => c !== '').map(plainInline));
    }
  };
  add(page.intro);
  for (const s of page.sections) if (coins || !s.coins) add(s.blocks);
  return out;
}

module.exports = { parseLegalMarkdown, pageTexts, plainInline, slug, COINS_COMMENT, DELETION_ON_COMMENT, DELETION_OFF_COMMENT };
