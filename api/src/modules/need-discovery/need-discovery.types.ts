export type NeedDiscoveryCadenceType = 'short_interval' | 'daily';
export type NeedDiscoveryRunStatus = 'success' | 'skipped' | 'failed';
export type NeedDiscoveryCandidateStatus =
  | 'draft'
  | 'friend_request_pending'
  | 'accepted'
  | 'declined'
  | 'expired'
  | 'deleted'
  | 'generation_failed';
export type NeedDiscoveryExecutionMode = 'dry_run' | 'auto_send';

export interface NeedDiscoveryCadenceConfig {
  enabled: boolean;
  executionMode: NeedDiscoveryExecutionMode;
  maxCandidatesPerRun: number;
  minConfidenceScore: number;
  promptTemplate: string;
}

export interface NeedDiscoveryShortCadenceConfig extends NeedDiscoveryCadenceConfig {
  intervalMinutes: number;
  lookbackHours: number;
  skipIfNoNewSignals: boolean;
}

export interface NeedDiscoveryDailyCadenceConfig extends NeedDiscoveryCadenceConfig {
  runAtHour: number;
  runAtMinute: number;
  lookbackDays: number;
}

export interface NeedDiscoverySharedConfig {
  pendingCandidateLimit: number;
  dailyCreationLimit: number;
  expiryDays: number;
  shortSuppressionDays: number;
  dailySuppressionDays: number;
  coverageDomainOverlapThreshold: number;
  allowMedical: boolean;
  allowLegal: boolean;
  allowFinance: boolean;
  roleGenerationPrompt: string;
}

export interface NeedDiscoveryConfig {
  shortInterval: NeedDiscoveryShortCadenceConfig;
  daily: NeedDiscoveryDailyCadenceConfig;
  shared: NeedDiscoverySharedConfig;
}

export interface NeedDiscoveryRunRecord {
  id: string;
  cadenceType: NeedDiscoveryCadenceType;
  status: NeedDiscoveryRunStatus;
  startedAt: string;
  finishedAt?: string | null;
  windowStartedAt?: string | null;
  windowEndedAt?: string | null;
  signalCount: number;
  latestSignalAt?: string | null;
  summary?: string | null;
  selectedNeedKeys: string[];
  skipReason?: string | null;
  errorMessage?: string | null;
  createdAt: string;
}

