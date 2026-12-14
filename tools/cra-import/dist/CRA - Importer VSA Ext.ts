// CRA - Importer VSA Ext
//
// Reads the block pasted in I23 of the active tab, checks it against the
// Admin referential and writes the rows into the tab's table, all or nothing.
// Rows it wrote earlier for the same month (Source = "VSA Ext") are replaced;
// rows typed by hand are never touched. Result in I24. Shared logic below is
// generated from tools/cra-import/logic.ts.

function main(workbook: ExcelScript.Workbook) {
  const sheet = workbook.getActiveWorksheet();
  const pasteCell = sheet.getRange(PASTE_CELL);
  const statusCell = sheet.getRange(STATUS_CELL);
  const refuse = (message: string): void => {
    statusCell.setValue(message.indexOf("✖") === 0 ? message : `✖ ${message}`);
    console.log(message);
  };

  const text = String(pasteCell.getValue() ?? "").trim();
  if (!text || text === PASTE_PROMPT) {
    refuse(`Collez d'abord le bloc VSA Ext en ${PASTE_CELL}.`);
    return;
  }

  const parsed = parsePayload(text);
  if (!parsed.payload) {
    refuse(parsed.error);
    return;
  }
  const payload = parsed.payload;
  if (payload.person && payload.person !== sheet.getName()) {
    refuse(`Ce bloc est destiné à l'onglet « ${payload.person} », pas à « ${sheet.getName()} ».`);
    return;
  }

  const tables = sheet.getTables();
  if (tables.length !== 1) {
    refuse("Cet onglet n'a pas un tableau de saisie unique.");
    return;
  }
  const table = tables[0];
  const headers = table.getHeaderRowRange().getValues()[0].map((v) => String(v));
  if (!isEntrySheet(headers)) {
    refuse("En-têtes Date / Projet / Tâche / Heures introuvables : est-ce bien votre onglet ?");
    return;
  }
  const col = columnIndexes(headers);
  if (col.source < 0) {
    refuse("Colonne Source absente : lancez d'abord « CRA - Initialiser import VSA Ext ».");
    return;
  }

  const refTable = workbook.getTable(REF_TABLE);
  if (!refTable) {
    refuse(`Tableau ${REF_TABLE} introuvable (onglet Admin).`);
    return;
  }
  const ref = readReferential(
    refTable.getHeaderRowRange().getValues()[0].map((v) => String(v)),
    refTable.getRangeBetweenHeaderAndTotal().getValues()
  );
  if (ref.error) {
    refuse(ref.error);
    return;
  }

  const plan = planImport(payload, ref.projects, readHoursPerDay(workbook));
  if (plan.problems.length) {
    refuse(formatRefusal(plan.problems));
    return;
  }

  let body = table.getRangeBetweenHeaderAndTotal();
  const values = body.getValues();
  const placement = planPlacement(values, col, payload.month, plan.rows.length);
  const dateFormat = DATE_FORMAT;
  const formulas = calcFormulas(table.getName());

  placement.reuse.forEach((rowIndex, k) => writeRow(body.getRow(rowIndex), plan.rows[k], col, dateFormat, formulas));
  placement.clear.forEach((rowIndex) => clearRow(body.getRow(rowIndex), col));

  if (placement.append > 0) {
    const first = body.getRowCount();
    const extra = plan.rows.slice(placement.reuse.length);
    table.addRows(-1, extra.map(() => headers.map((): CellValue => "")));
    body = table.getRangeBetweenHeaderAndTotal();
    extra.forEach((row, k) => writeRow(body.getRow(first + k), row, col, dateFormat, formulas));
  }

  const hours = plan.rows.reduce((s, r) => s + r.hours, 0);
  const report = formatReport(plan.rows.length, hours, payload.month, placement.replaced, new Date());
  statusCell.setValue(report);
  pasteCell.setValue(PASTE_PROMPT);
  console.log(report);
}

function readHoursPerDay(workbook: ExcelScript.Workbook): number {
  const item = workbook.getNamedItem(HOURS_NAME);
  const v = item ? Number(item.getRange().getValue()) : NaN;
  return v > 0 ? v : DEFAULT_HOURS_PER_DAY;
}

