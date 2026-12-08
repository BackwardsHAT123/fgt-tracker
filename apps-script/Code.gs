/**
 * FGT team entry receiver. Bound to a Google Sheet; deployed as a Web App.
 * Appends one row per submitted team to the "Entries" tab.
 * Setup steps are in the repo README.
 */

var SHEET_NAME = 'Entries';
var BUDGET = 25;
// Entries (new teams and edits) close at this moment; null = no deadline. Also reveals lineups on the dashboard.
// Noon MT on Friday Jan 22, 2027 (during Round 2 of The American Express; Tom, Nov 29 2026).
// Keep it in step with CLOSES_AT in site/config.js.
var DEADLINE = new Date('2027-01-22T12:00:00-07:00');

var HEADERS = [
  'Timestamp', 'Name', 'Phone', 'Email', 'Address', 'Team Name',
  'Points Used', '# Golfers', 'Golfers', 'Lineup Key', 'Duplicate Of Row', 'Points Version', 'Entry ID', 'Paid',
  'Edit Code', 'Last Edited'
];

// Edit links: each entry gets a secret Edit Code (Entries column O). The confirmation email carries a private link,
// team-picker.html?edit=<code>, that reopens the picker with the team loaded; saving replaces that entry instead of
// adding one. Links stop working once entries close (Settings B5 = Yes, or the DEADLINE has passed).
var EDIT_URL = 'https://fgt-mt.com/team-picker.html?edit=';

// The script finds each Entries column by its header text, so Tom can move columns around, insert his own, or
// hide some. Headers must keep these exact names (any capitals). Set up tabs adds Edit Code / Last Edited if missing
// and stops with a message naming any other missing header.
var ENTRY_COLS = { time: 'Timestamp', name: 'Name', phone: 'Phone', email: 'Email', address: 'Address', team: 'Team Name',
  points: 'Points Used', count: '# Golfers', golfers: 'Golfers', key: 'Lineup Key', dup: 'Duplicate Of Row',
  version: 'Points Version', id: 'Entry ID', paid: 'Paid', code: 'Edit Code', edited: 'Last Edited', late: 'Late Entry',
  check: 'Check Names', credit: 'Credit', method: 'Payment Method', coNames: 'Co-Owner Names', coEmails: 'Co-Owner Emails' };
// Columns that may be absent without stopping Set up tabs or Rebuild (added the first time they are needed).
// Check Names: write-ins the player added past the page's "We can't find a golfer named ..." warning, so Tom can
// look at the spelling; the cell and the row's Golfers cell are shaded yellow while it has names.
var OPTIONAL_COLS = ['late', 'check', 'credit', 'method', 'coNames', 'coEmails'];

