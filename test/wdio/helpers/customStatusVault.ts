import path from 'node:path';
import { browser } from '@wdio/globals';

const CUSTOM_STATUS_VAULT = path.resolve('test/wdio/vault-custom-status');

/** Reload Obsidian into the fixture vault whose obsidian-tasks status settings
 *  are remapped: Cancelled is `~` (no `-`), and `v` is an extra custom status
 *  of type DONE. Like the dataview vault, obsidian-tasks' data.json travels
 *  with the vault; `plugins` selects from those registered in wdio.conf.mts. */
export async function openCustomStatusVault(): Promise<void> {
  await browser.reloadObsidian({
    vault: CUSTOM_STATUS_VAULT,
    plugins: ['tasks-caldav-sync', 'obsidian-tasks-plugin'],
  });
}
