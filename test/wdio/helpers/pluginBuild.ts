import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { browser } from '@wdio/globals';

const PLUGIN_ID = 'tasks-caldav-sync';
const FILES = ['main.js', 'manifest.json', 'styles.css'] as const;
export type PluginBuild = Record<typeof FILES[number], string>;

/** A released build, downloaded once from GitHub and cached under .obsidian-cache/. */
export async function releasedBuild(version: string): Promise<PluginBuild> {
  const dir = path.resolve('.obsidian-cache', 'plugin-releases', version);
  await mkdir(dir, { recursive: true });
  const files = await Promise.all(FILES.map(async (name) => {
    const cached = path.join(dir, name);
    try {
      return [name, await readFile(cached, 'utf8')] as const;
    } catch {
      const url = `https://github.com/josecoelho/obsidian-tasks-caldav/releases/download/${version}/${name}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Downloading ${url} failed: ${res.status}`);
      const text = await res.text();
      await writeFile(cached, text);
      return [name, text] as const;
    }
  }));
  return Object.fromEntries(files) as PluginBuild;
}

/** The build under test, as prepare-wdio-vault.mjs builds it at the repo root. */
export async function currentBuild(): Promise<PluginBuild> {
  const files = await Promise.all(FILES.map(async (name) => [name, await readFile(path.resolve(name), 'utf8')] as const));
  return Object.fromEntries(files) as PluginBuild;
}

/** Replace the plugin's files in the running vault and reload it, as an update does. */
export async function installBuild(build: PluginBuild): Promise<void> {
  await browser.executeObsidian(async ({ app }, args) => {
    const dir = `${app.vault.configDir}/plugins/${args.id}`;
    for (const [name, content] of Object.entries(args.build)) {
      await app.vault.adapter.write(`${dir}/${name}`, content);
    }
    const plugins = (app as any).plugins;
    await plugins.disablePlugin(args.id);
    await plugins.enablePlugin(args.id);
  }, { id: PLUGIN_ID, build });
}
