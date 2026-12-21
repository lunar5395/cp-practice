// Days are local calendar dates written as YYYY-MM-DD.
export function localDate(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Going through UTC keeps daylight-saving changes out of the arithmetic.
const toDayNumber = (date) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86400000);

export const daysBetween = (from, to) => toDayNumber(to) - toDayNumber(from);

export const addDays = (date, n) =>
  new Date((toDayNumber(date) + n) * 86400000).toISOString().slice(0, 10);
