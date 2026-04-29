import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ChatGateway } from '../chat/chat.gateway';
import { ChatService } from '../chat/chat.service';
import { CharacterEntity } from '../characters/character.entity';
import { CharactersService } from '../characters/characters.service';
import { materializeCharacterRuntimeProfile } from '../characters/character-runtime-state';
import { ConversationEntity } from '../chat/conversation.entity';
import {
  ConversationSemanticRecallService,
  cosineSimilarity,
} from '../chat/conversation-semantic-recall.service';
import { CharacterSemanticMemoryService } from '../ai/character-semantic-memory.service';
import { UrgeEvaluationService } from './urge-evaluation.service';
import { ProactiveMessageGeneratorService } from './proactive-message-generator.service';
import { ProactiveCandidatePoolService } from './proactive-candidate-pool.service';
import { ProactiveTriggerLogEntity } from './proactive-trigger-log.entity';
import {
  buildStructuredProactiveDeliveryPlan,
  normalizeStructuredProactiveMessages,
} from './proactive-delivery';

/**
 * Proactive Engine Service (Optimized)
 *
 * 三层漏斗主动引擎：
 * Layer 1: 候选池管理 — 排除 cooldown、分层评估频率
 * Layer 2: 事件驱动优先 — 用户行为触发插队
 * Layer 3: 语义验证 — 多角色同时满足时用 embedding 选最相关的
 *
 * 全局约束：每小时最多 2 条主动消息（所有角色合计）
 */

interface EvaluatedCandidate {
  character: CharacterEntity;
  profile: ReturnType<typeof materializeCharacterRuntimeProfile>;
  urgeResult: {
    scores: import('./urge-evaluation.service').UrgeScores;
    maxScore: number;
    winningDimension:
      | keyof import('./urge-evaluation.service').UrgeScores
      | null;
    threshold: number;
    shouldTrigger: boolean;
  };
  convId: string;
  conv: ConversationEntity | null;
  lastContactAt: Date | null;
}

@Injectable()
export class ProactiveEngineService {
  private readonly logger = new Logger(ProactiveEngineService.name);

  constructor(
    private readonly urgeEvaluation: UrgeEvaluationService,
    private readonly messageGenerator: ProactiveMessageGeneratorService,
    private readonly characters: CharactersService,
    private readonly chatGateway: ChatGateway,
    private readonly chatService: ChatService,
    private readonly candidatePool: ProactiveCandidatePoolService,
    private readonly semanticRecall: ConversationSemanticRecallService,
    private readonly characterSemanticMemory: CharacterSemanticMemoryService,
    @InjectRepository(ProactiveTriggerLogEntity)
    private readonly logRepo: Repository<ProactiveTriggerLogEntity>,
    @InjectRepository(ConversationEntity)
    private readonly convRepo: Repository<ConversationEntity>,
  ) {}

  /**
   * 主入口：评估并触发主动消息
   * 由 Scheduler 每 5 分钟调用一次
   */
  async evaluateAndTrigger(): Promise<{
    evaluated: number;
    triggered: number;
    details: string[];
  }> {
    // 1. 获取候选角色（三层漏斗前两层）
    const allChars = await this.characters.findAll();
    const pool = await this.candidatePool.getCandidates(allChars);

    if (pool.hourlyCapReached) {
      this.logger.debug(
        `全局每小时上限已达 (${pool.hourlyCount}/${2})，跳过本轮`,
      );
      return { evaluated: 0, triggered: 0, details: [] };
    }

    if (!pool.candidates.length) {
      return { evaluated: 0, triggered: 0, details: [] };
    }

    // 2. 逐个评估 urge（轻量计算，不涉及 LLM）
    const evaluated: EvaluatedCandidate[] = [];
    for (const char of pool.candidates) {
      try {
        const result = await this.evaluateCharacterUrge(char);
        if (result) evaluated.push(result);
      } catch (error) {
        this.logger.warn(` urge 评估失败: ${char.name}`, error);
      }
    }

    // 3. 筛选出满足触发条件的
    const triggerable = evaluated.filter((e) => e.urgeResult.shouldTrigger);

    // 4. 如果多个角色同时满足，用 embedding 语义验证选出最相关的
    const winners = await this.selectWinnersBySemanticRelevance(triggerable);

    // 5. 生成并投递（限制数量，避免超过全局上限）
    const remainingCap = 2 - pool.hourlyCount;
    const toTrigger = winners.slice(0, remainingCap);
    let triggered = 0;
    const details: string[] = [];

    for (const winner of toTrigger) {
      try {
        const sent = await this.triggerProactiveMessage(winner);
        if (sent) {
          triggered++;
          details.push(
            `${winner.character.name}(${winner.urgeResult.winningDimension}:${(winner.urgeResult.maxScore * 100).toFixed(0)}%)`,
          );
          this.candidatePool.recordEvaluation(winner.character);
        }
      } catch (error) {
        this.logger.error(`主动消息投递失败: ${winner.character.name}`, error);
      }
    }

    // 记录未触发但已评估的角色，更新调度
    for (const ev of evaluated) {
      if (!toTrigger.some((w) => w.character.id === ev.character.id)) {
        this.candidatePool.recordEvaluation(ev.character);
      }
    }

    return { evaluated: evaluated.length, triggered, details };
  }

