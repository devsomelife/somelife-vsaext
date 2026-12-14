import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePayload, normalizeKey, extractCode, labelParts, readReferential, resolveProject, excelSerial, monthOfSerial,
  planImport, columnIndexes, isEntrySheet, planPlacement, calcFormulas, formatReport, formatRefusal,
  SOURCE_MARK, type CraPayload, type CellValue,
} from '../tools/cra-import/logic.ts';

const REF_HEADERS = ['Client', 'Numéro', 'Projet', 'Type', 'Actif', 'Libellé'];
const REF_BODY: CellValue[][] = [
  ['Northwind Trading', 'BS-99-000086', 'Portail fournisseurs', 'Facturable', 'Oui', 'Northwind Trading - BS-99-000086 - Portail fournisseurs'],
  ['Atlas Logistique', '', '', 'Facturable', 'Oui', 'Atlas Logistique'],
  ['Meridian Santé', 40001, 'Portail Nord', 'Facturable', 'Oui', 'Meridian Santé - 40001 - Portail Nord'],
  ['Meridian Santé', '', 'Sud', 'Facturable', 'Oui', 'Meridian Santé - Sud'],
  ['Boreal Energie', 'BS-99-000101', 'Ancien', 'Facturable', 'Non', 'Boreal Energie - BS-99-000101 - Ancien'],
  ['Agence', '', 'Interco', 'Interne', 'oui', 'Agence - Interco'],
  ['Cap Horizon', 'BS-99-000200', 'Lot 1', 'Facturable', 'Oui', 'Cap Horizon - BS-99-000200 - Lot 1'],
];
const ref = readReferential(REF_HEADERS, REF_BODY).projects;

const valid = (over: Partial<CraPayload> = {}): string =>
  JSON.stringify({
    v: 1,
    source: 'vsa-ext',
    month: '2026-09',
    person: '',
    rows: [
      { date: '2026-09-03', client: 'NORTHWIND TRADING', project: 'BS-99-000086 [Projet Principal]', days: 0.5, task: 'atelier' },
      { date: '2026-09-01', client: 'ATLAS LOGISTIQUE', project: 'BS-99-000012 [TMA]', days: 1, task: '' },
    ],
    ...over,
  });

test('parsePayload accepts the contract and trims strings', () => {
  const { payload, error } = parsePayload(valid({ person: ' Camille DUPONT ' }));
  assert.equal(error, '');
  assert.equal(payload?.person, 'Camille DUPONT');
  assert.equal(payload?.rows.length, 2);
  assert.equal(payload?.rows[0].days, 0.5);
});

test('parsePayload refuses garbage, wrong source, wrong version, empty rows, bad month', () => {
  assert.match(parsePayload('hello').error, /illisible/);
  assert.match(parsePayload(JSON.stringify({ v: 1, source: 'x', month: '2026-09', rows: [{}] })).error, /source/);
  assert.match(parsePayload(valid({ v: 2 })).error, /version 2/);
  assert.match(parsePayload(valid({ rows: [] })).error, /vide/);
  assert.match(parsePayload(valid({ month: '09/2026' })).error, /mois/);
});

test('normalizeKey ignores case, accents and spacing', () => {
  assert.equal(normalizeKey('  NORTHWIND   Tráding '), 'northwind trading');
  assert.equal(normalizeKey('Libellé'), 'libelle');
});

test('extractCode finds the BS number whatever the case', () => {
  assert.equal(extractCode('bs-99-000086 [Projet Principal]'), 'BS-99-000086');
  assert.equal(extractCode('Boreal Energie'), '');
});

test('extractCode reads any codification as the first word of the label', () => {
  assert.equal(extractCode('BS-DF-2099-00080 [Recette] : Portail Nord'), 'BS-DF-2099-00080');
  assert.equal(extractCode('cl_2099110485 [Correctifs] : TMA Sud'), 'CL_2099110485');
  assert.equal(extractCode('Formation interne'), '');
  assert.equal(extractCode('40001 [x]'), '');
  assert.equal(extractCode('Lot-A [x]'), '');
});

