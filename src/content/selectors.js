// Everything the extension knows about the VSA timesheet DOM lives here, so a
// markup change on their side is a one-file fix.
//
// Structure of the pivot page (verified 2026-09 on /o_services/timesheetspivot/):
//
//   Each timesheet line has a 13-char row id, e.g. "6aa007476cb4b".
//   Left table (table.vs-ts-col1) holds the line identity:
//     select#tiers_<row>            activity / client, name="line[<row>][tiers_code]"
//       inline onchange="getBdc(<row>,'UITimesheetPivot',<ctx>,this.value)"
//       -> loads the project list over GET /service.php
//     select#complete_line_<row>    project, empty until an activity is chosen
//     input#description_<row>       free-text description
//   Day cells (td.classic_day) hold, per day number 1..31:
//     input#input_day_((<row>))_[[<n>]]    value in days   name="line[<row>][day][<n>][unit]"
//     input#input_hour_((<row>))_[[<n>]]   value in hours  name="line[<row>][day][<n>][unit_hour]"
//     hidden line[<row>][day][<n>][tval] and [order_id]
//     input#comment_<n>_<row>              day comment     name="tdesc[<row>][day][<n>]"
//       inline onchange="checkCommentValue(<row>,<n>,<skin>)": no network call. It
//       swaps the comment icon, marks the page modified and TOGGLES the popup
//       div#div_comment_<n>_<row>. Saved by Save with the rest of the form.
//     input#telework_((<row>))_[[<n>]]     checkbox, "worked remotely"  name="telework[<row>][day][<n>]"
//       jQuery change listeners refresh the day's telework icon and the month
//       counter. Its label is hidden while the cell holds no time, and for an
//       activity whose option carries data-telework="0".
//     select#moment_<n>_<row>              J / M / A (day, morning, afternoon)  name="moment[<row>][day][<n>]"
//       inline onchange="checkMomentValue(<row>,<n>,<skin>)": no network call. It
//       swaps the moment icon and TOGGLES the popup div#div_moment_<n>_<row>.
//
// The visible unit is per line: input#input_format_<row> is "HOUR" or "DAY".
// Each day cell also shows it as text in p.time_<row> ("jours" / "heures").
// Choosing an activity makes VSA rebuild that text once its reply arrives,
// even when the unit is unchanged: for an internal activity, which loads no
// project list, that is the sign the line is ready.

const VSA = {
  activitySelect: 'select.selectTimesheetLine[id^="tiers_"]',

  // The project select carries a random id (e.g. "fa3002b5"), so it must be
  // found by name, scoped to its line. It is NOT #complete_line_<row>, which
  // exists but is never populated.
  projectSelectFor: (row) => `select.select_order[name="line[${row}][order_id]"]`,

  // Clients carry a "C-" code; internal activities carry "I-". The codes are
  // the same in every locale, unlike the optgroup labels ("Customers" in
  // English, "Clients" in French), so the code is what identifies a client.
  clientCodePrefix: 'C-',

  // The client optgroup per language, used as a fallback when an instance
  // shapes its codes differently. Set from the options page; "auto" reads the
  // page's own lang attribute.
  customersGroupLabels: { en: 'Customers', fr: 'Clients' },

  language: 'auto',

  resolvedLanguage() {
    if (VSA.language !== 'auto') return VSA.language;
    const pageLang = (document.documentElement.lang || '').slice(0, 2).toLowerCase();
    return pageLang in VSA.customersGroupLabels ? pageLang : 'en';
  },

  // Accepts the label for the resolved language, and for the others too: the
  // code is the real signal, so a mismatched preference must not break sync.
  isClientOption(option) {
    if (option.value.startsWith(VSA.clientCodePrefix)) return true;
    const group = option.parentElement;
    if (group?.tagName !== 'OPTGROUP') return false;
    return Object.values(VSA.customersGroupLabels).includes(group.label.trim());
  },

  // Internal activities ("Activités internes" / "Internal activities") are the
  // "I-" options inside an optgroup. The two ungrouped "I-" options are left
  // out: I-INTERNE is the empty "list of activities" value, and Absence goes
  // through its own process in VSA. No project list comes with them.
  internalCodePrefix: 'I-',

  isInternalOption(option) {
    return (
      option.value.startsWith(VSA.internalCodePrefix) &&
      option.parentElement?.tagName === 'OPTGROUP' &&
      !VSA.isClientOption(option)
    );
  },
  descriptionFor: (row) => `#description_${row}`,
  formatFor: (row) => `#input_format_${row}`,
  unitLabelFor: (row) => `p.time_${row}`,
  // These ids contain "((" and "[[", which are invalid CSS selector syntax --
  // they must be looked up with getElementById, never querySelector.
  dayInputId: (row, n) => `input_day_((${row}))_[[${n}]]`,
  hourInputId: (row, n) => `input_hour_((${row}))_[[${n}]]`,
  commentInputId: (row, n) => `comment_${n}_${row}`,
  commentPopupId: (row, n) => `div_comment_${n}_${row}`,
  teleworkInputId: (row, n) => `telework_((${row}))_[[${n}]]`,
  momentSelectId: (row, n) => `moment_${n}_${row}`,
  momentPopupId: (row, n) => `div_moment_${n}_${row}`,
  // The moment of the day VSA stores for each remote mode of the extension.
  momentCodes: { full: 'J', morning: 'M', afternoon: 'A' },

  // VSA hides the telework box of a line whose activity forbids it: the
  // selected option then carries data-telework="0".
  allowsTelework(row) {
    const act = document.getElementById(`tiers_${row}`);
    return act?.selectedOptions?.[0]?.getAttribute('data-telework') !== '0';
  },
  // The "+" button: <a class="mainaction-add-like-plus"
  //   onclick="addLine('UITimesheetPivot','<ctx>')">
  addLineButton: 'a.mainaction-add-like-plus',
  // addLine inserts the line it fetched after the last line row of this body,
  // so once no line is left it silently inserts nothing.
  gridBody: '#grid_thead_table_crapivot > tbody',
  lineRow: 'tr[id^="line_"]',
  // The hidden placeholder the extension adds as that anchor. Its id must
  // match lineRow, or addLine still finds nothing to insert after.
  anchorLineId: 'line_vsaext_anchor',

  rowIdOf(activityEl) {
    return activityEl.id.replace(/^tiers_/, '');
  },

  allRows() {
    return [...document.querySelectorAll(VSA.activitySelect)].map(VSA.rowIdOf);
  },

  // Maps a client label as shown in the extension back to its VSA option value.
  activityOptionByLabel(activityEl, label) {
    return [...activityEl.options].find(
      (o) => o.text.trim().toLowerCase() === String(label).trim().toLowerCase()
    );
  },
};

globalThis.VSA = VSA;
