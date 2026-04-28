import type { ChatTurnSemantics } from '../ai/ai.types';
import type { MessageAttachment } from './chat.types';

export type AssistantReplyTargetMessage = {
  type:
    | 'text'
    | 'sticker'
    | 'image'
    | 'file'
    | 'voice'
    | 'contact_card'
    | 'location_card'
    | 'note_card';
  text: string;
  attachment?: MessageAttachment;
};

export type AssistantReplyModalitiesPlan = {
  includeVoice: boolean;
  imagePrompt?: string;
  promptSections: string[];
};

export type AssistantReplyGuidance = {
  promptSections: string[];
  replyFormatting?: {
    maxTextMessages?: number;
    maxChunkLength?: number;
  };
};

type AssistantReplyCapabilityProfile = {
  supportsSpeechSynthesis?: boolean;
  supportsImageGeneration?: boolean;
};

const CHAT_REPLY_PREFIX_PATTERN = /^\[\[chat_reply:[^\]]+\]\]\n?/;
const INLINE_MENTION_PATTERN = /(^|\s)@[\p{L}\p{N}_-]{1,40}/gu;
const TERMINAL_PUNCTUATION_PATTERN = /[。！？!?]$/u;
const LEADING_IMAGE_STAGE_DIRECTION_PATTERN =
  /^(?:[（(][^()（）\n]{0,120}(?:发|来|甩|递|补|给).{0,24}(?:图|图片|照片|自拍|近照|侧脸)[^()（）\n]{0,120}[)）]\s*)+/u;
const LEADING_IMAGE_ACTION_PATTERN =
  /^(?:(?:\*{1,2}|【)?(?:发|来|甩|递|补|给).{0,24}(?:图|图片|照片|自拍|近照)(?:给你|过去|来了)?(?:\*{1,2}|】)?[\s：:，,。]*)+/u;

export function shouldCreateVoiceReplyFromAttachment(
  input: AssistantReplyTargetMessage,
) {
  if (input.type === 'voice') {
    return true;
  }

  return (
    input.type === 'file' &&
    input.attachment?.kind === 'file' &&
    /^(audio|video)\//i.test(input.attachment.mimeType)
  );
}

export function createAssistantReplyModalitiesPlan(input: {
  message: AssistantReplyTargetMessage;
  semantics: ChatTurnSemantics;
  capabilities: AssistantReplyCapabilityProfile;
}): AssistantReplyModalitiesPlan {
  const includeVoice =
    (input.semantics.wantsVoiceReply ||
      shouldCreateVoiceReplyFromAttachment(input.message)) &&
    input.capabilities.supportsSpeechSynthesis === true;
  const imagePrompt =
    input.semantics.wantsGeneratedImage &&
    input.capabilities.supportsImageGeneration === true
      ? input.semantics.generatedImagePrompt?.trim() || undefined
      : undefined;

  const plan: AssistantReplyModalitiesPlan = {
    includeVoice,
    imagePrompt,
    promptSections: [],
  };
  plan.promptSections = buildReplyModalityPromptSections(plan);
  return plan;
}

