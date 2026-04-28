import { Injectable, Logger } from '@nestjs/common';
import { AiOrchestratorService } from './ai-orchestrator.service';
import type {
  PersonalityProfile,
  StructuredReplyPlan,
  AiUsageContext,
} from './ai.types';

/**
 * Social Ledger Updater Service
 *
 * 基于社会学"社会渗透理论"，在每次交互后动态更新角色的社交账本。
 *
 * 设计原则：
 * - 零硬编码关键词，所有提取通过轻量 LLM 完成
 * - 只在"有意义的轮次"触发，控制成本
 * - 异步执行，不阻塞主回复路径
 * - 有 fallback：LLM 失败时静默跳过
 */

export interface SocialLedgerUpdateInput {
  previousLedger: NonNullable<PersonalityProfile['socialLedger']>;
  userMessageText: string;
  assistantReplyText: string;
  assistantReplyPlan?: StructuredReplyPlan;
  conversationTurnCount: number;
  currentTrust: number;
  currentOxytocin: number;
  satisfactionDelta: number;
  usageContext: AiUsageContext;
}

export interface SocialLedgerUpdateResult {
  updatedLedger: NonNullable<PersonalityProfile['socialLedger']>;
  hasChanges: boolean;
  changeSummary: string;
}

interface LlmExtractionResult {
  impressions?: Array<{ label: string; confidence: number }>;
  threads?: Array<{ topic: string; urgency: number }>;
  sentiment?: 'positive' | 'negative' | 'neutral' | 'mixed';
}

@Injectable()
export class SocialLedgerUpdaterService {
  private readonly logger = new Logger(SocialLedgerUpdaterService.name);

  constructor(private readonly ai: AiOrchestratorService) {}

  /**
   * 更新社交账本。只在有意义的轮次调用 LLM，否则快速跳过。
   */
  async updateLedger(
    input: SocialLedgerUpdateInput,
  ): Promise<SocialLedgerUpdateResult> {
    if (!this.shouldTrigger(input)) {
      return {
        updatedLedger: input.previousLedger,
        hasChanges: false,
        changeSummary: '未达触发条件',
      };
    }

    try {
      const extraction = await this.extractWithLlm(input);
      return this.mergeExtraction(input.previousLedger, extraction, input);
    } catch (error) {
      this.logger.warn('社交账本 LLM 提取失败，静默跳过', error);
      return {
        updatedLedger: input.previousLedger,
        hasChanges: false,
        changeSummary: '提取失败，保持原状',
      };
    }
  }

  // ── 触发条件 ──────────────────────────────────────────────

  private shouldTrigger(input: SocialLedgerUpdateInput): boolean {
    // 每 3 轮触发一次常规更新
    if (input.conversationTurnCount > 0 && input.conversationTurnCount % 3 === 0) {
      return true;
    }
    // 情绪剧烈变化时触发
    if (Math.abs(input.satisfactionDelta) > 0.3) {
      return true;
    }
    // 深度互动时触发
    if (input.assistantReplyPlan?.behavior === 'VULNERABLE') {
      return true;
    }
    // 用户消息较长（可能有丰富信息）
    if (input.userMessageText.length > 150) {
      return true;
    }
    return false;
  }

  // ── LLM 轻量提取 ──────────────────────────────────────────────

  private async extractWithLlm(
    input: SocialLedgerUpdateInput,
  ): Promise<LlmExtractionResult> {
    const prompt = this.buildExtractionPrompt(input);

    const result = await this.ai.generateJsonObject({
      prompt,
      usageContext: {
        ...input.usageContext,
        scene: 'social_ledger_extraction',
      },
      maxTokens: 256,
      temperature: 0.3,
      fallback: {},
    });

    return result as LlmExtractionResult;
  }

  private buildExtractionPrompt(input: SocialLedgerUpdateInput): string {
    return `分析以下对话片段，提取社交信息。只返回JSON，不要解释。

对话：
用户说："""${input.userMessageText.slice(0, 400)}"""
NPC回复："""${input.assistantReplyText.slice(0, 400)}"""

提取要求：
1. impressions: 对用户的1-2个新印象（标签简洁，如"愿意分享脆弱""工作压力很大"，confidence 0-1）
2. threads: 未解决的对话线程（如用户提出的疑问、约定、情绪需求，urgency 0-1）
3. sentiment: 用户这轮的情绪基调（positive/negative/neutral/mixed）

JSON格式：
{"impressions":[{"label":"...","confidence":0.8}],"threads":[{"topic":"...","urgency":0.6}],"sentiment":"neutral"}`;
  }

