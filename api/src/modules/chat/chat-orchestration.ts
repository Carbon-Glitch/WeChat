import type {
  ChatBehaviorMode,
  NpcStateDelta,
  NpcStateVector,
  PersonalityProfile,
  SceneKey,
  StructuredAffectTone,
  StructuredDeliveryCue,
  StructuredSocialIntent,
} from '../ai/ai.types';
import { normalizeNpcStateVector } from '../ai/npc-state-vector';
import type { Message, StickerAttachment } from './chat.types';
import { findStickerAttachment } from './sticker-catalog';

type RandomSource = () => number;

type ChatHabits = NonNullable<
  NonNullable<PersonalityProfile['expressionPersonality']>['chatHabits']
>;

type DailyState = PersonalityProfile['dailyState'];

type ResponseLength = NonNullable<
  PersonalityProfile['traits']
>['responseLength'];

type EmojiUsage = NonNullable<PersonalityProfile['traits']>['emojiUsage'];

export type ChatMoodTag =
  | 'happy'
  | 'playful'
  | 'warm'
  | 'comfort'
  | 'tired'
  | 'awkward'
  | 'anxious'
  | 'grateful'
  | 'annoyed'
  | 'busy';

type SemanticTone = StructuredSocialIntent;

export type ChatOrchestrationContext = {
  behavior?: ChatBehaviorMode;
  stateVector?: Partial<NpcStateVector>;
  stateDelta?: NpcStateDelta;
  dailyState?: DailyState;
  scene?: SceneKey | null;
  currentActivity?: string | null;
  replyText: string;
  hasExplicitRichReply?: boolean;
  deliveryCue?: StructuredDeliveryCue;
  now?: Date;
  activeHoursStart?: number | null;
  activeHoursEnd?: number | null;
};

export type CharacterOrchestrationTraits = {
  name?: string;
  chatHabits?: Partial<ChatHabits>;
  emojiUsage?: EmojiUsage;
  responseLength?: ResponseLength;
  vulnerabilityTriggers?: string[];
};

type TypingConfig = {
  enabled: boolean;
  msPerChar: number;
  speedMultiplier: number;
  minMs: number;
  maxMs: number;
  stickerMs: number;
};

export type DeliveryPauseBeat = {
  kind: 'pause';
  durationMs: number;
  reason?: 'thinking' | 'hesitating' | 'reading' | 'reacting' | 'typing';
};

export type ChatReplyDeliveryPlan = {
  behavior: ChatBehaviorMode;
  emitReadReceipt: boolean;
  readDelayMs: number;
  typingDurationMs: number;
  typing: TypingConfig;
  hesitationGesture?: 'typing_then_cancel';
  hesitationPauseMs?: number;
  followUpDelayMs?: number;
  sticker?: {
    probability: number;
    moodMatch?: ChatMoodTag;
  };
  ambientImage?: {
    probability: number;
    sceneAffinity?: number;
  };
  retractDelayMs?: number;
  retractFollowUp?: {
    probability: number;
    delayMs: number;
    suggestedText?: string;
  };
  /** Agentic beats: 由LLM直接控制的动作节拍，优先于机械切分 */
  deliveryBeats?: DeliveryPauseBeat[];
};

type TimelineMessage = Pick<Message, 'type' | 'text'>;
type TimelineTypingStage = 'reply' | 'follow_up' | 'hesitation';

export async function runChatDeliveryTimeline<
  TMessage extends TimelineMessage,
>(input: {
  plan: ChatReplyDeliveryPlan;
  messages: TMessage[];
  onReadReceipt: () => void | Promise<void>;
  onTypingStart: (stage: TimelineTypingStage) => void | Promise<void>;
  onTypingStop: (stage: TimelineTypingStage) => void | Promise<void>;
  onMessage: (message: TMessage) => void | Promise<void>;
  sleep?: (durationMs: number) => Promise<void>;
  rng?: RandomSource;
}) {
  const sleep = input.sleep ?? defaultSleep;
  const rng = input.rng ?? Math.random;

  if (input.plan.emitReadReceipt) {
    await sleep(input.plan.readDelayMs);
    await input.onReadReceipt();
  }

  if (input.messages.length === 0) {
    return;
  }

  // Agentic beats: 如果LLM直接提供了 deliveryBeats，优先使用它来驱动节奏
  const deliveryBeats = input.plan.deliveryBeats;
  if (deliveryBeats && deliveryBeats.length > 0 && input.plan.typing.enabled) {
    await runAgenticDeliveryTimeline({
      plan: input.plan,
      messages: input.messages,
      deliveryBeats,
      onTypingStart: input.onTypingStart,
      onTypingStop: input.onTypingStop,
      onMessage: input.onMessage,
      sleep,
      rng,
    });
    return;
  }

  if (input.plan.typing.enabled) {
    let activeStage: TimelineTypingStage = 'reply';
    if (input.plan.hesitationGesture === 'typing_then_cancel') {
      activeStage = 'hesitation';
      await input.onTypingStart(activeStage);
      const hesitationPauseMs = input.plan.hesitationPauseMs ?? 0;
      const visibleHesitationMs = Math.min(
        900,
        Math.max(320, Math.round(hesitationPauseMs * 0.4)),
      );
      await sleep(visibleHesitationMs);
      await input.onTypingStop(activeStage);
      await sleep(Math.max(0, hesitationPauseMs - visibleHesitationMs));
      activeStage = 'reply';
      await input.onTypingStart(activeStage);
    } else {
      await input.onTypingStart(activeStage);
    }
    for (let index = 0; index < input.messages.length; index += 1) {
      const message = input.messages[index];
      await sleep(
        computeTypingDuration(message.text ?? '', input.plan, {
          isSticker: message.type === 'sticker',
        }),
      );

      await input.onMessage(message);

      if (index < input.messages.length - 1) {
        await input.onTypingStop(activeStage);
        await sleep(
          computeFollowUpPauseDuration(message.text ?? '', input.plan, rng),
        );
        activeStage = 'follow_up';
        await input.onTypingStart(activeStage);
      }
    }

    await input.onTypingStop(activeStage);
    return;
  }

  for (let index = 0; index < input.messages.length; index += 1) {
    const message = input.messages[index];
    await input.onMessage(message);
  }
}

