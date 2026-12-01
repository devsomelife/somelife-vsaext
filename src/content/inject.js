// Goal 2: write preloaded entries into the VSA grid, and read back the
// client/project catalog so the options page can offer real choices.
//
// Both go through the page's own machinery rather than the network: setting a
// field's value and dispatching the event a manual edit fires runs VSA's own
// handlers, so its internal state stays consistent and Save works normally.
// Handlers are never called directly: a Firefox content script cannot rely on
// reading a page's inline handler, while a dispatched event reaches it in every
// browser. Nothing is submitted; the user still presses Save.

const SETTLE_MS = 400;
// Lines in HOUR format take hours, so fractions of a day are converted. At 8,
// the editor's 0.125 step is exactly one hour.
const HOURS_PER_DAY = 8;
const LIST_TIMEOUT_MS = 8000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The project select is replaced/refilled after the client changes. Its
// placeholder ("Choose a mission / project", value "none") is present even when
// empty, so a real project option is what we wait for -- not option count, and
// not visibility, since the element can be display:none while correctly filled.
// A fingerprint of the option values currently in the select, used to tell a
// freshly loaded list apart from the previous client's list.
function projectsFingerprint(row) {
  const el = document.querySelector(VSA.projectSelectFor(row));
  return el ? [...el.options].map((o) => o.value).join('|') : '';
}

// Waits for VSA to actually REPLACE the project list. Waiting only for "some
// options exist" reads the previous client's list, which is still in the DOM
// for the first moments after the client changes -- that silently attributes
// one client's projects to another.
//
// `before` is the fingerprint captured immediately before the client changed.
async function waitForProjects(row, before, timeout = LIST_TIMEOUT_MS) {
  const started = Date.now();
  let seenChange = false;

  while (Date.now() - started < timeout) {
    const now = projectsFingerprint(row);
    if (now !== before) {
      seenChange = true;
      const el = document.querySelector(VSA.projectSelectFor(row));
      // The list is rebuilt in steps, so settle briefly and re-check before
      // trusting it. A client with genuinely no projects also lands here.
      await sleep(SETTLE_MS);
      if (projectsFingerprint(row) === now) return el;
      continue;
    }
    await sleep(120);
  }

  // Timed out. Returning the element unchanged would hand back the previous
  // client's projects, so signal "nothing loaded" instead.
  return seenChange ? document.querySelector(VSA.projectSelectFor(row)) : null;
}

// An internal activity loads no project list. VSA still answers the change: it
// reloads the line's unit and rebuilds the unit text of every day cell, so a
// replaced text node is what shows the reply arrived. Days written before it
// could land in the wrong unit.
function unitLabelNode(row) {
  return document.querySelector(VSA.unitLabelFor(row))?.firstChild ?? null;
}

async function waitForLineUnit(row, before, timeout = LIST_TIMEOUT_MS) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (unitLabelNode(row) !== before) {
      await sleep(SETTLE_MS);
      return true;
    }
    await sleep(120);
  }
  return false;
}

// Projects are grouped under headers such as "Fixed-price contracts" and
// "Time-based contracts". `select.options` flattens optgroups, so the headers
// need no handling; only the "none" placeholder is dropped.
function readProjects(sel) {
  if (!sel) return [];
  return [...sel.options]
    .filter((o) => o.value && o.value !== 'none' && !o.disabled)
    .map((o) => ({
      label: o.text.trim(),
      code: o.value,
      group: o.parentElement?.tagName === 'OPTGROUP' ? o.parentElement.label : undefined,
    }))
    .filter((p) => p.label);
}

function fire(el, type) {
  el.dispatchEvent(new Event(type, { bubbles: true }));
}

