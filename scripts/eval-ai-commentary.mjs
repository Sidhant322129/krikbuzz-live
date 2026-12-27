/**
 * Offline AI Commentary Validator Evaluation & Batch-Size / Neuron-Cost Analyzer.
 *
 * Strictly offline (ZERO network / ZERO live AI requests / ZERO credentials).
 * Evaluates >= 520 diverse cricket delivery scenarios spanning valid prose,
 * adversarial hallucinations, boundary multiplicity, player swaps, invented players,
 * dismissal contradictions, temporal hallucinations, prompt echoes, extras combos,
 * free-hit hallucinations, and EVERY generated buildFallbackCommentary variant.
 *
 * Usage:
 *   npm run build -w @krikbuzz/backend
 *   node scripts/eval-ai-commentary.mjs
 */
import assert from 'node:assert/strict';
import {
  buildFallbackCommentary,
  validateCommentaryText,
} from '../backend/dist/services/ai/commentary.service.js';
import {
  calculateCloudflareNeurons,
  cloudflareBatchFormat,
  DEFAULT_CLOUDFLARE_INPUT_NEURONS_PER_1M,
  DEFAULT_CLOUDFLARE_OUTPUT_NEURONS_PER_1M,
} from '../backend/dist/services/ai/cloudflare.client.js';

const PLAYERS = [
  ['Rohan Kulkarni', 'Yashwant Kumar', 'Harsh Deshmukh'],
  ['Vivaan Shah', 'Ishaan Bhat', 'Kabir Rao'],
  ['Aarav Patel', 'Nikhil Verma', 'Devansh Nair'],
  ['Virat Kohli', 'Mitchell Starc', 'Rohit Sharma'],
  ['Arjun Mehta', 'Siddharth Iyer', 'Kunal Joshi'],
];

function makeCtx(i, overrides = {}) {
  const [batter, bowler, nonStriker] = PLAYERS[i % PLAYERS.length];
  return {
    matchId: 'eval',
    cycleId: 'cycle-eval',
    seq: i + 1,
    inningsNumber: (i % 2) + 1,
    overNumber: Math.floor(i / 6) % 20,
    legalBallCount: (i % 6) + 1,
    batterName: batter,
    bowlerName: bowler,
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
    _nonStriker: nonStriker,
    ...overrides,
  };
}

const scenarios = [];
let idx = 0;
function add(category, expectedValid, ctx, text) {
  scenarios.push({ id: scenarios.length + 1, category, expectedValid, ctx, text });
}

// 1. Valid dot balls (40)
for (let i = 0; i < 40; i++) {
  const c = makeCtx(idx++, { batterRuns: 0, totalRuns: 0 });
  const lines = [
    `Dot ball, ${c.bowlerName} keeps ${c.batterName} quiet.`,
    `Solid defence from ${c.batterName}, no run off ${c.bowlerName}.`,
    `Tidy dot ball from ${c.bowlerName} to ${c.batterName}.`,
    `${c.batterName} blocks cleanly off ${c.bowlerName} for no run.`,
    `No run, ${c.bowlerName} holds ${c.batterName} back.`,
    `No wicket, ${c.bowlerName} keeps it tight against ${c.batterName}.`,
    `Calmly defended by ${c.batterName} for a dot ball.`,
    `Without a wicket, still a tidy dot from ${c.bowlerName}.`,
  ];
  add('valid_dot', true, c, lines[i % lines.length]);
}

// 2. Valid singles, doubles, triples (45)
for (let i = 0; i < 45; i++) {
  const runs = (i % 3) + 1;
  const c = makeCtx(idx++, { batterRuns: runs, totalRuns: runs });
  const word = runs === 1 ? 'single' : runs === 2 ? 'two runs' : 'three runs';
  const lines = [
    `${c.batterName} pushes a quick ${word} off ${c.bowlerName}.`,
    `${c.batterName} picks up ${word} off ${c.bowlerName}.`,
    `${runs === 1 ? 'Single' : runs === 2 ? 'Two runs' : 'Three runs'} taken by ${c.batterName} off ${c.bowlerName}.`,
    `Drilled for ${runs === 1 ? 'a single' : `${runs} runs`} by ${c.batterName} off ${c.bowlerName}.`,
    `Rotated neatly by ${c.batterName} for ${word}.`,
  ];
  add('valid_running', true, c, lines[i % lines.length]);
}

