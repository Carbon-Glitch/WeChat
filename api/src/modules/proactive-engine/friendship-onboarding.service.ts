import { Injectable, Logger } from '@nestjs/common';
import { AiOrchestratorService } from '../ai/ai-orchestrator.service';
import type { GenerateReplyResult } from '../ai/ai.types';
import { buildInnerStateNarrative } from '../ai/npc-inner-state-narrative';
import { buildNpcStatePromptSection } from '../ai/npc-state-vector';
import { ChatGateway } from '../chat/chat.gateway';
import { ChatService } from '../chat/chat.service';
import { CharactersService } from '../characters/characters.service';
import { AppEvents, EventBusService } from '../events/event-bus.service';
import {
  buildStructuredProactiveDeliveryPlan,
  normalizeStructuredProactiveMessages,
} from './proactive-delivery';

type FriendshipAcceptedEvent = {
  requestId: string;
  characterId: string;
  ownerId: string;
  acceptedAt: Date;
  characterName?: string;
  triggerScene?: string | null;
  requestGreeting?: string | null;
  initiator?: 'user' | 'character' | 'system';
};

@Injectable()
export class FriendshipOnboardingService {
  private readonly logger = new Logger(FriendshipOnboardingService.name);

  constructor(
    private readonly eventBus: EventBusService,
    private readonly ai: AiOrchestratorService,
    private readonly chatGateway: ChatGateway,
    private readonly chatService: ChatService,
    private readonly characters: CharactersService,
  ) {
    this.eventBus.on(AppEvents.FRIEND_REQUEST_ACCEPTED, (payload) => {
      void this.handleAccepted(payload as FriendshipAcceptedEvent);
    });
  }

  private async handleAccepted(event: FriendshipAcceptedEvent) {
    try {
      const character = await this.characters.findById(event.characterId);
      if (!character) {
        return;
      }

      const profile =
        (await this.characters.getRuntimeProfileFromCharacter(character)) ??
        character.profile;
      if (!profile) {
        return;
      }

      const conversation = await this.chatService.getOrCreateConversation(
        event.characterId,
      );
      if (await this.hasUserFacingConversationStarted(conversation.id)) {
        return;
      }

      const result = await this.generateOnboardingReply({
        event,
        character,
        profile,
        currentActivity: character.currentActivity,
      });

      if (await this.hasUserFacingConversationStarted(conversation.id)) {
        return;
      }

      const messages = normalizeStructuredProactiveMessages({
        result,
        maxMessages: 3,
      });
      if (messages.length === 0) {
        return;
      }

      const deliveryPlan = buildStructuredProactiveDeliveryPlan({
        character,
        profile,
        result,
        messages,
      });

      await this.chatGateway.sendStructuredProactiveMessages({
        conversationId: conversation.id,
        characterId: character.id,
        characterName: character.name,
        messages,
        deliveryPlan,
      });
    } catch (error) {
      this.logger.warn('Failed to deliver friendship onboarding touchpoint', {
        characterId: event.characterId,
        requestId: event.requestId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async hasUserFacingConversationStarted(conversationId: string) {
    const messages = await this.chatService.getMessages(conversationId);
    return messages.some((message) => message.senderType !== 'system');
  }

  private async generateOnboardingReply(input: {
    event: FriendshipAcceptedEvent;
    character: NonNullable<Awaited<ReturnType<CharactersService['findById']>>>;
    profile: NonNullable<
      Awaited<ReturnType<CharactersService['getRuntimeProfileFromCharacter']>>
    >;
    currentActivity?: string | null;
  }): Promise<GenerateReplyResult> {
    const extraSystemPromptSections = [
      buildInnerStateNarrative(input.profile),
      buildNpcStatePromptSection(input.profile),
      `<friendship_onboarding_contract>
场景：用户刚刚和你成为好友。你正处在“要不要主动冒第一句话”的瞬间。

这不是必须开口的任务。你可以完全不说话；如果你此刻不想开口，用 behavior=IGNORE 且 messages 为空。

如果要说：
- 最多 3 条消息，每条都要像一个真实微信气泡，不能为了拆分而拆分
- 不要像客服欢迎语，不要“你好/很高兴认识你/请多关照”这种模板
- 不要重复好友申请里已经说过的话
- 不要一上来把自己整个人设讲完
- 只发你此刻真的会发出的那 1-3 句

这个场景不适合 SILENT、ESSAY、RETRACT；不想说话时直接 IGNORE。
</friendship_onboarding_contract>`,
    ].filter((value): value is string => Boolean(value));

    return this.ai.generateReply({
      profile: input.profile,
      conversationHistory: [],
      userMessage: this.buildOnboardingUserPrompt(
        input.event,
        input.character,
        input.profile,
      ),
      chatContext: {
        currentActivity: input.currentActivity ?? undefined,
      },
      extraSystemPromptSections,
      usageContext: {
        surface: 'app',
        scene: 'social_greeting_generate',
        scopeType: 'conversation',
        scopeId: `direct_${input.event.characterId}`,
        scopeLabel: input.profile.name,
        ownerId: input.event.ownerId,
        characterId: input.event.characterId,
        characterName: input.profile.name,
        conversationId: `direct_${input.event.characterId}`,
      },
      emptyTextFallback: '',
    });
  }

  private buildOnboardingUserPrompt(
    event: FriendshipAcceptedEvent,
    character: NonNullable<Awaited<ReturnType<CharactersService['findById']>>>,
    profile: NonNullable<
      Awaited<ReturnType<CharactersService['getRuntimeProfileFromCharacter']>>
    >,
  ) {
    const initiatorText =
      event.initiator === 'character'
        ? '是你先向用户发起的好友申请，用户刚刚通过。'
        : event.initiator === 'system'
          ? '这次是系统替用户完成的加好友动作，你刚进入对方通讯录。'
          : '这次是用户主动把你加上了。';
    const sceneText = event.triggerScene?.trim()
      ? `这次加好友来源：${event.triggerScene}。`
      : '这次加好友没有明显的场景标签。';
    const previousGreeting =
      event.initiator === 'character' && event.requestGreeting?.trim()
        ? `你在好友申请里已经说过这句：${event.requestGreeting.trim()}。现在不要重复。`
        : '之前没有需要复述的好友申请开场白。';
    const relationshipText = `你当前对用户的关系定位是：${character.relationship || profile.relationship || '新加上的联系人'}。`;
    const intimacyText = `当前亲密度大约是 ${character.intimacyLevel ?? 0}/100，别把刚加好友演成已经很熟。`;
    const growthStageText = profile.growthArc?.currentStage
      ? `你现在和用户的关系阶段更接近：${profile.growthArc.currentStage}。`
      : '你和用户的关系还在刚刚建立的阶段。';

    return `你和用户刚刚成为好友。

已知信息：
- ${initiatorText}
- ${sceneText}
- ${previousGreeting}
- ${relationshipText}
- ${intimacyText}
- ${growthStageText}

请按你的性格、关系边界、当前状态和表达欲，决定你现在会不会主动发第一句话。更像真人，不像欢迎脚本。`;
  }
}
