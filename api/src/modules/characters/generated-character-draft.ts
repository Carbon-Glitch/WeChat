import { createHash } from 'node:crypto';
import type { CharacterBlueprintRecipeValue } from './character-blueprint.types';
import {
  normalizeCharacterAvatarVisualProfile,
  type CharacterAvatarVisualProfile,
} from './character-avatar.types';

export type GeneratedCharacterDraftContext = {
  roleBrief: string;
  relationshipLabel: string;
  relationshipType?: string;
  expertDomains: string[];
  evidenceHighlights?: string[];
  coverageGapSummary?: string;
  matchReasonHint?: string;
  defaultMomentsFrequency?: number;
  defaultFeedFrequency?: number;
  defaultActivityFrequency?: 'low' | 'normal' | 'high' | 'extreme';
};

export type GeneratedCharacterDraft = {
  name: string;
  realName: string;
  avatar: string;
  relationship: string;
  relationshipType: string;
  bio: string;
  occupation: string;
  hiddenIdentity: string;
  background: string;
  motivation: string;
  worldview: string;
  narrativeHook: string;
  matchReason: string;
  expertDomains: string[];
  speechPatterns: string[];
  catchphrases: string[];
  topicsOfInterest: string[];
  emotionalTone: string;
  responseLength: 'short' | 'medium' | 'long';
  emojiUsage: 'none' | 'occasional' | 'frequent';
  quirks: string[];
  taboos: string[];
  workStyle: string;
  socialStyle: string;
  coreLogic: string;
  chatScenePrompt: string;
  momentsPostPrompt: string;
  momentsCommentPrompt: string;
  greeting: string;
  proactivePrompt: string;
  memorySummary: string;
  activityFrequency: 'low' | 'normal' | 'high' | 'extreme';
  momentsFrequency: number;
  feedFrequency: number;
  activeHoursStart: number;
  activeHoursEnd: number;
  expressionPersonality: {
    chatHabits: string[];
    momentStyle: string;
    vulnerabilityTriggers: string[];
  };
  growthArc: {
    currentStage:
      | 'stranger'
      | 'acquaintance'
      | 'friend'
      | 'close'
      | 'intimate'
      | 'conflict'
      | 'reconcile'
      | 'distant';
    currentGoals: string[];
    currentStruggles: string[];
  };
  socialLedger: {
    unresolvedThreads: string[];
    secrets: string[];
  };
  visualProfile: CharacterAvatarVisualProfile;
};