// Co-owners (Tom, Dec 8 2026): up to MAX_CO extra people on a team, kept as two comma-separated Entries cells.
// The first (main) email stays the owner for grouping and fees. Co-owners get the team emails and edit link, can ask
// for the link themselves, and count for heldover credit. Private like all contact info.
var MAX_CO = 4, EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/;
function split_(v, re) { return String(v || '').replace(/^'/, '').split(re).map(function (x) { return x.trim(); }).filter(Boolean); }
function coNames_(o) { return split_(o.coNames, /[,;\n]+/); }
function coEmails_(o) { return split_(o.coEmails, /[,;\s]+/).filter(function (e) { return EMAIL_RE.test(e); }); }
// Main email first, then co-owners, no repeats.
function allEmails_(o) {
  var seen = {};
  return [String(o.email || '').trim()].concat(coEmails_(o)).filter(function (e) {
    var k = e.toLowerCase();
    if (!e || seen[k]) return false;
    return (seen[k] = true);
  });
}
function ownerNames_(o) { return [String(o.name || '')].concat(coNames_(o)).filter(Boolean).join(' & '); }
// The heldover group a team belongs to: the main owner's, else the first co-owner's that is on the Credits tab.
function teamGroup_(groups, o) {
  var emails = allEmails_(o);
  for (var i = 0; i < emails.length; i++) {
    for (var j = 0; j < groups.length; j++) if (groups[j].has(emails[i])) return groups[j];
  }
  return null;
}
var CHECK_SHADE = '#fff2cc';
// Payment Method (Tom, Dec 1 2026): how each team paid. A dropdown on Entries and Commish Teams and on the phone page;
// other text is allowed too. Teams fully covered by heldover winnings get "Heldover" automatically.
// "Commish" = a free team: the two co-commissioners get 2 free teams each for running the league (Tom, Dec 1 2026).
// Pick it like any method (it ticks Paid); those teams owe nothing and add $0 to the money-collected totals.
var PAY_METHODS = ['Venmo', 'Cash', 'Check', 'PayPal', 'Heldover', 'Commish', 'Other'];
function isCommishTeam_(o) { return o.paid === true && String(o.method || '').trim().toLowerCase() === 'commish'; }
function payMethodRule_() {
  return SpreadsheetApp.newDataValidation().requireValueInList(PAY_METHODS, true).setAllowInvalid(true).build();
}

// Late entries (after the deadline), by a one-time link Tom makes from the FGT menu: team-picker.html?late=<code>.
// Tom's rule (Nov 2026): during an event, a late team is let in with full credit; once an event has finished, a late
// team may not pick any golfer who played in it (anyone in its results on the Tournaments tab), so the books for
// past weeks never change. While a finished event's results are not posted yet, late entries wait.
var LATE_URL = 'https://fgt-mt.com/team-picker.html?late=', LATE_DAYS = 14;

// Weekly prize money for the team that wins each event (rules sheet), by event type on the Schedule tab.
// FedExCup playoff events (FedEx St. Jude, BMW) pay $200 like Signature Events (Tom, Nov 20 2026).
// Majors also pay 2nd place. Teams tied on money split the prizes for the places they share.
var PRIZES = { regular: [150], signature: [200], players: [200], playoff: [200], major: [300, 100] };

// Confirmation email sent to each player after they enter (from the Google account that owns this script).
// 2026 year-end payouts (37 places, $14,950), used as the starting Payouts tab until the 2027 amounts are set.
var PAYOUTS_2026 = [1500, 1200, 1100, 900, 750, 700, 600, 550, 500, 450, 425, 410, 400, 390, 370, 350, 320, 310, 300,
  290, 280, 270, 260, 240, 225, 210, 200, 190, 180, 170, 160, 150, 140, 130, 120, 110, 100];

var VENMO_HANDLE = 'Thomas-E-OToole', ENTRY_FEE = 100, CONTACT = 'FGT_MT@outlook.com',
    TRACKER_URL = 'https://fgt-mt.com/dashboard.html';

// Other tabs. Only "Entries" (and the Commish Teams / Commish Owners copies made from it) holds contact info; Standings and Lineups carry team and name only,
// so a dashboard can read them without seeing phones or emails.
var TABS = {
  Golfers:     ['Golfer', 'Points', 'Group', 'Version'],
  // One row per golfer per event. Type the golfer's prize money. Each event gets its own Tournament
  // name, even when two events run the same weekend (they are scored as separate events).
  Tournaments: ['Tournament', 'Date', 'Golfer', 'Finish', 'Earnings'],
  Lineups:     ['Entry ID', 'Team Name', 'Golfer', 'Points', 'Season Earnings'],
  // One row per event per team (made by "Update event scores"). Highest earnings wins the event.
  EventScores: ['Tournament', 'Entry ID', 'Team Name', 'Earnings', 'Event Rank', 'Pot Share', 'Prize'],
  Standings:   ['Rank', 'Entry ID', 'Team Name', 'Name', 'Points Used', '# Golfers', 'Season Earnings', 'Event Wins', 'Paid Spot', 'Weekly Winnings'],
  Settings:    ['Setting', 'Value'],
  // The season's events, loaded from pgatour.com by the schedule feed. "Purse" stays blank until the Tour posts it;
  // "Reference Purse 2026" is last year's purse for the same event. Same-weekend events are separate rows.
  Schedule:    ['Event', 'Finish Date', 'Purse', 'Reference Purse 2026', 'Counts for FGT', 'Notes', 'Type'],
  // Year-end payouts by final season place. Starts as the 2026 table; Tom edits it and types Yes in Settings B6 when final.
  Payouts:     ['Place', 'Amount']
};

function doGet(e) {
  if (e && e.parameter && e.parameter.view === 'dashboard') return json_(dashboardData_());
  // The entry page shows its co-owner boxes only once the deployed script says it can save them.
  return json_({ ok: true, message: 'FGT entry endpoint is running.', coOwners: true });
}

// Read-only data for the public dashboard (site/dashboard.html). PRIVACY: team names only. It never reads the
// Entries tab, and it leaves out the Standings "Name" column and Entry IDs. Lineups (which golfers each team
// picked) are withheld until entries are closed: Settings B5 = Yes, or the DEADLINE has passed.
function dashboardData_() {
  var set = tab_('Settings');
  var closed = entriesClosed_();
  var paid = set.getRange(2, 2).getValue();
  var payoutsFinal = String(set.getRange(6, 2).getValue() || '').trim().toLowerCase() === 'yes';

  function rows_(name, cols) {
    var sh = tab_(name), last = sh.getLastRow();
    if (last < 2) return [];
    return sh.getRange(2, 1, last - 1, cols).getValues();
  }
  function day_(v) {
    return v instanceof Date ? Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd') : String(v || '');
  }

  var standings = rows_('Standings', 10).filter(function (r) { return r[2]; }).map(function (r) {
    return { rank: r[0], team: String(r[2]), earnings: Number(r[6]) || 0, wins: Number(r[7]) || 0, paid: r[8] === 'Yes',
             winnings: Number(r[9]) || 0 };
  });
  var schedule = rows_('Schedule', 7).filter(function (r) { return r[0]; }).map(function (r) {
    return { event: String(r[0]), finish: day_(r[1]), purse: Number(r[2]) || 0, counts: String(r[4]), type: String(r[6] || 'regular') };
  });
  var eventScores = rows_('EventScores', 7).filter(function (r) { return r[0]; }).map(function (r) {
    return { event: String(r[0]), team: String(r[2]), earnings: Number(r[3]) || 0, rank: Number(r[4]) || 0, share: Number(r[5]) || 0,
             prize: Number(r[6]) || 0 };
  });
  var results = rows_('Tournaments', 5).filter(function (r) { return r[0]; }).map(function (r) {
    return { event: String(r[0]), date: day_(r[1]), golfer: String(r[2]), finish: String(r[3]), earnings: Number(r[4]) || 0 };
  });
  var golfers = rows_('Golfers', 2).map(function (r) { return { golfer: String(r[0]), points: Number(r[1]) || 0 }; });
  var lineups = !closed ? [] : rows_('Lineups', 4).filter(function (r) { return r[1]; }).map(function (r) {
    return { team: String(r[1]), golfer: String(r[2]), points: Number(r[3]) || 0 };
  });

  return {
    ok: true, generated: new Date().toISOString(), closed: closed,
    paidSpots: typeof paid === 'number' ? paid : 0, prizes: PRIZES,
    payouts: rows_('Payouts', 2).map(function (r) { return Number(r[1]) || 0; }).filter(function (a) { return a > 0; }),
    payoutsFinal: payoutsFinal,
    standings: standings, schedule: schedule, eventScores: eventScores,
    results: results, golfers: golfers, lineups: lineups
  };
}

function doPost(e) {
  var d;
  try { d = JSON.parse(e.postData.contents); } catch (x) { return json_({ ok: false, error: 'Bad request.' }); }
  if (d.action === 'load') return loadEntry_(d); // read only: the team behind an edit link
  if (d.action === 'late') { // read only: is this late-entry link good, who is blocked (Tom's note stays private)
    var li = lateInfo_(d.late); delete li.note; return json_(li);
  }
  if (d.action === 'commish') return commishData_(d); // commissioner phone page (code-protected, read only)

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);

    if (d.action === 'results') return saveResults_(d); // weekly prize money from the PGA Tour page
    if (d.action === 'schedule') return saveSchedule_(d); // season schedule from the PGA Tour page
    if (d.action === 'commishPaidOut') return commishPaidOut_(d); // phone page: tick a weekly prize as paid out
    if (d.action === 'commishPaid') return commishPaid_(d); // commissioner phone page: tick/untick Paid

    if (d.website) return json_({ ok: true }); // honeypot tripped: pretend success, store nothing

    // A late-entry link lets one new team in after entries close (never an edit or a links request).
    var late = null;
    if (entriesClosed_()) {
      if (!d.late || d.action) return json_({ ok: false, closed: true, error: 'Entries are closed.' });
      late = lateInfo_(d.late);
      if (!late.ok) return json_(late);
    }
    if (d.action === 'links') return sendLinks_(d); // "lost your link?" form

    var wantCheck = (d.golfers || []).some(function (g) { return g && g.unknown; });
    // Co-owners. An older copy of the page sends none at all, which leaves a team's co-owners as they are.
    var co = null;
    if (Array.isArray(d.coOwners)) {
      co = d.coOwners.map(function (p) {
        return { name: String((p && p.name) || '').replace(/[,;&\s]+/g, ' ').trim().slice(0, 60), email: String((p && p.email) || '').trim() };
      }).filter(function (p) { return p.name || p.email; });
      if (co.length > MAX_CO) return json_({ ok: false, error: 'No more than ' + MAX_CO + ' co-owners.' });
      if (co.some(function (p) { return !p.name || p.email.length > 100 || !EMAIL_RE.test(p.email); })) {
        return json_({ ok: false, error: 'Each co-owner needs a name and a valid email.' });
      }
    }
    var groups = [];
    if (d.action !== 'edit') { try { groups = creditGroups_(); } catch (x) {} }
    var cred = teamGroup_(groups, { email: clean_(d.email), coEmails: (co || []).map(function (p) { return p.email; }).join(', ') });
    var addKeys = [].concat(late ? ['late'] : [], wantCheck ? ['check'] : [], cred ? ['credit'] : [],
      co && co.length ? ['coNames', 'coEmails'] : []);
    var E = entries_(addKeys.length ? addKeys : null);
    var editRow = 0;
    if (d.action === 'edit') {
      editRow = findByCode_(E, d.code);
      if (!editRow) return json_({ ok: false, badCode: true, error: 'That edit link is not valid.' });
    }

    var name = clean_(d.name), phone = clean_(d.phone), email = clean_(d.email);
    var team = clean_(d.teamName), address = clean_(d.address);
    if (!name || !phone || !email || !team) return json_({ ok: false, error: 'Missing required fields.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json_({ ok: false, error: 'Invalid email.' });
    var digits = phone.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) return json_({ ok: false, error: 'Invalid phone number.' });

    var golfers = (d.golfers || []).map(function (g) {
      return { name: clean_(g.name), points: Number(g.points), unknown: !!g.unknown };
    }).filter(function (g) { return g.name && g.points >= 1 && g.points <= 6; });
    var unknownNames = golfers.filter(function (g) { return g.unknown; }).map(function (g) { return g.name; }).join(', ');
    if (!golfers.length) return json_({ ok: false, error: 'No golfers selected.' });
    if (golfers.length > 25) return json_({ ok: false, error: 'Too many golfers.' });

    // Recompute the total here; never trust the client's number. (Per-golfer values still come from the page.)
    var total = golfers.reduce(function (s, g) { return s + g.points; }, 0);
    if (total > BUDGET) return json_({ ok: false, error: 'Team is over ' + BUDGET + ' points.' });

    if (late) {
      var blockedSet = {};
      late.blocked.forEach(function (b) { blockedSet[fold_(b)] = true; });
      var hit = golfers.filter(function (g) { return blockedSet[fold_(g.name)]; }).map(function (g) { return g.name; });
      if (hit.length) return json_({ ok: false, blockedGolfers: hit,
        error: 'Late teams can\'t pick golfers who played in ' + late.after + ': ' + hit.join(', ') + '.' });
    }

    var key = golfers.map(function (g) { return fold_(g.name); }).sort().join('|');
    var teamKey = teamKey_(team);

    // One person may enter several teams, but no two teams may share a team name (ignoring case, spaces and
    // punctuation) or the exact same lineup (first one in keeps it). Runs inside the script lock, so two identical
    // teams sent at the same moment can't both get in. An edit is not compared with its own row.
    var rows = E.rows();
    for (var i = 0; i < rows.length; i++) {
      var o = E.obj(rows[i]);
      if (i + 2 === editRow || !o.team) continue;
      if (teamKey_(o.team) === teamKey) {
        return json_({ ok: false, teamTaken: true, error: 'Another team already has that name. Pick a different team name.' });
      }
      if (o.key === key) {
        return json_({
          ok: false,
          duplicate: true,
          error: 'Another team has this exact lineup. Change at least one golfer (up to 10 points\' worth).'
        });
      }
    }

    var list = golfers
      .sort(function (a, b) { return b.points - a.points || a.name.localeCompare(b.name); })
      .map(function (g) { return g.name + ' (' + g.points + ')'; }).join(', ');

    var vals = { name: name, phone: phone, email: email, address: address, team: team, points: total,
                 count: golfers.length, golfers: list, key: key, version: clean_(d.pointsVersion), check: unknownNames };
    if (co) {
      vals.coNames = clean_(co.map(function (p) { return p.name; }).join(', '));
      var coList = co.map(function (p) { return p.email; }).join(', ');
      vals.coEmails = /^[=+\-@]/.test(coList) ? "'" + coList : coList; // not clean_: it would cut a long list short
    }
    if (editRow) return saveEdit_(E, editRow, vals, golfers);

    var entryId = Utilities.getUuid().slice(0, 8), code = newCode_();
    vals.time = new Date(); vals.id = entryId; vals.paid = false; vals.code = code;
    // Heldover winnings (Credits tab): this owner's nth team takes whatever credit is left after the earlier ones.
    var credit = cred ? creditFor_(cred, rows.map(E.obj).filter(function (o) {
      var g = o.team && teamGroup_(groups, o);
      return !!g && g.emails.join() === cred.emails.join();
    }).length) : null;
    if (credit) { vals.credit = credit.text; vals.paid = credit.owe === 0; if (vals.paid) vals.method = 'Heldover'; }
    if (late) vals.late = late.after ? 'After ' + late.after + ' (those players blocked)' : 'During ' + late.during + ' (full credit)';
    E.sh.appendRow(E.toRow(vals));
    shadeCheck_(E, E.sh.getLastRow(), unknownNames);
    try { if (E.c.method) E.sh.getRange(E.sh.getLastRow(), E.c.method).setDataValidation(payMethodRule_()); } catch (x) {}
    if (late) useLate_(d.late, entryId, team);
    try { E.sh.getRange(E.sh.getLastRow(), E.c.paid).insertCheckboxes().setValue(vals.paid); } catch (x) {}

    // The entry is already saved. A problem in the extra tabs must never lose it or fail the submit;
    // "FGT > Rebuild Lineups and Standings" repairs them from Entries.
    try {
      addLineup_(entryId, team, golfers);
      addStanding_(entryId, team, name, total, golfers.length);
    } catch (x) {}
    // Confirmation email. Never fails the entry (Gmail limits personal accounts to about 100 emails a day).
    // A late team gets no edit link: entries are closed, so the link would not work.
    try { sendConfirmation_(allEmails_(vals), ownerNames_(vals), team, list, total, late ? null : code, false, credit); } catch (x) {}
    if (late) {
      try {
        MailApp.sendEmail({ to: Session.getEffectiveUser().getEmail(), name: 'Fantasy Golf Tour', subject: 'FGT late entry: ' + team,
          body: 'A late team came in by your late-entry link' + (late.note ? ' for ' + late.note : '') + '.\n\nTeam: ' + team +
            '\nName: ' + ownerNames_(vals) + '\nGolfers: ' + list + '\nPoints: ' + total + '\nRule: ' + vals.late +
            '\n\nThe link is used up. Lineups and Standings are updated; the event scores catch up at the next results post ' +
            '(or run FGT > Update event scores).' });
      } catch (x) {}
    }
    try { refreshCommish_(); } catch (x) {}
    // Settings B7 = Each: tell Tom right away, while the day's email allowance has room (else the hourly check does).
    try { if (alertMode_() === 'each' && MailApp.getRemainingDailyQuota() >= 25) sendTeamAlerts_(); } catch (x) {}
    return json_({ ok: true, late: !!late, credit: credit ? { covered: credit.covered, owe: credit.owe, left: credit.left } : null });
  } catch (err) {
    return json_({ ok: false, error: 'Server error. Please try again.' });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

// ---- Edit links -------------------------------------------------------------------------------

function entriesClosed_() {
  var flag = String(tab_('Settings').getRange(5, 2).getValue() || '').trim().toLowerCase();
  return flag === 'yes' || !!(DEADLINE && new Date() > DEADLINE);
}

function newCode_() { return Utilities.getUuid().replace(/-/g, ''); } // 32 hex characters, random

// "The Birdies", "the birdies!" and " THE  BIRDIES " count as the same team name.
function teamKey_(t) {
  var s = String(t).replace(/^'/, '');
  return fold_(s) || s.trim().toLowerCase();
}

// Entries row (2+) whose Edit Code matches, or 0.
function findByCode_(E, code) {
  code = String(code || '').trim().toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(code)) return 0;
  var last = E.sh.getLastRow();
  if (last < 2) return 0;
  var codes = E.sh.getRange(2, E.c.code, last - 1, 1).getValues();
  for (var i = 0; i < codes.length; i++) if (String(codes[i][0]) === code) return i + 2;
  return 0;
}

// ---- Late entries ------------------------------------------------------------------------------

// FGT menu: makes a one-time late-entry link and shows it so Tom can text or email it.
function makeLateLink() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Late-entry link', 'Who is it for? (a note for you only; it is not shown to anyone)', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var code = newCode_();
  PropertiesService.getScriptProperties().setProperty('LATE:' + code,
    JSON.stringify({ made: new Date().toISOString(), note: String(r.getResponseText() || '').slice(0, 100), used: '' }));
  var info = lateInfo_(code);
  var rule = !entriesClosed_() ? 'Entries are still open, so it works like the normal entry page for now.'
    : info.wait ? info.error
    : info.after ? 'Right now a late team may not pick any of the ' + info.blocked.length + ' golfers who played in ' + info.after + '.'
    : 'Right now a late team gets full credit (no event has finished yet).';
  ui.alert('Late-entry link', LATE_URL + code + '\n\nGood for one team, for ' + LATE_DAYS + ' days. ' + rule +
    '\n\nThe rule is checked when they submit, not now.', ui.ButtonSet.OK);
}

// {ok, during, after, blocked:[golfer names], note} for a good unused link; {ok:false, badLate:true, error} otherwise.
function lateInfo_(code) {
  code = String(code || '').trim().toLowerCase();
  var raw = /^[0-9a-f]{32}$/.test(code) && PropertiesService.getScriptProperties().getProperty('LATE:' + code);
  var rec = null; try { rec = raw ? JSON.parse(raw) : null; } catch (x) {}
  if (!rec) return { ok: false, badLate: true, error: 'That late-entry link is not valid. Ask the commissioner for a new one.' };
  if (rec.used) return { ok: false, badLate: true, error: 'That late-entry link has already been used. Ask the commissioner for a new one.' };
  if (new Date() - new Date(rec.made) > LATE_DAYS * 864e5) {
    return { ok: false, badLate: true, error: 'That late-entry link has expired. Ask the commissioner for a new one.' };
  }

  // Counting events whose finish date is before today (Mountain time) have finished, and so has any event with results.
  var today = Utilities.formatDate(new Date(), 'America/Denver', 'yyyy-MM-dd');
  var posted = {}, field = {};
  var t = tab_('Tournaments');
  if (t.getLastRow() > 1) t.getRange(2, 1, t.getLastRow() - 1, 3).getValues().forEach(function (r) {
    var ev = String(r[0]).trim().toLowerCase(), g = String(r[2]).trim();
    if (!ev || !g) return;
    posted[ev] = true;
    (field[ev] = field[ev] || []).push(g);
  });
  var sch = tab_('Schedule'), events = [];
  if (sch.getLastRow() > 1) sch.getRange(2, 1, sch.getLastRow() - 1, 5).getValues().forEach(function (r) {
    if (!r[0] || String(r[4]).trim().toLowerCase() === 'no') return;
    var fin = r[1] instanceof Date ? Utilities.formatDate(r[1], 'America/Denver', 'yyyy-MM-dd') : String(r[1] || '').slice(0, 10);
    events.push({ name: String(r[0]).trim(), finish: fin });
  });
  events.sort(function (a, b) { return a.finish < b.finish ? -1 : a.finish > b.finish ? 1 : 0; });

  var done = events.filter(function (e) { return posted[e.name.toLowerCase()] || (e.finish && e.finish < today); });
  var waiting = done.filter(function (e) { return !posted[e.name.toLowerCase()]; });
  if (waiting.length) {
    return { ok: false, wait: true, error: 'Late entries open again once ' + the_(waiting[0].name) +
      ' results are posted (usually Sunday night or Monday). Please try again then.' };
  }
  var seen = {}, blocked = [];
  done.forEach(function (e) {
    (field[e.name.toLowerCase()] || []).forEach(function (g) {
      var k = fold_(g); if (!seen[k]) { seen[k] = true; blocked.push(g); }
    });
  });
  var next = events.filter(function (e) { return done.indexOf(e) < 0; })[0];
  return { ok: true, note: rec.note || '', blocked: blocked,
    after: done.length ? (done.length === 1 ? the_(done[0].name) : 'the ' + done.length + ' events through ' + the_(done[done.length - 1].name)) : '',
    during: next ? the_(next.name) : '' };
}

function the_(name) { return /^the /i.test(name) ? name : 'the ' + name; }

function useLate_(code, entryId, team) {
  var p = PropertiesService.getScriptProperties(), k = 'LATE:' + String(code).trim().toLowerCase();
  var rec = {}; try { rec = JSON.parse(p.getProperty(k) || '{}'); } catch (x) {}
  rec.used = new Date().toISOString(); rec.entryId = entryId; rec.team = team;
  p.setProperty(k, JSON.stringify(rec));
}

// "Scottie Scheffler (6), Chad Ramey (3)" -> [{name, points}]
function golfersFromList_(list) {
  return String(list).split(/, (?=[^,]*\(\d\)(?:,|$))/).map(function (item) {
    var m = item.match(/^(.*) \((\d)\)$/);
    return m ? { name: m[1], points: Number(m[2]) } : null;
  }).filter(Boolean);
}

function editLink_(code) { return EDIT_URL + code; }

// The team behind an edit link, so the page can load it. Only someone holding the link gets the data.
function loadEntry_(d) {
  var E = entries_(), row = findByCode_(E, d.code);
  if (!row) return json_({ ok: false, badCode: true, error: 'That edit link is not valid.' });
  var o = E.obj(E.sh.getRange(row, 1, 1, E.c.width).getValues()[0]);
  var plain = function (v) { return String(v == null ? '' : v).replace(/^'/, ''); };
  return json_({
    ok: true, closed: entriesClosed_(), paid: o.paid === true, owe: oweFor_(o), credited: !!o.credit,
    entry: { name: plain(o.name), phone: plain(o.phone), email: plain(o.email), address: plain(o.address), teamName: plain(o.team),
             coOwners: coEmails_(o).map(function (e, i) { return { name: coNames_(o)[i] || '', email: e }; }),
             golfers: golfersFromList_(o.golfers), unknown: String(o.check || '').split(', ').filter(Boolean) }
  });
}

// Yellow on the Check Names cell and the Golfers cell while the team has unchecked write-ins; cleared otherwise.
function shadeCheck_(E, row, names) {
  if (!E.c.check) return;
  var bg = names ? CHECK_SHADE : null;
  try { E.sh.getRange(row, E.c.check).setBackground(bg); E.sh.getRange(row, E.c.golfers).setBackground(bg); } catch (x) {}
}

// Replaces an entry in place. Keeps its first-entered time, Entry ID, Paid box, Edit Code and
// anything Tom typed in "Duplicate Of Row".
function saveEdit_(E, row, vals, golfers) {
  var old = E.obj(E.sh.getRange(row, 1, 1, E.c.width).getValues()[0]);
  vals.edited = new Date();
  Object.keys(vals).forEach(function (k) { if (E.c[k]) E.sh.getRange(row, E.c[k]).setValue(vals[k]); });
  shadeCheck_(E, row, vals.check);
  var entryId = old.id, code = String(old.code);
  try {
    replaceLineup_(entryId, vals.team, golfers);
    updateStanding_(entryId, vals.team, vals.name, vals.points, golfers.length);
  } catch (x) {}
  var owe = oweFor_(old);
  var now = { email: vals.email, name: vals.name,
    coNames: vals.coNames === undefined ? old.coNames : vals.coNames, coEmails: vals.coEmails === undefined ? old.coEmails : vals.coEmails };
  try { sendConfirmation_(allEmails_(now), ownerNames_(now), vals.team, vals.golfers, vals.points, code, true, { paid: old.paid === true, owe: owe, text: String(old.credit || '') }); } catch (x) {}
  try { refreshCommish_(); } catch (x) {}
  // Tell any address that was taken off the team, so a forwarded link can't quietly take it.
  var kept = allEmails_(now).map(function (e) { return e.toLowerCase(); });
  var dropped = allEmails_(old).filter(function (e) { return kept.indexOf(e.toLowerCase()) < 0; });
  if (dropped.length) {
    try {
      MailApp.sendEmail({ to: dropped.join(','), name: 'Fantasy Golf Tour', replyTo: CONTACT,
        subject: 'FGT team changed: ' + vals.team,
        body: 'The FGT team "' + old.team + '" was just changed and your email address is no longer on it. It now goes to ' +
          kept.join(', ') + '.\n\nIf that was not expected, write to ' + CONTACT + ' right away.\n\nFantasy Golf Tour' });
    } catch (x) {}
  }
  return json_({ ok: true, edited: true, paid: old.paid === true, owe: owe, credited: !!old.credit });
}

function replaceLineup_(entryId, team, golfers) {
  var sh = tab_('Lineups'), last = sh.getLastRow(), id = String(entryId);
  if (last > 1) {
    var ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (var i = ids.length - 1; i >= 0; i--) {
      if (String(ids[i][0]) !== id) continue;
      var end = i;
      while (i > 0 && String(ids[i - 1][0]) === id) i--;
      var n = end - i + 1;
      // A sheet can't lose all its non-frozen rows, so keep a spare one at the bottom.
      if (sh.getMaxRows() - n < 2) sh.insertRowsAfter(sh.getMaxRows(), 1);
      sh.deleteRows(i + 2, n);
    }
  }
  addLineup_(entryId, team, golfers);
}

function updateStanding_(entryId, team, name, total, count) {
  var sh = tab_('Standings'), last = sh.getLastRow();
  if (last > 1) {
    var ids = sh.getRange(2, 2, last - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === String(entryId)) {
        sh.getRange(i + 2, 3, 1, 4).setValues([[team, name, total, count]]);
        return;
      }
    }
  }
  addStanding_(entryId, team, name, total, count);
}

// "Lost your link?": emails the edit links for every team entered with this address. The page always gets the same
// answer, so it can't be used to find out who entered. At most one email per address every 10 minutes.
function sendLinks_(d) {
  var email = clean_(d.email).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json_({ ok: false, error: 'Enter a valid email address.' });
  var answer = json_({ ok: true, message: 'If a team was entered with that email, its link is on the way. Check spam too.' });
  var cache = CacheService.getScriptCache(), ck = 'links:' + email.slice(0, 200);
  if (cache.get(ck)) return answer;
  cache.put(ck, '1', 600);
  var E = entries_(), mine = [];
  E.rows().forEach(function (r, i) {
    var o = E.obj(r);
    if (!o.team || !allEmails_(o).some(function (e) { return e.toLowerCase() === email; })) return;
    var code = String(o.code || '');
    if (!code) { code = newCode_(); E.sh.getRange(i + 2, E.c.code).setValue(code); }
    mine.push({ team: String(o.team).replace(/^'/, ''), name: String(o.name), code: code });
  });
  if (!mine.length) return answer;
  var first = mine[0].name.split(' ')[0];
  var body = ['Hi ' + first + ',', '', 'Here ' + (mine.length === 1 ? 'is the private link' : 'are the private links') +
      ' to change your Fantasy Golf Tour ' + (mine.length === 1 ? 'team' : 'teams') + ' until entries close:', '']
    .concat(mine.map(function (m) { return m.team + ': ' + editLink_(m.code); }))
    .concat(['', 'Keep these to yourself: anyone with a link can change that team.',
      'Didn\'t ask for this? You can ignore it. Questions: ' + CONTACT + '.', '', 'Fantasy Golf Tour']).join('\n');
  try {
    MailApp.sendEmail({ to: email, subject: 'Your FGT edit ' + (mine.length === 1 ? 'link' : 'links'),
      body: body, name: 'Fantasy Golf Tour', replyTo: CONTACT });
  } catch (x) {}
  return answer;
}

// Menu: shows the edit link for the row selected in the Entries tab (to send to a player by hand).
function showEditLink() {
  var ui = SpreadsheetApp.getUi(), sh = SpreadsheetApp.getActiveSheet();
  var row = sh.getActiveRange() ? sh.getActiveRange().getRow() : 0;
  var E = sh.getName() === SHEET_NAME ? entries_() : null;
  if (!E || row < 2 || !sh.getRange(row, E.c.team).getValue()) {
    ui.alert('Click a cell in a team\'s row on the Entries tab first.'); return;
  }
  var code = String(sh.getRange(row, E.c.code).getValue() || '');
  if (!code) { code = newCode_(); sh.getRange(row, E.c.code).setValue(code); }
  ui.alert('Edit link for ' + sh.getRange(row, E.c.team).getValue(),
    editLink_(code) + '\n\nSend it only to that team\'s owner: anyone with the link can change the team until entries close.',
    ui.ButtonSet.OK);
}

// ---- Extra tabs -------------------------------------------------------------------------------

function onOpen() {
  SpreadsheetApp.getUi().createMenu('FGT')
    .addItem('Set up tabs', 'setupSheets')
    .addItem('Refresh Golfers tab', 'refreshGolfers')
    .addItem('Update event scores', 'refreshEventScores')
    .addItem('Rebuild Lineups and Standings', 'rebuildLineupsAndStandings')
    .addItem('Send me a test confirmation email', 'sendTestConfirmation')
    .addItem('Show the edit link for the selected team', 'showEditLink')
    .addItem('Make a late-entry link (after the deadline)', 'makeLateLink')
    .addSeparator()
    .addItem('Refresh the Commish tabs', 'refreshCommish')
    .addItem('Turn on new team alerts', 'turnOnTeamAlerts')
    .addItem('Set the commissioner page code', 'setCommishCode')
    .addItem('Apply heldover credits (Credits tab)', 'applyCredits')
    .addSeparator()
    .addItem('Email me the unpaid list', 'emailUnpaidList')
    .addItem('Turn on weekly unpaid list (Mondays)', 'turnOnWeeklyUnpaidList')
    .addItem('Back up the Sheet now', 'backupNow')
    .addItem('Turn on weekly backups', 'turnOnWeeklyBackups')
    .addSeparator()
    .addItem('Test the GitHub timer token', 'testGithubTimer')
    .addItem('Turn on the live and results timer', 'turnOnTimer')
    .addSeparator()
    .addItem('Email me the latest weekly winners (private)', 'emailLatestWinners')
    .addItem('Email me the latest weekly recap (beehiiv)', 'emailLatestRecap')
    .addItem('Email me new entrants for beehiiv (CSV)', 'emailNewEntrantsCsv')
    .addToUi();
  try { refreshCommish_(); } catch (x) {} // so the Commish tabs are current whenever the Sheet is opened
}

function tab_(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    var h = TABS[name];
    sh = ss.insertSheet(name);
    sh.appendRow(h);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, h.length).setFontWeight('bold');
  }
  return sh;
}

// Safe to run any time: creates missing tabs, adds the Entry ID header, fills the Golfers tab.
function sendConfirmation_(email, name, team, list, total, code, edited, credit) {
  var first = String(name).split(' & ').map(function (n) { return n.split(' ')[0]; }).join(' and ');
  var to = [].concat(email).join(',');
  var body = [
    'Hi ' + first + ',',
    '',
    edited ? 'Your Fantasy Golf Tour team has been changed. Here is your team now:'
           : 'Your Fantasy Golf Tour team is in. Here is what we received:',
    '',
    'Team name: ' + team,
    'Golfers: ' + list,
    'Points used: ' + total + ' of ' + BUDGET,
    '',
    feeLine_(credit),
    '',
    code ? 'Want to change it? Use your private link until entries close (then the team is final):\n' + editLink_(code) +
      '\nKeep this link to yourself: anyone with it can change your team.'
         : 'Your team is final once entries close.',
    '',
    'Follow the season at ' + TRACKER_URL,
    'Questions or a mistake in your team? Reply to this email or write to ' + CONTACT + '.',
    '',
    'Good luck!',
    'Fantasy Golf Tour'
  ].join('\n');
  MailApp.sendEmail({ to: to, subject: (edited ? 'FGT team changed: ' : 'FGT entry received: ') + team, body: body, name: 'Fantasy Golf Tour', replyTo: CONTACT });
}

// Sends one test confirmation to the script owner's own address, so Tom can see the email and approve Gmail access.
function sendTestConfirmation() {
  var me = Session.getEffectiveUser().getEmail();
  sendConfirmation_(me, 'Test Player', 'Test Team (not a real entry)', 'Scottie Scheffler (6), Chad Ramey (3)', 9,
    '00000000000000000000000000000000', false);
  SpreadsheetApp.getUi().alert('Test email sent to ' + me + '.');
}

// ---- Heldover winnings (Tom, Nov 30 2026) ------------------------------------------------------------
// Some players left 2026 winnings in the pot to pay for 2027 teams. Tom lists them on the private "Credits" tab:
// Owner, # Teams Heldover (decimals allowed: 3.7 = three teams plus $70 toward a fourth), Email, Email 2, Notes.
// Columns are found by header text (any header with "heldover", any with "email"), so his own sheet pastes in as is.
// A team entered with one of those emails takes the credit left after that group's earlier teams, in entry order:
// fully covered = Paid ticked and Entries "Credit" says so; partly covered = "owes $30", Paid left blank.
// The confirmation page and email say "already paid" (or the amount still owed) instead of the full Venmo request.
var CREDITS_TAB = 'Credits', CREDITS_HEAD = ['Owner', '# Teams Heldover', 'Email', 'Email 2', 'Notes'];

function creditsTab_(make) {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(CREDITS_TAB);
  if (!sh && make) {
    sh = ss.insertSheet(CREDITS_TAB);
    sh.getRange(1, 1, 1, CREDITS_HEAD.length).setValues([CREDITS_HEAD]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

// Every group on the Credits tab: { owner, credit, emails, has(email) }.
function creditGroups_() {
  var sh = creditsTab_(false);
  if (!sh || sh.getLastRow() < 2) return [];
  var v = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  var head = v[0].map(function (h) { return String(h).trim().toLowerCase(); });
  var cc = head.findIndex(function (h) { return /heldover|credit/.test(h); }), oc = head.findIndex(function (h) { return /owner|name/.test(h); });
  var ec = head.map(function (h, i) { return /e-?mail/.test(h) ? i : -1; }).filter(function (i) { return i >= 0; });
  if (cc < 0 || !ec.length) return [];
  return v.slice(1).map(function (r) {
    var emails = ec.map(function (i) { return String(r[i]).trim().toLowerCase(); }).filter(function (e) { return e.indexOf('@') > 0; });
    var g = { owner: oc >= 0 ? String(r[oc]).trim() : emails[0], credit: Number(r[cc]) || 0, emails: emails };
    g.has = function (e) { return emails.indexOf(String(e).trim().toLowerCase()) >= 0; };
    return g;
  }).filter(function (g) { return g.credit > 0 && g.emails.length; });
}

function creditGroup_(email) {
  try { return creditGroups_().filter(function (g) { return g.has(email); })[0] || null; } catch (x) { return null; }
}

// The credit for a group's team number n (0 = its first team). null = no credit left.
function creditFor_(g, n) {
  var left = Math.round((g.credit - n) * 100) / 100;
  if (left <= 0) return null;
  var covered = Math.round(Math.min(1, left) * ENTRY_FEE), owe = ENTRY_FEE - covered;
  return { covered: covered, owe: owe, left: Math.max(0, Math.round((left - 1) * 100) / 100),
           text: owe ? 'Heldover winnings: $' + covered + ' covered, owes $' + owe : 'Paid from heldover winnings' };
}

// What a team still owes: 0 once Paid is ticked, the amount in its Credit note if partly covered, else the full fee.
function oweFor_(o) {
  if (o.paid === true) return 0;
  var m = /owes \$(\d+)/.exec(String(o.credit || ''));
  return m ? Number(m[1]) : ENTRY_FEE;
}

function teamsLeft_(left) {
  var whole = Math.floor(left + 1e-9), extra = Math.round((left - whole) * ENTRY_FEE), out = [];
  if (whole) out.push(whole + ' more team' + (whole === 1 ? '' : 's'));
  if (extra) out.push('$' + extra + ' toward ' + (whole ? 'another' : 'one more team'));
  return out.join(', plus ');
}

// The entry-fee line of the confirmation email. credit: from creditFor_ (new team) or {paid, owe, text} (an edit).
function feeLine_(c) {
  var venmo = ' by Venmo to @' + VENMO_HANDLE + ' (please put your team name in the note).';
  if (!c) return 'Entry fee: $' + ENTRY_FEE + venmo;
  var held = c.covered > 0 || /heldover/i.test(c.text || '');
  if (c.paid === true || c.owe === 0) {
    var line = held ? 'Entry fee: already paid from the winnings you left in the pot last year. Nothing to send.'
                    : 'Entry fee: paid. Thanks!';
    if (c.left > 0) line += '\nYour heldover winnings still cover ' + teamsLeft_(c.left) + '.';
    return line;
  }
  if (held && c.owe < ENTRY_FEE) {
    return 'Entry fee: $' + (ENTRY_FEE - c.owe) + ' of it is covered by the winnings you left in the pot last year. ' +
      'Please send the remaining $' + c.owe + venmo;
  }
  return 'Entry fee: $' + ENTRY_FEE + venmo;
}

// Menu: applies the Credits tab to teams already entered (in entry order), for teams that came in before Tom filled
// it in. Never changes a team that already has a Credit note, and never unticks Paid. Reports what it did.
function applyCredits() {
  var ui = SpreadsheetApp.getUi();
  if (!creditsTab_(false)) {
    creditsTab_(true);
    ui.alert('Made a "Credits" tab. Paste your heldover list into it (Owner, # Teams Heldover, Email, Email 2, Notes), ' +
      'then run this again to credit teams already entered. New teams are credited as they come in.');
    return;
  }
  var groups = creditGroups_();
  if (!groups.length) { ui.alert('The Credits tab has no rows with a heldover number and an email yet.'); return; }
  var E = entries_(['credit', 'method']), rows = E.rows(), done = [], summary = [];
  groups.forEach(function (g) {
    var n = 0;
    rows.forEach(function (r, i) {
      var o = E.obj(r);
      var mine = o.team && teamGroup_(groups, o);
      if (!mine || mine.emails.join() !== g.emails.join()) return;
      var c = creditFor_(g, n++);
      if (!c || o.credit) return;
      E.sh.getRange(i + 2, E.c.credit).setValue(c.text);
      if (!c.owe) {
        E.sh.getRange(i + 2, E.c.paid).setValue(true);
        if (!o.method) E.sh.getRange(i + 2, E.c.method).setDataValidation(payMethodRule_()).setValue('Heldover');
      }
      done.push(o.team + ' (' + g.owner + '): ' + c.text + (o.paid === true ? '  [Paid was already ticked: check they did not also Venmo]' : ''));
    });
    summary.push(g.owner + ': ' + n + ' team' + (n === 1 ? '' : 's') + ' entered of ' + g.credit + ' heldover');
  });
  try { refreshCommish_(); } catch (x) {}
  ui.alert((done.length ? 'Credited ' + done.length + ' team' + (done.length === 1 ? '' : 's') + ':\n' + done.join('\n')
                        : 'No teams needed crediting.') + '\n\n' + summary.join('\n') +
    '\n\nTeams entered before this got the normal Venmo request in their confirmation email; you may want to tell them they are covered.');
}

// ---- Unpaid list (private: emailed only to the script owner) --------------------------------------

// Weekly unpaid list (Tom's #9): a Monday 9am trigger that emails the owner only once entries have closed
// (Settings B5 = Yes or the DEADLINE has passed) and only if someone still hasn't paid. Menu item installs it.
function weeklyUnpaidList() {
  if (!entriesClosed_()) return;
  emailUnpaidList({ skipIfNone: true });
}
function turnOnWeeklyUnpaidList() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'weeklyUnpaidList') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('weeklyUnpaidList').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(9).create();
  SpreadsheetApp.getUi().alert('Weekly unpaid list is on: Mondays about 9am, once entries are closed (Settings B5 = Yes or the deadline has passed), and only when someone still owes.');
}

// Emails the script owner every entry whose Paid box (Entries "Paid" column) is not ticked, oldest first.
function emailUnpaidList(opts) {
  opts = opts && typeof opts === 'object' && !opts.authMode ? opts : {};   // menu and trigger runs pass an event object
  var E = entries_();
  var tz = Session.getScriptTimeZone();
  var entered = E.rows().map(E.obj).filter(function (o) { return o.team; });
  var unpaid = entered.filter(function (o) { return o.paid !== true; });
  var lines = unpaid.map(function (o, i) {
    var when = o.time instanceof Date ? Utilities.formatDate(o.time, tz, 'MMM d') : '';
    return (i + 1) + '. ' + o.team + ' - ' + ownerNames_(o) + ' - ' + o.phone + ' - ' + allEmails_(o).join(', ') + (when ? ' (entered ' + when + ')' : '') +
      (o.dup ? ' [marked duplicate of row ' + o.dup + ']' : '') + (o.credit ? ' [' + o.credit + ']' : '');
  });
  if (opts.skipIfNone && !unpaid.length) return;
  var me = Session.getEffectiveUser().getEmail();
  var subject = 'FGT unpaid entries: ' + unpaid.length + ' of ' + entered.length;
  var body = unpaid.length
    ? ['Teams whose Paid box is not ticked (' + unpaid.length + ' of ' + entered.length + ' entries, ' +
        money_(unpaid.reduce(function (s, o) { return s + oweFor_(o); }, 0)) + ' outstanding):', '', lines.join('\n'), '',
       'Team - name - phone - email. Tick the Paid box in the Entries tab as Venmo payments come in.'].join('\n')
    : 'Everyone has paid: all ' + entered.length + ' entries have the Paid box ticked.';
  MailApp.sendEmail({ to: me, subject: subject, body: body, name: 'Fantasy Golf Tour' });
  try { SpreadsheetApp.getUi().alert('Sent to ' + me + ': ' + unpaid.length + ' unpaid of ' + entered.length + ' entries.'); } catch (x) {}
}

// ---- Commissioner tabs and new-team alerts (Tom, Nov 30 2026) ----------------------------------
// Two private tabs rebuilt from Entries: "Commish Teams" (one row per team, newest first) and "Commish Owners"
// (one row per person, grouped by email). They hold contact info like Entries, so they stay out of the dashboard
// feed (dashboardData_ never reads them). Rebuilt after every new team or edit, hourly by the alert timer, when the
// Sheet opens, and from the menu. Everything on them is a copy except the Paid boxes and Payment Method dropdowns on
// Commish Teams: changing one changes that team on Entries (onEdit), so Tom can work from this tab alone.

var COMMISH_TEAMS = 'Commish Teams', COMMISH_OWNERS = 'Commish Owners';
var TEAM_HEAD = ['Entered', 'Team Name', 'Owner', 'Phone', 'Email', 'Paid', 'Payment Method', 'Points', '# Golfers', 'Lineup',
                 'Check Names', 'Late Entry', 'Last Edited', 'Entry ID', 'Credit', 'Co-Owners', 'Co-Owner Emails'];
var OWNER_HEAD = ['Owner', 'Email', 'Phone', 'Address', 'Teams', 'Paid', 'Owed', 'Payment Methods', 'Team Names', 'First Entered', 'Co-Owners'];
function tcol_(h) { return TEAM_HEAD.indexOf(h) + 1; }
// Settings B7: New team alerts. "Each" = an email the moment a team comes in (plus the hourly check for changed
// teams), "Hourly" = one summary email per hour with anything new or changed, "Off" = none. Each uses two emails
// per entry (the player's confirmation plus Tom's), and Gmail allows about 100 a day, so Each falls back to the
// hourly summary when fewer than 25 emails are left for the day.
var ALERT_ROW = 7, ALERT_LABEL = 'New team alerts: Each, Hourly or Off';

function ms_(v) { return v instanceof Date ? v.getTime() : (v ? new Date(v).getTime() || 0 : 0); }
function ownerKey_(o) { return String(o.email || o.name).trim().toLowerCase(); }

function commishTab_(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

// Writes one Commish tab: a summary line in row 1, headers in row 2, data from row 3, with a filter for sorting.
function writeCommish_(sh, head, data, summary, fmt) {
  var f = sh.getFilter(); if (f) f.remove();
  sh.clear();
  sh.getRange(1, 1).setValue(summary).setFontWeight('bold');
  sh.getRange(2, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#eeeeee');
  sh.setFrozenRows(2);
  if (data.length) {
    var body = sh.getRange(3, 1, data.length, head.length);
    if (fmt) fmt(sh, data.length);
    body.setValues(data);
  }
  sh.getRange(2, 1, data.length + 1, head.length).createFilter();
}

function refreshCommish_() {
  var E = entries_();
  if (E.missing.length) return;
  var list = E.rows().map(E.obj).filter(function (o) { return o.team; });
  var paidN = list.filter(function (o) { return o.paid === true; }).length, unpaidN = list.length - paidN;
  var owed = list.reduce(function (s, o) { return s + oweFor_(o); }, 0);
  var owners = {}, order = [];
  list.forEach(function (o) {
    var k = ownerKey_(o);
    if (!owners[k]) { owners[k] = { teams: [], first: o }; order.push(k); }
    owners[k].teams.push(o);
  });
  var tz = Session.getScriptTimeZone(), now = Utilities.formatDate(new Date(), tz, 'MMM d, h:mm a');
  var freeN = list.filter(isCommishTeam_).length;
  var totals = list.length + ' teams from ' + order.length + ' owners · ' + paidN + ' paid (' + money_((paidN - freeN) * ENTRY_FEE) +
    (freeN ? '; ' + freeN + ' free Commish team' + (freeN === 1 ? '' : 's') : '') +
    ') · ' + unpaidN + ' unpaid (' + money_(owed) + ' owed) · updated ' + now;

  // Teams, newest first. Phone kept as text; Paid as checkboxes; Check Names shaded like on Entries.
  var teams = list.map(function (o, i) { o._i = i; return o; })
    .sort(function (a, b) { return ms_(b.time) - ms_(a.time) || b._i - a._i; }); // ties: lower row = newer
  var tRows = teams.map(function (o) {
    return [o.time, o.team, o.name, String(o.phone), o.email, o.paid === true, o.method || '', o.points, o.count, o.golfers,
            o.check || '', o.late || '', o.edited || '', o.id, o.credit || '',
            coNames_(o).join(', '), coEmails_(o).join(', ')];
  });
  var chk = tcol_('Check Names');
  writeCommish_(commishTab_(COMMISH_TEAMS), TEAM_HEAD, tRows,
    totals + '   (A copy of Entries: set Paid and Payment Method here or on Entries. Other changes go on Entries.)',
    function (sh, n) {
      sh.getRange(3, tcol_('Entered'), n, 1).setNumberFormat('mmm d, h:mm am/pm');
      sh.getRange(3, tcol_('Last Edited'), n, 1).setNumberFormat('mmm d, h:mm am/pm');
      sh.getRange(3, tcol_('Phone'), n, 1).setNumberFormat('@');
      sh.getRange(3, tcol_('Paid'), n, 1).insertCheckboxes();
      sh.getRange(3, tcol_('Payment Method'), n, 1).setDataValidation(payMethodRule_());
      sh.getRange(3, chk, n, 1).setBackgrounds(tRows.map(function (r) { return [r[chk - 1] ? CHECK_SHADE : null]; }));
      sh.getRange(3, tcol_('Lineup'), n, 1).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
    });

  // Owners, A-Z by name. Latest entry's phone and address; Owed = what their unpaid teams owe (heldover credit counted).
  var oRows = order.map(function (k) {
    var t = owners[k].teams, last = t[t.length - 1], paid = t.filter(function (o) { return o.paid === true; }).length;
    return [last.name, last.email, String(last.phone), last.address || '', t.length, paid,
            t.reduce(function (s, o) { return s + oweFor_(o); }, 0),
            t.map(function (o) { return o.method; }).filter(function (m, i, a) { return m && a.indexOf(m) === i; }).join(', '),
            t.map(function (o) { return o.team; }).join(', '), owners[k].first.time,
            t.reduce(function (all, o) { return all.concat(coNames_(o)); }, []).filter(function (n, i, a) { return a.indexOf(n) === i; }).join(', ')];
  }).sort(function (a, b) { return String(a[0]).localeCompare(String(b[0])); });
  writeCommish_(commishTab_(COMMISH_OWNERS), OWNER_HEAD, oRows, totals, function (sh, n) {
    sh.getRange(3, 3, n, 1).setNumberFormat('@');
    sh.getRange(3, 7, n, 1).setNumberFormat('$#,##0;-$#,##0;"-"');
    sh.getRange(3, 10, n, 1).setNumberFormat('mmm d, h:mm am/pm');
    sh.getRange(3, 7, n, 1).setFontColors(oRows.map(function (r) { return [r[6] > 0 ? '#c0392b' : null]; }));
  });
  try { refreshWinnersTab_(E); } catch (x) {}
}

function refreshCommish() {
  refreshCommish_();
  try { SpreadsheetApp.getUi().alert('Commish Teams and Commish Owners are up to date.'); } catch (x) {}
}

// Simple trigger. A Paid box or Payment Method changed on Commish Teams is copied to that team on Entries (matched by
// Entry ID). Picking a method for an unpaid team also ticks Paid. Any change on Entries rebuilds the Commish tabs.
function onEdit(e) {
  try {
    var sh = e.range.getSheet(), name = sh.getName(), r0 = e.range.getRow(), n = e.range.getNumRows();
    if (name === COMMISH_TEAMS) {
      var paidCol = tcol_('Paid'), methCol = tcol_('Payment Method'), idCol = tcol_('Entry ID');
      var c0 = e.range.getColumn(), c1 = e.range.getLastColumn();
      var hitPaid = c0 <= paidCol && c1 >= paidCol, hitMeth = c0 <= methCol && c1 >= methCol;
      if (r0 < 3 || (!hitPaid && !hitMeth)) return;
      var E = entries_(hitMeth ? ['method'] : null);
      if (!E.c.paid || !E.c.id || E.sh.getLastRow() < 2) return;
      var where = {};
      E.sh.getRange(2, E.c.id, E.sh.getLastRow() - 1, 1).getValues().forEach(function (v, i) { if (v[0]) where[v[0]] = i + 2; });
      var paid = sh.getRange(r0, paidCol, n, 1).getValues(), meth = sh.getRange(r0, methCol, n, 1).getValues();
      var ids = sh.getRange(r0, idCol, n, 1).getValues();
      ids.forEach(function (id, i) {
        var row = where[id[0]]; if (!row) return;
        var m = String(meth[i][0] || '').trim(), p = paid[i][0] === true || (hitMeth && !!m);
        if (hitPaid || p) E.sh.getRange(row, E.c.paid).setValue(p);
        if (hitMeth) E.sh.getRange(row, E.c.method).setDataValidation(payMethodRule_()).setValue(clean_(m));
      });
      refreshCommish_();
    } else if (name === COMMISH_WINNERS) {
      var poCol = WIN_HEAD.indexOf('Paid Out') + 1;
      if (r0 < 3 || e.range.getColumn() > poCol || e.range.getLastColumn() < poCol) return;
      var w = sh.getRange(r0, 1, n, WIN_HEAD.length).getValues(), evC = WIN_HEAD.indexOf('Event'), idC = WIN_HEAD.indexOf('Entry ID');
      var m = paidOut_();
      w.forEach(function (r) { if (r[evC] && r[idC]) { var k = winKey_(r[evC], r[idC]); if (r[poCol - 1] === true) m[k] = m[k] || today_(); else delete m[k]; } });
      savePaidOut_(m);
      refreshWinnersTab_();
    } else if (name === SHEET_NAME && r0 + n - 1 >= 2) {
      refreshCommish_();
    }
  } catch (x) {}
}

function alertMode_() {
  var v = String(tab_('Settings').getRange(ALERT_ROW, 2).getValue() || '').trim().toLowerCase();
  if (/^(off|no|none)/.test(v)) return 'off';
  if (/^(each|every|instant|yes)/.test(v)) return 'each';
  return 'hourly';
}

function teamLines_(o, owners) {
  var tz = Session.getScriptTimeZone(), when = o.time instanceof Date ? Utilities.formatDate(o.time, tz, 'MMM d, h:mm a') : '';
  var others = (owners[ownerKey_(o)] || []).filter(function (t) { return t !== o.team; });
  return [o.team + ' - ' + ownerNames_(o) + (when ? ' (' + when + ')' : ''),
    '   ' + o.phone + ' · ' + allEmails_(o).join(', '),
    '   ' + o.points + ' points, ' + o.count + ' golfers: ' + o.golfers,
    '   Paid: ' + (o.paid === true ? 'yes' + (o.method ? ', ' + o.method : '') : 'not yet') + (o.credit ? ' (' + o.credit + ')' : '') + (o.check ? ' · CHECK NAMES: ' + o.check : '') + (o.late ? ' · Late: ' + o.late : '') +
      (others.length ? ' · Also owns: ' + others.join(', ') : '')].join('\n');
}

// Emails the owner every team entered or changed since the last alert. ALERT_MARK (Script Property) is the newest
// Timestamp / Last Edited already reported, so nothing is sent twice and nothing is skipped. Returns teams reported.
function sendTeamAlerts_() {
  var props = PropertiesService.getScriptProperties(), mark = Number(props.getProperty('ALERT_MARK') || 0);
  var E = entries_();
  if (E.missing.length) return 0;
  var list = E.rows().map(E.obj).filter(function (o) { return o.team; });
  var newest = list.reduce(function (m, o) { return Math.max(m, ms_(o.time), ms_(o.edited)); }, mark);
  // First run, or alerts off: start from now, so turning them on never emails the teams already in.
  if (!mark || alertMode_() === 'off') { props.setProperty('ALERT_MARK', String(Math.max(newest, Date.now()))); return 0; }
  var fresh = list.filter(function (o) { return ms_(o.time) > mark; });
  var changed = list.filter(function (o) { return ms_(o.time) <= mark && ms_(o.edited) > mark; });
  if (!fresh.length && !changed.length) return 0;
  if (MailApp.getRemainingDailyQuota() < 5) return 0; // out of emails today; the next hourly check tries again

  var owners = {};
  list.forEach(function (o) { var k = ownerKey_(o); (owners[k] = owners[k] || []).push(o.team); });
  var paidN = list.filter(function (o) { return o.paid === true; }).length;
  var ss = SpreadsheetApp.getActiveSpreadsheet(), tab = ss.getSheetByName(COMMISH_TEAMS);
  var subject = fresh.length === 1 && !changed.length ? 'FGT new team: ' + fresh[0].team + ' (' + fresh[0].name + ')'
    : !fresh.length ? 'FGT: ' + changed.length + ' team' + (changed.length === 1 ? '' : 's') + ' changed'
    : 'FGT: ' + fresh.length + ' new team' + (fresh.length === 1 ? '' : 's') + (changed.length ? ', ' + changed.length + ' changed' : '');
  var parts = [];
  if (fresh.length) parts.push('NEW (' + fresh.length + ')\n\n' + fresh.map(function (o) { return teamLines_(o, owners); }).join('\n\n'));
  if (changed.length) parts.push('CHANGED BY THE PLAYER (' + changed.length + ')\n\n' +
    changed.map(function (o) { return teamLines_(o, owners); }).join('\n\n'));
  parts.push('Totals: ' + list.length + ' teams from ' + Object.keys(owners).length + ' owners · ' + paidN + ' paid · ' +
    (list.length - paidN) + ' unpaid (' + money_(list.reduce(function (s, o) { return s + oweFor_(o); }, 0)) + ' owed)');
  parts.push('On your phone: ' + COMMISH_URL + '\nCommish Teams tab: ' + ss.getUrl() + (tab ? '#gid=' + tab.getSheetId() : '') +
    '\nChange how often these come in Settings B7 (Each, Hourly or Off).');
  MailApp.sendEmail({ to: Session.getEffectiveUser().getEmail(), name: 'Fantasy Golf Tour', subject: subject, body: parts.join('\n\n') });
  props.setProperty('ALERT_MARK', String(newest));
  return fresh.length + changed.length;
}

// Hourly timer: alerts (Each and Hourly both use it to catch changes and anything held back) and a Commish refresh.
function teamAlertTick() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return;
  try {
    try { sendTeamAlerts_(); } catch (x) {}
    try { refreshCommish_(); } catch (x) {}
  } finally { lock.releaseLock(); }
}

function turnOnTeamAlerts() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'teamAlertTick') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('teamAlertTick').timeBased().everyHours(1).create();
  var set = tab_('Settings');
  if (set.getRange(ALERT_ROW, 1).getValue() !== ALERT_LABEL) set.getRange(ALERT_ROW, 1).setValue(ALERT_LABEL);
  if (!set.getRange(ALERT_ROW, 2).getValue()) set.getRange(ALERT_ROW, 2).setValue('Hourly');
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('ALERT_MARK')) props.setProperty('ALERT_MARK', String(Date.now()));
  refreshCommish_();
  SpreadsheetApp.getUi().alert('New team alerts are on (Settings B7 is "' + set.getRange(ALERT_ROW, 2).getValue() + '").\n\n' +
    'Each = an email for every new team. Hourly = one summary email an hour, only when something is new or changed. ' +
    'Off = none. Teams already entered are not emailed: see the Commish Teams tab.');
}

// ---- Commish weekly winners (Tom, Dec 1 2026) ------------------------------------------------------
// Private: every team that won weekly prize money, with the owner's phone, email and the way they paid the entry fee,
// so the commissioners can pay the prize back the same way. Three places: the "Commish Winners" tab (rebuilt with the
// other Commish tabs; its Paid Out boxes are the only thing typed there), an email to the owner when an event's
// results first arrive (again only if a later delivery changes the winners), and the Winners view on commish.html.
// Paid Out ticks live in Script Property PAID_OUT ({"event|entry id": "yyyy-mm-dd"}), so rebuilding never loses them.

var COMMISH_WINNERS = 'Commish Winners';
var WIN_HEAD = ['Finished', 'Event', 'Place', 'Team Name', 'Owner', 'Phone', 'Email', 'Payment Method', 'Prize',
                'Team Money', 'Paid Out', 'Paid Out On', 'Entry ID'];

function today_() { return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'); }
function winKey_(event, id) { return String(event).trim().toLowerCase() + '|' + String(id).trim(); }
function paidOut_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('PAID_OUT') || '{}') || {}; } catch (x) { return {}; }
}
function savePaidOut_(m) { PropertiesService.getScriptProperties().setProperty('PAID_OUT', JSON.stringify(m)); }
function cash_(n) { n = Number(n) || 0; return '$' + n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }); }
function ordinal_(n) { var s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

// Winners (prize > 0 on EventScores), newest event first, then by place. E: entries_() if the caller has it.
function weeklyWinners_(E) {
  E = E || entries_();
  var es = tab_('EventScores'), last = es.getLastRow();
  if (last < 2) return [];
  var byId = {};
  E.rows().map(E.obj).forEach(function (o) { if (o.id) byId[String(o.id)] = o; });
  var sched = {}, sch = tab_('Schedule'), tz = Session.getScriptTimeZone();
  if (sch.getLastRow() > 1) sch.getRange(2, 1, sch.getLastRow() - 1, 7).getValues().forEach(function (r) {
    if (r[0]) sched[String(r[0]).trim().toLowerCase()] = {
      finish: r[1] instanceof Date ? Utilities.formatDate(r[1], tz, 'yyyy-MM-dd') : String(r[1] || ''), type: String(r[6] || 'regular') };
  });
  var done = paidOut_(), order = [];
  var list = es.getRange(2, 1, last - 1, 7).getValues().filter(function (r) { return r[0] && Number(r[6]) > 0; }).map(function (r) {
    var ev = String(r[0]).trim(), o = byId[String(r[1])] || {}, s = sched[ev.toLowerCase()] || {}, k = winKey_(ev, r[1]);
    if (order.indexOf(ev) < 0) order.push(ev);
    return { event: ev, finish: s.finish || '', type: s.type || 'regular', rank: Number(r[4]) || 0, id: String(r[1]),
             team: String(r[2]), owner: ownerNames_(o), phone: String(o.phone || ''), email: allEmails_(o).join(', '),
             method: String(o.method || ''), prize: Number(r[6]) || 0, money: Number(r[3]) || 0, paidOut: done[k] || '' };
  });
  list.forEach(function (w) {
    var tied = list.filter(function (x) { return x.event === w.event && x.rank === w.rank; }).length > 1;
    w.place = tied ? 'T' + w.rank : ordinal_(w.rank);
  });
  return list.sort(function (a, b) {
    return (b.finish > a.finish ? 1 : b.finish < a.finish ? -1 : order.indexOf(b.event) - order.indexOf(a.event)) || a.rank - b.rank;
  });
}

function winnerTotals_(list) {
  var won = 0, out = 0;
  list.forEach(function (w) { won += w.prize; if (w.paidOut) out += w.prize; });
  return { won: won, out: out, left: Math.round((won - out) * 100) / 100 };
}

function refreshWinnersTab_(E) {
  var list = weeklyWinners_(E), t = winnerTotals_(list);
  var rows = list.map(function (w) {
    return [w.finish, w.event, w.place, w.team, w.owner, w.phone, w.email, w.method, w.prize, w.money, !!w.paidOut, w.paidOut, w.id];
  });
  var summary = list.length ? list.length + ' weekly prizes · ' + cash_(t.won) + ' won · ' + cash_(t.out) + ' paid out · ' +
      cash_(t.left) + ' still to pay   (Tick Paid Out once you have sent a prize. Pay it back the way they paid: Payment Method.)'
    : 'No weekly winners yet. Winners appear here when an event\'s results come in.';
  writeCommish_(commishTab_(COMMISH_WINNERS), WIN_HEAD, rows, summary, function (sh, n) {
    sh.getRange(3, 6, n, 1).setNumberFormat('@');
    sh.getRange(3, 9, n, 2).setNumberFormat('$#,##0.##');
    sh.getRange(3, 11, n, 1).insertCheckboxes();
    sh.getRange(3, 1, n, WIN_HEAD.length).setBackgrounds(rows.map(function (r) {
      var c = r[10] ? null : '#fdecea'; return WIN_HEAD.map(function () { return c; });
    }));
  });
}

// Email lines for one winner.
function winnerLines_(w) {
  var how = !w.method ? 'Payment method not set on the Commish tabs: ask how they want it.'
    : /^(heldover|commish)$/i.test(w.method) ? 'Entry fee: ' + w.method + ' (no money sent in): ask how they want it.'
    : 'Paid the entry fee by ' + w.method + ': pay the prize back by ' + w.method + '.';
  return [w.place + '  ' + w.team + ' - ' + (w.owner || '(owner not found on Entries)'),
    '   Prize ' + cash_(w.prize) + ' · team money ' + cash_(w.money),
    '   ' + [w.phone, w.email].filter(String).join(' · '),
    '   ' + how + (w.paidOut ? ' (Paid out ' + w.paidOut + ')' : '')].join('\n');
}

function sendWinners_(event, corrected) {
  var all = weeklyWinners_(), key = String(event).trim().toLowerCase();
  var mine = all.filter(function (w) { return w.event.toLowerCase() === key; });
  if (!mine.length) return null;
  var earlier = all.filter(function (w) { return w.event.toLowerCase() !== key && !w.paidOut; });
  var me = Session.getEffectiveUser().getEmail(), ss = SpreadsheetApp.getActiveSpreadsheet(), tab = ss.getSheetByName(COMMISH_WINNERS);
  var parts = [(corrected ? 'CORRECTED: the winners changed after a later results update.\n\n' : '') +
    mine[0].event + (mine[0].finish ? ' (finished ' + mine[0].finish + ')' : '') + '\n\n' + mine.map(winnerLines_).join('\n\n')];
  if (earlier.length) parts.push('STILL TO PAY OUT FROM EARLIER WEEKS (' + earlier.length + ', ' + cash_(winnerTotals_(earlier).won) + ')\n\n' +
    earlier.map(function (w) { return w.event + ': ' + winnerLines_(w); }).join('\n\n'));
  parts.push('Tick Paid Out once sent: on your phone (' + COMMISH_URL + ', Winners) or the Commish Winners tab: ' + ss.getUrl() +
    (tab ? '#gid=' + tab.getSheetId() : '') + '\n\nPrivate: contact info. Do not forward to the league.');
  MailApp.sendEmail({ to: me, name: 'Fantasy Golf Tour', body: parts.join('\n\n'),
    subject: 'FGT payout' + (corrected ? ' (corrected)' : '') + ': ' + mine[0].event + ' - ' +
      mine.map(function (w) { return w.team + ' (' + (w.owner || '?') + ') ' + cash_(w.prize); }).join(', ') });
  return me;
}

// Once per event, and again only if a later results delivery changes who won or how much.
function maybeSendWinners_(event) {
  var props = PropertiesService.getScriptProperties(), k = 'WINNERS_SENT:' + String(event).trim().toLowerCase().slice(0, 200);
  var sig = weeklyWinners_().filter(function (w) { return w.event.toLowerCase() === String(event).trim().toLowerCase(); })
    .map(function (w) { return w.id + ':' + w.prize; }).sort().join(',');
  var before = props.getProperty(k);
  if (!sig || before === sig) return;
  if (sendWinners_(event, !!before)) props.setProperty(k, sig);
}

// Menu: the private winner email for the latest event with winners.
function emailLatestWinners() {
  var list = weeklyWinners_(), ui = SpreadsheetApp.getUi();
  if (!list.length) { ui.alert('No weekly winners yet (no event has prize money on EventScores).'); return; }
  var me = sendWinners_(list[0].event, false);
  ui.alert('Winners for ' + list[0].event + ' sent to ' + me + '.');
}

// Phone page: tick or untick one prize as paid out.
function commishPaidOut_(d) {
  var bad = commishAuth_(d.code);
  if (bad) return json_(bad);
  if (!d.event || !d.id) return json_({ ok: false, error: 'Missing event or team.' });
  var m = paidOut_(), k = winKey_(d.event, d.id);
  if (d.on === true) m[k] = m[k] || today_(); else delete m[k];
  savePaidOut_(m);
  try { refreshWinnersTab_(); } catch (x) {}
  return json_({ ok: true, event: String(d.event), id: String(d.id), paidOut: m[k] || '' });
}

// ---- Commissioner phone page (site/commish.html) -------------------------------------------------
// The page is public but holds no data: it sends Tom's commissioner code (in the request body, never the URL) and
// gets the teams back only if the code matches Script Property COMMISH_CODE (set from the FGT menu). After
// COMMISH_MAX_FAILS wrong codes in 10 minutes, every try (even the right code) is refused for 10 minutes.

var COMMISH_URL = 'https://fgt-mt.com/commish.html', COMMISH_MAX_FAILS = 10;

function commishAuth_(code) {
  var want = PropertiesService.getScriptProperties().getProperty('COMMISH_CODE');
  if (!want) return { ok: false, notSetUp: true, error: 'No commissioner code is set. In the Sheet: FGT > Set the commissioner page code.' };
  var cache = CacheService.getScriptCache(), fails = Number(cache.get('COMMISH_FAILS') || 0);
  if (fails >= COMMISH_MAX_FAILS) return { ok: false, locked: true, error: 'Too many wrong codes. Try again in 10 minutes.' };
  if (typeof code !== 'string' || code.trim() !== want) {
    cache.put('COMMISH_FAILS', String(fails + 1), 600);
    return { ok: false, badCode: true, error: 'That code is not right.' };
  }
  return null;
}

function golferList_(s) {
  var out = [], re = /([^,(]+?)\s*\((\d)\)/g, m;
  while ((m = re.exec(String(s || '')))) out.push({ n: m[1].trim(), p: Number(m[2]) });
  return out;
}

function commishData_(d) {
  var bad = commishAuth_(d.code);
  if (bad) return json_(bad);
  var E = entries_();
  var teams = E.rows().map(E.obj).filter(function (o) { return o.team; }).map(function (o) {
    return { id: String(o.id), team: String(o.team), owner: String(o.name), email: String(o.email), phone: String(o.phone),
             coNames: coNames_(o), coEmails: coEmails_(o),
             paid: o.paid === true, points: Number(o.points) || 0, golfers: golferList_(o.golfers),
             entered: o.time instanceof Date ? o.time.toISOString() : String(o.time || ''),
             edited: o.edited instanceof Date ? o.edited.toISOString() : '', check: String(o.check || ''), late: String(o.late || ''),
             credit: String(o.credit || ''), owe: oweFor_(o), method: String(o.method || '') };
  });
  var winners = [];
  try { winners = weeklyWinners_(E); } catch (x) {}
  return json_({ ok: true, fee: ENTRY_FEE, closed: entriesClosed_(), teams: teams, methods: PAY_METHODS, winners: winners });
}

// Sets a team's Paid box and, when the page sends one, its Payment Method ('' clears it).
function commishPaid_(d) {
  var bad = commishAuth_(d.code);
  if (bad) return json_(bad);
  var hasMethod = typeof d.method === 'string';
  var E = entries_(hasMethod ? ['method'] : null);
  if (!E.c.paid || !E.c.id) return json_({ ok: false, error: 'The Entries tab needs Paid and Entry ID columns.' });
  var ids = E.sh.getLastRow() < 2 ? [] : E.sh.getRange(2, E.c.id, E.sh.getLastRow() - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(d.id) && d.id) {
      E.sh.getRange(i + 2, E.c.paid).setValue(d.paid === true);
      var method = E.c.method ? String(E.sh.getRange(i + 2, E.c.method).getValue() || '') : '';
      if (hasMethod) {
        method = clean_(d.method).slice(0, 40);
        E.sh.getRange(i + 2, E.c.method).setDataValidation(payMethodRule_()).setValue(method);
      }
      try { refreshCommish_(); } catch (x) {}
      return json_({ ok: true, id: String(d.id), paid: d.paid === true, method: method });
    }
  }
  return json_({ ok: false, error: 'That team was not found (deleted from Entries?). Reload the page.' });
}

// Menu: set the code Tom types on the phone page. Blank = a random one. Changing it signs out every device.
function setCommishCode() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Commissioner page code', 'Type a code of at least 8 characters for ' + COMMISH_URL +
    ', or leave it blank for a random one. Changing it signs out every phone that remembered the old code.', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var code = r.getResponseText().trim();
  if (!code) {
    var abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', b = Utilities.getUuid().replace(/-/g, '');
    for (var i = 0; i < 12; i++) code += abc[parseInt(b.substr(i * 2, 2), 16) % abc.length] + (i === 3 || i === 7 ? '-' : '');
  }
  if (code.length < 8) { ui.alert('Too short: use at least 8 characters. Nothing was changed.'); return; }
  PropertiesService.getScriptProperties().setProperty('COMMISH_CODE', code);
  CacheService.getScriptCache().remove('COMMISH_FAILS');
  ui.alert('Commissioner code saved:\n\n' + code + '\n\nOpen ' + COMMISH_URL + ' on your phone and type it once ' +
    '(it can remember it on that phone). Keep it to yourself: it shows everyone\'s contact info.');
}

