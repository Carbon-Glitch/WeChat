import { Injectable } from '@nestjs/common';
import type {
  NpcStateVector,
  StructuredReplyPlan,
  ChatTurnSemantics,
} from './ai.types';

/**
 * Emotional Coupling Service
 *
 * 基于神经科学的多巴胺奖励预测误差（RPE）和皮质醇应激反应理论，
 * 将用户交互特征转化为 NPC 状态向量的动态调整。
 *
 * 核心设计原则：
 * - 零硬编码关键词，所有输入来自量化指标和已有语义分析结果
 * - 满意度 = f(回复延迟, 消息长度, 语义情绪, 行为模式, 对话轮数)
 * - 状态增量由满意度驱动，而非规则匹配
 */

export interface EmotionalCouplingInput {
  previousState: NpcStateVector;
  userMessageLength: number;
  assistantReplyPlan?: StructuredReplyPlan;
  turnSemantics?: ChatTurnSemantics;
  conversationHistoryLength: number;
  lastUserReplyDelayMs?: number;
}

export interface EmotionalCouplingResult {
  stateDelta: Partial<NpcStateVector>;
  satisfactionScore: number;
  energyCost: number;
  rationale: string;
}

@Injectable()
export class EmotionalCouplingService {
  computeCoupling(input: EmotionalCouplingInput): EmotionalCouplingResult {
    const satisfaction = this.calculateSatisfaction(input);
    const stateDelta = this.calculateStateDelta(
      input.previousState,
      satisfaction,
      input,
    );
    const energyCost = this.calculateEnergyCost(input);

    return {
      stateDelta,
      satisfactionScore: round(satisfaction),
      energyCost: round(energyCost),
      rationale: this.buildRationale(satisfaction, stateDelta, energyCost),
    };
  }

  /**
   * 情绪衰减：将当前状态向量向 baseline 回归
   *
   * 神经科学基础：情绪会随时间向个体的 emotional baseline 回归（情绪稳态）。
   * decayRate 默认 0.12，意味着每轮约 12% 的情绪会向 baseline 衰减。
   */
  decayStateVector(
    current: NpcStateVector,
    baseline: NpcStateVector,
    decayRate: number = 0.12,
  ): NpcStateVector {
    const result = { ...current };
    const keys: (keyof NpcStateVector)[] = [
      'M_Dopamine',
      'M_Cortisol',
      'M_Oxytocin',
      'M_Serotonin',
      'M_Trust',
      'M_Value',
      'M_Availability',
      'M_FearOfLoss',
    ];
    for (const key of keys) {
      const diff = baseline[key] - current[key];
      result[key] = current[key] + diff * decayRate;
    }
    return result;
  }

  // ── 满意度计算（纯量化，零关键词）─────────────────────────────

  private calculateSatisfaction(input: EmotionalCouplingInput): number {
    let score = 0;
    const sem = input.turnSemantics;

    // A. 用户回复速度（多巴胺 RPE 核心）
    const delay = input.lastUserReplyDelayMs;
    if (delay !== undefined) {
      if (delay < 30_000) score += 0.35;
      else if (delay < 120_000) score += 0.15;
      else if (delay > 600_000) score -= 0.4;
      else if (delay > 300_000) score -= 0.25;
    }

    // B. 用户投入度（消息长度）
    const len = input.userMessageLength;
    if (len > 200) score += 0.15;
    else if (len > 50) score += 0.08;
    else if (len < 5) score -= 0.12;

    // C. 语义情绪（来自已有的 turnSemantics，零关键词）
    if (sem) {
      // 社交模式（分享/倾诉）→ 高投入
      if (sem.socialMode === 'social') score += 0.08;
      // 任务模式（功利性）→ 略低投入
      if (sem.socialMode === 'task') score -= 0.05;
      // 需要语音回复 → 希望被倾听
      if (sem.wantsVoiceReply) score += 0.06;
      // 需要生成图片 → 表达欲强
      if (sem.wantsGeneratedImage) score += 0.06;
      // 期待详细回复 → 深度交流
      if (sem.preferredReplyDepth === 'detailed') score += 0.05;
      // 期待简短回复 → 可能想结束
      if (sem.preferredReplyDepth === 'brief') score -= 0.04;
    }

    // D. NPC 自身行为反馈
    const behavior = input.assistantReplyPlan?.behavior;
    switch (behavior) {
      case 'IGNORE':
        score -= 0.4;
        break;
      case 'COLD':
        score -= 0.25;
        break;
      case 'BURST':
        score += 0.12;
        break;
      case 'VULNERABLE':
        score += 0.2;
        break;
      case 'RETRACT':
        score -= 0.15;
        break;
    }

    // E. 对话疲劳
    if (input.conversationHistoryLength > 30) score -= 0.1;

    return clamp(score, -1, 1);
  }

