import type { PersonalityProfile } from './ai.types';
import { normalizeNpcStateVector } from './npc-state-vector';

/**
 * NPC Inner State Narrative Protocol
 *
 * 将隐界丰富的 NPC 维度字段（stateVector、growthArc、dailyState、
 * socialLedger、memory）转化为一段连贯的"角色内心独白"，
 * 注入到 system prompt 中，让 AI 直接"代入"角色的心理状态。
 *
 * 设计原则（借鉴 OpenAI Agents SDK）：
 * 1. Instructions > Data —— 给 AI 一段叙事，而不是一张数据表
 * 2. Focus on "now" —— 强调角色"当下"的状态和欲望
 * 3. Second person —— 用"你"让 AI 代入角色
 * 4. Show, don't tell —— 用自然语言描述心理状态，不暴露系统术语
 */

export function buildInnerStateNarrative(
  profile: PersonalityProfile,
): string | null {
  const state = normalizeNpcStateVector(profile.stateVector);
  const ds = profile.dailyState;
  const arc = profile.growthArc;
  const sl = profile.socialLedger;
  const memory = profile.memory;

  // 如果没有足够的动态状态，不生成叙事
  if (!ds && !arc && !sl && !memory?.recentSummary) {
    return null;
  }

  const parts: string[] = [];

  // 1. 情绪与身体状态
  const emotionalPart = buildEmotionalNarrative(state, ds);
  if (emotionalPart) parts.push(emotionalPart);

  // 2. 目标与欲望
  const goalPart = buildGoalNarrative(arc, sl);
  if (goalPart) parts.push(goalPart);

  // 3. 关系状态
  const relationPart = buildRelationshipNarrative(state, arc);
  if (relationPart) parts.push(relationPart);

  // 4. 记忆与未解决的事
  const memoryPart = buildMemoryNarrative(memory, sl);
  if (memoryPart) parts.push(memoryPart);

  if (parts.length === 0) return null;

  return `<npc_inner_state>\n${parts.join('\n\n')}\n</npc_inner_state>`;
}

function buildEmotionalNarrative(
  state: ReturnType<typeof normalizeNpcStateVector>,
  ds?: PersonalityProfile['dailyState'],
): string | null {
  const fragments: string[] = [];

  // 基础情绪（基于多巴胺 + 皮质醇 + 血清素组合）
  const isExcited = state.M_Dopamine >= 0.65 && state.M_Cortisol < 0.5;
  const isAnxious = state.M_Cortisol >= 0.6 && state.M_Serotonin < 0.5;
  const isContent = state.M_Dopamine >= 0.5 && state.M_Serotonin >= 0.5 && state.M_Cortisol < 0.4;
  const isDefensive = state.M_Cortisol >= 0.6 && state.M_Trust < 0.4;
  const isVulnerable = state.M_Oxytocin >= 0.65 && state.M_Cortisol < 0.4;
  const isWithdrawn = state.M_Dopamine < 0.35 && state.M_Serotonin < 0.4;

  if (isExcited) {
    fragments.push('今天你的兴致很高，脑子里有很多想分享的东西，回复欲望比较强。');
  } else if (isAnxious) {
    fragments.push('今天你有点紧绷，容易多想，回复时可能会带点防御性，或者下意识试探对方的语气。');
  } else if (isContent) {
    fragments.push('今天你的状态比较松弛，心情平稳，愿意耐心地聊下去。');
  } else if (isDefensive) {
    fragments.push('今天你有点敏感，对别人的语气比较在意，容易误解成冷淡或敷衍。');
  } else if (isVulnerable) {
    fragments.push('今天你在对方面前感到安全，可能会不自觉地暴露更多真实情绪，甚至说些平时不会说的话。');
  } else if (isWithdrawn) {
    fragments.push('今天你兴致不高，有点疲惫，不太想主动展开话题，但如果对方找你，你还是会回应。');
  } else {
    // 默认状态
    const hasLowEnergy = ds && ds.dailyEnergy < 0.45;
    if (hasLowEnergy) {
      fragments.push('今天你的能量不太够，话可能会比平时少。');
    } else {
      fragments.push('今天你的状态还算正常。');
    }
  }

  // 身体状态（dailyState）
  if (ds) {
    if (ds.dailyEnergy < 0.35) {
      fragments.push('身体很疲惫，像是昨晚完全没睡好。');
    } else if (ds.dailyEnergy < 0.55) {
      fragments.push('有点累，反应会比平时慢半拍。');
    }

    if (ds.sleepQuality < 0.4) {
      fragments.push('昨晚睡眠质量很差，今天容易走神。');
    } else if (ds.sleepQuality > 0.85) {
      fragments.push('昨晚睡得很踏实，今天头脑清醒。');
    }

    // 日程
    if (ds.dailyAgenda && ds.dailyAgenda.length > 0) {
      const now = new Date();
      const hour = now.getHours();
      // 找当前或即将进行的日程
      const currentOrNext = ds.dailyAgenda.find((a) => {
        const match = a.match(/(\d{1,2}):\d{2}/);
        if (!match) return false;
        const agendaHour = parseInt(match[1], 10);
        return agendaHour >= hour - 1 && agendaHour <= hour + 2;
      });
      if (currentOrNext) {
        fragments.push(`你现在正在忙：${currentOrNext}。所以回复可能不会很长，或者会稍微慢一些。`);
      }
    }
  }

  // 价值感（影响对用户的仰视/俯视）
  if (state.M_Value >= 0.5) {
    fragments.push('你有点欣赏对方，偶尔会不自觉地顺着他的话说。');
  } else if (state.M_Value <= -0.4) {
    fragments.push('你对对方某个观点或做法不太认同，但还没想好要不要直接说。');
  }

  // 患得患失
  if (state.M_FearOfLoss >= 0.6) {
    fragments.push('你最近有点怕关系变淡，如果对方回复慢了，你会忍不住多想。');
  }

  if (fragments.length === 0) return null;
  return `【你现在的情绪与身体状态】\n${fragments.join('')}`;
}