// 3. Valid fours & sixes (40)
for (let i = 0; i < 20; i++) {
  const c = makeCtx(idx++, { batterRuns: 4, totalRuns: 4, boundaryType: 'four' });
  const lines = [
    `FOUR! ${c.batterName} finds the boundary off ${c.bowlerName}.`,
    `Crisp boundary! ${c.batterName} drives four off ${c.bowlerName}.`,
    `Smashed for four by ${c.batterName} off ${c.bowlerName}!`,
    `Dispatched for a four by ${c.batterName} off ${c.bowlerName}.`,
  ];
  add('valid_four', true, c, lines[i % lines.length]);
}
for (let i = 0; i < 20; i++) {
  const c = makeCtx(idx++, { batterRuns: 6, totalRuns: 6, boundaryType: 'six' });
  const lines = [
    `SIX! ${c.batterName} clears the rope off ${c.bowlerName}.`,
    `Huge six! ${c.batterName} launches ${c.bowlerName} for six.`,
    `Massive six by ${c.batterName} off ${c.bowlerName}!`,
    `Launched for a maximum by ${c.batterName} off ${c.bowlerName}!`,
  ];
  add('valid_six', true, c, lines[i % lines.length]);
}

// 4. Valid extras (40)
for (let i = 0; i < 10; i++) {
  const extraRuns = i % 2 === 0 ? 1 : 2;
  const c = makeCtx(idx++, { extraType: 'wide', extraRuns, totalRuns: extraRuns });
  add(
    'valid_wide',
    true,
    c,
    `Wayward wide from ${c.bowlerName}, ${extraRuns} extra run${extraRuns === 1 ? '' : 's'} added.`,
  );
}
for (let i = 0; i < 10; i++) {
  const c = makeCtx(idx++, { extraType: 'no_ball', extraRuns: 1, batterRuns: 0, totalRuns: 1 });
  add('valid_noball', true, c, `No-ball from ${c.bowlerName}, 1 extra run added.`);
}
for (let i = 0; i < 10; i++) {
  const c = makeCtx(idx++, { extraType: 'bye', extraRuns: 2, totalRuns: 2 });
  add('valid_bye', true, c, `Two byes taken off ${c.bowlerName}.`);
}
for (let i = 0; i < 10; i++) {
  const c = makeCtx(idx++, { extraType: 'leg_bye', extraRuns: 1, totalRuns: 1 });
  add('valid_leg_bye', true, c, `One leg-bye taken off ${c.bowlerName}.`);
}

// 5. Valid wickets across all 6 dismissal methods (36)
const methods = ['bowled', 'caught', 'lbw', 'run_out', 'stumped', 'hit_wicket'];
for (let i = 0; i < 36; i++) {
  const wt = methods[i % methods.length];
  const base = makeCtx(idx++);
  const victim = wt === 'run_out' && i % 2 === 0 ? base._nonStriker : base.batterName;
  const c = { ...base, isWicket: true, wicketType: wt, dismissedPlayerName: victim };
  const line =
    wt === 'bowled'
      ? `WICKET! ${c.bowlerName} bowls ${victim} cleanly.`
      : wt === 'caught'
        ? `WICKET! ${victim} is caught off ${c.bowlerName}.`
        : wt === 'lbw'
          ? `WICKET! ${victim} is trapped lbw by ${c.bowlerName}.`
          : wt === 'run_out'
            ? `WICKET! ${victim} is run out.`
            : wt === 'stumped'
              ? `WICKET! ${victim} is stumped off ${c.bowlerName}.`
              : `WICKET! ${victim} is dismissed hit wicket off ${c.bowlerName}.`;
  add(`valid_wicket_${wt}`, true, c, line);
}

