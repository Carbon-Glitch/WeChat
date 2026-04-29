import type { CharacterBlueprintRecipeValue } from '../characters/character-blueprint.types';
import { DEFAULT_RICH_CHARACTER_GENERATION_PROMPT_TEMPLATE } from '../characters/generated-character-draft';

export const SHAKE_DISCOVERY_CONFIG_KEY = 'shake_discovery_config';
export const SHAKE_DISCOVERY_SESSIONS_KEY = 'shake_discovery_sessions';
export const MAX_SHAKE_DISCOVERY_SESSIONS = 40;

export type ShakeDiscoverySessionStatus =
  | 'generating'
  | 'preview_ready'
  | 'kept'
  | 'dismissed'
  | 'expired'
  | 'failed';

export type ShakeDiscoveryConfig = {
  enabled: boolean;
  cooldownMinutes: number;
  sessionExpiryMinutes: number;
  maxSessionsPerDay: number;
  requireCyberAvatarSignals: boolean;
  evidenceWindowHours: number;
  maxEvidenceItems: number;
  candidateDirectionCount: number;
  noveltyWeight: number;
  surpriseWeight: number;
  allowMedical: boolean;
  allowLegal: boolean;
  allowFinance: boolean;
  planningPrompt: string;
  roleGenerationPrompt: string;
};

export type ShakeDiscoveryDirectionDraft = {
  directionKey: string;
  roleBrief: string;
  relationshipLabel: string;
  relationshipType: string;
  expertDomains: string[];
  fitScore: number;
  noveltyScore: number;
  surpriseBoost: number;
  evidenceHighlights: string[];
  whyNow: string;
  riskFlags: string[];
  computedWeight?: number | null;
  randomRoll?: number | null;
};

export type ShakeDiscoveryGeneratedCharacterDraft = {
  name: string;
  avatar: string;
  relationship: string;
  relationshipType: string;
  bio: string;
  occupation: string;
  background: string;
  motivation: string;
  worldview: string;
  expertDomains: string[];
  speechPatterns: string[];
  catchphrases: string[];
  topicsOfInterest: string[];
  emotionalTone: string;
  responseLength: 'short' | 'medium' | 'long';
  emojiUsage: 'none' | 'occasional' | 'frequent';
  memorySummary: string;
  basePrompt: string;
  greeting: string;
  matchReason: string;
  visualProfile: {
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
};

export type ShakeDiscoveryPreview = {
  id: string;
  status: ShakeDiscoverySessionStatus;
  character: {
    name: string;
    avatar: string;
    relationship: string;
    relationshipType: string;
    expertDomains: string[];
  };
  greeting: string;
  matchReason: string;
  createdAt: string;
  expiresAt?: string | null;
};

export type ShakeDiscoverySessionRecord = ShakeDiscoveryPreview & {
  ownerId: string;
  dismissReason?: string | null;
  failureReason?: string | null;
  selectedDirection?: ShakeDiscoveryDirectionDraft | null;
  planningPrompt?: string | null;
  planningResult?: {
    summary: string;
    directions: ShakeDiscoveryDirectionDraft[];
  } | null;
  generationPrompt?: string | null;
  generationResult?: ShakeDiscoveryGeneratedCharacterDraft | null;
  recipeDraft?: CharacterBlueprintRecipeValue | null;
  signalSummary?: string | null;
  cyberAvatarSummary?: string | null;
  keptAt?: string | null;
  dismissedAt?: string | null;
  characterId?: string | null;
};

export const DEFAULT_SHAKE_DISCOVERY_CONFIG: ShakeDiscoveryConfig = {
  enabled: true,
  cooldownMinutes: 0,
  sessionExpiryMinutes: 120,
  maxSessionsPerDay: 12,
  requireCyberAvatarSignals: false,
  evidenceWindowHours: 72,
  maxEvidenceItems: 32,
  candidateDirectionCount: 4,
  noveltyWeight: 0.35,
  surpriseWeight: 0.15,
  allowMedical: true,
  allowLegal: true,
  allowFinance: true,
  planningPrompt: `你是隐界的“摇一摇相遇策划器”。你的任务不是直接生成角色，而是先根据用户当前可见的全部行为线索，规划 {{candidateDirectionCount}} 个都合理、但风格明显不同的相遇方向。

用户画像：
{{cyberAvatarSummary}}

最近行为证据：
{{signals}}

现有好友覆盖：
{{existingCoverage}}

最近摇一摇历史：
{{recentShakeHistory}}

限制：
- 医疗类角色允许：{{allowMedical}}
- 法律类角色允许：{{allowLegal}}
- 金融类角色允许：{{allowFinance}}

要求：
- 方向必须和用户最近状态有关，不能凭空发散
- 每个方向都要像“一个真实会出现在通讯录里的人”
- 方向之间要有差异，不要只是同一类人的轻微变体
- 不要把角色写成功能入口、机器人、客服或万能助理
- 如果某个方向风险太高或证据太弱，就在 riskFlags 里明确写出

只输出 JSON：
{
  "summary": "一句话概括这次摇一摇应该偏向什么样的相遇",
  "directions": [
    {
      "directionKey": "optional_stable_key",
      "roleBrief": "这类角色的简述",
      "relationshipLabel": "用户会如何认识这个人",
      "relationshipType": "friend|family|expert|mentor|custom",
      "expertDomains": ["领域1", "领域2"],
      "fitScore": 0.86,
      "noveltyScore": 0.63,
      "surpriseBoost": 0.22,
      "evidenceHighlights": ["证据1", "证据2"],
      "whyNow": "为什么此刻摇到这个方向合理",
      "riskFlags": ["若无则返回空数组"]
    }
  ]
}`,
  roleGenerationPrompt: DEFAULT_RICH_CHARACTER_GENERATION_PROMPT_TEMPLATE,
};
