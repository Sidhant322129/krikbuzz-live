import { z } from 'zod';
import type { BoundaryType, CommentarySource, ExtraType, WicketType } from '@krikbuzz/shared';
import type { Logger } from '../../utils/logger.js';
import { AiServiceError } from './ai.errors.js';
import { AiCircuitBreaker, type AiProvider } from './ai.provider.js';
import { AiQuotaManager } from './ai.quota.js';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref?.();
  });
}

export interface CommentaryContext {
  readonly matchId: string;
  readonly cycleId: string;
  readonly seq: number;
  readonly inningsNumber: number;
  readonly overNumber: number;
  readonly legalBallCount: number;
  readonly batterName: string;
  readonly bowlerName: string;
  readonly batterRuns: number;
  readonly extraRuns: number;
  readonly extraType: ExtraType;
  readonly totalRuns: number;
  readonly isWicket: boolean;
  readonly wicketType: WicketType | null;
  readonly dismissedPlayerName?: string | null;
  readonly boundaryType: BoundaryType;
  readonly freeHitDelivery: boolean;
  /** Optional secondary extra metadata for richer grounded fallback wording (never required). */
  readonly secondaryExtraType?: 'none' | 'bye' | 'leg_bye';
  readonly secondaryExtraRuns?: number;
  /** Optional match lifecycle context flags (only used when explicitly verified by caller). */
  readonly endOfOver?: boolean;
  readonly endOfInnings?: boolean;
  readonly chaseWon?: boolean;
}

const commentaryJsonSchema = {
  type: 'object',
  properties: {
    text: { type: 'string' },
  },
  required: ['text'],
};

const commentaryOutputSchema = z.strictObject({
  text: z
    .string()
    .transform((s) => s.trim())
    .refine((s) => s.length >= 6 && s.length <= 240, 'Commentary length out of range'),
});

export const batchCommentaryJsonSchema = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          seq: { type: 'integer' },
          text: { type: 'string' },
        },
        required: ['seq', 'text'],
      },
    },
  },
  required: ['items'],
};

export const batchCommentaryOutputSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      seq: z.number().int().positive(),
      text: z
        .string()
        .transform((s) => s.trim())
        .refine((s) => s.length >= 6 && s.length <= 240, 'Commentary length out of range'),
    }),
  ),
});

const BALL_RULES = `Cricket. Max 14 words per ball, only supplied names and facts. The batter hits, scores or defends; the bowler bowls, concedes or dismisses. Never swap roles. runs=bat, tot=total, ext/extR=extra/runs, b=boundary, fh=free hit. Only mention a dismissal when w (type) and out (player) exist. Omit overs, other stats, shot details, edges, drops, appeals, speed, weather and milestones.`;
export const BATCH_COMMENTARY_SYSTEM_INSTRUCTION =
  BALL_RULES + ' JSON {"items":[{"seq":1,"text":"..."}]} once per input seq.';

export const ALLOWED_COMMENTARY_ERROR_CODES = new Set([
  'provider_disabled',
  'quota_exhausted',
  'circuit_open',
  'provider_error',
  'malformed_json',
  'invalid_schema',
  'unexpected_batch_seq',
  'duplicate_batch_seq',
  'missing_batch_item',
  'hallucinated_fact',
  'invented_milestone',
  'unsupported_temporal_claim',
  'invented_event',
  'unsupported_shot_direction',
  'unsupported_over',
  'unsupported_stat',
  'unsupported_free_hit',
  'contradicted_wicket',
  'run_out_attributed_to_bowler',
  'incorrect_dismissal_attribution',
  'missing_dismissed_player',
  'missing_dismissal_method',
  'missing_wicket_fact',
  'invented_player',
  'contradicted_boundary',
  'contradicted_runs',
  'contradicted_extra',
  'swapped_player_attribution',
  'incorrect_scoring_attribution',
  'echoed_prompt_label',
]);

// Reject echoed structured prompt labels, batch keys, raw JSON fragments, and machine tags.
const ECHOED_PROMPT_LABEL =
  /\b(?:batter|bowler|striker|non[- ]?striker|result|outcome|event|dismissed|how|runs?|tot(?:al)?|ext(?:ra|ras)?|extR|ov(?:er)?|seq|fh|type|out|wicket|b(?:[1-9]|1[0-2]))\s*:/i;

const ECHOED_RAW_JSON_OR_TEMPLATE =
  /[{}[\]]|"(?:text|seq|items|batter|bowler|result|outcome|dismissed|how|runs|extras|b(?:[1-9]|1[0-2]))"\s*:|\(\s*\d+\s+(?:runs?|extras?)\s*\)|\bWICKET\s*,\s*out\b/i;

