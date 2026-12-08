# FGT Tracker

Tools for running the PGA Fantasy Golf Tour (FGT) league.

- `site/` is the team entry page. Players enter contact info and a team name, then pick golfers until they have used their 25 points. Static HTML, no build step.
- `apps-script/Code.gs` is the Google Apps Script that receives each entry and appends it to a Google Sheet.

## How the page behaves

- Name, phone, email and team name are required. Address is optional.
- A live counter shows points used (`0/25` up to `25/25`). Going over 25 shows an alert and disables Submit.
- Submitting with fewer than 25 points opens a warning with "Modify selections" or "Submit anyway".
- Any golfer not on the point sheet is a 1-pointer; use the write-in box.
- Point values live in `site/players.js`. While `provisional: true`, the page shows a banner.

## Updating point values

Edit `site/players.js` and set `provisional: false` once the FedExCup Fall finishes (RSM Classic, Nov 22, 2026). Tiers: ranks 1-10 = 6, 11-35 = 5, 36-60 = 4, 61-80 = 3, 81-100 = 2, everyone else = 1.

## Setup

1. **Create the Sheet.** Make a new Google Sheet (name it e.g. "FGT 2027 Entries").
2. **Add the script.** In the Sheet, Extensions > Apps Script. Replace the contents with `apps-script/Code.gs` and save.
3. **Deploy.** Deploy > New deployment > type "Web app". Execute as: **Me**. Who has access: **Anyone**. Authorize when asked, then copy the Web App URL (ends in `/exec`).
4. **Point the page at it.** Paste that URL into `SCRIPT_URL` in `site/config.js`, commit, push.
5. **Turn on GitHub Pages.** Repo Settings > Pages > Source: **GitHub Actions**. The workflow in `.github/workflows/pages.yml` then publishes `site/` on every push to `main`. The site uses the custom domain fgt-mt.com (set in Settings > Pages; DNS at Cloudflare): the landing page is `https://fgt-mt.com/`, the team picker `https://fgt-mt.com/team-picker.html` and the dashboard `https://fgt-mt.com/dashboard.html`. Without a custom domain it would live at `https://<account>.github.io/fgt-tracker/`.
6. **Test.** Submit a fake team and confirm a row appears in the `Entries` tab. Delete the test row.

After editing `Code.gs` later, use Deploy > Manage deployments > edit > New version so the live URL picks up the change.

## What lands in the Sheet

One row per team: timestamp, name, phone, email, address, team name, points used, golfer count, golfers with points, a lineup key, "Duplicate Of Row", and whether points were provisional or final. The "Duplicate Of Row" column is no longer filled in. Duplicates are now rejected at submit time instead: if a lineup exactly matches an earlier entry (ignoring case, accents and punctuation in names), the script saves nothing and the page tells the player the lineup is taken and sends them back to the picker. The check runs under a lock, so two identical teams submitted at the same moment can't both get in. The rule is that the later entry changes at least one golfer (up to 10 points' worth).

