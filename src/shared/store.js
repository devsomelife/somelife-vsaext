// Shadow tracking data model.
//
// An entry is one day of time on one activity line:
//   { date: "2026-09-08", client: "NORTHWIND TRADING",
//     project: "BS-26-000087 [...]", projectCode: "10001|ATE", days: 1, note: "" }
//
// `projectCode` is the VSA option value; it is what injection matches on, since
// project labels drift as days are booked against them.
//
// An internal activity (Formation, Alternance École...) is stored in `client`
// with `internal: true` and an empty project: VSA gives it no project list.
//
// `days` is expressed the way VSA does: fractions of a day (1, 0.5, 0.25...).
//
// `remote` flags the entry as worked from home: "morning", "afternoon" or
// "full". It is absent when the entry is not remote, like `internal`.

const KEY = 'entries';

export async function loadEntries() {
  const bag = await chrome.storage.local.get(KEY);
  return bag[KEY] ?? [];
}

export async function saveEntries(entries) {
  await chrome.storage.local.set({ [KEY]: entries });
}

// Remote work of an entry, in the order the row toggle cycles through.
export const REMOTE_MODES = ['none', 'morning', 'afternoon', 'full'];

// Anything that is not a known mode reads as not remote, so entries stored
// before the field existed need no migration.
export function remoteOf(value) {
  return REMOTE_MODES.includes(value) ? value : 'none';
}

export function nextRemote(value) {
  return REMOTE_MODES[(REMOTE_MODES.indexOf(remoteOf(value)) + 1) % REMOTE_MODES.length];
}

// Sets the mode on an entry, keeping the field absent when not remote.
export function setRemote(entry, value) {
  const mode = remoteOf(value);
  if (mode === 'none') delete entry.remote;
  else entry.remote = mode;
  return entry;
}

export function entryId(e) {
  return `${e.date}|${e.client}|${e.project}`;
}

export function monthOf(dateStr) {
  return dateStr.slice(0, 7);
}

export function entriesForMonth(entries, month) {
  return entries
    .filter((e) => monthOf(e.date) === month)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export function totalDays(entries) {
  return entries.reduce((sum, e) => sum + Number(e.days || 0), 0);
}

// A day is complete when its entries add up to exactly one day. Days are
// fractions, so sums like ten 0.1 entries land a hair under 1; the tolerance
// absorbs that without hiding a real eighth.
const DAY_TOLERANCE = 1e-9;

export function dayStatus(total) {
  if (Math.abs(total - 1) < DAY_TOLERANCE) return 'complete';
  return total < 1 ? 'partial' : 'over';
}

// Groups entries by date, in date order, with each day's total and status.
// Entries keep their original order within a day.
export function groupByDay(entries) {
  const byDate = new Map();
  for (const e of entries) {
    if (!byDate.has(e.date)) byDate.set(e.date, []);
    byDate.get(e.date).push(e);
  }
  return [...byDate.keys()].sort().map((date) => {
    const dayEntries = byDate.get(date);
    const total = totalDays(dayEntries);
    return { date, entries: dayEntries, total, status: dayStatus(total) };
  });
}

export function summarizeDays(days) {
  const summary = { complete: 0, partial: 0, over: 0 };
  for (const day of days) summary[day.status]++;
  return summary;
}

// Cleans a row in place. Rows are NOT dropped here: a half-filled row is a row
// the user is still typing into, and discarding it would make it disappear from
// under the cursor. Mutating rather than rebuilding also keeps the identity the
// editor's event handlers hold, so edits keep landing on the stored object.
export function normalize(rows) {
  for (const r of rows) {
    r.client = (r.client || '').trim();
    r.project = (r.project || '').trim();
    r.days = Number(r.days) || 0;
    r.note = (r.note || '').trim();
    setRemote(r, r.remote);
  }
  return rows;
}

// Incomplete rows are excluded only at the point they would be sent to VSA. An
// internal activity has no project, so the activity itself is what it needs.
export function isComplete(entry) {
  const line = entry.internal ? entry.client : entry.project;
  return Boolean(entry.date && line && entry.days > 0);
}

// A blank row for a day that already has entries, added from that day's header.
// It takes what is left of the day, so a second row on a half day is the other
// half; a full day gets 0 and the row stays incomplete until it is filled.
// Client and project are left empty: another row on the same day is by
// definition another line. `remote` is the default from the settings.
export function dayEntry(date, total, remote) {
  const left = Number((1 - (Number(total) || 0)).toFixed(3));
  return setRemote({ date, client: '', project: '', projectCode: '', days: Math.max(0, left), note: '' }, remote);
}

// One entry per date, copied from a template row: the range entry. Each is its
// own object, so editing one row later leaves the others alone.
export function rangeEntries(template, dates) {
  return dates.map((date) =>
    setRemote(
      {
        date,
        client: template.client,
        project: template.project,
        projectCode: template.projectCode,
        ...(template.internal ? { internal: true } : {}),
        days: Number(template.days) || 0,
        note: template.note ?? '',
      },
      template.remote
    )
  );
}
