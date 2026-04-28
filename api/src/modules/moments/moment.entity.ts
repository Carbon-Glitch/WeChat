import { Entity, PrimaryColumn, Column, CreateDateColumn } from 'typeorm';

type LegacyMomentInteraction = {
  characterId: string;
  characterName: string;
  type: 'like' | 'comment';
  commentText?: string;
  createdAt: Date;
};

@Entity('moments')
export class MomentEntity {
  @PrimaryColumn()
  id: string;

  @Column()
  authorId: string;

  @Column()
  authorName: string;

  @Column()
  authorAvatar: string;

  @Column('text')
  text: string;

  @Column({ nullable: true })
  location?: string;

  @Column('simple-json')
  interactions: LegacyMomentInteraction[];

  @CreateDateColumn()
  postedAt: Date;
}