test('labelParts splits activity line and project name', () => {
  assert.deepEqual(labelParts('CL_2099110481 [Tech Lead - Dev] : Gestion : Migration .NET'), { activity: 'Tech Lead - Dev', name: 'Migration .NET' });
  assert.deepEqual(labelParts('BS-99-000086 [Projet Principal]'), { activity: 'Projet Principal', name: '' });
});

// Office codifications other than BS-xx-xxxxxx, and Admin rows without number.
const MULTI: CellValue[][] = [
  ['Orion Assurances', '', 'Extranet - Recette', 'Facturable', 'Oui', 'Orion Assurances - Extranet - Recette'],
  ['Orion Assurances', '', 'Extranet - Nettoyage', 'Facturable', 'Oui', 'Orion Assurances - Extranet - Nettoyage'],
  ['Orion Assurances', 'BS-DF-2099-00088', 'Extranet - Reversibilite', 'Facturable', 'Oui', 'Orion Assurances - BS-DF-2099-00088 - Extranet - Reversibilite'],
  ['Orion Assurances', 'BS-99-000032', 'Extranet - Selfcare', 'Facturable', 'Oui', 'Orion Assurances - BS-99-000032 - Extranet - Selfcare'],
  ['Vega Edition', 'BS-DF-2099-00082', 'Migration .NET', 'Facturable', 'Oui', 'Vega Edition - BS-DF-2099-00082 - Migration .NET'],
  ['Vega Edition', '', 'RUN 2099', 'Facturable', 'Oui', 'Vega Edition - RUN 2099'],
  ['Vega Edition', '', 'RUN 2099', 'Facturable', 'Oui', 'Vega Edition - RUN 2099 bis'],
  ['Kepler Conseil', 'BS-99-000061', 'Garantie - Assistance technique', 'Facturable', 'Oui', 'Kepler Conseil - BS-99-000061 - Garantie'],
  ['Kepler Conseil', 'BS-99-000061', 'Evolution d\'aout - Assistance technique', 'Facturable', 'Oui', 'Kepler Conseil - BS-99-000061 - Evolution'],
  ['Kepler Conseil', 'BS-99-000061', 'Kepler 2099', 'Facturable', 'Oui', 'Kepler Conseil - BS-99-000061 - Kepler 2099'],
];
const multi = readReferential(REF_HEADERS, MULTI).projects;
const row = (client: string, project: string) => ({ date: '', client, project, days: 1, task: '' });

test('resolveProject: a number in another codification matches Numéro', () => {
  const r = resolveProject(row('ORION ASSURANCES', 'BS-DF-2099-00088 [Developpement] : Extranet - Reversibilite'), multi);
  assert.equal(r.libelle, 'Orion Assurances - BS-DF-2099-00088 - Extranet - Reversibilite');
});

test('resolveProject: a number unknown to Admin falls back on the project name of the client', () => {
  const r = resolveProject(row('ORION ASSURANCES', 'BS-DF-2099-00080 [Ass. MEP/recette] : Extranet - Recette'), multi);
  assert.equal(r.libelle, 'Orion Assurances - Extranet - Recette');
  const cl = resolveProject(row('ORION ASSURANCES', 'CL_2099100439 [Deplacement] : Extranet - Nettoyage'), multi);
  assert.equal(cl.libelle, 'Orion Assurances - Extranet - Nettoyage');
});

test('resolveProject: two VSA numbers for the same project both land on its Admin row', () => {
  const a = resolveProject(row('VEGA EDITION', 'BS-DF-2099-00082 [Tech Lead] : Manuscrits : Migration .NET'), multi);
  const b = resolveProject(row('VEGA EDITION', 'CL_2099110481 [Tech Lead] : Manuscrits : Migration .NET'), multi);
  assert.equal(a.libelle, 'Vega Edition - BS-DF-2099-00082 - Migration .NET');
  assert.equal(b.libelle, a.libelle);
});

