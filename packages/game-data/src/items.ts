import type { DisplayLocale, GameDataSnapshot, ItemAliasSource, ItemDefinition } from './types.js';
import { EXTRA_DEMO_ALIASES, ITEM_DISPLAY_NAMES_BY_LOCALE } from './generated-catalog.js';

export function resolveItemId(
  snapshot: GameDataSnapshot,
  id: string | number,
  source: ItemAliasSource = 'auto',
): string | null {
  const items = snapshot.items.items;

  if (typeof id === 'number') {
    if (source !== 'auto' && source !== 'itemDefinitionId') {
      return null;
    }
    if (!Number.isInteger(id)) return null;
    for (const item of Object.values(items)) {
      if (item.itemDefinitionId === id) return item.id;
    }
    return null;
  }

  const trimmed = id.trim();
  if (!trimmed) return null;

  // In 'auto' mode, pure-digit strings resolve strictly as numeric itemDefinitionId
  if ((source === 'auto' || source === 'itemDefinitionId') && /^[0-9]+$/.test(trimmed)) {
    const num = Number(trimmed);
    for (const item of Object.values(items)) {
      if (item.itemDefinitionId === num) return item.id;
    }
    return null;
  }

  const lower = trimmed.toLowerCase();

  if (source === 'valve' || source === 'auto') {
    if (Object.hasOwn(items, trimmed)) return trimmed;
    if (Object.hasOwn(items, lower)) return lower;
    if (source === 'valve') return null;
  }

  if (source === 'gsi' || source === 'auto') {
    for (const item of Object.values(items)) {
      if (item.aliases.gsi.some((a) => a.toLowerCase() === lower)) {
        return item.id;
      }
    }
    if (source === 'gsi') return null;
  }

  if (source === 'demo' || source === 'auto') {
    for (const item of Object.values(items)) {
      if (item.aliases.demo.some((a) => a.toLowerCase() === lower)) {
        return item.id;
      }
    }
    if (Object.hasOwn(EXTRA_DEMO_ALIASES, lower)) {
      const target = EXTRA_DEMO_ALIASES[lower]!;
      if (Object.hasOwn(items, target)) return target;
    }
    if (source === 'demo') return null;
  }

  if (source === 'short' || source === 'auto') {
    for (const item of Object.values(items)) {
      if (item.aliases.short.some((a) => a.toLowerCase() === lower)) {
        return item.id;
      }
    }
    if (source === 'short') return null;
  }

  return null;
}

export function getItem(
  snapshot: GameDataSnapshot,
  id: string | number,
  source: ItemAliasSource = 'auto',
): ItemDefinition | null {
  const itemId = resolveItemId(snapshot, id, source);
  if (!itemId || !Object.hasOwn(snapshot.items.items, itemId)) return null;
  return snapshot.items.items[itemId]!;
}

/**
 * Resolve a weapon or item identifier to its canonical display name in the
 * requested locale (`'en'` by default, or `'zh-CN'` for Valve Simplified Chinese).
 *
 * Snapshot lookup governs item existence and alias resolution; display name
 * catalogs are maintained at the SDK level (not covered by snapshot `contentSha256`).
 * Returns `null` when the identifier does not resolve to an item in the snapshot
 * or has no maintained display name for the requested locale.
 */
export function getItemDisplayName(
  snapshot: GameDataSnapshot,
  id: string | number,
  source: ItemAliasSource = 'auto',
  locale: DisplayLocale = 'en',
): string | null {
  const itemId = resolveItemId(snapshot, id, source);
  if (!itemId || !Object.hasOwn(snapshot.items.items, itemId)) return null;
  const catalog = Object.hasOwn(ITEM_DISPLAY_NAMES_BY_LOCALE, locale)
    ? ITEM_DISPLAY_NAMES_BY_LOCALE[locale]
    : undefined;
  if (!catalog) return null;
  return Object.hasOwn(catalog, itemId) ? catalog[itemId]! : null;
}
