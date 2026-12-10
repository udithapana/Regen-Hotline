/**
 * REGEN HOTLINE FOLLOW-UP SYSTEM — Google Apps Script backend
 * ---------------------------------------------------------------
 * Hotline (and anyone who takes a customer call) records a job, assigns it to a
 * department + owner, and the owner / account ME update it until it is closed.
 * Jobs can be handed between departments (Service → Procurement → Service …)
 * with a full history. Alerts: phone notifications (Firebase Cloud Messaging), email, WhatsApp links in
 * the app, and a daily summary for Head of Support / Management.
 * Sales jobs that need a design are sent to the Design Jobs app and its status
 * is shown back on the hotline job.
 *
 * Setup (once):  open this script from the Google Sheet
 *   (Extensions > Apps Script), paste this file, Save, then run setup().
 *   Project Settings > Script properties > add  DJ_SALES_KEY = <Design Jobs SALES key>
 *   and for phone notifications: FCM_CONFIG, FCM_VAPID, FCM_SERVICE_ACCOUNT (see README)
 *   Then Deploy > New deployment > Web app
 *     Execute as: Me    Who has access: Anyone
 *   Copy the /exec URL into the app (index.html, API_URL_DEFAULT).
 *
 * © Regen Renewables (Pvt) Ltd. Confidential — internal use only.
 * Developed by K U S Panagoda.
 */

// ===================== SETTINGS =====================
const CFG = {
  TZ: 'Asia/Colombo',
  APP_URL: 'https://udithapana.github.io/Regen-Hotline/',
  TOKEN_DAYS: 60,               // stay signed in on a phone for 60 days
  DJ_API_DEFAULT: 'https://script.google.com/macros/s/AKfycbxAG405fXcTWJ5P-cpJVWwVbA1C8C74f05_-anyq8G8QyZSKftHdd9VqM8qwAIbqCazog/exec'
};
const BACKEND_VERSION = '1.0';

const SHEET = { jobs: 'Support Register', log: 'Log', customers: 'Customers', staff: 'Staff', lists: 'Lists', settings: 'Settings' };

// [app key, sheet header, type]. The first 36 columns are the original register (A … AJ),
// so the Dashboard tab formulas keep working. System columns follow.
const F = [
  ['ref', 'Ref No.'], ['dateRec', 'Date Received', 'date'], ['timeRec', 'Time Received', 'time'], ['channel', 'Channel'],
  ['receivedBy', 'Received By'], ['customer', 'Customer / Company'], ['contact', 'Contact Person'], ['mobile', 'Mobile', 'phone'],
  ['email', 'Email'], ['site', 'Site / Location'], ['existing', 'Existing Customer?'], ['me', 'Account / ME'],
  ['category', 'Category'], ['priority', 'Priority'], ['desc', 'Request / Problem Description'], ['equipment', 'Equipment / System'],
  ['dept', 'Assigned Department'], ['owner', 'Assigned Owner'], ['assignedAt', 'Date & Time Assigned', 'dt'],
  ['targetBy', 'Target Response By', 'dt'], ['status', 'Status'], ['lastUpdate', 'Last Update Date', 'dt'],
  ['latest', 'Latest Action / Comment'], ['nextAction', 'Next Action'], ['followUp', 'Next Follow-up Date', 'date'],
  ['opp', 'Opportunity?'], ['oppType', 'Opportunity Type'], ['oppMe', 'Opportunity ME'],
  ['oppValue', 'Estimated Opportunity Value (LKR)', 'num'], ['pipelineRef', 'Sales Pipeline Ref'], ['resolution', 'Resolution'],
  ['informed', 'Customer Informed?'], ['closedDate', 'Closed Date', 'dt'], ['closedBy', 'Closed By'],
  ['ageing', 'Ageing (Days)', 'num'], ['flag', 'Overdue Flag'],
  ['djRef', 'Design Job Ref'], ['djStatus', 'Design Status'], ['respondedAt', 'First Response At', 'dt'],
  ['createdAt', 'Created At', 'dt'], ['updatedBy', 'Updated By'], ['alertStage', 'Alert Stage'],
  ['fbRequested', 'Feedback Requested', 'dt'], ['fbAt', 'Feedback Received', 'dt'], ['fbOverall', 'Feedback Overall (1-5)', 'num'],
  ['fbSpeed', 'Feedback Speed (1-5)', 'num'], ['fbComment', 'Feedback Comment'], ['fbFollowRef', 'Feedback Follow-up Ref']
];
const JOB_HEADERS = F.map(f => f[1]);
const FT = {}; F.forEach(f => { FT[f[0]] = f[2] || 'text'; });
const LONG_FIELDS = ['desc', 'latest', 'nextAction', 'resolution', 'fbComment'];

const LOG_HEADERS = ['Time', 'Ref No.', 'By', 'Action', 'Detail'];
const CUST_HEADERS = ['Customer / Company', 'Contact Person', 'Mobile', 'Email', 'Site / Location', 'Account / ME', 'Jobs', 'Last Ref', 'Last Contact'];
const STAFF_HEADERS = ['Name', 'Department', 'Role', 'Email', 'WhatsApp', 'PIN', 'Active'];
const DEVICE_HEADERS = ['Name', 'Token', 'Updated', 'Device'];
const MAX_DEVICES_PER_PERSON = 6;
const SETTINGS_HEADERS = ['Setting', 'Value', 'Notes'];
const LIST_HEADERS = ['Category', 'Priority', 'Status', 'Channel', 'Department', 'Opportunity Type', 'Yes / No', 'ME / Owner'];

const DEFAULT_LISTS = {
  'Category': ['Breakdown', 'Routine Service / Maintenance', 'Solar Sales Inquiry', 'BESS Sales Inquiry', 'Existing Customer Commercial Inquiry', 'Complaint / Escalation', 'Other'],
  'Priority': ['P1 Critical', 'P2 High', 'P3 Normal', 'Low'],
  'Status': ['New', 'Assigned', 'In Progress', 'Site Visit Required', 'Waiting Customer', 'Waiting Parts', 'Quotation Required', 'Quotation Submitted', 'Resolved', 'Closed'],
  'Channel': ['Hotline', 'WhatsApp', 'Direct Phone', 'Email', 'Salesperson', 'Manager', 'Technical / Service', 'Office / Walk-in', 'Other'],
  'Department': ['Engineering', 'Service', 'Sales / Marketing', 'Procurement', 'Design', 'Head of Support', 'Management'],
  'Opportunity Type': ['Solar', 'BESS', 'Solar Expansion', 'Replacement Inverter / Equipment', 'O&M / Service Agreement', 'EV Charging', 'Energy Optimisation', 'Relocation', 'Other'],
  'Yes / No': ['Yes', 'No'],
  'ME / Owner': ['Anjana', 'Kavish', 'Tharushi', 'Harsha', 'Other / To Assign']
};
const DEFAULT_HOURS = { 'P1 Critical': 4, 'P2 High': 24, 'P3 Normal': 72, 'Low': 168 };
const DEFAULT_SETTINGS = [
  ['Response hours: P1 Critical', 4, 'Owner must respond within this many hours of assignment'],
  ['Response hours: P2 High', 24, '1 day'],
  ['Response hours: P3 Normal', 72, '3 days'],
  ['Response hours: Low', 168, '7 days'],
  ['Daily summary hour', 8, 'Hour (0-23, Sri Lanka time) for the morning summary. Not sent on Sundays.'],
  ['App URL', CFG.APP_URL, 'Link used in emails and push alerts'],
  ['Design Jobs API URL', CFG.DJ_API_DEFAULT, 'Web app /exec URL of the Design Jobs backend'],
  ['Design Jobs sender name', 'Hotline', 'Must be in the Design Jobs Team tab with team "Sales". Used when the sales person is not in that list, and for status sync.']
];
const CLOSED = ['Resolved', 'Closed'];
const CAT_CODE = c => c === 'Breakdown' ? 'BRK' : c === 'Routine Service / Maintenance' ? 'SVC'
  : /Sales Inquiry|Commercial Inquiry/.test(c) ? 'SAL' : c === 'Complaint / Escalation' ? 'CMP' : 'OTH';