// Text columns are typed as text first so a task starting with "=" stays text.
// Calculated columns get the template's formulas back explicitly.
function writeRow(row: ExcelScript.Range, r: PlannedRow, col: EntryColumns, dateFormat: string, f: CalcFormulas): void {
  for (const c of [col.projet, col.tache, col.commentaire, col.source]) {
    if (c >= 0) row.getCell(0, c).setNumberFormat("@");
  }
  const dateCell = row.getCell(0, col.date);
  dateCell.setNumberFormat(dateFormat);
  dateCell.setValue(r.serial);
  row.getCell(0, col.projet).setValue(r.libelle);
  row.getCell(0, col.tache).setValue(r.task);
  row.getCell(0, col.heures).setValue(r.hours);
  if (col.commentaire >= 0) row.getCell(0, col.commentaire).setValue("");
  row.getCell(0, col.source).setValue(SOURCE_MARK);
  if (col.jours >= 0) row.getCell(0, col.jours).setFormula(f.jours);
  if (col.mois >= 0) row.getCell(0, col.mois).setFormula(f.mois);
  if (col.semaine >= 0) row.getCell(0, col.semaine).setFormula(f.semaine);
}

function clearRow(row: ExcelScript.Range, col: EntryColumns): void {
  for (const c of [col.date, col.projet, col.tache, col.heures, col.commentaire, col.source]) {
    if (c >= 0) row.getCell(0, c).setValue("");
  }
}

// ---- Shared logic, generated from logic.ts by build.mjs: edit there, not here ----

// Shared core of the two CRA Office Scripts. No ExcelScript call here: this
// file is unit-tested with Node (`node --test`) and inlined into the scripts by
// build.mjs, which strips the `export` keywords (Office Scripts accept neither
// import nor export). It lives next to the extension so the exchange contract
// (src/shared/cra.js) evolves in one place.

const CRA_CONTRACT_VERSION = 1;
const CRA_SOURCE = "vsa-ext";
const SOURCE_MARK = "VSA Ext";
const PASTE_CELL = "I23";
const STATUS_CELL = "I24";
const PASTE_PROMPT = "← Coller ici le bloc VSA Ext";
const REF_TABLE = "T_Projets";
const HOURS_NAME = "HeuresParJour";
const DEFAULT_HOURS_PER_DAY = 8;
// Fixed on purpose: copying the existing rows' format came back from Excel as
// "m/d/yyyy" and displayed month-first in the French workbook (recette R5).
const DATE_FORMAT = "dd/mm/yyyy";
// The import button is anchored on row 22; a script button is taller than the
// default 15 pt row and would overlap the paste cell below (recette R3).
const BUTTON_ROW = "22:22";
const BUTTON_ROW_HEIGHT = 30;

type CellValue = string | number | boolean;

interface CraRow { date: string; client: string; project: string; days: number; task: string; }
interface CraPayload { v: number; source: string; month: string; person: string; rows: CraRow[]; }
interface RefProject { client: string; numero: string; projet: string; libelle: string; }
interface PlannedRow { serial: number; libelle: string; task: string; hours: number; }
interface ImportPlan { rows: PlannedRow[]; problems: string[]; }
interface EntryColumns {
  date: number; projet: number; tache: number; heures: number; jours: number;
  mois: number; semaine: number; commentaire: number; source: number;
}
interface Placement { reuse: number[]; clear: number[]; append: number; replaced: number; }
interface CalcFormulas { jours: string; mois: string; semaine: string; }

const BS_CODE_RE = /\bBS-\d{2}-\d{6}\b/i;
// A project number as VSA prints it at the start of a label, whatever the
// office's codification: BS-26-000032, BS-DF-2026-00080, CL_2026110485...
// A letter prefix, a dash or underscore, then letters, digits, dashes and
// underscores, with at least one digit somewhere.
const PROJECT_CODE_RE = /^[A-Z]{1,6}[-_][A-Z0-9][A-Z0-9_-]*$/i;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
// Combining diacritical marks (U+0300..U+036F), spelled by code point so the
// range never turns into invisible characters in this file.
const DIACRITICS_RE = new RegExp(`[${String.fromCharCode(0x300)}-${String.fromCharCode(0x36f)}]`, "g");
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
const DAY_MS = 86400000;
const UNREADABLE = "Bloc illisible : ce n'est pas le bloc copié depuis VSA Ext (collez-le tel quel, dans la seule cellule I23).";

function pad2(n: number): string { return n < 10 ? `0${n}` : String(n); }
function isWhole(n: number): boolean { return Math.abs(n - Math.round(n)) < 1e-9; }
function isBlank(v: CellValue | undefined | null): boolean { return v === undefined || v === null || String(v).trim() === ""; }
function unique(list: string[]): string[] {
  const seen: { [key: string]: boolean } = {};
  return list.filter((s) => (seen[s] ? false : (seen[s] = true)));
}

