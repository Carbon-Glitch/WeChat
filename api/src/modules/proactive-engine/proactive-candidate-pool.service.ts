import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Repository } from 'typeorm';
import { CharacterEntity } from '../characters/character.entity';
import { ProactiveTriggerLogEntity } from './proactive-trigger-log.entity';
import { EventBusService, AppEvents } from '../events/event-bus.service';

/**
 * Proactive Candidate Pool Service
 *
 * 三层漏斗的第一层 + 第二层：候选池管理 + 分层评估频率。
 *
 * 解决全量扫描的性能问题：
 * - 不是每 5 分钟评估所有角色
 * - 而是按亲密度/活跃度分层，高亲密高频评估，低亲密低频评估
 * - 事件驱动的角色优先插队
 * - 全局每小时最多 2 条主动消息
 */

export type ProactiveEventType =
  | 'owner_moment_posted'      // 用户发朋友圈
  | 'owner_online'             // 用户上线
  | 'character_state_spike'    // 角色状态突变（情绪/能量大幅变化）
  | 'conversation_ended'       // 对话刚结束
  | 'world_event'              // 世界事件（节日/天气等）
  | 'reminder_due';            // 提醒到期

interface QueuedEvent {
  characterId?: string; // undefined = 全局事件，影响所有角色
  eventType: ProactiveEventType;
  priority: number; // 0-1, 越高越优先
  timestamp: number;
}

interface CharacterSchedule {
  nextEvaluateAt: number;
  tier: 'A' | 'B' | 'C';
}

const GLOBAL_HOURLY_CAP = 2;
const COOLDOWN_HOURS = 2;

@Injectable()
export class ProactiveCandidatePoolService {
  private readonly logger = new Logger(ProactiveCandidatePoolService.name);
  private readonly schedule = new Map<string, CharacterSchedule>();
  private readonly eventQueue: QueuedEvent[] = [];

  private globalEventBoostUntil = 0;

  constructor(
    @InjectRepository(ProactiveTriggerLogEntity)
    private readonly logRepo: Repository<ProactiveTriggerLogEntity>,
    private readonly eventBus: EventBusService,
  ) {
    // 监听事件驱动触发源
    this.eventBus.on(AppEvents.USER_POSTED_MOMENT, () => {
      this.handleUserPostedMoment();
    });
    this.eventBus.on(AppEvents.USER_SENT_MESSAGE, () => {
      this.handleUserSentMessage();
    });
  }

  private handleUserPostedMoment() {
    // 用户发朋友圈后 5 分钟内，所有角色的评估间隔减半
    this.globalEventBoostUntil = Date.now() + 5 * 60 * 1000;
    this.logger.debug('事件驱动: 用户发朋友圈，激活全局评估加速');
  }

  private handleUserSentMessage() {
    // 用户发送消息后 3 分钟内，评估间隔微调
    this.globalEventBoostUntil = Math.max(
      this.globalEventBoostUntil,
      Date.now() + 3 * 60 * 1000,
    );
  }

  /**
   * 获取当前应该评估的角色列表
   *
   * 流程：
   * 1. 检查全局每小时上限
   * 2. 处理事件队列（高优先级角色）
   * 3. 按分层频率筛选常规角色
   * 4. 排除 cooldown 和日上限
   * 5. 限制每次评估数量（最多 5 个）
   */
  async getCandidates(
    allCharacters: CharacterEntity[],
  ): Promise<{
    candidates: CharacterEntity[];
    eventDriven: CharacterEntity[];
    regular: CharacterEntity[];
    hourlyCount: number;
    hourlyCapReached: boolean;
  }> {
    const hourlyCount = await this.getHourlyTriggerCount();
    if (hourlyCount >= GLOBAL_HOURLY_CAP) {
      return {
        candidates: [],
        eventDriven: [],
        regular: [],
        hourlyCount,
        hourlyCapReached: true,
      };
    }

    const now = Date.now();
    const charMap = new Map(allCharacters.map((c) => [c.id, c]));

    // ── 事件驱动角色（优先）─
    const eventChars = this.drainEventQueue(now, charMap);

    // ── 常规分层评估角色 ─
    const regularChars = this.selectRegularCandidates(allCharacters, now, charMap);

    // ── 合并去重，限制数量 ─
    const seen = new Set<string>();
    const candidates: CharacterEntity[] = [];

    for (const char of [...eventChars, ...regularChars]) {
      if (seen.has(char.id)) continue;
      if (candidates.length >= 5) break;
      seen.add(char.id);
      candidates.push(char);
    }

    return {
      candidates,
      eventDriven: eventChars,
      regular: regularChars.filter((c) => !eventChars.some((e) => e.id === c.id)),
      hourlyCount,
      hourlyCapReached: false,
    };
  }