/** Agentic delivery: LLM直接控制节奏，通过 pause beats 模拟真人"边想边发" */
async function runAgenticDeliveryTimeline<TMessage extends TimelineMessage>(
  input: {
    plan: ChatReplyDeliveryPlan;
    messages: TMessage[];
    deliveryBeats: DeliveryPauseBeat[];
    onTypingStart: (stage: TimelineTypingStage) => void | Promise<void>;
    onTypingStop: (stage: TimelineTypingStage) => void | Promise<void>;
    onMessage: (message: TMessage) => void | Promise<void>;
    sleep: (durationMs: number) => Promise<void>;
    rng: RandomSource;
  },
) {
  const { plan, messages, deliveryBeats, onTypingStart, onTypingStop, onMessage, sleep, rng } = input;

  let activeStage: TimelineTypingStage = 'reply';
  let messageIndex = 0;

  // 犹豫手势优先
  if (plan.hesitationGesture === 'typing_then_cancel') {
    activeStage = 'hesitation';
    await onTypingStart(activeStage);
    const hesitationPauseMs = plan.hesitationPauseMs ?? 0;
    const visibleHesitationMs = Math.min(
      900,
      Math.max(320, Math.round(hesitationPauseMs * 0.4)),
    );
    await sleep(visibleHesitationMs);
    await onTypingStop(activeStage);
    await sleep(Math.max(0, hesitationPauseMs - visibleHesitationMs));
    activeStage = 'reply';
  }

  await onTypingStart(activeStage);

  // 遍历 beats：text 对应发送消息，pause 对应停顿
  for (const beat of deliveryBeats) {
    if (beat.kind === 'pause') {
      // pause beat：停止typing，等待，然后重新开始typing
      await onTypingStop(activeStage);
      await sleep(clamp(beat.durationMs, 300, 8000));
      activeStage = activeStage === 'reply' ? 'follow_up' : activeStage;
      await onTypingStart(activeStage);
      continue;
    }

    // text/sticker 消息发送
    if (messageIndex >= messages.length) continue;
    const message = messages[messageIndex];
    messageIndex++;

    await sleep(
      computeTypingDuration(message.text ?? '', plan, {
        isSticker: message.type === 'sticker',
      }),
    );
    await onMessage(message);
  }

  // 如果 beats 处理完了还有剩余消息，用默认节奏发送
  while (messageIndex < messages.length) {
    const message = messages[messageIndex];
    messageIndex++;

    if (messageIndex > 1) {
      await onTypingStop(activeStage);
      await sleep(computeFollowUpPauseDuration(message.text ?? '', plan, rng));
      activeStage = 'follow_up';
      await onTypingStart(activeStage);
    }

    await sleep(
      computeTypingDuration(message.text ?? '', plan, {
        isSticker: message.type === 'sticker',
      }),
    );
    await onMessage(message);
  }

  await onTypingStop(activeStage);
}

