/**
 * Cards admin: a web interface for the "Cards Content" spreadsheet.
 * Bound script: open the sheet, Extensions > Apps Script, paste this file and Index.html.
 */

const CONFIG = {
  cardsSheet: 'Sheet1',              // Topic | Body | Source, header in row 1
  formSheet: 'Form Responses 2',     // Google Form intake
  topicsSheet: 'Topics',             // topic names in column A, counts in B
  form: { timestamp: 1, body: 2, source: 3, theme: 4, added: 8 }, // 1-based columns
};

const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

// ---------- entry point ----------

function doGet(e) {
  if (e && e.parameter && e.parameter.format === 'json') {
    return ContentService
      .createTextOutput(JSON.stringify(buildJson_(), null, 2))
      .setMimeType(ContentService.MimeType.JSON);
  }
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Cards')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// ---------- reads ----------

function getData() {
  const cards = readCards_();
  return {
    cards: cards,
    inbox: readInbox_(),
    topics: readTopics_(cards),
    url: ScriptApp.getService().getUrl(),
  };
}

function readCards_() {
  const sh = sheet_(CONFIG.cardsSheet);
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 3).getValues()
    .map((r, i) => ({ row: i + 2, topic: str_(r[0]).trim(), body: str_(r[1]), source: str_(r[2]) }))
    .filter(c => c.topic || c.body || c.source);
}