  // ── 状态增量计算 ──────────────────────────────────────────────

  private calculateStateDelta(
    state: NpcStateVector,
    satisfaction: number,
    input: EmotionalCouplingInput,
  ): Partial<NpcStateVector> {
    const d: Partial<NpcStateVector> = {};

    // 多巴胺：正向 RPE → 上升，负向 → 下降
    if (satisfaction > 0.2) d.M_Dopamine = clampDelta(satisfaction * 0.18);
    else if (satisfaction < -0.2) d.M_Dopamine = clampDelta(satisfaction * 0.12);

    // 皮质醇：应激 → 上升，安抚 → 下降
    if (satisfaction < -0.25) d.M_Cortisol = clampDelta(Math.abs(satisfaction) * 0.2);
    else if (satisfaction > 0.3) d.M_Cortisol = clampDelta(-satisfaction * 0.1);

    // 催产素：深度互动/脆弱暴露 → 上升
    if (input.assistantReplyPlan?.behavior === 'VULNERABLE' || satisfaction > 0.4) {
      d.M_Oxytocin = clampDelta(0.12);
    }
    if (satisfaction < -0.4) d.M_Oxytocin = clampDelta(-0.08);

    // 血清素：被认可 → 上升
    if (satisfaction > 0.3) d.M_Serotonin = clampDelta(0.08);
    else if (satisfaction < -0.35) d.M_Serotonin = clampDelta(-0.12);

    // 信任：渐进积累
    if (satisfaction > 0.2 && state.M_Trust < 0.85) d.M_Trust = clampDelta(0.04);
    if (satisfaction < -0.3 && state.M_Trust > 0.2) d.M_Trust = clampDelta(-0.06);

    // 价值感
    if (satisfaction > 0.3) d.M_Value = clampDelta(0.05);
    else if (satisfaction < -0.3) d.M_Value = clampDelta(-0.07);

    // 可得性预期
    const delay = input.lastUserReplyDelayMs;
    if (delay !== undefined) {
      if (delay < 60_000) d.M_Availability = clampDelta(0.04);
      else if (delay > 300_000) d.M_Availability = clampDelta(-0.05);
    }

    // 患得患失
    if (satisfaction < -0.3 && state.M_FearOfLoss > 0.4) {
      d.M_FearOfLoss = clampDelta(0.1);
    } else if (satisfaction > 0.3) {
      d.M_FearOfLoss = clampDelta(-0.06);
    }

    return d;
  }

  // ── 能量消耗 ──────────────────────────────────────────────

  private calculateEnergyCost(input: EmotionalCouplingInput): number {
    let cost = 0.04;
    cost += Math.min(0.08, input.userMessageLength / 2500);
    const b = input.assistantReplyPlan?.behavior;
    if (b === 'VULNERABLE') cost += 0.06;
    if (b === 'BURST') cost += 0.04;
    if (b === 'COLD') cost += 0.03;
    cost += Math.min(0.08, input.conversationHistoryLength / 120);
    return Math.min(0.3, cost);
  }

  private buildRationale(
    satisfaction: number,
    delta: Partial<NpcStateVector>,
    energyCost: number,
  ): string {
    const changed = Object.entries(delta)
      .filter(([, v]) => v !== undefined && v !== 0)
      .map(([k, v]) => `${k}=${v! > 0 ? '+' : ''}${(v as number).toFixed(2)}`);
    return `满意度=${satisfaction.toFixed(2)}, 变化=[${changed.join(', ')}], 能量=${energyCost.toFixed(2)}`;
  }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function clampDelta(value: number) {
  return clamp(value, -0.3, 0.3);
}

function round(value: number) {
  return Math.round(value * 1000) / 1000;
}
