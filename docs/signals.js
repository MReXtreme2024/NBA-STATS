// 90% signals page (27 Dec 2026, Nate: "a separate page for these signals. 90+% signals for 5+ points … 10+ assists"):
// the rules, shared by updater/signs.js (which finds the players) and the app. Starters only, 8+ games this season,
// averaging 15+ minutes. proj = Claude's projection before the game, share = how much of his last 20 games (all of
// them if fewer) he reached the mark in. rate and games = four seasons, 2023-24 to 22 Dec 2026. Each rule's
// borderline players reached it about 88% of the time or more. Change a rule only with a new test.
export const SIGNALS = [
  { stat: 'pts', mark: 30, none: 'Projected 30+ and there in 16 of his last 20 reached it 76% of the time (62 games)' },
  { stat: 'pts', mark: 25, proj: 33, share: 0.8, rate: 92, games: 144, thin: 84 },
  { stat: 'pts', mark: 20, proj: 29, share: 0, rate: 91, games: 966 },
  { stat: 'pts', mark: 15, proj: 24, share: 0, rate: 91, games: 3997 },
  { stat: 'pts', mark: 10, proj: 17, share: 0, rate: 93, games: 13358 },
  { stat: 'pts', mark: 5, proj: 8, share: 0.8, rate: 95, games: 27957 },
  { stat: 'reb', mark: 10, proj: 11, share: 0.95, rate: 90, games: 140, thin: 86 },
  { stat: 'reb', mark: 8, proj: 13, share: 0.85, rate: 90, games: 273, thin: 87 },
  { stat: 'reb', mark: 6, proj: 9, share: 0.8, rate: 91, games: 3336 },
  { stat: 'reb', mark: 4, proj: 7, share: 0.8, rate: 94, games: 8031 },
  { stat: 'ast', mark: 10, none: 'Projected 10.5+ and there in 14 of his last 20 reached it 70% of the time (60 games)' },
  { stat: 'ast', mark: 8, none: 'Projected 11+ reached it 85% of the time (91 games)' },
  { stat: 'ast', mark: 6, proj: 9, share: 0, rate: 91, games: 586 },
  { stat: 'ast', mark: 4, proj: 6.5, share: 0, rate: 91, games: 3513 },
  { stat: 'ast', mark: 2, proj: 4, share: 0, rate: 95, games: 12593 },
];
export const SIGNAL_MIN = { games: 8, minutes: 15, last: 20 };

// The marks a starter has a signal for. h = his earlier games this season, oldest first ({ min, pts, reb, ast }).
export function signalsFor(p, h) {
  if (h.length < SIGNAL_MIN.games || h.reduce((t, x) => t + x.min, 0) < SIGNAL_MIN.minutes * h.length) return [];
  const last = h.slice(-SIGNAL_MIN.last);
  return SIGNALS.filter((r) => !r.none).flatMap((r) => {
    const hits = last.filter((x) => x[r.stat] >= r.mark).length;
    return p[r.stat] >= r.proj - 1e-9 && hits >= r.share * last.length - 1e-9 ? [{ stat: r.stat, mark: r.mark, hits, of: last.length }] : [];
  });
}
