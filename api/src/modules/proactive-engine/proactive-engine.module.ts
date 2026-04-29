import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChatModule } from '../chat/chat.module';
import { AiModule } from '../ai/ai.module';
import { CharactersModule } from '../characters/characters.module';
import { EventsModule } from '../events/events.module';
import { ProactiveEngineService } from './proactive-engine.service';
import { ProactiveCandidatePoolService } from './proactive-candidate-pool.service';
import { UrgeEvaluationService } from './urge-evaluation.service';
import { ProactiveMessageGeneratorService } from './proactive-message-generator.service';
import { ProactiveTriggerLogEntity } from './proactive-trigger-log.entity';
import { ConversationEntity } from '../chat/conversation.entity';
import { FriendshipOnboardingService } from './friendship-onboarding.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([ProactiveTriggerLogEntity, ConversationEntity]),
    forwardRef(() => ChatModule),
    forwardRef(() => AiModule),
    CharactersModule,
    EventsModule,
  ],
  providers: [
    ProactiveEngineService,
    ProactiveCandidatePoolService,
    UrgeEvaluationService,
    ProactiveMessageGeneratorService,
    FriendshipOnboardingService,
  ],
  exports: [ProactiveEngineService, ProactiveCandidatePoolService],
})
export class ProactiveEngineModule {}
