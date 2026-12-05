/**
 * Outreach Mailer (v5.1 - Open Source Release)
 * A free, privacy-focused cold email engine for Gmail & Google Sheets.
 *
 * Features:
 *  - Full A/B Split Testing (Subject + Body)
 *  - Open Tracking with bot scanner protection & self-open filtering
 *  - Automated Unsubscribe link handling with confirmation safeguard
 *  - Draft Preview Mode in Gmail
 *  - Campaign Analytics Report generation
 *  - Strict sending window limits, random delay pacing, & API quota safeguards
 *
 * License: MIT
 */

const CFG = {
  SHEET: 'Targets (Roles)',
  TEMPLATES: 'Email Templates',
  ANALYTICS_SHEET: 'Campaign Analytics',
  SENDER_NAME: 'Your Name', // Replace with your default display name
  DAILY_LIMIT: 10,       // Max sends per day
  MIN_PAUSE_SEC: 8,      // Minimum delay between emails
  MAX_PAUSE_SEC: 25,     // Maximum delay between emails

  // Sending Time Restrictions (24h format, in your Apps Script project time zone)
  SEND_WINDOW_START: 9,
  SEND_WINDOW_END: 17,

  // Follow-Up Intervals (Days)
  FU1_DAYS: 7,
  FU2_DAYS: 14,

  // Read Receipt & Unsubscribe Settings
  ENABLE_OPEN_TRACKING: true,
  ENABLE_UNSUBSCRIBE: true,
  IGNORE_OPENS_WITHIN_SEC: 120,
  WEB_APP_URL: '', // Paste your deployed Apps Script Web App URL here

  // Column numbers on Targets sheet (1-based index)
  COL: {
    COMPANY: 3, EMAIL: 12, FIRST: 14, HOOK: 15, ANGLE: 16,
    SENT1: 17, FU1: 18, FU2: 19, STATUS: 20, NOTES: 21, SOURCE: 22,
    VARIANT: 23, THREAD: 24, OPENED: 25
  }
};

/* ---------- Web App Endpoint for Read Receipts & Unsubscribe ---------- */

function doGet(e) {
  try {
    const p = (e && e.parameter) || {};
    const row = parseInt(p.row, 10);
    const action = p.action;
    const email = String(p.e || '').trim().toLowerCase();
    if (row && row > 1 && email) {
      const sh = sheet_();
      const rowEmail = String(sh.getRange(row, CFG.COL.EMAIL).getValue() || '').trim().toLowerCase();
      if (rowEmail && rowEmail === email) {
        if (action === 'unsub') {
          if (p.confirm !== '1') {
            const link = CFG.WEB_APP_URL + '?row=' + row + '&action=unsub&confirm=1&e=' + encodeURIComponent(email);
            return HtmlService.createHtmlOutput(
              '<div style="font-family:Arial,sans-serif;max-width:420px;margin:60px auto;text-align:center;">' +
              '<h2>Unsubscribe Request</h2>' +
              '<p>Do you want to stop receiving emails from ' + CFG.SENDER_NAME + '?</p>' +
              '<p><a href="' + link + '" style="background:#1F3A5F;color:#fff;padding:12px 20px;text-decoration:none;border-radius:4px;display:inline-block;font-weight:bold;">Yes, unsubscribe me</a></p></div>'
            );
          }
          sh.getRange(row, CFG.COL.STATUS).setValue('Unsubscribed');
          sh.getRange(row, CFG.COL.NOTES).setValue('Opted out via unsubscribe link on ' + new Date().toLocaleDateString());
          return ContentService.createTextOutput('You have been unsubscribed. No further emails will be sent.').setMimeType(ContentService.MimeType.TEXT);
        } else if (action === 'open') {
          const current = sh.getRange(row, CFG.COL.OPENED).getValue();
          const sent = safeDate_(sh.getRange(row, CFG.COL.SENT1).getValue());
          const tooSoon = sent && (Date.now() - sent.getTime()) < CFG.IGNORE_OPENS_WITHIN_SEC * 1000;
          if (!current && sent && !tooSoon) {
            sh.getRange(row, CFG.COL.OPENED).setValue(new Date());
          }
        }
      }
    }
  } catch (err) {
    // Silent catch
  }
  return ContentService.createTextOutput().setMimeType(ContentService.MimeType.TEXT);
}

/* ---------- Menu ---------- */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Outreach')
    .addItem('1. Send test sequence to myself', 'testSequence')
    .addSeparator()
    .addItem('2. Create draft previews in Gmail (Review first)', 'createDraftsOnly')
    .addItem('3. Send first emails (A/B Subject + Body)', 'sendFirstEmails')
    .addItem('4. Send due follow-ups now', 'sendDueFollowUps')
    .addItem('5. Check replies and bounces', 'checkReplies')
    .addSeparator()
    .addItem('6. Generate Campaign Analytics report', 'generateCampaignStats')
    .addSeparator()
    .addItem('Turn on daily follow-ups (weekdays, 9am)', 'installDailyTrigger')
    .addItem('Turn off daily follow-ups', 'removeDailyTrigger')
    .addToUi();
}