// ===================== ONE-TIME SETUP =====================
function setup() {
  const ss = SpreadsheetApp.getActive();
  const p = PropertiesService.getScriptProperties();
  p.setProperty('SHEET_ID', ss.getId());
  ss.setSpreadsheetTimeZone(CFG.TZ);
  ensureSheet_(ss, SHEET.jobs, JOB_HEADERS);
  ensureSheet_(ss, SHEET.log, LOG_HEADERS);
  ensureSheet_(ss, SHEET.customers, CUST_HEADERS);
  ensureSheet_(ss, SHEET.staff, STAFF_HEADERS);
  ensureSheet_(ss, 'Devices', DEVICE_HEADERS);
  if (!ss.getSheetByName(SHEET.lists)) {
    const sh = ss.insertSheet(SHEET.lists);
    const rows = Math.max.apply(null, LIST_HEADERS.map(h => DEFAULT_LISTS[h].length));
    const v = [LIST_HEADERS];
    for (let i = 0; i < rows; i++) v.push(LIST_HEADERS.map(h => DEFAULT_LISTS[h][i] || ''));
    sh.getRange(1, 1, v.length, LIST_HEADERS.length).setValues(v);
  }
  if (!ss.getSheetByName(SHEET.settings)) {
    const sh = ss.insertSheet(SHEET.settings);
    sh.getRange(1, 1, 1, 3).setValues([SETTINGS_HEADERS]);
    sh.getRange(2, 1, DEFAULT_SETTINGS.length, 3).setValues(DEFAULT_SETTINGS);
  }
  // Staff: give everyone a PIN if blank
  const st = ss.getSheetByName(SHEET.staff);
  const v = st.getDataRange().getValues();
  const h = v[0].map(x => String(x).trim());
  const cPin = h.indexOf('PIN'), cAct = h.indexOf('Active');
  for (let i = 1; i < v.length; i++) {
    const name = String(v[i][0] || '').trim();
    if (!name) continue;
    if (!String(v[i][cPin]).trim()) st.getRange(i + 1, cPin + 1).setValue("'" + (1000 + Math.floor(Math.random() * 9000)));
    if (!String(v[i][cAct]).trim()) st.getRange(i + 1, cAct + 1).setValue('Yes');
  }
  secret_();
  ScriptApp.getProjectTriggers().forEach(t => { if (t.getHandlerFunction() === 'tick') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(15).create();
  tick();
  showSettings();
}

/** Run any time to see PINs, notification set-up and the Design Jobs link status in the log. */
function showSettings() {
  staffRows_().forEach(s => Logger.log(s.name + ' | ' + s.depts.join(', ') + ' | ' + s.role + ' | PIN ' + s.pin + (s.active ? '' : ' | INACTIVE')));
  const p = PropertiesService.getScriptProperties();
  Logger.log('Design Jobs key set: ' + (p.getProperty('DJ_SALES_KEY') ? 'yes' : 'NO — add DJ_SALES_KEY in Project Settings > Script properties'));
  pushStatus();
  Logger.log('Last Design Jobs sync: ' + (p.getProperty('DJ_LAST_SYNC') || 'never') + (p.getProperty('DJ_SYNC_ERROR') ? ' | error: ' + p.getProperty('DJ_SYNC_ERROR') : ''));
}

/** Sends a test notification + email to every active staff member (phones with notifications on, and inboxes). */
function testAlerts() {
  staffRows_().filter(s => s.active).forEach(s => notify_([s.name], 'Regen Hotline test', 'Alerts are working for ' + s.name, { email: true }));
}

function ensureSheet_(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
    return sh;
  }
  const lastCol = Math.max(sh.getLastColumn(), 1);
  const have = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(x => String(x).trim());
  const missing = headers.filter(x => have.indexOf(x) < 0);
  if (missing.length) sh.getRange(1, (have.join('') ? lastCol : 0) + 1, 1, missing.length).setValues([missing]).setFontWeight('bold');
  return sh;
}

// ===================== WEB API =====================
function doGet() {
  return json_({ ok: true, data: { service: 'Regen Hotline Follow-up', version: BACKEND_VERSION } });
}

function doPost(e) {
  try {
    const b = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const a = b.action;
    if (a === 'names') return json_({ ok: true, data: staffRows_().filter(s => s.active).map(s => s.name) });
    if (a === 'fbGet') return json_({ ok: true, data: feedbackGet_(b.ref, b.t) });                       // customer feedback page (no sign-in)
    if (a === 'fbSave') return json_({ ok: true, data: withLock_(() => feedbackSave_(b.ref, b.t, b.fb || {})) });
    if (a === 'login') return json_({ ok: true, data: login_(b.name, b.pin) });
    const user = auth_(b.token);
    let data;
    switch (a) {
      case 'boot':      data = boot_(user); break;
      case 'jobs':      data = { jobs: readJobs_(), now: new Date().toISOString() }; break;
      case 'create':    data = withLock_(() => createJob_(user, b.job || {})); break;
      case 'update':    data = withLock_(() => updateJob_(user, b.ref, b.changes || {}, b.comment)); break;
      case 'handoff':   data = withLock_(() => handoff_(user, b.ref, b.dept, b.owner, b.note)); break;
      case 'log':       data = readLog_(b.ref); break;
      case 'design':    data = sendToDesign_(user, b.ref, b.design || {}); break;
      case 'changePin': data = withLock_(() => changePin_(user, b.oldPin, b.newPin)); break;
      case 'pushConfig':     data = pushConfig_(user); break;
      case 'pushRegister':   data = withLock_(() => pushRegister_(user, b.token_fcm, b.device)); break;
      case 'pushUnregister': data = withLock_(() => pushUnregister_(user, b.token_fcm)); break;
      case 'pushTest':       data = pushTest_(user); break;
      case 'staffList':      data = staffList_(user); break;
      case 'staffSave':      data = withLock_(() => staffSave_(user, b.member || {})); break;
      case 'staffPin':       data = withLock_(() => staffPin_(user, b.name)); break;
      case 'fbLink':         data = withLock_(() => feedbackLink_(user, b.ref)); break;
      default: throw new Error('Unknown action');
    }
    return json_({ ok: true, data: data });
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try { return fn(); } finally { lock.releaseLock(); }
}

// ===================== HELPERS =====================
function book_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActive();
}
function sh_(name) {
  const s = book_().getSheetByName(name);
  if (!s) throw new Error('Sheet "' + name + '" is missing — run setup()');
  return s;
}
function rnd_(n) { return Utilities.getUuid().replace(/-/g, '').slice(0, n); }
function clean_(s, max) {
  let t = String(s === undefined || s === null ? '' : s).trim().slice(0, max || 300);
  if (/^[=+@]/.test(t)) t = "'" + t;   // never let typed text become a formula
  return t;
}
function digits_(s) { return String(s || '').replace(/\D/g, ''); }
function fmt_(d) { return d ? Utilities.formatDate(new Date(d), CFG.TZ, 'd MMM yyyy, h:mm a') : ''; }
function day_(d) { return Utilities.formatDate(d || new Date(), CFG.TZ, 'yyyy-MM-dd'); }
function esc_(s) { return String(s === undefined || s === null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

function settings_() {
  const out = {};
  const sh = book_().getSheetByName(SHEET.settings);
  if (sh) sh.getDataRange().getValues().slice(1).forEach(r => { if (String(r[0]).trim()) out[String(r[0]).trim()] = r[1]; });
  DEFAULT_SETTINGS.forEach(d => { if (out[d[0]] === undefined || out[d[0]] === '') out[d[0]] = d[1]; });
  return out;
}
function hoursFor_(priority, st) {
  const v = Number((st || settings_())['Response hours: ' + priority]);
  return v > 0 ? v : (DEFAULT_HOURS[priority] || 24);
}
function lists_() {
  const sh = book_().getSheetByName(SHEET.lists);
  const out = {};
  LIST_HEADERS.forEach(h => { out[h] = DEFAULT_LISTS[h].slice(); });
  if (!sh) return out;
  const v = sh.getDataRange().getValues();
  const hdr = v[0].map(x => String(x).trim());
  LIST_HEADERS.forEach(h => {
    const c = hdr.indexOf(h);
    if (c < 0) return;
    const items = [];
    for (let i = 1; i < v.length; i++) { const x = String(v[i][c] || '').trim(); if (x && items.indexOf(x) < 0) items.push(x); }
    if (items.length) out[h] = items;
  });
  return out;
}

// ===================== STAFF / LOGIN =====================
function staffRows_() {
  const sh = book_().getSheetByName(SHEET.staff);
  if (!sh) return [];
  const v = sh.getDataRange().getValues();
  const disp = sh.getDataRange().getDisplayValues();
  const h = v[0].map(x => String(x).trim());
  const c = k => h.indexOf(k);
  const out = [];
  for (let i = 1; i < v.length; i++) {
    const name = String(v[i][0] || '').trim();
    if (!name) continue;
    const roleTxt = String(v[i][c('Role')] || '');
    out.push({
      row: i + 1,
      name: name,
      depts: String(v[i][c('Department')] || '').split(/[,;]| and /i).map(x => normDept_(x)).filter((x, k, a) => x && a.indexOf(x) === k),
      role: /hotline/i.test(roleTxt) ? 'hotline' : /department\s*head|dept\.?\s*head|team\s*lead/i.test(roleTxt) ? 'depthead' : /head|manag|admin/i.test(roleTxt) ? 'head' : 'member',
      roleLabel: roleTxt.trim() || 'Member',
      email: String(v[i][c('Email')] || '').trim(),
      wa: waNumber_(disp[i][c('WhatsApp')]),
      pin: String(disp[i][c('PIN')] || '').trim(),
      active: !/^(no|n|false|0)$/i.test(String(v[i][c('Active')] || 'Yes').trim())
    });
  }
  return out;
}
/** Matches what is typed in the Staff tab to a department name in the Lists tab ("Sales" → "Sales / Marketing",
 *  "Eng" or "Technical" → "Engineering" …). Follows the Lists tab, so a department can be renamed there. */
let DEPT_CACHE_ = null;
function normDept_(x) {
  const raw = String(x || '').trim(), t = raw.toLowerCase();
  if (!t) return '';
  if (/^hot/.test(t)) return 'Hotline';
  if (!DEPT_CACHE_) DEPT_CACHE_ = lists_().Department;
  const L = DEPT_CACHE_;
  const exact = L.find(d => d.toLowerCase() === t);
  if (exact) return exact;
  const groups = [/^(tech|eng)/, /^serv/, /^(sales|market)/, /^(proc|purch)/, /^des/, /^head/, /^manag/];
  for (let i = 0; i < groups.length; i++) {
    if (!groups[i].test(t)) continue;
    const hit = L.find(d => groups[i].test(d.toLowerCase()));
    if (hit) return hit;
  }
  const starts = L.find(d => d.toLowerCase().indexOf(t) === 0 || t.indexOf(d.toLowerCase()) === 0);
  return starts || raw;
}
function waNumber_(s) {
  let d = digits_(s);
  if (!d) return '';
  if (d.length === 9) d = '94' + d;
  else if (d.length === 10 && d[0] === '0') d = '94' + d.slice(1);
  return d;
}
function secret_() {
  const p = PropertiesService.getScriptProperties();
  let s = p.getProperty('TOKEN_SECRET');
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('TOKEN_SECRET', s); }
  return s;
}
function sign_(s) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(String(s), secret_())).replace(/=+$/, '');
}
function makeToken_(s) {
  const payload = Utilities.base64EncodeWebSafe(s.name + '|' + (Date.now() + CFG.TOKEN_DAYS * 864e5) + '|' + sign_('pin:' + s.pin).slice(0, 8)).replace(/=+$/, '');
  return payload + '.' + sign_(payload);
}
function login_(name, pin) {
  const s = staffRows_().find(x => x.active && x.name.toLowerCase() === String(name || '').trim().toLowerCase());
  if (!s) throw new Error('Name not found in the staff list');
  const cache = CacheService.getScriptCache(), k = 'fail_' + s.row;
  const fails = Number(cache.get(k) || 0);
  if (fails >= 8) throw new Error('Too many wrong PINs. Try again in 15 minutes.');
  if (!s.pin || String(pin || '').trim() !== s.pin) { cache.put(k, String(fails + 1), 900); throw new Error('Wrong PIN'); }
  cache.remove(k);
  return { token: makeToken_(s), user: publicUser_(s) };
}
function auth_(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2 || sign_(parts[0]) !== parts[1]) throw new Error('Please sign in again');
  const raw = Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0] + '==='.slice((parts[0].length + 3) % 4))).getDataAsString().split('|');
  if (Number(raw[1]) < Date.now()) throw new Error('Please sign in again');
  const s = staffRows_().find(x => x.active && x.name === raw[0]);
  if (!s || sign_('pin:' + s.pin).slice(0, 8) !== raw[2]) throw new Error('Please sign in again');
  return publicUser_(s);
}
function publicUser_(s) { return { name: s.name, depts: s.depts, role: s.role, roleLabel: s.roleLabel }; }
function changePin_(user, oldPin, newPin) {
  const s = staffRows_().find(x => x.name === user.name);
  if (String(oldPin || '').trim() !== s.pin) throw new Error('Current PIN is wrong');
  if (!/^\d{4,6}$/.test(String(newPin || ''))) throw new Error('New PIN must be 4 to 6 digits');
  const sh = sh_(SHEET.staff);
  const c = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(x => String(x).trim()).indexOf('PIN');
  sh.getRange(s.row, c + 1).setValue("'" + newPin);
  s.pin = String(newPin);
  return { token: makeToken_(s) };
}

