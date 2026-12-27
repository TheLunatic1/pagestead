/** "minute hour day month weekday", in UTC: numbers, `*`, lists, ranges and steps. */
const FIELDS = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
] as const;

export type Schedule = readonly ReadonlySet<number>[];

export function parseCron(text: string): Schedule | undefined {
  const fields = text.trim().split(/\s+/);
  if (fields.length !== 5) return undefined;
  const sets: Set<number>[] = [];
  for (const [i, field] of fields.entries()) {
    const [min, max] = FIELDS[i]!;
    const set = new Set<number>();
    for (const part of field.split(",")) {
      const found = /^(?:\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
      if (!found) return undefined;
      const step = Number(found[3] ?? 1);
      const from = found[1] === undefined ? min : Number(found[1]);
      const to =
        found[1] === undefined
          ? max
          : found[2] !== undefined
            ? Number(found[2])
            : found[3] !== undefined
              ? max
              : from;
      if (step < 1 || from < min || to > max || from > to) return undefined;
      for (let value = from; value <= to; value += step) set.add(i === 4 ? value % 7 : value);
    }
    sets.push(set);
  }
  return sets;
}

export function isDue(schedule: Schedule, at: Date): boolean {
  const [minute, hour, day, month, weekday] = schedule as [
    Set<number>,
    Set<number>,
    Set<number>,
    Set<number>,
    Set<number>,
  ];
  if (!minute.has(at.getUTCMinutes()) || !hour.has(at.getUTCHours())) return false;
  if (!month.has(at.getUTCMonth() + 1)) return false;
  const [onDay, onWeekday] = [day.has(at.getUTCDate()), weekday.has(at.getUTCDay())];
  // As cron has always done it: with both given, either one is enough.
  return day.size < 31 && weekday.size < 7 ? onDay || onWeekday : onDay && onWeekday;
}