Team names must be unique too (ignoring case, spaces and punctuation); one person may enter several teams. You can reorder, insert or hide Entries columns: the script finds each one by its header text, so keep the header names exactly as they are. Set up tabs adds "Edit Code" and "Last Edited" if missing and stops with a message if any other header is missing. The columns "Edit Code" (the secret part of each team's private edit link, `team-picker.html?edit=<code>`, sent in the confirmation email) and "Last Edited". The link reopens the picker with the team loaded; saving replaces that row in place (keeping its first-entered time, Entry ID, Paid box and code) and updates Lineups and Standings. The page also has "Already entered? Change your team", which emails the links for every team entered with an address (at most once per 10 minutes, same answer whether or not the address entered). FGT > "Show the edit link for the selected team" shows a row's link so you can send it by hand. Edits and new entries stop when entries close (Settings B5 = Yes or `DEADLINE`). If an edit takes an email address off a team, that address gets a notice.

Co-owners: the page's "+ Add a co-owner" takes a name and email for up to 4 extra people (also through the edit link). They are stored in the Entries columns "Co-Owner Names" and "Co-Owner Emails" (comma-separated; you can type them in yourself, in the same order). Co-owners get the confirmation and change emails with the edit link, can use "Already entered?" with their own address, count for heldover credit, and show on the Commish tabs and phone page. The first email stays the main owner. The page shows the co-owner boxes only after the updated script is deployed.

After changing `Code.gs`, redeploy it (Deploy > Manage deployments > edit > New version) or the live script keeps the old behavior.

## Privacy notes

- The page is public, and anyone with the Apps Script URL can post to it. The script validates fields, recomputes the point total, stops formula injection, and has a honeypot field, but it can't verify a person is who they say. The per-golfer point values come from the page, so someone determined could post a fake value; check lineups against the point sheet before payouts.
- Entries (names, phones, emails, addresses) live only in the Sheet. Keep the Sheet's sharing private. Don't commit exports of it to this repo.
- Check Names (Entries column, added by Set up tabs): write-ins a player added past the page's "can't find a golfer" warning or "add anyway" button. The cell and that row's Golfers cell are shaded yellow; filter or sort on the column to find them. An edit that drops those golfers clears it.
- Late entries after the deadline: FGT > "Make a late-entry link (after the deadline)" shows a one-time link (`team-picker.html?late=<code>`, good for one team for 14 days) to send the latecomer. While an event is still being played the late team gets full credit; once an event has finished, the page crosses out (and the server refuses) every golfer in that event's results on the Tournaments tab, so past weeks' books never change. If a finished event's results aren't posted yet, the link says to try again once they are. The entry is marked in the Entries column "Late Entry", you get an email, and there is no edit link (entries are closed).
- `DEADLINE` in `Code.gs` stops accepting entries automatically (set to noon MT, Friday Jan 22, 2027, during Round 2 of The American Express). Keep `CLOSES_AT` and `DEADLINE_TEXT` in `site/config.js` in step: the page shows the text and closes itself at that time.

## Safety nets (Sheet menu FGT)

- **Email me the unpaid list**: emails only the script owner every entry whose Paid box is not ticked (team, name, phone, email, date entered) and the amount outstanding.
- **Back up the Sheet now** / **Turn on weekly backups**: saves a dated copy of the whole Sheet in the Drive folder "FGT Sheet backups" (newest 12 kept). Weekly backups run Tuesdays about 3am. The copies include contact info; keep the folder private.
- The weekly results job retries any FGT event that finished 2+ days ago but has no results in the Sheet, and fails (GitHub emails you) if it is still missing.

## beehiiv newsletter (free Launch plan: no posting by API)

- **Weekly recap:** the first time an event's results reach the Sheet, the script emails you a recap draft: a short "how it was won" story (from round scores: wire to wire, comeback from X back, fading 54-hole leader, playoff, margin, low round of the day), the FGT winner and prize, a season-leader line (new leader, or how many weeks the leader has held on), top golfers with how many teams picked each, top 5 teams that week, season top 10 with moves, biggest climber, next event. Team names only. Paste it into a new beehiiv post and check it before sending. **FGT > Email me the latest weekly recap (beehiiv)** sends it again (for example after Monday corrections).
- **FGT > Email me new entrants for beehiiv (CSV)**: emails you a CSV (email, first_name, last_name, team) of entrants since the last export, or everyone. Import it in beehiiv (Subscribers > Add subscribers > Import CSV), then delete the email. Nothing is sent to beehiiv automatically.

### Commissioner tabs and new team alerts

- **Commish Teams** (one row per team, newest first: entered, team, owner, phone, email, Paid, Payment Method, points, lineup, Check Names, Late Entry, Last Edited) and **Commish Owners** (one row per person, grouped by email: teams, how many paid, amount owed, payment methods, team names). Private like Entries; the dashboard never reads them.
- Rebuilt after every new team or edit, when the Sheet opens, hourly, and from FGT > "Refresh the Commish tabs". Typing on them is overwritten, except the **Paid** boxes and **Payment Method** dropdowns on Commish Teams, which change that team on Entries (picking a method also ticks Paid). Use the filter arrows in row 2 to sort.
- **Alerts:** FGT > "Turn on new team alerts" (once). Settings B7: **Hourly** (default: one summary email an hour when anything is new or changed), **Each** (an email per new team; falls back to hourly when fewer than 25 of the day's ~100 Gmail emails are left, since each entry already sends a confirmation), or **Off**. Teams already entered when alerts are turned on are not emailed.
- **Commish Winners** (one row per weekly prize, newest first: finished, event, place, team, owner, phone, email, Payment Method, prize, team money, **Paid Out** box, date, Entry ID). Unpaid prizes are shaded red. Tick Paid Out once you've sent a prize (here or on the phone); the ticks are kept when the tab is rebuilt. When an event's results first arrive you get a private email "FGT payout: <event> - <team> (<owner>) $150" with the winners' phone, email and how they paid (pay the prize back the same way), plus any earlier prizes not yet paid out. A later results update that changes the winners sends a "(corrected)" email. Resend from FGT > "Email me the latest weekly winners (private)".
- **Phone page:** https://fgt-mt.com/commish.html (not linked from the site). Set the code once with FGT > "Set the commissioner page code" (type your own, 8+ characters, or leave blank for a random one). Type it on the phone once; "Remember on this phone" keeps it there until you tap "Sign out on this phone" or change the code. Shows owner, email, team, a Paid box (writes to the Sheet) with the payment method under it, a Payment method dropdown above each folded-out roster (picking one also ticks Paid), a "Paid by" count per method, the roster folded under each team, search (owner, email, team or payment method), All/Unpaid/Paid and sorting. A **Weekly winners** button at the top switches to the winners: owner, prize, place, tap-to-call phone, email, how they paid, and a Paid out box; "To pay out" / "All". Ten wrong codes in a row lock the page for 10 minutes.

### Heldover winnings (Credits tab)

- Players who left 2026 winnings in the pot are listed on the private **Credits** tab: Owner, # Teams Heldover (decimals OK: 3.7 = three teams plus $70 toward a fourth), Email, Email 2 (for a shared credit), Notes. Paste your own list; columns are found by header ("heldover", "email").
- A team entered with one of those emails uses the credit left after that owner's earlier teams, in entry order. Fully covered: Paid is ticked and the Entries **Credit** column says "Paid from heldover winnings"; the thanks page and email say "already paid" and how much credit is left. Partly covered: Credit says "owes $30", Paid stays blank, and the page and email ask for only the $30 (Venmo link set to $30). Once credit runs out, teams pay the normal $100.
- **FGT > Apply heldover credits (Credits tab)** credits teams that were entered before the tab was filled in (never changes a team that already has a Credit note; lists what it did). Those players already got the normal Venmo email, so tell them they're covered.
- Owed amounts on the Commish tabs, the phone page and the unpaid list count partial credit. Someone who enters with a different email than the one listed won't match: type the Credit note and tick Paid by hand, or add that email as Email 2.
