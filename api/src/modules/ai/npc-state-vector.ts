import { z } from 'zod';
import type {
  ChatBehaviorMode,
  NpcStateDelta,
  StructuredImageShareKind,
  StructuredReplyBeat,
  NpcStateVector,
  PersonalityProfile,
  StructuredAffectTone,
  StructuredDeliveryCue,
  StructuredReplyPlan,
  StructuredSocialIntent,
} from './ai.types';

const STATE_VECTOR_KEYS = [
  'M_Dopamine',
  'M_Cortisol',
  'M_Oxytocin',
  'M_Serotonin',
  'M_Trust',
  'M_Value',
  'M_Availability',
  'M_FearOfLoss',
] as const;

const MIN_BY_KEY: Record<(typeof STATE_VECTOR_KEYS)[number], number> = {
  M_Dopamine: 0,
  M_Cortisol: 0,
  M_Oxytocin: 0,
  M_Serotonin: 0,
  M_Trust: 0,
  M_Value: -1,
  M_Availability: 0,
  M_FearOfLoss: 0,
};

const MAX_BY_KEY: Record<(typeof STATE_VECTOR_KEYS)[number], number> = {
  M_Dopamine: 1,
  M_Cortisol: 1,
  M_Oxytocin: 1,
  M_Serotonin: 1,
  M_Trust: 1,
  M_Value: 1,
  M_Availability: 1,
  M_FearOfLoss: 1,
};

const DEFAULT_VECTOR: NpcStateVector = {
  M_Dopamine: 0.5,
  M_Cortisol: 0.25,
  M_Oxytocin: 0.4,
  M_Serotonin: 0.5,
  M_Trust: 0.45,
  M_Value: 0,
  M_Availability: 0.55,
  M_FearOfLoss: 0.2,
};

const boundedDelta = z
  .number()
  .min(-0.3)
  .max(0.3)
  .describe('单轮状态增量，范围 -0.3 到 0.3。没有变化时填 0。');

const DELIVERY_CUE_DEFAULTS: StructuredDeliveryCue = {
  socialIntent: 'engage',
  affectTone: 'happy',
  visualShareIntent: 0.2,
};

const STRUCTURED_SOCIAL_INTENTS = [
  'engage',
  'share',
  'comfort',
  'stall',
  'withdraw',
  'vent',
] as const satisfies readonly StructuredSocialIntent[];

const STRUCTURED_AFFECT_TONES = [
  'happy',
  'playful',
  'warm',
  'comfort',
  'tired',
  'awkward',
  'anxious',
  'grateful',
  'annoyed',
  'busy',
] as const satisfies readonly StructuredAffectTone[];

const StructuredDeliveryCueSchema = z
  .object({
    socialIntent: z
      .enum(STRUCTURED_SOCIAL_INTENTS)
      .default(DELIVERY_CUE_DEFAULTS.socialIntent)
      .describe(
        '这轮更像在正常接话、主动分享、安抚靠近、拖延回复、撤退回避还是情绪宣泄。',
      ),
    affectTone: z
      .enum(STRUCTURED_AFFECT_TONES)
      .default(DELIVERY_CUE_DEFAULTS.affectTone)
      .describe('这轮最贴近的外显情绪色彩。'),
    visualShareIntent: z
      .number()
      .min(0)
      .max(1)
      .default(DELIVERY_CUE_DEFAULTS.visualShareIntent)
      .describe('这轮顺手发图或发表情的冲动强度，0 到 1。'),
  })
  .default(DELIVERY_CUE_DEFAULTS);

const StructuredImageIntentSchema = z
  .object({
    prompt: z
      .string()
      .min(8)
      .max(320)
      .describe(
        '真正用于文生图的提示词，必须指向要发出的那张图片本身，而不是聊天解释。',
      ),
    caption: z
      .string()
      .min(1)
      .max(40)
      .optional()
      .describe('图片配文，可选，保持微信聊天口吻。'),
  })
  .optional();

