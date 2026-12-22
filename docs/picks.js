// Best players page (23 Dec 2026, Nate: "a separate page on the app that list only the best players and ladders based
// on report. Maybe a tag system"): the tags, shared by updater/signs.js (which works them out) and the app.
export const PICK_MARKS = { pts: [15, 20, 25, 30], reb: [8, 10, 12], ast: [6, 8, 10] };
// Starters only. `rate` = how often each tag reached its mark over four seasons (2023-24 to 22 Dec 2026):
// 10,269 Elite, 9,237 Strong and 2,449 Rising ladders. Elite and Strong were within 2 points of this every season.
export const PICK_TIERS = [
  { key: 'elite', name: 'Elite', rate: 85, rule: 'averages 1.3 times the ladder or more, and got there in 8 or more of his last 10' },
  { key: 'strong', name: 'Strong', rate: 73, rule: 'averages 1.15 times the ladder or more, and got there in 7 or more of his last 10' },
  { key: 'rising', name: 'Rising', rate: 64, rule: 'averages the ladder or more, with at least 3 more good signs than warnings in this game' },
];
// What each sign says on its tag. Good signs count +1, warnings −1 (the report's checklist).
// perStat = the tag names the stat it is about.
export const SIGNS = {
  promoted: { good: true, text: 'Bench player starting' },
  scorerOut: { good: true, text: '20+ point teammate out' },
  rebounderOut: { good: true, text: '8+ rebound teammate out' },
  playmakerOut: { good: true, text: '6+ assist teammate out' },
  shots: { good: true, text: '25+ shots to share' },
  newOut: { good: true, text: 'Teammate newly out' },
  sameRole: { good: true, text: 'Same-role teammates out' },
  soft: { good: true, perStat: true, text: 'Soft opponent' },
  minutesUp: { good: true, text: 'Minutes up' },
  roleUp: { good: true, perStat: true, text: 'Better as a starter' },
  bigLast: { good: true, text: 'Big minutes last game' },
  full: { good: false, text: 'No teammates out' },
  tough: { good: false, perStat: true, text: 'Tough opponent' },
  stingy: { good: false, perStat: true, text: 'Tough on his role' },
  back: { good: false, text: 'Back after missing 3+' },
  hot: { good: false, text: 'Hot shooting may cool' },
  underdog: { good: false, text: 'Big underdog' },
  lowLast: { good: false, text: 'Low minutes last game' },
};
