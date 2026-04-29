import type {
  ChatBehaviorMode,
  GenerateReplyResult,
  PersonalityProfile,
} from '../ai/ai.types';
import { sanitizeAiText } from '../ai/ai-text-sanitizer';
import { extractStructuredReplyTextMessages } from '../ai/npc-state-vector';
import type { CharacterEntity } from '../characters/character.entity';
import {
  planChatReplyDelivery,
  type ChatReplyDeliveryPlan,
  type ChatOrchestrationContext,
  type CharacterOrchestrationTraits,
} from '../chat/chat-orchestration';
import { buildDailyStateFromEntityColumns } from '../characters/character-runtime-state';

export function normalizeStructuredProactiveMessages(input: {
  result: GenerateReplyResult;
  maxMessages?: number;
}) {
  const limit = Math.max(1, input.maxMessages ?? 3);
  const structuredPlan = input.result.structuredPlan;
  if (structuredPlan?.behavior === 'IGNORE') {
    return [];
  }

  const rawMessages =
    structuredPlan
      ? extractStructuredReplyTextMessages(structuredPlan)
      : [];

  const fallbackMessages =
    rawMessages.length > 0
      ? rawMessages
      : [input.result.text];

  return fallbackMessages
    .map((message) => sanitizeAiText(message).trim())
    .filter(Boolean)
    .filter((message) => !isSilentPlaceholderMessage(message))
    .slice(0, limit);
}

export function resolveStructuredProactiveBehavior(input: {
  result: GenerateReplyResult;
  messages: string[];
}): ChatBehaviorMode {
  const structuredBehavior = input.result.structuredPlan?.behavior;
  if (structuredBehavior === 'IGNORE') {
    return 'IGNORE';
  }
  if (input.messages.length === 0) {
    return 'IGNORE';
  }
  if (
    structuredBehavior &&
    structuredBehavior !== 'SILENT' &&
    structuredBehavior !== 'ESSAY'
  ) {
    return structuredBehavior;
  }

  return input.messages.length > 1 ? 'BURST' : 'NORMAL';
}

export function buildStructuredProactiveDeliveryPlan(input: {
  character: CharacterEntity;
  profile: PersonalityProfile;
  result: GenerateReplyResult;
  messages: string[];
}) {
  const behavior = resolveStructuredProactiveBehavior({
    result: input.result,
    messages: input.messages,
  });
  const context: ChatOrchestrationContext = {
    behavior,
    stateVector:
      input.character.profile?.stateVector ?? input.profile.stateVector,
    stateDelta: input.result.structuredPlan?.stateDelta,
    deliveryCue: input.result.structuredPlan?.deliveryCue,
    dailyState: buildDailyStateFromEntityColumns(input.character) ?? undefined,
    scene: 'chat',
    currentActivity: input.character.currentActivity,
    replyText: input.messages.join(' '),
    hasExplicitRichReply: true,
    now: new Date(),
  };
  const traits: CharacterOrchestrationTraits = {
    name: input.profile.name,
    emojiUsage: input.profile.traits?.emojiUsage,
    responseLength: input.profile.traits?.responseLength,
    chatHabits:
      input.character.profile?.expressionPersonality?.chatHabits ??
      input.profile.expressionPersonality?.chatHabits,
    vulnerabilityTriggers:
      input.character.profile?.expressionPersonality?.vulnerabilityTriggers ??
      input.profile.expressionPersonality?.vulnerabilityTriggers,
  };
  return planChatReplyDelivery({
    context,
    traits,
  });
}

function isSilentPlaceholderMessage(message: string) {
  return /^[.…·~～\s]+$/u.test(message);
}

export type StructuredProactiveDeliveryPlan = ChatReplyDeliveryPlan;
