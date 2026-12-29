// Who passes to who (29 Dec 2026, Nate: "On average how many assists does starting player A give starting player B, C,
// D, E… I want more of a connectivity in your projections"). From the play-by-play: each saved game's `feeds` is
// "passer scorer assists;…" for one team ('' without play-by-play). Shared by the app (Passing view) and
// updater/model.js (MODEL.feedShare in docs/claude.js).

export function parseFeeds(text) {
  const res = new Map();
  for (const row of (text || '').split(';')) {
    if (!row) continue;
    const [from, to, n] = row.split(' ');
    if (!res.has(from)) res.set(from, new Map());
    res.get(from).set(to, Number(n));
  }
  return res;
}

// games: one team's games, [{ played: Set of player ids, feeds }]. Returns, for one passer:
//   { games, assists, to: Map(teammate id -> { n: assists to him, games: games both played }) }
export function feedsOf(games, passer) {
  const res = { games: 0, assists: 0, to: new Map() };
  for (const g of games) {
    if (!g.feeds || !g.played.has(passer)) continue;
    res.games++;
    for (const id of g.played) {
      if (id === passer) continue;
      if (!res.to.has(id)) res.to.set(id, { n: 0, games: 0 });
      res.to.get(id).games++;
    }
    g.parsed ??= parseFeeds(g.feeds);
    for (const [id, n] of g.parsed.get(passer) ?? []) {
      res.assists += n;
      if (res.to.has(id)) res.to.get(id).n += n;
    }
  }
  return res;
}
