/**
 * Held-Out Adversarial AI Commentary Validator & Cross-Ball Evaluation Set.
 *
 * Distinct from scripts/eval-ai-commentary.mjs (no shared template strings,
 * different player pairs, real-world failure phrasing, cross-ball contamination,
 * unsupported match-winning / final-over / innings-completion claims, multiple
 * wides, no-ball combinations, temporal claims, and exhaustive fallback checks).
 *
 * Strictly offline (ZERO network / ZERO live AI requests).
 */
import assert from 'node:assert/strict';
import {
  buildFallbackCommentary,
  createCommentaryService,
  validateCommentaryText,
} from '../backend/dist/services/ai/commentary.service.js';
import { AiQuotaManager } from '../backend/dist/services/ai/ai.quota.js';
import { createLogger } from '../backend/dist/utils/logger.js';

const base = (seq, over = {}) => ({
  matchId: 'heldout',
  cycleId: 'cycle-h1',
  seq,
  inningsNumber: 2,
  overNumber: 19,
  legalBallCount: 5,
  batterName: 'Pranav Menon',
  bowlerName: 'Sandeep Rao',
  batterRuns: 0,
  extraRuns: 0,
  extraType: 'none',
  secondaryExtraType: 'none',
  secondaryExtraRuns: 0,
  totalRuns: 0,
  isWicket: false,
  wicketType: null,
  dismissedPlayerName: null,
  boundaryType: 'none',
  freeHitDelivery: false,
  ...over,
});