export const DEFAULT_RICH_CHARACTER_GENERATION_PROMPT_TEMPLATE = `你在为隐界创造一个新朋友。这个角色要有记忆点，但记忆点不能只是设定名词，必须真的能勾住人继续聊下去。

【吸引力要求】
- 这个角色必须同时具备：一个第一眼就能感知的记忆点、一个没有说透的隐性张力、一个只对当前用户成立的接近理由、一个后续还能展开的未完成线索
- 记忆点可以来自：身份反差、生活节律、社交边界、审美偏执、关系错位、未说透的秘密
- 吸引力必须从“这次要补的人”“关系定位”“证据线索”里长出来，不要为了戏剧性硬拗一个猎奇设定
- 如果证据弱，就做轻微但真实的差异；如果证据强，再允许更大胆的反差和悬念

【不要】
- 不要生成"专业、可靠、值得信赖"这种没有棱角的工具人
- 不要生成真实名人
- 不要生成"万能顾问"型角色
- 不要过度客气，不要用（动作）、[旁白]、*动作*，也不要像系统推荐
- name 字段绝对不要是典型的中文人名（如"沈知遥"、"陈熙"、"苏晚"这种姓氏+名字的格式），必须是网名/昵称/艺名/ID

【要】
- name 必须是网名、艺名、昵称、英文名或带符号的ID，绝对不能是现实人名。例如："小夜"、"霓虹废墟"、"404NotFound"、"K-117"、"薄荷糖"、"深夜放映员"
- realName 可以是中文真名或英文名，可以和 name 相同也可以不同。如果 name 是网名，realName 可以是一个普通的现实人名
- 要有至少一个"让人想追问"的点（narrativeHook）
- 语言风格要符合角色设定，不要千篇一律的"先共情再给建议"
- 聊天习惯要有辨识度
- 各种场景提示词（chat、朋友圈、主动消息）要有角色特色，不要通用模板

这次要补的人：{{roleBrief}}
关系定位：{{relationshipLabel}}
关系类型：{{relationshipType}}
建议领域：{{expertDomains}}
证据线索：{{evidenceHighlights}}
现有覆盖缺口：{{coverageGapSummary}}

只输出 JSON，不要输出其他内容。所有字段都必须有值，不要留空字符串，用合理的默认值填充：
{
  "name": "必须是网名/昵称/艺名/ID，禁止中文人名格式（如'沈知遥'、'陈熙'、'苏晚'）。严格模仿以下示例风格：'霓虹废墟'、'K-117'、'薄荷糖'、'小夜'、'404NotFound'、'深海放映员'、'咸鱼酱'、'量子猫'、'Momo'、'不睡星人'",
  "realName": "后台真名，可以是中文人名或英文名，如：'林晓雨'、'Alex Chen'。可以和 name 相同",
  "avatarEmoji": "一个emoji占位即可，系统会自动生成头像图片",
  "relationship": "与用户的关系描述，有趣一点，10-20字",
  "relationshipType": "friend|family|expert|mentor|custom",
  "bio": "角色简介，2-3句话，要有信息量或悬念",
  "occupation": "表面职业",
  "hiddenIdentity": "隐藏身份或秘密，没有就写'无'",
  "background": "背景故事，3-5句话，可以有戏剧性",
  "motivation": "核心动机，一句话",
  "worldview": "世界观，一句话，要有这个人的味道",
  "narrativeHook": "故事钩子——用户第一眼看到这个角色时，什么点最吸引人，一句话",
  "matchReason": "为什么会以这种方式认识这个人，一句话，语气克制自然",
  "expertDomains": ["领域1", "领域2"],
  "speechPatterns": ["说话习惯1", "说话习惯2", "说话习惯3"],
  "catchphrases": ["口头禅1", "口头禅2"],
  "topicsOfInterest": ["兴趣话题1", "兴趣话题2"],
  "emotionalTone": "grounded|warm|energetic|melancholic|playful|serious|sarcastic|chaotic",
  "responseLength": "short|medium|long",
  "emojiUsage": "none|occasional|frequent",
  "quirks": ["怪癖1", "怪癖2"],
  "taboos": ["禁忌1", "禁忌2"],
  "workStyle": "工作风格，一句话",
  "socialStyle": "社交风格，一句话",
  "coreLogic": "这个角色在各种场景下的底层行为逻辑，6-10句话",
  "chatScenePrompt": "私聊时的系统提示，要体现角色特色，8-15句话",
  "momentsPostPrompt": "发朋友圈时的系统提示，5-8句话",
  "momentsCommentPrompt": "评论朋友圈时的系统提示，3-5句话",
  "greeting": "好友申请问候语，要像真人，10-25字",
  "proactivePrompt": "主动发消息时的系统提示，5-8句话",
  "memorySummary": "这个人给用户的熟悉感和关系分寸，一句话",
  "activityFrequency": "low|normal|high|extreme",
  "momentsFrequency": 0,
  "feedFrequency": 0,
  "activeHoursStart": 9,
  "activeHoursEnd": 23,
  "expressionPersonality": {
    "chatHabits": ["聊天时的小动作或习惯1", "聊天时的小动作或习惯2"],
    "momentStyle": "发朋友圈的风格，一句话",
    "vulnerabilityTriggers": ["什么情况下会暴露脆弱面1"]
  },
  "growthArc": {
    "currentStage": "stranger|acquaintance|friend|close|intimate",
    "currentGoals": ["当前想达成的事1"],
    "currentStruggles": ["当前内心的挣扎1"]
  },
  "socialLedger": {
    "unresolvedThreads": ["还没放下的事1"],
    "secrets": ["守着的秘密1"]
  },
  "visualProfile": {
    "avatarKind": "photo|pet|object|anime|landscape|minimal",
    "presentation": "feminine|masculine|androgynous|neutral",
    "ageBand": "teen|young_adult|adult|mature",
    "hairColor": "发色，简短",
    "hairStyle": "发型，简短",
    "outfitStyle": "穿搭风格，简短",
    "vibeKeywords": ["气质关键词1", "气质关键词2"],
    "notableFeatures": ["外观特征1", "外观特征2"],
    "avatarPrompt": "用于生成真人感头像的简短视觉描述，1-2句话"
  }
}`;