const STRUCTURED_IMAGE_SHARE_KINDS = [
  'selfie',
  'instant_photo',
  'scene',
  'proof',
  'mood',
] as const satisfies readonly StructuredImageShareKind[];

const StructuredTextBeatSchema = z.object({
  kind: z.literal('text'),
  text: z.string().min(1).max(320).describe('一条真正发给用户的文本气泡。'),
});

const StructuredStickerBeatSchema = z.object({
  kind: z.literal('sticker'),
  mood: z
    .enum(STRUCTURED_AFFECT_TONES)
    .optional()
    .describe('这张表情包想传达的情绪。'),
  label: z
    .string()
    .min(1)
    .max(40)
    .optional()
    .describe('表情包偏好的文字标签，用于本地贴图匹配。'),
});

const StructuredImageBeatSchema = z.object({
  kind: z.literal('image_generate'),
  prompt: z.string().min(8).max(320).describe('真正用于文生图的提示词。'),
  caption: z.string().min(1).max(40).optional().describe('可选的配文提示。'),
  shareKind: z
    .enum(STRUCTURED_IMAGE_SHARE_KINDS)
    .optional()
    .describe('这张图更像自拍、现场图、证明图还是氛围图。'),
});

const StructuredPauseBeatSchema = z.object({
  kind: z.literal('pause'),
  durationMs: z
    .number()
    .min(300)
    .max(8000)
    .describe('两个动作之间的停顿毫秒数，模拟真人打字、思考或反应的时间。'),
  reason: z
    .enum(['thinking', 'hesitating', 'reading', 'reacting', 'typing'])
    .optional()
    .describe('停顿原因，用于前端展示不同的typing状态文案。'),
});

const StructuredThinkBeatSchema = z.object({
  kind: z.literal('think'),
  text: z
    .string()
    .min(1)
    .max(200)
    .describe('角色的内心OS，不会发给用户，但会影响后续行为节奏和typing时长。'),
});

const StructuredReplyBeatSchema = z.discriminatedUnion('kind', [
  StructuredTextBeatSchema,
  StructuredStickerBeatSchema,
  StructuredImageBeatSchema,
  StructuredPauseBeatSchema,
  StructuredThinkBeatSchema,
]);

export const StructuredReplyPlanSchema = z.object({
  behavior: z
    .enum([
      'NORMAL',
      'COLD',
      'BURST',
      'VULNERABLE',
      'IGNORE',
      'RETRACT',
      'SILENT',
      'ESSAY',
    ])
    .describe(
      '本轮外显聊天模式。SILENT=沉默(发句号/表情包表示无语但不晾着用户)，ESSAY=表达欲爆发写小作文(100-300字)，IGNORE=已读不回(messages为空)，其他为常规模式。',
    ),
  messages: z
    .array(z.string().min(1).max(320))
    .max(5)
    .describe(
      '兼容字段：文本气泡内容。若使用 beats，messages 里只保留 text beats 的文本；如果这轮只发表情包或图片，可以为空。ESSAY 可放 1 条长文。',
    ),
  beats: z
    .array(StructuredReplyBeatSchema)
    .max(8)
    .optional()
    .describe(
      '按真实发出顺序排列的动作队列。支持：text（文本气泡）、sticker（表情包）、image_generate（生成图片）、pause（停顿）、think（内心OS）。这是核心输出字段，优先用 beats 而不是 messages 来表达。',
    ),
  stateDelta: z
    .object({
      M_Dopamine: boundedDelta,
      M_Cortisol: boundedDelta,
      M_Oxytocin: boundedDelta,
      M_Serotonin: boundedDelta,
      M_Trust: boundedDelta,
      M_Value: boundedDelta,
      M_Availability: boundedDelta,
      M_FearOfLoss: boundedDelta,
    })
    .describe('只根据用户这轮互动调整 NPC 内部状态，通常只有 2-3 项非 0。'),
  stateRationale: z
    .string()
    .max(120)
    .optional()
    .describe('一句话说明状态变化原因，不要暴露给用户。'),
  deliveryCue: StructuredDeliveryCueSchema.describe(
    '面向执行层的轻量语义信号，用来决定节奏、表情和顺手分享感。',
  ),
  imageIntent: StructuredImageIntentSchema.describe(
    '只有当你真的想给用户发一张生成图片时才填写。messages 里不要再用括号假装“发了一张图”。',
  ),
});

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function readFiniteNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