// ---- Backups (copies of the whole Sheet in a private Drive folder) --------------------------------

var BACKUP_FOLDER = 'FGT Sheet backups', BACKUPS_KEPT = 12;

// Saves a dated copy of the whole Sheet in the "FGT Sheet backups" folder in the owner's Drive and keeps the newest 12.
// The copies include the Entries tab (contact info), so they stay private like the Sheet. To restore, open a copy and
// copy the tab or rows you need back into the real Sheet (the website keeps writing to the real one only).
function backupSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var props = PropertiesService.getScriptProperties(), folder = null, id = props.getProperty('BACKUP_FOLDER_ID');
  try { if (id) { folder = DriveApp.getFolderById(id); if (folder.isTrashed()) folder = null; } } catch (x) { folder = null; }
  if (!folder) {
    var found = DriveApp.getFoldersByName(BACKUP_FOLDER);
    folder = found.hasNext() ? found.next() : DriveApp.createFolder(BACKUP_FOLDER);
    props.setProperty('BACKUP_FOLDER_ID', folder.getId());
  }
  var stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HHmm');
  var name = ss.getName() + ' backup ' + stamp;
  DriveApp.getFileById(ss.getId()).makeCopy(name, folder);
  var copies = [], it = folder.getFiles();
  while (it.hasNext()) { var f = it.next(); if (f.getName().indexOf(ss.getName() + ' backup ') === 0) copies.push(f); }
  copies.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  copies.slice(BACKUPS_KEPT).forEach(function (f) { f.setTrashed(true); });
  return name;
}

