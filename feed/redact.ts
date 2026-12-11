const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const URL_ = /https?:\/\/\S+/g;
const CANDIDATE = /[A-Za-z0-9_-]{24,}/g;
const MAX = 80;

// Hyphenated lowercase words ("kiosk-display-admin-ui2") are ordinary lane names; random
// credentials carry many digits, several capitals, or one long unbroken segment.
function looksLikeToken(candidate: string): boolean {
  const digits = (candidate.match(/\d/g) ?? []).length;
  const capitals = (candidate.match(/[A-Z]/g) ?? []).length;
  const longestSegment = Math.max(...candidate.split(/[-_]/).map((s) => s.length));
  return digits >= 4 || capitals >= 2 || longestSegment >= 20;
}

export function redact(text: string, max = MAX): string {
  const masked = text
    .replace(EMAIL, '[email]')
    .replace(URL_, '[url]')
    .replace(CANDIDATE, (c) => (looksLikeToken(c) ? '[token]' : c));
  return masked.length > max ? masked.slice(0, max - 1) + '…' : masked;
}

const EMPHASIS = /(^|[\s(])[*_~`]+(?=\S)|(?<=\S)[*_~`]+(?=[\s).,:;!?]|$)/gm;

// Links keep their label and mentions become readable; entities stay encoded so `&gt;` quotes are still visible.
function slackRefs(mrkdwn: string): string {
  return mrkdwn
    .replace(/<([^|>]+)\|([^>]+)>/g, (_, target: string, label: string) =>
      target.startsWith('@') ? '@user' : target.startsWith('#') ? `#${label}` : label)
    .replace(/<@[^>]+>/g, '@user')
    .replace(/<!(\w+)[^>]*>/g, '@$1')
    .replace(/<#[^>]+>/g, '#channel')
    .replace(/<([^>]+)>/g, '$1');
}

function decodeEntities(text: string): string {
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

// Slack mrkdwn to plain text: links keep their label, mentions become readable, markup and entities go.
// The result still passes through redact, so a link label that is itself a URL is masked.
export function plainText(mrkdwn: string): string {
  return decodeEntities(slackRefs(mrkdwn).replace(/```/g, '').replace(EMPHASIS, '$1').replace(/^&gt;\s?/gm, ''))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export type SpanStyle = 'bold' | 'code';
export interface Span { text: string; style?: SpanStyle }
export interface Block { kind: 'heading' | 'bullet' | 'text'; spans: Span[] }

const MAX_BLOCKS = 40;
const BULLET = /^(?:[•◦▪‣]|[-*])\s+/;
const INLINE = /`([^`\n]+)`|(?<![\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g;
// Characters an email, URL or token can be made of. Two spans that meet on such characters are merged before
// redaction, so markup can never split a secret into pieces too short to be masked.
const JOINS = /[\w@.+:/%?=&#~-]/;
// A git commit id quoted as code is shown by its short form. Only exactly 40 lowercase hex inside a code span:
// 64-hex (sha256) and anything in plain text stay masked, since secrets often share that shape.
const COMMIT_ID = /(?<![\w-])[0-9a-f]{40}(?![\w-])/g;

function spansOf(line: string): Span[] {
  const out: Span[] = [];
  const push = (text: string, style?: SpanStyle) => {
    if (!text) return;
    const prev = out.at(-1);
    if (prev && prev.style === style) prev.text += text;
    else if (prev && JOINS.test(prev.text.at(-1) ?? '') && JOINS.test(text[0] ?? '')) {
      // A merge across styles drops the style, so plain text never gains code-only treatment.
      prev.text += text;
      delete prev.style;
    } else out.push(style ? { text, style } : { text });
  };
  let at = 0;
  for (const m of line.matchAll(INLINE)) {
    push(line.slice(at, m.index).replace(EMPHASIS, '$1'));
    if (m[1] !== undefined) push(m[1], 'code');
    else push((m[2] ?? '').replace(/`/g, ''), 'bold');
    at = m.index + m[0].length;
  }
  push(line.slice(at).replace(EMPHASIS, '$1'));
  return out;
}

// Slack mrkdwn to a small block list the kiosk can lay out: one block per non-blank line, a leading bold span
// makes a heading, `•`/`-` lines are bullets, and spans are bold or code. Every span is redacted, and the whole
// list shares one character budget; a cut ends with `…`.
export function bodyBlocks(mrkdwn: string, max: number): Block[] {
  const blocks: Block[] = [];
  let budget = max;
  let fence = false;
  let cut = false;
  for (const raw of slackRefs(mrkdwn).split('\n')) {
    let line = raw.replace(/^&gt;\s?/, '').trim();
    const fenced = fence || line.startsWith('```');
    if (line.includes('```')) {
      if ((line.match(/```/g) ?? []).length % 2 === 1) fence = !fence;
      line = line.replace(/```/g, '').trim();
    }
    line = decodeEntities(line).replace(/[ \t]+/g, ' ');
    if (!line) continue;
    if (budget <= 0 || blocks.length >= MAX_BLOCKS) { cut = true; break; }
    const bullet = !fenced && BULLET.test(line);
    const spans = fenced ? [{ text: line, style: 'code' as const }] : spansOf(bullet ? line.replace(BULLET, '') : line);
    const kept: Span[] = [];
    for (const s of spans) {
      if (budget <= 0) { cut = true; break; }
      const full = redact(s.style === 'code' ? s.text.replace(COMMIT_ID, (id) => `${id.slice(0, 7)}…`) : s.text, Infinity);
      if (full.length > budget) cut = true;
      const text = cut ? full.slice(0, budget - 1) + '…' : full;
      budget -= text.length;
      kept.push(s.style ? { text, style: s.style } : { text });
    }
    if (kept.length) blocks.push({ kind: bullet ? 'bullet' : kept[0]?.style === 'bold' ? 'heading' : 'text', spans: kept });
    if (cut) break;
  }
  const last = blocks.at(-1)?.spans.at(-1);
  if (cut && last && !last.text.endsWith('…')) last.text += '…';
  return blocks;
}