export function planChatReplyDelivery(input: {
  context: ChatOrchestrationContext;
  traits?: CharacterOrchestrationTraits | null;
  rng?: RandomSource;
}): ChatReplyDeliveryPlan {
  const rng = input.rng ?? Math.random;
  const context = input.context;
  const traits = input.traits ?? undefined;
  const requestedBehavior = context.behavior ?? 'NORMAL';
  const replyText = context.replyText.trim();
  const state = normalizeNpcStateVector(context.stateVector);
  const normalizedChatHabits = normalizeChatHabits(traits?.chatHabits, state);
  const energy = clamp(context.dailyState?.dailyEnergy ?? 0.58, 0, 1);
  const sleepQuality = clamp(context.dailyState?.sleepQuality ?? 0.62, 0, 1);
  const semanticSignal = deriveSemanticSignal({
    behavior: requestedBehavior,
    currentActivity: context.currentActivity,
    deliveryCue: context.deliveryCue,
    energy,
    state,
    stateDelta: context.stateDelta,
  });
  const behavior = resolveEffectiveBehavior({
    requestedBehavior,
    replyText,
    currentActivity: context.currentActivity,
    energy,
    state,
    chatHabits: normalizedChatHabits,
    semanticSignal,
  });
  const typing = resolveTypingConfig({
    behavior,
    currentActivity: context.currentActivity,
    energy,
    sleepQuality,
    responseLength: traits?.responseLength ?? 'medium',
    chatHabits: normalizedChatHabits,
    rng,
  });
  const mood = deriveDominantMood({
    behavior,
    replyText,
    currentActivity: context.currentActivity,
    deliveryCue: context.deliveryCue,
    state,
    stateDelta: context.stateDelta,
  });
  const readDelayMs = resolveReadDelayMs({
    behavior,
    currentActivity: context.currentActivity,
    availability: state.M_Availability,
    energy,
    rng,
    activeHoursStart: context.activeHoursStart,
    activeHoursEnd: context.activeHoursEnd,
    now: context.now,
  });
  const shouldHesitate = resolveHesitationEnabled({
    behavior,
    replyText,
    typingThenCancelProbability:
      normalizedChatHabits.typingThenCancelProbability,
    vulnerabilityTriggers: traits?.vulnerabilityTriggers,
  });
  const shouldDecorate =
    (replyText.length > 0 || behavior === 'SILENT') &&
    behavior !== 'IGNORE' &&
    !context.hasExplicitRichReply;
  const ambientSceneAffinity = shouldDecorate
    ? resolveAmbientSceneAffinity({
        now: context.now,
        scene: context.scene,
        currentActivity: context.currentActivity,
      })
    : 0;

  const plan: ChatReplyDeliveryPlan = {
    behavior,
    emitReadReceipt: true,
    readDelayMs,
    typingDurationMs:
      behavior === 'IGNORE' || !replyText
        ? 0
        : computeTypingDuration(replyText, { behavior, typing }),
    typing,
  };

  if (shouldHesitate) {
    plan.hesitationGesture = 'typing_then_cancel';
    plan.hesitationPauseMs =
      randomInt(1_400, 2_800, rng) + (behavior === 'RETRACT' ? 500 : 0);
  }

  if (behavior === 'BURST') {
    plan.followUpDelayMs = randomInt(1_000, 2_200, rng);
  }

  if (shouldDecorate) {
    const stickerProbability = resolveStickerProbability({
      behavior,
      emojiUsage: traits?.emojiUsage ?? 'occasional',
      currentActivity: context.currentActivity,
      replyText,
      chatHabits: normalizedChatHabits,
      state,
    });
    if (stickerProbability > 0) {
      plan.sticker = {
        probability: stickerProbability,
        moodMatch: mood,
      };
    }

    const ambientImageProbability = resolveAmbientImageProbability({
      behavior,
      currentActivity: context.currentActivity,
      replyText,
      state,
      energy,
      shareDrive: semanticSignal.shareDrive,
      sceneAffinity: ambientSceneAffinity,
    });
    if (ambientImageProbability > 0) {
      plan.ambientImage = {
        probability: ambientImageProbability,
        sceneAffinity: ambientSceneAffinity,
      };
    }
  }

  if (behavior === 'RETRACT') {
    plan.retractDelayMs = randomInt(3_000, 10_000, rng);
    plan.retractFollowUp = {
      probability: clamp(
        0.28 +
          Math.max(0, state.M_Cortisol - 0.45) * 0.35 +
          Math.max(0, normalizedChatHabits.typingThenCancelProbability - 0.2) *
            0.4,
        0.18,
        0.62,
      ),
      delayMs: randomInt(1_500, 3_200, rng),
      suggestedText:
        mood === 'awkward' || state.M_Cortisol > 0.66 ? '算了' : '发错了',
    };
  }

  return plan;
}

function resolveEffectiveBehavior(input: {
  requestedBehavior: ChatBehaviorMode;
  replyText: string;
  currentActivity?: string | null;
  energy: number;
  state: NpcStateVector;
  chatHabits?: Partial<ChatHabits>;
  semanticSignal: ReturnType<typeof deriveSemanticSignal>;
}): ChatBehaviorMode {
  // AI Agent 已决定的行为直接保留（包含 SILENT / ESSAY）
  if (input.requestedBehavior !== 'NORMAL') {
    return input.requestedBehavior;
  }

  const retractProbability = input.chatHabits?.retractProbability ?? 0;
  const burstProbability = input.chatHabits?.burstSendProbability ?? 0;
  const typingCancelProbability =
    input.chatHabits?.typingThenCancelProbability ?? 0;
  const shortPing = [...input.replyText].length <= 18;
  const busyActivity =
    input.currentActivity === 'working' ||
    input.currentActivity === 'commuting';

  // ========== 激素驱动的极端行为（优先于常规决策）==========

  // ESSAY：表达欲达到极致 → 绕过字数限制发小作文
  const expressivity =
    input.state.M_Dopamine * 0.45 +
    input.state.M_Oxytocin * 0.35 +
    input.semanticSignal.shareDrive * 0.2;
  if (
    expressivity > 0.72 &&
    input.state.M_FearOfLoss < 0.5 &&
    [...input.replyText].length > 40
  ) {
    return 'ESSAY';
  }

  // SILENT：压力大 + 没动力 + 不想聊，但不晾着用户（发句号/表情包）
  const suppression =
    input.state.M_Cortisol * 0.5 +
    (1 - input.state.M_Dopamine) * 0.3 +
    (1 - input.state.M_Availability) * 0.2;
  if (
    suppression > 0.68 &&
    input.semanticSignal.tone !== 'comfort' &&
    input.semanticSignal.tone !== 'share' &&
    shortPing
  ) {
    return 'SILENT';
  }

  // ========== 原有习惯层决策 ==========

  if (
    input.semanticSignal.tone === 'stall' &&
    busyActivity &&
    shortPing &&
    input.state.M_Availability < 0.38
  ) {
    return 'IGNORE';
  }

  if (
    input.semanticSignal.tone === 'withdraw' &&
    (retractProbability >= 0.14 || input.state.M_Cortisol > 0.62)
  ) {
    return retractProbability >= 0.2 ? 'RETRACT' : 'COLD';
  }

  if (
    input.semanticSignal.tone === 'comfort' &&
    (typingCancelProbability >= 0.16 ||
      (input.state.M_Oxytocin > 0.7 && input.energy < 0.7))
  ) {
    return 'VULNERABLE';
  }

  if (
    input.semanticSignal.tone === 'share' &&
    [...input.replyText].length >= 12 &&
    (burstProbability >= 0.16 || input.semanticSignal.shareDrive > 0.58)
  ) {
    return 'BURST';
  }

  if (
    input.semanticSignal.tone === 'stall' ||
    busyActivity ||
    input.state.M_Availability < 0.3
  ) {
    return 'COLD';
  }

  return input.requestedBehavior;
}