export interface NeedDiscoveryCandidateRecord {
  id: string;
  runId?: string | null;
  cadenceType: NeedDiscoveryCadenceType;
  status: NeedDiscoveryCandidateStatus;
  needKey: string;
  needCategory: string;
  priorityScore: number;
  confidenceScore: number;
  coverageGapSummary?: string | null;
  evidenceHighlights: string[];
  characterId?: string | null;
  characterName?: string | null;
  friendRequestId?: string | null;
  friendRequestGreeting?: string | null;
  expiresAt?: string | null;
  acceptedAt?: string | null;
  declinedAt?: string | null;
  deletedAt?: string | null;
  suppressedUntil?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NeedDiscoveryStats {
  pendingCandidates: number;
  acceptedCandidates: number;
  declinedCandidates: number;
  expiredCandidates: number;
  deletedCandidates: number;
  dormantCharacters: number;
}

export interface NeedDiscoveryOverview {
  config: NeedDiscoveryConfig;
  stats: NeedDiscoveryStats;
  recentRuns: NeedDiscoveryRunRecord[];
  activeCandidates: NeedDiscoveryCandidateRecord[];
  recentCandidates: NeedDiscoveryCandidateRecord[];
}

export const NEED_DISCOVERY_CONFIG_KEY = 'need_discovery_config';

export const DEFAULT_NEED_DISCOVERY_CONFIG: NeedDiscoveryConfig = {
  shortInterval: {
    enabled: true,
    executionMode: 'auto_send',
    maxCandidatesPerRun: 1,
    minConfidenceScore: 0.72,
    intervalMinutes: 45,
    lookbackHours: 18,
    skipIfNoNewSignals: true,
    promptTemplate: `你在替隐界翻最近 {{windowLabel}} 内的交互信号，找出 0-{{maxCandidatesPerRun}} 个更偏"即时、当前、最近就需要"的潜在需求。

你要重点看：
- 用户最近表达的压力、情绪、困惑、身体不适、决策卡点
- 用户和好友、朋友圈、视频号等内容的即时互动偏好
- 用户在群聊、备忘、搜索里暴露出的即时求助信号
- 当前好友覆盖明显不足的帮助类型

现有好友覆盖：
{{existingCoverage}}

待处理候选：
{{existingCandidates}}

交互信号：
{{signals}}

限制：
- 医疗类角色允许：{{allowMedical}}
- 法律类角色允许：{{allowLegal}}
- 金融类角色允许：{{allowFinance}}

只输出 JSON，不要输出其他内容：
{
  "summary": "一句话写出当前更紧的需求动向，不要像汇报标题",
  "needs": [
    {
      "needKey": "stable_key_optional",
      "needCategory": "emotional_support",
      "priorityScore": 0.91,
      "confidenceScore": 0.84,
      "coverageGapSummary": "为什么现有好友覆盖不够",
      "evidenceHighlights": ["证据1", "证据2"],
      "roleBrief": "建议生成什么样的角色来承接这个需求",
      "relationshipType": "expert",
      "relationshipLabel": "愿意随时接住情绪波动的睡眠医生",
      "expertDomains": ["睡眠医学", "情绪支持"]
    }
  ]
}

要求：
- 优先识别近 24 小时内就可能有价值的帮助，不要泛化成长线话题
- 如果没有明显缺口，needs 返回空数组
- priorityScore 和 confidenceScore 都使用 0 到 1 的小数`,
  },
  daily: {
    enabled: true,
    executionMode: 'auto_send',
    maxCandidatesPerRun: 2,
    minConfidenceScore: 0.68,
    runAtHour: 9,
    runAtMinute: 0,
    lookbackDays: 14,
    promptTemplate: `你在替隐界回看最近 {{windowLabel}} 内的交互信号，找出 0-{{maxCandidatesPerRun}} 个更偏"长期、反复出现、值得稳定陪伴或专业支持"的需求。

你要重点看：
- 反复出现的压力源、长期症状、长期学习/职业/关系问题
- 用户长期消费和互动的内容偏好
- 用户长期留在备忘、群聊、搜索里的重复主题
- 当前好友网络里缺失的稳定角色位

现有好友覆盖：
{{existingCoverage}}

待处理候选：
{{existingCandidates}}

交互信号：
{{signals}}

限制：
- 医疗类角色允许：{{allowMedical}}
- 法律类角色允许：{{allowLegal}}
- 金融类角色允许：{{allowFinance}}

只输出 JSON，不要输出其他内容：
{
  "summary": "一句话写出用户更长期的需求走向，不要像分析结论",
  "needs": [
    {
      "needKey": "stable_key_optional",
      "needCategory": "career_growth",
      "priorityScore": 0.86,
      "confidenceScore": 0.8,
      "coverageGapSummary": "为什么需要补这个长期角色位",
      "evidenceHighlights": ["证据1", "证据2"],
      "roleBrief": "建议生成什么样的长期角色",
      "relationshipType": "mentor",
      "relationshipLabel": "能长期帮他拆解职业选择的产品导师",
      "expertDomains": ["职业规划", "产品思维"]
    }
  ]
}

要求：
- 优先识别稳定存在至少数天的需求，而不是一时情绪
- 如果现有好友已经覆盖得足够好，needs 返回空数组
- priorityScore 和 confidenceScore 都使用 0 到 1 的小数`,
  },
  shared: {
    pendingCandidateLimit: 3,
    dailyCreationLimit: 3,
    expiryDays: 7,
    shortSuppressionDays: 3,
    dailySuppressionDays: 14,
    coverageDomainOverlapThreshold: 0.6,
    allowMedical: true,
    allowLegal: true,
    allowFinance: true,
    roleGenerationPrompt: `你在为隐界创造一个新朋友。这个角色要有记忆点——可以是反差感、隐藏身份、特殊癖好、或者让人想继续聊的故事钩子。

【角色创意方向】（可选，不按死）
- 表面身份 vs 真实身份的反差（如：夜店男模其实是体验生活的富二代）
- 有秘密的人（如：甜美coser学妹，背后有不可告人的过去）
- 穿越/异世界设定（如：从古代穿越来的谋士，正在适应现代社会）
- 极端性格（如：毒舌但靠谱的学姐、社恐但天才的程序员）
- 不正经的专家（如：边摆烂边拿奖的学霸、用rap讲物理的老师）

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
}`,
  },
};

export type NeedDiscoverySignalEntry = {
  timestamp: Date;
  text: string;
};

export type NeedDiscoverySignalSnapshot = {
  entries: NeedDiscoverySignalEntry[];
  signalCount: number;
  latestSignalAt?: Date | null;
  existingCoverageSummary: string;
  existingCandidatesSummary: string;
  cyberAvatarSummary: string;
};

export type NeedDiscoveryAnalysisDraft = {
  summary: string;
  needs: NeedDiscoveryNeedDraft[];
};

export type NeedDiscoveryNeedDraft = {
  needKey: string;
  needCategory: string;
  priorityScore: number;
  confidenceScore: number;
  coverageGapSummary: string;
  evidenceHighlights: string[];
  roleBrief: string;
  relationshipType: string;
  relationshipLabel: string;
  expertDomains: string[];
};

export type NeedDiscoveryGeneratedExpressionPersonality = {
  chatHabits: string[];
  momentStyle: string;
  vulnerabilityTriggers: string[];
};

export type NeedDiscoveryGeneratedGrowthArc = {
  currentStage: 'stranger' | 'acquaintance' | 'friend' | 'close' | 'intimate';
  currentGoals: string[];
  currentStruggles: string[];
};

export type NeedDiscoveryGeneratedSocialLedger = {
  unresolvedThreads: string[];
  secrets: string[];
};

export type NeedDiscoveryGeneratedVisualProfile = {
  avatarKind: 'photo' | 'pet' | 'object' | 'anime' | 'landscape' | 'minimal';
  presentation: 'feminine' | 'masculine' | 'androgynous' | 'neutral';
  ageBand: 'teen' | 'young_adult' | 'adult' | 'mature';
  hairColor: string;
  hairStyle: string;
  outfitStyle: string;
  vibeKeywords: string[];
  notableFeatures: string[];
  avatarPrompt: string;
};

export type NeedDiscoveryGeneratedCharacterDraft = {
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
  expressionPersonality: NeedDiscoveryGeneratedExpressionPersonality;
  growthArc: NeedDiscoveryGeneratedGrowthArc;
  socialLedger: NeedDiscoveryGeneratedSocialLedger;
  visualProfile: NeedDiscoveryGeneratedVisualProfile;
};

export type NeedDiscoveryRunRequest = {
  cadenceType: NeedDiscoveryCadenceType;
  force?: boolean;
};

export type NeedDiscoveryFriendRequestAcceptedEvent = {
  requestId: string;
  characterId: string;
  ownerId: string;
  acceptedAt: Date;
};

export type NeedDiscoveryFriendRequestDeclinedEvent = {
  requestId: string;
  characterId: string;
  ownerId: string;
  declinedAt: Date;
};

export type NeedDiscoveryFriendRequestExpiredEvent = {
  requestId: string;
  characterId: string;
  ownerId: string;
  expiredAt: Date;
};