export function buildTurnReplyGuidance(input: {
  attachment?: MessageAttachment;
  semantics: ChatTurnSemantics;
}): AssistantReplyGuidance {
  const promptSections: string[] = [];
  const replyFormatting = resolveReplyFormatting(input);

  if (
    input.semantics.socialMode === 'social' &&
    input.semantics.preferredReplyDepth === 'brief'
  ) {
    promptSections.push(
      [
        '<turn_semantics_reply_rules>',
        '这轮更像微信里的轻接话、接梗、甩一句、顺手分享或情绪接球。',
        '优先像真实聊天气泡一样短、轻、自然，不要自动展开成长篇说明文。',
        '除非用户明确在要分析、判断或执行结果，否则先按社交回复理解。',
        '</turn_semantics_reply_rules>',
      ].join('\n'),
    );
  }

  if (!input.attachment || input.attachment.kind !== 'image') {
    return {
      promptSections,
      replyFormatting,
    };
  }

  const treatAsUser = input.semantics.treatImageAsUserRepresentation;
  const sharedRules = [
    '用户这轮发来的是图片消息。',
    '优先直接看图本身，不要机械复述文件名、尺寸、分辨率或“我收到一张图”。',
    treatAsUser
      ? '用户已经明确把图和自己绑定，可以按“这是用户本人/自拍/本人参考图”来接，但依然要像聊天，不要像审图报告。'
      : '除非用户明确把图和自己绑定，否则不要默认把图中人物当成用户本人。',
  ];

  if (input.semantics.attachmentIntent === 'casual_share') {
    promptSections.push(
      [
        '<image_attachment_reply_rules>',
        ...sharedRules,
        '这轮更像随手甩图、试探你反应、等你接梗，先回最显眼的感觉或顺手接一句。',
        '不要写成长篇审图报告。最多点 0 到 1 个最显眼的感觉，然后轻轻接一句或反问一句。',
        '</image_attachment_reply_rules>',
      ].join('\n'),
    );
    return {
      promptSections,
      replyFormatting: {
        maxTextMessages: Math.min(replyFormatting?.maxTextMessages ?? 2, 2),
        maxChunkLength: Math.min(replyFormatting?.maxChunkLength ?? 22, 22),
      },
    };
  }

  if (
    input.semantics.attachmentIntent === 'style_reference' ||
    input.semantics.attachmentIntent === 'generation_reference'
  ) {
    promptSections.push(
      [
        '<image_attachment_reply_rules>',
        ...sharedRules,
        '这轮里的图片更像风格参考、梗图参考或出图参考，不是身份判断题。',
        '优先接住风格、氛围、想要的感觉，不要把讨论重心放在“这是不是用户本人”。',
        '</image_attachment_reply_rules>',
      ].join('\n'),
    );
    return {
      promptSections,
      replyFormatting,
    };
  }

  if (input.semantics.attachmentIntent === 'selfie_feedback') {
    promptSections.push(
      [
        '<image_attachment_reply_rules>',
        ...sharedRules,
        '这轮更像用户在问自己/自拍/像不像本人/给不给评价。',
        '可以回应整体感觉、气质、像不像、合不合适，但保持聊天口吻，别变成逐项审美点评表。',
        '</image_attachment_reply_rules>',
      ].join('\n'),
    );
    return {
      promptSections,
      replyFormatting,
    };
  }

  if (input.semantics.attachmentIntent === 'explicit_analysis') {
    promptSections.push(
      [
        '<image_attachment_reply_rules>',
        ...sharedRules,
        '用户确实在让你看图、判断、描述或分析，但还是要保持聊天口吻，不要像机器视觉报告。',
        '</image_attachment_reply_rules>',
      ].join('\n'),
    );
    return {
      promptSections,
      replyFormatting,
    };
  }

  promptSections.push(
    [
      '<image_attachment_reply_rules>',
      ...sharedRules,
      '</image_attachment_reply_rules>',
    ].join('\n'),
  );
  return {
    promptSections,
    replyFormatting,
  };
}

export function buildReplyModalityPromptSections(
  plan: AssistantReplyModalitiesPlan,
) {
  const sections: string[] = [];

  if (plan.includeVoice) {
    sections.push(
      '<reply_voice_mode>\n如果用户希望你用语音回复，系统会把你本轮文字内容自动转成语音播报。你的文字回复应更像自然口语，不要提到技术流程，也不要说“我现在发语音给你”。\n</reply_voice_mode>',
    );
  }

  if (plan.imagePrompt) {
    sections.push(
      '<reply_image_mode>\n如果用户希望你直接画图或发图，系统会根据用户请求生成一张图片附在你这轮回复里。你的文字回复应简短自然，可作为配文或交付说明；不要说自己无法生成图片，不要暴露底层流程，也不要输出 Markdown 图片语法、attachment 占位或文件链接占位。\n</reply_image_mode>',
    );
  }

  return sections;
}

