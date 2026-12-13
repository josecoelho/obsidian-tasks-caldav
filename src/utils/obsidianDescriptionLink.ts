export type ObsidianLinkFormat = 'raw' | 'markdown';
export type ObsidianLinkScheme = 'native' | 'https';
export type ObsidianLinkPlacement = 'none' | 'description' | 'url' | 'both';

export function buildObsidianUrl(vault: string, file: string, scheme: ObsidianLinkScheme = 'native'): string {
  const base = scheme === 'https' ? 'https://obsid.net/' : 'obsidian://open';
  return base + '?vault=' + encodeURIComponent(vault) + '&file=' + encodeURIComponent(file);
}

export interface CalendarLinkProjection {
  url?: string;
  descriptionUrl?: string;
  descriptionFormat?: ObsidianLinkFormat;
}

export interface ObsidianLinkTarget {
  url?: string;
  sourceUrl?: string;
  previousUrl?: string;
  placement: ObsidianLinkPlacement;
  format: ObsidianLinkFormat;
}

function sameObsidianTarget(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  const normalize = (value: string) => value.replace(/^https:\/\/obsid\.net\//, 'obsidian://open');
  return normalize(a) === normalize(b);
}

/** A foreign URL is not plugin-owned just because it is a URL. */
export function planObsidianLink(target: ObsidianLinkTarget, current: CalendarLinkProjection): {descriptionUrl?: string; url?: string; changeUrl: boolean} {
  const descriptionUrl = target.placement === 'description' || target.placement === 'both' ? target.url : undefined;
  const wantsUrl = target.placement === 'url' || target.placement === 'both';
  const owned = sameObsidianTarget(current.url, target.sourceUrl)
    || sameObsidianTarget(current.url, target.previousUrl)
    || sameObsidianTarget(current.url, target.url)
    || sameObsidianTarget(current.url, current.descriptionUrl);
  const url = current.url && !owned ? current.url : wantsUrl ? target.url : undefined;
  return {descriptionUrl, url, changeUrl: url !== current.url};
}

export function linkProjectionDiffers(target: ObsidianLinkTarget, current: CalendarLinkProjection): boolean {
  const plan = planObsidianLink(target, current);
  const encoded = target.format === 'markdown' ? plan.descriptionUrl?.replace(/\(/g,'%28').replace(/\)/g,'%29') : plan.descriptionUrl;
  return plan.changeUrl || encoded !== current.descriptionUrl
    || (!!encoded && target.format !== current.descriptionFormat);
}

const rawLink = /^(?:obsidian:\/\/open|https:\/\/obsid\.net\/)\?vault=[^\s]+$/;
const markdownLink = /^\[Open in Obsidian\]\(((?:obsidian:\/\/open|https:\/\/obsid\.net\/)\?vault=[^\s]+)\)$/;

export function readCalendarLink(body: string, url?: string): CalendarLinkProjection {
  const lines = body.split('\n');
  for (const line of [lines[lines.length - 1], lines[0]]) {
    const markdown = markdownLink.exec(line);
    if (markdown) return {url, descriptionUrl: markdown[1], descriptionFormat:'markdown'};
    if (rawLink.test(line)) return {url, descriptionUrl:line, descriptionFormat:'raw'};
  }
  return {url};
}

export function stripGeneratedLinks(body: string): string {
  const lines = body.split('\n');
  // Only remove standalone generated links at the description boundaries.
  // Preserve interior links and ordinary prose.
  while (lines.length && (rawLink.test(lines[0]) || markdownLink.test(lines[0]))) {
    lines.shift();
    if (lines[0] === '') lines.shift();
  }
  while (lines.length && (rawLink.test(lines[lines.length - 1]) || markdownLink.test(lines[lines.length - 1]))) {
    lines.pop();
    if (lines[lines.length - 1] === '') lines.pop();
  }
  return lines.join('\n');
}

export function buildLinkedDescription(body: string, url?: string, format: ObsidianLinkFormat = 'raw'): string {
  if (!url) return body;
  const clean = stripGeneratedLinks(body);
  if (format === 'markdown') {
    // Parentheses are legal in URI components but must be escaped in Markdown destinations.
    const link = '[Open in Obsidian](' + url.replace(/\(/g, '%28').replace(/\)/g, '%29') + ')';
    return clean ? clean + '\n\n' + link : link;
  }
  return clean ? clean + '\n\n' + url : url;
}