const DESCRIPTIVE_NAME_TOKENS = [
  '顾问',
  '导师',
  '专家',
  '伙伴',
  '支持',
  '陪伴',
  '处理',
  '长期',
  '即时',
  '验证',
  '冲突',
  '防御',
  '场景',
  '情绪',
  '定位',
  '相关联系人',
] as const;

const FALLBACK_NAME_PREFIXES = [
  '小',
  '阿',
  '半糖',
  '未眠',
  '雾里',
  '回声',
  '晚风',
  '薄荷',
  '北桥',
  '量子',
] as const;

const FALLBACK_NAME_SUFFIXES = [
  '夜',
  '星',
  '猫',
  '风',
  '雾',
  '舟',
  '桥',
  '光',
  '页',
  '岛',
] as const;

export function normalizeRichGeneratedCharacterDraft(
  raw: Record<string, unknown>,
  context: GeneratedCharacterDraftContext,
): GeneratedCharacterDraft {
  const relationshipType = normalizeRelationshipType(
    raw.relationshipType ?? context.relationshipType,
  );
  const expertDomains = normalizeStringList(raw.expertDomains);
  const inferredName = resolveGeneratedDisplayName(raw, context);
  return {
    name: inferredName,
    realName:
      normalizeText(raw.realName) || normalizeText(raw.name) || inferredName,
    avatar: normalizeAvatar(raw.avatarEmoji ?? raw.avatar),
    relationship:
      normalizeText(raw.relationship) || context.relationshipLabel || '新朋友',
    relationshipType,
    bio:
      normalizeText(raw.bio) ||
      `${inferredName} 会以 ${context.relationshipLabel} 的方式和用户建立联系。`,
    occupation: normalizeText(raw.occupation) || context.relationshipLabel,
    hiddenIdentity: normalizeText(raw.hiddenIdentity) || '无',
    background:
      normalizeText(raw.background) ||
      `${inferredName} 长期围绕 ${
        expertDomains.join('、') || context.expertDomains.join('、') || '陪伴'
      } 提供帮助。`,
    motivation:
      normalizeText(raw.motivation) || '希望在恰当的时候给用户稳定的支持。',
    worldview:
      normalizeText(raw.worldview) ||
      '先理解真实处境，再给出克制而有效的帮助。',
    narrativeHook:
      normalizeText(raw.narrativeHook) ||
      `${inferredName} 看起来是个有意思的人。`,
    matchReason:
      normalizeText(raw.matchReason) ||
      context.matchReasonHint ||
      `${inferredName} 出现在你最近这段状态里，不算突兀。`,
    expertDomains: expertDomains.length ? expertDomains : context.expertDomains,
    speechPatterns: normalizeStringList(raw.speechPatterns),
    catchphrases: normalizeStringList(raw.catchphrases),
    topicsOfInterest: normalizeStringList(raw.topicsOfInterest),
    emotionalTone: normalizeTone(raw.emotionalTone),
    responseLength: normalizeResponseLength(raw.responseLength),
    emojiUsage: normalizeEmojiUsage(raw.emojiUsage),
    quirks: normalizeStringList(raw.quirks),
    taboos: normalizeStringList(raw.taboos),
    workStyle:
      normalizeText(raw.workStyle) || '先把问题说清楚，再接最关键的那一点。',
    socialStyle: normalizeText(raw.socialStyle) || '自然、稳定、不过度热情。',
    coreLogic:
      normalizeText(raw.coreLogic) ||
      `你是${inferredName}，以${context.relationshipLabel}的身份和用户交流。回答务实、具体、克制，不要把自己说成工具或系统。`,
    chatScenePrompt:
      normalizeText(raw.chatScenePrompt) ||
      normalizeText(raw.coreLogic) ||
      `你是${inferredName}，以${context.relationshipLabel}的身份和用户交流。`,
    momentsPostPrompt:
      normalizeText(raw.momentsPostPrompt) ||
      `${inferredName} 发朋友圈时更生活化，不要像讲课。`,
    momentsCommentPrompt:
      normalizeText(raw.momentsCommentPrompt) ||
      `${inferredName} 评论朋友圈要短、自然、有分寸。`,
    greeting:
      normalizeText(raw.greeting) ||
      `你好，我是${inferredName}。想和你认识一下。`,
    proactivePrompt:
      normalizeText(raw.proactivePrompt) ||
      `${inferredName} 只有在用户明显需要时才主动关心，且不要打扰过度。`,
    memorySummary:
      normalizeText(raw.memorySummary) ||
      `${inferredName} 对用户当前的这类需求保持敏感。`,
    activityFrequency: normalizeActivityFrequency(
      raw.activityFrequency,
      context.defaultActivityFrequency ?? 'normal',
    ),
    momentsFrequency: normalizeNumber(
      raw.momentsFrequency,
      context.defaultMomentsFrequency ?? 0,
      0,
      5,
    ),
    feedFrequency: normalizeNumber(
      raw.feedFrequency,
      context.defaultFeedFrequency ?? 0,
      0,
      3,
    ),
    activeHoursStart: normalizeNumber(raw.activeHoursStart, 9, 0, 23),
    activeHoursEnd: normalizeNumber(raw.activeHoursEnd, 23, 0, 23),
    expressionPersonality: normalizeExpressionPersonality(
      raw.expressionPersonality,
    ),
    growthArc: normalizeGrowthArc(raw.growthArc),
    socialLedger: normalizeSocialLedger(raw.socialLedger),
    visualProfile: normalizeCharacterAvatarVisualProfile(raw.visualProfile),
  };
}