  /**
   * 记录某角色已被评估，更新调度表
   */
  recordEvaluation(char: CharacterEntity): void {
    const tier = this.resolveTier(char);
    const intervalMs = this.getTierIntervalMs(tier);
    this.schedule.set(char.id, {
      nextEvaluateAt: Date.now() + intervalMs,
      tier,
    });
  }

  /**
   * 推送事件驱动的触发请求
   *
   * 由外部系统调用（如朋友圈发布、用户上线等）
   */
  pushEvent(
    characterId: string,
    eventType: ProactiveEventType,
    priority: number = 0.5,
  ): void {
    this.eventQueue.push({
      characterId,
      eventType,
      priority: Math.min(1, Math.max(0, priority)),
      timestamp: Date.now(),
    });

    // 保持队列大小合理
    if (this.eventQueue.length > 100) {
      this.eventQueue.sort((a, b) => b.priority - a.priority);
      this.eventQueue.splice(50);
    }
  }

  // ── 内部方法 ──────────────────────────────────────────────

  private drainEventQueue(
    now: number,
    charMap: Map<string, CharacterEntity>,
  ): CharacterEntity[] {
    // 只处理 30 分钟内的事件
    const cutoff = now - 30 * 60 * 1000;
    const validEvents = this.eventQueue.filter((e) => e.timestamp >= cutoff);
    this.eventQueue.length = 0;
    this.eventQueue.push(...validEvents);

    // 按优先级排序，取前 3 个
    validEvents.sort((a, b) => b.priority - a.priority);
    const selected = validEvents.slice(0, 3);

    // 从队列中移除已选中的
    for (const e of selected) {
      const idx = this.eventQueue.findIndex(
        (q) => q.characterId === e.characterId && q.timestamp === e.timestamp,
      );
      if (idx !== -1) this.eventQueue.splice(idx, 1);
    }

    const result: CharacterEntity[] = [];
    for (const event of selected) {
      if (!event.characterId) continue;
      const char = charMap.get(event.characterId);
      if (!char) continue;
      result.push(char);
    }
    return result;
  }

  private selectRegularCandidates(
    allCharacters: CharacterEntity[],
    now: number,
    charMap: Map<string, CharacterEntity>,
  ): CharacterEntity[] {
    const result: CharacterEntity[] = [];
    const eventBoost = now < this.globalEventBoostUntil;

    for (const char of allCharacters) {
      // 必须是 online 或 48h 内活跃
      if (!this.isCharacterActive(char)) continue;

      const schedule = this.schedule.get(char.id);
      if (schedule) {
        const normalInterval = this.getTierIntervalMs(schedule.tier);
        const effectiveInterval = eventBoost ? normalInterval * 0.5 : normalInterval;
        const lastEvaluatedAt = schedule.nextEvaluateAt - normalInterval;
        if (now - lastEvaluatedAt < effectiveInterval) {
          continue; // 还没到评估时间（考虑事件加速）
        }
      }

      result.push(char);
    }

    return result;
  }

  private isCharacterActive(char: CharacterEntity): boolean {
    if (char.isOnline) return true;
    if (char.lastActiveAt) {
      const hoursSince =
        (Date.now() - char.lastActiveAt.getTime()) / (1000 * 60 * 60);
      return hoursSince < 48;
    }
    return false;
  }

  private resolveTier(char: CharacterEntity): 'A' | 'B' | 'C' {
    const intimacy = char.intimacyLevel ?? 0;
    const freq = char.activityFrequency;

    if (intimacy > 70 || freq === 'high') return 'A';
    if (intimacy < 30 || freq === 'low') return 'C';
    return 'B';
  }

  private getTierIntervalMs(tier: 'A' | 'B' | 'C'): number {
    // Tier A: 5 分钟, B: 15 分钟, C: 30 分钟
    const minutes = tier === 'A' ? 5 : tier === 'B' ? 15 : 30;
    return minutes * 60 * 1000;
  }

  private async getHourlyTriggerCount(): Promise<number> {
    const hourStart = new Date();
    hourStart.setMinutes(0, 0, 0);
    return this.logRepo.count({
      where: { createdAt: MoreThan(hourStart) },
    });
  }

  /**
   * 检查角色是否在 cooldown 中（2h 内触发过）或已达日上限
   */
  async isCharacterCooldown(char: CharacterEntity): Promise<boolean> {
    // 最近 2h 内是否有触发记录
    const twoHoursAgo = new Date(Date.now() - COOLDOWN_HOURS * 60 * 60 * 1000);
    const recentCount = await this.logRepo.count({
      where: {
        characterId: char.id,
        createdAt: MoreThan(twoHoursAgo),
      },
    });
    if (recentCount > 0) return true;

    // 今日是否已达上限
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const dailyLimit =
      char.activityFrequency === 'high' ? 3 : char.activityFrequency === 'low' ? 1 : 2;
    const todayCount = await this.logRepo.count({
      where: {
        characterId: char.id,
        createdAt: MoreThan(todayStart),
      },
    });
    if (todayCount >= dailyLimit) return true;

    return false;
  }
}
