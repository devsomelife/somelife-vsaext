import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dayStatus, groupByDay, summarizeDays, isComplete, rangeEntries, dayEntry, nextRemote, remoteOf, setRemote, normalize,
} from '../src/shared/store.js';

test('an internal activity row is complete without a project, a client row still needs one', () => {
  const base = { date: '2026-09-07', days: 1, note: '' };
  assert.equal(isComplete({ ...base, client: 'Alternance Ecole', project: '', internal: true }), true);
  assert.equal(isComplete({ ...base, client: '', project: '', internal: true }), false);
  assert.equal(isComplete({ ...base, client: 'NORTHWIND TRADING', project: '' }), false);
  assert.equal(isComplete({ ...base, client: 'NORTHWIND TRADING', project: 'BS-99-000112 [Lot 1]' }), true);
});

const entry = (date, days, project = 'BS-99-000112 [Lot 1]') => ({
  date, days, project, client: 'NORTHWIND TRADING', note: '',
});

test('entries of the same day are grouped in date order with the day total', () => {
  const days = groupByDay([
    entry('2026-09-04', 1),
    entry('2026-09-03', 0.5),
    entry('2026-09-03', 0.25, 'BS-99-000087 [Run]'),
  ]);
  assert.deepEqual(
    days.map((d) => [d.date, d.entries.length, d.total, d.status]),
    [
      ['2026-09-03', 2, 0.75, 'partial'],
      ['2026-09-04', 1, 1, 'complete'],
    ]
  );
});

test('a day keeps its entries in their original order', () => {
  const first = entry('2026-09-03', 0.5, 'first');
  const second = entry('2026-09-03', 0.5, 'second');
  const [day] = groupByDay([first, second]);
  assert.equal(day.entries[0], first);
  assert.equal(day.entries[1], second);
});

test('fractions that add up to one day count as complete', () => {
  const eighths = Array.from({ length: 8 }, () => entry('2026-09-05', 0.125));
  assert.equal(groupByDay(eighths)[0].status, 'complete');
  const tenths = Array.from({ length: 10 }, () => entry('2026-09-06', 0.1));
  assert.equal(groupByDay(tenths)[0].status, 'complete');
});

test('a day is partial below one day and over above it', () => {
  assert.equal(dayStatus(0), 'partial');
  assert.equal(dayStatus(0.875), 'partial');
  assert.equal(dayStatus(1), 'complete');
  assert.equal(dayStatus(1.125), 'over');
});

test('the month summary counts days per status', () => {
  const days = groupByDay([
    entry('2026-09-01', 1),
    entry('2026-09-02', 0.5),
    entry('2026-09-03', 1),
    entry('2026-09-03', 0.25),
  ]);
  assert.deepEqual(summarizeDays(days), { complete: 1, partial: 1, over: 1 });
});

test('an empty month has no day groups', () => {
  assert.deepEqual(groupByDay([]), []);
  assert.deepEqual(summarizeDays([]), { complete: 0, partial: 0, over: 0 });
});

test('a range makes one independent entry per date', () => {
  const rows = rangeEntries(
    { client: 'NORTHWIND TRADING', project: 'BS-99-000112 [Lot 1]', projectCode: '10001|ATE', internal: false, days: 0.5, note: 'n' },
    ['2026-09-01', '2026-09-02']
  );
  assert.deepEqual(rows[0], {
    date: '2026-09-01', client: 'NORTHWIND TRADING', project: 'BS-99-000112 [Lot 1]',
    projectCode: '10001|ATE', days: 0.5, note: 'n',
  });
  assert.equal(rows[1].date, '2026-09-02');
  assert.notEqual(rows[0], rows[1]);
  const internal = rangeEntries({ client: 'Formation', project: '', internal: true, days: 1 }, ['2026-09-01']);
  assert.equal(internal[0].internal, true);
  assert.equal(isComplete(internal[0]), true);
});

test('a row added to a day takes what is left of it, with no client or project', () => {
  assert.deepEqual(dayEntry('2026-09-08', 0.5), {
    date: '2026-09-08', client: '', project: '', projectCode: '', days: 0.5, note: '',
  });
  // Float sums: 0.1 + 0.2 leaves 0.7, not 0.7000000000000001.
  assert.equal(dayEntry('2026-09-08', 0.1 + 0.2).days, 0.7);
  // A full or overbooked day gives an empty row, which stays incomplete.
  assert.equal(dayEntry('2026-09-08', 1).days, 0);
  assert.equal(dayEntry('2026-09-08', 1.25).days, 0);
  assert.equal(isComplete(dayEntry('2026-09-08', 1)), false);
});

test('the remote toggle cycles none, morning, afternoon, full and back', () => {
  const seen = [];
  let mode;
  for (let i = 0; i < 5; i++) seen.push((mode = nextRemote(mode)));
  assert.deepEqual(seen, ['morning', 'afternoon', 'full', 'none', 'morning']);
  assert.equal(remoteOf('sometimes'), 'none');
});

test('remote is stored only when the entry is remote', () => {
  const e = setRemote({ date: '2026-09-07' }, 'morning');
  assert.equal(e.remote, 'morning');
  setRemote(e, 'none');
  assert.equal('remote' in e, false);
  const [bad, kept] = normalize([{ remote: 'bogus' }, { remote: 'full' }]);
  assert.equal('remote' in bad, false);
  assert.equal(kept.remote, 'full');
});

test('new rows take the given remote mode: a day row and every row of a range', () => {
  assert.equal(dayEntry('2026-09-07', 0.5, 'afternoon').remote, 'afternoon');
  assert.equal('remote' in dayEntry('2026-09-07', 0.5), false);
  const line = { client: 'NORTHWIND TRADING', project: 'BS-99-000112 [Lot 1]', days: 1, remote: 'full' };
  assert.deepEqual(rangeEntries(line, ['2026-09-07', '2026-09-08']).map((e) => e.remote), ['full', 'full']);
  assert.equal('remote' in rangeEntries({ ...line, remote: 'none' }, ['2026-09-07'])[0], false);
});
