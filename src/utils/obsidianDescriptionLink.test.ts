import { buildLinkedDescription, stripGeneratedLinks, buildObsidianUrl, readCalendarLink, planObsidianLink, linkProjectionDiffers } from './obsidianDescriptionLink';
const url = 'obsidian://open?vault=Notes&file=Tasks.md';
describe('Obsidian description links', () => {
  it('appends a bare URL by default', () => {
    expect(buildLinkedDescription('Notes', url)).toBe('Notes\n\n' + url);
    expect(buildLinkedDescription('', url)).toBe(url);
  });
  it('appends a Markdown paragraph and handles empty notes', () => {
    expect(buildLinkedDescription('Notes', url, 'markdown')).toBe('Notes\n\n[Open in Obsidian](' + url + ')');
    expect(buildLinkedDescription('', url, 'markdown')).toBe('[Open in Obsidian](' + url + ')');
  });
  it('round trips and does not duplicate links', () => {
    const linked = buildLinkedDescription('Notes', url, 'markdown');
    expect(stripGeneratedLinks(linked)).toBe('Notes');
    expect(buildLinkedDescription(linked, url, 'markdown')).toBe(linked);
    expect(stripGeneratedLinks(url + '\n\nNotes')).toBe('Notes');
  });
  it.each(['raw', 'markdown'] as const)('preserves authored boundary whitespace in %s mode', format => {
    const body = '\n\nNotes\n\n';
    const linked = buildLinkedDescription(body, url, format);
    expect(stripGeneratedLinks(linked)).toBe(body);
    expect(buildLinkedDescription(linked, url, format)).toBe(linked);
  });
  it('migrates a legacy prefix and switches formats without duplicates', () => {
    const legacy = url + '\n\nNotes';
    const raw = buildLinkedDescription(legacy, url, 'raw');
    const markdown = buildLinkedDescription(raw, url, 'markdown');
    expect(raw).toBe('Notes\n\n' + url);
    expect(markdown).toBe('Notes\n\n[Open in Obsidian](' + url + ')');
    expect(buildLinkedDescription(markdown, url, 'raw')).toBe(raw);
    expect(stripGeneratedLinks(url + '\n\n\nNotes\n\n')).toBe('\nNotes\n\n');
  });
  it('preserves ordinary prose and interior links', () => {
    expect(stripGeneratedLinks('See ' + url + ' for details')).toBe('See ' + url + ' for details');
    expect(stripGeneratedLinks('Before\n' + url + '\nAfter')).toBe('Before\n' + url + '\nAfter');
    expect(buildLinkedDescription('Notes')).toBe('Notes');
  });
  it('escapes parentheses in Markdown destinations', () => {
    expect(buildLinkedDescription('', url + '(1)', 'markdown')).toContain('%281%29');
  });
});

describe('independent generated link projection', () => {
  const native = buildObsidianUrl('My vault','Folder/Note#Heading');
  const https = buildObsidianUrl('My vault','Folder/Note#Heading','https');
  it('encodes the source and heading and supports the HTTPS wrapper', () => {
    expect(native).toBe('obsidian://open?vault=My%20vault&file=Folder%2FNote%23Heading');
    expect(https).toBe('https://obsid.net/?vault=My%20vault&file=Folder%2FNote%23Heading');
    expect(stripGeneratedLinks(buildLinkedDescription('Notes',https,'markdown'))).toBe('Notes');
  });
  it('moves a generated URL into description without changing foreign URLs', () => {
    const target = {url:https,sourceUrl:native,placement:'description' as const,format:'markdown' as const};
    expect(planObsidianLink(target,{url:native})).toEqual({descriptionUrl:https,url:undefined,changeUrl:true});
    expect(planObsidianLink(target,{url:'https://example.org'})).toEqual({descriptionUrl:https,url:'https://example.org',changeUrl:false});
  });
  it('detects changed protocol and placement, and stabilizes at readback', () => {
    const target = {url:https,sourceUrl:native,placement:'both' as const,format:'markdown' as const};
    expect(linkProjectionDiffers(target,readCalendarLink(native,native))).toBe(true);
    expect(linkProjectionDiffers(target,readCalendarLink(buildLinkedDescription('Notes',https,'markdown'),https))).toBe(false);
  });
  it('removes previously managed URL even if source renamed, not unrelated foreign URL', () => {
    const target={previousUrl:native,placement:'none' as const,format:'raw' as const};
    expect(planObsidianLink(target,{url:native}).changeUrl).toBe(true);
    expect(planObsidianLink(target,{url:'https://example.org'}).changeUrl).toBe(false);
  });
});