test('resolveProject: a duplicated number prefers the activity line over the project name', () => {
  const r = resolveProject(row('KEPLER CONSEIL', 'BS-99-000061 [Garantie - Assistance technique] : Kepler 2099'), multi);
  assert.equal(r.libelle, 'Kepler Conseil - BS-99-000061 - Garantie');
  const byName = resolveProject(row('KEPLER CONSEIL', 'BS-99-000061 [Recette - Assistance technique] : Kepler 2099'), multi);
  assert.equal(byName.libelle, 'Kepler Conseil - BS-99-000061 - Kepler 2099');
});

test('resolveProject: two Admin rows with the same name are reported, not guessed', () => {
  const r = resolveProject(row('VEGA EDITION', 'CL_2099120501 [Ticket] : RUN 2099'), multi);
  assert.equal(r.libelle, '');
  assert.match(r.error, /plusieurs projets du référentiel portent le nom/);
});

test('resolveProject: no number match and no name match stays ambiguous', () => {
  const r = resolveProject(row('ORION ASSURANCES', 'CL_2099100439 [Deplacement] : Autre chose'), multi);
  assert.equal(r.libelle, '');
  assert.match(r.error, /aucun ne porte le numéro CL_2099100439 ni le nom du projet/);
});

test('readReferential keeps active rows, reads Numéro as text, locates columns by header', () => {
  assert.equal(ref.length, 6);
  assert.equal(ref[2].numero, '40001');
  assert.ok(ref.every((p) => p.libelle !== 'Boreal Energie - BS-99-000101 - Ancien'));
  assert.match(readReferential(['Client', 'Projet'], []).error, /Numéro|Actif|Libellé/);
});

test('resolveProject: by number first', () => {
  const r = resolveProject({ date: '', client: 'NORTHWIND TRADING', project: 'BS-99-000086 [x]', days: 1, task: '' }, ref);
  assert.equal(r.libelle, 'Northwind Trading - BS-99-000086 - Portail fournisseurs');
});

test('resolveProject: duplicate number is reported', () => {
  const dup = ref.concat([{ client: 'Autre', numero: 'BS-99-000086', projet: 'Bis', libelle: 'Autre - BS-99-000086 - Bis' }]);
  const r = resolveProject({ date: '', client: 'NORTHWIND TRADING', project: 'BS-99-000086 [x]', days: 1, task: '' }, dup);
  assert.equal(r.libelle, '');
  assert.match(r.error, /BS-99-000086 présent 2 fois/);
});

test('resolveProject: a duplicated number is settled by the project name found in the VSA label', () => {
  const sprints = ref.concat([
    { client: 'Cap Horizon', numero: 'BS-99-000200', projet: 'Lot 2 - Assistance technique', libelle: 'Cap Horizon - BS-99-000200 - Lot 2 - Assistance technique' },
    { client: 'Cap Horizon', numero: 'BS-99-000200', projet: 'Lot 3', libelle: 'Cap Horizon - BS-99-000200 - Lot 3' },
  ]);
  const lot2 = resolveProject({ date: '', client: 'CAP HORIZON', project: 'BS-99-000200 [LOT 2 - Assistance Technique] : Cap Horizon', days: 1, task: '' }, sprints);
  assert.equal(lot2.libelle, 'Cap Horizon - BS-99-000200 - Lot 2 - Assistance technique');
  const lot1 = resolveProject({ date: '', client: 'CAP HORIZON', project: 'BS-99-000200 [Lot 1] : Cap Horizon', days: 1, task: '' }, sprints);
  assert.equal(lot1.libelle, 'Cap Horizon - BS-99-000200 - Lot 1');
  const none = resolveProject({ date: '', client: 'CAP HORIZON', project: 'BS-99-000200 [Lot 9] : Cap Horizon', days: 1, task: '' }, sprints);
  assert.equal(none.libelle, '');
  assert.match(none.error, /BS-99-000200 présent 3 fois/);
  assert.match(none.error, /Lot 1, Lot 2 - Assistance technique, Lot 3/);
});