// ===================== JOB TABLE =====================
function jobTable_() {
  const sh = sh_(SHEET.jobs);
  const lastCol = sh.getLastColumn(), last = sh.getLastRow();
  const hdr = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(x => String(x).trim());
  if (F.some(f => hdr.indexOf(f[1]) < 0)) { ensureSheet_(book_(), SHEET.jobs, JOB_HEADERS); return jobTable_(); }   // new columns added by an update
  const idx = {};
  F.forEach(f => { idx[f[0]] = hdr.indexOf(f[1]); });
  if (idx.ref < 0) throw new Error('"Ref No." column missing in ' + SHEET.jobs);
  const rng = last > 1 ? sh.getRange(2, 1, last - 1, lastCol) : null;
  return { sh: sh, lastCol: lastCol, idx: idx, rows: rng ? rng.getValues() : [], disp: rng ? rng.getDisplayValues() : [] };
}
function outVal_(v, d, type) {
  if (v === '' || v === null || v === undefined) return '';
  if (type === 'time') return String(d).slice(0, 5);
  if (type === 'phone') return String(d).trim();
  if (v instanceof Date) return type === 'date' ? Utilities.formatDate(v, CFG.TZ, 'yyyy-MM-dd') : v.toISOString();
  if (type === 'num') { const n = Number(String(v).replace(/[^0-9.\-]/g, '')); return isNaN(n) ? '' : n; }
  return String(v).trim();
}
function rowJob_(t, i) {
  const o = { _row: i + 2 };
  F.forEach(f => { const c = t.idx[f[0]]; o[f[0]] = c < 0 ? '' : outVal_(t.rows[i][c], t.disp[i][c], FT[f[0]]); });
  return o;
}
function readJobs_() {
  const t = jobTable_(), out = [];
  for (let i = 0; i < t.rows.length; i++) if (String(t.rows[i][t.idx.ref]).trim()) { const j = rowJob_(t, i); delete j._row; out.push(j); }
  return out;
}
function findJob_(t, ref) {
  for (let i = 0; i < t.rows.length; i++) if (String(t.rows[i][t.idx.ref]).trim() === String(ref).trim()) return rowJob_(t, i);
  throw new Error('Job ' + ref + ' not found');
}
function inVal_(k, v) {
  const type = FT[k];
  if (v === '' || v === null || v === undefined) return '';
  if (type === 'date') {
    if (v instanceof Date) return v;
    return /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? Utilities.parseDate(String(v), CFG.TZ, 'yyyy-MM-dd') : '';
  }
  if (type === 'dt') { const d = v instanceof Date ? v : new Date(v); return isNaN(d.getTime()) ? '' : d; }
  if (type === 'time') { const m = String(v).match(/^(\d{1,2}):(\d{2})/); return m ? "'" + ('0' + m[1]).slice(-2) + ':' + m[2] : ''; }
  if (type === 'phone') return "'" + String(v).replace(/[^\d+ \/,-]/g, '').trim().slice(0, 40);
  if (type === 'num') { const n = Number(String(v).replace(/[^0-9.\-]/g, '')); return isNaN(n) ? '' : n; }
  return clean_(v, LONG_FIELDS.indexOf(k) >= 0 ? 3000 : 300);
}
function writeJob_(t, job) {
  const isNew = !job._row;
  const row = isNew ? new Array(t.lastCol).fill('') : t.sh.getRange(job._row, 1, 1, t.lastCol).getValues()[0];
  F.forEach(f => { const c = t.idx[f[0]]; if (c >= 0) row[c] = inVal_(f[0], job[f[0]]); });
  if (isNew) job._row = Math.max(t.sh.getLastRow(), 1) + 1;
  t.sh.getRange(job._row, 1, 1, t.lastCol).setValues([row]);
}
function nextRef_(t, category, date) {
  let max = 0;
  t.rows.forEach(r => { const m = String(r[t.idx.ref]).match(/-(\d{3,})$/); if (m) max = Math.max(max, Number(m[1])); });
  return 'RR-' + CAT_CODE(category) + '-' + Utilities.formatDate(date, CFG.TZ, 'yyyy') + '-' + String(max + 1).padStart(4, '0');
}
function strip_(job) { const o = Object.assign({}, job); delete o._row; return o; }

// ===================== PERMISSIONS =====================
function canEdit_(user, job) {
  if (user.role === 'hotline' || user.role === 'head') return true;
  if ([job.owner, job.me, job.oppMe, job.receivedBy].some(n => n && n.toLowerCase() === user.name.toLowerCase())) return true;
  return !!job.dept && user.depts.indexOf(job.dept) >= 0;
}
function isResponder_(user, job) {
  return (job.owner && job.owner.toLowerCase() === user.name.toLowerCase()) || (!!job.dept && user.depts.indexOf(job.dept) >= 0);
}

// ===================== BOOT =====================
function boot_(user) {
  const st = settings_();
  const staff = staffRows_().filter(s => s.active).map(s => ({ name: s.name, depts: s.depts, role: s.role, roleLabel: s.roleLabel, wa: s.wa }));
  const hours = {};
  Object.keys(DEFAULT_HOURS).forEach(p => { hours[p] = hoursFor_(p, st); });
  lists_().Priority.forEach(p => { hours[p] = hoursFor_(p, st); });
  return {
    me: user,
    staff: staff, lists: lists_(), hours: hours, jobs: readJobs_(), customers: readCustomers_(),
    design: !!PropertiesService.getScriptProperties().getProperty('DJ_SALES_KEY'),
    now: new Date().toISOString(), version: BACKEND_VERSION
  };
}

// ===================== CREATE =====================
const CREATE_FIELDS = ['dateRec', 'timeRec', 'channel', 'receivedBy', 'customer', 'contact', 'mobile', 'email', 'site', 'existing', 'me',
  'category', 'priority', 'desc', 'equipment', 'latest', 'nextAction', 'followUp', 'opp', 'oppType', 'oppMe', 'oppValue', 'pipelineRef'];

function createJob_(user, j) {
  const L = lists_();
  const job = {};
  CREATE_FIELDS.forEach(k => { if (j[k] !== undefined && j[k] !== null) job[k] = typeof j[k] === 'string' ? j[k].trim() : j[k]; });
  if (!job.customer) throw new Error('Customer / company is required');
  if (!job.mobile && !job.contact && !job.email) throw new Error('Give at least a mobile number or a contact person');
  if (L.Category.indexOf(job.category) < 0) throw new Error('Choose a category');
  if (L.Priority.indexOf(job.priority) < 0) throw new Error('Choose a priority');
  if (!job.desc) throw new Error('Describe the request or problem');
  if (L.Channel.indexOf(job.channel) < 0) job.channel = job.channel || 'Hotline';
  const now = new Date();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(job.dateRec || '')) job.dateRec = day_(now);
  if (!/^\d{1,2}:\d{2}/.test(job.timeRec || '')) job.timeRec = Utilities.formatDate(now, CFG.TZ, 'HH:mm');
  job.receivedBy = job.receivedBy || user.name;
  const t = jobTable_();
  job.ref = nextRef_(t, job.category, Utilities.parseDate(job.dateRec, CFG.TZ, 'yyyy-MM-dd'));
  job.status = 'New';
  job.createdAt = now; job.lastUpdate = now; job.updatedBy = user.name;
  job.flag = 'ON TRACK'; job.ageing = 0;

  let assignee = null;
  if (j.owner) {
    assignee = assignCheck_(L, j.dept, j.owner);
    job.dept = assignee.dept; job.owner = assignee.name;
    job.assignedAt = now; job.targetBy = new Date(now.getTime() + hoursFor_(job.priority) * 36e5);
    job.status = 'Assigned';
  }
  writeJob_(t, job);
  upsertCustomer_(job);
  log_(job.ref, user.name, 'Created', [job.category, job.priority, job.channel, job.customer].join(' · '));
  if (assignee) {
    log_(job.ref, user.name, 'Assigned', job.owner + ' (' + job.dept + ') · respond by ' + fmt_(job.targetBy));
    alertAssigned_(job, user, '');
  }
  return { job: strip_(job), wa: assignee ? waAssign_(job, assignee, '') : null };
}