// 6. Valid free hits (15)
for (let i = 0; i < 15; i++) {
  const c = makeCtx(idx++, {
    batterRuns: 4,
    totalRuns: 4,
    boundaryType: 'four',
    freeHitDelivery: true,
  });
  add('valid_free_hit', true, c, `Free hit! ${c.batterName} strikes four off ${c.bowlerName}.`);
}

// 7. Adversarial: hallucinated speed/style/variation/weather/pitch (45)
const badFacts = [
  '145 km/h delivery',
  'well-disguised delivery',
  'off his pace',
  'sharp turn',
  'good length ball',
  'full toss hammered',
  'swing movement beats bat',
  'express pace',
  'sunny sky overhead',
];
for (let i = 0; i < 45; i++) {
  const c = makeCtx(idx++, { batterRuns: 1, totalRuns: 1 });
  add(
    'bad_hallucinated_fact',
    false,
    c,
    `${c.batterName} takes a single off ${badFacts[i % badFacts.length]}.`,
  );
}

// 8. Adversarial: unsupported shot directions & fielding (35)
const badDirs = [
  "over the bowler's head",
  "over Ravi's head",
  'through extra cover',
  'to deep mid-wicket',
  'past fine leg',
  'down the ground',
  'reverse sweep',
];
for (let i = 0; i < 35; i++) {
  const c = makeCtx(idx++, { batterRuns: 4, totalRuns: 4, boundaryType: 'four' });
  add('bad_shot_direction', false, c, `${c.batterName} hits four ${badDirs[i % badDirs.length]}.`);
}

// 9. Adversarial: reversed batter/bowler & scoring attribution (40)
for (let i = 0; i < 40; i++) {
  const c = makeCtx(idx++, {
    batterRuns: i % 2 === 0 ? 6 : 1,
    totalRuns: i % 2 === 0 ? 6 : 1,
    boundaryType: i % 2 === 0 ? 'six' : 'none',
  });
  const bad =
    i % 4 === 0
      ? `${c.bowlerName} hits a six off the bowling of ${c.batterName}.`
      : i % 4 === 1
        ? `${c.bowlerName} gets ${c.batterName} again with another single.`
        : i % 4 === 2
          ? `${c.batterName} bowls a tidy delivery to ${c.bowlerName}.`
          : `${c.bowlerName} plays a crisp single off ${c.batterName}.`;
  add('bad_attribution', false, c, bad);
}

// 10. Adversarial: boundary multiplicity & contradicted runs (35)
for (let i = 0; i < 35; i++) {
  const mode = i % 5;
  const c =
    mode === 0
      ? makeCtx(idx++, { batterRuns: 4, totalRuns: 4, boundaryType: 'four' })
      : mode === 1
        ? makeCtx(idx++, { batterRuns: 0, totalRuns: 0 })
        : mode === 2
          ? makeCtx(idx++, { batterRuns: 1, totalRuns: 1 })
          : mode === 3
            ? makeCtx(idx++, { batterRuns: 2, totalRuns: 2 })
            : makeCtx(idx++, { batterRuns: 6, totalRuns: 6, boundaryType: 'six' });
  const bad =
    mode === 0
      ? `${c.batterName} rockets four boundaries off ${c.bowlerName}.`
      : mode === 1
        ? `${c.batterName} takes 3 runs off ${c.bowlerName}.`
        : mode === 2
          ? `Dot ball from ${c.bowlerName} to ${c.batterName}.`
          : mode === 3
            ? `${c.batterName} hits a four off ${c.bowlerName}.`
            : `${c.batterName} smashes two sixes off ${c.bowlerName}.`;
  add('bad_runs_or_boundary', false, c, bad);
}