// ---- Block ------------------------------------------------------------------

function parsePayload(text: string): { payload: CraPayload | null; error: string } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { payload: null, error: UNREADABLE };
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return { payload: null, error: UNREADABLE };
  const d = data as { [key: string]: unknown };
  if (d["source"] !== CRA_SOURCE) return { payload: null, error: "Bloc illisible : source inconnue, ce n'est pas un bloc VSA Ext." };
  if (d["v"] !== CRA_CONTRACT_VERSION) {
    return {
      payload: null,
      error: `Bloc en version ${String(d["v"])} : ce script attend la version ${CRA_CONTRACT_VERSION}. Mettez à jour l'extension ou le script.`,
    };
  }
  const month = d["month"];
  if (typeof month !== "string" || !MONTH_RE.test(month)) return { payload: null, error: "Bloc illisible : mois absent ou mal formé." };
  const rawRows = d["rows"];
  if (!Array.isArray(rawRows) || rawRows.length === 0) return { payload: null, error: "Bloc vide : aucune ligne à importer." };
  const rows: CraRow[] = [];
  for (const r of rawRows as unknown[]) {
    if (typeof r !== "object" || r === null) return { payload: null, error: "Bloc illisible : ligne mal formée." };
    const o = r as { [key: string]: unknown };
    rows.push({
      date: String(o["date"] ?? "").trim(),
      client: String(o["client"] ?? "").trim(),
      project: String(o["project"] ?? "").trim(),
      days: Number(o["days"]),
      task: String(o["task"] ?? "").trim(),
    });
  }
  return {
    payload: { v: CRA_CONTRACT_VERSION, source: CRA_SOURCE, month, person: String(d["person"] ?? "").trim(), rows },
    error: "",
  };
}

// ---- Referential ------------------------------------------------------------

// Lowercase, no accents, single spaces: "NORTHWIND  Tráding" and "northwind trading" match.
function normalizeKey(s: string): string {
  return s.normalize("NFD").replace(DIACRITICS_RE, "").toLowerCase().replace(/\s+/g, " ").trim();
}

function isProjectCode(s: string): boolean {
  return PROJECT_CODE_RE.test(s) && /\d/.test(s);
}

// The number is the label's first word when it reads as a project code; a BS
// number found further in the label is still accepted, as before.
function extractCode(label: string): string {
  const first = String(label || "").trim().split(/\s+/)[0] || "";
  if (isProjectCode(first)) return first.toUpperCase();
  const m = BS_CODE_RE.exec(label);
  return m ? m[0].toUpperCase() : "";
}

// A VSA label reads `CODE [activity line] : Project name`. Activity is the
// first bracket, name what follows the last " : " (empty when absent).
function labelParts(label: string): { activity: string; name: string } {
  const s = String(label || "");
  const bracket = /\[([^\]]*)\]/.exec(s);
  const colon = s.lastIndexOf(" : ");
  return { activity: bracket ? bracket[1].trim() : "", name: colon >= 0 ? s.slice(colon + 3).trim() : "" };
}

// Admin rows whose Projet settles the VSA label, by decreasing strength:
// equal to the activity line, equal to the project name, then (only when
// `loose`) contained in the label. The first level with a single row wins; a
// level with several rows is ambiguous and stops the search.
function pickByName(candidates: RefProject[], label: string, loose: boolean): { found: RefProject | null; tied: RefProject[] } {
  const { activity, name } = labelParts(label);
  const full = normalizeKey(label);
  const levels: ((p: RefProject) => boolean)[] = [
    (p) => !!activity && normalizeKey(p.projet) === normalizeKey(activity),
    (p) => !!name && normalizeKey(p.projet) === normalizeKey(name),
  ];
  if (loose) levels.push((p) => full.includes(normalizeKey(p.projet)));
  for (const level of levels) {
    const hits = candidates.filter((p) => p.projet && level(p));
    if (hits.length === 1) return { found: hits[0], tied: [] };
    if (hits.length > 1) return { found: null, tied: hits };
  }
  return { found: null, tied: [] };
}

