// Writes site/data/golfer-names.json: every golfer DataGolf tracks (about 3,600 pros and top amateurs, "First Last"),
// so the entry page can check write-in names that are not on the FGT point list ("Tigre Woods" -> Tiger Woods).
// The page loads this file only when someone uses the write-in or search box, never on page load.
// Run: node tools/golfer-names.js (needs the DataGolf key; run outside the sandbox). The weekly job refreshes it.
const fs = require('fs');
const { ROOT, KEY, get, flip } = require('./dg-lib');

// "Kim, Si Woo" -> "Si Woo Kim"; "Albano, Jr., Anthony" -> "Anthony Albano Jr.".
const name = s => {
  const p = String(s).split(',').map(x => x.trim()).filter(Boolean);
  return (p.length === 3 ? p[2] + ' ' + p[0] + ' ' + p[1] : flip(s)).replace(/\s+/g, ' ').trim();
};

(async () => {
  if (!KEY) { console.log('No DataGolf key; golfer-names.json left as it is.'); return; }
  const list = await get('/get-player-list');
  if (!Array.isArray(list) || list.length < 1000) throw new Error('DataGolf player list looks wrong (' + (list && list.length) + ' rows); file left as it is.');
  const names = Array.from(new Set(list.map(r => name(r.player_name || '')).filter(Boolean)))
    .sort((a, b) => a.localeCompare(b));
  const file = ROOT + '/site/data/golfer-names.json';
  const text = JSON.stringify({ credit: 'Golfer names courtesy of DataGolf', names }) + '\n';
  let old = ''; try { old = fs.readFileSync(file, 'utf8'); } catch (e) {}
  if (old === text) { console.log('golfer-names.json unchanged (' + names.length + ' names).'); return; }
  fs.writeFileSync(file, text);
  console.log('Wrote golfer-names.json: ' + names.length + ' names, ' + Math.round(text.length / 1024) + ' KB.');
})().catch(e => { console.error(e.message); process.exit(1); });