function assignCheck_(L, dept, owner) {
  const s = staffRows_().find(x => x.active && x.name.toLowerCase() === String(owner || '').trim().toLowerCase());
  if (!s) throw new Error('Owner "' + owner + '" is not in the staff list');
  let d = String(dept || '').trim() || s.depts.filter(x => x !== 'Hotline')[0] || '';
  if (L.Department.indexOf(d) < 0) throw new Error('Choose a department');
  return { name: s.name, dept: d, wa: s.wa };
}

function waAssign_(job, s, note) {
  if (!s.wa) return null;
  const text = '*New job assigned: ' + job.ref + '* (' + job.priority + ')\n' +
    job.customer + (job.site ? ', ' + job.site : '') + '\n' +
    (job.contact ? 'Contact: ' + job.contact + ' ' : '') + (job.mobile || '') + '\n' +
    job.category + ': ' + job.desc + '\n' +
    (note ? 'Note: ' + note + '\n' : '') +
    'Respond by ' + fmt_(job.targetBy) + '\n' + appUrl_() + '#' + job.ref;
  return { name: s.name, number: s.wa, text: text };
}
function appUrl_() { return String(settings_()['App URL'] || CFG.APP_URL); }

function alertAssigned_(job, by, note) {
  if (job.owner === by.name) return;
  const title = (job.priority === 'P1 Critical' ? '🚨 P1 CRITICAL — ' : 'New job — ') + job.ref;
  const body = job.customer + (job.site ? ', ' + job.site : '') + '\n' + job.category + ': ' + job.desc +
    (note ? '\nNote: ' + note : '') + '\nRespond by ' + fmt_(job.targetBy) + ' · from ' + by.name;
  notify_([job.owner], title, body, { ref: job.ref, email: true, cc: by.name, prio: job.priority === 'P1 Critical' ? 5 : 4, job: job });
}

// ===================== UPDATE =====================
const EDIT_FIELDS = ['status', 'latest', 'nextAction', 'followUp', 'opp', 'oppType', 'oppMe', 'oppValue', 'pipelineRef', 'resolution', 'informed',
  'equipment', 'customer', 'contact', 'mobile', 'email', 'site', 'existing', 'me', 'category', 'priority', 'desc', 'channel'];
const LABEL = {};
F.forEach(f => { LABEL[f[0]] = f[1]; });

function updateJob_(user, ref, ch, comment) {
  const t = jobTable_();
  const job = findJob_(t, ref);
  const before = Object.assign({}, job);
  comment = clean_(comment, 3000);
  const editable = canEdit_(user, job);
  const keys = Object.keys(ch).filter(k => EDIT_FIELDS.indexOf(k) >= 0);
  const L = lists_();
  const changed = [];
  keys.forEach(k => {
    let nv = ch[k] === null || ch[k] === undefined ? '' : (typeof ch[k] === 'string' ? ch[k].trim() : ch[k]);
    if (FT[k] === 'num' && nv !== '') nv = Number(String(nv).replace(/[^0-9.\-]/g, '')) || 0;
    if (String(nv) !== String(job[k] === undefined ? '' : job[k])) { changed.push(k); job[k] = nv; }
  });
  if (!editable && changed.length) throw new Error('Only the owner, account ME, their department, Hotline or Head of Support can change this job. You can add a comment.');
  if (!changed.length && !comment) throw new Error('Nothing to save');
  if (changed.indexOf('status') >= 0 && L.Status.indexOf(job.status) < 0) throw new Error('Unknown status');
  if (changed.indexOf('priority') >= 0 && L.Priority.indexOf(job.priority) < 0) throw new Error('Unknown priority');
  if (changed.indexOf('category') >= 0 && L.Category.indexOf(job.category) < 0) throw new Error('Unknown category');

  const now = new Date();
  const wasClosed = CLOSED.indexOf(before.status) >= 0, isClosed = CLOSED.indexOf(job.status) >= 0;
  if (isClosed && !wasClosed) {
    if (!job.resolution) throw new Error('Enter the resolution before marking ' + job.status);
    if (!job.informed) throw new Error('Select "Customer informed?" before marking ' + job.status);
    job.closedDate = now; job.closedBy = user.name;
  }
  if (!isClosed && wasClosed) { job.closedDate = ''; job.closedBy = ''; }
  // first response by the owner / their department stops the response clock
  if (!job.respondedAt && job.assignedAt && isResponder_(user, job)) {
    job.respondedAt = now;
    if (changed.indexOf('status') < 0 && (job.status === 'New' || job.status === 'Assigned')) { job.status = 'In Progress'; changed.push('status'); }
  }
  if (changed.indexOf('priority') >= 0 && job.assignedAt && !job.respondedAt)
    job.targetBy = new Date(new Date(job.assignedAt).getTime() + hoursFor_(job.priority) * 36e5);
  if (comment && changed.indexOf('latest') < 0) job.latest = comment;
  job.lastUpdate = now; job.updatedBy = user.name;
  if (isClosed) job.flag = '';
  const askFeedback = isClosed && !wasClosed && !job.fbRequested && !job.fbAt;   // job just completed: ask the customer to rate it
  if (askFeedback) job.fbRequested = now;
  writeJob_(t, job);
  if (changed.some(k => ['customer', 'contact', 'mobile', 'email', 'site', 'me'].indexOf(k) >= 0)) upsertCustomer_(job, true);
  const fb = askFeedback ? feedbackSend_(job, user) : null;

  const show = k => FT[k] === 'dt' ? fmt_(job[k]) : String(job[k] === '' ? '—' : job[k]);
  const detail = changed.filter(k => k !== 'latest' || !comment).map(k => LABEL[k] + ': ' + (before[k] === '' || before[k] === undefined ? '—' : (FT[k] === 'dt' ? fmt_(before[k]) : before[k])) + ' → ' + show(k)).join('; ');
  if (detail) log_(ref, user.name, changed.indexOf('status') >= 0 ? 'Status ' + job.status : 'Updated', detail);
  if (comment) log_(ref, user.name, 'Comment', comment);

  // tell the people on the job (not the person who made the change)
  if (changed.indexOf('status') >= 0 || comment) {
    const who = [job.owner, job.me, job.oppMe, job.receivedBy].concat(isClosed ? hotlineNames_() : []);
    const title = job.ref + ' — ' + job.status + ' (' + user.name + ')';
    const body = job.customer + '\n' + (comment || job.latest || '') + (job.nextAction ? '\nNext: ' + job.nextAction : '');
    notify_(who.filter(n => n && n !== user.name), title, body, { ref: ref, prio: 3 });
  }
  return { job: strip_(job), fb: fb };
}

// ===================== HAND-OFF / ASSIGN =====================
function handoff_(user, ref, dept, owner, note) {
  const t = jobTable_();
  const job = findJob_(t, ref);
  if (!canEdit_(user, job)) throw new Error('Only the owner, account ME, their department, Hotline or Head of Support can assign this job');
  if (CLOSED.indexOf(job.status) >= 0) throw new Error('Re-open the job before assigning it');
  const s = assignCheck_(lists_(), dept, owner);
  note = clean_(note, 1000);
  const prev = job.owner ? job.owner + ' (' + job.dept + ')' : '';
  if (prev && s.name === job.owner && s.dept === job.dept) throw new Error('Already with ' + prev);
  const now = new Date();
  job.dept = s.dept; job.owner = s.name;
  job.assignedAt = now; job.targetBy = new Date(now.getTime() + hoursFor_(job.priority) * 36e5);
  job.respondedAt = ''; job.alertStage = ''; job.flag = 'ON TRACK';
  if (job.status === 'New') job.status = 'Assigned';
  job.latest = (prev ? 'Handed to ' : 'Assigned to ') + s.name + ' (' + s.dept + ')' + (note ? ': ' + note : '');
  job.lastUpdate = now; job.updatedBy = user.name;
  writeJob_(t, job);
  log_(ref, user.name, prev ? 'Handed off' : 'Assigned', (prev ? prev + ' → ' : '') + s.name + ' (' + s.dept + ')' + (note ? ' · ' + note : '') + ' · respond by ' + fmt_(job.targetBy));
  alertAssigned_(job, user, note);
  return { job: strip_(job), wa: waAssign_(job, s, note) };
}

// ===================== LOG =====================
function log_(ref, by, action, detail) {
  sh_(SHEET.log).appendRow([new Date(), ref, by, action, clean_(detail, 3000)]);
}
function readLog_(ref) {
  const v = sh_(SHEET.log).getDataRange().getValues();
  const out = [];
  for (let i = 1; i < v.length; i++) {
    if (String(v[i][1]) === String(ref)) out.push({ time: v[i][0] instanceof Date ? v[i][0].toISOString() : v[i][0], by: v[i][2], action: v[i][3], detail: v[i][4] });
  }
  return out;
}

// ===================== CUSTOMERS =====================
function custKey_(mobile, name) {
  const d = digits_(mobile);
  return d.length >= 9 ? 'm' + d.slice(-9) : 'n' + String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}
