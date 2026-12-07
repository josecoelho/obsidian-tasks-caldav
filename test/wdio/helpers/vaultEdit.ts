import { browser } from '@wdio/globals';

/** Overwrite a vault file with exact content (used to reset state between tests). */
export async function setFileContent(filePath: string, content: string): Promise<void> {
  await browser.executeObsidian(async ({ app }, args) => {
    const f = app.vault.getAbstractFileByPath(args.filePath);
    await app.vault.modify(f as any, args.content);
  }, { filePath, content });
}

/** Append a line to a vault file (newline-separated). */
export async function appendTaskLine(filePath: string, line: string): Promise<void> {
  await browser.executeObsidian(async ({ app }, args) => {
    const f = app.vault.getAbstractFileByPath(args.filePath);
    const body = await app.vault.read(f as any);
    await app.vault.modify(f as any, body + `\n${args.line}`);
  }, { filePath, line });
}

/** Replace the first occurrence of `from` with `to` in a vault file. */
export async function replaceInFile(filePath: string, from: string, to: string): Promise<void> {
  await browser.executeObsidian(async ({ app }, args) => {
    const f = app.vault.getAbstractFileByPath(args.filePath);
    const body = await app.vault.read(f as any);
    await app.vault.modify(f as any, body.replace(args.from, args.to));
  }, { filePath, from, to });
}

/** Remove every line containing `text` from a vault file. */
export async function removeLineContaining(filePath: string, text: string): Promise<void> {
  await browser.executeObsidian(async ({ app }, args) => {
    const f = app.vault.getAbstractFileByPath(args.filePath);
    const body = await app.vault.read(f as any);
    const kept = body.split('\n').filter((l: string) => !l.includes(args.text)).join('\n');
    await app.vault.modify(f as any, kept);
  }, { filePath, text });
}

/** Read a vault file's full text (empty string if missing). */
export async function readVaultFile(filePath: string): Promise<string> {
  return browser.executeObsidian(async ({ app }, p) => {
    const f = app.vault.getAbstractFileByPath(p);
    return f ? app.vault.read(f as any) : '';
  }, filePath);
}

/** The first line of a vault file containing `text` (empty string if none). */
export async function findVaultLine(filePath: string, text: string): Promise<string> {
  const body = await readVaultFile(filePath);
  return body.split('\n').find((l: string) => l.includes(text)) ?? '';
}
