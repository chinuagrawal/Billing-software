import type { DraftItemChange, LineItem } from '../types';

export function draftItemChanges(before: LineItem[], after: LineItem[]): DraftItemChange[] {
  const quantities = new Map<
    string,
    { name: string; unit: string; before: number; after: number }
  >();
  for (const [side, items] of [
    ['before', before],
    ['after', after],
  ] as const) {
    for (const item of items) {
      const key = JSON.stringify([item.productId, item.unit]);
      const total = quantities.get(key) ?? {
        name: item.name,
        unit: item.unit,
        before: 0,
        after: 0,
      };
      total[side] += item.qty;
      total.name = item.name;
      quantities.set(key, total);
    }
  }

  const changes: DraftItemChange[] = [];
  for (const { name, unit, before, after } of quantities.values()) {
    const difference = after - before;
    if (Math.abs(difference) <= Number.EPSILON * Math.max(before, after) * 16) continue;
    changes.push({
      name,
      unit,
      quantity: Number(Math.abs(difference).toPrecision(12)),
      action: difference > 0 ? 'added' : 'removed',
    });
  }
  return changes;
}

const updateDate = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata',
});
export const draftUpdateDate = (at: string) => updateDate.format(new Date(at)) + ' IST';
