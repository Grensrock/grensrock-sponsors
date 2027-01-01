/* ============================================================
   Formatting in a mail the team writes to the sponsors
   ============================================================
   The message stays plain text (lib/email/layout.ts), so formatting is
   written in it:
     **bold**   *italic*   __underlined__   [words](link)
   and lists are lines starting with "- " or "1. ". The buttons above the
   message put these in; the preview shows what they become. In the text
   part of the mail they are taken out again.
   ============================================================ */

/* [words](link), a bare link, bold, underlined, italic — in the groups 1 to 6.
   No lookbehind: this file is loaded with the whole app, and an older Safari
   refuses such an expression outright. */
const TOKEN =
  /\[([^\]\n]+)\]\(((?:[^\s()]|\([^\s()]*\))+)\)|(https?:\/\/[^\s<>"]+)|\*\*(\S|\S.*?\S)\*\*(?!\*)|__(\S|\S.*?\S)__(?!_)|\*([^\s*]|[^\s*].*?\S)\*(?![\p{L}\p{N}*])/gu;
const WORD_OR_STAR = /[\p{L}\p{N}*]/u;

export interface MarkWriter {
  text: (s: string) => string;
  /** `words` is already written, or null for a bare link in the text. */
  link: (url: string, words: string | null) => string;
  wrap: (tag: "b" | "i" | "u", inner: string) => string;
}

/** "grensrock.be" and "info@grensrock.be" work as a link too. Anything that
    isn't a web or mail address ends up as an https link, so never as a script. */
export const toUrl = (s: string) =>
  /^(https?:\/\/|mailto:)/i.test(s) ? s : /^[^/\s]+@[^/\s]+$/.test(s) ? `mailto:${s}` : `https://${s}`;

/** Writes one line of text, with the formatting in it, the way `w` says. */
export function writeMarks(line: string, w: MarkWriter): string {
  let out = "";
  let last = 0;
  const token = new RegExp(TOKEN);
  for (let m = token.exec(line); m; m = token.exec(line)) {
    const [all, words, href, bare, bold, underlined, italic] = m;
    /* Italic only around whole words, so "5*3*2" stays a sum. */
    if (italic && m.index > 0 && WORD_OR_STAR.test(line[m.index - 1])) {
      token.lastIndex = m.index + 1;
      continue;
    }
    out += w.text(line.slice(last, m.index));
    last = m.index + all.length;
    if (href) out += w.link(toUrl(href), writeMarks(words, { ...w, link: (url) => w.text(url) }));
    else if (bare) {
      /* A full stop or closing bracket after a link is the sentence's. */
      const url = bare.replace(/[.,;:!?)*]+$/, "");
      out += w.link(url, null);
      last = m.index + url.length;
    } else if (bold) out += w.wrap("b", writeMarks(bold, w));
    else if (underlined) out += w.wrap("u", writeMarks(underlined, w));
    else out += w.wrap("i", writeMarks(italic, w));
    token.lastIndex = last;
  }
  return out + w.text(line.slice(last));
}

/** The text without the formatting, for the text part of the mail. */
export const stripMarks = (text: string) =>
  text
    .split("\n")
    .map((line) =>
      writeMarks(line, {
        text: (s) => s,
        link: (url, words) => {
          const shown = url.replace(/^mailto:/i, "");
          return words === null || words === shown || words === url ? shown : `${words} (${shown})`;
        },
        wrap: (_, inner) => inner,
      }),
    )
    .join("\n");

/* ---------- a company called "A*B*C" ----------
   What is filled in for a sponsor is never formatting. Its marks are swapped
   for characters nobody types while the mail is laid out, and put back after. */
const SHIELD = 0xe000;
export const shieldMarks = (s: string) =>
  s.replace(/[*_[\]]/g, (c) => String.fromCharCode(SHIELD + c.charCodeAt(0)));
export const unshieldMarks = (s: string) =>
  s.replace(/[\ue000-\ue07f]/g, (c) => String.fromCharCode(c.charCodeAt(0) - SHIELD));

/* ============================================================
   The buttons: each takes the text and what is selected in it, and gives
   back both as they become.
   ============================================================ */

export interface Edit {
  text: string;
  from: number;
  to: number;
}

export type Mark = "**" | "*" | "__";
const LIST_START = /^[ \t]*(?:[•\-*]|\d{1,3}[.)])[ \t]+/;

