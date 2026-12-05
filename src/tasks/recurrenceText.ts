import { RRule } from 'rrule';

/**
 * Converts between an RRULE string and the human-readable 🔁 text that
 * obsidian-tasks stores in the vault. The conversion is lossy: parts such as
 * BYSETPOS have no text form, and the RRULE read back from text lists its
 * parts in rrule's own order.
 */

export function ruleToRecurrenceText(rule: string): string {
  try {
    return RRule.fromString(`RRULE:${rule}`).toText();
  } catch {
    return '';
  }
}

export function recurrenceTextToRule(text: string): string {
  try {
    const withoutWhenDone = text.replace(/\s+when\s+done\s*$/i, '');
    if (!withoutWhenDone) return '';
    return RRule.fromText(withoutWhenDone).toString().replace(/^RRULE:/, '');
  } catch {
    return '';
  }
}

/**
 * The rule the vault holds when it was last written from `serverRule`. When the
 * vault's rule is exactly that, the user has not edited the 🔁 text and the
 * server's verbatim rule is kept, so its parts the text cannot express survive.
 */
export function preferServerRule(vaultRule: string, serverRule: string): string {
  if (!serverRule) return vaultRule;
  const unchangedInVault = recurrenceTextToRule(ruleToRecurrenceText(serverRule)) === vaultRule;
  return unchangedInVault ? serverRule : vaultRule;
}