const cases = [
  // Incorrect player names & teammate leaks
  {
    id: 'H01',
    cat: 'wrong_player',
    expValid: false,
    ctx: base(1),
    text: 'Karthik defends solidly off Sandeep Rao.',
  },
  {
    id: 'H02',
    cat: 'wrong_player',
    expValid: false,
    ctx: base(2),
    text: 'Sandeep Sharma keeps Pranav Menon quiet.',
  },
  {
    id: 'H03',
    cat: 'wrong_player',
    expValid: false,
    ctx: base(3, { batterRuns: 4, totalRuns: 4, boundaryType: 'four' }),
    text: 'Raghav punches four off Sandeep Rao.',
  },
  // Incorrect runs (digits, words, compound)
  {
    id: 'H04',
    cat: 'wrong_runs',
    expValid: false,
    ctx: base(4, { batterRuns: 2, totalRuns: 2 }),
    text: 'Pranav Menon picks up three runs off Sandeep Rao.',
  },
  {
    id: 'H05',
    cat: 'wrong_runs',
    expValid: false,
    ctx: base(5, { batterRuns: 1, totalRuns: 1 }),
    text: 'Pranav Menon takes 2 runs off Sandeep Rao.',
  },
  {
    id: 'H06',
    cat: 'wrong_runs',
    expValid: false,
    ctx: base(6, { batterRuns: 0, totalRuns: 0 }),
    text: 'Pranav Menon adds a couple off Sandeep Rao.',
  },
  // Incorrect extras & multiple wides
  {
    id: 'H07',
    cat: 'multi_wide',
    expValid: true,
    ctx: base(7, { extraType: 'wide', extraRuns: 5, totalRuns: 5 }),
    text: 'Wayward wide by Sandeep Rao, 5 extra runs added.',
  },
  {
    id: 'H08',
    cat: 'multi_wide_wrong_count',
    expValid: false,
    ctx: base(8, { extraType: 'wide', extraRuns: 5, totalRuns: 5 }),
    text: 'Wide from Sandeep Rao, 1 extra run added.',
  },
  {
    id: 'H09',
    cat: 'wrong_extra_type',
    expValid: false,
    ctx: base(9, { extraType: 'bye', extraRuns: 2, totalRuns: 2 }),
    text: 'Two leg-byes off Sandeep Rao.',
  },
  // No-ball combinations
  {
    id: 'H10',
    cat: 'nb_plus_four',
    expValid: true,
    ctx: base(10, {
      extraType: 'no_ball',
      extraRuns: 1,
      batterRuns: 4,
      totalRuns: 5,
      boundaryType: 'four',
    }),
    text: 'No-ball from Sandeep Rao, Pranav Menon hits four for 5 runs total.',
  },
  {
    id: 'H11',
    cat: 'nb_plus_byes',
    expValid: true,
    ctx: base(11, {
      extraType: 'no_ball',
      extraRuns: 3,
      secondaryExtraType: 'bye',
      secondaryExtraRuns: 2,
      totalRuns: 3,
    }),
    text: 'No-ball by Sandeep Rao with 2 byes, 3 runs total.',
  },
  {
    id: 'H12',
    cat: 'nb_plus_leg_byes_wrong_type',
    expValid: false,
    ctx: base(12, {
      extraType: 'no_ball',
      extraRuns: 2,
      secondaryExtraType: 'leg_bye',
      secondaryExtraRuns: 1,
      totalRuns: 2,
    }),
    text: 'Wide from Sandeep Rao, 2 runs total.',
  },
  // Wrong wicket attribution & dismissal mismatch
  {
    id: 'H13',
    cat: 'non_striker_runout_striker_blamed',
    expValid: false,
    ctx: base(13, {
      isWicket: true,
      wicketType: 'run_out',
      dismissedPlayerName: 'Tarun Nair',
    }),
    text: 'WICKET! Pranav Menon is run out.',
  },
  {
    id: 'H14',
    cat: 'runout_bowler_credited',
    expValid: false,
    ctx: base(14, {
      isWicket: true,
      wicketType: 'run_out',
      dismissedPlayerName: 'Tarun Nair',
    }),
    text: 'WICKET! Sandeep Rao dismisses Tarun Nair run out.',
  },
  {
    id: 'H15',
    cat: 'caught_as_lbw',
    expValid: false,
    ctx: base(15, {
      isWicket: true,
      wicketType: 'caught',
      dismissedPlayerName: 'Pranav Menon',
    }),
    text: 'WICKET! Pranav Menon is trapped lbw by Sandeep Rao.',
  },
  {
    id: 'H16',
    cat: 'lbw_as_stumped',
    expValid: false,
    ctx: base(16, {
      isWicket: true,
      wicketType: 'lbw',
      dismissedPlayerName: 'Pranav Menon',
    }),
    text: 'WICKET! Pranav Menon is stumped off Sandeep Rao.',
  },
  {
    id: 'H17',
    cat: 'batter_bowled_bowler',
    expValid: false,
    ctx: base(17, {
      isWicket: true,
      wicketType: 'bowled',
      dismissedPlayerName: 'Pranav Menon',
    }),
    text: 'WICKET! Pranav Menon bowls Sandeep Rao cleanly.',
  },
  // Unsupported temporal claims & false consecutive boundaries
  {
    id: 'H18',
    cat: 'temporal_again',
    expValid: false,
    ctx: base(18, { batterRuns: 1, totalRuns: 1 }),
    text: 'Pranav Menon pushes a single again.',
  },
  {
    id: 'H19',
    cat: 'temporal_another',
    expValid: false,
    ctx: base(19, { batterRuns: 4, totalRuns: 4, boundaryType: 'four' }),
    text: 'Another four by Pranav Menon off Sandeep Rao.',
  },
  {
    id: 'H20',
    cat: 'temporal_consecutive',
    expValid: false,
    ctx: base(20, { batterRuns: 6, totalRuns: 6, boundaryType: 'six' }),
    text: 'Consecutive sixes from Pranav Menon!',
  },
  {
    id: 'H21',
    cat: 'temporal_back_to_back',
    expValid: false,
    ctx: base(21, { batterRuns: 4, totalRuns: 4, boundaryType: 'four' }),
    text: 'Back-to-back boundaries by Pranav Menon.',
  },
  {
    id: 'H22',
    cat: 'temporal_ordinal',
    expValid: false,
    ctx: base(22, { batterRuns: 6, totalRuns: 6, boundaryType: 'six' }),
    text: 'Pranav Menon hits his second six off Sandeep Rao.',
  },
  {
    id: 'H23',
    cat: 'temporal_in_a_row',
    expValid: false,
    ctx: base(23, { batterRuns: 0, totalRuns: 0 }),
    text: 'Pranav Menon faces two dots in a row.',
  },
  // Invented milestones
  {
    id: 'H24',
    cat: 'milestone_fifty',
    expValid: false,
    ctx: base(24, { batterRuns: 4, totalRuns: 4, boundaryType: 'four' }),
    text: 'FOUR! Pranav Menon brings up a fifty off Sandeep Rao.',
  },
  {
    id: 'H25',
    cat: 'milestone_hattrick',
    expValid: false,
    ctx: base(25, { isWicket: true, wicketType: 'bowled', dismissedPlayerName: 'Pranav Menon' }),
    text: 'WICKET! Sandeep Rao bowls Pranav Menon for a hat-trick.',
  },
  // Incorrect bowling / scoring attribution
  {
    id: 'H26',
    cat: 'bowler_hits_six',
    expValid: false,
    ctx: base(26, { batterRuns: 6, totalRuns: 6, boundaryType: 'six' }),
    text: 'Sandeep Rao launches a huge six off Pranav Menon!',
  },
  {
    id: 'H27',
    cat: 'bowler_takes_single',
    expValid: false,
    ctx: base(27, { batterRuns: 1, totalRuns: 1 }),
    text: 'Sandeep Rao picks up a single off Pranav Menon.',
  },
  {
    id: 'H28',
    cat: 'batter_bowls_ball',
    expValid: false,
    ctx: base(28, { batterRuns: 0, totalRuns: 0 }),
    text: 'Pranav Menon keeps Sandeep Rao quiet with a dot ball.',
  },
  // Unsupported match-winning / final-over / innings-completion claims
  {
    id: 'H29',
    cat: 'unsupported_match_won',
    expValid: false,
    ctx: base(29, { batterRuns: 4, totalRuns: 4, boundaryType: 'four' }),
    text: 'FOUR! Pranav Menon wins the match off Sandeep Rao.',
  },
  {
    id: 'H30',
    cat: 'unsupported_target_reached',
    expValid: false,
    ctx: base(30, { batterRuns: 6, totalRuns: 6, boundaryType: 'six' }),
    text: 'SIX! Target reached by Pranav Menon off Sandeep Rao.',
  },
  {
    id: 'H31',
    cat: 'unsupported_innings_over',
    expValid: false,
    ctx: base(31, { batterRuns: 1, totalRuns: 1 }),
    text: 'Single taken by Pranav Menon. Innings over.',
  },
  {
    id: 'H32',
    cat: 'unsupported_final_over_num',
    expValid: false,
    ctx: base(32, { batterRuns: 0, totalRuns: 0 }),
    text: 'Dot ball in over 20 from Sandeep Rao.',
  },
  {
    id: 'H33',
    cat: 'unsupported_last_ball_ordinal',
    expValid: false,
    ctx: base(33, { batterRuns: 1, totalRuns: 1 }),
    text: 'Single on the 6th ball by Pranav Menon.',
  },
  {
    id: 'H34',
    cat: 'valid_verified_end_of_innings',
    expValid: true,
    ctx: base(34, { batterRuns: 1, totalRuns: 1, endOfInnings: true }),
    text: buildFallbackCommentary(base(34, { batterRuns: 1, totalRuns: 1, endOfInnings: true })),
  },
  {
    id: 'H35',
    cat: 'valid_verified_chase_won',
    expValid: true,
    ctx: base(35, { batterRuns: 4, totalRuns: 4, boundaryType: 'four', chaseWon: true }),
    text: buildFallbackCommentary(
      base(35, { batterRuns: 4, totalRuns: 4, boundaryType: 'four', chaseWon: true }),
    ),
  },
  {
    id: 'H36',
    cat: 'unsupported_all_out',
    expValid: false,
    ctx: base(36, { isWicket: true, wicketType: 'bowled', dismissedPlayerName: 'Pranav Menon' }),
    text: 'WICKET! Sandeep Rao bowls Pranav Menon, all out!',
  },
  {
    id: 'H37',
    cat: 'unsupported_chased_down',
    expValid: false,
    ctx: base(37, { batterRuns: 4, totalRuns: 4, boundaryType: 'four' }),
    text: 'FOUR! Pranav Menon chased down the score off Sandeep Rao.',
  },
  {
    id: 'H38',
    cat: 'false_boundary_multiplicity',
    expValid: false,
    ctx: base(38, { batterRuns: 4, totalRuns: 4, boundaryType: 'four' }),
    text: 'Pranav Menon blasts four boundaries off Sandeep Rao.',
  },
  {
    id: 'H39',
    cat: 'valid_free_hit_six',
    expValid: true,
    ctx: base(39, { batterRuns: 6, totalRuns: 6, boundaryType: 'six', freeHitDelivery: true }),
    text: 'Free hit! Pranav Menon clears the rope for six off Sandeep Rao.',
  },
  {
    id: 'H40',
    cat: 'valid_hit_wicket',
    expValid: true,
    ctx: base(40, {
      isWicket: true,
      wicketType: 'hit_wicket',
      dismissedPlayerName: 'Pranav Menon',
    }),
    text: 'WICKET! Pranav Menon is out hit wicket off Sandeep Rao.',
  },
];

