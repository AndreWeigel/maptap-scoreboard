const { test } = require('node:test');
const assert = require('node:assert/strict');
const { rankDay, computeStandings, dailyHistory } = require('../src/scoring');

const CFG = { FIRE_THRESHOLD: 95, PANIC_THRESHOLD: 40 };

const row = (date, id, final, rounds = [80, 80, 80, 80, 80]) => ({
  play_date: date, player_id: id, player_name: id,
  round1: rounds[0], round2: rounds[1], round3: rounds[2], round4: rounds[3], round5: rounds[4],
  final_score: final,
});

test('highest final score wins', () => {
  const ranked = rankDay([row('d', 'alice', 700), row('d', 'bob', 650)]);
  assert.equal(ranked[0].player_id, 'alice');
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[1].rank, 2);
});

test('tie at top: both rank 1, next ranks 3', () => {
  const ranked = rankDay([row('d', 'a', 700), row('d', 'b', 700), row('d', 'c', 650)]);
  assert.deepEqual(ranked.map((r) => r.rank), [1, 1, 3]);
  const s = computeStandings([row('d', 'a', 700), row('d', 'b', 700), row('d', 'c', 650)], CFG);
  const wins = Object.fromEntries(s.leaderboard.map((p) => [p.playerId, p.wins]));
  assert.equal(wins.a, 1);
  assert.equal(wins.b, 1);
  assert.equal(wins.c, 0);
});

test('avg only counts played days', () => {
  const s = computeStandings([
    row('2026-07-01', 'alice', 600), row('2026-07-02', 'alice', 700),
    row('2026-07-01', 'bob', 500), // bob misses day 2
  ], CFG);
  const bob = s.leaderboard.find((p) => p.playerId === 'bob');
  assert.equal(bob.avgFinal, 500);
  assert.equal(bob.played, 1);
  assert.equal(bob.participationPct, 50);
});

test('fire/panic counts respect thresholds', () => {
  const s = computeStandings([row('d', 'alice', 500, [95, 96, 40, 39, 80])], CFG);
  const alice = s.leaderboard[0];
  assert.equal(alice.fireRounds, 2); // 95, 96 (>= 95)
  assert.equal(alice.panicRounds, 2); // 40, 39 (<= 40)
});

test('win streak counts consecutive active days only', () => {
  // alice wins the 1st, 3rd and 10th active day (gap in dates is irrelevant)
  const s = computeStandings([
    row('2026-07-01', 'alice', 700), row('2026-07-01', 'bob', 600),
    row('2026-07-03', 'alice', 700), row('2026-07-03', 'bob', 600),
    row('2026-07-10', 'alice', 700), row('2026-07-10', 'bob', 600),
  ], CFG);
  assert.equal(s.badges.currentWinStreak.playerId, 'alice');
  assert.equal(s.badges.currentWinStreak.length, 3);
});

test('streak broken by a loss on an active day', () => {
  const s = computeStandings([
    row('2026-07-01', 'alice', 700), row('2026-07-01', 'bob', 600),
    row('2026-07-02', 'alice', 500), row('2026-07-02', 'bob', 600),
    row('2026-07-03', 'alice', 700), row('2026-07-03', 'bob', 600),
  ], CFG);
  assert.equal(s.badges.currentWinStreak.playerId, 'alice');
  assert.equal(s.badges.currentWinStreak.length, 1);
});

test('record and low badges', () => {
  const s = computeStandings([
    row('2026-07-01', 'alice', 700), row('2026-07-02', 'alice', 990),
    row('2026-07-02', 'bob', 500), row('2026-07-03', 'alice', 600),
  ], CFG);
  assert.equal(s.badges.record.score, 990);
  assert.equal(s.badges.record.playerId, 'alice');
  assert.equal(s.badges.record.date, '2026-07-02');
  assert.deepEqual([s.badges.low.playerId, s.badges.low.score, s.badges.low.date], ['bob', 500, '2026-07-02']);
});

test('wildest/steadiest need 5 days and use population σ', () => {
  const days = ['01', '02', '03', '04', '05'].map((d) => `2026-07-${d}`);
  const s = computeStandings([
    ...days.map((d, i) => row(d, 'alice', i % 2 ? 900 : 700)), // σ ≈ 98
    ...days.map((d) => row(d, 'bob', 800)),                    // σ = 0
    row('2026-07-01', 'carol', 100), row('2026-07-02', 'carol', 999), // too few days
  ], CFG);
  assert.deepEqual([s.badges.wildest.playerId, s.badges.wildest.sd], ['alice', 98]);
  assert.deepEqual([s.badges.steadiest.playerId, s.badges.steadiest.sd], ['bob', 0]);
});