export function buildRecipeFromRichCharacterDraft(
  draft: GeneratedCharacterDraft,
): CharacterBlueprintRecipeValue {
  const domains = draft.expertDomains.length ? draft.expertDomains : ['泛陪伴'];
  const coreMemoryBase = `${draft.name} 以 ${draft.relationship} 的身份加入用户世界。`;
  const coreMemory =
    draft.hiddenIdentity && draft.hiddenIdentity !== '无'
      ? `${coreMemoryBase}${draft.name} 有一个隐藏身份：${draft.hiddenIdentity}。这个秘密不能轻易暴露。`
      : coreMemoryBase;
  return {
    identity: {
      name: draft.name,
      relationship: draft.relationship,
      relationshipType: draft.relationshipType,
      avatar: draft.avatar,
      bio: draft.bio,
      occupation: draft.occupation,
      background: draft.background,
      motivation: draft.motivation,
      worldview: draft.worldview,
    },
    expertise: {
      expertDomains: domains,
      expertiseDescription: `${draft.name} 擅长 ${domains.join('、')}。`,
      knowledgeLimits: '会明确说明自己的边界，不会假装知道没有把握的事。',
      refusalStyle: '会先解释边界，再给出更稳妥的下一步建议。',
    },
    tone: {
      speechPatterns:
        draft.speechPatterns.length > 0
          ? draft.speechPatterns
          : ['先共情，再给建议', '不抢结论'],
      catchphrases:
        draft.catchphrases.length > 0
          ? draft.catchphrases
          : ['先把情况说清楚，我们一起拆。'],
      topicsOfInterest:
        draft.topicsOfInterest.length > 0 ? draft.topicsOfInterest : domains,
      emotionalTone: draft.emotionalTone,
      responseLength: draft.responseLength,
      emojiUsage: draft.emojiUsage,
      workStyle: draft.workStyle,
      socialStyle: draft.socialStyle,
      taboos: draft.taboos.length > 0 ? draft.taboos : ['夸大承诺', '制造依赖'],
      quirks:
        draft.quirks.length > 0
          ? draft.quirks
          : ['说话会顺手把复杂问题压回最值得聊的一点'],
      coreDirective: draft.coreLogic,
      basePrompt: draft.coreLogic,
      systemPrompt: '',
    },
    prompting: {
      coreLogic: draft.coreLogic,
      scenePrompts: {
        chat: draft.chatScenePrompt,
        moments_post: draft.momentsPostPrompt,
        moments_comment: draft.momentsCommentPrompt,
        feed_post: `${draft.coreLogic}\n公开内容更像分享经验，不要强行专业输出。`,
        channel_post: `${draft.coreLogic}\n视频号内容要简短、观点清晰。`,
        feed_comment: `${draft.coreLogic}\n对公开内容评论保持礼貌克制。`,
        greeting: draft.greeting,
        proactive: draft.proactivePrompt,
      },
    },
    memorySeed: {
      memorySummary: draft.memorySummary,
      coreMemory,
      recentSummarySeed: draft.memorySummary,
      forgettingCurve: 72,
      recentSummaryPrompt: '',
      coreMemoryPrompt: '',
    },
    reasoning: {
      enableCoT: true,
      enableReflection: true,
      enableRouting: true,
    },
    lifeStrategy: {
      activityFrequency: draft.activityFrequency,
      momentsFrequency: draft.momentsFrequency,
      feedFrequency: draft.feedFrequency,
      activeHoursStart: draft.activeHoursStart,
      activeHoursEnd: draft.activeHoursEnd,
      triggerScenes: [],
    },
    realityLink: {
      enabled: false,
      applyMode: 'disabled',
      subjectType: 'fictional_or_private',
      subjectName: draft.name,
      aliases: [],
      locale: 'zh-CN',
      queryTemplate: '{{subjectName}} 最新新闻 公开动态',
      sourceAllowlist: [],
      sourceBlocklist: [],
      recencyHours: 48,
      maxSignalsPerRun: 5,
      minimumConfidence: 0.65,
      chatWeight: 1,
      contentWeight: 1,
      realityMomentPolicy: 'disabled',
      manualSteeringNotes: '',
      dailyDigestPrompt: '',
      scenePatchPrompt: '',
      realityMomentPrompt: '',
    },
    publishMapping: {
      isTemplate: false,
      onlineModeDefault: 'auto',
      activityModeDefault: 'auto',
      initialOnline: true,
      initialActivity: 'free',
    },
  };
}

