import { cleanTitle, cleanNotes, preserveAuthoredText } from './outboundText';

describe('outbound text projection', () => {
  it('keeps readable labels and strips formatting from titles', () => {
    expect(cleanTitle('**Review** [[Projects/Plan|the plan]] and [site](https://example.test/a(b)) ==now==')).toBe('Review the plan and site now');
    expect(cleanTitle('[[Folder/Note#Heading]] ![[diagram.png|Diagram]] ~~old~~ _word_')).toBe('Folder/Note#Heading Diagram ~~old~~ word');
    expect(cleanTitle('Buy ~~10~~ 20 chairs')).toBe('Buy ~~10~~ 20 chairs');
    expect(cleanTitle('Literal `~~value~~` and ~~old~~')).toBe('Literal ~~value~~ and ~~old~~');
    expect(cleanTitle('Use `a*b` and 2 * 3')).toBe('Use a*b and 2 * 3');
    expect(cleanTitle('Text %%hidden%% next ^block')).toBe('Text next');
  });
  it('keeps standard Markdown in notes and makes plain notes optional', () => {
    const note = '**Bold** [site](https://example.test) [[Note|Label]] ==mark==';
    expect(cleanNotes(note)).toBe('**Bold** [site](https://example.test) Label mark');
    expect(cleanNotes(note, 'plain')).toBe('Bold site Label mark');
    expect(cleanNotes(note, 'none')).toBe(note);
  });
  it('does not interpret code as Obsidian syntax', () => {
    const note = 'Literal `[[not a link]]`\n```md\n[[inside]]\n```\n[[Outside|OK]]';
    expect(cleanNotes(note)).toBe('Literal `[[not a link]]`\n```md\n[[inside]]\n```\nOK');
    expect(cleanNotes(note, 'plain')).toBe('Literal [[not a link]]\n[[inside]]\nOK');
  });
  it('preserves authored markup if server text is unchanged, accepts actual edits', () => {
    const authored = {title: '[[A|Alpha]]', body: '==note=='};
    expect(preserveAuthoredText({title:'Alpha', body:'note'}, authored)).toEqual(authored);
    expect(preserveAuthoredText({title:'New', body:'new notes'}, authored)).toEqual({title:'New',body:'new notes'});
  });
});