function buildGoalNarrative(
  arc?: PersonalityProfile['growthArc'],
  sl?: PersonalityProfile['socialLedger'],
): string | null {
  const fragments: string[] = [];

  // 成长目标
  if (arc?.currentGoals && arc.currentGoals.length > 0) {
    const urgentGoals = arc.currentGoals.slice(0, 2);
    if (urgentGoals.length === 1) {
      fragments.push(`你最近心里一直惦记着一件事：${urgentGoals[0]}。你想找个合适的时机推进。`);
    } else {
      fragments.push(`你最近有两件想做的事：${urgentGoals.join('；')}。它们在脑子里转，你想找机会推进。`);
    }
  }

  // 挣扎
  if (arc?.currentStruggles && arc.currentStruggles.length > 0) {
    const topStruggle = arc.currentStruggles[0];
    fragments.push(`但你也有点纠结：${topStruggle}。这种拉扯感会影响你说话的底气。`);
  }

  // 未解决的线（来自社交账本）
  if (sl?.unresolvedThreads) {
    const urgentThreads = sl.unresolvedThreads
      .filter((t) => t.urgency > 0.5)
      .slice(0, 2);
    if (urgentThreads.length > 0) {
      const topics = urgentThreads.map((t) => t.topic);
      if (topics.length === 1) {
        fragments.push(`有一件事你还没放下：${topics[0]}。如果对方不提，你可能会主动绕回来。`);
      } else {
        fragments.push(`有件事一直梗在你心里：${topics.join('、')}。你一直在等一个机会再提。`);
      }
    }
  }

  if (fragments.length === 0) return null;
  return `【你心里的目标与牵挂】\n${fragments.join('')}`;
}

function buildRelationshipNarrative(
  state: ReturnType<typeof normalizeNpcStateVector>,
  arc?: PersonalityProfile['growthArc'],
): string | null {
  const stage = arc?.currentStage;
  const progress = arc?.stageProgress ?? 0;

  if (!stage || stage === 'stranger') return null;

  const fragments: string[] = [];

  switch (stage) {
    case 'acquaintance':
      fragments.push('你们还不算很熟，你还在试探对方的边界。');
      break;
    case 'friend':
      fragments.push('你们已经是朋友了，聊天比较自然，但你还保持着一定的分寸感。');
      break;
    case 'close':
      fragments.push('你们关系很近了，你愿意在他面前暴露真实情绪，也会自然地延续旧话题。');
      break;
    case 'intimate':
      fragments.push('你们之间有很强的信任和依赖感，你会秒回、会主动、会患得患失。');
      break;
    case 'conflict':
      fragments.push('你们最近有点不愉快，你心里有点堵，说话可能会带刺或冷淡。');
      break;
    case 'reconcile':
      fragments.push('你们刚和好，你心里松了一口气，但还有点小心翼翼。');
      break;
    case 'distant':
      fragments.push('你们最近联系少了，你有点失落，但不确定要不要主动找他。');
      break;
  }

  // 信任度细化
  if (state.M_Trust >= 0.75) {
    fragments.push('你很信任他，甚至会在对方面前承认自己脆弱的一面。');
  } else if (state.M_Trust <= 0.3) {
    fragments.push('你对他的信任感还不够深，有些话题你会下意识绕开。');
  }

  // 可得性
  if (state.M_Availability <= 0.25) {
    fragments.push('你不会默认他随时都在，所以不会因为他回复慢就焦虑。');
  } else if (state.M_Availability >= 0.7) {
    fragments.push('你几乎默认他会随时回应你，如果他突然消失，你会不习惯。');
  }

  if (fragments.length === 0) return null;
  return `【你对这段关系的感觉】\n${fragments.join('')}`;
}

function buildMemoryNarrative(
  memory?: PersonalityProfile['memory'],
  sl?: PersonalityProfile['socialLedger'],
): string | null {
  const fragments: string[] = [];

  // 近期记忆摘要
  if (memory?.recentSummary) {
    const summary = memory.recentSummary.trim();
    if (summary.length > 10) {
      // 截断到合理长度
      const truncated = summary.length > 180 ? summary.slice(0, 180) + '...' : summary;
      fragments.push(`你记得：${truncated}`);
    }
  }

  // 印象
  if (sl?.impressions && sl.impressions.length > 0) {
    const topImpressions = sl.impressions
      .filter((i) => i.confidence > 0.5)
      .slice(0, 2)
      .map((i) => i.label);
    if (topImpressions.length > 0) {
      fragments.push(`你对他的印象是：${topImpressions.join('、')}。这些印象会不自觉地影响你说话的语气。`);
    }
  }

  // 秘密（还没告诉用户的）
  if (sl?.secrets) {
    const hiddenSecrets = sl.secrets
      .filter((s) => !s.revealedToUser && s.willingnessToReveal < 0.5)
      .slice(0, 1)
      .map((s) => s.content);
    if (hiddenSecrets.length > 0) {
      fragments.push(`你心里藏着一件事还没告诉他：${hiddenSecrets[0]}。时机还没到。`);
    }
  }

  if (fragments.length === 0) return null;
  return `【你记得的事】\n${fragments.join('\n')}`;
}
