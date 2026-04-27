import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { AiModule } from './modules/ai/ai.module';
import { ChatModule } from './modules/chat/chat.module';
import { CharactersModule } from './modules/characters/characters.module';
import { MomentsModule } from './modules/moments/moments.module';
import { AuthModule } from './modules/auth/auth.module';
import { SystemConfigModule } from './modules/config/config.module';
import { SocialModule } from './modules/social/social.module';
import { ModerationModule } from './modules/moderation/moderation.module';
import { FeedModule } from './modules/feed/feed.module';
import { GamesModule } from './modules/games/games.module';
import { OfficialAccountsModule } from './modules/official-accounts/official-accounts.module';
import { WorldModule } from './modules/world/world.module';
import { SchedulerModule } from './modules/scheduler/scheduler.module';
import { NarrativeModule } from './modules/narrative/narrative.module';
import { AdminModule } from './modules/admin/admin.module';
import { CloudRuntimeModule } from './modules/cloud-runtime/cloud-runtime.module';
import { SystemModule } from './modules/system/system.module';
import { ActionRuntimeModule } from './modules/action-runtime/action-runtime.module';
import { CyberAvatarModule } from './modules/cyber-avatar/cyber-avatar.module';
import { NeedDiscoveryModule } from './modules/need-discovery/need-discovery.module';
import { RealWorldSyncModule } from './modules/real-world-sync/real-world-sync.module';
import { FollowupRuntimeModule } from './modules/followup-runtime/followup-runtime.module';
import { InferenceModule } from './modules/inference/inference.module';
import { ReminderRuntimeModule } from './modules/reminder-runtime/reminder-runtime.module';

import { ALL_ENTITIES } from './data-source';
import {
  prepareDatabasePath,
  resolveApiPath,
  resolveRepoPath,
} from './database/database-path';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [resolveApiPath('.env'), resolveRepoPath('.env')],
    }),
    ScheduleModule.forRoot(),
    EventEmitterModule.forRoot(),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'better-sqlite3',
        database: prepareDatabasePath(config.get<string>('DATABASE_PATH')),
        entities: ALL_ENTITIES,
        synchronize: config.get('NODE_ENV') !== 'production',
        migrations: [__dirname + '/migrations/**/*{.ts,.js}'],
        migrationsRun: false,
      }),
    }),
    AiModule,
    AuthModule,
    ChatModule,
    CharactersModule,
    MomentsModule,
    SystemConfigModule,
    SocialModule,
    ModerationModule,
    FeedModule,
    GamesModule,
    OfficialAccountsModule,
    WorldModule,
    SchedulerModule,
    NarrativeModule,
    NeedDiscoveryModule,
    AdminModule,
    ActionRuntimeModule,
    CyberAvatarModule,
    RealWorldSyncModule,
    FollowupRuntimeModule,
    ReminderRuntimeModule,
    InferenceModule,
    CloudRuntimeModule,
    SystemModule,
  ],
})
export class AppModule {}