  // ── 轻量 urge 评估 ──────────────────────────────────────────

  private async evaluateCharacterUrge(
    char: CharacterEntity,
  ): Promise<EvaluatedCandidate | null> {
    // Cooldown 检查（双保险，候选池已筛但再确认）
    if (await this.candidatePool.isCharacterCooldown(char)) {
      return null;
    }

    const convId = `direct_${char.id}`;
    const conv = await this.convRepo.findOneBy({ id: convId });
    const convMeta = await this.getConversationMeta(convId);

    const profile = materializeCharacterRuntimeProfile(char);
    if (!profile) return null;

    const now = new Date();
    const urgeResult = this.urgeEvaluation.evaluate({
      profile,
      character: char,
      conversationMeta: convMeta,
      timeContext: {
        hour: now.getHours(),
        isWeekend: now.getDay() === 0 || now.getDay() === 6,
      },
    });

    return {
      character: char,
      profile,
      urgeResult,
      convId,
      conv,
      lastContactAt: conv?.lastActivityAt ?? null,
    };
  }

  // ── Embedding 语义相关性筛选 ────────────────────────────────

  /**
   * 当多个角色同时满足触发条件时，用 embedding 选出和世界/用户当前语境
   * 最语义相关的 1-2 个角色，避免"群发感"。
   */
  private async selectWinnersBySemanticRelevance(
    candidates: EvaluatedCandidate[],
  ): Promise<EvaluatedCandidate[]> {
    if (candidates.length <= 1) return candidates;
    if (candidates.length === 2) return candidates; // 2 个同时触发是可接受的

    // 构建一个"世界上下文查询"：当前时间 + 用户最近活动摘要
    const worldQuery = this.buildWorldContextQuery();

    try {
      const queryVector = await this.semanticRecall.embedText(worldQuery);

      // 对每个候选角色，用其获胜维度的描述 + 最近对话主题构建 embedding
      const scored = await Promise.all(
        candidates.map(async (c) => {
          const charQuery = this.buildCharacterContextQuery(c);
          try {
            const charVector = await this.semanticRecall.embedText(charQuery);
            const score = cosineSimilarity(queryVector, charVector);
            return { candidate: c, score };
          } catch {
            return { candidate: c, score: c.urgeResult.maxScore }; // fallback 到 urge score
          }
        }),
      );

      scored.sort((a, b) => b.score - a.score);
      // 取 top 2，但要求语义相关度 > 0.5
      const winners = scored
        .filter((s) => s.score > 0.5)
        .slice(0, 2)
        .map((s) => s.candidate);

      if (winners.length === 0) {
        // 如果 embedding 都不相关，fallback 到 urge score 最高的 1 个
        return [
          candidates.sort(
            (a, b) => b.urgeResult.maxScore - a.urgeResult.maxScore,
          )[0],
        ];
      }

      return winners;
    } catch (error) {
      this.logger.warn('Embedding 语义筛选失败，fallback 到 urge score', error);
      return candidates
        .sort((a, b) => b.urgeResult.maxScore - a.urgeResult.maxScore)
        .slice(0, 2);
    }
  }