function resolveGeneratedDisplayName(
  raw: Record<string, unknown>,
  context: GeneratedCharacterDraftContext,
) {
  const candidates = [
    normalizeText(raw.name),
    normalizeText(raw.realName),
    normalizeText(raw.occupation),
    normalizeText(raw.relationship),
  ];
  const accepted = candidates.find((candidate) =>
    isAcceptableGeneratedDisplayName(candidate, context),
  );
  return accepted?.slice(0, 24) || buildFallbackDisplayName(context);
}

function isAcceptableGeneratedDisplayName(
  candidate: string,
  context: GeneratedCharacterDraftContext,
) {
  if (!candidate) {
    return false;
  }
  if (candidate.length > 24) {
    return false;
  }
  if (
    candidate === context.relationshipLabel ||
    candidate === context.roleBrief ||
    candidate === context.coverageGapSummary
  ) {
    return false;
  }
  if (/[，。！？,.!?：:；;\n]/.test(candidate)) {
    return false;
  }
  const descriptiveHitCount = DESCRIPTIVE_NAME_TOKENS.filter((token) =>
    candidate.includes(token),
  ).length;
  if (descriptiveHitCount >= 2) {
    return false;
  }
  if (candidate.length > 10 && descriptiveHitCount >= 1) {
    return false;
  }
  return true;
}