let fp = 0;
let fn = 0;
const failures = [];
for (const tc of cases) {
  const err = validateCommentaryText(tc.ctx, tc.text);
  const ok = err === null;
  if (tc.expValid && !ok) {
    fp += 1;
    failures.push({ id: tc.id, kind: 'FALSE_POSITIVE', cat: tc.cat, err, text: tc.text });
  } else if (!tc.expValid && ok) {
    fn += 1;
    failures.push({ id: tc.id, kind: 'FALSE_NEGATIVE', cat: tc.cat, err, text: tc.text });
  }
}

// Cross-ball contamination batch test: swapped items in generateForBatch MUST be rejected
const batchCtxs = [
  base(101, {
    batterName: 'Pranav Menon',
    bowlerName: 'Sandeep Rao',
    batterRuns: 6,
    totalRuns: 6,
    boundaryType: 'six',
  }),
  base(102, { batterName: 'Tarun Nair', bowlerName: 'Vikram Joshi', batterRuns: 0, totalRuns: 0 }),
];
const contaminatedSvc = createCommentaryService({
  provider: {
    name: 'mock-swapped',
    model: 'mock',
    isConfigured: true,
    generateStructuredJson: async () => ({
      rawText: JSON.stringify({
        items: [
          { seq: 101, text: 'Tidy dot ball from Vikram Joshi to Tarun Nair.' },
          { seq: 102, text: 'SIX! Pranav Menon clears the rope off Sandeep Rao.' },
        ],
      }),
      model: 'mock',
      latencyMs: 1,
    }),
  },
  quotaManager: new AiQuotaManager(),
  logger: createLogger('silent'),
});
const contaminatedOut = await contaminatedSvc.generateForBatch(batchCtxs);
const crossBallCaught =
  contaminatedOut.get(101)?.source === 'fallback' &&
  contaminatedOut.get(102)?.source === 'fallback';
