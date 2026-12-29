// Claude's formula, the part shared by the nightly update and the app: sharing out a team's
// minutes and production among its players. The nightly update (updater/model.js) prepares each
// team's inputs; the app re-runs this step on the phone when Nate confirms a starting lineup.
// Ordinary decimals (exempt from the whole-number rules in calc.js).

export const MODEL = {
  // Bookmakers' figures mixed into each player's projection once his game's lineup is confirmed (8 Dec 2026, Nate
  // approved): the share given to the point the Australian bookmakers' ladders make him 50/50 to reach. Tested on
  // 23 Nov–6 Dec (88 games): misses PTS −5%, REB −2 to −3%, AST −3 to −4%, 3PM about 0, in both weeks.
  marketBlend: { pts: 0.75, reb: 0.6, ast: 0.75, tpm: 0.4 },
  // 8 Dec 2026 (Nate: "apply all of these"), tested on 323 games of 2026-27 with Sportsbet's saved lines (every
  // player scored, no-shows 0) and, for the starter boost, the confirmed-lineup test on 2024-25 to 2026-27:
  starterMinBoost: 0.04, // confirmed starters' minutes × (1 + this) before the team's 240 are shared out (0.04–0.08 better in all 6 half-seasons)
  noLinePlayRate: 1, // (off) a non-starter Sportsbet offers no line on: his chance to play × this. 0.3 looked 7–10% better on 323 games, but that test projected players no longer on the team (no roster filter); on players who were with the team it was worse (main players' PTS miss 4.99 → 5.09, worse on 41 of 44 days; live 8 Dec games worse too), so it was switched off the same day
  finalLean: { pts: 1, reb: 1, ast: 1, tpm: 1 }, // the mixed projection × this (tested 0.95–1.02: with noLinePlayRate the lean is near 0, so left at 1)
  shrinkGames: 8, // team ratings: league average counts as this many games
  recency: 0.7, // each older game counts this much of the next newer one (19 Nov 2026: 0.85 → 0.7, Nate approved)
  priorMinuteGames: 0.2, // last season's minutes count as this many games (19 Nov 2026: 3 → 1; 3 Dec 2026: 1 → 0.2 with minutesRecency)
  priorRateMinutes: 200, // last season's per-minute rates count as this many minutes (19 Nov 2026: 400 → 200)
  leagueRateMinutes: 60, // league-average rates (no last season) count as this many minutes (tested: 60 beat 150)
  homeEdge: 1.2, // points added to the home team, taken from the away team
  marketWeight: 0.9, // share of the betting market's implied score in the final team score
  teamMinutes: 240, // regulation minutes per team
  maxMinutes: 42,
  showMinutes: 8, // players projected below this are left off
  factorRange: [0.9, 1.1], // (7 Dec 2026: [0.8, 1.2] → [0.9, 1.1], laptop test) limits on the team scaling of player projections
  // Improvements, each tested on finished games before being switched on (0 / false = off):
  blowoutFrom: 6, // a spread bigger than this many points counts as a likely blowout…
  blowoutPerPoint: 0.005, // …and starters lose this share of their minutes per point beyond it (0 until 10 Dec 2026; on with cleanMinutes)
  coverShare: 0.1, // when a regular is missing: this much of how teammates' minutes change while he is off the court (updater/cover.js, 27 Dec 2026, Nate approved; 0 = off)
  feedShare: 0.1, // assists: this much comes from what he usually gives each of tonight's starters (docs/feeds.js, 29 Dec 2026, Nate's idea; 0 = off)
  feedBench: 1.37, // …scaled up for assists to bench players (27% of the total)
  feedMinGames: 8, // …once he has this many games with play-by-play
  cleanMinutes: true, // playing time from minutes outside garbage time (updater/pbp.js, 10 Dec 2026)
  backToBack: 0, // share of starters' minutes lost on the second night of a back-to-back
  usagePower: 1, // >1: points and assists a team gains (e.g. a star is out) go mostly to its main scorers
  starterRole: false, // true: a player's minutes come from games in his current role (starter or bench)
  minutesPower: 1, // >1: when sharing out the team's 240 minutes, the main players get a bigger share
  playRateBonus: 300, // fringe players' chance to play = (games played + this) ÷ (team games + this). 5 Nov (91 games): 10 beat 1. 3 Dec (three seasons, strict test: only players missing the last 2 games known Out, no-shows score 0): 300 beat 10 by 5.1% (2024-25), 4.6% (2025-26), 1.2% (2026-27 so far), both halves of each
  projectedStartShare: 0.85, // a projected (not yet confirmed) starter: this share starter minutes, the rest bench minutes
  positionWeight: 0.5, // moving a player to another position shifts his rates this far toward that position's (0 = not at all)
  matchupWeight: 0, // how much the opponent's record against his role (PG, SG, SF, PF, C) counts (0 = off, 1 = fully)
  matchupMinutes: 600, // a team's record against a role is pulled toward average as if it had allowed this many average minutes
  ratingWeight: 1, // (tested 29 Oct: 0.5–1.5 all helped the stats model in both halves) how much players' on-court offensive/defensive ratings adjust the stats model's team scores for who is playing (0 = off)
  ratingPossessions: 200, // a player's ratings are pulled toward his team's as if he'd also played this many average possessions
  teamTotals: 'ratio', // team rebounds/assists/3PM: 'ratio' (team × opponent allowed ÷ league) or 'middle' ((team + opponent allowed) ÷ 2)
  oppRebPower: 1, // team rebounds × (opponent's rebounds allowed ÷ league)^this (0 = ignore the opponent)
  oppAstPower: 0.5, // team assists × (opponent's assists allowed ÷ league)^this
  oppTpmPower: 1, // team 3PM × (opponent's 3PM allowed ÷ league)^this
  // Tested 3 Dec 2026 on past seasons (off = as before):
  minutesRecency: 0.8, // 7 Dec 2026: 0.1 → 0.8 once weights count from each player's own last game (13 seasons, laptop test; 0.1 only won before because returning players were dropped). minutes only: each older game counts this much of the next newer one (null = same as recency). 3 Dec 2026, confirmed-lineup test on three seasons (real starters known, injured rotation players Out, no-shows score 0): 0.1 (with priorMinuteGames 0.2) beat 0.7/1 by 5.1% (2024-25), 5.1% (2025-26), 1.3% (2026-27) on PTS/REB/AST; minutes miss 8.8 → 7.1
  teammateEffects: false, // when a key teammate is out: this player's minutes and rates from the games that teammate missed (tested 3 Dec 2026: 0.2–1.3% worse in every version, so off)
  teammateRateMinutes: 150, // …his rates without that teammate are pulled toward his usual ones as if he'd also played this many usual minutes
  teammateMinuteGames: 3, // …his minutes without that teammate are pulled toward his usual ones as if he'd also played this many usual games
  keyTeammateMinutes: 20, // only teammates averaging at least this many minutes count as key
  tradedPlayers: false, // (off, 12 Dec 2026, Nate) a traded player with no game for his new team is projected from his old team's games
  tradedMinGames: 3, // a player who played for another team this season is projected only once he has this many games for his new team (12 Dec 2026, Nate)
  rateMinShare: 0, // rates only from games where he played at least this share of his usual minutes (0 = every game; tested 6 Dec 2026)
  newRoleShare: 0.75, // (7 Dec 2026: 0.25 → 0.75, laptop test on 13 seasons; earlier: 0.25 beat 0, 0.15, 0.35, 0.5) a player new to a role (first start, or first game off the bench): this share of the way to the team's typical minutes in it
};

