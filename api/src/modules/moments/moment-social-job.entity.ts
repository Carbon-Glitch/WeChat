import { Entity, PrimaryColumn, Column, CreateDateColumn, Index } from 'typeorm';

@Entity('moment_social_jobs')
@Index(['postId'])
@Index(['scheduledAt'])
export class MomentSocialJobEntity {
  @PrimaryColumn()
  id: string;

  @Column()
  postId: string;

  @Column()
  characterId: string;

  /** 'like' | 'comment' | 'reply' */
  @Column()
  type: string;

  /** Scheduled execution time */
  @Column({ type: 'datetime' })
  scheduledAt: Date;

  /** Optional payload, e.g. target comment id for reply */
  @Column({ type: 'text', nullable: true })
  payload?: string | null;

  @CreateDateColumn()
  createdAt: Date;
}