export function computeTypingDuration(
  text: string,
  plan: Pick<ChatReplyDeliveryPlan, 'behavior' | 'typing'>,
  options: {
    isSticker?: boolean;
  } = {},
) {
  if (!plan.typing.enabled) {
    return 0;
  }
  if (options.isSticker) {
    return plan.typing.stickerMs;
  }

  const normalizedText = text.trim();
  if (!normalizedText) {
    return plan.typing.minMs;
  }

  const charCount = [...normalizedText].length;
  const punctuationCount =
    normalizedText.match(/[，。！？!?、,.…~\n]/gu)?.length ?? 0;
  const rawDuration =
    charCount * plan.typing.msPerChar * plan.typing.speedMultiplier +
    punctuationCount * 90;
  return clamp(rawDuration, plan.typing.minMs, plan.typing.maxMs);
}

export function computeFollowUpPauseDuration(
  text: string,
  plan: Pick<ChatReplyDeliveryPlan, 'behavior' | 'followUpDelayMs'>,
  rng: RandomSource = Math.random,
) {
  const charCount = Math.max(0, [...text.trim()].length);
  const baseDelay =
    plan.followUpDelayMs ??
    (plan.behavior === 'BURST'
      ? randomInt(900, 1_800, rng)
      : randomInt(500, 1_000, rng));
  const weightedDelay =
    baseDelay +
    Math.min(charCount * (plan.behavior === 'BURST' ? 22 : 12), 650);
  return clamp(weightedDelay, 450, 5_400);
}

export function splitBurstReplyTexts(text: string) {
  const normalized = text
    .split('||SPLIT||')
    .map((part) => part.trim())
    .filter(Boolean);
  if (normalized.length > 1) {
    return normalized.slice(0, 3);
  }

  const seed = normalized[0];
  if (!seed) {
    return [];
  }
  if ([...seed].length <= 15) {
    return [seed];
  }

  const punctuationParts = seed
    .split(/(?<=[。！？!?…~\n])/u)
    .map((part) => part.trim())
    .filter(Boolean);
  const chunks =
    punctuationParts.length > 1
      ? punctuationParts.flatMap((part) => splitShortBurstChunk(part))
      : splitShortBurstChunk(seed);

  if (chunks.length <= 1) {
    return chunks;
  }

  return chunks.slice(0, 3);
}

export function splitReplyTextsForDelivery(input: {
  text: string;
  behavior?: ChatBehaviorMode;
  maxChunks?: number;
  maxChunkLength?: number;
}) {
  // SILENT / ESSAY 不分割：SILENT 只发一个符号，ESSAY 直接发长文
  if (input.behavior === 'SILENT' || input.behavior === 'ESSAY') {
    const trimmed = input.text.trim();
    return trimmed ? [trimmed] : [];
  }

  const maxChunks = Math.max(1, input.maxChunks ?? 3);
  const maxChunkLength = Math.max(8, input.maxChunkLength ?? 22);
  const explicitParts = input.text
    .split('||SPLIT||')
    .map((part) => part.trim())
    .filter(Boolean);
  if (explicitParts.length > 1) {
    return input.behavior === 'BURST'
      ? explicitParts.slice(0, Math.max(2, maxChunks))
      : mergeDeliveryChunks(explicitParts, maxChunks, maxChunkLength);
  }

  if (input.behavior === 'BURST') {
    return splitBurstReplyTexts(input.text);
  }

  const seed = input.text.trim();
  if (!seed) {
    return [];
  }
  if ([...seed].length <= 28 && !/[\n。！？!?；;，,]/u.test(seed)) {
    return [seed];
  }

  const chunks = seed
    .split(/(?<=[。！？!?；;，,\n])/u)
    .map((part) => part.trim())
    .filter(Boolean);
  if (chunks.length <= 1) {
    return [seed];
  }

  return mergeDeliveryChunks(chunks, maxChunks, maxChunkLength);
}

export function resolveBuiltinStickerAttachment(input: {
  behavior: ChatBehaviorMode;
  mood?: ChatMoodTag;
  replyText: string;
  currentActivity?: string | null;
}): StickerAttachment | undefined {
  const descriptor = resolveBuiltinStickerDescriptor(input);
  if (!descriptor) {
    return undefined;
  }

  return (
    findStickerAttachment(descriptor.packId, descriptor.stickerId) ?? undefined
  );
}

export function findKeywordStickerMatch<
  TSticker extends StickerAttachment & { keywords?: string[] },
>(input: { mood?: ChatMoodTag; replyText: string; stickers: TSticker[] }) {
  const keywords = buildStickerKeywords(input.mood, input.replyText);
  return input.stickers.find((sticker) => {
    const haystack = [sticker.label ?? '', ...(sticker.keywords ?? [])].join(
      ' ',
    );
    return keywords.some((keyword) => haystack.includes(keyword));
  });
}

export function buildAmbientImagePrompt(input: {
  context: ChatOrchestrationContext;
  traits?: CharacterOrchestrationTraits | null;
  plan: ChatReplyDeliveryPlan;
}) {
  if (!input.context.replyText.trim()) {
    return '';
  }

  const state = normalizeNpcStateVector(input.context.stateVector);
  const mood =
    input.plan.behavior === 'VULNERABLE' || state.M_Oxytocin > 0.76
      ? '温柔、私密、带一点想靠近又克制的情绪'
      : input.plan.behavior === 'BURST' || state.M_Dopamine > 0.82
        ? '明亮、兴奋、很想分享这一刻'
        : '松弛、生活化、像聊天里顺手发来的一张图';
  const semanticSignal = deriveSemanticSignal({
    behavior: input.plan.behavior,
    currentActivity: input.context.currentActivity,
    deliveryCue: input.context.deliveryCue,
    energy: clamp(input.context.dailyState?.dailyEnergy ?? 0.58, 0, 1),
    state,
    stateDelta: input.context.stateDelta,
  });
  const scene = deriveAmbientScene({
    now: input.context.now,
    currentActivity: input.context.currentActivity,
    dailyMood: input.context.dailyState?.dailyMood,
    tone: semanticSignal.tone,
    shareDrive: semanticSignal.shareDrive,
  });
  const excerpt = input.context.replyText.replace(/\s+/g, ' ').slice(0, 28);
  const namePrefix = input.traits?.name?.trim()
    ? `${input.traits.name}聊天时顺手发来的`
    : '微信聊天里顺手发来的';

  return `${namePrefix}生活氛围图，${scene}，${mood}，真实手机随手拍质感，没有人脸特写，不要海报感，不要拼贴，不要文字，不要水印，适合直接出现在聊天窗口。聊天语境：${excerpt}`;
}