function roundState(value: number) {
  return Math.round(value * 1000) / 1000;
}

function sanitizeStructuredMessageText(
  text: string,
  behavior: ChatBehaviorMode,
) {
  const trimmed = text.trim();
  if (!trimmed) {
    return '';
  }

  const maxLength = behavior === 'ESSAY' ? 320 : 40;
  return trimmed.slice(0, maxLength);
}

function sanitizeStructuredReplyBeats(
  beats: StructuredReplyBeat[] | undefined,
  behavior: ChatBehaviorMode,
) {
  if (!beats?.length) {
    return [];
  }

  const normalized: StructuredReplyBeat[] = [];
  for (const beat of beats) {
    if (beat.kind === 'text') {
      const text = sanitizeStructuredMessageText(beat.text, behavior);
      if (text) {
        normalized.push({
          kind: 'text',
          text,
        });
      }
      continue;
    }

    if (beat.kind === 'sticker') {
      normalized.push({
        kind: 'sticker',
        mood: STRUCTURED_AFFECT_TONES.includes(
          beat.mood ?? DELIVERY_CUE_DEFAULTS.affectTone,
        )
          ? beat.mood
          : undefined,
        label: beat.label?.trim() || undefined,
      });
      continue;
    }

    if (beat.kind === 'pause') {
      const durationMs =
        typeof beat.durationMs === 'number' && Number.isFinite(beat.durationMs)
          ? clamp(Math.round(beat.durationMs), 300, 8000)
          : 1200;
      normalized.push({
        kind: 'pause',
        durationMs,
        reason: [
          'thinking',
          'hesitating',
          'reading',
          'reacting',
          'typing',
        ].includes(beat.reason as string)
          ? beat.reason
          : undefined,
      });
      continue;
    }

    if (beat.kind === 'think') {
      const text = beat.text?.trim().slice(0, 200);
      if (text) {
        normalized.push({
          kind: 'think',
          text,
        });
      }
      continue;
    }

    const prompt = beat.prompt?.trim();
    if (!prompt) {
      continue;
    }

    normalized.push({
      kind: 'image_generate',
      prompt: prompt.slice(0, 320),
      caption: beat.caption?.trim() || undefined,
      shareKind: STRUCTURED_IMAGE_SHARE_KINDS.includes(
        beat.shareKind ?? 'instant_photo',
      )
        ? beat.shareKind
        : undefined,
    });
  }

  return normalized.slice(0, 8);
}

function deriveMessagesFromBeats(
  beats: StructuredReplyBeat[],
  behavior: ChatBehaviorMode,
) {
  const maxMessages =
    behavior === 'IGNORE'
      ? 0
      : behavior === 'BURST'
        ? 5
        : behavior === 'ESSAY'
          ? 1
          : behavior === 'SILENT'
            ? 1
            : 2;

  return beats
    .filter(
      (beat): beat is Extract<StructuredReplyBeat, { kind: 'text' }> =>
        beat.kind === 'text',
    )
    .map((beat) => sanitizeStructuredMessageText(beat.text, behavior))
    .filter(Boolean)
    .slice(0, maxMessages);
}

export function extractDeliveryBeats(
  beats: StructuredReplyBeat[],
  behavior: ChatBehaviorMode,
): StructuredReplyBeat[] {
  const maxTextMessages =
    behavior === 'IGNORE'
      ? 0
      : behavior === 'BURST'
        ? 5
        : behavior === 'ESSAY'
          ? 1
          : behavior === 'SILENT'
            ? 1
            : 2;

  let textCount = 0;
  const result: StructuredReplyBeat[] = [];

  for (const beat of beats) {
    if (beat.kind === 'text') {
      if (textCount >= maxTextMessages) continue;
      const text = sanitizeStructuredMessageText(beat.text, behavior);
      if (text) {
        result.push({ kind: 'text', text });
        textCount++;
      }
    } else if (beat.kind === 'sticker' || beat.kind === 'image_generate') {
      result.push(beat);
    } else if (beat.kind === 'pause') {
      result.push(beat);
    }
    // think beats are intentionally dropped from delivery pipeline
  }

  return result;
}