test('leaderboard ranked by points by default', () => {
  const s = computeStandings([
    row('2026-07-01', 'alice', 700), row('2026-07-01', 'bob', 600),
    row('2026-07-02', 'alice', 700), row('2026-07-02', 'bob', 600),
    row('2026-07-03', 'alice', 500), row('2026-07-03', 'bob', 600),
  ], CFG);
  assert.deepEqual(s.leaderboard.map((p) => p.playerId), ['alice', 'bob']);
  assert.deepEqual(s.leaderboard[0].podiums, [2, 1, 0]);
});

test('dailyHistory: newest day first, winners flagged, ties share rank 1', () => {
  const h = dailyHistory([
    row('2026-07-19', 'a', 500), row('2026-07-19', 'b', 400),
    row('2026-07-20', 'x', 700), row('2026-07-20', 'y', 700), row('2026-07-20', 'z', 300),
  ]);
  assert.deepEqual(h.map((d) => d.date), ['2026-07-20', '2026-07-19']);
  assert.deepEqual(h[0].ranked.filter((r) => r.rank === 1).map((r) => r.name), ['x', 'y']);
  assert.equal(h[1].ranked[0].name, 'a');
  assert.equal(h[1].ranked[0].score, 500);
});

// ---- Season points ----

const dayRows = (date, scores) => Object.entries(scores).map(([id, f]) => row(date, id, f));
// Eight mid-field players, so a day has a realistic field and someone can be 10th.
const fillers = (base) => Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`f${i}`, base - i * 10]));

test('points follow the F1 table, 1 point for the rest of the field', () => {
  const s = computeStandings(dayRows('2026-07-01', { leader: 700, bob: 690, ...fillers(680), alice: 500 }), CFG);
  const pts = Object.fromEntries(s.leaderboard.map((p) => [p.playerId, p.points]));
  assert.deepEqual(pts, {
    leader: 25, bob: 18, f0: 15, f1: 12, f2: 10, f3: 8, f4: 6, f5: 4, f6: 2, f7: 1,
    alice: 1, // 11th, past the end of the table
  });
});

// The whole reason points exist: consistent runner-up finishes beat one win and
// nothing else, which the old wins-first sort could never do.
const RUNNER_UP_SEASON = [
  ...dayRows('2026-07-01', { alice: 700, bob: 690, ...fillers(680) }),          // alice wins
  ...dayRows('2026-07-02', { leader: 700, bob: 690, ...fillers(680), alice: 500 }), // alice last
  ...dayRows('2026-07-03', { leader: 700, bob: 690, ...fillers(680), alice: 500 }),
];

test('points: three 2nd places beat one win and two last places', () => {
  const s = computeStandings(RUNNER_UP_SEASON, CFG);
  const bob = s.leaderboard.find((p) => p.playerId === 'bob');
  const alice = s.leaderboard.find((p) => p.playerId === 'alice');
  assert.equal(bob.points, 54);            // 18 * 3
  assert.equal(alice.points, 27);          // 25 + 1 + 1
  assert.ok(s.leaderboard.indexOf(bob) < s.leaderboard.indexOf(alice));
});

test('medals: one win beats any number of 2nd places', () => {
  const s = computeStandings(RUNNER_UP_SEASON, CFG, 'medals');
  const ids = s.leaderboard.map((p) => p.playerId);
  assert.equal(ids[0], 'leader');          // 2 wins
  assert.ok(ids.indexOf('alice') < ids.indexOf('bob'));  // 1 win > 3 seconds
});

test('medals falls through 2nds and 3rds before points decide', () => {
  const s = computeStandings([
    // Nobody wins twice; a and b tie on 1sts and 2nds, so 3rds separate them.
    ...dayRows('2026-07-01', { a: 700, b: 690, c: 680 }),
    ...dayRows('2026-07-02', { b: 700, a: 690, c: 680 }),
    ...dayRows('2026-07-03', { c: 700, a: 680, b: 670 }),  // a 2nd, b 3rd
  ], CFG, 'medals');
  assert.deepEqual(s.leaderboard.map((p) => p.playerId), ['a', 'b', 'c']);
  assert.deepEqual(s.leaderboard[0].podiums, [1, 2, 0]);
});
