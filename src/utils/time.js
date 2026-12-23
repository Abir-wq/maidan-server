// All turfs are in Bangladesh, which is UTC+6 all year (no daylight saving).
const OFFSET_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Slot "2026-12-24", 18  ->  the exact moment 6 PM starts in Dhaka. */
export const slotStart = (date, hour) => new Date(Date.parse(`${date}T00:00:00Z`) + hour * 3600_000 - OFFSET_MS);

/** Today's (or a future day's) date in Dhaka as YYYY-MM-DD. */
export const dhakaDate = (addDays = 0, from = Date.now()) =>
  new Date(from + OFFSET_MS + addDays * DAY_MS).toISOString().slice(0, 10);

export const isRealDate = (s) => {
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
};