const STATS = ['pts', 'reb', 'ast', 'tpm'];

// How much a team's on-court offensive and defensive ratings move with who plays: each player's
// ratings (vs his team, from the play-by-play) weighted by his expected minutes.
export function ratingShift(inputs, lineup = null) {
  const res = allocate({ ...inputs, expected: { pts: 1, reb: 1, ast: 1, tpm: 1 } }, lineup, { all: true });
  const byId = new Map(inputs.candidates.map((c) => [c.id, c]));
  const shift = { off: 0, def: 0 };
  for (const p of res.players) {
    const r = byId.get(p.id)?.rating;
    if (r) { shift.off += (p.min / MODEL.teamMinutes) * r.off; shift.def += (p.min / MODEL.teamMinutes) * r.def; }
  }
  return shift;
}

// The stats model's team scores, with each team's ratings shifted for who plays.
//   scoring: { poss, lgRtg, homeEdge, base: { home: { ortg, drtg }, away: { ortg, drtg } } }
export function modelScores(scoring, homeShift, awayShift) {
  const w = MODEL.ratingWeight;
  const { poss, lgRtg, homeEdge, base } = scoring;
  return {
    home: (poss * (base.home.ortg + w * homeShift.off) * (base.away.drtg + w * awayShift.def)) / lgRtg / 100 + homeEdge,
    away: (poss * (base.away.ortg + w * awayShift.off) * (base.home.drtg + w * homeShift.def)) / lgRtg / 100 - homeEdge,
  };
}