function sanitizeStructuredDeliveryCue(
  value?: Partial<StructuredDeliveryCue> | null,
): StructuredDeliveryCue {
  const socialIntent = STRUCTURED_SOCIAL_INTENTS.includes(
    value?.socialIntent ?? DELIVERY_CUE_DEFAULTS.socialIntent,
  )
    ? (value?.socialIntent ?? DELIVERY_CUE_DEFAULTS.socialIntent)
    : DELIVERY_CUE_DEFAULTS.socialIntent;
  const affectTone = STRUCTURED_AFFECT_TONES.includes(
    value?.affectTone ?? DELIVERY_CUE_DEFAULTS.affectTone,
  )
    ? (value?.affectTone ?? DELIVERY_CUE_DEFAULTS.affectTone)
    : DELIVERY_CUE_DEFAULTS.affectTone;
  return {
    socialIntent,
    affectTone,
    visualShareIntent: clamp(
      roundState(
        readFiniteNumber(value?.visualShareIntent) ??
          DELIVERY_CUE_DEFAULTS.visualShareIntent,
      ),
      0,
      1,
    ),
  };
}

export function normalizeNpcStateVector(
  value?: Partial<NpcStateVector> | null,
  fallback?: Partial<NpcStateVector>,
): NpcStateVector {
  const merged = {
    ...DEFAULT_VECTOR,
    ...(fallback ?? {}),
    ...(value ?? {}),
  };

  return STATE_VECTOR_KEYS.reduce((acc, key) => {
    const candidate = readFiniteNumber(merged[key]) ?? DEFAULT_VECTOR[key];
    acc[key] = roundState(clamp(candidate, MIN_BY_KEY[key], MAX_BY_KEY[key]));
    return acc;
  }, {} as NpcStateVector);
}

export function buildInitialNpcStateVector(input?: {
  intimacyLevel?: number | null;
}): NpcStateVector {
  const intimacy = readFiniteNumber(input?.intimacyLevel);
  const trust =
    intimacy === undefined
      ? DEFAULT_VECTOR.M_Trust
      : clamp(intimacy / 100, 0, 1);
  return normalizeNpcStateVector(undefined, {
    M_Trust: Math.max(DEFAULT_VECTOR.M_Trust, trust),
    M_Oxytocin: Math.max(DEFAULT_VECTOR.M_Oxytocin, trust * 0.75),
  });
}

export function sanitizeNpcStateDelta(delta?: NpcStateDelta | null) {
  const sanitized: NpcStateDelta = {};
  for (const key of STATE_VECTOR_KEYS) {
    const value = readFiniteNumber(delta?.[key]);
    if (value === undefined) {
      continue;
    }
    const bounded = roundState(clamp(value, -0.3, 0.3));
    if (bounded !== 0) {
      sanitized[key] = bounded;
    }
  }
  return sanitized;
}

export function applyNpcStateDelta(
  state: NpcStateVector,
  delta?: NpcStateDelta | null,
) {
  const cleanDelta = sanitizeNpcStateDelta(delta);
  return normalizeNpcStateVector(
    STATE_VECTOR_KEYS.reduce((acc, key) => {
      acc[key] = state[key] + (cleanDelta[key] ?? 0);
      return acc;
    }, {} as NpcStateVector),
  );
}