test('resolveProject: falls back to the client when it has exactly one compatible project', () => {
  const r = resolveProject({ date: '', client: 'ATLAS LOGISTIQUE', project: 'BS-99-000012 [TMA]', days: 1, task: '' }, ref);
  assert.equal(r.libelle, 'Atlas Logistique');
});

test('resolveProject: a client whose only project carries another BS number is unknown', () => {
  const r = resolveProject({ date: '', client: 'Cap Horizon', project: 'BS-99-000201 [Lot 2]', days: 1, task: '' }, ref);
  assert.equal(r.libelle, '');
  assert.match(r.error, /Projet inconnu/);
  assert.match(r.error, /BS-99-000201/);
});

test('resolveProject: several projects for the client is ambiguous', () => {
  const r = resolveProject({ date: '', client: 'MERIDIAN SANTE', project: 'BS-99-000300 [Nord]', days: 1, task: '' }, ref);
  assert.equal(r.libelle, '');
  assert.match(r.error, /2 projets/);
  assert.match(r.error, /aucun ne porte le numéro BS-99-000300/);
  const noCode = resolveProject({ date: '', client: 'MERIDIAN SANTE', project: 'Nord', days: 1, task: '' }, ref);
  assert.match(noCode.error, /qui n'a pas de numéro ; précisez/);
  assert.ok(!/le sans/.test(noCode.error));
});

test('resolveProject: an inactive project is unknown even when its number matches', () => {
  const r = resolveProject({ date: '', client: 'Boreal Energie', project: 'BS-99-000101 [Ancien]', days: 1, task: '' }, ref);
  assert.equal(r.libelle, '');
  assert.match(r.error, /Projet inconnu/);
});

test('planImport uses the workbook hours per day and requires a client', () => {
  const p = parsePayload(valid({ rows: [
    { date: '2026-09-01', client: 'ATLAS LOGISTIQUE', project: 'BS-99-000012 [TMA]', days: 0.5, task: '' },
    { date: '2026-09-01', client: '', project: 'BS-99-000086 [x]', days: 1, task: '' },
  ] })).payload as CraPayload;
  const seven = planImport(p, ref, 7);
  assert.ok(seven.problems.some((m) => /0\.5 jour\(s\) = 3\.5 h, .*\(7 h\/jour\)/.test(m)));
  assert.ok(seven.problems.some((m) => /client manquant/.test(m)));
  assert.deepEqual(planImport(p, ref, 8).problems, ['2026-09-01 : client manquant']);
});

test('planImport keeps two identical entries as two rows', () => {
  const row = { date: '2026-09-01', client: 'ATLAS LOGISTIQUE', project: 'BS-99-000012 [TMA]', days: 0.5, task: 'x' };
  const p = parsePayload(valid({ rows: [row, { ...row }] })).payload as CraPayload;
  const plan = planImport(p, ref, 8);
  assert.deepEqual(plan.problems, []);
  assert.equal(plan.rows.length, 2);
});

test('excelSerial and monthOfSerial', () => {
  assert.equal(excelSerial('2026-09-01'), 46266);
  assert.ok(Number.isNaN(excelSerial('2026-02-30')));
  assert.ok(Number.isNaN(excelSerial('01/09/2026')));
  assert.equal(monthOfSerial(46266), '2026-09');
  assert.equal(monthOfSerial(46266.75), '2026-09');
});

test('planImport converts to whole hours, sorts, and lists every problem once', () => {
  const ok = parsePayload(valid()).payload as CraPayload;
  const plan = planImport(ok, ref, 8);
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(plan.rows.map((r) => [r.serial, r.libelle, r.hours, r.task]), [
    [46266, 'Atlas Logistique', 8, ''],
    [46268, 'Northwind Trading - BS-99-000086 - Portail fournisseurs', 4, 'atelier'],
  ]);
  const bad = parsePayload(valid({ rows: [
    { date: '2026-08-31', client: 'ATLAS LOGISTIQUE', project: 'BS-99-000012 [TMA]', days: 1, task: '' },
    { date: '2026-09-02', client: 'ATLAS LOGISTIQUE', project: 'BS-99-000012 [TMA]', days: 0.3, task: '' },
    { date: '2026-09-02', client: 'Nobody', project: 'BS-99-000001 [x]', days: 1, task: '' },
    { date: '2026-09-03', client: 'Nobody', project: 'BS-99-000001 [x]', days: 1, task: '' },
    { date: 'bad', client: 'ATLAS LOGISTIQUE', project: 'BS-99-000012 [TMA]', days: 1, task: '' },
  ] })).payload as CraPayload;
  const refused = planImport(bad, ref, 8);
  assert.equal(refused.problems.filter((p) => /Projet inconnu/.test(p)).length, 1);
  assert.ok(refused.problems.some((p) => /hors du mois 2026-09/.test(p)));
  assert.ok(refused.problems.some((p) => /2\.4 h/.test(p)));
  assert.ok(refused.problems.some((p) => /date invalide/.test(p)));
});

test('columnIndexes / isEntrySheet', () => {
  const h = ['Date', 'Projet', 'Tâche', 'Heures', 'Jours', 'Mois', 'Semaine', 'Commentaire', 'Source'];
  const c = columnIndexes(h);
  assert.deepEqual(c, { date: 0, projet: 1, tache: 2, heures: 3, jours: 4, mois: 5, semaine: 6, commentaire: 7, source: 8 });
  assert.ok(isEntrySheet(h));
  assert.equal(columnIndexes(h.slice(0, 8)).source, -1);
  assert.ok(!isEntrySheet(['Client', 'Numéro', 'Projet', 'Type', 'Actif', 'Libellé']));
});

test('planPlacement reuses marked rows of the month and blank rows, clears leftovers, appends the rest', () => {
  const h = ['Date', 'Projet', 'Tâche', 'Heures', 'Jours', 'Mois', 'Semaine', 'Commentaire', 'Source'];
  const col = columnIndexes(h);
  const body: CellValue[][] = [
    [46235, 'Atlas Logistique', '', 8, '', '', '', '', SOURCE_MARK], // 2026-08-01: other month, kept
    [46266, 'Atlas Logistique', '', 8, '', '', '', '', SOURCE_MARK], // marked, this month
    [46267, 'Atlas Logistique', 'manual', 4, '', '', '', '', ''], // manual, kept
    ['', '', '', '', '', '', '', '', ''], // blank
    [46268, 'Atlas Logistique', '', 8, '', '', '', '', SOURCE_MARK], // marked, this month
    ['', '', 'à faire : relire', '', '', '', '', '', ''], // only a task typed: not blank, kept
    ['', '', '', '', '', '', '', 'note perso', ''], // only a comment typed: not blank, kept
  ];
  const p = planPlacement(body, col, '2026-09', 2);
  assert.deepEqual(p.reuse, [1, 3]);
  assert.deepEqual(p.clear, [4]);
  assert.equal(p.append, 0);
  assert.equal(p.replaced, 2);
  const more = planPlacement(body, col, '2026-09', 5);
  assert.deepEqual(more.reuse, [1, 3, 4]);
  assert.deepEqual(more.clear, []);
  assert.equal(more.append, 2);
});

test('calcFormulas use the real table name', () => {
  const f = calcFormulas('T_Modele6');
  assert.match(f.jours, /^=IF\(T_Modele6\[\[#This Row\],\[Heures\]\]=""/);
  assert.match(f.semaine, /ISOWEEKNUM\(T_Modele6/);
});

test('reports', () => {
  assert.equal(
    formatReport(12, 96, '2026-09', 10, new Date(2026, 8, 9, 14, 3)),
    '✔ 12 ligne(s) importée(s) pour 2026-09 (96 h) · 10 remplacée(s) · le 09/09/2026 14:03'
  );
  assert.equal(formatRefusal(['a', 'b']), '✖ Import refusé (2 problème(s)) : a · b');
});