function readCustomers_() {
  const sh = book_().getSheetByName(SHEET.customers);
  if (!sh || sh.getLastRow() < 2) return [];
  const v = sh.getRange(2, 1, sh.getLastRow() - 1, CUST_HEADERS.length).getValues();
  const d = sh.getRange(2, 1, sh.getLastRow() - 1, CUST_HEADERS.length).getDisplayValues();
  return v.filter(r => String(r[0]).trim()).map((r, i) => ({
    customer: String(r[0]).trim(), contact: String(r[1]).trim(), mobile: String(d[i][2]).trim(), email: String(r[3]).trim(),
    site: String(r[4]).trim(), me: String(r[5]).trim(), jobs: Number(r[6]) || 0, lastRef: String(r[7]).trim(),
    last: r[8] instanceof Date ? r[8].toISOString() : String(r[8] || '')
  }));
}
function upsertCustomer_(job, isEdit) {
  const sh = sh_(SHEET.customers);
  const key = custKey_(job.mobile, job.customer);
  const n = Math.max(sh.getLastRow() - 1, 0);
  const v = n ? sh.getRange(2, 1, n, CUST_HEADERS.length).getValues() : [];
  const d = n ? sh.getRange(2, 1, n, CUST_HEADERS.length).getDisplayValues() : [];
  let at = -1;
  for (let i = 0; i < v.length; i++) if (custKey_(d[i][2], v[i][0]) === key) { at = i; break; }
  const pick = (a, b) => (a !== undefined && String(a).trim() !== '') ? a : b;
  if (at < 0) {
    sh.getRange(n + 2, 1, 1, CUST_HEADERS.length).setValues([[clean_(job.customer, 200), clean_(job.contact, 120), job.mobile ? "'" + job.mobile : '',
      clean_(job.email, 120), clean_(job.site, 200), clean_(job.me, 60), 1, job.ref, new Date()]]);
    return;
  }
  const r = v[at];
  sh.getRange(at + 2, 1, 1, CUST_HEADERS.length).setValues([[clean_(pick(job.customer, r[0]), 200), clean_(pick(job.contact, r[1]), 120),
    "'" + pick(job.mobile, d[at][2]), clean_(pick(job.email, r[3]), 120), clean_(pick(job.site, r[4]), 200), clean_(pick(job.me, r[5]), 60),
    (Number(r[6]) || 0) + (isEdit ? 0 : 1), isEdit ? r[7] : job.ref, new Date()]]);
}

// ===================== NOTIFICATIONS =====================
function hotlineNames_() { return staffRows_().filter(s => s.active && s.role === 'hotline').map(s => s.name); }
function headNames_() { return staffRows_().filter(s => s.active && s.role === 'head').map(s => s.name); }

/** Phone notification (Firebase) to each name's phones; email too when o.email. o = {ref, prio, email, job, tag} */
function notify_(names, title, body, o) {
  o = o || {};
  const staff = staffRows_().filter(x => x.active);
  const want = {};
  names.forEach(n => { const s = staff.find(x => x.name.toLowerCase() === String(n || '').trim().toLowerCase()); if (s) want[s.name.toLowerCase()] = s; });
  const people = Object.keys(want).map(k => want[k]);
  if (!people.length) return 0;
  let sent = 0;
  try {
    if (pushReady_()) {
      const devs = deviceRows_().filter(d => want[d.name.toLowerCase()]);
      if (devs.length) sent = fcmSend_(devs, { title: title, body: body, ref: o.ref || '', prio: o.prio || 3, tag: o.tag || o.ref || '' });
    }
  } catch (e) { console.warn('app notification failed: ' + e); }
  if (o.email) {
    const link = appUrl_() + (o.ref ? '#' + o.ref : '');
    // CC: the person who assigned the job (if they have an email and are not the receiver)
    const ccS = o.cc ? staff.find(x => x.name.toLowerCase() === String(o.cc).toLowerCase()) : null;
    people.forEach(s => {
      if (!s.email) return;
      const cc = ccS && ccS.email && ccS.email.toLowerCase() !== s.email.toLowerCase() ? ccS.email : '';
      email_(s.email, title, body, link, o.job, cc);
    });
  }
  return sent;
}
function email_(to, subject, body, link, job, cc) {
  try {
    let rows = '';
    if (job) {
      [['Ref No.', job.ref], ['Customer', job.customer], ['Contact', [job.contact, job.mobile].filter(Boolean).join(' · ')], ['Site', job.site],
       ['Category', job.category], ['Priority', job.priority], ['Request', job.desc], ['Respond by', fmt_(job.targetBy)]]
        .forEach(r => { if (r[1]) rows += '<tr><td style="padding:4px 10px 4px 0;color:#667085;vertical-align:top">' + r[0] + '</td><td style="padding:4px 0">' + esc_(r[1]) + '</td></tr>'; });
    }
    const html = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#101828">' +
      '<p>' + esc_(body).replace(/\n/g, '<br>') + '</p>' + (rows ? '<table style="border-collapse:collapse;font-size:14px">' + rows + '</table>' : '') +
      '<p><a href="' + link + '" style="background:#039949;color:#fff;padding:9px 16px;border-radius:6px;text-decoration:none;display:inline-block">Open in Regen Hotline</a></p>' +
      '<p style="color:#98a2b3;font-size:11px">© Regen Renewables (Pvt) Ltd. Confidential — this message and its contents are intended for internal use only.</p></div>';
    const m = { to: to, subject: subject, body: body + '\n\n' + link, htmlBody: html, name: 'Regen Hotline' };
    if (cc) m.cc = cc;
    MailApp.sendEmail(m);
  } catch (e) { console.warn('email failed: ' + e); }
}

// ===================== EVERY 15 MINUTES =====================
function tick() {
  withLock_(refreshFlags_);
  try { syncDesign_(); } catch (e) { PropertiesService.getScriptProperties().setProperty('DJ_SYNC_ERROR', String(e.message || e)); }
  try { maybeDailySummary_(); } catch (e) { console.warn('summary failed: ' + e); }
}

function flagFor_(job, now) {
  if (CLOSED.indexOf(job.status) >= 0) return '';
  if (job.targetBy && !job.respondedAt && now > new Date(job.targetBy).getTime()) return 'OVERDUE';
  if (job.followUp && day_(new Date(now)) > job.followUp) return 'FOLLOW-UP DUE';
  return 'ON TRACK';
}
function ageingFor_(job, now) {
  const start = job.dateRec ? Utilities.parseDate(job.dateRec, CFG.TZ, 'yyyy-MM-dd').getTime() : (job.createdAt ? new Date(job.createdAt).getTime() : now);
  const end = job.closedDate ? new Date(job.closedDate).getTime() : now;
  return Math.max(0, Math.floor((end - start) / 864e5));
}

function refreshFlags_() {
  const t = jobTable_();
  if (!t.rows.length) return;
  const now = Date.now();
  const heads = headNames_(), hot = hotlineNames_();
  const staffNow = staffRows_(), deptHeads = d => staffNow.filter(x => x.active && x.role === 'depthead' && x.depts.indexOf(d) >= 0).map(x => x.name);
  const cols = ['ageing', 'flag', 'alertStage'].map(k => t.idx[k]);
  if (cols.some(c => c < 0)) return;
  const vals = cols.map(c => t.rows.map(r => [r[c]]));
  let dirty = false;
  for (let i = 0; i < t.rows.length; i++) {
    if (!String(t.rows[i][t.idx.ref]).trim()) continue;
    const job = rowJob_(t, i);
    const flag = flagFor_(job, now), age = ageingFor_(job, now);
    const stages = String(job.alertStage || '').split('|').filter(Boolean);
    const has = s => stages.indexOf(s) >= 0;
    if (flag === 'OVERDUE' && !has('OD')) {
      stages.push('OD');
      const who = [job.owner].concat(hot).concat(job.priority === 'P1 Critical' ? heads : []).concat(deptHeads(job.dept));
      notify_(who, '⏰ OVERDUE — ' + job.ref + ' (' + job.priority + ')',
        job.customer + '\nNo response from ' + job.owner + ' (' + job.dept + ') since ' + fmt_(job.assignedAt) + '\n' + job.desc,
        { ref: job.ref, prio: 5, email: true, job: job });
    } else if (flag !== 'OVERDUE' && job.targetBy && !job.respondedAt && CLOSED.indexOf(job.status) < 0 && !has('W')) {
      const total = new Date(job.targetBy).getTime() - new Date(job.assignedAt || job.targetBy).getTime();
      const left = new Date(job.targetBy).getTime() - now;
      if (total > 0 && left > 0 && left <= total * 0.25) {
        stages.push('W');
        notify_([job.owner], 'Respond soon — ' + job.ref, job.customer + '\nResponse due ' + fmt_(job.targetBy), { ref: job.ref, prio: 4 });
      }
    }
    const st = stages.join('|');
    if (String(vals[0][i][0]) !== String(age)) { vals[0][i][0] = age; dirty = true; }
    if (String(vals[1][i][0]) !== flag) { vals[1][i][0] = flag; dirty = true; }
    if (String(vals[2][i][0]) !== st) { vals[2][i][0] = st; dirty = true; }
  }
  if (dirty) cols.forEach((c, k) => t.sh.getRange(2, c + 1, t.rows.length, 1).setValues(vals[k]));
}

// ===================== DAILY SUMMARY =====================
function maybeDailySummary_() {
  const st = settings_();
  const now = new Date();
  const hour = Number(Utilities.formatDate(now, CFG.TZ, 'H'));
  const dow = Utilities.formatDate(now, CFG.TZ, 'u'); // 7 = Sunday
  const p = PropertiesService.getScriptProperties();
  if (dow === '7' || hour < Number(st['Daily summary hour'] || 8) || p.getProperty('SUMMARY_DAY') === day_(now)) return;
  p.setProperty('SUMMARY_DAY', day_(now));
  dailySummary();
}