const linesIn = (text: string, from: number, to: number) => {
  const start = text.lastIndexOf("\n", from - 1) + 1;
  const end = text.indexOf("\n", to);
  return { start, end: end < 0 ? text.length : end };
};

/** How many of `c` stand on both sides of this stretch. */
function around(text: string, from: number, to: number, c: string) {
  let n = 0;
  while (text[from - n - 1] === c && text[to + n] === c) n++;
  return n;
}
/* One star is italic, two bold, three both. */
const has = (n: number, mark: Mark) => (mark === "*" ? n % 2 === 1 : n >= 2);

/** Puts the mark around the selection, or takes it away. Each line gets its
    own, as a mark doesn't run on past the end of a line. */
export function toggleMark({ text, from, to }: Edit, mark: Mark): Edit {
  const c = mark[0];
  const parts: { from: number; to: number }[] = [];
  for (let at = from; at <= to; ) {
    const { start, end } = linesIn(text, at, at);
    const bullet = LIST_START.exec(text.slice(start, end))?.[0].length || 0;
    let a = Math.max(from, start + bullet);
    let b = Math.min(to, end);
    while (a < b && /\s/.test(text[a])) a++;
    while (b > a && /\s/.test(text[b - 1])) b--;
    /* The marks themselves were selected as well. */
    while (b - a > 2 && /[*_]/.test(text[a]) && text[a] === text[b - 1]) {
      a++;
      b--;
    }
    if (b > a) parts.push({ from: a, to: b });
    at = end + 1;
  }
  /* Nothing selected: a pair to type between. */
  if (parts.length === 0) parts.push({ from, to: from });

  const off = parts.every((p) => has(around(text, p.from, p.to, c), mark));
  let out = text;
  let sel = { from: 0, to: 0 };
  for (const p of [...parts].reverse()) {
    const on = has(around(text, p.from, p.to, c), mark);
    if (!off && on) {
      sel = { from: p.from, to: sel.to || p.to };
      continue;
    }
    const k = mark.length;
    const inner = text.slice(p.from, p.to);
    const shift = off ? -k : k;
    out = off
      ? out.slice(0, p.from - k) + inner + out.slice(p.to + k)
      : out.slice(0, p.from) + mark + inner + mark + out.slice(p.to);
    /* Going backwards, so what was done after this stretch moves along. */
    sel = { from: p.from + shift, to: (sel.to ? sel.to + 2 * shift : p.to + shift) };
  }
  return { text: out, ...sel };
}

/** Makes the selected lines a list, or plain lines again. */
export function toggleList({ text, from, to }: Edit, kind: "bullet" | "number"): Edit {
  const { start, end } = linesIn(text, from, to);
  const lines = text.slice(start, end).split("\n");
  const is = kind === "bullet" ? /^[ \t]*[•\-*][ \t]+/ : /^[ \t]*\d{1,3}[.)][ \t]+/;
  const filled = lines.filter((l) => l.trim());
  const off = filled.length > 0 && filled.every((l) => is.test(l));
  let n = 0;
  const next = lines
    .map((l) => {
      /* Blank lines between the items stay; a blank line alone starts a list. */
      if (!l.trim() && lines.length > 1) return l;
      const bare = l.replace(LIST_START, "");
      return off ? bare : (kind === "bullet" ? "- " : `${++n}. `) + bare;
    })
    .join("\n");
  const out = text.slice(0, start) + next + text.slice(end);
  const last = start + next.length;
  return { text: out, from: lines.length > 1 ? start : last, to: last };
}

/** Puts a link in place of the selection. */
export function insertLink({ text, from, to }: Edit, words: string, url: string): Edit {
  const shown = words.replace(/[[\]\n]+/g, " ").trim();
  const link = shown ? `[${shown}](${url})` : toUrl(url);
  return { text: text.slice(0, from) + link + text.slice(to), from: from + link.length, to: from + link.length };
}