export function normalizeAssistantReplyTextForModalities(
  text: string,
  plan: AssistantReplyModalitiesPlan,
) {
  const normalized = text.trim();
  if (!plan.imagePrompt) {
    return normalized;
  }

  const stripped = normalized
    .replace(LEADING_IMAGE_STAGE_DIRECTION_PATTERN, '')
    .replace(LEADING_IMAGE_ACTION_PATTERN, '')
    .replace(/!\[[^\]]*]\([^)]+\)/g, ' ')
    .replace(/attachment:[^) \n]+/gi, ' ')
    .trim();

  return stripped || '给你发过去了。';
}

export function resolveAssistantReplyText(input: {
  text: string;
  promptText: string;
  plan: AssistantReplyModalitiesPlan;
  fallbackText?: string;
}) {
  const rawText = input.text.trim() === '（无回复）' ? '' : input.text;
  const normalized = normalizeAssistantReplyTextForModalities(
    rawText,
    input.plan,
  );
  if (normalized && normalized !== '（无回复）') {
    return normalized;
  }

  if (input.plan.imagePrompt) {
    return '给你发过去了。';
  }

  const promptFallback = extractPromptReplyFallback(
    input.promptText,
    input.plan,
  );
  if (promptFallback) {
    return promptFallback;
  }

  const explicitFallback = input.fallbackText?.trim();
  if (explicitFallback) {
    return explicitFallback;
  }

  return input.plan.includeVoice ? '我在。' : '收到。';
}

function extractPromptReplyFallback(
  promptText: string,
  plan: AssistantReplyModalitiesPlan,
) {
  const cleanedPrompt = promptText
    .replace(CHAT_REPLY_PREFIX_PATTERN, '')
    .replace(INLINE_MENTION_PATTERN, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanedPrompt) {
    return '';
  }

  const colonTail = cleanedPrompt
    .split(/[：:]/)
    .map((part) => part.trim())
    .filter(Boolean)
    .at(-1);
  if (
    plan.includeVoice &&
    colonTail &&
    colonTail !== cleanedPrompt &&
    colonTail.length <= 120
  ) {
    return ensureReplySentence(colonTail);
  }

  const withoutLead = cleanedPrompt
    .replace(/^(请|麻烦)?\s*(帮我|给我)?\s*/i, '')
    .replace(
      /(用语音回复我|语音回复我|语音回答我|语音回复|语音回答|发语音给我|发语音|用语音|说给我听|念给我听|读给我听|播报给我听)/i,
      '',
    )
    .replace(/^(回复我|回答我|跟我说|告诉我)\s*/i, '')
    .trim();
  if (
    plan.includeVoice &&
    withoutLead &&
    withoutLead.length <= 120 &&
    !/语音|回复|回答|发图|图片|插画|配图|海报|壁纸/i.test(withoutLead)
  ) {
    return ensureReplySentence(withoutLead);
  }

  return '';
}

function ensureReplySentence(text: string) {
  const trimmed = text.trim();
  if (!trimmed) {
    return '';
  }

  return TERMINAL_PUNCTUATION_PATTERN.test(trimmed) ? trimmed : `${trimmed}。`;
}

export function buildAssistantSpeechInstructions(characterName: string) {
  const normalizedName = characterName.trim() || '助手';
  return `请用自然、温和、清晰的口语表达，以 ${normalizedName} 的身份朗读，不要加入舞台说明。`;
}

function resolveReplyFormatting(input: {
  attachment?: MessageAttachment;
  semantics: ChatTurnSemantics;
}): AssistantReplyGuidance['replyFormatting'] {
  if (
    input.semantics.socialMode === 'task' &&
    input.semantics.preferredReplyDepth === 'detailed'
  ) {
    return undefined;
  }

  if (
    input.semantics.socialMode === 'social' &&
    input.semantics.preferredReplyDepth === 'brief'
  ) {
    return {
      maxTextMessages: input.attachment?.kind === 'image' ? 2 : 3,
      maxChunkLength: input.attachment?.kind === 'image' ? 24 : 28,
    };
  }

  if (
    input.semantics.socialMode === 'mixed' &&
    input.semantics.preferredReplyDepth === 'brief'
  ) {
    return {
      maxTextMessages: 2,
      maxChunkLength: 30,
    };
  }

  return undefined;
}