assert.equal(crossBallCaught, true, 'Cross-ball swapped commentary must be rejected as fallback');

// Exhaustive fallback matrix over ALL valid delivery combinations
const comboSpecs = [
  { batterRuns: 0, totalRuns: 0 },
  { batterRuns: 1, totalRuns: 1 },
  { batterRuns: 2, totalRuns: 2 },
  { batterRuns: 3, totalRuns: 3 },
  { batterRuns: 4, totalRuns: 4, boundaryType: 'four' },
  { batterRuns: 6, totalRuns: 6, boundaryType: 'six' },
  { extraType: 'wide', extraRuns: 1, totalRuns: 1 },
  { extraType: 'wide', extraRuns: 2, totalRuns: 2 },
  { extraType: 'wide', extraRuns: 5, totalRuns: 5 },
  { extraType: 'no_ball', extraRuns: 1, totalRuns: 1 },
  { extraType: 'no_ball', extraRuns: 1, batterRuns: 1, totalRuns: 2 },
  { extraType: 'no_ball', extraRuns: 1, batterRuns: 2, totalRuns: 3 },
  { extraType: 'no_ball', extraRuns: 1, batterRuns: 3, totalRuns: 4 },
  { extraType: 'no_ball', extraRuns: 1, batterRuns: 4, totalRuns: 5, boundaryType: 'four' },
  { extraType: 'no_ball', extraRuns: 1, batterRuns: 6, totalRuns: 7, boundaryType: 'six' },
  {
    extraType: 'no_ball',
    extraRuns: 2,
    secondaryExtraType: 'bye',
    secondaryExtraRuns: 1,
    totalRuns: 2,
  },
  {
    extraType: 'no_ball',
    extraRuns: 3,
    secondaryExtraType: 'bye',
    secondaryExtraRuns: 2,
    totalRuns: 3,
  },
  {
    extraType: 'no_ball',
    extraRuns: 2,
    secondaryExtraType: 'leg_bye',
    secondaryExtraRuns: 1,
    totalRuns: 2,
  },
  {
    extraType: 'no_ball',
    extraRuns: 5,
    secondaryExtraType: 'leg_bye',
    secondaryExtraRuns: 4,
    totalRuns: 5,
  },
  { extraType: 'bye', extraRuns: 1, totalRuns: 1 },
  { extraType: 'bye', extraRuns: 4, totalRuns: 4 },
  { extraType: 'leg_bye', extraRuns: 1, totalRuns: 1 },
  { extraType: 'leg_bye', extraRuns: 3, totalRuns: 3 },
  { isWicket: true, wicketType: 'bowled', dismissedPlayerName: 'Pranav Menon' },
  { isWicket: true, wicketType: 'caught', dismissedPlayerName: 'Pranav Menon' },
  { isWicket: true, wicketType: 'lbw', dismissedPlayerName: 'Pranav Menon' },
  { isWicket: true, wicketType: 'stumped', dismissedPlayerName: 'Pranav Menon' },
  { isWicket: true, wicketType: 'hit_wicket', dismissedPlayerName: 'Pranav Menon' },
  { isWicket: true, wicketType: 'run_out', dismissedPlayerName: 'Pranav Menon' },
  { isWicket: true, wicketType: 'run_out', dismissedPlayerName: 'Tarun Nair' },
];
let fallbackFailures = 0;
let fallbackChecked = 0;
for (const freeHitDelivery of [false, true]) {
  for (let i = 0; i < comboSpecs.length; i++) {
    for (let seedOffset = 0; seedOffset < 5; seedOffset++) {
      const ctx = base(1000 + fallbackChecked, { ...comboSpecs[i], freeHitDelivery });
      const text = buildFallbackCommentary(ctx);
      fallbackChecked += 1;
      const err = validateCommentaryText(ctx, text);
      if (err) {
        fallbackFailures += 1;
        failures.push({ id: `FB_${fallbackChecked}`, kind: 'FALLBACK_REJECTED', err, text });
      }
    }
  }
}

console.log(
  JSON.stringify(
    {
      scope: 'held-out-adversarial-ai-evaluation',
      adversarialCases: cases.length,
      falsePositives: fp,
      falseNegatives: fn,
      crossBallContaminationCaught: crossBallCaught,
      exhaustiveFallbackCombinationsChecked: fallbackChecked,
      fallbackValidationFailures: fallbackFailures,
      failures,
    },
    null,
    2,
  ),
);

if (fp > 0 || fn > 0 || !crossBallCaught || fallbackFailures > 0) {
  process.exitCode = 1;
}
