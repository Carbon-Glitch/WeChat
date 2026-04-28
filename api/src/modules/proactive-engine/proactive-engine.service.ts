import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, MoreThan } from 'typeorm';
import { ChatGateway } from '../chat/chat.gateway';
import { ChatService } from '../chat/chat.service';
import { CharacterEntity } from '../characters/character.entity';
import { CharactersService } from '../characters/characters.service';
import { materializeCharacterRuntimeProfile } from '../characters/character-runtime-state';
import { ConversationEntity } from '../chat/conversation.entity';
import { UrgeEvaluationService } from './urge-evaluation.service';
import { ProactiveMessageGeneratorService } from './proactive-message-generator.service';
import { ProactiveTriggerLogEntity } from './proactive-trigger-log.entity';

/**
 * Proactive Engine Service
 *
 * 核心引擎：定期评估所有角色的五维动机，对满足条件的角色生成并投递主动消息。
 *
 * 执行流程：
 * 1. 加载候选角色（online 或近期活跃）
 * 2. 排除 cooldown 中的角色
 * 3. 对每个角色计算五维 urge score
 * 4. 若 maxScore > threshold → 生成主动消息
 * 5. 通过 ChatGateway 投递
 * 6. 记录审计日志
 */

@Injectable()
export class ProactiveEngineService {
  private readonly logger = new Logger(ProactiveEngineService.name);

  constructor(
    private readonly urgeEvaluation: UrgeEvaluationService,
    private readonly messageGenerator: ProactiveMessageGeneratorService,
    private readonly characters: CharactersService,
    private readonly chatGateway: ChatGateway,
    private readonly chatService: ChatService,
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
    const candidates = await this.loadCandidateCharacters();
    let triggered = 0;
    const details: string[] = [];

    for (const char of candidates) {
      try {
        const result = await this.evaluateCharacter(char);
        if (
          result.triggered &&
          result.dimension &&
          typeof result.score === 'number'
        ) {
          triggered++;
          details.push(
            `${char.name}(${result.dimension}:${(result.score * 100).toFixed(0)}%)`,
          );
        }
      } catch (error) {
        this.logger.error(`主动引擎处理角色 ${char.name} 失败`, error);
      }
    }

    return { evaluated: candidates.length, triggered, details };
  }

  // ── 候选角色加载 ──────────────────────────────────────────────

  private async loadCandidateCharacters(): Promise<CharacterEntity[]> {
    // 加载 online 或 24h 内活跃的角色
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const all = await this.characters.findAll();

    return all.filter((char) => {
      if (char.isOnline) return true;
      if (char.lastActiveAt && char.lastActiveAt > twentyFourHoursAgo)
        return true;
      return false;
    });
  }

  // ── 单个角色评估 ──────────────────────────────────────────────

  private async evaluateCharacter(char: CharacterEntity): Promise<{
    triggered: boolean;
    dimension?: string;
    score?: number;
  }> {
    // 1. Cooldown 检查
    if (await this.isOnCooldown(char)) {
      return { triggered: false };
    }

    // 2. 获取 conversation 元数据
    const convId = `direct_${char.id}`;
    const conv = await this.convRepo.findOneBy({ id: convId });
    const convMeta = await this.getConversationMeta(convId);

    // 3. 获取 runtime profile
    const profile = materializeCharacterRuntimeProfile(char);
    if (!profile) {
      return { triggered: false };
    }

    // 4. 五维评分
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

    if (!urgeResult.shouldTrigger) {
      return { triggered: false };
    }

    // 5. 获取对话历史与可见窗口，让主动消息接得上之前的余温
    const threadContext =
      await this.chatService.getDirectThreadContextForCharacter(char.id, {
        historyLimit: 10,
      });

    // 6. 生成主动消息
    const messageResult = await this.messageGenerator.generate({
      profile,
      winningDimension: urgeResult.winningDimension!,
      urgeScores: urgeResult.scores,
      conversationHistory: threadContext.history,
      conversationId: convId,
      conversationTitle: conv?.title?.trim() || char.name,
      usageContext: {
        surface: 'app',
        scene: 'proactive_message',
        scopeType: 'conversation',
        scopeId: convId,
        scopeLabel: char.name,
        characterId: char.id,
        characterName: char.name,
        conversationId: convId,
      },
      lastContactAt: conv?.lastActivityAt ?? null,
      visibleCutoff: threadContext.visibleCutoff,
    });

    // 7. 投递消息
    await this.chatGateway.sendProactiveMessage(
      convId,
      char.id,
      char.name,
      messageResult.result.text,
    );

    // 8. 记录审计日志
    await this.logRepo.save({
      characterId: char.id,
      characterName: char.name,
      conversationId: convId,
      winningDimension: urgeResult.winningDimension!,
      urgeScores: urgeResult.scores,
      maxScore: urgeResult.maxScore,
      threshold: urgeResult.threshold,
      messageText: messageResult.result.text,
      tokensUsed: messageResult.result.tokensUsed,
      model: messageResult.result.model,
    });

    this.logger.log(
      `[Proactive] ${char.name} 主动触发: ${urgeResult.winningDimension}(${urgeResult.maxScore.toFixed(2)})`,
    );

    return {
      triggered: true,
      dimension: urgeResult.winningDimension!,
      score: urgeResult.maxScore,
    };
  }

  // ── Cooldown 检查 ──────────────────────────────────────────────

  private async isOnCooldown(char: CharacterEntity): Promise<boolean> {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    // 今日已发送数量
    const todayCount = await this.logRepo.count({
      where: {
        characterId: char.id,
        createdAt: MoreThan(todayStart),
      },
    });

    // 每日上限
    const dailyLimit =
      char.activityFrequency === 'high'
        ? 3
        : char.activityFrequency === 'low'
          ? 1
          : 2;
    if (todayCount >= dailyLimit) return true;

    // 最近一条是否在 2h 内
    const lastLog = await this.logRepo.findOne({
      where: { characterId: char.id },
      order: { createdAt: 'DESC' },
    });
    if (lastLog) {
      const hoursSince =
        (Date.now() - lastLog.createdAt.getTime()) / (1000 * 60 * 60);
      if (hoursSince < 2) return true;
    }

    return false;
  }

  // ── Conversation 元数据 ─────────────────────────────────────────

  private async getConversationMeta(convId: string): Promise<{
    lastContactAt: Date | null;
    messageCount: number;
    lastReplySatisfaction: number;
  }> {
    const conv = await this.convRepo.findOneBy({ id: convId });
    if (!conv) {
      return { lastContactAt: null, messageCount: 0, lastReplySatisfaction: 0 };
    }

    // 简化的消息计数
    // 实际可以从 MessageEntity 计数，但这里先简化
    return {
      lastContactAt: conv.lastActivityAt,
      messageCount: 0,
      lastReplySatisfaction: 0,
    };
  }
}
