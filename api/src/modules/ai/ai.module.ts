import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiOrchestratorService } from './ai-orchestrator.service';
import { AiSpeechAssetsService } from './ai-speech-assets.service';
import { AiController } from './ai.controller';
import { PromptBuilderService } from './prompt-builder.service';
import { ReplyLogicRulesService } from './reply-logic-rules.service';
import { MomentGenerationContextService } from './moment-generation-context.service';
import { ChatTurnAgentService } from './chat-turn-agent.service';
import { EmotionalCouplingService } from './emotional-coupling.service';
import { SocialLedgerUpdaterService } from './social-ledger-updater.service';
import { CharacterSemanticMemoryService } from './character-semantic-memory.service';
import { SystemConfigModule } from '../config/config.module';
import { WorldModule } from '../world/world.module';
import { ChatModule } from '../chat/chat.module';
import { AiUsageLedgerEntity } from '../analytics/ai-usage-ledger.entity';
import { AiUsageLedgerService } from '../analytics/ai-usage-ledger.service';
import { CharacterEntity } from '../characters/character.entity';
import { ConversationEntity } from '../chat/conversation.entity';
import { GroupEntity } from '../chat/group.entity';
import { MessageEntity } from '../chat/message.entity';
import { InferenceModule } from '../inference/inference.module';

@Module({
  imports: [
    SystemConfigModule,
    InferenceModule,
    forwardRef(() => ChatModule),
    forwardRef(() => WorldModule),
    TypeOrmModule.forFeature([
      AiUsageLedgerEntity,
      CharacterEntity,
      ConversationEntity,
      GroupEntity,
      MessageEntity,
    ]),
  ],
  controllers: [AiController],
  providers: [
    AiOrchestratorService,
    AiSpeechAssetsService,
    PromptBuilderService,
    ReplyLogicRulesService,
    AiUsageLedgerService,
    MomentGenerationContextService,
    ChatTurnAgentService,
    EmotionalCouplingService,
    SocialLedgerUpdaterService,
    CharacterSemanticMemoryService,
  ],
  exports: [
    AiOrchestratorService,
    AiSpeechAssetsService,
    PromptBuilderService,
    ReplyLogicRulesService,
    AiUsageLedgerService,
    MomentGenerationContextService,
    ChatTurnAgentService,
    EmotionalCouplingService,
    SocialLedgerUpdaterService,
    CharacterSemanticMemoryService,
  ],
})
export class AiModule {}