export function normalizeStructuredReplyPlan(
  value: StructuredReplyPlan,
): StructuredReplyPlan {
  const behavior = value.behavior;
  const legacyMessages =
    behavior === 'IGNORE'
      ? []
      : value.messages
          .map((message) => sanitizeStructuredMessageText(message, behavior))
          .filter(Boolean);
  const legacyImageIntent = value.imageIntent?.prompt?.trim()
    ? {
        prompt: value.imageIntent.prompt.trim().slice(0, 320),
        caption: value.imageIntent.caption?.trim() || undefined,
      }
    : undefined;
  let beats = sanitizeStructuredReplyBeats(value.beats, behavior);
  if (beats.length === 0) {
    beats = [
      ...legacyMessages.map(
        (text) =>
          ({
            kind: 'text',
            text,
          }) satisfies StructuredReplyBeat,
      ),
      ...(legacyImageIntent
        ? [
            {
              kind: 'image_generate',
              prompt: legacyImageIntent.prompt,
              caption: legacyImageIntent.caption,
            } satisfies StructuredReplyBeat,
          ]
        : []),
    ];
  }

  const messages =
    behavior === 'IGNORE'
      ? []
      : deriveMessagesFromBeats(beats, behavior).length > 0
        ? deriveMessagesFromBeats(beats, behavior)
        : legacyMessages.slice(
            0,
            behavior === 'BURST'
              ? 5
              : behavior === 'ESSAY'
                ? 1
                : behavior === 'SILENT'
                  ? 1
                  : 2,
          );
  const imageBeat = beats.find(
    (beat): beat is Extract<StructuredReplyBeat, { kind: 'image_generate' }> =>
      beat.kind === 'image_generate',
  );

  return {
    behavior,
    messages,
    beats,
    stateDelta: sanitizeNpcStateDelta(value.stateDelta),
    stateRationale: value.stateRationale?.trim() || undefined,
    deliveryCue: sanitizeStructuredDeliveryCue(value.deliveryCue),
    imageIntent: imageBeat
      ? {
          prompt: imageBeat.prompt,
          caption: imageBeat.caption,
        }
      : legacyImageIntent,
  };
}

export function extractStructuredReplyBeats(plan?: StructuredReplyPlan | null) {
  if (!plan) {
    return [];
  }

  return normalizeStructuredReplyPlan(plan).beats ?? [];
}

export function extractStructuredReplyTextMessages(
  plan?: StructuredReplyPlan | null,
) {
  if (!plan) {
    return [];
  }

  return normalizeStructuredReplyPlan(plan).messages;
}

export function hasStructuredReplyNonTextBeats(
  plan?: StructuredReplyPlan | null,
) {
  return extractStructuredReplyBeats(plan).some((beat) => beat.kind !== 'text');
}

export function buildStructuredReplyTimingText(
  plan?: StructuredReplyPlan | null,
) {
  if (!plan) {
    return '';
  }

  const textMessages = extractStructuredReplyTextMessages(plan);
  if (textMessages.length > 0) {
    return textMessages.join(' ');
  }

  const beats = extractStructuredReplyBeats(plan);
  const stickerBeat = beats.find(
    (beat): beat is Extract<StructuredReplyBeat, { kind: 'sticker' }> =>
      beat.kind === 'sticker',
  );
  if (stickerBeat) {
    return stickerBeat.label?.trim() || '表情包';
  }

  const imageBeat = beats.find(
    (beat): beat is Extract<StructuredReplyBeat, { kind: 'image_generate' }> =>
      beat.kind === 'image_generate',
  );
  if (imageBeat) {
    return imageBeat.caption?.trim() || '图片';
  }

  return '';
}

export function buildStructuredReplyHistoryText(
  plan?: StructuredReplyPlan | null,
) {
  if (!plan) {
    return '';
  }

  const normalized = normalizeStructuredReplyPlan(plan);
  if (normalized.behavior === 'IGNORE') {
    return '';
  }

  const parts = (normalized.beats ?? []).flatMap((beat) => {
    if (beat.kind === 'text') {
      return beat.text.trim() ? [beat.text.trim()] : [];
    }
    if (beat.kind === 'sticker') {
      return [`发送了一个表情包：${beat.label?.trim() || '表情包'}`];
    }
    if (beat.kind === 'image_generate') {
      return [
        beat.caption?.trim()
          ? `发了一张图：${beat.caption.trim()}`
          : '发了一张图',
      ];
    }

    return [];
  });

  return parts.join(' ').slice(0, 320);
}