/** Morning summary: email + push to Head of Support / Management and Hotline; push to each owner with open jobs. */
function dailySummary() {
  const jobs = readJobs_();
  const today = day_();
  const open = jobs.filter(j => CLOSED.indexOf(j.status) < 0);
  const over = open.filter(j => j.flag === 'OVERDUE');
  const fu = open.filter(j => j.followUp && j.followUp <= today);
  const p1 = open.filter(j => j.priority === 'P1 Critical');
  const cmp = open.filter(j => j.category === 'Complaint / Escalation');
  const unassigned = open.filter(j => !j.owner);
  const oppVal = open.filter(j => j.opp === 'Yes').reduce((a, j) => a + (Number(j.oppValue) || 0), 0);
  const line = j => esc_(j.ref) + ' · ' + esc_(j.customer) + ' · ' + esc_(j.owner || 'unassigned') + ' · ' + esc_(j.status);
  const block = (title, list) => list.length ? '<h3 style="margin:16px 0 6px;font-size:15px">' + title + ' (' + list.length + ')</h3><ul style="margin:0;padding-left:18px">' +
    list.slice(0, 40).map(j => '<li>' + line(j) + '</li>').join('') + '</ul>' : '';
  const html = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#101828">' +
    '<h2 style="margin:0 0 8px">Regen Hotline — ' + Utilities.formatDate(new Date(), CFG.TZ, 'EEE d MMM yyyy') + '</h2>' +
    '<p>Open jobs: <b>' + open.length + '</b> · P1 Critical open: <b>' + p1.length + '</b> · Overdue: <b style="color:#d92d20">' + over.length + '</b> · Follow-ups due: <b>' + fu.length + '</b> · Open complaints: <b>' + cmp.length + '</b> · Unassigned: <b>' + unassigned.length + '</b><br>' +
    'Open opportunity value: <b>LKR ' + oppVal.toLocaleString('en-US') + '</b></p>' +
    block('Overdue — no response', over) + block('P1 Critical open', p1) + block('Follow-ups due', fu) + block('Open complaints / escalations', cmp) + block('Not assigned yet', unassigned) +
    '<p><a href="' + appUrl_() + '">Open Regen Hotline</a></p>' +
    '<p style="color:#98a2b3;font-size:11px">© Regen Renewables (Pvt) Ltd. Confidential — internal use only.</p></div>';
  const subject = 'Regen Hotline daily summary — ' + over.length + ' overdue, ' + open.length + ' open';
  const staff = staffRows_().filter(s => s.active);
  staff.filter(s => s.role === 'head' || s.role === 'hotline').forEach(s => {
    if (s.email) { try { MailApp.sendEmail({ to: s.email, subject: subject, htmlBody: html, body: subject, name: 'Regen Hotline' }); } catch (e) { console.warn(e); } }
    notify_([s.name], '☀ Hotline summary', open.length + ' open · ' + over.length + ' overdue · ' + fu.length + ' follow-ups due · ' + p1.length + ' P1', { prio: 3, tag: 'summary' });
  });
  staff.forEach(s => {
    const mine = open.filter(j => j.owner === s.name);
    if (!mine.length) return;
    const o = mine.filter(j => j.flag === 'OVERDUE').length, f = mine.filter(j => j.followUp && j.followUp <= today).length;
    notify_([s.name], 'Good morning ' + s.name, 'You have ' + mine.length + ' open job' + (mine.length === 1 ? '' : 's') + (o ? ', ' + o + ' overdue' : '') + (f ? ', ' + f + ' follow-up' + (f === 1 ? '' : 's') + ' due' : ''), { prio: o ? 4 : 3, tag: 'morning' });
  });
}

// ===================== DESIGN JOBS LINK =====================
function djCall_(body) {
  const url = String(settings_()['Design Jobs API URL'] || CFG.DJ_API_DEFAULT);
  const res = UrlFetchApp.fetch(url, { method: 'post', contentType: 'text/plain;charset=utf-8', payload: JSON.stringify(body), muteHttpExceptions: true, followRedirects: true });
  let j;
  try { j = JSON.parse(res.getContentText()); } catch (e) { throw new Error('Design Jobs did not answer (HTTP ' + res.getResponseCode() + ')'); }
  if (!j.ok) throw new Error('Design Jobs: ' + j.error);
  return j.data;
}

function sendToDesign_(user, ref, d) {
  const key = PropertiesService.getScriptProperties().getProperty('DJ_SALES_KEY');
  if (!key) throw new Error('The Design Jobs link is not set up yet (DJ_SALES_KEY script property)');
  const job = findJob_(jobTable_(), ref);
  if (!canEdit_(user, job)) throw new Error('Only the people on this job can send it to Design');
  if (job.djRef) throw new Error('Already sent to Design Jobs as ' + job.djRef);
  const team = djCall_({ action: 'team' }) || [];
  const fallback = String(settings_()['Design Jobs sender name'] || 'Hotline');
  const isSales = n => team.some(m => String(m.name).toLowerCase() === String(n).toLowerCase() && /^sales$/i.test(m.team));
  const asName = isSales(user.name) ? user.name : fallback;
  if (!isSales(asName)) throw new Error('Add "' + fallback + '" to the Team tab of Design Jobs with team "Sales" first');
  const notes = 'From Hotline job ' + job.ref + ' (' + job.category + ')' + (asName !== user.name ? ', sent by ' + user.name : '') + '\n' +
    job.desc + '\nContact: ' + [job.contact, job.mobile, job.email].filter(Boolean).join(' · ') + (d.notes ? '\n' + d.notes : '');
  const created = djCall_({
    action: 'create', auth: { name: asName, key: key },
    request: { Client: job.customer, Location: job.site, SystemKW: String(d.systemKW || ''), ProjectType: d.projectType || '',
      Deliverables: (d.deliverables || []).join(', '), Priority: d.priority || 'Normal', Deadline: d.deadline, SalesNotes: notes, UrgentReason: d.urgentReason || '' }
  });
  return withLock_(() => {
    const t = jobTable_();
    const j2 = findJob_(t, ref);
    j2.djRef = created.ID; j2.djStatus = created.Status || 'New';
    if (!j2.respondedAt && j2.assignedAt && isResponder_(user, j2)) {   // sending to Design counts as the owner's response
      j2.respondedAt = new Date();
      if (j2.status === 'New' || j2.status === 'Assigned') j2.status = 'In Progress';
    }
    j2.latest = 'Design request ' + created.ID + ' sent to Design Jobs (due ' + fmt_(created.Deadline) + ')';
    j2.lastUpdate = new Date(); j2.updatedBy = user.name;
    writeJob_(t, j2);
    log_(ref, user.name, 'Sent to Design', created.ID + ' · ' + (d.priority || 'Normal') + ' · due ' + fmt_(created.Deadline) + ' · ' + (d.deliverables || []).join(', '));
    return { job: strip_(j2) };
  });
}

function syncDesign_() {
  const p = PropertiesService.getScriptProperties();
  const key = p.getProperty('DJ_SALES_KEY');
  if (!key) return;
  const jobs = readJobs_().filter(j => j.djRef && ['Completed', 'Cancelled'].indexOf(j.djStatus) < 0);
  if (!jobs.length) return;
  const data = djCall_({ action: 'list', auth: { name: String(settings_()['Design Jobs sender name'] || 'Hotline'), key: key } });
  const byId = {};
  (data.requests || []).forEach(r => { byId[r.ID] = r; });
  withLock_(() => {
    const t = jobTable_();
    jobs.forEach(j => {
      const r = byId[j.djRef];
      if (!r || r.Status === j.djStatus) return;
      const job = findJob_(t, j.ref);
      job.djStatus = r.Status;
      writeJob_(t, job);
      log_(job.ref, 'Design Jobs', 'Design ' + r.Status, j.djRef + ': ' + (j.djStatus || '—') + ' → ' + r.Status + (r.AssignedTo ? ' · designer ' + r.AssignedTo : ''));
      notify_([job.owner, job.me, job.oppMe], 'Design ' + r.Status + ' — ' + job.ref, job.customer + '\n' + j.djRef + ' is now ' + r.Status + (r.AssignedTo ? ' (' + r.AssignedTo + ')' : ''),
        { ref: job.ref, prio: r.Status === 'Completed' ? 4 : 3, email: r.Status === 'Completed', job: job });
    });
  });
  p.setProperty('DJ_LAST_SYNC', new Date().toISOString());
  p.deleteProperty('DJ_SYNC_ERROR');
}

