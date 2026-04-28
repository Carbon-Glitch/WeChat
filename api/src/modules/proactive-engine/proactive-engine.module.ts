import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChatModule } from '../chat/chat.module';
import { AiModule } from '../ai/ai.module';
import { CharactersModule } from '../characters/characters.module';
import { ProactiveEngineService } from './proactive-engine.service';
import { UrgeEvaluationService } from './urge-evaluation.service';
import { ProactiveMessageGeneratorService } from './proactive-message-generator.service';
import { ProactiveTriggerLogEntity } from './proactive-trigger-log.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([ProactiveTriggerLogEntity]),
    forwardRef(() => ChatModule),
    forwardRef(() => AiModule),
    CharactersModule,
  ],
  providers: [
    ProactiveEngineService,
    UrgeEvaluationService,
    ProactiveMessageGeneratorService,
  ],
  exports: [ProactiveEngineService],
})
export class ProactiveEngineModule {}
