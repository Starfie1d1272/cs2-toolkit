import type { GameDataSnapshot, ItemAliasSource, ItemDefinition } from './types.js';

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