// ===================== PHONE NOTIFICATIONS (Firebase Cloud Messaging) =====================
// Script properties (Project Settings > Script properties):
//   FCM_CONFIG           firebaseConfig of the "Regen Hotline" Web app in Firebase (NOT the Design Jobs Web app)
//   FCM_VAPID            Cloud Messaging > Web Push certificates > Key pair (same key as Design Jobs is fine)
//   FCM_SERVICE_ACCOUNT  the whole JSON from Service accounts > Generate new private key (same file as Design Jobs is fine)
function pushReady_() {
  const p = PropertiesService.getScriptProperties();
  return !!(p.getProperty('FCM_CONFIG') && p.getProperty('FCM_VAPID') && p.getProperty('FCM_SERVICE_ACCOUNT'));
}
function fcmWebConfig_() {
  const raw = String(PropertiesService.getScriptProperties().getProperty('FCM_CONFIG') || '');
  let o = {};
  try { o = JSON.parse(raw); } catch (e) { raw.replace(/(\w+)\s*:\s*["']([^"']+)["']/g, (m, k, v) => { o[k] = v; return m; }); }
  return { apiKey: o.apiKey, authDomain: o.authDomain, projectId: o.projectId, messagingSenderId: o.messagingSenderId, appId: o.appId };
}
function deviceSheet_() {
  const ss = book_();
  return ss.getSheetByName('Devices') || ensureSheet_(ss, 'Devices', DEVICE_HEADERS);
}
function deviceRows_() {
  const sh = book_().getSheetByName('Devices');
  if (!sh) return [];
  const v = sh.getDataRange().getValues(), out = [];
  for (let i = 1; i < v.length; i++) if (v[i][1]) out.push({ row: i + 1, name: String(v[i][0] || '').trim(), token: String(v[i][1]), updated: v[i][2], device: String(v[i][3] || '') });
  return out;
}
function pushConfig_(user) {
  const ready = pushReady_();
  return { ready: ready, config: ready ? fcmWebConfig_() : null,
    vapid: ready ? String(PropertiesService.getScriptProperties().getProperty('FCM_VAPID')).trim() : null,
    devices: deviceRows_().filter(d => d.name.toLowerCase() === user.name.toLowerCase()).length };
}
function pushRegister_(user, token, device) {
  token = String(token || '').trim();
  if (token.length < 20 || token.length > 4096) throw new Error('Invalid notification token');
  const sh = deviceSheet_(), rows = deviceRows_(), now = new Date(), dev = clean_(device, 120);
  const hit = rows.find(d => d.token === token);
  if (hit) sh.getRange(hit.row, 1, 1, 4).setValues([[user.name, token, now, dev]]);
  else sh.appendRow([user.name, token, now, dev]);
  // keep only the newest few phones per person
  const mine = deviceRows_().filter(d => d.name.toLowerCase() === user.name.toLowerCase())
    .sort((a, b) => new Date(b.updated) - new Date(a.updated));
  mine.slice(MAX_DEVICES_PER_PERSON).map(d => d.row).sort((a, b) => b - a).forEach(r => sh.deleteRow(r));
  return pushConfig_(user);
}
function pushUnregister_(user, token) {
  removeTokens_([String(token || '')]);
  return pushConfig_(user);
}
function pushTest_(user) {
  if (!pushReady_()) throw new Error('Notifications are not set up on the server yet');
  const sent = notify_([user.name], 'Test notification ✅', 'Regen Hotline notifications are working on this phone.', { prio: 4, tag: 'test' });
  if (!sent) throw new Error('No phone received it — turn notifications on again on this phone');
  return { sent: sent };
}
function removeTokens_(tokens) {
  const sh = book_().getSheetByName('Devices');
  if (!sh || !tokens.length) return;
  deviceRows_().filter(d => tokens.indexOf(d.token) >= 0).map(d => d.row).sort((a, b) => b - a).forEach(r => sh.deleteRow(r));
}
/** Sends one data message per phone. Never throws to callers of notify_; returns how many phones accepted it. */
function fcmSend_(devs, d) {
  const sa = JSON.parse(PropertiesService.getScriptProperties().getProperty('FCM_SERVICE_ACCOUNT'));
  const at = fcmAccessToken_(sa);
  const url = 'https://fcm.googleapis.com/v1/projects/' + sa.project_id + '/messages:send';
  const data = { title: String(d.title).slice(0, 140), body: String(d.body).slice(0, 600), url: appUrl_() + (d.ref ? '#' + d.ref : ''),
    tag: String(d.tag || ''), prio: String(d.prio || 3), ref: String(d.ref || '') };
  const res = UrlFetchApp.fetchAll(devs.map(dev => ({
    url: url, method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + at },
    payload: JSON.stringify({ message: { token: dev.token, data: data, webpush: { headers: { Urgency: 'high', TTL: '172800' } } } })
  })));
  let ok = 0; const dead = [];
  res.forEach((r, i) => {
    const code = r.getResponseCode(), txt = r.getContentText();
    if (code === 200) ok++;
    else if (code === 404 || /UNREGISTERED|not a valid FCM registration token|registration-token-not-registered/i.test(txt)) dead.push(devs[i].token);
    else console.warn('FCM ' + code + ': ' + txt.slice(0, 300));
  });
  if (dead.length) removeTokens_(dead);
  return ok;
}
function fcmAccessToken_(sa) {
  const cache = CacheService.getScriptCache(), key = 'fcm_at_' + sa.client_email;
  const hit = cache.get(key);
  if (hit) return hit;
  const now = Math.floor(Date.now() / 1000);
  const enc = o => Utilities.base64EncodeWebSafe(Utilities.newBlob(JSON.stringify(o)).getBytes()).replace(/=+$/, '');
  const unsigned = enc({ alg: 'RS256', typ: 'JWT' }) + '.' + enc({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const sig = Utilities.base64EncodeWebSafe(Utilities.computeRsaSha256Signature(unsigned, sa.private_key)).replace(/=+$/, '');
  const r = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', { method: 'post', muteHttpExceptions: true,
    payload: { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + sig } });
  if (r.getResponseCode() !== 200) throw new Error('Google sign-in for notifications failed: ' + r.getContentText().slice(0, 200));
  const token = JSON.parse(r.getContentText()).access_token;
  cache.put(key, token, 3300);
  return token;
}
/** Run from the editor: shows whether phone notifications are set up and who has them on. */
function pushStatus() {
  Logger.log('Phone notifications set up: ' + (pushReady_() ? 'YES' : 'NO — add FCM_CONFIG, FCM_VAPID and FCM_SERVICE_ACCOUNT in Script properties'));
  if (pushReady_()) {
    const sa = JSON.parse(PropertiesService.getScriptProperties().getProperty('FCM_SERVICE_ACCOUNT'));
    const cfg = fcmWebConfig_();
    Logger.log('Firebase project: ' + sa.project_id + ' · Web app id: ' + cfg.appId);
    if (cfg.projectId && cfg.projectId !== sa.project_id) Logger.log('WARNING: FCM_CONFIG is from project ' + cfg.projectId + ' but the service account is from ' + sa.project_id);
    fcmAccessToken_(sa);
    Logger.log('Google sign-in for notifications: OK');
  }
  const devs = deviceRows_();
  Logger.log('Phones registered: ' + devs.length);
  devs.forEach(d => Logger.log(' - ' + d.name + ' · ' + d.device));
}

// ===================== TEAM MEMBERS (Staff tab) =====================
// Head of Support / Management: manage everyone. Department Head: add / edit Members of their own department(s).
const ROLE_LABEL = { member: 'Member', depthead: 'Department Head', hotline: 'Hotline', head: 'Head of Support' };
function staffList_(user) {
  if (['head', 'depthead', 'hotline'].indexOf(user.role) < 0) throw new Error('Only Hotline, Head of Support and Department Heads can see the team list');
  return staffRows_()
    .filter(s => user.role !== 'depthead' || s.depts.some(d => user.depts.indexOf(d) >= 0))
    .map(s => ({ name: s.name, depts: s.depts, role: s.role, roleLabel: s.roleLabel, email: s.email, whatsapp: s.wa ? '0' + s.wa.slice(2) : '', active: s.active,
      canEdit: canManageMember_(user, s) }));
}
function canManageMember_(user, s) {
  if (user.role === 'head') return true;
  if (user.role !== 'depthead' || s.name === user.name) return false;
  return s.role === 'member' && s.depts.length > 0 && s.depts.every(d => user.depts.indexOf(d) >= 0);
}
function staffSave_(user, m) {
  if (['head', 'depthead'].indexOf(user.role) < 0) throw new Error('Only Head of Support and Department Heads can change team members');
  const L = lists_();
  const name = String(m.name || '').replace(/\s+/g, ' ').trim();
  const depts = (m.depts || []).map(normDept_).filter((x, k, a) => x && a.indexOf(x) === k);
  const role = ROLE_LABEL[m.role] ? m.role : 'member';
  const email = String(m.email || '').trim();
  const wa = String(m.whatsapp || '').replace(/[^\d+]/g, '');
  const active = m.active !== false;
  if (!depts.length) throw new Error('Choose at least one department');
  depts.forEach(d => { if (L.Department.indexOf(d) < 0 && !(d === 'Hotline' && user.role === 'head')) throw new Error('Unknown department: ' + d); });
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Email address looks wrong');
  if (wa && digits_(wa).length < 9) throw new Error('WhatsApp number looks wrong');
  if (user.role === 'depthead') {
    if (role !== 'member') throw new Error('Department Heads can add Members only — ask Head of Support for other roles');
    if (!depts.every(d => user.depts.indexOf(d) >= 0)) throw new Error('You can only add people to your own department');
  }
  const sh = sh_(SHEET.staff);
  const hdr = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(x => String(x).trim());
  const col = k => { const c = hdr.indexOf(k); if (c < 0) throw new Error('Staff tab is missing the "' + k + '" column'); return c + 1; };
  const rows = staffRows_();
  const ex = rows.find(s => s.name.toLowerCase() === name.toLowerCase());
  let pin = null;
  if (m.isNew) {
    if (name.length < 2 || name.length > 40) throw new Error('Enter the person\'s name (2–40 letters)');
    if (ex) throw new Error('"' + ex.name + '" is already in the team list' + (ex.active ? '' : ' (switched off — edit them and switch them on)'));
    pin = String(1000 + Math.floor(Math.random() * 9000));
    const row = new Array(hdr.length).fill('');
    row[col('Name') - 1] = clean_(name, 40); row[col('Department') - 1] = depts.join(', '); row[col('Role') - 1] = ROLE_LABEL[role];
    row[col('Email') - 1] = clean_(email, 120); row[col('WhatsApp') - 1] = wa ? "'" + wa : ''; row[col('PIN') - 1] = "'" + pin; row[col('Active') - 1] = 'Yes';
    sh.getRange(Math.max(sh.getLastRow(), 1) + 1, 1, 1, hdr.length).setValues([row]);
    log_('TEAM', user.name, 'Member added', name + ' · ' + depts.join(', ') + ' · ' + ROLE_LABEL[role]);
    if (email) welcome_(email, name, pin, user);
  } else {
    if (!ex) throw new Error('"' + name + '" is not in the team list');
    if (!canManageMember_(user, ex)) throw new Error('You can\'t change ' + ex.name);
    if (ex.name === user.name && (!active || role !== user.role)) throw new Error('You can\'t switch off or change your own role');
    const before = [ex.depts.join(', '), ex.roleLabel, ex.email, ex.wa, ex.active ? 'Yes' : 'No'].join(' | ');
    sh.getRange(ex.row, col('Department')).setValue(depts.join(', '));
    sh.getRange(ex.row, col('Role')).setValue(ROLE_LABEL[role]);
    sh.getRange(ex.row, col('Email')).setValue(clean_(email, 120));
    sh.getRange(ex.row, col('WhatsApp')).setValue(wa ? "'" + wa : '');
    sh.getRange(ex.row, col('Active')).setValue(active ? 'Yes' : 'No');
    log_('TEAM', user.name, 'Member updated', ex.name + ': ' + before + ' → ' + [depts.join(', '), ROLE_LABEL[role], email, waNumber_(wa), active ? 'Yes' : 'No'].join(' | '));
  }
  return { staff: staffList_(user), pin: pin, name: ex ? ex.name : name };
}
function staffPin_(user, name) {
  const s = staffRows_().find(x => x.name === name);
  if (!s) throw new Error('Not found');
  if (!canManageMember_(user, s)) throw new Error('You can\'t reset ' + name + '\'s PIN');
  const sh = sh_(SHEET.staff);
  const c = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(x => String(x).trim()).indexOf('PIN');
  const pin = String(1000 + Math.floor(Math.random() * 9000));
  sh.getRange(s.row, c + 1).setValue("'" + pin);
  log_('TEAM', user.name, 'PIN reset', name);
  if (s.email) welcome_(s.email, name, pin, user, true);
  return { pin: pin, name: name };
}
function welcome_(to, name, pin, by, reset) {
  const link = appUrl_();
  const subject = reset ? 'Your new Regen Hotline PIN' : 'Welcome to Regen Hotline';
  const body = 'Hi ' + name + ',\n\n' + (reset ? by.name + ' reset your Regen Hotline PIN.' : by.name + ' added you to the Regen Hotline customer support system.') +
    '\n\nOpen: ' + link + '\nName: ' + name + '\nPIN: ' + pin + '\n\nInstall the app on your phone (Chrome ⋮ → Install app) and tap 🔔 to turn on notifications.';
  try {
    const byS = staffRows_().find(x => x.name === by.name);
    const m = { to: to, subject: subject, body: body, name: 'Regen Hotline',
      htmlBody: '<div style="font-family:Arial,sans-serif;font-size:14px;color:#101828">' + esc_(body).replace(/\n/g, '<br>') +
        '<p><a href="' + link + '" style="background:#039949;color:#fff;padding:9px 16px;border-radius:6px;text-decoration:none;display:inline-block">Open Regen Hotline</a></p>' +
        '<p style="color:#98a2b3;font-size:11px">© Regen Renewables (Pvt) Ltd. Confidential — internal use only.</p></div>' };
    if (byS && byS.email && byS.email.toLowerCase() !== to.toLowerCase()) m.cc = byS.email;
    MailApp.sendEmail(m);
  } catch (e) { console.warn('welcome email failed: ' + e); }
}