function resolveRelationshipStage(state: NpcStateVector) {
  if (state.M_Trust > 0.8 && state.M_FearOfLoss > 0.6) {
    return 'Stage 4 致命羁绊：高度绑定，容易主动找人，也更怕失去。';
  }
  if (state.M_Trust >= 0.6 && state.M_Oxytocin > 0.5) {
    return 'Stage 3 卸下防备：更愿意暴露真实情绪，会自然延续旧话题。';
  }
  if (state.M_Trust >= 0.3) {
    return 'Stage 2 泛泛之交：可以正常聊天，但分享深度有限。';
  }
  return 'Stage 1 冰封客套：边界感强，回复慢且容易冷处理。';
}

function dominantStateCues(state: NpcStateVector) {
  const cues: string[] = [];
  if (state.M_Dopamine >= 0.72) {
    cues.push('多巴胺偏高：更容易秒回、连发、接梗。');
  } else if (state.M_Dopamine <= 0.25) {
    cues.push('多巴胺偏低：兴致不足，回复更短。');
  }
  if (state.M_Cortisol >= 0.68) {
    cues.push('皮质醇偏高：防御、敏感，可能已读不回或说话带刺。');
  }
  if (state.M_Oxytocin >= 0.68) {
    cues.push('催产素偏高：安全感强，更容易共情和脆弱表达。');
  }
  if (state.M_Serotonin <= 0.28) {
    cues.push('血清素偏低：自尊受挫，别强装稳定。');
  }
  if (state.M_Value >= 0.45) {
    cues.push('价值感偏正：对用户有欣赏或仰视。');
  } else if (state.M_Value <= -0.45) {
    cues.push('价值感偏负：对用户有轻微俯视或不服。');
  }
  if (state.M_Availability <= 0.25) {
    cues.push('可得性预期低：不会默认用户随时都在。');
  }
  if (state.M_FearOfLoss >= 0.65) {
    cues.push('患得患失偏高：会在意冷场和关系回落。');
  }
  return cues.slice(0, 4);
}

/* ── 2026-04-27 重构：buildNpcStatePromptSection ──────────────────────
 *
 * 叙事层已迁移到 npc-inner-state-narrative.ts。
 * 本函数只输出紧凑的数据层，作为内部状态控制参考。
 * AI 不应在回复中暴露任何数值、阶段标签或系统规则。
 */

export function buildNpcStatePromptSection(profile: PersonalityProfile) {
  const state = normalizeNpcStateVector(profile.stateVector);
  const cues = dominantStateCues(state);
  const vectorLine = STATE_VECTOR_KEYS.map(
    (key) => `${key}=${state[key].toFixed(2)}`,
  ).join(', ');

  const parts: string[] = [
    `【内部状态参考数据——不要向用户暴露】`,
    `- 8维向量：${vectorLine}`,
    `- 关系阶段：${resolveRelationshipStage(state)}`,
    ...cues.map((cue) => `- ${cue}`),
  ];

  const arc = profile.growthArc;
  if (arc) {
    parts.push(
      `- 成长：${arc.currentStage} ${Math.round(arc.stageProgress * 100)}%`,
    );
    if (arc.currentGoals?.length) {
      parts.push(`- 目标：[${arc.currentGoals.join('；')}]`);
    }
    if (arc.currentStruggles?.length) {
      parts.push(`- 挣扎：[${arc.currentStruggles.join('；')}]`);
    }
  }

  const ds = profile.dailyState;
  if (ds) {
    parts.push(
      `- 今日：${ds.dailyMood} · 能量${Math.round(ds.dailyEnergy * 100)}% · 睡眠${Math.round(ds.sleepQuality * 100)}%`,
    );
    if (ds.dailyAgenda?.length) {
      parts.push(`- 日程：[${ds.dailyAgenda.join('、')}]`);
    }
  }

  const ep = profile.expressionPersonality;
  if (ep?.chatHabits) {
    const h = ep.chatHabits;
    const descs: string[] = [];
    if (h.retractProbability > 0.1)
      descs.push(`撤回${Math.round(h.retractProbability * 100)}%`);
    if (h.burstSendProbability > 0.1)
      descs.push(`连发${Math.round(h.burstSendProbability * 100)}%`);
    if (h.editWithinSeconds > 0) descs.push(`${h.editWithinSeconds}s内修改`);
    if (descs.length) parts.push(`- 习惯：[${descs.join('，')}]`);
  }
  if (ep?.vulnerabilityTriggers?.length) {
    parts.push(`- 触发：[${ep.vulnerabilityTriggers.join('、')}]`);
  }

  const sl = profile.socialLedger;
  if (sl?.unresolvedThreads?.length) {
    const urgent = sl.unresolvedThreads
      .filter((t) => t.urgency > 0.5)
      .map((t) => t.topic);
    if (urgent.length) parts.push(`- 未结线：[${urgent.join('、')}]`);
  }

  parts.push(
    '本轮回复后必须给出 stateDelta；单维度变化不超过 ±0.3，通常只有 2-3 项非 0。',
    '不要在聊天内容里解释数值、阶段或系统规则。',
  );

  return `<npc_state_vector>\n${parts.join('\n')}\n</npc_state_vector>`;
}