function resolveTypingConfig(input: {
  behavior: ChatBehaviorMode;
  currentActivity?: string | null;
  energy: number;
  sleepQuality: number;
  responseLength: ResponseLength;
  chatHabits?: Partial<ChatHabits>;
  rng: RandomSource;
}): TypingConfig {
  if (input.behavior === 'IGNORE') {
    return {
      enabled: false,
      msPerChar: 120,
      speedMultiplier: 1,
      minMs: 0,
      maxMs: 0,
      stickerMs: 0,
    };
  }

  // SILENT：发个符号/句号，很快（300-1200ms）
  if (input.behavior === 'SILENT') {
    return {
      enabled: true,
      msPerChar: 80,
      speedMultiplier: 0.6 + input.rng() * 0.3,
      minMs: 250,
      maxMs: 1_200,
      stickerMs: 180,
    };
  }

  let speedMultiplier = 1;
  switch (input.behavior) {
    case 'BURST':
      speedMultiplier *= 0.58;
      break;
    case 'COLD':
      speedMultiplier *= 1.65;
      break;
    case 'VULNERABLE':
      speedMultiplier *= 1.22;
      break;
    case 'RETRACT':
      speedMultiplier *= 1.08;
      break;
    case 'ESSAY':
      // 小作文像在认真组织语言，打字稍慢
      speedMultiplier *= 1.15;
      break;
    default:
      break;
  }

  if (input.energy < 0.3) {
    speedMultiplier *= 1.5;
  } else if (input.energy > 0.76) {
    speedMultiplier *= 0.82;
  }

  if (input.sleepQuality < 0.38) {
    speedMultiplier *= 1.18;
  }

  if (input.currentActivity === 'working') {
    speedMultiplier *= 1.12;
  } else if (input.currentActivity === 'commuting') {
    speedMultiplier *= 1.08;
  }

  if ((input.chatHabits?.burstSendProbability ?? 0) > 0.65) {
    speedMultiplier *= 0.84;
  }

  if ((input.chatHabits?.typingThenCancelProbability ?? 0) > 0.22) {
    speedMultiplier *= 1.08;
  }

  const responseLengthFactor =
    input.responseLength === 'short'
      ? 0.9
      : input.responseLength === 'long'
        ? 1.08
        : 1;
  const jitter = 0.94 + input.rng() * 0.14;
  const minMs =
    input.responseLength === 'short'
      ? 700
      : input.responseLength === 'long'
        ? 1_100
        : 850;
  const maxMs =
    input.behavior === 'BURST'
      ? 4_200
      : input.behavior === 'ESSAY'
        ? 18_000 // 小作文可以打很久，像在认真写
        : input.responseLength === 'long'
          ? 8_400
          : 7_200;
  const essayMinMs = input.behavior === 'ESSAY' ? 2_500 : minMs;
  const essayMsPerChar = input.behavior === 'ESSAY' ? 160 : 120; // 小作文每字符更慢

  return {
    enabled: true,
    msPerChar: essayMsPerChar,
    speedMultiplier: speedMultiplier * responseLengthFactor * jitter,
    minMs: essayMinMs,
    maxMs,
    stickerMs: input.behavior === 'BURST' ? 180 : 320,
  };
}

function normalizeChatHabits(
  chatHabits: Partial<ChatHabits> | undefined,
  state: NpcStateVector,
) {
  const trustBand =
    state.M_Trust >= 0.8 || state.M_Oxytocin >= 0.72
      ? 'high'
      : state.M_Trust >= 0.58 || state.M_Oxytocin >= 0.55
        ? 'mid'
        : 'low';
  const baseline =
    trustBand === 'high'
      ? {
          retractProbability: 0.18,
          typingThenCancelProbability: 0.28,
          burstSendProbability: 0.42,
        }
      : trustBand === 'mid'
        ? {
            retractProbability: 0.14,
            typingThenCancelProbability: 0.22,
            burstSendProbability: 0.3,
          }
        : {
            retractProbability: 0.1,
            typingThenCancelProbability: 0.16,
            burstSendProbability: 0.18,
          };

  return {
    retractProbability: Math.max(
      chatHabits?.retractProbability ?? 0,
      baseline.retractProbability,
    ),
    typingThenCancelProbability: Math.max(
      chatHabits?.typingThenCancelProbability ?? 0,
      baseline.typingThenCancelProbability,
    ),
    burstSendProbability: Math.max(
      chatHabits?.burstSendProbability ?? 0,
      baseline.burstSendProbability,
    ),
    editWithinSeconds: chatHabits?.editWithinSeconds ?? 0,
  } satisfies ChatHabits;
}