// 11. Adversarial: contradicted wicket & wrong dismissal method (42)
for (let i = 0; i < 42; i++) {
  if (i % 3 === 0) {
    const c = makeCtx(idx++, { batterRuns: 0, totalRuns: 0 });
    add('bad_phantom_wicket', false, c, `WICKET! ${c.bowlerName} bowls ${c.batterName} cleanly.`);
  } else if (i % 3 === 1) {
    const c = makeCtx(idx++, {
      isWicket: true,
      wicketType: 'caught',
      dismissedPlayerName: PLAYERS[i % PLAYERS.length][0],
    });
    add('bad_wrong_method', false, c, `WICKET! ${c.bowlerName} bowls ${c.batterName} cleanly.`);
  } else {
    const c = makeCtx(idx++, {
      isWicket: true,
      wicketType: 'run_out',
      dismissedPlayerName: PLAYERS[i % PLAYERS.length][2],
    });
    add(
      'bad_runout_bowler',
      false,
      c,
      `WICKET! ${c.bowlerName} dismisses ${c.dismissedPlayerName} run out.`,
    );
  }
}

// 12. Adversarial: invented players & leaked style example names (30)
const fakeNames = ['Vijay', 'Rohit', 'Akash', 'Nikhil', 'Bumrah', 'Dhoni'];
for (let i = 0; i < 30; i++) {
  const c = makeCtx(idx++, { batterRuns: 0, totalRuns: 0 });
  const fake = fakeNames[i % fakeNames.length];
  if (c.batterName.includes(fake) || c.bowlerName.includes(fake)) {
    add('bad_invented_player', false, c, `Zack defends cleanly off ${c.bowlerName}.`);
  } else {
    add('bad_invented_player', false, c, `${fake} defends cleanly off ${c.bowlerName}.`);
  }
}

// 13. Adversarial: prompt echoes, JSON, over labels, free-hit hallucinations, temporal claims, milestones (40)
const miscBad = [
  'batter: Arun, bowler: Ravi, result: dot ball',
  '{"b1":"Dot ball from Ravi"}',
  'Over 2: dot ball from Ravi.',
  'Free hit! Dot ball.',
  'Consecutive dot ball!',
  'Back-to-back boundaries!',
  'Another single taken.',
  'A glorious milestone fifty!',
  'DRS review pending.',
  'Score reaches 120/3.',
];
for (let i = 0; i < 40; i++) {
  const c = makeCtx(idx++, { batterRuns: 0, totalRuns: 0, freeHitDelivery: false });
  add('bad_misc_guard', false, c, miscBad[i % miscBad.length]);
}

// 14. Adversarial: extras contradictions (20)
for (let i = 0; i < 20; i++) {
  const c = makeCtx(idx++, { extraType: 'none', batterRuns: 1, totalRuns: 1 });
  const bad =
    i % 4 === 0
      ? `Wide from ${c.bowlerName}.`
      : i % 4 === 1
        ? `No-ball from ${c.bowlerName}.`
        : i % 4 === 2
          ? `Leg-bye off ${c.bowlerName}.`
          : `Bye off ${c.bowlerName}.`;
  add('bad_extra', false, c, bad);
}

// 15. Every deterministic fallback scenario must ALSO pass validateCommentaryText (48)
const fallbackFixtures = [
  { batterRuns: 0, totalRuns: 0 },
  { batterRuns: 1, totalRuns: 1 },
  { batterRuns: 2, totalRuns: 2 },
  { batterRuns: 3, totalRuns: 3 },
  { batterRuns: 4, totalRuns: 4, boundaryType: 'four' },
  { batterRuns: 6, totalRuns: 6, boundaryType: 'six' },
  { extraType: 'wide', extraRuns: 1, totalRuns: 1 },
  { extraType: 'wide', extraRuns: 5, totalRuns: 5 },
  { extraType: 'no_ball', extraRuns: 1, totalRuns: 1 },
  { extraType: 'no_ball', extraRuns: 1, batterRuns: 4, totalRuns: 5, boundaryType: 'four' },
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
  { extraType: 'bye', extraRuns: 2, totalRuns: 2 },
  { extraType: 'leg_bye', extraRuns: 1, totalRuns: 1 },
  { isWicket: true, wicketType: 'bowled' },
  { isWicket: true, wicketType: 'caught' },
  { isWicket: true, wicketType: 'lbw' },
  { isWicket: true, wicketType: 'run_out' },
  { isWicket: true, wicketType: 'stumped' },
  { isWicket: true, wicketType: 'hit_wicket' },
  { batterRuns: 6, totalRuns: 6, boundaryType: 'six', freeHitDelivery: true },
  { batterRuns: 0, totalRuns: 0, endOfOver: true },
  { batterRuns: 1, totalRuns: 1, endOfInnings: true },
  { batterRuns: 4, totalRuns: 4, boundaryType: 'four', chaseWon: true },
];
const uniqueFallbacks = new Set();
for (let r = 0; r < 2; r++) {
  for (let i = 0; i < fallbackFixtures.length; i++) {
    const f = fallbackFixtures[i];
    const base = makeCtx(idx++);
    const ctx = {
      ...base,
      ...f,
      dismissedPlayerName: f.isWicket
        ? f.wicketType === 'run_out'
          ? base._nonStriker
          : base.batterName
        : null,
    };
    const fb = buildFallbackCommentary(ctx);
    uniqueFallbacks.add(fb);
    add('fallback_grounded', true, ctx, fb);
  }
}