  // ── 合并提取结果 ──────────────────────────────────────────────

  private mergeExtraction(
    ledger: NonNullable<PersonalityProfile['socialLedger']>,
    extraction: LlmExtractionResult,
    input: SocialLedgerUpdateInput,
  ): SocialLedgerUpdateResult {
    const updated = this.cloneLedger(ledger);
    const changes: string[] = [];
    const now = new Date().toISOString();

    // 合并 impressions
    if (extraction.impressions?.length) {
      for (const imp of extraction.impressions) {
        if (!imp.label || imp.confidence < 0.3) continue;
        const existing = updated.impressions.find((i) => i.label === imp.label);
        if (existing) {
          existing.confidence = Math.min(0.95, existing.confidence + 0.06);
        } else if (updated.impressions.length < 15) {
          updated.impressions.push({
            label: imp.label.slice(0, 40),
            confidence: Math.min(0.95, imp.confidence),
            formedAt: now,
          });
          changes.push(`印象+:${imp.label.slice(0, 20)}`);
        }
      }
    }

    // 合并 threads
    if (extraction.threads?.length) {
      for (const th of extraction.threads) {
        if (!th.topic || th.urgency < 0.2) continue;
        const existing = updated.unresolvedThreads.find(
          (t) => t.topic === th.topic,
        );
        if (existing) {
          existing.urgency = Math.min(0.95, existing.urgency + 0.08);
        } else if (updated.unresolvedThreads.length < 10) {
          updated.unresolvedThreads.push({
            topic: th.topic.slice(0, 60),
            createdAt: now,
            urgency: Math.min(0.95, th.urgency),
          });
          changes.push(`线程+:${th.topic.slice(0, 20)}`);
        }
      }
    }

    // 衰减旧线程
    for (const thread of updated.unresolvedThreads) {
      thread.urgency = Math.max(0, thread.urgency - 0.03);
    }
    updated.unresolvedThreads = updated.unresolvedThreads.filter(
      (t) => t.urgency > 0.12,
    );

    // 清理低置信度印象
    updated.impressions = updated.impressions.filter((i) => i.confidence > 0.2);

    // 更新秘密暴露意愿
    const secretChange = this.updateSecretWillingness(updated, input);
    if (secretChange) changes.push(secretChange);

    return {
      updatedLedger: updated,
      hasChanges: changes.length > 0,
      changeSummary: changes.join('; ') || '无实质变化',
    };
  }

  // ── 秘密暴露意愿 ──────────────────────────────────────────────

  private updateSecretWillingness(
    ledger: NonNullable<PersonalityProfile['socialLedger']>,
    input: SocialLedgerUpdateInput,
  ): string | null {
    if (!ledger.secrets?.length) return null;

    let changed = false;
    for (const secret of ledger.secrets) {
      if (secret.revealedToUser) continue;

      let delta = 0;
      // 高信任 + 高依恋 → 更愿意暴露
      if (input.currentTrust > 0.6 && input.currentOxytocin > 0.5) {
        delta += 0.03;
      }
      // 正向情绪变化 → 更愿意暴露
      if (input.satisfactionDelta > 0.2) {
        delta += 0.02;
      }
      // 负向变化 → 更封闭
      if (input.satisfactionDelta < -0.2) {
        delta -= 0.02;
      }

      const old = secret.willingnessToReveal;
      secret.willingnessToReveal = Math.max(
        0,
        Math.min(1, secret.willingnessToReveal + delta),
      );
      if (Math.abs(secret.willingnessToReveal - old) > 0.001) changed = true;
    }

    return changed ? '秘密意愿调整' : null;
  }

  // ── 工具 ──────────────────────────────────────────────

  private cloneLedger(
    ledger: NonNullable<PersonalityProfile['socialLedger']>,
  ): NonNullable<PersonalityProfile['socialLedger']> {
    return {
      unresolvedThreads: ledger.unresolvedThreads.map((t) => ({
        topic: t.topic,
        createdAt: t.createdAt,
        urgency: t.urgency,
      })),
      impressions: ledger.impressions.map((i) => ({
        label: i.label,
        confidence: i.confidence,
        formedAt: i.formedAt,
      })),
      secrets: ledger.secrets.map((s) => ({
        content: s.content,
        revealedToUser: s.revealedToUser,
        willingnessToReveal: s.willingnessToReveal,
      })),
    };
  }
}
