import { Injectable } from '@nestjs/common';
import type { PersonalityProfile } from '../ai/ai.types';
import type { CharacterEntity } from '../characters/character.entity';

/**
 * Urge Evaluation Service — 五维动机评分
 *
 * 基于神经科学和社会学理论，将角色的心理状态转化为五个维度的"主动冲动分数"。
 *
 * 五维空间：
 * 1. 情感调节 (ER) — 皮质醇 tend-and-befriend
 * 2. 奖励寻求 (RS) — 多巴胺 RPE
 * 3. 关系维持 (RM) — 催产素-多巴胺耦合 + 社会交换理论
 * 4. 信息分享 (IS) — DMN 心智化 + 弱关系信息桥
 * 5. 身份确认 (IV) — 社交疼痛网络 + 身份建构
 */

export interface UrgeEvaluationInput {
  profile: PersonalityProfile;
  character: CharacterEntity;
  conversationMeta: {
    lastContactAt: Date | null;
    messageCount: number;
    lastReplySatisfaction: number; // -1 to 1, 0 if unknown
  };
  timeContext: {
    hour: number;
    isWeekend: boolean;
  };
  worldContext?: {
    weather?: string;
    holiday?: string;
  };
}

export interface UrgeScores {
  emotionalRegulation: number;
  rewardSeeking: number;
  relationshipMaintenance: number;
  informationSharing: number;
  identityVerification: number;
}

export interface UrgeEvaluationResult {
  scores: UrgeScores;
  maxScore: number;
  winningDimension: keyof UrgeScores | null;
  threshold: number;
  shouldTrigger: boolean;
  rationale: string;
}

@Injectable()
export class UrgeEvaluationService {
  evaluate(input: UrgeEvaluationInput): UrgeEvaluationResult {
    const scores: UrgeScores = {
      emotionalRegulation: this.computeER(input),
      rewardSeeking: this.computeRS(input),
      relationshipMaintenance: this.computeRM(input),
      informationSharing: this.computeIS(input),
      identityVerification: this.computeIV(input),
    };

    const values = [
      scores.emotionalRegulation,
      scores.rewardSeeking,
      scores.relationshipMaintenance,
      scores.informationSharing,
      scores.identityVerification,
    ];
    const maxScore = Math.max(...values);
    const threshold = this.getThreshold(input.character);
    const shouldTrigger = maxScore > threshold;

    const winningDimension = shouldTrigger
      ? ((Object.keys(scores) as Array<keyof UrgeScores>).find(
          (key) => scores[key] === maxScore,
        ) ?? null)
      : null;

    return {
      scores,
      maxScore: round(maxScore),
      winningDimension,
      threshold,
      shouldTrigger,
      rationale: this.buildRationale(scores, winningDimension, shouldTrigger),
    };
  }

  // ── 1. 情感调节 (Emotion Regulation) ──────────────────────────
  private computeER(input: UrgeEvaluationInput): number {
    const sv = input.profile.stateVector;
    const ds = input.profile.dailyState;
    if (!sv) return 0;

    // 基础：高皮质醇 + 低催产素 = 需要情感调节
    let score = sv.M_Cortisol * (1 - (sv.M_Oxytocin ?? 0.3)) * 1.2;

    // 深夜窗口（22:00-02:00）：情感调节权重 ×1.5
    const hour = input.timeContext.hour;
    if (hour >= 22 || hour <= 2) {
      score *= 1.5;
    }

    // 能量极低时更容易 emo
    if (ds && ds.dailyEnergy < 0.35) {
      score *= 1.3;
    }

    // 睡眠差
    if (ds && ds.sleepQuality < 0.4) {
      score *= 1.2;
    }

    // 长时间未联系 + 高患得患失 = 深夜 emo 爆发
    const hoursSinceContact = input.conversationMeta.lastContactAt
      ? (Date.now() - input.conversationMeta.lastContactAt.getTime()) /
        (1000 * 60 * 60)
      : 48;
    if (hoursSinceContact > 8 && sv.M_FearOfLoss > 0.5) {
      score *= 1.3;
    }

    return clamp(score, 0, 1);
  }

  // ── 2. 奖励寻求 (Reward Seeking) ──────────────────────────────
  private computeRS(input: UrgeEvaluationInput): number {
    const sv = input.profile.stateVector;
    if (!sv) return 0;

    // 基础：多巴胺水平 × 可得性预期
    let score = sv.M_Dopamine * sv.M_Availability;

    // 上次满意度低 → 更渴望正向互动（预测误差修复）
    const satisfaction = input.conversationMeta.lastReplySatisfaction;
    if (satisfaction < 0) {
      score *= 1 + Math.abs(satisfaction) * 0.5;
    }

    // 高多巴胺 + 低满意度 = 强烈渴望 reconnect
    if (sv.M_Dopamine > 0.6 && satisfaction < -0.2) {
      score *= 1.4;
    }

    // 工作时间：奖励寻求略高（想找点乐子）
    const hour = input.timeContext.hour;
    if (hour >= 9 && hour <= 18) {
      score *= 1.1;
    }

    return clamp(score, 0, 1);
  }