function backupNow() {
  var name = backupSheet();
  SpreadsheetApp.getUi().alert('Saved "' + name + '" in the Drive folder "' + BACKUP_FOLDER + '" (the newest ' + BACKUPS_KEPT + ' are kept).');
}

// Installs one weekly trigger: Tuesday about 3am, after the Sunday/Monday results runs. Safe to run again.
function turnOnWeeklyBackups() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'backupSheet') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('backupSheet').timeBased().onWeekDay(ScriptApp.WeekDay.TUESDAY).atHour(3).create();
  var name = backupSheet();
  SpreadsheetApp.getUi().alert('Weekly backups are on (Tuesdays about 3am). First copy saved now: "' + name + '" in "' + BACKUP_FOLDER + '".');
}

// ---- Weekly recap for the beehiiv newsletter ---------------------------------------------------
// beehiiv's free plan can't take posts from a script, so the recap is emailed to the owner to paste into a new post.
// Built only from dashboardData_() (the public feed): team names, no names, emails or phones of people.

function money_(n) { return '$' + Math.round(Number(n) || 0).toLocaleString('en-US'); }
function esc_(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

// The best team money could have bought with hindsight: the golfers whose earnings add up to the most within the
// 25-point budget (0/1 knapsack). money: {golfer: earnings}; pts: {fold_(golfer): points}, anyone missing = 1 point
// (the write-in rule). Returns { total, golfers: [{g, pts, m}] } with golfers most money first.
function perfectLineup_(money, pts) {
  var items = Object.keys(money).filter(function (g) { return money[g] > 0; }).map(function (g) {
    return { g: g, pts: pts[fold_(g)] || 1, m: money[g] };
  }).sort(function (a, b) { return b.m - a.m || a.g.localeCompare(b.g); });
  var B = BUDGET, best = [], take = [];
  for (var b = 0; b <= B; b++) best.push(0);
  items.forEach(function (it, i) {
    take.push([]);
    for (var b = B; b >= it.pts; b--) {
      var v = best[b - it.pts] + it.m;
      if (v > best[b] + 0.001) { best[b] = v; take[i][b] = true; }
    }
  });
  var golfers = [], left = B;
  for (var i = items.length - 1; i >= 0; i--) if (take[i][left]) { golfers.push(items[i]); left -= items[i].pts; }
  golfers.sort(function (a, b) { return b.m - a.m; });
  return { total: golfers.reduce(function (s, x) { return s + x.m; }, 0), golfers: golfers };
}

// Returns { subject, text, html } for one event, or null if it has no scores yet.
function buildRecap_(event) {
  SpreadsheetApp.flush();   // make sure the EventScores formulas just written are calculated
  var d = dashboardData_();
  var key = String(event).trim().toLowerCase();
  var sched = d.schedule.filter(function (e) { return e.counts === 'Yes'; })
    .sort(function (a, b) { return a.finish < b.finish ? -1 : a.finish > b.finish ? 1 : 0; });
  var me = sched.filter(function (e) { return e.event.toLowerCase() === key; })[0];
  var rows = d.eventScores.filter(function (r) { return r.event.toLowerCase() === key; });
  var hasResults = d.results.some(function (r) { return r.event.toLowerCase() === key; });
  if (!rows.length && !hasResults) return null;   // no teams yet still gets a recap (story and golfers), e.g. for a test
  var finish = me ? me.finish : '', type = me ? me.type : 'regular';
  var week = me ? sched.indexOf(me) + 1 : 0;

  // This event, best first. Ranks are recomputed from money so ties share a place.
  rows.sort(function (a, b) { return b.earnings - a.earnings; });
  var place = function (list, v) { return 1 + list.filter(function (x) { return x > v; }).length; };
  var evMoney = rows.map(function (r) { return r.earnings; });
  var winners = rows.filter(function (r) { return r.earnings > 0 && r.earnings === rows[0].earnings; });   // [] when no teams
  var second = type === 'major' ? rows.filter(function (r) { return r.prize > 0 && winners.indexOf(r) < 0; }) : [];

  // Season totals through this event and through the event before, for standings and movers.
  var order = {}; sched.forEach(function (e, i) { order[e.event.toLowerCase()] = i; });
  var myIdx = key in order ? order[key] : 1e9;
  var now = {}, before = {}, wins = {}, winnings = {};
  d.eventScores.forEach(function (r) {
    var i = r.event.toLowerCase() in order ? order[r.event.toLowerCase()] : -1;
    if (i > myIdx || (i < 0 && myIdx < 1e9)) return;   // only scheduled FGT events count (skips old test events like Austin)
    now[r.team] = (now[r.team] || 0) + r.earnings;
    if (i < myIdx) before[r.team] = (before[r.team] || 0) + r.earnings;
    winnings[r.team] = (winnings[r.team] || 0) + (r.prize || 0);
    if (r.share > 0) wins[r.team] = (wins[r.team] || 0) + 1;
  });
  var teams = Object.keys(now);
  var nowVals = teams.map(function (t) { return now[t]; }), befVals = teams.map(function (t) { return before[t] || 0; });
  var hadBefore = Object.keys(before).length > 0;
  var table = teams.map(function (t) {
    var r = place(nowVals, now[t]), b = place(befVals, before[t] || 0);
    return { team: t, total: now[t], rank: r, move: hadBefore ? b - r : 0, wins: wins[t] || 0, winnings: winnings[t] || 0 };
  }).sort(function (a, b) { return a.rank - b.rank || a.team.localeCompare(b.team); });
  var climber = hadBefore ? table.slice().sort(function (a, b) { return b.move - a.move; })[0] : null;

  // Season leader after each scheduled event up to this one, to call out a change at the top (or how long it has held).
  var run = {}, leadersBy = [];
  sched.forEach(function (e, i) {
    if (i > myIdx) return;
    var evRows = d.eventScores.filter(function (r) { return r.event.toLowerCase() === e.event.toLowerCase(); });
    if (!evRows.length) return;
    evRows.forEach(function (r) { run[r.team] = (run[r.team] || 0) + r.earnings; });
    var top = Math.max.apply(null, Object.keys(run).map(function (t) { return run[t]; }));
    leadersBy.push(Object.keys(run).filter(function (t) { return run[t] === top && top > 0; }).sort());
  });
  var leadNow = leadersBy.length ? leadersBy[leadersBy.length - 1] : [], leadPrev = leadersBy.length > 1 ? leadersBy[leadersBy.length - 2] : null;
  var streak = 0;
  for (var li = leadersBy.length - 1; li >= 0 && leadersBy[li].join('|') === leadNow.join('|'); li--) streak++;
  var both = function (l) { return l.join(' and '); };
  var leadLine = !leadNow.length ? '' : !leadPrev ? both(leadNow) + (leadNow.length > 1 ? ' share' : ' has') + ' the early season lead.'
    : leadNow.join('|') !== leadPrev.join('|')
      ? 'New season leader: ' + both(leadNow) + (leadNow.length > 1 ? ' now share the top spot' : ' takes over the top spot') + (leadPrev.length ? ' from ' + both(leadPrev.filter(function (t) { return leadNow.indexOf(t) < 0; })) : '') + '.'
      : both(leadNow) + (leadNow.length > 1 ? ' stay level' : ' stays') + ' on top of the season standings (' + streak + ' weeks running).';
  leadLine = leadLine.replace(' from .', '.');

  // How many teams picked each golfer, counted straight from the Lineups tab (counts only, no team names), so the
  // recap always has them even while the public feed still hides lineups.
  var picks = {}, ptsOf = {}, lin = tab_('Lineups');
  if (lin.getLastRow() > 1) lin.getRange(2, 3, lin.getLastRow() - 1, 2).getValues().forEach(function (r) {
    if (r[0]) { var g = fold_(r[0]); picks[g] = (picks[g] || 0) + 1; if (Number(r[1])) ptsOf[g] = Number(r[1]); }
  });
  var lowRds = []; try { lowRds = JSON.parse(PropertiesService.getScriptProperties().getProperty('LOWROUNDS:' + key.slice(0, 200)) || '[]'); } catch (x) {}
  var story = PropertiesService.getScriptProperties().getProperty('STORY:' + key.slice(0, 200)) || '';

  // Top golfers this week, with how many teams picked them.
  var golfers = d.results.filter(function (r) { return r.event.toLowerCase() === key && r.earnings > 0; })
    .sort(function (a, b) { return b.earnings - a.earnings; }).slice(0, 5);

  var next = sched.filter(function (e) { return e.finish > finish; })[0];
  var nextPrize = next ? (d.prizes[next.type] || d.prizes.regular || [0])[0] : 0;
  var label = { major: 'Major', signature: 'Signature Event', players: 'The Players', playoff: 'FedExCup Playoffs', regular: '' };
  var prizeNow = (d.prizes[type] || d.prizes.regular || [0]);

  // Plain lines (text) and the same as simple HTML (pastes cleanly into the beehiiv editor).
  var H = [], T = [];
  var h2 = function (s) { H.push('<h2 style="margin:22px 0 6px">' + esc_(s) + '</h2>'); T.push('', s.toUpperCase()); };
  var p = function (s) { H.push('<p style="margin:6px 0">' + esc_(s) + '</p>'); T.push(s); };
  // Ranked lines with their real place (ties show T2, T2, 4 ...), written out rather than as a numbered list.
  var ranked = function (items) { H.push('<p style="margin:6px 0">' + items.map(esc_).join('<br>') + '</p>'); items.forEach(function (i) { T.push(i); }); };
  var ol = function (items) { H.push('<ol style="margin:6px 0 6px 20px;padding:0">' + items.map(function (i) { return '<li>' + esc_(i) + '</li>'; }).join('') + '</ol>');
    items.forEach(function (i, k) { T.push((k + 1) + '. ' + i); }); };

  var title = (week ? 'Week ' + week + ': ' : '') + event;
  // A little snark (Tom): each line picks one of a few phrasings, chosen by the event name so a resend reads the same.
  var seed = 0; for (var si = 0; si < event.length; si++) seed = (seed * 31 + event.charCodeAt(si)) % 100003;
  var say = function (opts) { seed = (seed * 7 + 13) % 100003; return opts[seed % opts.length]; };
  var w0 = winners[0];
  var winLine = !rows.length ? 'No FGT teams have scores yet. Riveting stuff.' : !winners.length ? 'No team earned a cent this week. Impressive, in its own way.'
    : winners.length === 1 ? say([
        w0.team + ' takes the ' + event + ' with ' + money_(w0.earnings) + ' and pockets ' + money_(w0.prize) + '. Drinks are presumably on them.',
        w0.team + ' wins the week with ' + money_(w0.earnings) + '. That\'s ' + money_(w0.prize) + ' richer and insufferable until next Sunday.',
        'Take a bow, ' + w0.team + ': ' + money_(w0.earnings) + ' at the ' + event + ' and ' + money_(w0.prize) + ' in prize money. Everyone else, there\'s always next week.'])
    : winners.map(function (w) { return w.team; }).join(' and ') + ' tie for the win at ' + money_(w0.earnings) + ' and split the prize (' + money_(w0.prize) + ' each). Nobody likes a tie, but here we are.';
  if (leadLine) {
    if (/^New season leader/.test(leadLine)) leadLine = leadLine.replace(/\.$/, '') + '. ' + say(['Enjoy the view while it lasts.', 'The crown is heavy. Don\'t drop it.', 'Somebody check on the old leader.']);
    else if (/stays? on top|stay level/.test(leadLine)) leadLine = leadLine.replace(/\.$/, '') + '. ' + say(['The rest of you might want to try harder.', 'Anyone planning to do something about this?', 'At this point it\'s a pattern.']);
  }
  h2(title + (label[type] ? ' (' + label[type] + ')' : ''));
  if (story) p(story);
  p(winLine);
  if (second.length) p('Second place: ' + second.map(function (r) { return r.team + ' (' + money_(r.earnings) + ', ' + money_(r.prize) + ')'; }).join(', ') + '. So close.');
  if (leadLine) p(leadLine);

  if (golfers.length) {
    h2('Golfers who paid off');
    ol(golfers.map(function (g) {
      var n = picks[fold_(g.golfer)] || 0;
      return g.golfer + ' (' + g.finish + '): ' + money_(g.earnings) + ', picked by ' + (n ? n + ' team' + (n === 1 ? '' : 's') : 'no one');
    }));
  }

  // Extras (Tom's #8): best value, low round by a picked golfer, the winner nobody picked, the most-picked bust.
  var extra = [];
  var allRes = d.results.filter(function (r) { return r.event.toLowerCase() === key; });
  var value = allRes.filter(function (r) { var k = fold_(r.golfer); return r.earnings > 0 && picks[k] && ptsOf[k]; })
    .map(function (r) { var k = fold_(r.golfer); return { g: r.golfer, m: r.earnings, pts: ptsOf[k], n: picks[k], per: r.earnings / ptsOf[k] }; })
    .sort(function (a, b) { return b.per - a.per; })[0];
  if (value) extra.push('Best value: ' + value.g + ' made ' + money_(value.m) + ' as a ' + value.pts + '-pointer (' + money_(value.per) + ' per point) for ' +
    value.n + ' team' + (value.n === 1 ? '' : 's') + '. ' + say(['The economists among you are nodding.', 'Smart money.', 'Bargain bin, top shelf.']));
  var lowPicked = lowRds.filter(function (r) { return picks[fold_(r[0])]; })[0];
  if (lowPicked) { var ln = picks[fold_(lowPicked[0])];
    extra.push('Low round by a picked golfer: ' + lowPicked[0] + ' shot ' + lowPicked[2] + ' (' + (lowPicked[3] > 0 ? '+' + lowPicked[3] : lowPicked[3] || 'E') +
      ') in round ' + lowPicked[1] + '. ' + ln + ' team' + (ln === 1 ? '' : 's') + ' enjoyed that one.'); }
  var champ = allRes.filter(function (r) { return String(r.finish) === '1'; })[0];
  if (champ && rows.length && !picks[fold_(champ.golfer)]) extra.push(say(['Nobody picked ' + champ.golfer + '. Not one of you.', champ.golfer + ' won it, and was on exactly zero FGT teams. Bold strategy, everyone.']));
  var bust = allRes.filter(function (r) { var f = String(r.finish).toUpperCase(); return (f === 'CUT' || f === 'MC' || f === 'W/D' || f === 'WD') && picks[fold_(r.golfer)]; })
    .sort(function (a, b) { return picks[fold_(b.golfer)] - picks[fold_(a.golfer)]; })[0];
  if (bust && picks[fold_(bust.golfer)] >= 2) {
    var bn = picks[fold_(bust.golfer)], wd = /W/.test(String(bust.finish).toUpperCase());
    extra.push('Biggest bust: ' + bust.golfer + ' was on ' + bn + ' teams and ' + (wd ? 'withdrew' : 'missed the cut') + '. ' + say(['Thoughts and prayers.', 'Weekend plans, ruined.', 'We don\'t talk about it.']));
  }
  if (extra.length) { h2('Odds and ends'); extra.forEach(function (x) { p(x); }); }

  var tie = function (list, v) { return list.filter(function (x) { return x === v; }).length > 1 ? 'T' : ''; };
  if (rows.length) {
  h2('Top teams this week');
  ranked(rows.slice(0, 5).map(function (r) {
    return tie(evMoney, r.earnings) + place(evMoney, r.earnings) + '. ' + r.team + ': ' + money_(r.earnings);
  }));

  }

  // The perfect lineup (Tom): the best 25 points with hindsight, this week and for the season so far, and how close
  // the real teams came. Golfer points come from the Golfers tab; unlisted golfers count as 1-pointers.
  var ptsAll = {}; d.golfers.forEach(function (g) { ptsAll[fold_(g.golfer)] = g.points; });
  var lineupOf = {}; d.lineups.forEach(function (l) { (lineupOf[l.team] = lineupOf[l.team] || {})[fold_(l.golfer)] = true; });
  var shared = function (team, perfect) {
    var mine = lineupOf[team] || {};
    return perfect.golfers.filter(function (x) { return mine[fold_(x.g)]; });
  };
  var gList = function (perfect) {
    var short = function (m) {
      return m >= 1e6 ? '$' + (m / 1e6).toFixed(m >= 1e7 ? 1 : 2).replace(/\.?0+$/, '') + 'M' : m >= 1000 ? '$' + Math.round(m / 1000) + 'K' : money_(m);
    };
    return perfect.golfers.map(function (x) { return x.g + ' (' + x.pts + ' pt' + (x.pts === 1 ? '' : 's') + ', ' + short(x.m) + ')'; }).join(', ');
  };
  var pct = function (a, b) { return b > 0 ? Math.round(a / b * 100) + '%' : '0%'; };
  var wkMoney = {}; allRes.forEach(function (r) { wkMoney[r.golfer] = (wkMoney[r.golfer] || 0) + r.earnings; });
  var wkPerfect = perfectLineup_(wkMoney, ptsAll);
  if (wkPerfect.golfers.length) {
    h2('The perfect lineup');
    p('With hindsight, the best ' + BUDGET + ' points at the ' + event + ' would have made ' + money_(wkPerfect.total) + ': ' + gList(wkPerfect) + '.');
    if (winners.length) {
      var hit = shared(w0.team, wkPerfect);
      var missed = wkPerfect.golfers.filter(function (x) { return hit.indexOf(x) < 0; })[0];
      p((winners.length === 1 ? w0.team : 'The winners') + ' got ' + pct(w0.earnings, wkPerfect.total) + ' of perfect, ' +
        money_(wkPerfect.total - w0.earnings) + ' short' + (d.lineups.length ? ', with ' + hit.length + ' of the ' + wkPerfect.golfers.length + ' perfect picks' : '') + '.' +
        (missed && d.lineups.length && winners.length === 1 ? ' The one that got away: ' + missed.g + ' (' + money_(missed.m) + ').' : '') + ' ' +
        say(['Perfection is overrated anyway.', 'Hindsight is a cruel caddie.', 'Close enough for a trophy.']));
    }
  }
  if (table.length) {
  h2('Season standings');
  var totals = table.map(function (t) { return t.total; });
  ranked(table.slice(0, 10).map(function (t) {
    var mv = t.move > 0 ? ' (up ' + t.move + ')' : t.move < 0 ? ' (down ' + (-t.move) + ')' : '';
    return tie(totals, t.total) + t.rank + '. ' + t.team + ': ' + money_(t.total) + (t.wins ? ', ' + t.wins + ' win' + (t.wins === 1 ? '' : 's') : '') + mv;
  }));
  }
  if (climber && climber.move > 0) p('Biggest climb: ' + climber.team + ', up ' + climber.move + ' to #' + climber.rank + '. ' + say(['Look who showed up.', 'Momentum is a thing.', 'Rocket fuel.']));

  // Perfect season lineup: one team picked on day one with hindsight, using season money through this event.
  var seaMoney = {}, evCount = {};
  d.results.forEach(function (r) {
    var i = r.event.toLowerCase() in order ? order[r.event.toLowerCase()] : -1;
    if (i > myIdx || (i < 0 && myIdx < 1e9)) return;   // same events as the season standings
    seaMoney[r.golfer] = (seaMoney[r.golfer] || 0) + r.earnings; evCount[r.event] = 1;
  });
  var seaPerfect = perfectLineup_(seaMoney, ptsAll), nEv = Object.keys(evCount).length;
  if (seaPerfect.golfers.length && nEv > 1) {
    h2('The perfect season lineup so far');
    p('Picked on day one with hindsight, the best ' + BUDGET + ' points would have earned ' + money_(seaPerfect.total) + ' over ' + nEv + ' events: ' + gList(seaPerfect) + '.');
    if (table.length) {
      var lead = table[0];
      p((table.filter(function (t) { return t.rank === 1; }).length > 1 ? 'The co-leaders are' : 'Season leader ' + lead.team + ' is') + ' at ' +
        pct(lead.total, seaPerfect.total) + ' of perfect (' + money_(seaPerfect.total - lead.total) + ' behind).');
    }
    if (d.lineups.length) {
      var n = seaPerfect.golfers.length, half = Math.ceil(n / 2);
      var close = Object.keys(lineupOf).map(function (t) { return { team: t, k: shared(t, seaPerfect).length, total: now[t] || 0 }; })
        .filter(function (c) { return c.k > 0; })
        .sort(function (a, b) { return b.k - a.k || b.total - a.total || a.team.localeCompare(b.team); });
      var nHalf = close.filter(function (c) { return c.k >= half; }).length;
      if (close.length) {
        p('Closest by picks: ' + close.slice(0, 3).map(function (c) { return c.team + ' (' + c.k + ' of ' + n + ')'; }).join(', ') + '. ' +
          (nHalf ? nHalf + ' team' + (nHalf === 1 ? ' has' : 's have') + ' at least half of the perfect lineup.'
                 : 'Nobody has even half of it. ' + say(['Bold choices all around.', 'The perfect team remains a rumor.', 'Back to the drawing board.'])));
      }
    }
  }

  if (next) { h2('Next up'); p(next.event + ' (finishes ' + next.finish + ')' + (label[next.type] ? ', a ' + label[next.type] : '') + '. Weekly prize: ' + money_(nextPrize) + (next.type === 'major' ? ' plus ' + money_(d.prizes.major[1] || 0) + ' for 2nd' : '') + '.'); }
  H.push('<p style="margin:18px 0 6px"><a href="' + TRACKER_URL + '">Full standings, lineups and stats on the 2027 Tracker</a></p>');
  T.push('', 'Full standings, lineups and stats: ' + TRACKER_URL);

  return { subject: 'FGT recap draft: ' + title, title: title, html: H.join('\n'), text: T.join('\n').trim() };
}

function sendRecap_(event) {
  var r = buildRecap_(event);
  if (!r) return null;
  var me = Session.getEffectiveUser().getEmail();
  var note = 'Draft for beehiiv: start a new post titled "FGT ' + r.title + '", then copy everything below the line into it and check it before sending.';
  MailApp.sendEmail({ to: me, subject: r.subject, name: 'Fantasy Golf Tour', body: note + '\n\n----------\n\n' + r.text,
    htmlBody: '<p style="color:#666;font-size:13px">' + esc_(note) + '</p><hr>' + r.html });
  return me;
}

// Once per event: the first results delivery sends it; later re-sends of the same event do not.
function maybeSendRecap_(event) {
  var props = PropertiesService.getScriptProperties(), k = 'RECAP_SENT:' + String(event).trim().toLowerCase().slice(0, 200);
  if (props.getProperty(k)) return;
  if (sendRecap_(event)) props.setProperty(k, new Date().toISOString());
}

// Menu: resend the recap for the most recent event with results (for example after Monday's corrections).
function emailLatestRecap() {
  var d = dashboardData_(), have = {};
  d.eventScores.concat(d.results).forEach(function (r) { have[r.event.toLowerCase()] = r.event; });
  var done = d.schedule.filter(function (e) { return have[e.event.toLowerCase()]; })
    .sort(function (a, b) { return a.finish < b.finish ? 1 : -1; });
  var ev = done.length ? done[0].event : Object.keys(have).map(function (k) { return have[k]; }).pop();
  var ui = SpreadsheetApp.getUi();
  if (!ev) { ui.alert('No event has results yet.'); return; }
  var me = sendRecap_(ev);
  ui.alert(me ? 'Recap for ' + ev + ' sent to ' + me + '.' : 'No team scores for ' + ev + ' yet.');
}

// Menu: a CSV of entrants since the last export (email, first name, last name, team) to import in beehiiv
// (Subscribers > Add subscribers > Import CSV). Emailed to the owner only; nothing is sent to beehiiv.
function emailNewEntrantsCsv() {
  var ui = SpreadsheetApp.getUi(), props = PropertiesService.getScriptProperties();
  var since = props.getProperty('BEEHIIV_EXPORTED_AT');
  var all = !since || ui.alert('beehiiv export', 'Only entrants since the last export (' + since.slice(0, 10) +
    ')?\n\nYes = only new ones. No = everyone.', ui.ButtonSet.YES_NO) === ui.Button.NO;
  var E = entries_();
  var rows = E.rows().map(function (r) { var o = E.obj(r); return [o.time, o.name, o.phone, o.email, o.address, o.team]; });
  E.rows().map(E.obj).forEach(function (o) {
    coEmails_(o).forEach(function (e, i) { rows.push([o.time, coNames_(o)[i] || '', '', e, '', o.team]); });
  });
  var cut = since && !all ? new Date(since) : null, seen = {};
  var out = rows.filter(function (r) {
    var e = String(r[3]).trim().toLowerCase();
    if (!e || !r[5] || seen[e] || (cut && !(r[0] instanceof Date && r[0] > cut))) return false;
    return (seen[e] = true);
  });
  if (!out.length) { ui.alert('No new entrants since the last export.'); return; }
  var q = function (v) { return '"' + String(v).replace(/^'/, '').replace(/"/g, '""') + '"'; };
  var csv = ['email,first_name,last_name,team'].concat(out.map(function (r) {
    var parts = String(r[1]).trim().split(/\s+/), first = parts.shift() || '';
    return [r[3], first, parts.join(' '), r[5]].map(q).join(',');
  })).join('\n');
  var me = Session.getEffectiveUser().getEmail(), stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  MailApp.sendEmail({ to: me, subject: 'FGT entrants for beehiiv: ' + out.length + (all ? ' (everyone)' : ' new'), name: 'Fantasy Golf Tour',
    body: out.length + ' entrant' + (out.length === 1 ? '' : 's') + ' attached as a CSV (email, first_name, last_name, team; one row per email).\n\n' +
      'In beehiiv: Subscribers (Audience) > Add subscribers > Import CSV, and map the columns. Delete this email afterwards; it has players\' contact info.',
    attachments: [Utilities.newBlob(csv, 'text/csv', 'fgt-entrants-' + stamp + '.csv')] });
  props.setProperty('BEEHIIV_EXPORTED_AT', new Date().toISOString());
  ui.alert('Sent ' + out.length + ' entrant' + (out.length === 1 ? '' : 's') + ' to ' + me + '.');
}

// ---- Timer for the GitHub jobs ----------------------------------------------------------------
// GitHub's own scheduler runs hours late on busy weekends, so this script's 10-minute timer (Apps Script timers run
// on time) asks GitHub to start the jobs instead:
//   - Live scores (live.yml): every 10 minutes from 5am to 10pm Mountain on play days (finish - 3 to finish + 1),
//     and every 4 hours earlier in event week (field and tee times).
//   - Weekly results (weekly-results.yml): Sunday 4pm, 6pm and 9pm, Monday 4:44am and 6pm Mountain, when an FGT event
//     finished in the last 2 days.
// Needs Script Property GITHUB_DISPATCH_TOKEN: a GitHub fine-grained token for this repo only, with
// "Actions: Read and write" (it can start workflows; it can't read or change code). GitHub's schedules stay as backup.
var GH_REPO = 'BackwardsHAT123/fgt-tracker', TZ_MT = 'America/Denver';

function dispatch_(workflow, inputs) {
  var token = PropertiesService.getScriptProperties().getProperty('GITHUB_DISPATCH_TOKEN');
  if (!token) return { ok: false, code: 0, msg: 'No GITHUB_DISPATCH_TOKEN in Script Properties.' };
  var res = UrlFetchApp.fetch('https://api.github.com/repos/' + GH_REPO + '/actions/workflows/' + workflow + '/dispatches', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    payload: JSON.stringify({ ref: 'main', inputs: inputs || {} })
  });
  var code = res.getResponseCode();
  return { ok: code === 204, code: code, msg: code === 204 ? 'started' : String(res.getContentText()).slice(0, 200) };
}

// What the timer should start at time `now` (a Date). Pure logic, so it can be tested: returns a list of workflow files.
function timerPlan_(now, schedule) {
  var f = function (pat) { return Utilities.formatDate(now, TZ_MT, pat); };
  var today = f('yyyy-MM-dd'), dow = Number(f('u')), hr = Number(f('H')), mn = Number(f('m'));   // u: 1 = Monday ... 7 = Sunday
  var dayDiff = function (iso) {   // days from today to iso (both Mountain dates)
    return Math.round((Date.parse(iso + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / 86400000);
  };
  var out = [], live = false, preview = false, finishedRecently = false;
  schedule.forEach(function (e) {
    if (!e.finish || e.counts !== 'Yes') return;
    var d = dayDiff(e.finish);              // finish - today
    if (d >= -1 && d <= 3) live = true;      // play days: Thursday (finish - 3) to the day after the finish
    else if (d >= 4 && d <= 6) preview = true;
    if (d <= 0 && d >= -2) finishedRecently = true;
  });
  if (live && hr >= 5 && hr <= 22) out.push('live.yml');
  else if (preview && hr % 4 === 0 && mn < 10) out.push('live.yml');
  var at = function (h, m0, m1) { return hr === h && mn >= m0 && mn < m1; };
  if (finishedRecently && ((dow === 7 && (at(16, 0, 10) || at(18, 0, 10) || at(21, 0, 10))) || (dow === 1 && (at(4, 40, 50) || at(18, 0, 10)))))
    out.push('weekly-results.yml');
  return out;
}

function timerTick() {
  var sch = tab_('Schedule'), rows = sch.getLastRow() < 2 ? [] : sch.getRange(2, 1, sch.getLastRow() - 1, 7).getValues();
  var schedule = rows.filter(function (r) { return r[0]; }).map(function (r) {
    return { event: String(r[0]), finish: r[1] instanceof Date ? Utilities.formatDate(r[1], TZ_MT, 'yyyy-MM-dd') : String(r[1] || ''), counts: String(r[4]) };
  });
  timerPlan_(new Date(), schedule).forEach(function (wf) {
    var r = dispatch_(wf);
    if (!r.ok && (r.code === 401 || r.code === 403 || r.code === 404 || r.code === 0)) {
      // Tell Tom once a day if the token has expired or lost access.
      var props = PropertiesService.getScriptProperties(), k = 'TIMER_WARNED', day = Utilities.formatDate(new Date(), TZ_MT, 'yyyy-MM-dd');
      if (props.getProperty(k) !== day) {
        props.setProperty(k, day);
        MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'FGT timer: GitHub token problem',
          'The FGT timer could not start ' + wf + ' on GitHub (' + r.code + ': ' + r.msg + ').\n\nThe token in Apps Script > Project Settings > Script Properties > GITHUB_DISPATCH_TOKEN has probably expired. ' +
          'Make a new one (fine-grained, this repo only, Actions: Read and write), paste it there, and run FGT > Test the GitHub timer token. GitHub\'s own (slower) schedules keep running meanwhile.');
      }
    }
  });
}

function testGithubTimer() {
  var r = dispatch_('live.yml');
  SpreadsheetApp.getUi().alert(r.ok ? 'Token works: GitHub started the Live scores job (it takes a minute; it writes "no event" outside event weeks).'
    : 'GitHub said ' + r.code + ': ' + r.msg);
}

function turnOnTimer() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'timerTick') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('timerTick').timeBased().everyMinutes(10).create();
  SpreadsheetApp.getUi().alert('Timer is on: every 10 minutes it checks the Schedule and starts the Live scores and Weekly results jobs on GitHub when they are due.');
}

function setupSheets() {
  // Finds the Entries columns by header (adding any that are missing at the right end). Headers are never
  // rewritten by position, so Tom's own column order is kept.
  var E = entries_(['code', 'edited', 'late', 'check', 'credit', 'method', 'coNames', 'coEmails']), n = E.sh.getLastRow() - 1;
  if (E.missing.length) {
    var m = 'Stopped: the Entries tab has no column headed ' + E.missing.map(function (h) { return '"' + h + '"'; }).join(', ') +
      '. Type that header above the right column (exact name), then run Set up tabs again. Nothing was changed.';
    try { SpreadsheetApp.getUi().alert(m); } catch (x) {}
    throw new Error(m);
  }
  if (n > 0) {
    // Edit Code: the secret part of each team's edit link. Older entries get one here.
    var cr = E.sh.getRange(2, E.c.code, n, 1), cv = cr.getValues(), teams = E.sh.getRange(2, E.c.team, n, 1).getValues();
    if (cv.some(function (c, i) { return !c[0] && teams[i][0]; })) {
      cr.setValues(cv.map(function (c, i) { return [c[0] || !teams[i][0] ? c[0] : newCode_()]; }));
    }
    // Paid: a checkbox per entry for tracking Venmo payments. Only added to cells that are empty, so it can
    // never wipe out data. Private: the dashboard never reads the Entries tab.
    var pr = E.sh.getRange(2, E.c.paid, n, 1);
    if (!pr.getDataValidation() && pr.getValues().every(function (v) { return v[0] === '' || v[0] === false; })) pr.insertCheckboxes();
    // Payment Method: a dropdown on every row (other text still allowed). Fully heldover teams default to "Heldover".
    var mr = E.sh.getRange(2, E.c.method, n, 1), mv = mr.getValues();
    mr.setDataValidation(payMethodRule_());
    var cv2 = E.sh.getRange(2, E.c.credit, n, 1).getValues(), pv = pr.getValues();
    if (mv.some(function (m, i) { return !m[0] && pv[i][0] === true && /^Paid from heldover/.test(cv2[i][0]); })) {
      mr.setValues(mv.map(function (m, i) { return [m[0] || (pv[i][0] === true && /^Paid from heldover/.test(cv2[i][0]) ? 'Heldover' : '')]; }));
    }
  }
  Object.keys(TABS).forEach(tab_);
  fixHeaders_();
  var t = tab_('Tournaments');
  t.getRange('B:B').setNumberFormat('yyyy-mm-dd');
  t.getRange('E:E').setNumberFormat('$#,##0');
  var set = tab_('Settings');
  var label = 'Season paid spots (set after entries close)';
  if (set.getRange(2, 1).getValue() !== label) {
    set.getRange(2, 1, 3, 2).clearContent();
    set.getRange(2, 1, 3, 1).setValues([[label], ['Teams entered'], ['Reference: 17.5% of teams entered']]);
    set.getRange(3, 2).setFormula('=COUNTA(Standings!$B$2:$B$1000)');
    set.getRange(4, 2).setFormula('=ROUND(B3*0.175,0)');
    set.getRange(2, 2).setNumberFormat('0'); // leave blank until the number of paid teams is decided
  }
  if (!set.getRange(6, 1).getValue()) {
    set.getRange(6, 1).setValue('Payouts final (type Yes once the Payouts tab has the 2027 amounts)');
  }
  var pay = tab_('Payouts');
  if (pay.getLastRow() < 2) {
    pay.getRange(2, 1, PAYOUTS_2026.length, 2).setValues(PAYOUTS_2026.map(function (a, i) { return [i + 1, a]; }));
    pay.getRange('B:B').setNumberFormat('$#,##0');
  }
  if (!set.getRange(5, 1).getValue()) {
    set.getRange(5, 1).setValue('Entries closed (type Yes to show lineups on the dashboard)');
  }
  if (set.getRange(ALERT_ROW, 1).getValue() !== ALERT_LABEL) set.getRange(ALERT_ROW, 1).setValue(ALERT_LABEL);
  if (!set.getRange(ALERT_ROW, 2).getValue()) set.getRange(ALERT_ROW, 2).setValue('Hourly');
  creditsTab_(true);
  refreshGolfers();
  rebuildLineupsAndStandings();
  refreshCommish_();
}

// Brings the header row of each extra tab up to date (tabs made by an older version have old headers).
// A Tournaments tab that already has results is left alone, so typed data can't end up under wrong headers.
function fixHeaders_() {
  Object.keys(TABS).forEach(function (name) {
    var sh = tab_(name), h = TABS[name];
    if (name === 'Tournaments' && sh.getLastRow() > 1) return;
    var width = Math.max(sh.getMaxColumns(), h.length);
    sh.getRange(1, 1, 1, width).clearContent();
    sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold');
  });
}

// Replaces the Golfers tab contents with the list in Golfers.gs (generated from site/players.js).
function refreshGolfers() {
  var sh = tab_('Golfers');
  sh.getRange(2, 1, Math.max(sh.getMaxRows() - 1, 1), TABS.Golfers.length).clearContent();
  var rows = GOLFERS.map(function (g) { return [g[0], g[1], g[2], GOLFERS_VERSION]; });
  sh.getRange(2, 1, rows.length, 4).setValues(rows);
}

function lineupFormula_(row) {
  return '=SUMIF(Tournaments!$C:$C,C' + row + ',Tournaments!$E:$E)';
}

function addLineup_(entryId, team, golfers) {
  var sh = tab_('Lineups');
  var start = sh.getLastRow() + 1;
  if (!golfers.length) return;
  var vals = golfers.map(function (g) { return [entryId, team, g.name, g.points]; });
  sh.getRange(start, 1, vals.length, 4).setValues(vals);
  var f = golfers.map(function (g, i) { return [lineupFormula_(start + i)]; });
  sh.getRange(start, 5, f.length, 1).setFormulas(f);
}

function addStanding_(entryId, team, name, total, count) {
  var sh = tab_('Standings');
  var row = sh.getLastRow() + 1;
  sh.getRange(row, 1, 1, 10).setValues([['', entryId, team, name, total, count, '', '', '', '']]);
  var r = String(row);
  sh.getRange(row, 7).setFormula('=SUMIF(Lineups!$A:$A,B' + r + ',Lineups!$E:$E)').setNumberFormat('$#,##0');
  sh.getRange(row, 1).setFormula('=IF(B' + r + '="","",RANK(G' + r + ',$G$2:$G$1000))');
  sh.getRange(row, 8).setFormula('=SUMIF(EventScores!$B:$B,B' + r + ',EventScores!$F:$F)').setNumberFormat('0.0#');
  // Paid Spot: blank until Tom types the number of paid teams on the Settings tab (B2).
  sh.getRange(row, 9).setFormula('=IF(AND(ISNUMBER(Settings!$B$2),G' + r + '>0,A' + r + '<=Settings!$B$2),"Yes","")');
  sh.getRange(row, 10).setFormula('=SUMIF(EventScores!$B:$B,B' + r + ',EventScores!$G:$G)').setNumberFormat('$#,##0');
}

// Receives one event's results: {action:'results', token, tournament, date:'YYYY-MM-DD', rows:[{golfer, finish, earnings}]}.
// Needs a Script Property named RESULTS_TOKEN (Project Settings > Script properties) and the same token in the request,
// so only Tom's tools can write results. Sending the same tournament again replaces its rows, so re-runs are safe.
// Keeps only golfers that matter (on the Golfers tab, in some lineup, or with earnings > 0). Names are matched to the
// spelling already used in Golfers/Lineups, ignoring case, accents and punctuation.
function saveResults_(d) {
  var want = PropertiesService.getScriptProperties().getProperty('RESULTS_TOKEN');
  if (!want || String(d.token) !== want) return json_({ ok: false, error: 'Not authorized.' });
  var name = String(d.tournament || '').trim().slice(0, 200);
  if (!name || !d.rows || !d.rows.length) return json_({ ok: false, error: 'Missing tournament or rows.' });

  var known = {};
  GOLFERS.forEach(function (g) { known[fold_(g[0])] = g[0]; });
  var lin = tab_('Lineups');
  if (lin.getLastRow() > 1) {
    lin.getRange(2, 3, lin.getLastRow() - 1, 1).getValues().forEach(function (r) {
      if (r[0]) known[fold_(r[0])] = String(r[0]);
    });
  }

  var date = d.date ? new Date(String(d.date) + 'T12:00:00') : '';
  var fresh = [], unmatched = [];
  d.rows.forEach(function (r) {
    var raw = String(r.golfer || '').trim();
    if (!raw) return;
    var money = Number(String(r.earnings == null ? 0 : r.earnings).replace(/[$,\s]/g, ''));
    if (isNaN(money)) money = 0;
    var canon = known[fold_(raw)];
    if (!canon && money <= 0) return;
    if (!canon) unmatched.push(raw);
    fresh.push([name, date, canon || clean_(raw), clean_(r.finish), money]);
  });

  var t = tab_('Tournaments');
  var kept = [];
  if (t.getLastRow() > 1) {
    kept = t.getRange(2, 1, t.getLastRow() - 1, 5).getValues().filter(function (r) {
      return String(r[0]).trim() !== name;
    });
    t.getRange(2, 1, t.getLastRow() - 1, 5).clearContent();
  }
  var all = kept.concat(fresh);
  if (all.length) t.getRange(2, 1, all.length, 5).setValues(all);
  t.getRange('B:B').setNumberFormat('yyyy-mm-dd');
  t.getRange('E:E').setNumberFormat('$#,##0');
  // "How it was won" blurb for the recap, written by the weekly job from round scores (tools/fgt-lib.js storyFromRounds).
  if (d.story) PropertiesService.getScriptProperties().setProperty('STORY:' + name.toLowerCase().slice(0, 200), String(d.story).slice(0, 2000));
  if (d.lowRounds && d.lowRounds.length) PropertiesService.getScriptProperties().setProperty('LOWROUNDS:' + name.toLowerCase().slice(0, 200),
    JSON.stringify(d.lowRounds.slice(0, 15).map(function (r) { return [clean_(r.golfer), Number(r.round) || 0, Number(r.score) || 0, Number(r.par) || 0]; })).slice(0, 4000));
  refreshEventScores();
  // Weekly recap for beehiiv: emailed to the owner the first time an event's results arrive (repeat runs don't resend).
  try { maybeSendRecap_(name); } catch (x) {}
  // Private winner email for the commissioner (owner, contact info, payment method), and the Commish Winners tab.
  try { refreshCommish_(); } catch (x) {}
  try { maybeSendWinners_(name); } catch (x) {}
  return json_({ ok: true, stored: fresh.length, notOnGolfersTabWithMoney: unmatched });
}

// Receives the season schedule: {action:'schedule', token, events:[{event, finish:'YYYY-MM-DD', purse, refPurse, counts, notes, type}]}.
// type is regular, signature, players, playoff or major (sets the weekly prize; see PRIZES).
// Same token as the results feed. Replaces the whole Schedule tab, so re-sending an updated list (for example once
// purses are posted) is safe.
function saveSchedule_(d) {
  var want = PropertiesService.getScriptProperties().getProperty('RESULTS_TOKEN');
  if (!want || String(d.token) !== want) return json_({ ok: false, error: 'Not authorized.' });
  if (!d.events || !d.events.length) return json_({ ok: false, error: 'No events.' });
  var sh = tab_('Schedule');
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, TABS.Schedule.length).clearContent();
  var rows = d.events.map(function (e) {
    return [
      clean_(e.event),
      e.finish ? new Date(String(e.finish) + 'T12:00:00') : '',
      e.purse ? Number(e.purse) : '',
      e.refPurse ? Number(e.refPurse) : '',
      clean_(e.counts),
      clean_(e.notes),
      PRIZES[e.type] ? e.type : 'regular'
    ];
  });
  sh.getRange(2, 1, rows.length, 7).setValues(rows);
  sh.getRange('B:B').setNumberFormat('yyyy-mm-dd');
  sh.getRange('C:D').setNumberFormat('$#,##0');
  return json_({ ok: true, stored: rows.length });
}