  private buildWorldContextQuery(): string {
    const now = new Date();
    const hour = now.getHours();
    const timeOfDay =
      hour < 6
        ? '深夜'
        : hour < 9
          ? '早晨'
          : hour < 12
            ? '上午'
            : hour < 14
              ? '中午'
              : hour < 18
                ? '下午'
                : hour < 22
                  ? '晚上'
                  : '深夜';

    return `当前时间：${timeOfDay}。用户可能正在做什么？什么话题最相关？`;
  }

  private buildCharacterContextQuery(c: EvaluatedCandidate): string {
    const dimLabels: Record<string, string> = {
      emotionalRegulation: '情绪调节需要倾诉',
      rewardSeeking: '渴望正向互动和反馈',
      relationshipMaintenance: '想维系关系保持联系',
      informationSharing: '有有趣内容想分享',
      identityVerification: '想确认自己在对方心里的位置',
    };
    const dimLabel =
      dimLabels[c.urgeResult.winningDimension ?? ''] ?? '想联系用户';
    const hoursSince = c.lastContactAt
      ? Math.round((Date.now() - c.lastContactAt.getTime()) / (1000 * 60 * 60))
      : '很久';

    return `${c.character.name} ${dimLabel}，距离上次联系 ${hoursSince} 小时，亲密度 ${c.character.intimacyLevel}`;
  }

  // ── 消息生成与投递 ──────────────────────────────────────────

  private async triggerProactiveMessage(
    winner: EvaluatedCandidate,
  ): Promise<boolean> {
    // 确保语义记忆缓存已加载
    try {
      await this.characterSemanticMemory.load(winner.character);
    } catch {
      // 加载失败不阻塞
    }

    const threadContext =
      await this.chatService.getDirectThreadContextForCharacter(
        winner.character.id,
        {
          historyLimit: 10,
        },
      );

    const messageResult = await this.messageGenerator.generate({
      profile: winner.profile!,
      winningDimension: winner.urgeResult.winningDimension!,
      urgeScores: winner.urgeResult.scores,
      conversationHistory: threadContext.history,
      conversationId: winner.convId,
      conversationTitle: winner.conv?.title?.trim() || winner.character.name,
      usageContext: {
        surface: 'app',
        scene: 'proactive_message',
        scopeType: 'conversation',
        scopeId: winner.convId,
        scopeLabel: winner.character.name,
        characterId: winner.character.id,
        characterName: winner.character.name,
        conversationId: winner.convId,
      },
      lastContactAt: winner.lastContactAt,
      visibleCutoff: threadContext.visibleCutoff,
    });

    const messages = normalizeStructuredProactiveMessages({
      result: messageResult.result,
      maxMessages: 3,
    });
    if (messages.length === 0) {
      return false;
    }

    const deliveryPlan = buildStructuredProactiveDeliveryPlan({
      character: winner.character,
      profile: winner.profile!,
      result: messageResult.result,
      messages,
    });

    await this.chatGateway.sendStructuredProactiveMessages({
      conversationId: winner.convId,
      characterId: winner.character.id,
      characterName: winner.character.name,
      messages,
      deliveryPlan,
    });

    await this.logRepo.save({
      characterId: winner.character.id,
      characterName: winner.character.name,
      conversationId: winner.convId,
      winningDimension: winner.urgeResult.winningDimension!,
      urgeScores: winner.urgeResult.scores,
      maxScore: winner.urgeResult.maxScore,
      threshold: winner.urgeResult.threshold,
      messageText: messages.join('\n'),
      tokensUsed: messageResult.result.tokensUsed,
      model: messageResult.result.model,
    });

    this.logger.log(
      `[Proactive] ${winner.character.name} 主动触发: ${winner.urgeResult.winningDimension}(${winner.urgeResult.maxScore.toFixed(2)})`,
    );

    return true;
  }

  // ── Conversation 元数据 ─────────────────────────────────────

  private async getConversationMeta(convId: string): Promise<{
    lastContactAt: Date | null;
    messageCount: number;
    lastReplySatisfaction: number;
  }> {
    const conv = await this.convRepo.findOneBy({ id: convId });
    if (!conv) {
      return { lastContactAt: null, messageCount: 0, lastReplySatisfaction: 0 };
    }
    return {
      lastContactAt: conv.lastActivityAt,
      messageCount: 0,
      lastReplySatisfaction: 0,
    };
  }
}
