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

// Slack mrkdwn to plain text: links keep their label, mentions become readable, markup and entities go.
// The result still passes through redact, so a link label that is itself a URL is masked.
export function plainText(mrkdwn: string): string {
  return mrkdwn
    .replace(/<([^|>]+)\|([^>]+)>/g, (_, target: string, label: string) =>
      target.startsWith('@') ? '@user' : target.startsWith('#') ? `#${label}` : label)
    .replace(/<@[^>]+>/g, '@user')
    .replace(/<!(\w+)[^>]*>/g, '@$1')
    .replace(/<#[^>]+>/g, '#channel')
    .replace(/<([^>]+)>/g, '$1')
    .replace(/```/g, '')
    .replace(/(^|[\s(])[*_~`]+(?=\S)|(?<=\S)[*_~`]+(?=[\s).,:;!?]|$)/gm, '$1')
    .replace(/^&gt;\s?/gm, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