// One row per event per team, with that team's earnings and event rank. Highest earnings wins the event.
// Pot Share is 1 for an outright winner; teams tied for the top split the weekly pot (two tied = 0.5 each).
// Run after adding results to Tournaments (FGT > Update event scores). Safe to run any time.
function refreshEventScores() {
  var t = tab_('Tournaments'), st = tab_('Standings'), es = tab_('EventScores');
  if (es.getLastRow() > 1) es.getRange(2, 1, es.getLastRow() - 1, es.getLastColumn()).clearContent();
  var events = [];
  if (t.getLastRow() > 1) {
    t.getRange(2, 1, t.getLastRow() - 1, 1).getValues().forEach(function (r) {
      var n = String(r[0]).trim();
      if (n && events.indexOf(n) < 0) events.push(n);
    });
  }
  if (!events.length || st.getLastRow() < 2) return;
  var teams = st.getRange(2, 2, st.getLastRow() - 1, 2).getValues();

  // Each team's earnings per event are worked out here and written as numbers. (A single big formula
  // for this did not calculate in Sheets and showed $0.) Rank and Pot Share below stay live formulas.
  var money = {}; // event -> folded golfer name -> prize money
  t.getRange(2, 1, t.getLastRow() - 1, 5).getValues().forEach(function (r) {
    var ev = String(r[0]).trim(), g = fold_(r[2]);
    if (!ev || !g) return;
    money[ev] = money[ev] || {};
    money[ev][g] = (money[ev][g] || 0) + (Number(r[4]) || 0);
  });
  var lineup = {}; // entry id -> folded golfer names
  var lin = tab_('Lineups');
  if (lin.getLastRow() > 1) {
    lin.getRange(2, 1, lin.getLastRow() - 1, 3).getValues().forEach(function (r) {
      if (!r[0] || !r[2]) return;
      (lineup[r[0]] = lineup[r[0]] || []).push(fold_(r[2]));
    });
  }

  // Event type from the Schedule tab (matched by name, ignoring case); unknown events count as regular.
  var types = {}, sch = tab_('Schedule');
  if (sch.getLastRow() > 1) sch.getRange(2, 1, sch.getLastRow() - 1, 7).getValues().forEach(function (r) {
    if (r[0]) types[String(r[0]).trim().toLowerCase()] = PRIZES[r[6]] ? r[6] : 'regular';
  });

  // Rank and Pot Share are worked out here too and written as numbers. (They used to be COUNTIFS formulas over
  // rows 2-5000, which 200+ teams x 34 events outgrow mid-season, and thousands of them slow the Sheet down.)
  // Rank = 1 + teams with more money that week; Pot Share = 1 / number of teams tied for 1st (0 if no money).
  var vals = [], f = [], prizeCol = [];
  events.forEach(function (ev) {
    var earnedBy = teams.map(function (tm) {
      return (lineup[tm[0]] || []).reduce(function (sum, g) { return sum + (money[ev][g] || 0); }, 0);
    });
    var prize = prizesFor_(earnedBy, PRIZES[types[ev.toLowerCase()] || 'regular']);
    var top = Math.max.apply(null, earnedBy.concat([0]));
    var nTop = earnedBy.filter(function (x) { return x === top; }).length;
    teams.forEach(function (tm, k) {
      var earned = earnedBy[k];
      var rank = 1 + earnedBy.filter(function (x) { return x > earned; }).length;
      vals.push([ev, tm[0], tm[1], earned]);
      f.push([rank, rank === 1 && earned > 0 ? 1 / nTop : 0]);
      prizeCol.push([prize[k]]);
    });
  });
  es.getRange(2, 1, vals.length, 4).setValues(vals);
  es.getRange(2, 5, f.length, 2).setValues(f);
  es.getRange(2, 4, vals.length, 1).setNumberFormat('$#,##0');
  es.getRange(2, 7, prizeCol.length, 1).setValues(prizeCol).setNumberFormat('$#,##0');
}