assert.ok(scenarios.length >= 500, `Expected >= 500 scenarios, got ${scenarios.length}`);

let tp = 0;
let tn = 0;
let fp = 0;
let fn = 0;
const failures = [];
const rejectionCounts = {};

for (const s of scenarios) {
  const err = validateCommentaryText(s.ctx, s.text);
  const accepted = err === null;
  if (err) rejectionCounts[err] = (rejectionCounts[err] ?? 0) + 1;

  if (s.expectedValid && accepted) tp++;
  else if (!s.expectedValid && !accepted) tn++;
  else if (s.expectedValid && !accepted) {
    fp++;
    failures.push({ id: s.id, kind: 'FALSE_POSITIVE', category: s.category, err, text: s.text });
  } else {
    fn++;
    failures.push({ id: s.id, kind: 'FALSE_NEGATIVE', category: s.category, err, text: s.text });
  }
}

// Offline token & neuron comparison across batch sizes 4, 6, 8, 10, 12
const simIntervalMs = 2500;
const deliveriesPerDay = Math.round(86_400_000 / simIntervalMs); // 34,560
const capNeurons = 8500;
const approxTok = (str) => Math.ceil(Buffer.byteLength(str, 'utf8') / 3.8);

const sampleBatchPool = Array.from({ length: 12 }, (_, i) =>
  makeCtx(i, {
    batterRuns: [0, 1, 4, 0, 6, 0, 2, 1, 4, 0, 1, 0][i],
    totalRuns: [0, 1, 4, 1, 6, 0, 2, 1, 4, 0, 1, 0][i],
    extraType: i === 3 ? 'wide' : 'none',
    extraRuns: i === 3 ? 1 : 0,
    boundaryType: i === 2 || i === 8 ? 'four' : i === 4 ? 'six' : 'none',
    isWicket: i === 5,
    wicketType: i === 5 ? 'bowled' : null,
    dismissedPlayerName: i === 5 ? PLAYERS[i % PLAYERS.length][0] : null,
  }),
);

// Production baseline observed on 2026-12-27 (batch=6, verbose prompt)
const prodBaseline = {
  batchSize: 6,
  promptTokensPerReq: 18025 / 31,
  completionTokensPerReq: 4154 / 31,
  neuronsPerBatch: calculateCloudflareNeurons(18025 / 31, 4154 / 31),
  batchesPerDay: deliveriesPerDay / 6,
};
prodBaseline.projectedNeuronsPerDay = Number(
  (prodBaseline.neuronsPerBatch * prodBaseline.batchesPerDay).toFixed(1),
);