function resolveReadDelayMs(input: {
  behavior: ChatBehaviorMode;
  currentActivity?: string | null;
  availability: number;
  energy: number;
  rng: RandomSource;
  activeHoursStart?: number | null;
  activeHoursEnd?: number | null;
  now?: Date;
}) {
  const activityPenalty =
    input.currentActivity === 'working'
      ? 900
      : input.currentActivity === 'commuting'
        ? 500
        : 0;
  const lowAvailabilityPenalty = Math.max(0, 0.45 - input.availability) * 1_800;
  const lowEnergyPenalty = input.energy < 0.3 ? 700 : 0;

  // Phase 3: 作息感知延迟 — 如果当前时间在活跃时段外，延迟到下次活跃时段
  let scheduleDelayMs = 0;
  const now = input.now ?? new Date();
  const currentHour = now.getHours();
  const start = input.activeHoursStart ?? 8;
  const end = input.activeHoursEnd ?? 23;

  const isWithinActiveHours =
    start <= end
      ? currentHour >= start && currentHour <= end
      : currentHour >= start || currentHour <= end;

  if (!isWithinActiveHours && input.behavior !== 'IGNORE') {
    // 计算到下次活跃的时间（小时→毫秒）
    const hoursUntilActive =
      start <= end
        ? currentHour < start
          ? start - currentHour
          : 24 - currentHour + start
        : currentHour > end && currentHour < start
          ? start - currentHour
          : 0;
    // 至少延迟到下次活跃时段开始，加上随机缓冲（避免所有角色同时回复）
    scheduleDelayMs = Math.max(
      0,
      hoursUntilActive * 60 * 60 * 1000 + randomInt(5, 35, input.rng) * 60 * 1000,
    );
  }

  let baseDelayMs: number;
  switch (input.behavior) {
    case 'IGNORE':
      baseDelayMs = Math.round(
        randomInt(2_000, 5_000, input.rng) +
          activityPenalty +
          lowAvailabilityPenalty * 0.4,
      );
      break;
    case 'BURST':
      baseDelayMs = randomInt(220, 900, input.rng);
      break;
    case 'COLD':
      baseDelayMs = Math.round(
        randomInt(2_400, 6_600, input.rng) +
          activityPenalty +
          lowAvailabilityPenalty,
      );
      break;
    case 'VULNERABLE':
      baseDelayMs = Math.round(
        randomInt(750, 1_850, input.rng) + lowEnergyPenalty * 0.4,
      );
      break;
    case 'RETRACT':
      baseDelayMs = randomInt(650, 1_500, input.rng);
      break;
    case 'NORMAL':
    default:
      baseDelayMs = Math.round(
        randomInt(650, 2_000, input.rng) +
          activityPenalty * 0.45 +
          lowAvailabilityPenalty * 0.3 +
          lowEnergyPenalty * 0.3,
      );
      break;
  }

  return baseDelayMs + scheduleDelayMs;
}

function resolveHesitationEnabled(input: {
  behavior: ChatBehaviorMode;
  replyText: string;
  typingThenCancelProbability: number;
  vulnerabilityTriggers?: string[];
}) {
  if (input.behavior === 'VULNERABLE' || input.behavior === 'RETRACT') {
    return true;
  }
  if (input.typingThenCancelProbability > 0.22) {
    return true;
  }
  return (
    input.vulnerabilityTriggers?.some(
      (trigger) => trigger.trim() && input.replyText.includes(trigger.trim()),
    ) ?? false
  );
}

function deriveDominantMood(input: {
  behavior: ChatBehaviorMode;
  replyText: string;
  currentActivity?: string | null;
  deliveryCue?: StructuredDeliveryCue;
  state: NpcStateVector;
  stateDelta?: NpcStateDelta;
}): ChatMoodTag {
  const text = input.replyText;

  if (/谢谢|辛苦/u.test(text)) {
    return 'grateful';
  }
  if (/晚安|困|睡|休息/u.test(text)) {
    return 'tired';
  }
  if (/算了|发错了/u.test(text) || input.behavior === 'RETRACT') {
    return 'awkward';
  }
  const semanticSignal = deriveSemanticSignal({
    behavior: input.behavior,
    currentActivity: input.currentActivity,
    deliveryCue: input.deliveryCue,
    energy: clamp(
      0.45 * input.state.M_Serotonin +
        0.35 * input.state.M_Availability +
        0.2 * input.state.M_Dopamine,
      0,
      1,
    ),
    state: input.state,
    stateDelta: input.stateDelta,
  });

  if (semanticSignal.affectTone) {
    return mapAffectToneToMood(semanticSignal.affectTone);
  }

  switch (semanticSignal.tone) {
    case 'stall':
      return 'busy';
    case 'withdraw':
      return semanticSignal.volatility > 0.62 ? 'anxious' : 'awkward';
    case 'comfort':
      return semanticSignal.warmth > 0.76 ? 'comfort' : 'warm';
    case 'vent':
      return semanticSignal.volatility > 0.74 ? 'annoyed' : 'anxious';
    case 'share':
      return semanticSignal.shareDrive > 0.82 ? 'playful' : 'happy';
    case 'engage':
    default:
      return semanticSignal.warmth > 0.68 ? 'warm' : 'happy';
  }
}

function resolveStickerProbability(input: {
  behavior: ChatBehaviorMode;
  emojiUsage: EmojiUsage;
  currentActivity?: string | null;
  replyText: string;
  chatHabits?: Partial<ChatHabits>;
  state: NpcStateVector;
}) {
  if (input.emojiUsage === 'none') {
    return 0;
  }

  let probability = input.emojiUsage === 'frequent' ? 0.24 : 0.14;
  probability += (input.chatHabits?.burstSendProbability ?? 0) * 0.14;

  if (input.behavior === 'BURST') probability += 0.14;
  if (input.behavior === 'VULNERABLE') probability += 0.08;
  if (input.behavior === 'SILENT') probability += 0.35; // SILENT 主要靠表情包表达
  if (input.behavior === 'RETRACT') probability += 0.05;
  if (input.behavior === 'COLD') probability -= 0.04;
  if (input.state.M_Dopamine > 0.78) probability += 0.06;
  if (input.state.M_Oxytocin > 0.72) probability += 0.05;
  if (input.state.M_Cortisol > 0.72) probability -= 0.08;
  if (input.replyText.length > 90) probability -= 0.05;
  if (
    input.currentActivity === 'working' ||
    input.currentActivity === 'commuting'
  ) {
    probability -= 0.08;
  }

  return clamp(probability, 0, 0.75);
}