/* ---------- Helpers ---------- */

function sheet_() {
  const s = SpreadsheetApp.getActive().getSheetByName(CFG.SHEET);
  if (!s) throw new Error('Sheet not found: ' + CFG.SHEET);
  return s;
}

function templates_() {
  const s = SpreadsheetApp.getActive().getSheetByName(CFG.TEMPLATES);
  if (!s) throw new Error('Sheet not found: ' + CFG.TEMPLATES);
  const out = {};
  s.getDataRange().getValues().slice(1).forEach(function (r) {
    if (r[0]) out[String(r[0]).trim()] = { subject: String(r[3]), body: String(r[4]) };
  });
  return out;
}

function fill_(text, vars) {
  if (!text) return '';
  return text.replace(/\{\{\s*([^}]+?)\s*\}\}/g, function (m, k) {
    return vars[k] !== undefined ? String(vars[k]) : m;
  });
}

function vars_(row) {
  const C = CFG.COL;
  return {
    'First Name': String(row[C.FIRST - 1] || '').trim(),
    'Company': String(row[C.COMPANY - 1] || '').trim(),
    'Hook': String(row[C.HOOK - 1] || '').trim(),
    'Role_Angle': String(row[C.ANGLE - 1] || '').trim()
  };
}

function ready_(row) {
  const C = CFG.COL;
  const status = String(row[C.STATUS - 1] || '').trim();
  if (status === 'Unsubscribed' || status === 'Closed') return false;
  const v = vars_(row);
  const email = String(row[C.EMAIL - 1] || '').trim();
  return email.indexOf('@') > 0 && v['First Name'] && v['Company'] && v['Hook'] && v['Role_Angle'];
}

function me_() {
  return (Session.getEffectiveUser().getEmail() || '').toLowerCase();
}

function dayKey_() {
  return 'sent_' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

function sentToday_() {
  return Number(PropertiesService.getScriptProperties().getProperty(dayKey_()) || 0);
}

function addSent_(n) {
  PropertiesService.getScriptProperties().setProperty(dayKey_(), String(sentToday_() + n));
}

function pause_() {
  const s = CFG.MIN_PAUSE_SEC + Math.random() * (CFG.MAX_PAUSE_SEC - CFG.MIN_PAUSE_SEC);
  Utilities.sleep(Math.round(s * 1000));
}

function isWithinSendingWindow_() {
  const hour = new Date().getHours();
  return hour >= CFG.SEND_WINDOW_START && hour < CFG.SEND_WINDOW_END;
}

function addDays_(date, days) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function safeDate_(val) {
  if (!val) return null;
  if (val instanceof Date) return val;
  const parsed = new Date(val);
  return isNaN(parsed.getTime()) ? null : parsed;
}

function ensureHeaders_(sh) {
  const C = CFG.COL;
  if (!sh.getRange(1, C.VARIANT).getValue()) sh.getRange(1, C.VARIANT).setValue('Variant').setFontWeight('bold');
  if (!sh.getRange(1, C.THREAD).getValue()) sh.getRange(1, C.THREAD).setValue('Thread ID').setFontWeight('bold');
  if (!sh.getRange(1, C.OPENED).getValue()) sh.getRange(1, C.OPENED).setValue('Opened At').setFontWeight('bold');
}

function buildHtmlBody_(bodyText, rowNum, email) {
  let html = bodyText.replace(/\n/g, '<br>');
  if (!rowNum || !email || !CFG.WEB_APP_URL) return html;
  const base = CFG.WEB_APP_URL + (CFG.WEB_APP_URL.indexOf('?') > -1 ? '&' : '?') +
               'row=' + rowNum + '&e=' + encodeURIComponent(String(email).trim().toLowerCase());
  if (CFG.ENABLE_OPEN_TRACKING) {
    html += '<img src="' + base + '&action=open&t=' + Date.now() + '" width="1" height="1" style="display:none !important;" alt="" />';
  }
  if (CFG.ENABLE_UNSUBSCRIBE) {
    html += '<br><br><p style="font-size:11px;color:#888;">If you prefer not to receive further emails, <a href="' + base + '&action=unsub">click here to unsubscribe</a>.</p>';
  }
  return html;
}

function deleteDraftsTo_(drafts, email) {
  const target = String(email).trim().toLowerCase();
  drafts.forEach(function (d) {
    try {
      if (d.getMessage().getTo().toLowerCase().indexOf(target) > -1) d.deleteDraft();
    } catch (err) { /* already deleted */ }
  });
}

function threadState_(id, me) {
  const th = GmailApp.getThreadById(id);
  const state = { replied: false, bounced: false };
  if (!th) return state;
  th.getMessages().forEach(function (m) {
    const from = m.getFrom().toLowerCase();
    if (me && from.indexOf(me) > -1) return;
    if (/mailer-daemon|postmaster/.test(from)) state.bounced = true;
    else state.replied = true;
  });
  return state;
}

function setRow_(sh, r, status, note) {
  sh.getRange(r, CFG.COL.STATUS).setValue(status);
  if (note) sh.getRange(r, CFG.COL.NOTES).setValue(