function readInbox_() {
  const sh = sheet_(CONFIG.formSheet);
  const f = CONFIG.form;
  const last = sh.getLastRow();
  if (last < 2) return [];
  const out = [];
  sh.getRange(2, 1, last - 1, f.added).getValues().forEach((r, i) => {
    const body = str_(r[f.body - 1]);
    if (!body.trim() || str_(r[f.added - 1]).trim()) return;
    const ts = r[f.timestamp - 1];
    out.push({
      row: i + 2,
      timestamp: ts instanceof Date
        ? Utilities.formatDate(ts, Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm')
        : str_(ts),
      body: body,
      source: str_(r[f.source - 1]),
      theme: str_(r[f.theme - 1]).trim(),
    });
  });
  return out;
}

function readTopics_(cards) {
  const set = new Set();
  const sh = ss_().getSheetByName(CONFIG.topicsSheet);
  if (sh && sh.getLastRow() > 0) {
    sh.getRange(1, 1, sh.getLastRow(), 1).getValues().forEach(r => {
      const t = normalizeText_(r[0]);
      if (t) set.add(t);
    });
  }
  cards.forEach(c => { if (c.topic) set.add(c.topic); });
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

function buildJson_() {
  const groups = {};
  readCards_().forEach(c => {
    if (!c.topic || !c.body) return;
    (groups[c.topic] = groups[c.topic] || []).push({ body: c.body, source: c.source });
  });
  return Object.keys(groups).sort((a, b) => a.localeCompare(b))
    .map(t => ({ topic: t, items: groups[t] }));
}

// ---------- card writes ----------

function saveCard(card, original) {
  return withLock_(() => {
    const c = cleanCard_(card);
    if (!c.topic || !c.body) throw new Error('Topic and body are required.');
    const sh = sheet_(CONFIG.cardsSheet);
    if (card.row) {
      assertCard_(sh, card.row, original);
      sh.getRange(card.row, 1, 1, 3).setValues([[c.topic, c.body, c.source]]);
    } else {
      sh.appendRow([c.topic, c.body, c.source]);
    }
    return getData();
  });
}

function deleteCard(row, original) {
  return withLock_(() => {
    const sh = sheet_(CONFIG.cardsSheet);
    assertCard_(sh, row, original);
    sh.deleteRow(row);
    return getData();
  });
}

// ---------- inbox ----------

function approveSubmission(item, card) {
  return withLock_(() => {
    const c = cleanCard_(card);
    if (!c.topic || !c.body) throw new Error('Topic and body are required.');
    const form = sheet_(CONFIG.formSheet);
    assertSubmission_(form, item);
    sheet_(CONFIG.cardsSheet).appendRow([c.topic, c.body, c.source]);
    form.getRange(item.row, CONFIG.form.added).setValue('x');
    return getData();
  });
}

function rejectSubmission(item) {
  return withLock_(() => {
    const form = sheet_(CONFIG.formSheet);
    assertSubmission_(form, item);
    form.getRange(item.row, CONFIG.form.added).setValue('rejected');
    return getData();
  });
}

// ---------- topics ----------

function addTopic(name) {
  return withLock_(() => {
    const t = normalizeText_(name);
    if (!t) throw new Error('Topic name is empty.');
    if (readTopics_(readCards_()).some(x => x.toLowerCase() === t.toLowerCase())) {
      throw new Error('Topic already exists: ' + t);
    }
    const sh = sheet_(CONFIG.topicsSheet);
    const row = sh.getLastRow() + 1;
    sh.getRange(row, 1, 1, 2).setValues([[t, "=COUNTIF('" + CONFIG.cardsSheet + "'!A:A,A" + row + ')']]);
    return getData();
  });
}

/** Rename a topic. If the new name already exists, this merges the two. */
function renameTopic(from, to) {
  return withLock_(() => {
    from = normalizeText_(from);
    to = normalizeText_(to);
    if (!from || !to || from === to) throw new Error('Pick two different topic names.');

    const cardsSh = sheet_(CONFIG.cardsSheet);
    const last = cardsSh.getLastRow();
    if (last >= 2) {
      const range = cardsSh.getRange(2, 1, last - 1, 1);
      const vals = range.getValues();
      let changed = false;
      vals.forEach(r => { if (normalizeText_(r[0]) === from) { r[0] = to; changed = true; } });
      if (changed) range.setValues(vals);
    }

    const tSh = ss_().getSheetByName(CONFIG.topicsSheet);
    if (tSh && tSh.getLastRow() > 0) {
      const names = tSh.getRange(1, 1, tSh.getLastRow(), 1).getValues().map(r => normalizeText_(r[0]));
      const targetExists = names.indexOf(to) !== -1;
      for (let i = names.length - 1; i >= 0; i--) {
        if (names[i] !== from) continue;
        if (targetExists) tSh.deleteRow(i + 1);
        else tSh.getRange(i + 1, 1).setValue(to);
      }
    }
    return getData();
  });
}

// ---------- cleanup ----------

function previewCleanup() {
  const changes = [];
  readCards_().forEach(c => {
    [['topic', 1, normalizeText_], ['body', 2, normalizeText_], ['source', 3, normalizeSource_]]
      .forEach(([field, col, fn]) => {
        const after = fn(c[field]);
        if (after !== c[field]) changes.push({ row: c.row, col: col, field: field, before: c[field], after: after });
      });
  });
  return changes;
}

function applyCleanup(changes) {
  return withLock_(() => {
    const sh = sheet_(CONFIG.cardsSheet);
    let skipped = 0;
    changes.forEach(ch => {
      const cell = sh.getRange(ch.row, ch.col);
      if (str_(cell.getValue()) !== ch.before) { skipped++; return; }
      cell.setValue(ch.after);
    });
    const data = getData();
    data.skipped = skipped;
    return data;
  });
}

// ---------- normalization ----------

function normalizeText_(s) {
  return str_(s)
    .replace(INVISIBLE, '')
    .replace(/\u00A0/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .trim();
}

function normalizeSource_(s) {
  return normalizeText_(s)
    // "Isaiah 26.3" -> "Isaiah 26:3"
    .replace(/^((?:[1-3] )?[A-Z][a-z]+(?: (?:of )?[A-Z][a-z]+)*) (\d+)\.(\d+)/, '$1 $2:$3')
    // "J. I. Packer" -> "J.I. Packer"
    .replace(/\b([A-Z])\. (?=[A-Z]\.)/g, '$1.')
    // "C.S.Lewis" -> "C.S. Lewis"
    .replace(/\b([A-Z]\.)(?=[A-Z][a-z])/g, '$1 ');
}

function cleanCard_(card) {
  return {
    topic: normalizeText_(card.topic),
    body: normalizeText_(card.body),
    source: normalizeSource_(card.source),
  };
}

// ---------- helpers ----------

function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }

function sheet_(name) {
  const s = ss_().getSheetByName(name);
  if (!s) throw new Error('Missing sheet: ' + name);
  return s;
}

function str_(v) { return v == null ? '' : String(v); }

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function assertCard_(sh, row, original) {
  const cur = sh.getRange(row, 1, 1, 3).getValues()[0].map(str_);
  if (cur[0].trim() !== str_(original.topic).trim() || cur[1] !== original.body || cur[2] !== original.source) {
    throw new Error('That row changed since the page loaded. Reload and try again.');
  }
}

function assertSubmission_(sh, item) {
  if (str_(sh.getRange(item.row, CONFIG.form.body).getValue()) !== item.body) {
    throw new Error('That submission changed since the page loaded. Reload and try again.');
  }
}
