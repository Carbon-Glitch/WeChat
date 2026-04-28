import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UserEntity } from '../auth/user.entity';
import { CharacterEntity } from '../characters/character.entity';
import { MessageEntity } from '../chat/message.entity';
import { SystemConfigEntity } from '../config/config.entity';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import { resolveDatabasePath } from '../../database/database-path';
import { CharactersService } from '../characters/characters.service';
import { CharacterAvatarGenerationService } from '../characters/character-avatar-generation.service';
import { shouldAutoGenerateCharacterAvatar } from '../characters/character-avatar.types';
import { FriendshipEntity } from '../social/friendship.entity';

@Injectable()
export class AdminService {
  private readonly startTime = new Date();

  constructor(
    @InjectRepository(UserEntity)
    private userRepo: Repository<UserEntity>,
    @InjectRepository(CharacterEntity)
    private characterRepo: Repository<CharacterEntity>,
    @InjectRepository(MessageEntity)
    private messageRepo: Repository<MessageEntity>,
    @InjectRepository(SystemConfigEntity)
    private configRepo: Repository<SystemConfigEntity>,
    @InjectRepository(FriendshipEntity)
    private friendshipRepo: Repository<FriendshipEntity>,
    private readonly config: ConfigService,
    private readonly charactersService: CharactersService,
    private readonly characterAvatarGeneration: CharacterAvatarGenerationService,
  ) {}

  async getStats() {
    const [ownerCount, characterCount, totalMessages, aiMessages] =
      await Promise.all([
        this.userRepo.count(),
        this.characterRepo.count(),
        this.messageRepo.count(),
        this.messageRepo.count({ where: { senderType: 'character' } }),
      ]);

    return { ownerCount, characterCount, totalMessages, aiMessages };
  }

  getSystemInfo() {
    const dbPath = resolveDatabasePath(
      this.config.get<string>('DATABASE_PATH'),
    );
    let dbSizeBytes = 0;
    try {
      const stat = fs.statSync(dbPath);
      dbSizeBytes = stat.size;
    } catch {
      // ignore if file not accessible
    }

    const uptimeSeconds = Math.floor(
      (Date.now() - this.startTime.getTime()) / 1000,
    );

    return {
      version: process.env.npm_package_version ?? '0.0.0',
      nodeVersion: process.version,
      uptimeSeconds,
      dbSizeBytes,
      dbPath,
    };
  }

  async getConfig() {
    const entries = await this.configRepo.find();
    return Object.fromEntries(entries.map((e) => [e.key, e.value]));
  }

  async setConfig(key: string, value: string) {
    const existing = await this.configRepo.findOneBy({ key });
    if (existing) {
      existing.value = value;
      await this.configRepo.save(existing);
    } else {
      await this.configRepo.save(this.configRepo.create({ key, value }));
    }
    return { success: true };
  }

  async getFriendCharacterIds(): Promise<string[]> {
    const friendships = await this.friendshipRepo.find({
      select: ['characterId'],
      where: { status: 'friend' },
    });
    return friendships.map((f) => f.characterId);
  }

  findAllCharacters() {
    return this.characterRepo.find({ order: { name: 'ASC' } });
  }

  listCharacterPresets() {
    return this.charactersService.listCelebrityPresets();
  }

  installCharacterPreset(presetKey: string) {
    return this.charactersService.installCelebrityPreset(presetKey);
  }

  installCharacterPresetBatch(presetKeys: string[]) {
    return this.charactersService.installCelebrityPresetBatch(presetKeys);
  }

  async createCharacter(data: Partial<CharacterEntity>) {
    const nextData = { ...data };
    if (shouldAutoGenerateCharacterAvatar(nextData.avatar)) {
      nextData.avatar =
        await this.characterAvatarGeneration.ensureDefaultAvatar({
          characterId: nextData.id?.trim() || `char_${Date.now()}`,
          name: nextData.name?.trim() || '新角色',
          relationship: nextData.relationship?.trim() || '新朋友',
          relationshipType: nextData.relationshipType?.trim() || 'custom',
          sourceType: nextData.sourceType?.trim() || 'manual_admin',
          sourceKey: nextData.sourceKey?.trim() || null,
          expertDomains: nextData.expertDomains ?? [],
          occupation: nextData.profile?.identity?.occupation ?? '',
          background: nextData.profile?.identity?.background ?? '',
          motivation: nextData.profile?.identity?.motivation ?? '',
          worldview: nextData.profile?.identity?.worldview ?? '',
          emotionalTone: nextData.profile?.traits?.emotionalTone ?? 'grounded',
        });
    }
    const entity = this.characterRepo.create(nextData);
    return this.characterRepo.save(entity);
  }

  async updateCharacter(id: string, data: Partial<CharacterEntity>) {
    const nextData = { ...data };
    if (shouldAutoGenerateCharacterAvatar(nextData.avatar)) {
      const existing = await this.characterRepo.findOneBy({ id });
      nextData.avatar =
        await this.characterAvatarGeneration.ensureDefaultAvatar({
          characterId: id,
          name: nextData.name?.trim() || existing?.name?.trim() || '新角色',
          relationship:
            nextData.relationship?.trim() ||
            existing?.relationship?.trim() ||
            '新朋友',
          relationshipType:
            nextData.relationshipType?.trim() ||
            existing?.relationshipType?.trim() ||
            'custom',
          sourceType:
            nextData.sourceType?.trim() ||
            existing?.sourceType?.trim() ||
            'manual_admin',
          sourceKey:
            nextData.sourceKey?.trim() || existing?.sourceKey?.trim() || null,
          expertDomains:
            nextData.expertDomains ?? existing?.expertDomains ?? [],
          occupation:
            nextData.profile?.identity?.occupation ??
            existing?.profile?.identity?.occupation ??
            '',
          background:
            nextData.profile?.identity?.background ??
            existing?.profile?.identity?.background ??
            '',
          motivation:
            nextData.profile?.identity?.motivation ??
            existing?.profile?.identity?.motivation ??
            '',
          worldview:
            nextData.profile?.identity?.worldview ??
            existing?.profile?.identity?.worldview ??
            '',
          emotionalTone:
            nextData.profile?.traits?.emotionalTone ??
            existing?.profile?.traits?.emotionalTone ??
            'grounded',
        });
    }
    await this.characterRepo.update(id, nextData);
    return this.characterRepo.findOneBy({ id });
  }

  async deleteCharacter(id: string) {
    await this.charactersService.delete(id);
    return { success: true };
  }
}