// Selecting an activity runs VSA's inline change handler (getBdc), which fetches
// the projects for a client, or only the line's unit for an internal activity.
async function chooseActivity(row, label, { internal = false } = {}) {
  const act = document.getElementById(`tiers_${row}`);
  if (!act) throw new Error(`row ${row}: activity select missing`);
  const opt = VSA.activityOptionByLabel(act, label);
  if (!opt) throw new Error(`unknown ${internal ? 'internal activity' : 'client'} "${label}"`);

  if (act.value !== opt.value) {
    // Captured before the change, so it describes what is being replaced.
    const before = internal ? unitLabelNode(row) : projectsFingerprint(row);
    act.value = opt.value;
    fire(act, 'change');
    if (internal) {
      if (!(await waitForLineUnit(row, before))) throw new Error(`"${label}" did not load`);
    } else {
      const sel = await waitForProjects(row, before);
      if (!sel) throw new Error(`no projects loaded for "${label}"`);
    }
  }
  return act;
}

// `project` is the stored label; `projectCode` is the option value the catalog
// recorded. Matching on the code first survives label drift ("... >>> 10/15"
// counts up as days are booked), with the label kept as a fallback.
async function chooseProject(row, projectLabel, projectCode) {
  // chooseActivity already waited for the correct list, so read it directly.
  const sel = document.querySelector(VSA.projectSelectFor(row));
  if (!sel || readProjects(sel).length === 0) {
    throw new Error(`row ${row}: project list did not load`);
  }
  const opts = [...sel.options];
  const opt =
    (projectCode && opts.find((o) => o.value === projectCode)) ||
    opts.find((o) => o.text.trim() === String(projectLabel).trim()) ||
    opts.find((o) => o.text.trim().startsWith(String(projectLabel).trim()));
  if (!opt) throw new Error(`unknown project "${projectLabel}"`);
  sel.value = opt.value;
  fire(sel, 'change');
  await sleep(SETTLE_MS);
  return sel;
}

// A line shows either days or hours; writing the wrong field silently no-ops.
function writeDay(row, dayNumber, days) {
  const format = document.getElementById(`input_format_${row}`);
  const asHours = format && format.value === 'HOUR';
  const id = asHours
    ? VSA.hourInputId(row, dayNumber)
    : VSA.dayInputId(row, dayNumber);
  const input = document.getElementById(id);
  if (!input) throw new Error(`row ${row}: no cell for day ${dayNumber}`);

  input.value = asHours ? String(Number(days) * HOURS_PER_DAY) : String(days);
  fire(input, 'input');
  fire(input, 'change');
  input.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
  return { field: id, wrote: input.value, unit: asHours ? 'hour' : 'day' };
}

// Writes one day comment. The change event runs VSA's own handler, so the icon
// and the page's modified flag update as if typed by hand. That handler toggles
// the comment popup, which would leave it open, so it is closed afterwards.
function writeComment(row, dayNumber, text) {
  const input = document.getElementById(VSA.commentInputId(row, dayNumber));
  if (!input) throw new Error(`row ${row}: no comment field for day ${dayNumber}`);
  input.value = text;
  fire(input, 'change');
  const popup = document.getElementById(VSA.commentPopupId(row, dayNumber));
  if (popup) popup.style.display = 'none';
}

// Flags one day cell as remote, or clears the flag. The telework box says the
// activity was done remotely; the moment select says which part of the day
// ("morning" -> M, "afternoon" -> A, "full" -> J). Each field is only touched
// when it differs, and through a change event so VSA's own listeners refresh
// the day icon and the month counter. Like the comment, the moment handler
// toggles its popup open, so it is closed afterwards.
// A cell that is not remote keeps its moment: VSA also uses it for half days
// worked on site, which the extension knows nothing about.
// Returns whether the cell ends up flagged remote.
function writeRemote(row, dayNumber, remote) {
  const moment = VSA.momentCodes[remote];
  const box = document.getElementById(VSA.teleworkInputId(row, dayNumber));
  if (!box || !VSA.allowsTelework(row)) return false;
  const wanted = Boolean(moment);
  if (Boolean(box.checked) !== wanted) {
    box.checked = wanted;
    fire(box, 'change');
  }
  if (!wanted) return false;

  const select = document.getElementById(VSA.momentSelectId(row, dayNumber));
  if (select && select.value !== moment) {
    select.value = moment;
    fire(select, 'change');
    const popup = document.getElementById(VSA.momentPopupId(row, dayNumber));
    if (popup) popup.style.display = 'none';
  }
  return true;
}

