import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
} from 'typeorm';

/**
 * Proactive Trigger Log — 主动触发审计日志
 *
 * 记录每次 NPC 主动发消息的完整决策链路，用于：
 * - 调试和优化 urge 评分算法
 * - 分析角色主动行为模式
 * - 防止骚扰（cooldown 和上限控制）
 */

@Entity('proactive_trigger_logs')
export class ProactiveTriggerLogEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  characterId: string;

  @Column()
  characterName: string;

  @Column()
  conversationId: string;

  /** 获胜的动机维度 */
  @Column()
  winningDimension: string;

  /** 五维分数 JSON */
  @Column('simple-json')
  urgeScores: {
    emotionalRegulation: number;
    rewardSeeking: number;
    relationshipMaintenance: number;
    informationSharing: number;
    identityVerification: number;
  };

  /** 获胜分数 */
  @Column('float')
  maxScore: number;

  /** 触发阈值 */
  @Column('float')
  threshold: number;

  /** 生成的消息内容 */
  @Column('text')
  messageText: string;

  /** 消息 tokens 消耗 */
  @Column({ default: 0 })
  tokensUsed: number;

  /** 使用的模型 */
  @Column({ nullable: true })
  model?: string;

  /** 触发时间 */
  @CreateDateColumn()
  createdAt: Date;
}