// Active rows of T_Projets. Columns are located by header so the table may gain
// columns; Libellé is read as calculated by the workbook, never recomposed.
// The headers are French on purpose: they belong to the team's workbook, which
// is French whatever language each user's VSA runs in. Only the VSA side of the
// contract is locale-independent.
function readReferential(headers: string[], body: CellValue[][]): { projects: RefProject[]; error: string } {
  const idx = (name: string): number => headers.findIndex((h) => normalizeKey(h) === normalizeKey(name));
  const iClient = idx("Client");
  const iNumero = idx("Numéro");
  const iProjet = idx("Projet");
  const iActif = idx("Actif");
  const iLibelle = idx("Libellé");
  const required: { name: string; index: number }[] = [
    { name: "Client", index: iClient },
    { name: "Numéro", index: iNumero },
    { name: "Actif", index: iActif },
    { name: "Libellé", index: iLibelle },
  ];
  const missing = required.filter((c) => c.index < 0).map((c) => c.name);
  if (missing.length) return { projects: [], error: `Colonnes ${missing.join(", ")} introuvables dans ${REF_TABLE}.` };
  const projects: RefProject[] = [];
  for (const r of body) {
    const actif = r[iActif];
    if (actif !== true && normalizeKey(String(actif ?? "")) !== "oui") continue;
    const libelle = String(r[iLibelle] ?? "").trim();
    if (!libelle) continue;
    projects.push({
      client: String(r[iClient] ?? "").trim(),
      numero: String(r[iNumero] ?? "").trim().toUpperCase(),
      projet: iProjet >= 0 ? String(r[iProjet] ?? "").trim() : "",
      libelle,
    });
  }
  return { projects, error: "" };
}

// 1) The project number of the VSA label (any codification) equals Numéro;
// when several Admin rows share it, the activity line, then the project name,
// then any Projet found in the label settles it. 2) Otherwise, among the
// client's active projects, the one named like the activity line or the
// project name. 3) Otherwise the client has exactly one active project that
// does not carry a *different* project number. 4) Otherwise unknown. Every
// refusal names what to add in Admin.
function resolveProject(row: CraRow, ref: RefProject[]): { libelle: string; error: string } {
  const code = extractCode(row.project);
  const names = (list: RefProject[]): string => list.map((p) => p.projet || "(sans nom)").join(", ");
  if (code) {
    const byCode = ref.filter((p) => p.numero === code);
    if (byCode.length === 1) return { libelle: byCode[0].libelle, error: "" };
    if (byCode.length > 1) {
      const pick = pickByName(byCode, row.project, true);
      if (pick.found) return { libelle: pick.found.libelle, error: "" };
      const why = pick.tied.length
        ? `et plusieurs de ces noms correspondent au libellé VSA « ${row.project} » (${names(pick.tied)})`
        : `et aucun de ces noms ne figure dans le libellé VSA « ${row.project} »`;
      return { libelle: "", error: `Numéro ${code} présent ${byCode.length} fois dans le référentiel Admin (${names(byCode)}) ${why}` };
    }
  }
  const client = normalizeKey(row.client);
  const byClient = client ? ref.filter((p) => normalizeKey(p.client) === client) : [];
  const pick = pickByName(byClient, row.project, false);
  if (pick.found) return { libelle: pick.found.libelle, error: "" };
  if (pick.tied.length) {
    return {
      libelle: "",
      error: `Client « ${row.client} » : plusieurs projets du référentiel portent le nom du libellé VSA « ${row.project} » (${names(pick.tied)}) ; précisez le numéro dans Admin`,
    };
  }
  const compatible = byClient.filter((p) => !(code && isProjectCode(p.numero) && p.numero !== code));
  if (compatible.length === 1) return { libelle: compatible[0].libelle, error: "" };
  if (compatible.length > 1) {
    const why = code
      ? `aucun ne porte le numéro ${code} ni le nom du projet ; ajoutez le numéro dans Admin`
      : `et aucun ne correspond au libellé VSA « ${row.project} », qui n'a pas de numéro ; précisez le numéro dans Admin`;
    return { libelle: "", error: `Client « ${row.client} » : ${compatible.length} projets dans le référentiel, ${why}` };
  }
  const ident = code ? `numéro ${code}` : "sans numéro";
  return { libelle: "", error: `Projet inconnu « ${row.project} » : ajoutez-le dans Admin (Client « ${row.client} », ${ident})` };
}

// ---- Dates ------------------------------------------------------------------

function excelSerial(iso: string): number {
  const m = ISO_DATE_RE.exec(iso);
  if (!m) return NaN;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return NaN;
  return (ms - EXCEL_EPOCH_MS) / DAY_MS;
}