function resolveAmbientImageProbability(input: {
  behavior: ChatBehaviorMode;
  currentActivity?: string | null;
  replyText: string;
  state: NpcStateVector;
  energy: number;
  shareDrive: number;
  sceneAffinity: number;
}) {
  if (
    input.currentActivity === 'working' ||
    input.currentActivity === 'commuting' ||
    input.currentActivity === 'sleeping'
  ) {
    return 0;
  }
  if (input.replyText.length < 6 || input.replyText.length > 120) {
    return 0;
  }
  if (input.state.M_Trust < 0.55 || input.state.M_Cortisol > 0.68) {
    return 0;
  }

  let probability =
    input.shareDrive * 0.6 +
    clamp(input.energy, 0, 1) * 0.2 +
    input.sceneAffinity;

  if (input.behavior === 'VULNERABLE') probability += 0.08;
  if (input.behavior === 'BURST') probability += 0.05;
  if (input.behavior === 'COLD') probability -= 0.08;

  return clamp(probability, 0, 0.8);
}

function resolveAmbientSceneAffinity(input: {
  now?: Date;
  scene?: SceneKey | null;
  currentActivity?: string | null;
}) {
  let affinity = input.scene === 'chat' ? 0.04 : 0;
  const hour = (input.now ?? new Date()).getHours();

  if (hour >= 22 || hour < 5) {
    affinity += 0.15;
  } else if (hour >= 12 && hour < 15) {
    affinity += 0.05;
  }

  if (
    input.currentActivity === 'relaxing' ||
    input.currentActivity === 'eating'
  ) {
    affinity += 0.04;
  }

  return clamp(affinity, 0, 0.22);
}

function deriveAmbientScene(input: {
  now?: Date;
  currentActivity?: string | null;
  dailyMood?: string;
  tone: SemanticTone;
  shareDrive: number;
}) {
  if (input.currentActivity === 'eating') {
    return '深夜小店或家里餐桌的一角，温暖灯光';
  }

  const hour = (input.now ?? new Date()).getHours();
  if (hour >= 22 || hour < 5 || input.tone === 'comfort') {
    return input.tone === 'withdraw'
      ? '深夜房间、路灯和安静街景之间的生活切片'
      : '夜晚卧室角落、床头灯和克制的亲密感';
  }
  if (hour >= 12 && hour < 15 && input.shareDrive > 0.6) {
    return '午后自然光下的桌面、窗边和松弛生活感';
  }
  if (input.currentActivity === 'relaxing' || input.tone === 'share') {
    return '日常生活里的桌边、窗边或沙发角落，带一点随手分享感';
  }
  if (input.dailyMood?.includes('累')) {
    return '有点疲惫但还想分享的小角落和柔和灯光';
  }

  return '日常生活中的一个小角落，像刚刚想到你就发来的分享';
}

function splitShortBurstChunk(text: string) {
  const trimmed = text.trim();
  if (!trimmed) {
    return [];
  }
  if ([...trimmed].length <= 15) {
    return [trimmed];
  }

  const commaParts = trimmed
    .split(/(?<=[，,、])/u)
    .map((part) => part.trim())
    .filter(Boolean);
  if (commaParts.length > 1) {
    return commaParts.flatMap((part) => splitFixedLength(part));
  }

  return splitFixedLength(trimmed);
}

function splitFixedLength(text: string, maxLength = 15) {
  const chars = [...text.trim()];
  const result: string[] = [];
  for (let index = 0; index < chars.length; index += maxLength) {
    const chunk = chars
      .slice(index, index + maxLength)
      .join('')
      .trim();
    if (chunk) {
      result.push(chunk);
    }
  }
  return result;
}

function mergeDeliveryChunks(
  parts: string[],
  maxChunks: number,
  maxChunkLength: number,
) {
  const merged: string[] = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }

    const previous = merged.at(-1);
    if (
      previous &&
      [...previous].length + [...trimmed].length <= maxChunkLength &&
      merged.length < maxChunks
    ) {
      merged[merged.length - 1] = `${previous}${trimmed}`;
      continue;
    }

    merged.push(trimmed);
  }

  if (merged.length <= maxChunks) {
    return merged;
  }

  return [
    ...merged.slice(0, maxChunks - 1),
    merged.slice(maxChunks - 1).join(' '),
  ];
}