export function structuredPlanToReplyText(plan: StructuredReplyPlan) {
  return extractStructuredReplyTextMessages(plan).join('||SPLIT||');
}

export function isSilentBehavior(behavior?: ChatBehaviorMode) {
  return behavior === 'IGNORE';
}

/**
 * 情绪衰减：将当前状态向量向 baseline 回归
 *
 * 神经科学基础：情绪会随时间向个体的 emotional baseline 回归（情绪稳态）。
 * decayRate 越大回归越快（情绪恢复力强），越小越慢（情绪惯性大）。
 */
export function decayNpcStateVector(
  current: NpcStateVector,
  baseline: NpcStateVector,
  decayRate: number = 0.12,
): NpcStateVector {
  const result = { ...current };
  for (const key of STATE_VECTOR_KEYS) {
    const diff = baseline[key] - current[key];
    result[key] = current[key] + diff * decayRate;
  }
  return normalizeNpcStateVector(result);
}

export function buildDefaultPersonalityExtensions(input?: {
  name?: string;
  intimacyLevel?: number;
}): Partial<PersonalityProfile> {
  const intimacy = input?.intimacyLevel ?? 0;
  const stage: NonNullable<PersonalityProfile['growthArc']>['currentStage'] =
    intimacy >= 80
      ? 'intimate'
      : intimacy >= 50
        ? 'close'
        : intimacy >= 20
          ? 'friend'
          : intimacy >= 5
            ? 'acquaintance'
            : 'stranger';

  return {
    expressionPersonality: {
      momentStyle: {
        imageTextRatio: 'balanced',
        preferredHours: [9, 12, 18, 21],
        visibilityDefault: 'all',
      },
      chatHabits: {
        retractProbability:
          stage === 'intimate' ? 0.18 : stage === 'close' ? 0.14 : 0.1,
        typingThenCancelProbability:
          stage === 'intimate' ? 0.28 : stage === 'close' ? 0.22 : 0.16,
        burstSendProbability:
          stage === 'intimate' ? 0.42 : stage === 'close' ? 0.32 : 0.2,
        editWithinSeconds: 0,
      },
      vulnerabilityTriggers: [],
    },
    growthArc: {
      currentStage: stage,
      stageProgress: Math.min(intimacy / 100, 0.99),
      currentGoals: [],
      currentStruggles: [],
    },
    socialLedger: {
      unresolvedThreads: [],
      impressions: [],
      secrets: [],
    },
    dailyState: {
      dailyMood: '平静',
      dailyEnergy: 0.6,
      dailyAgenda: [],
      sleepQuality: 0.7,
      updatedAt: new Date().toISOString(),
    },
  };
}
