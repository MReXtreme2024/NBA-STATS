// RotoWire's NBA lineups page: each game's starting five, whether the lineup is confirmed, and who may not
// play (Out / Doubtful / Questionable). Added 2 Dec 2026 at Nate's request ("Can you use rotowire"), so
// projections wait for a lineup (confirmed, or since 11 Dec 2026 expected). RotoWire's robots.txt allows this page; it is read at most every
// two minutes, only around tip-off. ESPN stays the source for everything else.

const URL = 'https://www.rotowire.com/basketball/nba-lineups.php';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&#039;|&apos;/g, "'").replace(/&quot;/g, '"').trim();

// One team's list: { confirmed, starters: [name], mayNotPlay: [{ name, status, unlikely }] }
function parseList(html) {
  const confirmed = /lineup__status is-confirmed/.test(html);
  // RotoWire's "Expected Lineup" (11 Dec 2026, Nate: "change confirmed starters to projected starters as well").
  const expected = /lineup__status is-expected/.test(html);
  const cut = html.indexOf('MAY NOT PLAY');
  const players = (part) => [...part.matchAll(/<li class="lineup__player([^"]*)"[^>]*>([\s\S]*?)<\/li>/g)].map(([, cls, body]) => ({
    name: decode(body.match(/<a title="([^"]+)"/)?.[1] ?? ''),
    status: decode(body.match(/lineup__inj">([^<]*)</)?.[1] ?? ''),
    unlikely: /is-pct-play-0\b/.test(cls),
  })).filter((p) => p.name);
  return {
    confirmed,
    expected,
    starters: players(cut < 0 ? html : html.slice(0, cut)).map((p) => p.name),
    mayNotPlay: cut < 0 ? [] : players(html.slice(cut)),
  };
}

// Every game on the page: [{ visit: code, home: code, away: list, homeList: list }].
export function parseLineups(html) {
  const out = [];
  const blocks = html.split('<div class="lineup is-nba"').slice(1);
  for (const b of blocks) {
    const codes = [...b.matchAll(/class="lineup__abbr">([A-Z]+)</g)].map((m) => m[1]);
    const visitAt = b.indexOf('class="lineup__list is-visit"');
    const homeAt = b.indexOf('class="lineup__list is-home"');
    if (codes.length < 2 || visitAt < 0 || homeAt < 0) continue;
    const end = b.indexOf('</ul>', homeAt);
    out.push({
      visit: codes[0],
      home: codes[1],
      away: parseList(b.slice(visitAt, homeAt)),
      homeList: parseList(b.slice(homeAt, end < 0 ? undefined : end)),
    });
  }
  return out;
}

export async function fetchLineups() {
  let lastError;
  for (let attempt = 0; attempt <= 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 2000 * 4 ** attempt));
    try {
      const res = await fetch(URL, { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' } });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${URL}`);
      return parseLineups(await res.text());
    } catch (err) {
      lastError = err;
      console.warn(`  RotoWire attempt ${attempt + 1} failed: ${err.message}`);
    }
  }
  throw lastError;
}

// Names written the same way on both sites: no accents, dots, apostrophes or Jr./III suffixes.
export const normName = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[.'’]/g, '').replace(/-/g, ' ').replace(/\b(jr|sr|ii|iii|iv|v)\b/g, '').replace(/\s+/g, ' ').trim();

// Match a RotoWire name to one of the team's players ({ id, name }): full name, else surname + first initial.
export function matchPlayer(name, players) {
  const n = normName(name);
  const exact = players.filter((p) => normName(p.name) === n);
  if (exact.length === 1) return exact[0];
  const parts = n.split(' ');
  const last = parts.slice(1).join(' ');
  const loose = players.filter((p) => { const q = normName(p.name).split(' '); return q[0][0] === parts[0][0] && q.slice(1).join(' ') === last; });
  return loose.length === 1 ? loose[0] : null;
}

// A team's confirmed lineup in ESPN ids: { starters, out, unmatched }. Out = listed Out (or very unlikely to
// play) and not in the starting five.
export function toLineup(list, players) {
  const ids = (names) => names.map((n) => matchPlayer(n, players)).filter(Boolean).map((p) => p.id);
  const starters = ids(list.starters);
  const outNames = list.mayNotPlay.filter((p) => /^(out|ofs)$/i.test(p.status) || p.unlikely).map((p) => p.name);
  const out = ids(outNames).filter((id) => !starters.includes(id));
  const unmatched = [...list.starters, ...outNames].filter((n) => !matchPlayer(n, players));
  return { starters, out, unmatched };
}