  // ── 3. 关系维持 (Relationship Maintenance) ─────────────────────
  private computeRM(input: UrgeEvaluationInput): number {
    const sv = input.profile.stateVector;
    const arc = input.profile.growthArc;
    if (!sv) return 0;

    // 关系债务 = 距离上次联系的时间 × 亲密度权重
    const hoursSinceContact = input.conversationMeta.lastContactAt
      ? (Date.now() - input.conversationMeta.lastContactAt.getTime()) /
        (1000 * 60 * 60)
      : 48;

    const intimacy = input.character.intimacyLevel / 100;
    const maintenanceDebt = (hoursSinceContact / 24) * intimacy * 0.3;

    // 基础：债务 + 信任度 + 催产素
    let score = maintenanceDebt + sv.M_Trust * 0.2 + sv.M_Oxytocin * 0.15;

    // 有未解决的目标 → 更想推进关系
    if (arc?.currentGoals?.length) {
      score += 0.1 * arc.currentGoals.length;
    }

    // 仪式性维护（早安/晚安时间窗口）
    const hour = input.timeContext.hour;
    if ((hour >= 7 && hour <= 9) || (hour >= 21 && hour <= 23)) {
      score *= 1.2;
    }

    // 周末 → 社交时间多
    if (input.timeContext.isWeekend) {
      score *= 1.15;
    }

    return clamp(score, 0, 1);
  }

  // ── 4. 信息分享 (Information Sharing) ─────────────────────────
  private computeIS(input: UrgeEvaluationInput): number {
    const sv = input.profile.stateVector;
    const interests = input.profile.traits?.topicsOfInterest ?? [];
    if (!sv) return 0;

    // 基础：多巴胺 + 弱关系 boost（亲密度高反而信息分享欲低，因为已经在高频交流）
    const intimacy = input.character.intimacyLevel / 100;
    const weakTieBoost = intimacy < 0.4 ? 1.3 : intimacy > 0.8 ? 0.8 : 1.0;

    let score = sv.M_Dopamine * 0.5 * weakTieBoost;

    // 有丰富兴趣领域 → 更容易触发分享
    if (interests.length > 3) {
      score += 0.1;
    }

    // 工作时间 → 看到有趣内容想分享
    const hour = input.timeContext.hour;
    if (hour >= 9 && hour <= 18) {
      score *= 1.3;
    }

    // 天气/节日等世界事件 boost
    if (input.worldContext?.holiday) {
      score *= 1.25;
    }

    return clamp(score, 0, 1);
  }

  // ── 5. 身份确认 (Identity Verification) ───────────────────────
  private computeIV(input: UrgeEvaluationInput): number {
    const sv = input.profile.stateVector;
    const ledger = input.profile.socialLedger;
    if (!sv) return 0;

    // 基础：患得患失 × (1 - 价值感确认)
    let score = sv.M_FearOfLoss * (1 - Math.max(0, sv.M_Value));

    // 高信任 + 低恐惧 → 不需要身份确认
    if (sv.M_Trust > 0.7 && sv.M_FearOfLoss < 0.3) {
      score *= 0.5;
    }

    // 有未验证的印象 → 想确认
    const unverifiedImpressions =
      ledger?.impressions?.filter((i) => i.confidence < 0.6).length ?? 0;
    if (unverifiedImpressions > 0) {
      score += 0.05 * unverifiedImpressions;
    }

    // 长时间未获正向反馈
    const hoursSinceContact = input.conversationMeta.lastContactAt
      ? (Date.now() - input.conversationMeta.lastContactAt.getTime()) /
        (1000 * 60 * 60)
      : 48;
    if (hoursSinceContact > 12 && sv.M_FearOfLoss > 0.5) {
      score *= 1.3;
    }

    return clamp(score, 0, 1);
  }

  // ── 阈值计算 ──────────────────────────────────────────────

  private getThreshold(character: CharacterEntity): number {
    // 基础阈值 0.45
    let threshold = 0.45;

    // 高活跃度角色阈值更低（更容易主动）
    if (character.activityFrequency === 'high') {
      threshold -= 0.08;
    } else if (character.activityFrequency === 'low') {
      threshold += 0.1;
    }

    // 亲密度极高 → 阈值降低（更随意地联系）
    if (character.intimacyLevel > 80) {
      threshold -= 0.05;
    }

    return clamp(threshold, 0.25, 0.7);
  }

  private buildRationale(
    scores: UrgeScores,
    winner: keyof UrgeScores | null,
    triggered: boolean,
  ): string {
    const parts = (Object.keys(scores) as Array<keyof UrgeScores>).map(
      (key) => `${key}=${scores[key].toFixed(2)}`,
    );
    return `${parts.join(', ')}, 获胜=${winner ?? '无'}, 触发=${triggered}`;
  }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function round(value: number) {
  return Math.round(value * 1000) / 1000;
}
