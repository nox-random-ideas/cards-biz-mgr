// Show times are typed in the shop's own time zone. These helpers label them clearly for visitors
// and turn them into calendar files.

/** Minutes the time zone is ahead of UTC at a given instant. */
function offsetMinutes(tz: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour') % 24, n('minute'), n('second'));
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** "2026-11-14" + "19:00" in America/New_York → the real moment (Date). */
export function zonedToDate(date: string, time: string, tz: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const t = /^(\d{1,2}):(\d{2})/.exec(time || '') || ['', '12', '00'];
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +t[1], +t[2]);
  try {
    let at = guess - offsetMinutes(tz, new Date(guess)) * 60000;
    at = guess - offsetMinutes(tz, new Date(at)) * 60000; // second pass settles daylight-saving edges
    return new Date(at);
  } catch { return new Date(guess); }
}

/** "Fri, Nov 14 · 7:00 PM EST" (the shop's time, labelled), plus the visitor's own time if different. */
export function showWhen(date: string, time: string, tz: string): { shop: string; mine: string | null } {
  const at = zonedToDate(date, time, tz);
  if (!at) return { shop: date, mine: null };
  const day = new Intl.DateTimeFormat(undefined, { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(at);
  if (!time) return { shop: day, mine: null };
  const fmt = (zone: string) => new Intl.DateTimeFormat(undefined, { timeZone: zone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(at);
  const shop = `${day} · ${fmt(tz)}`;
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const mine = here && offsetMinutes(here, at) !== offsetMinutes(tz, at)
    ? new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(at) : null;
  return { shop, mine };
}

/** A one-event calendar file (works with Apple, Google and Outlook calendars). */
export function icsFile({ title, date, time, tz, url, shop }: { title: string; date: string; time: string; tz: string; url: string; shop: string }): string {
  const at = zonedToDate(date, time || '12:00', tz) || new Date();
  const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Card Shop HQ//Shop page//EN', 'BEGIN:VEVENT',
    `UID:${stamp(at)}-${Math.random().toString(36).slice(2)}@cardshophq`, `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(at)}`, `DTEND:${stamp(new Date(at.getTime() + 2 * 3600e3))}`,
    `SUMMARY:${esc(`${shop}: ${title}`)}`, `DESCRIPTION:${esc(`Watch live: ${url}`)}`, `URL:${url}`,
    'BEGIN:VALARM', 'TRIGGER:-PT15M', 'ACTION:DISPLAY', `DESCRIPTION:${esc(`${shop} goes live soon`)}`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
}

/** Today's date (YYYY-MM-DD) in a time zone (falls back to this device's own day). */
export function todayIn(tz?: string): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); } catch {
    return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  }
}