function resolveBuiltinStickerDescriptor(input: {
  behavior: ChatBehaviorMode;
  mood?: ChatMoodTag;
  replyText: string;
  currentActivity?: string | null;
}) {
  const semanticSignal = deriveSemanticSignal({
    behavior: input.behavior,
    currentActivity: input.currentActivity,
    energy: 0.58,
    state: normalizeNpcStateVector(undefined),
  });
  if (
    input.currentActivity === 'working' ||
    input.currentActivity === 'commuting'
  ) {
    if (input.mood === 'busy' || semanticSignal.tone === 'stall') {
      return { packId: 'yinjie-office', stickerId: 'later' };
    }
    return { packId: 'yinjie-office', stickerId: 'review' };
  }
  if (input.mood === 'grateful') {
    return { packId: 'yinjie-bubble', stickerId: 'thanks' };
  }
  if (input.mood === 'tired') {
    return { packId: 'yinjie-bubble', stickerId: 'goodnight' };
  }
  if (input.mood === 'comfort' || input.mood === 'warm') {
    return { packId: 'yinjie-mochi', stickerId: 'hug' };
  }
  if (input.mood === 'annoyed') {
    return { packId: 'yinjie-mochi', stickerId: 'angry' };
  }
  if (input.mood === 'awkward') {
    return { packId: 'yinjie-bubble', stickerId: 'thinking' };
  }
  if (input.mood === 'anxious' || input.behavior === 'RETRACT') {
    return { packId: 'yinjie-status', stickerId: 'broken' };
  }
  if (input.mood === 'playful') {
    return { packId: 'yinjie-bubble', stickerId: 'laugh' };
  }
  if (input.behavior === 'COLD') {
    return { packId: 'yinjie-status', stickerId: 'daze' };
  }

  return { packId: 'yinjie-status', stickerId: 'happy' };
}

function buildStickerKeywords(
  mood: ChatMoodTag | undefined,
  replyText: string,
) {
  const moodKeywords =
    mood === 'grateful'
      ? ['谢谢', '感谢', '辛苦']
      : mood === 'tired'
        ? ['晚安', '睡', '困', '休息']
        : mood === 'comfort'
          ? ['抱抱', '安慰', '贴贴']
          : mood === 'warm'
            ? ['抱抱', '开心', '贴贴', '好']
            : mood === 'annoyed'
              ? ['无语', '生气', '裂开', '离谱']
              : mood === 'awkward'
                ? ['等等', '思考', '算了']
                : mood === 'anxious'
                  ? ['呜呜', '委屈', '破防', '裂开']
                  : mood === 'busy'
                    ? ['稍等', '在忙', '晚点', '马上']
                    : mood === 'playful'
                      ? ['笑', '哈哈', '开心', '乐']
                      : ['开心', '收到', '好'];

  const minimalFallbackKeywords = /谢谢|辛苦/u.test(replyText)
    ? ['谢谢', '感谢']
    : /晚安|休息/u.test(replyText)
      ? ['晚安', '睡']
      : /发错了|算了/u.test(replyText)
        ? ['等等', '思考']
        : [];

  return [...moodKeywords, ...minimalFallbackKeywords];
}

function deriveSemanticSignal(input: {
  behavior: ChatBehaviorMode;
  currentActivity?: string | null;
  deliveryCue?: StructuredDeliveryCue;
  energy: number;
  state: NpcStateVector;
  stateDelta?: NpcStateDelta;
}) {
  const stateDelta = input.stateDelta ?? {};
  const warmth = clamp(
    input.state.M_Trust * 0.45 +
      input.state.M_Oxytocin * 0.35 +
      input.state.M_Availability * 0.2,
    0,
    1,
  );
  const shareDrive = clamp(
    (input.deliveryCue?.visualShareIntent ?? 0) * 0.75 +
      input.state.M_Dopamine * 0.12 +
      input.state.M_Trust * 0.08 +
      input.state.M_Oxytocin * 0.05,
    0,
    1,
  );
  const volatility = clamp(
    input.state.M_Cortisol * 0.55 +
      input.state.M_FearOfLoss * 0.2 +
      Math.max(0, stateDelta.M_Cortisol ?? 0) * 0.25,
    0,
    1,
  );
  const reserve = clamp(
    (1 - input.state.M_Availability) * 0.4 +
      (input.currentActivity === 'working' ||
      input.currentActivity === 'commuting'
        ? 0.25
        : 0) +
      (input.behavior === 'COLD' ? 0.15 : 0) +
      (input.behavior === 'IGNORE' ? 0.25 : 0),
    0,
    1,
  );

  let tone: SemanticTone;
  if (input.deliveryCue?.socialIntent) {
    tone = input.deliveryCue.socialIntent;
  } else if (
    input.currentActivity === 'working' ||
    input.currentActivity === 'commuting' ||
    reserve > 0.62
  ) {
    tone = 'stall';
  } else if (
    input.behavior === 'RETRACT' ||
    (reserve > 0.48 && volatility > 0.56)
  ) {
    tone = 'withdraw';
  } else if (
    input.behavior === 'VULNERABLE' ||
    (warmth > 0.7 && input.energy < 0.62)
  ) {
    tone = 'comfort';
  } else if (
    input.behavior === 'BURST' ||
    (shareDrive > 0.7 && input.energy > 0.45)
  ) {
    tone = 'share';
  } else if (volatility > 0.72 && warmth < 0.52) {
    tone = 'vent';
  } else {
    tone = 'engage';
  }

  return {
    tone,
    affectTone: input.deliveryCue?.affectTone,
    warmth,
    shareDrive,
    volatility,
    reserve,
  };
}

function mapAffectToneToMood(affectTone: StructuredAffectTone): ChatMoodTag {
  switch (affectTone) {
    case 'playful':
      return 'playful';
    case 'warm':
      return 'warm';
    case 'comfort':
      return 'comfort';
    case 'tired':
      return 'tired';
    case 'awkward':
      return 'awkward';
    case 'anxious':
      return 'anxious';
    case 'grateful':
      return 'grateful';
    case 'annoyed':
      return 'annoyed';
    case 'busy':
      return 'busy';
    case 'happy':
    default:
      return 'happy';
  }
}

function randomInt(min: number, max: number, rng: RandomSource) {
  return Math.round(min + (max - min) * rng());
}

function clamp(value: number, min: number, max: number) {
  return Math.round(Math.min(Math.max(value, min), max) * 1000) / 1000;
}

function defaultSleep(durationMs: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, Math.max(0, Math.round(durationMs)));
  });
}
