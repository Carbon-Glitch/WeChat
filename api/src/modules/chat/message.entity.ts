import { Entity, PrimaryColumn, Column, CreateDateColumn, DeleteDateColumn, Index, ManyToOne, JoinColumn } from 'typeorm';
import { ConversationEntity } from './conversation.entity';

@Entity('messages')
@Index(['conversationId'])
@Index(['senderId'])
export class MessageEntity {
  @PrimaryColumn()
  id: string;

  @Column()
  conversationId: string;

  @Column()
  senderType: string;

  @Column()
  senderId: string;

  @Column()
  senderName: string;

  @Column({ default: 'text' })
  type: string;

  @Column('text')
  text: string;

  @Column('text', { nullable: true })
  attachmentKind?: string | null;

  @Column('text', { nullable: true })
  attachmentPayload?: string | null;

  @ManyToOne(() => ConversationEntity, (conv) => conv.messages, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'conversationId' })
  conversation: ConversationEntity;

  @CreateDateColumn()
  createdAt: Date;

  @DeleteDateColumn()
  deletedAt: Date | null;

  @Column({ type: 'datetime', nullable: true })
  retractedAt?: Date | null;
}