// Team scores with Nate's confirmed lineup. The nightly scores already reflect the injury report (the
// betting market prices it in), so only the difference his lineup makes, through the players' ratings,
// is added — in full, as news the betting line may not have had.
//   claude: a game's nightly projection (with scoring and each side's inputs); lineups: { teamId: lineup }.
export function lineupScores(claude, lineups) {
  if (!claude?.scoring || !claude.home?.inputs || !claude.away?.inputs) return null;
  const shifts = (lu) => [ratingShift(claude.home.inputs, lu?.[claude.home.teamId] ?? null), ratingShift(claude.away.inputs, lu?.[claude.away.teamId] ?? null)];
  const before = modelScores(claude.scoring, ...shifts(null));
  const after = modelScores(claude.scoring, ...shifts(lineups));
  return { home: claude.home.score + (after.home - before.home), away: claude.away.score + (after.away - before.away) };
}
const clamp = (x, [lo, hi]) => Math.min(hi, Math.max(lo, x));

// One team's player projections.
//   team: { teamGames, candidates, expected: { pts, reb, ast, tpm }, spread, backToBack }, where each
//     candidate is a player who has played for the team: { id, name, pos (G, F or C), status (injury report),
//     starter (in his latest game), gp, wMin, w, startMin, startW, benchMin, benchW, roleMin, roleW, priorMin, kMin, rate }.
//   lineup (optional, set by Nate before tip-off): { starters: [id] (confirmed), projected: [id], out: [id],
//     positions: { id: 'G' | 'F' | 'C' } }; with a lineup, everyone else comes off the bench, whatever the
//     injury report said.
//   team.cover (optional): how teammates' minutes change while each regular is off the court (updater/cover.js).
//   team.feeds (optional): { playerId: { games, to: { teammateId: assists a game to him } } } (docs/feeds.js).
//   team.oppMatchup (optional): { PG|SG|SF|PF|C: { pts, reb, ast, tpm } }, how much the opponent allows to each role.
//   options: all (include players under showMinutes), positionRates ({ PG|…|C: per-minute rates }, for position moves).
export function allocate(team, lineup = null, { all = false, positionRates = null } = {}) {
  const { teamGames, candidates, expected, spread = 0, backToBack = false } = team;
  const confirmedLineup = Boolean(lineup?.starters?.length || lineup?.projected?.length || lineup?.out?.length);
  // The team's typical minutes for a starter and for a bench player, for players new to a role.
  const typical = (m, w) => {
    const ws = candidates.reduce((t, c) => t + c[w], 0);
    return ws > 0 ? candidates.reduce((t, c) => t + c[m], 0) / ws : null;
  };
  const teamStarterMin = typical('startMin', 'startW');
  const teamBenchMin = typical('benchMin', 'benchW');
  const out = [];
  const injured = [];
  const isOutId = (c) => (confirmedLineup ? lineup.out?.includes(c.id) : /^out$/i.test(c.status));
  const outIds = new Set(candidates.filter(isOutId).map((c) => c.id));
  for (const c of candidates) {
    const isOut = outIds.has(c.id);
    if (isOut) { injured.push({ id: c.id, name: c.name, status: 'Out' }); continue; }
    // His role: confirmed or projected starter, bench (with a lineup), or unknown (no lineup: the nightly figures).
    const role = !confirmedLineup ? null
      : lineup.starters?.includes(c.id) ? 'confirmed' : lineup.projected?.includes(c.id) ? 'projected' : 'bench';
    // Minutes when he plays, from games in that role (or all his games if he hasn't played in it).
    const fromGames = (m, w) => (w > 0 ? (m + c.kMin * c.priorMin) / (w + c.kMin) : null);
    // New to a role: part of the way from his usual minutes to the team's typical minutes in that role.
    const anyRole = fromGames(c.wMin, c.w);
    const newTo = (teamMin) => (teamMin === null ? anyRole : anyRole + MODEL.newRoleShare * (teamMin - anyRole));
    const asStarter = fromGames(c.startMin, c.startW) ?? newTo(teamStarterMin);
    const offBench = fromGames(c.benchMin, c.benchW) ?? newTo(teamBenchMin);
    let minWhenPlaying = anyRole;
    if (role === 'confirmed') minWhenPlaying = asStarter * (1 + MODEL.starterMinBoost);
    else if (role === 'projected') minWhenPlaying = MODEL.projectedStartShare * asStarter + (1 - MODEL.projectedStartShare) * offBench;
    else if (role === 'bench') minWhenPlaying = offBench;
    else if (MODEL.starterRole && c.roleW > 0) minWhenPlaying = fromGames(c.roleMin, c.roleW);
    const playRate = role === 'confirmed' ? 1 // a confirmed starter will play
      : (teamGames ? (c.gp + MODEL.playRateBonus) / (teamGames + MODEL.playRateBonus) : 1) // fringe players don't play every game
        * (lineup?.noLine?.includes(c.id) ? MODEL.noLinePlayRate : 1); // no Sportsbet line: less likely to play
    // A different position: his rates move part of the way toward that position's league rates.
    const pos = lineup?.positions?.[c.id];
    let rate = c.rate;
    if (pos && c.pos && pos !== c.pos && positionRates?.[pos] && positionRates?.[c.pos]) {
      rate = Object.fromEntries(Object.entries(c.rate).map(([s, v]) => {
        const from = positionRates[c.pos][s];
        return [s, from > 0 ? v * (positionRates[pos][s] / from) ** MODEL.positionWeight : v];
      }));
    }
    // Matchup: how much this opponent gives up to his role, compared with the league.
    const playsAs = pos || c.pos;
    if (MODEL.matchupWeight > 0 && team.oppMatchup?.[playsAs]) {
      rate = Object.fromEntries(Object.entries(rate).map(([s, v]) => [s, v * (team.oppMatchup[playsAs][s] ?? 1) ** MODEL.matchupWeight]));
    }
    // Key teammates out tonight: his minutes and rates as in the games they missed (shrunk), within limits.
    if (MODEL.teammateEffects && c.without) {
      let mMult = 1;
      const rMult = { pts: 1, reb: 1, ast: 1, tpm: 1 };
      for (const [xid, f] of Object.entries(c.without)) {
        if (!outIds.has(xid)) continue;
        mMult *= f[0];
        STATS.forEach((st, i) => { rMult[st] *= f[i + 1]; });
      }
      minWhenPlaying *= clamp(mMult, [0.6, 1.8]);
      rate = Object.fromEntries(Object.entries(rate).map(([st, v]) => [st, v * clamp(rMult[st] ?? 1, [0.7, 1.5])]));
    }
    const status = confirmedLineup ? '' : c.status; // a lineup replaces the injury report
    const starter = role ? role === 'confirmed' || role === 'projected' : c.starter;
    out.push({ id: c.id, name: c.name, status, role, starter, missed: c.missed ?? 0, min: minWhenPlaying * playRate, rate });
  }

  // Share the team's 240 minutes among the available players (absorbs injured players' minutes), capped.
  for (const p of out) p.min = Math.min(MODEL.maxMinutes, 24 * (p.min / 24) ** MODEL.minutesPower); // 24 min stays 24
  for (let i = 0; i < 4; i++) {
    const free = out.filter((p) => p.min < MODEL.maxMinutes);
    const fixed = out.filter((p) => p.min >= MODEL.maxMinutes).length * MODEL.maxMinutes;
    const sum = free.reduce((s, p) => s + p.min, 0);
    if (!sum) break;
    const scale = (MODEL.teamMinutes - fixed) / sum;
    for (const p of free) p.min = Math.min(MODEL.maxMinutes, p.min * scale);
  }

  // Likely blowouts and back-to-backs: starters play less, and the bench picks up those minutes.
  const cut = clamp(
    MODEL.blowoutPerPoint * Math.max(0, spread - MODEL.blowoutFrom) + (backToBack ? MODEL.backToBack : 0), [0, 0.3],
  );
  const bench = out.filter((p) => !p.starter);
  const benchMin = bench.reduce((t, p) => t + p.min, 0);
  if (cut > 0 && benchMin > 0) {
    let freed = 0;
    for (const p of out.filter((x) => x.starter)) { freed += p.min * cut; p.min *= 1 - cut; }
    for (const p of bench) p.min += (freed * p.min) / benchMin;
  }

  // Who is on when someone sits: for each regular not available tonight, his teammates move a little toward the
  // minutes they play while he is off the court (team.cover, updater/cover.js); the team's total stays the same.
  if (MODEL.coverShare > 0 && team.cover?.length) {
    const here = new Set(out.map((p) => p.id));
    const total = out.reduce((t, p) => t + p.min, 0);
    const move = new Map(out.map((p) => [p.id, 0]));
    for (const x of team.cover) {
      if (here.has(x.id)) continue;
      for (const p of out) move.set(p.id, move.get(p.id) + x.here * (x.change[p.id] ?? (x.min * p.min) / total));
    }
    const extra = [...move.values()].reduce((t, v) => t + v, 0);
    for (const p of out) {
      const next = p.min + MODEL.coverShare * (move.get(p.id) - (extra * p.min) / total);
      p.min = clamp(next, [Math.min(p.min, 4), MODEL.maxMinutes]);
    }
  }

  // Raw projections, then make each stat add up to the team's projected total for this matchup.
  // Points and assists the team gains or loses go to players by their share of raw output^usagePower,
  // so with usagePower > 1 an injured star's shots go mostly to the other main scorers.
  for (const s of STATS) {
    for (const p of out) p[s] = p.rate[s] * p.min;
    const raw = out.reduce((t, p) => t + p[s], 0);
    if (!raw) continue;
    const target = raw * clamp(expected[s] / raw, MODEL.factorRange);
    const power = s === 'pts' || s === 'ast' ? MODEL.usagePower : 1;
    const weights = out.map((p) => p[s] ** power);
    const wSum = weights.reduce((t, x) => t + x, 0);
    out.forEach((p, i) => { p[s] += ((target - raw) * weights[i]) / wSum; });
  }
  // Who passes to who (Nate's idea, 29 Dec 2026): a share of his assists comes from what he usually gives each of the
  // other starters tonight, so they drop when a main target is out and move with who starts.
  const five = out.filter((p) => p.starter);
  if (MODEL.feedShare > 0 && team.feeds && five.length === 5) {
    for (const p of out) {
      const f = team.feeds[p.id];
      if (!f || f.games < MODEL.feedMinGames) continue;
      const toStarters = five.reduce((t, x) => t + (x.id === p.id ? 0 : f.to[x.id] ?? 0), 0);
      p.ast = (1 - MODEL.feedShare) * p.ast + MODEL.feedShare * MODEL.feedBench * toStarters;
    }
  }
  return {
    players: out
      .filter((p) => all || p.min >= MODEL.showMinutes)
      .map(({ id, name, status, role, starter, missed, min, pts, reb, ast, tpm }) => ({ id, name, status, role, starter, missed, min, pts, reb, ast, tpm }))
      .sort((x, y) => y.pts - x.pts),
    out: injured,
  };
}