// ===================== CUSTOMER FEEDBACK =====================
// When a job is Resolved / Closed the customer gets a rating link (feedback.html): emailed automatically when the job has an
// email; the app also offers a ready WhatsApp message. Low ratings (1–2 stars) alert Head of Support + owner and open a complaint job.
const FB_HEADERS = ['Time', 'Ref No.', 'Customer', 'Owner', 'Department', 'Category', 'Overall (1-5)', 'Speed (1-5)', 'Comment', 'Follow-up Ref'];
function fbToken_(ref) { return sign_('feedback:' + ref).slice(0, 16); }
function fbUrl_(ref) {
  const base = appUrl_().replace(/index\.html.*$/, '').replace(/#.*$/, '');
  return (base.endsWith('/') ? base : base + '/') + 'feedback.html?r=' + encodeURIComponent(ref) + '&t=' + fbToken_(ref);
}
function fbMessage_(job) {
  return 'Dear ' + (job.contact || job.customer) + ',\nThank you for choosing Regen Renewables. Your request ' + job.ref + ' has been completed.\n' +
    'Please tell us how we did — it takes less than a minute:\n' + fbUrl_(job.ref) + '\n– Regen Customer Support';
}
function validEmail_(e) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(e || '').trim()); }
/** Sends the request (email when possible) and returns what the app needs to offer WhatsApp. */
function feedbackSend_(job, user) {
  let emailed = false;
  if (validEmail_(job.email)) {
    try {
      const url = fbUrl_(job.ref);
      MailApp.sendEmail({ to: String(job.email).trim(), name: 'Regen Renewables', subject: 'How did we do? — Regen Renewables (' + job.ref + ')',
        body: fbMessage_(job),
        htmlBody: '<div style="font-family:Arial,sans-serif;font-size:15px;color:#101828;max-width:560px">' +
          '<p>Dear ' + esc_(job.contact || job.customer) + ',</p><p>Thank you for choosing <b>Regen Renewables</b>. Your request <b>' + esc_(job.ref) + '</b> (' + esc_(job.category) + ') has been completed.</p>' +
          '<p>Please tell us how we did — it takes less than a minute:</p>' +
          '<p><a href="' + url + '" style="background:#039949;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;display:inline-block;font-weight:bold">★ Rate our service</a></p>' +
          '<p style="color:#667085;font-size:12px">Regen Renewables (Pvt) Ltd · 31/10 Castle Street, Colombo 8 · regen.lk</p>' +
          '<p style="color:#98a2b3;font-size:11px">© Regen Renewables (Pvt) Ltd. This message is intended only for the addressee.</p></div>' });
      emailed = true;
    } catch (e) { console.warn('feedback email failed: ' + e); }
  }
  log_(job.ref, user.name, 'Feedback requested', emailed ? 'Rating link emailed to ' + job.email : 'No customer email — send the rating link by WhatsApp');
  const num = waNumber_(job.mobile);
  return { ref: job.ref, link: fbUrl_(job.ref), emailed: emailed, email: emailed ? job.email : '', wa: num ? { number: num, text: fbMessage_(job) } : null };
}
/** From the job screen: get the link / WhatsApp message again (marks it requested if it was not). */
function feedbackLink_(user, ref) {
  const t = jobTable_(), job = findJob_(t, ref);
  if (!canEdit_(user, job)) throw new Error('Only the people on this job can ask for feedback');
  if (CLOSED.indexOf(job.status) < 0) throw new Error('Close the job first');
  if (job.fbAt) throw new Error('The customer has already given feedback');
  if (!job.fbRequested) {
    job.fbRequested = new Date(); writeJob_(t, job);
    return { job: strip_(job), fb: feedbackSend_(job, user) };
  }
  const num = waNumber_(job.mobile);
  return { job: strip_(job), fb: { ref: ref, link: fbUrl_(ref), emailed: false, wa: num ? { number: num, text: fbMessage_(job) } : null } };
}
function fbCheck_(ref, tok) {
  if (!ref || String(tok || '') !== fbToken_(ref)) throw new Error('This feedback link is not valid. Please use the link we sent you.');
  return findJob_(jobTable_(), ref);
}
function feedbackGet_(ref, tok) {
  const job = fbCheck_(ref, tok);
  return { ref: job.ref, name: job.contact || job.customer, customer: job.customer, category: job.category, closed: job.closedDate,
    done: !!job.fbAt, overall: job.fbOverall || '', speed: job.fbSpeed || '' };
}
function feedbackSave_(ref, tok, fb) {
  const t = jobTable_();
  fbCheck_(ref, tok);
  const job = findJob_(t, ref);
  if (job.fbAt) return { done: true, already: true };
  const overall = Math.round(Number(fb.overall)), speed = Math.round(Number(fb.speed));
  if (!(overall >= 1 && overall <= 5) || !(speed >= 1 && speed <= 5)) throw new Error('Please choose a star rating for both questions');
  const comment = clean_(fb.comment, 1000);
  job.fbAt = new Date(); job.fbOverall = overall; job.fbSpeed = speed; job.fbComment = comment;
  if (!job.fbRequested) job.fbRequested = job.fbAt;
  const low = overall <= 2 || speed <= 2;
  let follow = null;
  if (low) {   // open a complaint job for follow-up (Hotline / Head of Support assign it)
    follow = createJob_({ name: 'Customer feedback', role: 'hotline', depts: [] }, {
      channel: 'Customer feedback', receivedBy: 'Customer feedback', customer: job.customer, contact: job.contact || job.customer, mobile: job.mobile, email: job.email,
      site: job.site, existing: 'Yes', me: job.me, category: 'Complaint / Escalation', priority: 'P2 High', equipment: job.equipment,
      desc: 'Low customer rating for ' + job.ref + ' (' + job.category + ', owner ' + (job.owner || '—') + '): Overall ' + overall + '/5, Speed ' + speed + '/5.' +
        (comment ? '\nCustomer comment: ' + comment : '') + '\nPlease call the customer, find out what went wrong and put it right.'
    }).job;
    job.fbFollowRef = follow.ref;
  }
  writeJob_(jobTable_(), Object.assign(job, { _row: job._row }));
  const sh = book_().getSheetByName('Feedback') || ensureSheet_(book_(), 'Feedback', FB_HEADERS);
  sh.appendRow([new Date(), job.ref, job.customer, job.owner, job.dept, job.category, overall, speed, comment, follow ? follow.ref : '']);
  log_(job.ref, 'Customer', 'Feedback received', 'Overall ' + overall + '/5 · Speed ' + speed + '/5' + (comment ? ' · "' + comment + '"' : '') + (follow ? ' · complaint job ' + follow.ref + ' opened' : ''));
  const stars = n => '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n);
  const body = job.customer + ' rated ' + job.ref + '\nOverall ' + stars(overall) + ' (' + overall + '/5) · Speed ' + stars(speed) + ' (' + speed + '/5)' + (comment ? '\n"' + comment + '"' : '');
  if (low) {
    notify_([job.owner].concat(headNames_()), '⚠ Low customer rating — ' + job.ref, body + '\nComplaint job ' + follow.ref + ' opened for follow-up.',
      { ref: follow.ref, prio: 5, email: true, job: follow });
  } else {
    notify_([job.owner, job.me, job.oppMe].filter(Boolean), '⭐ Customer feedback — ' + job.ref, body, { ref: job.ref, prio: 3 });
  }
  return { done: true };
}