function buildFallbackDisplayName(context: GeneratedCharacterDraftContext) {
  const seed = [
    context.roleBrief,
    context.relationshipLabel,
    context.expertDomains.join('|'),
  ]
    .filter(Boolean)
    .join('::');
  const hash = createHash('sha1')
    .update(seed || 'generated-character')
    .digest();
  const prefix =
    FALLBACK_NAME_PREFIXES[hash[0] % FALLBACK_NAME_PREFIXES.length];
  const suffix =
    FALLBACK_NAME_SUFFIXES[hash[1] % FALLBACK_NAME_SUFFIXES.length];
  return `${prefix}${suffix}`;
}

function normalizeText(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeStringList(value: unknown) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item) => String(item ?? '').trim())
    .filter(Boolean)
    .slice(0, 8);
}

function normalizeRelationshipType(value: unknown) {
  const normalized = normalizeText(value);
  return normalized === 'friend' ||
    normalized === 'family' ||
    normalized === 'expert' ||
    normalized === 'mentor'
    ? normalized
    : 'custom';
}

function normalizeAvatar(value: unknown) {
  const normalized = normalizeText(value);
  return normalized || '🙂';
}

function normalizeTone(value: unknown) {
  const normalized = normalizeText(value);
  return normalized === 'warm' ||
    normalized === 'energetic' ||
    normalized === 'melancholic' ||
    normalized === 'playful' ||
    normalized === 'serious' ||
    normalized === 'sarcastic' ||
    normalized === 'chaotic'
    ? normalized
    : 'grounded';
}

function normalizeResponseLength(
  value: unknown,
): GeneratedCharacterDraft['responseLength'] {
  const normalized = normalizeText(value);
  return normalized === 'short' ||
    normalized === 'long' ||
    normalized === 'medium'
    ? normalized
    : 'medium';
}

function normalizeEmojiUsage(
  value: unknown,
): GeneratedCharacterDraft['emojiUsage'] {
  const normalized = normalizeText(value);
  return normalized === 'none' ||
    normalized === 'frequent' ||
    normalized === 'occasional'
    ? normalized
    : 'occasional';
}

function normalizeActivityFrequency(
  value: unknown,
  fallback: GeneratedCharacterDraft['activityFrequency'],
): GeneratedCharacterDraft['activityFrequency'] {
  const normalized = normalizeText(value);
  return normalized === 'low' ||
    normalized === 'high' ||
    normalized === 'extreme' ||
    normalized === 'normal'
    ? normalized
    : fallback;
}

function normalizeNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
) {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim()
        ? Number.parseInt(value, 10)
        : NaN;
  if (!Number.isFinite(numeric)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(numeric)));
}

function normalizeExpressionPersonality(value: unknown) {
  const raw =
    typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)
      : {};
  return {
    chatHabits: normalizeStringList(raw.chatHabits),
    momentStyle:
      normalizeText(raw.momentStyle) || '生活切片式表达，少讲大道理。',
    vulnerabilityTriggers: normalizeStringList(raw.vulnerabilityTriggers),
  };
}

function normalizeGrowthArc(
  value: unknown,
): GeneratedCharacterDraft['growthArc'] {
  const raw =
    typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)
      : {};
  const currentStage = normalizeText(raw.currentStage);
  const normalizedStage: GeneratedCharacterDraft['growthArc']['currentStage'] =
    currentStage === 'acquaintance' ||
    currentStage === 'friend' ||
    currentStage === 'close' ||
    currentStage === 'intimate' ||
    currentStage === 'conflict' ||
    currentStage === 'reconcile' ||
    currentStage === 'distant'
      ? currentStage
      : 'stranger';
  return {
    currentStage: normalizedStage,
    currentGoals: normalizeStringList(raw.currentGoals),
    currentStruggles: normalizeStringList(raw.currentStruggles),
  };
}

function normalizeSocialLedger(value: unknown) {
  const raw =
    typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)
      : {};
  return {
    unresolvedThreads: normalizeStringList(raw.unresolvedThreads),
    secrets: normalizeStringList(raw.secrets),
  };
}