function monthOfSerial(serial: number): string {
  const dt = new Date(EXCEL_EPOCH_MS + Math.floor(serial) * DAY_MS);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}`;
}

// ---- Plan -------------------------------------------------------------------

function planImport(payload: CraPayload, ref: RefProject[], hoursPerDay: number): ImportPlan {
  const problems: string[] = [];
  const rows: PlannedRow[] = [];
  payload.rows.forEach((r, i) => {
    const where = r.date || `ligne ${i + 1}`;
    const serial = excelSerial(r.date);
    if (isNaN(serial)) problems.push(`${where} : date invalide`);
    else if (r.date.slice(0, 7) !== payload.month) problems.push(`${where} : hors du mois ${payload.month}`);
    const hours = r.days * hoursPerDay;
    const hoursOk = r.days > 0 && isWhole(hours) && hours >= 1;
    if (!hoursOk) {
      problems.push(`${where} ${r.project} : ${r.days} jour(s) = ${hours} h, il faut un nombre entier d'heures (${hoursPerDay} h/jour)`);
    }
    let libelle = "";
    if (!r.client) problems.push(`${where} : client manquant`);
    if (!r.project) {
      problems.push(`${where} : projet manquant`);
    } else {
      const res = resolveProject(r, ref);
      if (res.error) problems.push(res.error);
      libelle = res.libelle;
    }
    if (!isNaN(serial) && hoursOk && libelle && r.client) rows.push({ serial, libelle, task: r.task, hours: Math.round(hours) });
  });
  rows.sort((a, b) => a.serial - b.serial || (a.libelle < b.libelle ? -1 : a.libelle > b.libelle ? 1 : 0));
  return { rows, problems: unique(problems) };
}

function columnIndexes(headers: string[]): EntryColumns {
  const find = (name: string): number => headers.findIndex((h) => normalizeKey(h) === normalizeKey(name));
  return {
    date: find("Date"),
    projet: find("Projet"),
    tache: find("Tâche"),
    heures: find("Heures"),
    jours: find("Jours"),
    mois: find("Mois"),
    semaine: find("Semaine"),
    commentaire: find("Commentaire"),
    source: find("Source"),
  };
}

function isEntrySheet(headers: string[]): boolean {
  const c = columnIndexes(headers);
  return c.date === 0 && c.projet === 1 && c.tache === 2 && c.heures === 3;
}

// Slots are the rows this import owns (marked, same month) plus blank rows, in
// sheet order. Owned rows left over are cleared, blank ones stay blank; what
// does not fit is appended. A row is blank only when every typed column is:
// a hand-written task or comment without a date is still someone's row.
function planPlacement(body: CellValue[][], col: EntryColumns, month: string, needed: number): Placement {
  const marked: number[] = [];
  const empty: number[] = [];
  const typed = [col.date, col.projet, col.tache, col.heures, col.commentaire].filter((c) => c >= 0);
  body.forEach((r, i) => {
    const d = r[col.date];
    if (typed.every((c) => isBlank(r[c]))) {
      empty.push(i);
      return;
    }
    if (String(r[col.source] ?? "").trim() === SOURCE_MARK && typeof d === "number" && monthOfSerial(d) === month) marked.push(i);
  });
  const slots = marked.concat(empty).sort((a, b) => a - b);
  const reuse = slots.slice(0, needed);
  const reused: { [key: number]: boolean } = {};
  for (const i of reuse) reused[i] = true;
  return { reuse, clear: marked.filter((i) => !reused[i]), append: Math.max(0, needed - slots.length), replaced: marked.length };
}

// Same formulas as the template's calculated columns, with the real table name.
function calcFormulas(tableName: string): CalcFormulas {
  const T = tableName;
  return {
    jours: `=IF(${T}[[#This Row],[Heures]]="","",${T}[[#This Row],[Heures]]/${HOURS_NAME})`,
    mois: `=IF(${T}[[#This Row],[Date]]="","",TEXT(YEAR(${T}[[#This Row],[Date]]),"0000")&"-"&TEXT(MONTH(${T}[[#This Row],[Date]]),"00"))`,
    semaine: `=IF(${T}[[#This Row],[Date]]="","",TEXT(YEAR(${T}[[#This Row],[Date]]),"0000")&"-S"&TEXT(ISOWEEKNUM(${T}[[#This Row],[Date]]),"00"))`,
  };
}

// ---- Messages ---------------------------------------------------------------

function formatReport(count: number, hours: number, month: string, replaced: number, now: Date): string {
  const stamp = `${pad2(now.getDate())}/${pad2(now.getMonth() + 1)}/${now.getFullYear()} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
  return `✔ ${count} ligne(s) importée(s) pour ${month} (${hours} h) · ${replaced} remplacée(s) · le ${stamp}`;
}

function formatRefusal(problems: string[]): string {
  return `✖ Import refusé (${problems.length} problème(s)) : ${problems.join(" · ")}`;
}