// Prize money per team for one event. earned: each team's money, same order as the result. prizes: [1st, 2nd, ...].
// Teams tied on money share the prizes for all the places they occupy (two tied for 1st at a major split $300 + $100).
// Teams that earned nothing win nothing.
function prizesFor_(earned, prizes) {
  var out = earned.map(function () { return 0; });
  var order = earned.map(function (v, i) { return i; }).filter(function (i) { return earned[i] > 0; })
    .sort(function (a, b) { return earned[b] - earned[a]; });
  var pos = 0;
  while (pos < order.length && pos < prizes.length) {
    var end = pos;
    while (end + 1 < order.length && earned[order[end + 1]] === earned[order[pos]]) end++;
    var pot = 0;
    for (var p = pos; p <= end; p++) pot += prizes[p] || 0;
    for (var q = pos; q <= end; q++) out[order[q]] = Math.round(pot / (end - pos + 1) * 100) / 100;
    pos = end + 1;
  }
  return out;
}

// Rebuilds Lineups and Standings from the Entries tab. Gives Entry IDs to older entries that lack one.
// Does not touch Entries data other than filling blank Entry IDs, and never touches Tournaments.
function rebuildLineupsAndStandings() {
  var E = entries_();
  if (E.missing.length) {
    var m = 'Stopped: the Entries tab has no column headed ' + E.missing.map(function (h) { return '"' + h + '"'; }).join(', ') +
      '. Fix the header, then try again. Nothing was changed.';
    try { SpreadsheetApp.getUi().alert(m); } catch (x) {}
    throw new Error(m);
  }
  var data = E.rows().map(E.obj);
  // Read everything first and stop before clearing anything if the Golfers column doesn't look right
  // (for example a header that no longer matches its column), so a bad layout can't empty the tabs.
  var teams = data.filter(function (o) { return o.team; });
  var bad = teams.filter(function (o) { return !golfersFromList_(o.golfers).length; });
  var seenId = {}, dupId = teams.filter(function (o) {
    var id = String(o.id === true || o.id === false ? '' : o.id).trim();
    if (!id) return false;
    if (seenId[id]) return true;
    seenId[id] = 1; return false;
  });
  if (bad.length || dupId.length) {
    var msg = 'Stopped: ' + (bad.length
      ? bad.length + ' team(s) have no readable golfers in the "Golfers" column (first: "' + bad[0].team + '").'
      : 'two teams share the Entry ID "' + dupId[0].id + '".') +
      ' Check that each Entries header sits above the right data. Nothing was changed.';
    try { SpreadsheetApp.getUi().alert(msg); } catch (x) {}
    throw new Error(msg);
  }
  var lin = tab_('Lineups'), st = tab_('Standings');
  [lin, st].forEach(function (sh) {
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent();
  });
  data.forEach(function (o, i) {
    if (!o.team) return;
    var id = o.id;
    if (!id || id === true) {
      id = Utilities.getUuid().slice(0, 8);
      E.sh.getRange(i + 2, E.c.id).clearDataValidations().setValue(id); // drops a stray checkbox, if any
    }
    addLineup_(id, o.team, golfersFromList_(o.golfers));
    addStanding_(id, o.team, o.name, o.points, o.count);
  });
  refreshEventScores();
}

function sheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    sh.getRange('C:C').setNumberFormat('@'); // keep phone numbers as text
  }
  return sh;
}

// The Entries tab and where each of its columns is (see ENTRY_COLS). E.c.team is the Team Name column number,
// E.rows() the data rows, E.obj(row) a row as {team, email, ...}, E.toRow(obj) a row array for appendRow.
// E.missing lists headers not found (their column number is 0). addKeys: keys that may be added at the right end.
function entries_(addKeys) {
  var sh = sheet_();
  var width = Math.max(sh.getLastColumn(), 1);
  var head = sh.getRange(1, 1, 1, width).getValues()[0].map(function (h) { return String(h).trim().toLowerCase(); });
  var c = {}, missing = [];
  Object.keys(ENTRY_COLS).forEach(function (k) {
    var i = head.indexOf(ENTRY_COLS[k].toLowerCase());
    var canAdd = addKeys && addKeys.indexOf(k) >= 0;
    if (i < 0 && !canAdd && OPTIONAL_COLS.indexOf(k) >= 0) { c[k] = 0; return; }
    if (i < 0 && !canAdd) { c[k] = 0; missing.push(ENTRY_COLS[k]); return; }
    if (i < 0) {
      width++; head.push(ENTRY_COLS[k].toLowerCase());
      sh.getRange(1, width).setValue(ENTRY_COLS[k]).setFontWeight('bold');
      i = width - 1;
    }
    c[k] = i + 1;
  });
  c.width = width;
  var E = { sh: sh, c: c, missing: missing };
  E.rows = function () { var last = sh.getLastRow(); return last < 2 ? [] : sh.getRange(2, 1, last - 1, width).getValues(); };
  E.obj = function (r) { var o = {}; Object.keys(ENTRY_COLS).forEach(function (k) { o[k] = c[k] ? r[c[k] - 1] : ''; }); return o; };
  E.toRow = function (o) {
    var row = []; for (var i = 0; i < width; i++) row.push('');
    Object.keys(o).forEach(function (k) { if (c[k]) row[c[k] - 1] = o[k]; });
    return row;
  };
  return E;
}

// Case-, accent- and punctuation-insensitive form of a golfer name, used only for the lineup key.
// "Ludvig Åberg" == "ludvig aberg", "J.T. Poston" == "JT Poston".
function fold_(s) {
  return String(s).toLowerCase().replace(/ø/g, 'o').replace(/æ/g, 'ae')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
}

// Strip leading characters that make Sheets treat a value as a formula, and trim length.
function clean_(v) {
  var s = String(v == null ? '' : v).trim().slice(0, 300);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