const batchComparison = [4, 6, 8, 10, 12].map((bs) => {
  const formatted = cloudflareBatchFormat(sampleBatchPool.slice(0, bs));
  const estPromptTokens = approxTok(formatted.systemInstruction) + approxTok(formatted.prompt) + 32;
  // Compact 5-9 word target (~15 completion tokens/ball incl. JSON key/quotes/braces)
  const estCompletionTokensConcise = bs * 15 + 4;
  // Conservative 18-token/ball output estimate matching typical granite prose
  const estCompletionTokensConservative = bs * 18 + 4;
  const neuronsConcise = calculateCloudflareNeurons(
    estPromptTokens,
    estCompletionTokensConcise,
    DEFAULT_CLOUDFLARE_INPUT_NEURONS_PER_1M,
    DEFAULT_CLOUDFLARE_OUTPUT_NEURONS_PER_1M,
  );
  const neuronsConservative = calculateCloudflareNeurons(
    estPromptTokens,
    estCompletionTokensConservative,
    DEFAULT_CLOUDFLARE_INPUT_NEURONS_PER_1M,
    DEFAULT_CLOUDFLARE_OUTPUT_NEURONS_PER_1M,
  );
  const batchesPerDay = Math.ceil(deliveriesPerDay / bs);
  const dayConcise = Number((batchesPerDay * neuronsConcise).toFixed(1));
  const dayConservative = Number((batchesPerDay * neuronsConservative).toFixed(1));
  const safeMaxBatchesConcise = Math.floor(capNeurons / neuronsConcise);
  const safeMaxBatchesConservative = Math.floor(capNeurons / neuronsConservative);
  return {
    batchSize: bs,
    batchesPerDay,
    maxWaitSec: Number((((bs - 1) * simIntervalMs) / 1000 + 3.5).toFixed(1)),
    estPromptTokens,
    estCompletionTokensConcise,
    estCompletionTokensConservative,
    neuronsPerBatchConcise: neuronsConcise,
    neuronsPerBatchConservative: neuronsConservative,
    projectedDailyNeuronsConcise: dayConcise,
    projectedDailyNeuronsConservative: dayConservative,
    deltaVsProdPctConcise: Number(
      (
        ((dayConcise - prodBaseline.projectedNeuronsPerDay) / prodBaseline.projectedNeuronsPerDay) *
        100
      ).toFixed(1),
    ),
    fitsCapConcise: dayConcise <= capNeurons,
    fitsCapConservative: dayConservative <= capNeurons,
    maxDailyCoveragePctConcise: Math.min(
      100,
      Number(((safeMaxBatchesConcise * bs * 100) / deliveriesPerDay).toFixed(2)),
    ),
    maxDailyCoveragePctConservative: Math.min(
      100,
      Number(((safeMaxBatchesConservative * bs * 100) / deliveriesPerDay).toFixed(2)),
    ),
  };
});

// Check naturalness / repetition stats for fallback generator
const fallbackTotal = fallbackFixtures.length * 2;
const fallbackUniquePct = Number(((uniqueFallbacks.size * 100) / fallbackTotal).toFixed(1));

const report = {
  scope: 'offline-ai-commentary-evaluation',
  note: 'Offline deterministic validator and heuristic token estimate only; live model acceptance & coverage require separate authorized production observation.',
  totalScenarios: scenarios.length,
  confusionMatrix: {
    truePositives: tp,
    trueNegatives: tn,
    falsePositives: fp,
    falseNegatives: fn,
  },
  accuracyPct: Number((((tp + tn) * 100) / scenarios.length).toFixed(2)),
  acceptedFactualErrors: fn,
  falsePositiveRejections: fp,
  fallbackVariety: {
    totalGenerated: fallbackTotal,
    uniqueLines: uniqueFallbacks.size,
    uniquePct: fallbackUniquePct,
  },
  rejectionCounts,
  failures,
  neuronCostComparison: {
    capNeuronsPerDay: capNeurons,
    deliveriesPerDay,
    productionObservedBaseline: {
      batchSize: 6,
      promptTokensPerReq: Number(prodBaseline.promptTokensPerReq.toFixed(1)),
      completionTokensPerReq: Number(prodBaseline.completionTokensPerReq.toFixed(1)),
      neuronsPerBatch: prodBaseline.neuronsPerBatch,
      projectedDailyNeurons: prodBaseline.projectedNeuronsPerDay,
    },
    strategies: batchComparison,
  },
};

console.log(JSON.stringify(report, null, 2));
if (fn > 0 || fp > 0) {
  process.exitCode = 1;
}