const FORBIDDEN_HALLUCINATIONS =
  /\b(\d+\s*(?:km\/h|kph|mph)|sunny|rain(?:ing|y)?|drizzle|overcast|humid(?:ity)?|wind(?:y)?|dew|crowd\s+(?:roars?|cheers?|erupts?|goes\s+wild)|pitch\s+is\s+(?:turning|crumbling|flat|green)|pace|fast\s+(?:ball|delivery)|medium\s+pace|express\s+pace|seamer|seam\s+movement|swing(?:ing|er)?|spin(?:ner|ning)?|off[- ]?spin|leg[- ]?spin|wrist[- ]?spin|well[- ]?disguised|disguised|deceptive|off[- ]?cutter|leg[- ]?cutter|cutter|arm\s+ball|carrom\s+ball|top[- ]?spinner|flipper|slider|knuckle[- ]?ball|wrong[- ]?'?un|stock\s+ball|good\s+length|short\s+length|full\s+length|length\s+ball|full\s+toss|half[- ]?volley|extra\s+bounce|sharp\s+turn|back[- ]?of[- ]?a[- ]?length|raw\s+speed|fiery\s+delivery|thunderbolt)\b/i;

const FORBIDDEN_EVENTS =
  /\b(third\s+umpire|drs|review(?:ed|s)?|umpire(?:'s)?\s+(?:call|decision)|appeal(?:s|ed|ing)?|dropped(?:\s+catch)?|drops?\s+(?:a|the)\s+catch|misfield(?:s|ed|ing)?|direct\s+hit|missed\s+stumping|outside\s+edge|inside\s+edge|thick\s+edge|thin\s+edge|leading\s+edge|edg(?:es|ed)\s+(?:behind|it|to)|powerplay|strategic\s+timeout|drinks?\s+break|super\s+over|concussion|injur(?:y|ed)|innings\s+over|match\s+won|wins?\s+the\s+match|chased\s+down|target\s+reached|all\s+out|run[- ]?out\s+chance|stumping\s+chance)\b/i;

const FORBIDDEN_MILESTONES =
  /\b(century|half[- ]century|fifty|hundred|ton|hat[- ]?trick|maiden(?:\s+over)?|record|milestone|career|season|tournament|streak|five[- ]?for|five[- ]wicket|50th|100th)\b/i;

const FORBIDDEN_SHOT_DIRECTIONS =
  /\b(mid[- ]?wicket|mid[- ]?on|mid[- ]?off|long[- ]?on|long[- ]?off|extra\s+cover|covers?|fine\s+leg|square\s+leg|third\s+man|cow\s+corner|sweeper|silly\s+point|short\s+leg|gully|slips?|point\s+boundary|deep\s+(?:mid|extra|square|fine|cover|point|backward)|backward\s+point|backward\s+square|off[- ]stump|leg[- ]stump|middle[- ]stump|off[- ]side|leg[- ]side|on[- ]side|outside\s+off|down\s+(?:the\s+)?leg|over\s+(?:the\s+)?(?:[A-Za-z]+(?:'s|\u2019s)\s+)?(?:head|shoulder)s?|straight\s+back\s+over|down\s+the\s+ground|over\s+(?:the\s+)?infield|bouncer|yorker|googly|doosra|slower\s+ball|inswinger|outswinger|helicopter|reverse\s+sweep|upper\s+cut|ramp\s+shot|scoop)\b/i;

const DISMISSAL_METHOD_SYNONYMS: Record<WicketType, RegExp> = {
  bowled:
    /\b(bowled(?!\s+(?:to|a|an|the)\b)|timber|castl(?:ed|es)|stumps?\s+(?:shattered|rattled|disturbed|hit)|knocks?\s+(?:\w+\s+)?over)\b/i,
  caught: /\b(caught|catch(?:es)?|hold(?:s|ing)\s+out|taken\s+in\s+the\s+field|pouched)\b/i,
  lbw: /\b(lbw|leg\s+before(?:\s+wicket)?|trapped(?:\s+in\s+front)?|plumb(?:\s+in\s+front)?)\b/i,
  run_out: /\b(run[- ]?out|short\s+of\s+(?:the|his|their)\s+crease)\b/i,
  stumped: /\b(stumped|stumping|out\s+of\s+(?:the|his|their)\s+crease)\b/i,
  hit_wicket: /\b(hit[- ]?wicket)\b/i,
};

const ALLOWED_NON_NAME_WORDS = new Set([
  'a',
  'an',
  'the',
  'and',
  'or',
  'but',
  'for',
  'from',
  'off',
  'on',
  'in',
  'into',
  'to',
  'by',
  'of',
  'at',
  'as',
  'with',
  'over',
  'under',
  'after',
  'before',
  'across',
  'around',
  'against',
  'through',
  'dot',
  'dots',
  'ball',
  'balls',
  'delivery',
  'deliveries',
  'run',
  'runs',
  'extra',
  'extras',
  'single',
  'double',
  'triple',
  'couple',
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'boundary',
  'boundaries',
  'maximum',
  'wide',
  'wides',
  'no',
  'noball',
  'bye',
  'byes',
  'leg',
  'legbye',
  'free',
  'hit',
  'hits',
  'wicket',
  'wickets',
  'out',
  'dismissed',
  'dismisses',
  'bowled',
  'caught',
  'lbw',
  'stumped',
  'innings',
  'batter',
  'batters',
  'bowler',
  'bowlers',
  'crease',
  'rope',
  'ropes',
  'good',
  'solid',
  'tidy',
  'tight',
  'nice',
  'clean',
  'cleanly',
  'calm',
  'sharp',
  'smart',
  'big',
  'huge',
  'massive',
  'great',
  'brilliant',
  'lovely',
  'superb',
  'strong',
  'crisp',
  'simple',
  'quiet',
  'quick',
  'full',
  'short',
  'hard',
  'well',
  'what',
  'that',
  'this',
  'another',
  'just',
  'only',
  'still',
  'back',
  'down',
  'up',
  'safe',
  'easy',
  'early',
  'late',
  'final',
  'first',
  'last',
  'next',
  'keep',
  'keeps',
  'keeping',
  'defends',
  'defended',
  'plays',
  'played',
  'pushes',
  'leaves',
  'blocks',
  'blocked',
  'drives',
  'driven',
  'punches',
  'smashes',
  'slams',
  'clears',
  'finds',
  'takes',
  'taken',
  'scores',
  'scored',
  'gets',
  'adds',
  'added',
  'picks',
  'stays',
  'oh',
  'yes',
  'not',
  'yet',
  'no-ball',
  'leg-bye',
  'free-hit',
  'run-out',
  'all',
  'both',
  'here',
  'there',
  'straight',
  'right',
  'left',
  // Common sentence-initial cricket verbs/adjectives (not proper names) to eliminate false-positive invented_player rejections.
  'he',
  'his',
  'they',
  'their',
  'it',
  'its',
  'now',
  'then',
  'nothing',
  'bonus',
  'penalty',
  'crucial',
  'vital',
  'important',
  'decisive',
  'towering',
  'soaring',
  'giant',
  'mighty',
  'monster',
  'fierce',
  'powerful',
  'power',
  'effortless',
  'fluent',
  'pure',
  'classy',
  'composure',
  'composed',
  'patient',
  'steady',
  'controlled',
  'disciplined',
  'accurate',
  'clinical',
  'pressure',
  'wayward',
  'costly',
  'expensive',
  'loose',
  'poor',
  'bad',
  'soft',
  'gentle',
  'firm',
  'neat',
  'calmly',
  'quietly',
  'quickly',
  'sharply',
  'easily',
  'smoothly',
  'smartly',
  'simply',
  'safely',
  'crisply',
  'breakthrough',
  'dismissal',
  'timber',
  'gone',
  'strike',
  'strikes',
  'boom',
  'bang',
  'cracking',
  'beauty',
  'stunner',
  'rocket',
  'rockets',
  'smashed',
  'slammed',
  'launched',
  'blasted',
  'belted',
  'thumped',
  'crushed',
  'punished',
  'dispatched',
  'clouted',
  'drilled',
  'driven',
  'lofted',
  'guided',
  'steered',
  'tucked',
  'nudged',
  'flicked',
  'worked',
  'clipped',
  'rotated',
  'tapped',
  'struck',
  'timed',
  'placed',
  'found',
  'chased',
  'picked',
  'gained',
  'earned',
  'conceded',
  'concedes',
  'delivered',
  'delivers',
  'denied',
  'restricted',
  'restricts',
  'restrained',
  'held',
  'holds',
  'kept',
  'beats',
  'beaten',
  'trapped',
  'cleared',
  'reached',
  'crossed',
  'sent',
  'sends',
  'got',
  'saved',
  'saves',
  'bowls',
  'ties',
  'forces',
  'makes',
  'gives',
  'allows',
  'slams',
  'launches',
  'blasts',
  'belts',
  'taps',
  'nudges',
  'tucks',
  'flicks',
  'clips',
  'works',
  'steers',
  'glides',
  'glances',
  'pulls',
  'cuts',
  'hooks',
  'sweeps',
  'whips',
  'heaves',
  'strokes',
  'rotates',
  'guides',
  'times',
  'places',
  'drills',
  'lofts',
  'misses',
  'faces',
  'survives',
  'waits',
  'looks',
  'puts',
  'turns',
  'checks',
  'starts',
  'ends',
  'finishes',
  'opened',
  'closed',
  'stayed',
  'stepped',
  'started',
  'ended',
  'finished',
  'collected',
  'gathered',
  'unlucky',
  'unfortunate',
  'no-runs',
  'byes',
  'wides',
  'extras',
  'batsman',
  'opener',
  'bowler',
  'close',
  'tough',
  'tricky',
  'total',
  'complete',
  'absolute',
  'direct',
  'very',
  'too',
  'so',
  'much',
  'more',
  'none',
  'zero',
  'play',
  'solidly',
  'tightly',
  'neatly',
  'comfortably',
  'happily',
  'confidently',
  'patiently',
  'steadily',
  'cleanly',
  'emphatically',
  'expertly',
  'coolly',
  'effortlessly',
  'brilliantly',
  'superbly',
  'convincingly',
  'aggressively',
  'sensibly',
  'smart',
  'quick',
  'quiet',
  'tidy',
  'solid',
  'calm',
  'crisp',
  'clean',
  'nice',
  'tight',
  'flat',
  'wide',
  'single',
  'double',
  'triple',
  'runs',
  'run',
  'extra',
  'score',
  'scored',
  'end',
  'target',
  'without',
  'out',
  'run-out',
]);

function hasInventedPlayerName(ctx: CommentaryContext, text: string): boolean {
  const allowedTokens = new Set<string>();
  for (const name of [ctx.batterName, ctx.bowlerName, ctx.dismissedPlayerName ?? '']) {
    for (const part of name.split(/[^A-Za-z]+/)) {
      if (part.length > 0) allowedTokens.add(part.toLowerCase());
    }
  }

  // Scan every capitalized Latin word (including sentence-initial words so "Vijay defends..." is caught!).
  for (const match of text.matchAll(/\b([A-Z][a-z]+)\b/g)) {
    const word = match[1]!;
    const lower = word.toLowerCase();
    if (allowedTokens.has(lower)) continue;
    if (ALLOWED_NON_NAME_WORDS.has(lower)) continue;
    return true;
  }
  return false;
}

const NUMBER_WORD_VALUES: Record<string, number> = {
  zero: 0,
  one: 1,
  single: 1,
  two: 2,
  double: 2,
  couple: 2,
  three: 3,
  triple: 3,
  four: 4,
  five: 5,
  six: 6,
  maximum: 6,
};

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extracts explicit claimed run counts (both digits and number words) from commentary prose.
 */
function extractClaimedRuns(text: string): number[] {
  const claimed: number[] = [];
  const lower = text.toLowerCase();

  // Strip over.ball labels (e.g. "2.4:") so delivery labels aren't misread as run counts.
  const cleaned = lower.replace(/\b\d+\.\d+\b/g, ' ');

  // Pattern 1: "<N> run(s)" or "for <N>" / "takes/scores/gets/adds/hits/smashes <N>"
  for (const m of cleaned.matchAll(/\b(\d+)\s*(?:runs?|extras?)\b/g)) {
    claimed.push(Number(m[1]));
  }
  for (const m of cleaned.matchAll(
    /\b(?:takes?|scores?|gets?|adds?|picks?\s+up|pushes?\s+for|runs?\s+for|for|hits?|smashes?|slams?|launches?|belts?)\s+(?:a\s+)?(\d+)\b/g,
  )) {
    claimed.push(Number(m[1]));
  }

  // Pattern 2: word numbers paired with "run(s)" or scoring verbs
  const wordKeys = Object.keys(NUMBER_WORD_VALUES).join('|');
  for (const m of cleaned.matchAll(new RegExp(`\\b(${wordKeys})\\s+runs?\\b`, 'g'))) {
    const val = NUMBER_WORD_VALUES[m[1]!];
    if (val !== undefined) claimed.push(val);
  }
  for (const m of cleaned.matchAll(/\b(single|double|triple|maximum)\b/g)) {
    const val = NUMBER_WORD_VALUES[m[1]!];
    if (val !== undefined) claimed.push(val);
  }
  for (const m of cleaned.matchAll(
    new RegExp(`\\b(?:takes?|scores?|gets?|adds?|picks?\\s+up)\\s+(?:a\\s+)?(${wordKeys})\\b`, 'g'),
  )) {
    const val = NUMBER_WORD_VALUES[m[1]!];
    if (val !== undefined) claimed.push(val);
  }

  return claimed;
}

function buildExclusiveAliases(primaryName: string, otherName: string): string[] {
  const fullPrimary = primaryName.trim();
  const fullOther = otherName.trim();
  if (!fullPrimary || fullPrimary.toLowerCase() === fullOther.toLowerCase()) {
    return [];
  }
  const otherTokens = new Set(
    fullOther
      .split(/[^A-Za-z]+/)
      .filter((t) => t.length >= 2)
      .map((t) => t.toLowerCase()),
  );
  const aliases = new Set<string>([fullPrimary]);
  for (const part of fullPrimary.split(/[^A-Za-z]+/)) {
    if (part.length >= 2 && !otherTokens.has(part.toLowerCase())) {
      aliases.add(part);
    }
  }
  // Longer aliases first so full-name matches cleanly before first/last name.
  return [...aliases].sort((a, b) => b.length - a.length);
}

function aliasGroup(aliases: readonly string[]): string {
  return `(?:${aliases.map(escapeRegExp).join('|')})`;
}

/**
 * Shared factual validator for both single-delivery and batched AI commentary.
 * Checks forbidden hallucinations, invented events, wickets, boundaries, digits & number words
 * for runs, extras consistency, bowler/batter role attribution, scoring attribution, and
 * dismissal attribution. Returns null if grounded and valid, otherwise a concise rejection code.
 */
export function validateCommentaryText(ctx: CommentaryContext, text: string): string | null {
  if (ECHOED_PROMPT_LABEL.test(text) || ECHOED_RAW_JSON_OR_TEMPLATE.test(text)) {
    return 'echoed_prompt_label';
  }
  if (FORBIDDEN_HALLUCINATIONS.test(text)) {
    return 'hallucinated_fact';
  }
  if (FORBIDDEN_MILESTONES.test(text)) {
    return 'invented_milestone';
  }
  if (FORBIDDEN_SHOT_DIRECTIONS.test(text)) {
    return 'unsupported_shot_direction';
  }
  const eventsScanText = ctx.chaseWon ? text.replace(/\btarget\s+reached\b/gi, ' ') : text;
  if (FORBIDDEN_EVENTS.test(eventsScanText)) {
    return 'invented_event';
  }
  const lower = text.toLowerCase();

  // Over labels belong to the UI. Do not interpret a ball index as an ordinal over.
  if (
    /\b(?:overs?\s+\d+|(?:\d+(?:st|nd|rd|th)?|first|second|third|fourth|fifth|sixth)\s+overs?|\d+\.\d+|\d+(?:st|nd|rd|th)\s+ball)\b/i.test(
      text,
    )
  )
    return 'unsupported_over';

  const sameBatterBowler =
    ctx.batterName.trim().toLowerCase() === ctx.bowlerName.trim().toLowerCase();
  const batterAliases = buildExclusiveAliases(ctx.batterName, ctx.bowlerName);
  const bowlerAliases = buildExclusiveAliases(ctx.bowlerName, ctx.batterName);

  const batterGrp = aliasGroup(batterAliases);
  const bowlerGrp = aliasGroup(bowlerAliases);
  const distinctRoles = !sameBatterBowler && batterAliases.length > 0 && bowlerAliases.length > 0;

  // "Starc bowled Kohli" names the actor first. "Kohli is bowled by Starc" names the victim first.
  const bowlsPlayer = (actor: string, victim: string) =>
    distinctRoles &&
    new RegExp(`\\b${actor}\\s+(?:(?:has|had)\\s+)?(?:bowled|bowls)\\s+${victim}\\b`, 'i').test(
      text,
    );
  const activeBowled = bowlsPlayer(bowlerGrp, batterGrp);
  if (activeBowled && (!ctx.isWicket || ctx.wicketType !== 'bowled')) return 'contradicted_wicket';
  if (bowlsPlayer(batterGrp, bowlerGrp)) return 'incorrect_dismissal_attribution';

  // Wicket checks (check attribution before generic missing-wicket keyword so errors report accurately)
  // Ignore explicitly negated phrases like "no wicket" / "without a wicket" when checking non-wicket balls.
  const wicketScanText = text.replace(/\b(?:no|zero|without\s+(?:a|any))\s+wickets?\b/gi, ' ');
  const claimsWicket =
    /\b(wicket|dismiss(?:ed|es|al)?|bowled\s+out|clean\s+bowled|caught\s+out|run\s+out|lbw|stumped|hat[- ]?trick|pavilion|depart(?:s|ed)?|gone\s*!|(?:\b(?:is|was|gets?|got|given|sent|headed|walks?)\s+out\b))\b/i.test(
      wicketScanText,
    );
  const namedDismissal = [ctx.batterName, ctx.batterName.trim().split(/\s+/).at(-1)!].some(
    (name) =>
      name &&
      new RegExp(
        '\\b' + escapeRegExp(name) + '\\s+(?:(?:is|was|gets)\\s+)?(?:bowled|caught|out|gone)\\b',
        'i',
      ).test(text),
  );
  if (!ctx.isWicket && (claimsWicket || namedDismissal)) {
    return 'contradicted_wicket';
  }
  if (ctx.isWicket) {
    const victimName = (ctx.dismissedPlayerName || ctx.batterName).trim();
    const bowlerIsVictim = victimName.toLowerCase() === ctx.bowlerName.trim().toLowerCase();
    const nonVictimBowlerAliases = bowlerIsVictim
      ? []
      : buildExclusiveAliases(ctx.bowlerName, victimName);

    if (ctx.wicketType === 'run_out') {
      if (
        bowlerAliases.length > 0 &&
        (new RegExp(`(?:dismissed|bowled)\\s+by\\s+${aliasGroup(bowlerAliases)}\\b`, 'i').test(
          text,
        ) ||
          new RegExp(
            `\\b${aliasGroup(bowlerAliases)}\\s+(?:dismiss(?:es|ed)|bowls?\\s+out)\\b`,
            'i',
          ).test(text))
      ) {
        return 'run_out_attributed_to_bowler';
      }
      // If batter was NOT the dismissed player (non-striker run-out), reject attributing dismissal to batter.
      if (victimName.toLowerCase() !== ctx.batterName.trim().toLowerCase()) {
        const strikerNonVictim = buildExclusiveAliases(ctx.batterName, victimName);
        if (
          strikerNonVictim.length > 0 &&
          new RegExp(
            `\\b${aliasGroup(strikerNonVictim)}\\s+(?:is|was|gets?|got)?\\s*(?:run\\s+out|out|dismissed|gone|departs?)\\b`,
            'i',
          ).test(text)
        ) {
          return 'incorrect_dismissal_attribution';
        }
      }
    } else if (!sameBatterBowler) {
      // Non-run-out wicket: bowler must not be named as dismissed, and batter must not be named as dismisser.
      if (
        nonVictimBowlerAliases.length > 0 &&
        new RegExp(
          `\\b${aliasGroup(nonVictimBowlerAliases)}\\s+(?!bowled\\s+${batterGrp}\\b)(?:(?:is|was|gets?|got)\\s+)?(?:out|dismissed|bowled|caught|lbw|stumped|gone|departs?|walk(?:s|ing)?\\s+back)\\b`,
          'i',
        ).test(text)
      ) {
        return 'incorrect_dismissal_attribution';
      }
      if (
        batterAliases.length > 0 &&
        (new RegExp(
          `(?:dismissed|bowled|caught|trapped|removed)\\s+(?:by|off)\\s+${aliasGroup(batterAliases)}\\b`,
          'i',
        ).test(text) ||
          new RegExp(`\\blbw\\s+(?:to|off|by)\\s+${aliasGroup(batterAliases)}\\b`, 'i').test(
            text,
          ) ||
          new RegExp(`\\bstumped\\s+(?:off|by)\\s+${aliasGroup(batterAliases)}\\b`, 'i').test(
            text,
          ) ||
          new RegExp(
            `\\b${aliasGroup(batterAliases)}\\s+(?:dismiss(?:es|ed)|bowls?|traps?|removes?|gets?\\s+(?:the\\s+)?wicket|takes?\\s+(?:the\\s+)?wicket|gets?\\s+${aliasGroup(bowlerAliases)}\\s+out)\\b`,
            'i',
          ).test(text))
      ) {
        return 'incorrect_dismissal_attribution';
      }
    }
  }
  if (
    ctx.isWicket &&
    ctx.wicketType === 'run_out' &&
    ctx.dismissedPlayerName &&
    !lower.includes(ctx.dismissedPlayerName.toLowerCase())
  ) {
    return 'missing_dismissed_player';
  }
  const methodPattern =
    ctx.isWicket && ctx.wicketType ? DISMISSAL_METHOD_SYNONYMS[ctx.wicketType] : null;
  // A caught-and-bowled counts as a catch. "Bowls" alone describes any delivery.
  const methodText = text.replace(/\bcaught[\s-]+(?:and|&)[\s-]+bowled\b/gi, 'caught');
  if (
    methodPattern &&
    Object.entries(DISMISSAL_METHOD_SYNONYMS).some(
      ([method, pattern]) => method !== ctx.wicketType && pattern.test(methodText),
    )
  ) {
    return 'contradicted_wicket';
  }
  const mentionsMethod = activeBowled || (methodPattern?.test(methodText) ?? false);
  if (
    ctx.isWicket &&
    !mentionsMethod &&
    !/\b(wicket|out|dismiss|bowled|caught|lbw|run\s+out|stumped|hit[- ]?wicket)\b/i.test(text)
  ) {
    return 'missing_wicket_fact';
  }
  if (ctx.isWicket && methodPattern && !mentionsMethod) {
    return 'missing_dismissal_method';
  }

  // Reject invented/unrecognized player names (must match batter/bowler/dismissedPlayer tokens)
  if (hasInventedPlayerName(ctx, text)) {
    return 'invented_player';
  }

  // Boundary checks (both word and numeric forms: "six", "maximum", "for 6", "a 6", "four", "for 4")
  // Reject plural/multiple boundary claims on a single delivery (e.g., "rockets four boundaries").
  const claimsMultipleBoundaries =
    /\b(?:two|three|four|five|six|seven|eight|nine|ten|multiple|several|back[- ]to[- ]back|consecutive|pair\s+of|couple\s+of|[2-9]|\d{2,})\s+(?:boundaries|fours|sixes|maximums)\b/i.test(
      text,
    ) ||
    /\b(?:rockets?|hits?|smashes?|slams?|blasts?|strikes?|finds?|scores?|adds?|belts?|launches?)\s+(?:a\s+couple\s+of\s+|more\s+)?(?:boundaries|fours|sixes|maximums)\b/i.test(
      text,
    );
  if (claimsMultipleBoundaries) {
    return 'contradicted_boundary';
  }
  const claimsSix =
    /\b(six|maximum)\b/i.test(text) ||
    /\b(?:a|hits?|smashes?)\s+6\b|\bfor\s+6\b(?!\s+(?:runs?\b|total\b|wides?\b|byes?\b|leg[- ]?byes?\b))|\b6\s*!/i.test(
      text,
    );
  const claimsFour =
    /\bfour\b/i.test(text) ||
    /\b(?:a|hits?|smashes?)\s+4\b|\bfor\s+4\b(?!\s+(?:runs?\b|total\b|wides?\b|byes?\b|leg[- ]?byes?\b))|\b4\s*!/i.test(
      text,
    );
  const boundaryScanText = text.replace(
    /\b(?:no|zero|without\s+(?:a|any)|denies?\s+(?:a|any)|denied\s+(?:a|any)|prevents?\s+(?:a|any))\s+boundar(?:y|ies)\b/gi,
    ' ',
  );
  const claimsBoundaryWord =
    /\b(?:boundar(?:y|ies)|(?:finds?|clears?|reaches?|hits?|smashes?|sends?|over|to)\s+the\s+ropes?)\b/i.test(
      boundaryScanText,
    );
  if (ctx.boundaryType !== 'six' && ctx.batterRuns !== 6 && claimsSix) {
    return 'contradicted_boundary';
  }
  if (ctx.boundaryType !== 'four' && ctx.batterRuns !== 4 && claimsFour) {
    return 'contradicted_boundary';
  }
  if (
    ctx.boundaryType === 'none' &&
    ctx.batterRuns !== 4 &&
    ctx.batterRuns !== 6 &&
    !(ctx.extraType !== 'none' && ctx.extraRuns >= 4) &&
    claimsBoundaryWord
  ) {
    return 'contradicted_boundary';
  }

  // Dot-ball contradiction check (e.g. "A takes 3 runs off B." on a dot ball!)
  const claimedRuns = extractClaimedRuns(text);
  if (
    ctx.totalRuns === 0 &&
    /\b(dot\s+ball|no\s+run)\b/i.test(text) === false &&
    claimedRuns.some((n) => n > 0)
  ) {
    return 'contradicted_runs';
  }
  if (ctx.totalRuns > 0 && /\b(dot\s+ball|no\s+run)\b/i.test(text)) {
    return 'contradicted_runs';
  }

  // Validate every explicitly claimed run number matches batterRuns, extraRuns, secondaryExtraRuns, or totalRuns.
  const validRunNumbers = new Set<number>([ctx.totalRuns, ctx.batterRuns, ctx.extraRuns]);
  if (typeof ctx.secondaryExtraRuns === 'number' && ctx.secondaryExtraRuns > 0) {
    validRunNumbers.add(ctx.secondaryExtraRuns);
  }
  for (const claimed of claimedRuns) {
    if (!validRunNumbers.has(claimed)) {
      return 'contradicted_runs';
    }
  }

  // Reject stray scores and unmatched numbers even when no scoring verb is present.
  if (
    /\b\d+\s*[/–-]\s*\d+\b/.test(text) ||
    [...text.matchAll(/\b\d+\b/g)].some(([n]) => !validRunNumbers.has(Number(n)))
  ) {
    return 'unsupported_stat';
  }
  if (!ctx.freeHitDelivery && /\bfree[- ]hit\b/i.test(text)) return 'unsupported_free_hit';

  // Extras checks
  const mentionsWide = /\bwides?\b/i.test(text);
  const mentionsNoBall = /\bno[- ]?ball\b/i.test(text);
  const mentionsLegBye = /\bleg[- ]?byes?\b/i.test(text);
  const mentionsBye = /\b(?<!leg[- ]?)byes?\b/i.test(text);
  const hasSecondaryBye =
    ctx.extraType === 'no_ball' &&
    ctx.secondaryExtraType === 'bye' &&
    (ctx.secondaryExtraRuns ?? 0) > 0;
  const hasSecondaryLegBye =
    ctx.extraType === 'no_ball' &&
    ctx.secondaryExtraType === 'leg_bye' &&
    (ctx.secondaryExtraRuns ?? 0) > 0;

  if (mentionsWide && ctx.extraType !== 'wide') {
    return 'contradicted_extra';
  }
  if (mentionsNoBall && ctx.extraType !== 'no_ball') {
    return 'contradicted_extra';
  }
  if (mentionsLegBye && ctx.extraType !== 'leg_bye' && !hasSecondaryLegBye) {
    return 'contradicted_extra';
  }
  if (mentionsBye && ctx.extraType !== 'bye' && !hasSecondaryBye) {
    return 'contradicted_extra';
  }

  // Semantic batter-run attribution checks (separate batter runs from team totals/extras)
  if (!sameBatterBowler) {
    const bGrp = aliasGroup(batterAliases.length > 0 ? batterAliases : [ctx.batterName]);
    const wordKeys = Object.keys(NUMBER_WORD_VALUES).join('|');
    if (ctx.batterRuns === 0) {
      const zeroBatCredit = new RegExp(
        `\\b${bGrp}\\s+(?:takes?|scores?|adds?|hits?|smashes?|slams?|launches?|rockets?|belts?|pushes?|rotates?\\s+(?:the\\s+)?strike\\s+with|picks?\\s+up|collects?|gets?|grabs?|nudges?|flicks?|clips?|drives?|punches?|tucks?|steers?|works?)\\s+(?:(?:a|an|the|quick|calm|neat|crisp|easy|smart|sharp)\\s+){0,2}(?:single|double|triple|four|six|maximum|boundary|[1-9]\\d*\\s*runs?|(?:one|two|three|four|five|six)\\s+runs?)\\b`,
        'i',
      );
      const zeroBatPassive = new RegExp(
        `\\b(?:single|double|triple|four|six|maximum|[1-9]\\d*\\s*runs?)\\s+(?:taken|scored|hit|smashed|pushed|added|collected|picked\\s+up)\\s+by\\s+${bGrp}\\b`,
        'i',
      );
      if (zeroBatCredit.test(text) || zeroBatPassive.test(text)) {
        return 'incorrect_scoring_attribution';
      }
      if (
        ctx.extraType !== 'none' &&
        /\bsingle\b/i.test(text) &&
        !/\b(?:no|zero|without\s+a)\s+single\b/i.test(text)
      ) {
        return 'incorrect_scoring_attribution';
      }
    } else if (ctx.totalRuns !== ctx.batterRuns) {
      const batScoredRegex = new RegExp(
        `\\b${bGrp}\\s+(?:scores?|adds?|hits?|smashes?|slams?|takes?|picks?\\s+up|collects?|gets?)\\s+(?:a\\s+|an\\s+)?(\\d+|${wordKeys})(?:\\s+runs?)?(?!\\s+(?:in\\s+)?total\\b|\\s+off\\s+the\\s+delivery\\b)`,
        'gi',
      );
      for (const m of text.matchAll(batScoredRegex)) {
        const tok = (m[1] ?? '').toLowerCase();
        const val = /^\d+$/.test(tok) ? Number(tok) : NUMBER_WORD_VALUES[tok];
        if (val !== undefined && val !== ctx.batterRuns) {
          return 'contradicted_runs';
        }
      }
    }
  }

  // Role & scoring attribution checks (skip only when batter and bowler names are identical)
  if (distinctRoles) {
    // 1. Incorrect scoring/batting attribution: bowler performing batting actions or receiving run credit.
    // Checked before swapped bowling phrase so "Bowler hits a six off the bowling of Batter" reports scoring error.
    // Note: bowler-first phrasing like "Yashwant Kumar concedes a six / delivers a dot / dismisses Rohan /
    // takes the wicket of Rohan / gets Rohan out" is explicitly ALLOWED and never matched below.
    // "Starc strikes!" can describe taking a wicket, but "Starc strikes a six" credits the bowler.
    const strikeVerb = ctx.isWicket ? 'strikes?(?!\\w|\\s*(?:[,!.;]|$))' : 'strikes?';
    const battingVerbRegex = new RegExp(
      `\\b${bowlerGrp}\\s+(?:(?:has|had|have)\\s+)?(?:hits?|smashes?|slams?|launches?|rockets?|belts?|clouts?|${strikeVerb}|drives?|punches?|clears?|finds?\\s+the\\s+(?:rope|ropes|boundary|gap)|scores?|plays?|defends?|blocks?|leaves?|faces?|pushes?|grabs?|pulls?|cuts?|hooks?|sweeps?|flicks?|glances?|strokes?|tucks?|nudges?|clips?|works?|whips?|heaves?|steers?|glides?|watches?|survives?|keeps?\\s+(?:the\\s+)?strike|rotates?\\s+(?:the\\s+)?strike|picks?\\s+up\\s+(?:a\\s+|the\\s+)?(?:single|double|triple|four|six|maximum|boundary|run|runs|\\d+)|(?:takes?|gets?|adds?)\\s+(?:a\\s+|the\\s+)?(?:single|double|triple|four|six|maximum|boundary|run|runs|\\d+\\b))`,
      'i',
    );
    const passiveBatterCreditRegex = new RegExp(
      `\\b(?:six|four|boundary|maximum|single|double|triple|\\d+\\s*runs?)\\s+(?:hit|smashed|struck|scored|taken|pushed|driven|punched|added)?\\s*by\\s+${bowlerGrp}\\b`,
      'i',
    );
    const concedesToBowlerRegex = new RegExp(
      `\\b(?:concedes?|allows?|gives?\\s+away)\\s+(?:a\\s+|\\d+\\s+)?(?:six|four|maximum|boundary|single|double|triple|runs?|run)\\s+to\\s+${bowlerGrp}\\b`,
      'i',
    );
    const bowlerGetsBatterWithRunsRegex = new RegExp(
      `\\b${bowlerGrp}\\s+(?:gets?|takes?|scores?|adds?|hits?|smashes?|picks?\\s+up)\\s+${batterGrp}\\b[^.!?\\n]*\\b(?:with|for)\\s+(?:(?:a|an|another|the)\\s+)?(?:single|double|triple|four|six|maximum|boundary|run|runs|[1-9]\\d*)\\b`,
      'i',
    );
    if (
      battingVerbRegex.test(text) ||
      passiveBatterCreditRegex.test(text) ||
      concedesToBowlerRegex.test(text) ||
      bowlerGetsBatterWithRunsRegex.test(text)
    ) {
      return 'incorrect_scoring_attribution';
    }

    // 2. Swapped bowling/delivery role: batter performing bowler actions.
    // Note: "Solid defence from <batter>" and "six from <batter>" attribute the shot to the batter (VALID),
    // whereas "off the bowling of <batter>" / "from the bowling of <batter>" / "ball from <batter>" swap roles.
    if (
      new RegExp(
        `\\b${batterGrp}\\s+(?:bowls?|delivers?|sends?\\s+down|concedes?|gives?\\s+away|beats?|restricts?|ties?\\s+down|keeps?\\s+${bowlerGrp}\\s+quiet|keeps?\\s+it\\s+tight)\\b`,
        'i',
      ).test(text) ||
      new RegExp(
        `\\b(?:off\\s+(?:the\\s+bowling\\s+of\\s+)?|from\\s+the\\s+bowling\\s+of\\s+|(?:bowled|delivered|conceded)\\s+by\\s+)${batterGrp}\\b`,
        'i',
      ).test(text) ||
      new RegExp(
        `\\b(?:delivery|dot\\s+ball|ball|wide|no[- ]?ball|bouncer)\\s+(?:from|by)\\s+${batterGrp}\\b`,
        'i',
      ).test(text)
    ) {
      return 'swapped_player_attribution';
    }
  }

  // Reject unsupported historical/repetition claims when single-ball context carries no history.
  if (
    /\b(?:back[- ]to[- ]back|consecutive|in\s+a\s+row|another\s+(?:dot|single|double|triple|four|six|boundary|maximum|wide|no[- ]?ball|wicket|run|bye|leg[- ]?bye)|(?:first|second|third)\s+(?:four|six|boundary|maximum|wicket|single|double|triple|wide|no[- ]?ball|dot)|(?<!^)\bagain\b(?:\s*[!.,;]|$)|gets?\s+[^.!?]{1,40}\bagain\b)/i.test(
      text,
    )
  ) {
    return 'unsupported_temporal_claim';
  }

  return null;
}

const COMMENTARY_SYSTEM_INSTRUCTION = BALL_RULES + ' JSON {"text":"..."}.';

export function compactDeliveryPayload(
  ctx: CommentaryContext,
  includeSeq: boolean,
): Record<string, string | number> {
  const item: Record<string, string | number> = {};
  if (includeSeq) item.seq = ctx.seq;
  item.ov = `${ctx.overNumber}.${ctx.legalBallCount}`;
  item.batter = ctx.batterName;
  item.bowler = ctx.bowlerName;
  item.runs = ctx.batterRuns;
  item.tot = ctx.totalRuns;
  if (ctx.extraType !== 'none') item.ext = ctx.extraType;
  if (ctx.extraRuns > 0) item.extR = ctx.extraRuns;
  if (
    ctx.secondaryExtraType &&
    ctx.secondaryExtraType !== 'none' &&
    (ctx.secondaryExtraRuns ?? 0) > 0
  ) {
    item.secExt = ctx.secondaryExtraType;
    item.secExtR = ctx.secondaryExtraRuns!;
  }
  if (ctx.boundaryType !== 'none') item.b = ctx.boundaryType;
  if (ctx.isWicket) {
    item.w = ctx.wicketType ?? 'out';
    item.out = ctx.dismissedPlayerName || ctx.batterName;
  }
  if (ctx.freeHitDelivery) item.fh = 1;
  return item;
}

function deterministicPick(seed: string, variants: readonly string[]): string {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const idx = (h >>> 0) % variants.length;
  return variants[idx]!;
}

/**
 * Deterministic, factually grounded fallback commentary for every delivery type.
 * Uses stable FNV-1a selection keyed by immutable delivery identifiers (matchId, cycleId, seq)
 * so consecutive lines vary naturally without fabricating facts or claiming AI provenance.
 * Explicitly stored and surfaced with source: 'fallback'.
 */
export function buildFallbackCommentary(ctx: CommentaryContext): string {
  const seed = `${ctx.matchId}:${ctx.cycleId}:${ctx.seq}`;
  const fhPrefix = ctx.freeHitDelivery ? 'Free hit! ' : '';
  const bat = ctx.batterName;
  const bowl = ctx.bowlerName;
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

  let core: string;

  if (ctx.isWicket) {
    const victim = ctx.dismissedPlayerName || bat;
    switch (ctx.wicketType) {
      case 'bowled':
        core = deterministicPick(seed, [
          `WICKET! ${bowl} bowls ${victim} cleanly.`,
          `WICKET! ${victim} is bowled by ${bowl}.`,
          `Timber! ${bowl} dismisses ${victim}, bowled.`,
          `WICKET! Clean bowled — ${bowl} removes ${victim}.`,
        ]);
        break;
      case 'caught':
        core = deterministicPick(seed, [
          `WICKET! ${victim} is caught off ${bowl}.`,
          `WICKET! ${bowl} dismisses ${victim}, caught.`,
          `Gone! ${victim} is caught off the bowling of ${bowl}.`,
          `WICKET! Caught — ${bowl} gets ${victim}.`,
        ]);
        break;
      case 'lbw':
        core = deterministicPick(seed, [
          `WICKET! ${victim} is trapped lbw by ${bowl}.`,
          `WICKET! ${bowl} dismisses ${victim}, lbw.`,
          `Gone! ${victim} is lbw off ${bowl}.`,
        ]);
        break;
      case 'run_out':
        core = deterministicPick(seed, [
          `WICKET! ${victim} is run out.`,
          `Gone! ${victim} falls short and is run out.`,
          `WICKET! Run out ends ${victim}'s stay.`,
        ]);
        break;
      case 'stumped':
        core = deterministicPick(seed, [
          `WICKET! ${victim} is stumped off ${bowl}.`,
          `WICKET! ${bowl} dismisses ${victim}, stumped.`,
          `Gone! ${victim} is stumped off the bowling of ${bowl}.`,
        ]);
        break;
      case 'hit_wicket':
        core = deterministicPick(seed, [
          `WICKET! ${victim} is dismissed hit wicket off ${bowl}.`,
          `WICKET! Hit wicket — ${victim} goes off ${bowl}.`,
        ]);
        break;
      default:
        core = `WICKET! ${bowl} dismisses ${victim}.`;
    }
  } else if (ctx.extraType === 'wide') {
    if (ctx.extraRuns > 1 || ctx.totalRuns > 1) {
      core = deterministicPick(seed, [
        `Wide from ${bowl}, ${plural(ctx.totalRuns, 'extra run')} added.`,
        `Wayward wide by ${bowl}, ${plural(ctx.totalRuns, 'run')} added.`,
        `${plural(ctx.totalRuns, 'run')} from a wide delivery by ${bowl}.`,
      ]);
    } else {
      core = deterministicPick(seed, [
        `Wide from ${bowl}, ${plural(ctx.totalRuns, 'extra run')} added.`,
        `Wayward wide by ${bowl} gives ${plural(ctx.totalRuns, 'run')}.`,
        `Wide called against ${bowl}, one extra run.`,
      ]);
    }
  } else if (ctx.extraType === 'no_ball') {
    const secType = ctx.secondaryExtraType ?? 'none';
    const secRuns = ctx.secondaryExtraRuns ?? 0;
    if (secType === 'bye' && secRuns > 0) {
      core = deterministicPick(seed, [
        `No-ball from ${bowl} with ${plural(secRuns, 'bye')}, ${plural(ctx.totalRuns, 'run')} total.`,
        `No-ball by ${bowl} and ${plural(secRuns, 'bye')} taken, ${plural(ctx.totalRuns, 'run')} total.`,
      ]);
    } else if (secType === 'leg_bye' && secRuns > 0) {
      core = deterministicPick(seed, [
        `No-ball from ${bowl} with ${plural(secRuns, 'leg-bye')}, ${plural(ctx.totalRuns, 'run')} total.`,
        `No-ball by ${bowl} and ${plural(secRuns, 'leg-bye')} taken, ${plural(ctx.totalRuns, 'run')} total.`,
      ]);
    } else if (ctx.batterRuns === 6 || ctx.boundaryType === 'six') {
      core = deterministicPick(seed, [
        `SIX off a no-ball! ${bat} launches ${bowl} for ${plural(ctx.totalRuns, 'run')} total.`,
        `No-ball from ${bowl} and ${bat} clears the rope, ${plural(ctx.totalRuns, 'run')} total.`,
      ]);
    } else if (ctx.batterRuns === 4 || ctx.boundaryType === 'four') {
      core = deterministicPick(seed, [
        `FOUR off a no-ball! ${bat} finds the rope off ${bowl}, ${plural(ctx.totalRuns, 'run')} total.`,
        `No-ball from ${bowl} and ${bat} strikes four, ${plural(ctx.totalRuns, 'run')} total.`,
      ]);
    } else if (ctx.batterRuns > 0) {
      core = deterministicPick(seed, [
        `No-ball from ${bowl}, ${bat} adds ${plural(ctx.batterRuns, 'run')} for ${plural(ctx.totalRuns, 'run')} total.`,
        `No-ball by ${bowl} and ${bat} scores ${plural(ctx.batterRuns, 'run')}, ${plural(ctx.totalRuns, 'run')} total.`,
        `No-ball from ${bowl}! ${bat} takes ${plural(ctx.batterRuns, 'run')} (${plural(ctx.totalRuns, 'run')} total).`,
      ]);
    } else {
      core = deterministicPick(seed, [
        `No-ball from ${bowl}, ${plural(ctx.totalRuns, 'extra run')} conceded.`,
        `No-ball called against ${bowl}, ${plural(ctx.totalRuns, 'run')} off the delivery.`,
        `No-ball by ${bowl}, adding ${plural(ctx.totalRuns, 'run')} to the total.`,
      ]);
    }
  } else if (ctx.extraType === 'bye') {
    core = deterministicPick(seed, [
      `${plural(ctx.totalRuns, 'bye')} taken off ${bowl}.`,
      `${bat} takes ${plural(ctx.totalRuns, 'bye')} off ${bowl}.`,
      `Byes add ${plural(ctx.totalRuns, 'run')} off ${bowl}.`,
    ]);
  } else if (ctx.extraType === 'leg_bye') {
    core = deterministicPick(seed, [
      `${plural(ctx.totalRuns, 'leg-bye')} taken off ${bowl}.`,
      `${bat} picks up ${plural(ctx.totalRuns, 'leg-bye')} off ${bowl}.`,
      `Leg-byes add ${plural(ctx.totalRuns, 'run')} off ${bowl}.`,
    ]);
  } else if (ctx.boundaryType === 'six' || ctx.batterRuns === 6) {
    core = deterministicPick(seed, [
      `SIX! ${bat} clears the rope off ${bowl}.`,
      `Huge six! ${bat} launches ${bowl} for six.`,
      `SIX! ${bat} sends ${bowl} over the boundary rope.`,
      `Massive six by ${bat} off ${bowl}!`,
      `${bat} clears the boundary for six off ${bowl}.`,
    ]);
  } else if (ctx.boundaryType === 'four' || ctx.batterRuns === 4) {
    core = deterministicPick(seed, [
      `FOUR! ${bat} finds the boundary off ${bowl}.`,
      `Crisp boundary! ${bat} drives four off ${bowl}.`,
      `FOUR! ${bat} punches ${bowl} to the rope.`,
      `${bat} collects four runs off ${bowl}.`,
      `Well timed! ${bat} hits a four off ${bowl}.`,
    ]);
  } else if (ctx.batterRuns === 0) {
    core = deterministicPick(seed, [
      `Dot ball, ${bowl} keeps ${bat} quiet.`,
      `Solid defence from ${bat}, no run off ${bowl}.`,
      `Tidy dot ball from ${bowl} to ${bat}.`,
      `${bat} blocks cleanly off ${bowl} for no run.`,
      `No run, ${bowl} holds ${bat} back.`,
    ]);
  } else if (ctx.batterRuns === 1) {
    core = deterministicPick(seed, [
      `Single taken by ${bat} off ${bowl}.`,
      `${bat} pushes a quick single off ${bowl}.`,
      `${bat} rotates strike with a single off ${bowl}.`,
      `One run added by ${bat} off ${bowl}.`,
      `Calm single for ${bat} off ${bowl}.`,
    ]);
  } else if (ctx.batterRuns === 2) {
    core = deterministicPick(seed, [
      `Two runs taken by ${bat} off ${bowl}.`,
      `${bat} picks up a double off ${bowl}.`,
      `Quick two runs scored by ${bat} off ${bowl}.`,
      `${bat} adds two runs off ${bowl}.`,
    ]);
  } else if (ctx.batterRuns === 3) {
    core = deterministicPick(seed, [
      `Three runs taken by ${bat} off ${bowl}.`,
      `${bat} picks up a triple off ${bowl}.`,
      `Smart running brings ${bat} three runs off ${bowl}.`,
    ]);
  } else {
    core = `${plural(ctx.batterRuns, 'run')} scored by ${bat} off ${bowl}.`;
  }

  let suffix = '';
  if (ctx.chaseWon) {
    suffix = ' Target reached.';
  } else if (ctx.endOfInnings) {
    suffix = ' End of innings.';
  } else if (ctx.endOfOver) {
    suffix = ' End of over.';
  }

  return `${fhPrefix}${core}${suffix}`;
}

export interface GeneratedCommentaryResult {
  readonly text: string;
  readonly source: CommentarySource;
  readonly status: 'generated' | 'fallback';
  readonly modelName: string | null;
  readonly errorCode: string | null;
  /** True only when the underlying AI provider was actually invoked (never when disabled/quota-rejected/circuit-open). */
  readonly providerInvoked?: boolean;
  /** Exact provider invocation attempts made for this delivery or enclosing batch call (including retries). */
  readonly providerAttempts?: number;
  /** True when the provider call returned a response (even if downstream factual checks fell back). */
  readonly providerSucceeded?: boolean;
  /** Measured latency in milliseconds for the provider request(s). */
  readonly providerLatencyMs?: number;
  /** True when blocked before invocation by workload or provider-wide quota limits. */
  readonly quotaRejected?: boolean;
}

export interface CommentaryService {
  generateForDelivery(ctx: CommentaryContext): Promise<GeneratedCommentaryResult>;
  generateForBatch(
    contexts: readonly CommentaryContext[],
  ): Promise<Map<number, GeneratedCommentaryResult>>;
}

export function createCommentaryService(options: {
  provider: AiProvider;
  quotaManager: AiQuotaManager;
  logger: Logger;
  timeoutMs?: number;
  maxRetries?: number;
  /** Set false when wrapping a RoutedAiProvider that enforces per-provider quotas internally. */
  enforceServiceQuota?: boolean;
  circuitBreaker?: AiCircuitBreaker;
}): CommentaryService {
  const timeoutMs = options.timeoutMs ?? 5000;
  const maxRetries = Math.min(Math.max(0, Math.floor(options.maxRetries ?? 0)), 2);
  const enforceServiceQuota = options.enforceServiceQuota ?? true;
  const breaker = options.circuitBreaker ?? new AiCircuitBreaker();

  const tryConsumeServiceQuota = async (): Promise<boolean> => {
    if (!enforceServiceQuota) return true;
    return options.quotaManager.tryConsumeAsync
      ? options.quotaManager.tryConsumeAsync('commentary')
      : options.quotaManager.tryConsume('commentary');
  };

  return {
    async generateForDelivery(ctx: CommentaryContext): Promise<GeneratedCommentaryResult> {
      const fallback = (
        errorCode: string,
        meta?: Pick<
          GeneratedCommentaryResult,
          | 'providerInvoked'
          | 'providerAttempts'
          | 'providerSucceeded'
          | 'providerLatencyMs'
          | 'quotaRejected'
        >,
      ): GeneratedCommentaryResult => {
        options.quotaManager.recordFallback('commentary');
        return {
          text: buildFallbackCommentary(ctx),
          source: 'fallback',
          status: 'fallback',
          modelName: null,
          errorCode,
          providerInvoked: meta?.providerInvoked ?? false,
          providerAttempts: meta?.providerAttempts ?? 0,
          providerSucceeded: meta?.providerSucceeded ?? false,
          providerLatencyMs: meta?.providerLatencyMs ?? 0,
          quotaRejected: meta?.quotaRejected ?? false,
        };
      };

      if (!options.provider.isConfigured) {
        return fallback('provider_disabled');
      }
      if (!(await tryConsumeServiceQuota())) {
        return fallback('quota_exhausted', { quotaRejected: true });
      }
      if (enforceServiceQuota && !breaker.canRequest()) {
        return fallback('circuit_open');
      }

      let attempts = 0;
      let providerSucceeded = false;
      const callStart = performance.now();
      try {
        const prompt = JSON.stringify(compactDeliveryPayload(ctx, false));

        let response: Awaited<ReturnType<AiProvider['generateStructuredJson']>> | null = null;
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
          if (attempt > 0 && !(await tryConsumeServiceQuota())) {
            return fallback('quota_exhausted', {
              providerInvoked: attempts > 0,
              providerAttempts: attempts,
              providerSucceeded,
              providerLatencyMs: Math.max(0, Math.round(performance.now() - callStart)),
              quotaRejected: true,
            });
          }
          try {
            attempts += 1;
            response = await options.provider.generateStructuredJson({
              systemInstruction: COMMENTARY_SYSTEM_INSTRUCTION,
              prompt,
              timeoutMs,
              jsonSchema: commentaryJsonSchema,
              isUsable: (value) => {
                const line = commentaryOutputSchema.safeParse(value);
                return line.success && validateCommentaryText(ctx, line.data.text) === null;
              },
            });
            break;
          } catch (retryErr) {
            const aiErr = retryErr instanceof AiServiceError ? retryErr : null;
            if (aiErr?.retryable && attempt < maxRetries) {
              const backoff =
                aiErr.retryAfterMs !== undefined
                  ? Math.min(aiErr.retryAfterMs, 2000)
                  : Math.min(2000, 150 * 2 ** attempt + Math.floor(Math.random() * 100));
              await sleep(backoff);
              continue;
            }
            throw retryErr;
          }
        }
        if (!response) {
          throw new AiServiceError('AI_PROVIDER_ERROR', 'No response returned', false);
        }
        providerSucceeded = true;
        const providerLatencyMs = Math.max(0, Math.round(performance.now() - callStart));

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(response.rawText);
        } catch {
          return fallback('malformed_json', {
            providerInvoked: true,
            providerAttempts: attempts,
            providerSucceeded: true,
            providerLatencyMs,
          });
        }

        const validated = commentaryOutputSchema.safeParse(parsedJson);
        if (!validated.success) {
          return fallback('invalid_schema', {
            providerInvoked: true,
            providerAttempts: attempts,
            providerSucceeded: true,
            providerLatencyMs,
          });
        }

        const text = validated.data.text;
        const rejection = validateCommentaryText(ctx, text);
        if (rejection) {
          return fallback(rejection, {
            providerInvoked: true,
            providerAttempts: attempts,
            providerSucceeded: true,
            providerLatencyMs,
          });
        }

        breaker.recordSuccess();
        return {
          text,
          source: 'ai',
          status: 'generated',
          modelName: response.model,
          errorCode: null,
          providerInvoked: true,
          providerAttempts: attempts,
          providerSucceeded: true,
          providerLatencyMs,
          quotaRejected: false,
        };
      } catch (err) {
        if (enforceServiceQuota) breaker.recordFailure();
        const isQuota = err instanceof AiServiceError && err.code === 'AI_RATE_LIMITED';
        const isCircuit = err instanceof AiServiceError && err.code === 'AI_CIRCUIT_OPEN';
        const providerLatencyMs = Math.max(0, Math.round(performance.now() - callStart));
        options.logger.warn('Commentary AI failed; using explicit fallback', {
          matchId: ctx.matchId,
          seq: ctx.seq,
          error: err instanceof Error ? err.message : 'Unknown error',
        });
        return fallback(
          isQuota ? 'quota_exhausted' : isCircuit ? 'circuit_open' : 'provider_error',
          {
            providerInvoked: attempts > 0 && !isCircuit,
            providerAttempts:
              isQuota || isCircuit
                ? Math.max(0, attempts - (enforceServiceQuota ? 0 : 1))
                : attempts,
            providerSucceeded,
            providerLatencyMs,
            quotaRejected: isQuota,
          },
        );
      }
    },

    async generateForBatch(
      contexts: readonly CommentaryContext[],
    ): Promise<Map<number, GeneratedCommentaryResult>> {
      const results = new Map<number, GeneratedCommentaryResult>();
      if (contexts.length === 0) return results;

      const fillAllFallback = (
        errorCode: string,
        meta?: Pick<
          GeneratedCommentaryResult,
          | 'providerInvoked'
          | 'providerAttempts'
          | 'providerSucceeded'
          | 'providerLatencyMs'
          | 'quotaRejected'
        >,
      ): Map<number, GeneratedCommentaryResult> => {
        for (const ctx of contexts) {
          options.quotaManager.recordFallback('commentary');
          results.set(ctx.seq, {
            text: buildFallbackCommentary(ctx),
            source: 'fallback',
            status: 'fallback',
            modelName: null,
            errorCode,
            providerInvoked: meta?.providerInvoked ?? false,
            providerAttempts: meta?.providerAttempts ?? 0,
            providerSucceeded: meta?.providerSucceeded ?? false,
            providerLatencyMs: meta?.providerLatencyMs ?? 0,
            quotaRejected: meta?.quotaRejected ?? false,
          });
        }
        return results;
      };

      if (!options.provider.isConfigured) {
        return fillAllFallback('provider_disabled');
      }
      if (!(await tryConsumeServiceQuota())) {
        return fillAllFallback('quota_exhausted', { quotaRejected: true });
      }
      if (enforceServiceQuota && !breaker.canRequest()) {
        return fillAllFallback('circuit_open');
      }

      let attempts = 0;
      let providerSucceeded = false;
      const callStart = performance.now();
      try {
        const prompt = JSON.stringify({
          deliveries: contexts.map((ctx) => compactDeliveryPayload(ctx, true)),
        });

        let response: Awaited<ReturnType<AiProvider['generateStructuredJson']>> | null = null;
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
          if (attempt > 0 && !(await tryConsumeServiceQuota())) {
            return fillAllFallback('quota_exhausted', {
              providerInvoked: attempts > 0,
              providerAttempts: attempts,
              providerSucceeded,
              providerLatencyMs: Math.max(0, Math.round(performance.now() - callStart)),
              quotaRejected: true,
            });
          }
          try {
            attempts += 1;
            response = await options.provider.generateStructuredJson({
              systemInstruction: BATCH_COMMENTARY_SYSTEM_INSTRUCTION,
              prompt,
              timeoutMs,
              jsonSchema: batchCommentaryJsonSchema,
              commentaryBatch: contexts,
              isUsable: (value) => {
                const batch = batchCommentaryOutputSchema.safeParse(value);
                if (!batch.success) return false;
                const items = batch.data.items;
                if (items.some((item) => !contexts.some((ctx) => ctx.seq === item.seq)))
                  return false;
                return contexts.some((ctx) => {
                  const matches = items.filter((item) => item.seq === ctx.seq);
                  return (
                    matches.length === 1 && validateCommentaryText(ctx, matches[0]!.text) === null
                  );
                });
              },
            });
            break;
          } catch (retryErr) {
            const aiErr = retryErr instanceof AiServiceError ? retryErr : null;
            if (aiErr?.retryable && attempt < maxRetries) {
              const backoff =
                aiErr.retryAfterMs !== undefined
                  ? Math.min(aiErr.retryAfterMs, 2000)
                  : Math.min(2000, 150 * 2 ** attempt + Math.floor(Math.random() * 100));
              await sleep(backoff);
              continue;
            }
            throw retryErr;
          }
        }
        if (!response) {
          throw new AiServiceError('AI_PROVIDER_ERROR', 'No batch response returned', false);
        }
        providerSucceeded = true;
        const providerLatencyMs = Math.max(0, Math.round(performance.now() - callStart));
        const batchMeta = {
          providerInvoked: true,
          providerAttempts: attempts,
          providerSucceeded: true,
          providerLatencyMs,
          quotaRejected: false,
        };

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(response.rawText);
        } catch {
          return fillAllFallback('malformed_json', batchMeta);
        }

        const validated = batchCommentaryOutputSchema.safeParse(parsedJson);
        if (!validated.success) {
          return fillAllFallback('invalid_schema', batchMeta);
        }

        breaker.recordSuccess();

        // Enforce strict one-to-one mapping: track counts, duplicate seqs, and unknown/extra seqs.
        const allowedSeqs = new Set(contexts.map((c) => c.seq));
        const seenCounts = new Map<number, number>();
        const bySeq = new Map<number, string>();
        let hasUnexpectedSeq = false;

        for (const item of validated.data.items) {
          if (!allowedSeqs.has(item.seq)) {
            hasUnexpectedSeq = true;
            continue;
          }
          const count = (seenCounts.get(item.seq) ?? 0) + 1;
          seenCounts.set(item.seq, count);
          if (count === 1) {
            bySeq.set(item.seq, item.text);
          } else {
            bySeq.delete(item.seq);
          }
        }

        // If the model invented unknown seqs, treat the entire batch mapping as untrusted (swap risk).
        if (hasUnexpectedSeq) {
          return fillAllFallback('unexpected_batch_seq', batchMeta);
        }

        for (const ctx of contexts) {
          const count = seenCounts.get(ctx.seq) ?? 0;
          if (count > 1) {
            options.quotaManager.recordFallback('commentary');
            results.set(ctx.seq, {
              text: buildFallbackCommentary(ctx),
              source: 'fallback',
              status: 'fallback',
              modelName: null,
              errorCode: 'duplicate_batch_seq',
              ...batchMeta,
            });
            continue;
          }

          const text = bySeq.get(ctx.seq);
          if (!text) {
            options.quotaManager.recordFallback('commentary');
            results.set(ctx.seq, {
              text: buildFallbackCommentary(ctx),
              source: 'fallback',
              status: 'fallback',
              modelName: null,
              errorCode: 'missing_batch_item',
              ...batchMeta,
            });
            continue;
          }

          const rejection = validateCommentaryText(ctx, text);
          if (rejection) {
            options.quotaManager.recordFallback('commentary');
            results.set(ctx.seq, {
              text: buildFallbackCommentary(ctx),
              source: 'fallback',
              status: 'fallback',
              modelName: null,
              errorCode: rejection,
              ...batchMeta,
            });
            continue;
          }

          results.set(ctx.seq, {
            text,
            source: 'ai',
            status: 'generated',
            modelName: response.model,
            errorCode: null,
            ...batchMeta,
          });
        }

        return results;
      } catch (err) {
        if (enforceServiceQuota) breaker.recordFailure();
        const isQuota = err instanceof AiServiceError && err.code === 'AI_RATE_LIMITED';
        const isCircuit = err instanceof AiServiceError && err.code === 'AI_CIRCUIT_OPEN';
        const providerLatencyMs = Math.max(0, Math.round(performance.now() - callStart));
        options.logger.warn('Batched commentary AI failed; using explicit fallbacks', {
          count: contexts.length,
          error: err instanceof Error ? err.message : 'Unknown error',
        });
        return fillAllFallback(
          isQuota ? 'quota_exhausted' : isCircuit ? 'circuit_open' : 'provider_error',
          {
            providerInvoked: attempts > 0 && !isCircuit,
            providerAttempts:
              isQuota || isCircuit
                ? Math.max(0, attempts - (enforceServiceQuota ? 0 : 1))
                : attempts,
            providerSucceeded,
            providerLatencyMs,
            quotaRejected: isQuota,
          },
        );
      }
    },
  };
}