// Notes of one line, by day number. Distinct notes of the same day are joined;
// days without a note are left out, so an existing VSA comment stays untouched.
function commentsByDay(days) {
  const byDay = new Map();
  for (const e of days) {
    const note = String(e.note || '').trim();
    if (!note) continue;
    const n = dayNumber(e.date);
    const list = byDay.get(n) || [];
    if (!list.includes(note)) list.push(note);
    byDay.set(n, list);
  }
  return new Map([...byDay].map(([n, list]) => [n, list.join(' ; ')]));
}

// Entries are grouped per client+project: one VSA line carries a whole month,
// so we reuse a line rather than creating one per day.
function groupByLine(entries) {
  const byKey = new Map();
  for (const e of entries) {
    const key = `${e.client}||${e.project}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        client: e.client,
        project: e.project,
        projectCode: e.projectCode,
        internal: Boolean(e.internal),
        days: [],
      });
    }
    byKey.get(key).days.push(e);
  }
  return [...byKey.values()];
}

function dayNumber(dateStr) {
  return Number(dateStr.slice(8, 10));
}

// A month spanning several client/project pairs needs one line each, and a
// page may have none at all. Clicking "+" is the only supported way to create
// one; we wait for the new row id to appear.
//
// VSA places the new line after the last existing one, so on a page without
// any line "+" does nothing. A hidden placeholder line gives it that anchor,
// and is removed once the new line arrived or the wait gave up.
async function addLine() {
  const before = new Set(VSA.allRows());
  const btn = document.querySelector(VSA.addLineButton);
  if (!btn) throw new Error('no "+" button to add a timesheet line on this page');

  const body = document.querySelector(VSA.gridBody);
  // Without the grid, the first line has no anchor and "+" would only time out.
  if (!body && before.size === 0) throw new Error('no timesheet grid on this page to add a line to');
  let anchor = null;
  if (body && !body.querySelector(VSA.lineRow)) {
    anchor = document.createElement('tr');
    anchor.id = VSA.anchorLineId;
    anchor.hidden = true;
    body.appendChild(anchor);
  }

  try {
    btn.click();
    const started = Date.now();
    while (Date.now() - started < LIST_TIMEOUT_MS) {
      const fresh = VSA.allRows().find((r) => !before.has(r));
      if (fresh) return fresh;
      await sleep(150);
    }
    throw new Error('new timesheet line did not appear, try again');
  } finally {
    anchor?.remove();
  }
}

// Fills the grid without saving. Returns a per-entry report so the options page
// can show exactly what landed and what did not.
// Injection runs in two distinct passes.
//
// Phase 1 (structure) creates one timesheet line per client/project pair and
// selects both dropdowns. This is the slow, asynchronous part: every client
// change round-trips to VSA to load its project list.
//
// Phase 2 (time) writes the day cells and their remote flag. It is purely
// local and instant.
//
// Keeping them apart means a failure while loading a project list cannot leave
// days written against a half-configured line: phase 2 only ever runs over
// lines phase 1 confirmed, and days for a failed line are never written.
async function prepareLines(entries, onProgress) {
  const groups = groupByLine(entries);
  const prepared = [];

  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (onProgress) {
      onProgress({ phase: 'structure', index: i + 1, total: groups.length, client: g.client });
    }
    let row = VSA.allRows()[i];
    try {
      if (!row) row = await addLine();
      await chooseActivity(row, g.client, { internal: g.internal });
      // An internal activity has no project select to fill.
      if (!g.internal) await chooseProject(row, g.project, g.projectCode);
      prepared.push({ ...g, row, ok: true });
    } catch (err) {
      prepared.push({ ...g, row, ok: false, error: String(err.message || err) });
    }
  }
  return prepared;
}

function writeTimes(prepared, onProgress, options = {}) {
  const report = [];

  for (let i = 0; i < prepared.length; i++) {
    const g = prepared[i];
    if (!g.ok) {
      // Never write days against a line whose client/project is not set.
      report.push({
        client: g.client,
        project: g.project,
        row: g.row,
        ok: false,
        count: 0,
        error: g.error,
      });
      continue;
    }
    if (onProgress) {
      onProgress({ phase: 'time', index: i + 1, total: prepared.length, client: g.client });
    }
    try {
      // The remote flag follows the day value: VSA only shows the telework box
      // of a cell that holds time.
      let remote = 0;
      for (const e of g.days) {
        writeDay(g.row, dayNumber(e.date), e.days);
        if (writeRemote(g.row, dayNumber(e.date), e.remote)) remote++;
      }
      // Opt-in: notes become VSA day comments only when the user enabled it.
      let comments = 0;
      if (options.sendNotes) {
        for (const [n, text] of commentsByDay(g.days)) {
          writeComment(g.row, n, text);
          comments++;
        }
      }
      report.push({
        client: g.client,
        project: g.project,
        row: g.row,
        ok: true,
        count: g.days.length,
        comments,
        remote,
      });
    } catch (err) {
      report.push({
        client: g.client,
        project: g.project,
        row: g.row,
        ok: false,
        count: 0,
        error: String(err.message || err),
      });
    }
  }
  return report;
}

async function injectEntries(entries, onProgress, options = {}) {
  const prepared = await prepareLines(entries, onProgress);
  const report = writeTimes(prepared, onProgress, options);
  return {
    report,
    prepared: prepared.filter((g) => g.ok).length,
    total: prepared.length,
  };
}

// Catalog sync: walk every client in the activity dropdown and collect the
// project list VSA returns for it. Uses the first line as a scratch row and
// restores its original value afterwards. A page without any line gets one
// through "+"; it stays empty and unsaved, and the next injection reuses it.
async function fetchCatalog(onProgress, onPartial) {
  const row = VSA.allRows()[0] ?? (await addLine());
  const act = document.getElementById(`tiers_${row}`);
  const original = act.value;

  // Clients are walked for their projects. Internal activities (Formation,
  // Alternance École...) have no project list, so they are read straight from
  // the dropdown and never selected.
  const clients = [...act.options]
    .filter((o) => o.value && VSA.isClientOption(o))
    .map((o) => ({ label: o.text.trim(), code: o.value }));

  const catalog = [...act.options]
    .filter((o) => VSA.isInternalOption(o))
    .map((o) => ({ label: o.text.trim(), code: o.value, internal: true, projects: [] }));

  for (let i = 0; i < clients.length; i++) {
    const c = clients[i];
    if (onProgress) onProgress({ index: i + 1, total: clients.length, client: c.label });
    try {
      const before = projectsFingerprint(row);
      act.value = c.code;
      fire(act, 'change');
      const sel = await waitForProjects(row, before);
      catalog.push({
        ...c,
        projects: readProjects(sel),
        ...(sel ? {} : { error: 'project list did not load' }),
      });
    } catch (err) {
      catalog.push({ ...c, projects: [], error: String(err.message || err) });
    }
    // Hand back what we have after every client, so closing the options page
    // mid-sync keeps the work already done instead of discarding all of it.
    if (onPartial) onPartial(sortCatalog(catalog));
  }

  act.value = original;
  fire(act, 'change');
  return sortCatalog(catalog);
}

function sortCatalog(catalog) {
  return [...catalog].sort((a, b) => a.label.localeCompare(b.label));
}

globalThis.VsaInject = {
  injectEntries,
  prepareLines,
  writeTimes,
  fetchCatalog,
  writeDay,
  writeComment,
  writeRemote,
  commentsByDay,
  groupByLine,
};
