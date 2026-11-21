const pad = (n: number) => String(n).padStart(2, "0");

/** Today's date in the computer's local time, as "YYYY-MM-DD". */
export function localToday(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Minutes since local midnight. */
export function localMinutes(now: Date = new Date()): number {
  return now.getHours() * 60 + now.getMinutes();
}
