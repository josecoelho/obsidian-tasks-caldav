/** Outbound projection of authored Markdown, not a vault rewrite. */
export type NotesCleaning = 'markdown' | 'plain' | 'none';

function codePattern():RegExp { return /(^[ \t]*(```+|~~~+)[^\n]*\n[\s\S]*?^[ \t]*\2[ \t]*(?=\n|$))|(`+)([\s\S]*?)\3/gm; }

// Strip private Obsidian comments across code ranges, while respecting literal
// percent markers inside actual code. An unclosed private span is not exported.
export function stripHiddenComments(text:string):string {
  let hidden=false, output='', offset=0;
  const consume=(part:string)=>{
    const parts=part.split('%%');
    for(let i=0;i<parts.length;i++){
      if(i)hidden=!hidden;
      if(!hidden)output+=parts[i];
    }
  };
  for(const match of text.matchAll(codePattern())){
    const index=match.index??0;
    consume(text.slice(offset,index));
    if(!hidden)output+=match[0];
    offset=index+match[0].length;
  }
  consume(text.slice(offset));
  return output;
}

// Code spans and fenced blocks are literal; never interpret their contents as links.
export function transformOutsideCode(text: string, transform: (part: string) => string, plain: boolean): string {
  const pattern = codePattern();
  let output = '';
  let offset = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    output += transform(text.slice(offset, index));
    if (!plain) output += match[0];
    else if (match[1]) output += match[0].split('\n').slice(1, -1).join('\n');
    else output += match[4];
    offset = index + match[0].length;
  }
  return output + transform(text.slice(offset));
}

export type WikiLinkResolver = (target: string) => string | undefined;

function obsidianSyntax(text: string, resolve?: WikiLinkResolver): string {
  return text
    .replace(/!?\[\[([^\]\n]+)\]\]/g, (_whole: string, value: string) => {
      const separator = value.indexOf('|');
      const target = separator < 0 ? value : value.slice(0, separator);
      const label = separator < 0 ? value : value.slice(separator + 1);
      const url = resolve?.(target);
      if (!url) return label;
      const escapedLabel = label.replace(/\\/g,'\\\\').replace(/\[/g,'\\[').replace(/\]/g,'\\]');
      return '[' + escapedLabel + '](' + url.replace(/\(/g,'%28').replace(/\)/g,'%29') + ')';
    })
    .replace(/==(?=\S)(.+?\S)==/g, '$1')
    .replace(/==([^\n=])==/g, '$1')
    .replace(/[ \t]+\^[A-Za-z0-9-]+(?=\s*$)/gm, '');
}

function standardMarkdown(text: string, preserveStrike = false): string {
  return text
    // Link/image labels; tolerate one nested pair of destination parentheses.
    .replace(/!?\[([^\]\n]*)\]\((?:\\.|[^()\\\n]|\((?:\\.|[^()\\\n])*\))*\)/g, '$1')
    .replace(/!?\[([^\]\n]+)\]\[[^\]\n]*\]/g, '$1')
    .replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/g, '$1')
    .replace(/^[ \t]{0,3}(?:#{1,6}[ \t]+|>[ \t]?)/gm, '')
    .replace(/^[ \t]*(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, '')
    .replace(/(\*\*\*|___|\*\*|__|~~|\*|_)(?=\S)(.*?\S)\1/g, (whole: string, delimiter: string, inner: string) => preserveStrike && delimiter === '~~' ? whole : inner)
    .replace(/\\([\\`*_{}[\]()#+.!~>-])/g, '$1');
}

export function cleanTitle(text: string): string {
  return transformOutsideCode(stripHiddenComments(text), part => standardMarkdown(obsidianSyntax(part), true), true)
    .replace(/\s+/g, ' ').trim();
}

export function cleanNotes(text: string, mode: NotesCleaning = 'markdown', resolve?: WikiLinkResolver): string {
  if (mode === 'none') return text;
  return transformOutsideCode(stripHiddenComments(text), part => {
    const cleaned = obsidianSyntax(part, mode === 'markdown' ? resolve : undefined);
    return mode === 'plain' ? standardMarkdown(cleaned) : cleaned;
  }, mode === 'plain');
}

export function preserveAuthoredText(
  incoming: {title: string; body: string},
  authored: {title: string; body: string} | undefined,
  mode: NotesCleaning = 'markdown',
): {title: string; body: string} {
  if (!authored) return incoming;
  return {
    title: incoming.title === cleanTitle(authored.title) ? authored.title : incoming.title,
    body: incoming.body === cleanNotes(authored.body, mode) ? authored.body : incoming.body,
  };
}
