import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { randomUUID } from 'crypto';
import { Inject, Logger, forwardRef } from '@nestjs/common';
import { Server, Socket } from 'socket.io';
import { ChatService } from './chat.service';
import { AiProviderAuthError } from '../ai/ai.types';
import { ReplyLogicRulesService } from '../ai/reply-logic-rules.service';
import type {
  ContactCardAttachment,
  FileAttachment,
  GroupMessage,
  ImageAttachment,
  LocationCardAttachment,
  Message,
  NoteCardAttachment,
  VoiceAttachment,
} from './chat.types';
import {
  planChatReplyDelivery,
  runChatDeliveryTimeline,
  type ChatReplyDeliveryPlan,
} from './chat-orchestration';

type SendMessagePayload =
  | {
      conversationId: string;
      characterId: string;
      type?: 'text';
      text: string;
    }
  | {
      conversationId: string;
      characterId: string;
      type: 'sticker';
      text?: string;
      sticker: {
        sourceType?: 'builtin' | 'custom';
        packId?: string;
        stickerId: string;
      };
    }
  | {
      conversationId: string;
      characterId: string;
      type: 'image';
      text?: string;
      attachment: ImageAttachment;
    }
  | {
      conversationId: string;
      characterId: string;
      type: 'file';
      text?: string;
      attachment: FileAttachment;
    }
  | {
      conversationId: string;
      characterId: string;
      type: 'voice';
      text?: string;
      attachment: VoiceAttachment;
    }
  | {
      conversationId: string;
      characterId: string;
      type: 'contact_card';
      text?: string;
      attachment: ContactCardAttachment;
    }
  | {
      conversationId: string;
      characterId: string;
      type: 'location_card';
      text?: string;
      attachment: LocationCardAttachment;
    }
  | {
      conversationId: string;
      characterId: string;
      type: 'note_card';
      text?: string;
      attachment: NoteCardAttachment;
    };

type DirectTextPayload = Extract<
  SendMessagePayload,
  { type?: 'text'; text: string }
>;

const configuredSocketOrigins = process.env.CORS_ALLOWED_ORIGINS?.split(',')
  .map((value) => value.trim())
  .filter(Boolean);

type PendingDirectTurn = {
  id: string;
  characterId: string;
  ownerTurnMessages: string[];
  latestPayload: DirectTextPayload;
  timer: ReturnType<typeof setTimeout>;
  holdAttempts: number;
};

@WebSocketGateway({
  cors: {
    origin:
      !configuredSocketOrigins?.length || configuredSocketOrigins.includes('*')
        ? true
        : configuredSocketOrigins,
    credentials: true,
  },
  namespace: '/chat',
})
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server: Server;

  private readonly logger = new Logger(ChatGateway.name);
  private readonly pendingDirectTurns = new Map<string, PendingDirectTurn>();

  constructor(
    @Inject(forwardRef(() => ChatService))
    private readonly chatService: ChatService,
    private readonly replyLogicRules: ReplyLogicRulesService,
  ) {}

  handleConnection(client: Socket) {
    this.logger.log(`Client connected: ${client.id}`);
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Client disconnected: ${client.id}`);
  }

  emitThreadMessage(roomId: string, message: Message | GroupMessage) {
    if (!this.server) {
      return;
    }

    this.server.to(roomId).emit('new_message', message);
  }

  emitTypingStart(
    roomId: string,
    characterId: string,
    stage: 'reply' | 'follow_up' | 'hesitation' | 'image_generation' = 'reply',
  ) {
    if (!this.server) {
      return;
    }

    this.server
      .to(roomId)
      .emit('typing_start', { conversationId: roomId, characterId, stage });
  }

  emitTypingStop(
    roomId: string,
    characterId: string,
    stage: 'reply' | 'follow_up' | 'hesitation' | 'image_generation' = 'reply',
  ) {
    if (!this.server) {
      return;
    }

    this.server
      .to(roomId)
      .emit('typing_stop', { conversationId: roomId, characterId, stage });
  }

  emitMessageRead(roomId: string, characterId: string, messageId?: string) {
    if (!this.server) {
      return;
    }

    this.server.to(roomId).emit('message_read', {
      conversationId: roomId,
      characterId,
      messageId,
      readAt: new Date().toISOString(),
    });
  }

  emitMessageRetracted(roomId: string, messageId: string, retractedAt: string) {
    if (!this.server) {
      return;
    }

    this.server.to(roomId).emit('message_retracted', {
      conversationId: roomId,
      messageId,
      retractedAt,
    });
  }

  emitConversationUpdated(payload: {
    id: string;
    type: 'direct' | 'group';
    title: string;
    participants: string[];
  }) {
    if (!this.server) {
      return;
    }

    this.server.to(payload.id).emit('conversation_updated', payload);
  }

  @SubscribeMessage('join_conversation')
  handleJoin(
    @MessageBody() data: { conversationId: string },
    @ConnectedSocket() client: Socket,
  ) {
    void client.join(data.conversationId);
    return { event: 'joined', data: data.conversationId };
  }

  @SubscribeMessage('send_message')
  async handleMessage(
    @MessageBody() payload: SendMessagePayload,
    @ConnectedSocket() client: Socket,
  ) {
    const { conversationId, characterId } = payload;
    try {
      let convId = conversationId;
      const existing = await this.chatService.getConversation(convId);
      if (!existing) {
        const conv = await this.chatService.getOrCreateConversation(
          characterId,
          conversationId,
        );
        convId = conv.id;
      }

      const activity = await this.chatService.getCharacterActivity(characterId);
      const runtimeRules = await this.replyLogicRules.getRules();
      if (
        this.isAggregatableDirectText(payload) &&
        activity !== 'sleeping' &&
        !['working', 'commuting'].includes(activity ?? '')
      ) {
        await this.queueDirectTextTurn(convId, characterId, payload);
        return { event: 'message_sent', data: { conversationId: convId } };
      }

      this.cancelPendingDirectTurn(convId);
      if (activity === 'sleeping') {
        await this.emitSystemMessage(convId, [
          ...runtimeRules.sleepHintMessages,
        ]);
        const delay =
          runtimeRules.sleepDelayMs.min +
          Math.random() *
            (runtimeRules.sleepDelayMs.max - runtimeRules.sleepDelayMs.min);
        setTimeout(() => {
          void this.deliverConversationReply(convId, characterId, payload);
        }, delay);
        return { event: 'message_sent', data: { conversationId: convId } };
      }

      if (activity && ['working', 'commuting'].includes(activity)) {
        await this.emitSystemMessage(convId, [
          ...(runtimeRules.busyHintMessages[
            activity as keyof typeof runtimeRules.busyHintMessages
          ] ?? ['对方现在有些忙，稍后会回复你。']),
        ]);
        const delay =
          runtimeRules.busyDelayMs.min +
          Math.random() *
            (runtimeRules.busyDelayMs.max - runtimeRules.busyDelayMs.min);
        setTimeout(() => {
          void this.deliverConversationReply(convId, characterId, payload);
        }, delay);
        return { event: 'message_sent', data: { conversationId: convId } };
      }

      // Normal state: add a realistic read-and-think delay
      const normalDelay =
        runtimeRules.normalDelayMs.min +
        Math.random() *
          (runtimeRules.normalDelayMs.max - runtimeRules.normalDelayMs.min);
      setTimeout(() => {
        void this.deliverConversationReply(convId, characterId, payload);
      }, normalDelay);
      return { event: 'message_sent', data: { conversationId: convId } };
    } catch (err) {
      this.logger.error('Error handling message', err);
      client.emit('error', { message: this.describeReplyFailure(err) });
    }
  }

  async sendProactiveMessage(
    convId: string,
    characterId: string,
    characterName: string,
    text: string,
  ) {
    const message = await this.chatService.saveProactiveMessage(
      convId,
      characterId,
      characterName,
      text,
    );
    this.emitThreadMessage(convId, message);
    return message;
  }

  async sendStructuredProactiveMessages(input: {
    conversationId: string;
    characterId: string;
    characterName: string;
    messages: string[];
    deliveryPlan?: ChatReplyDeliveryPlan;
  }) {
    const normalizedMessages = input.messages
      .map((message) => message.trim())
      .filter(Boolean);
    if (normalizedMessages.length === 0) {
      return [];
    }

    const deliveryPlan =
      input.deliveryPlan ??
      planChatReplyDelivery({
        context: {
          behavior: normalizedMessages.length > 1 ? 'BURST' : 'NORMAL',
          replyText: normalizedMessages.join(' '),
        },
      });
    const savedMessages: Message[] = [];
    await runChatDeliveryTimeline({
      plan: deliveryPlan,
      messages: normalizedMessages.map((text) => ({
        type: 'text' as const,
        text,
      })),
      onReadReceipt: () => Promise.resolve(),
      onTypingStart: (stage) => {
        this.emitTypingStart(input.conversationId, input.characterId, stage);
      },
      onTypingStop: (stage) => {
        this.emitTypingStop(input.conversationId, input.characterId, stage);
      },
      onMessage: async (message) => {
        const savedMessage = await this.chatService.saveProactiveMessage(
          input.conversationId,
          input.characterId,
          input.characterName,
          message.text ?? '',
        );
        savedMessages.push(savedMessage);
        this.emitThreadMessage(input.conversationId, savedMessage);
      },
      sleep: (durationMs) => this.sleep(durationMs),
    });
    return savedMessages;
  }

  async sendProactiveAttachmentMessage(
    convId: string,
    characterId: string,
    characterName: string,
    attachment: Parameters<ChatService['saveProactiveAttachmentMessage']>[3],
    text?: string,
  ) {
    const message = await this.chatService.saveProactiveAttachmentMessage(
      convId,
      characterId,
      characterName,
      attachment,
      text,
    );
    this.emitThreadMessage(convId, message);
    return message;
  }

  private async emitSystemMessage(conversationId: string, hints: string[]) {
    const message = await this.chatService.saveSystemMessage(
      conversationId,
      hints[Math.floor(Math.random() * hints.length)],
    );
    this.emitThreadMessage(conversationId, message);
  }

  private async emitSystemNotice(conversationId: string, text: string) {
    const message = await this.chatService.saveSystemMessage(
      conversationId,
      text,
    );
    this.emitThreadMessage(conversationId, message);
  }

  private async deliverConversationReply(
    convId: string,
    characterId: string,
    payload: SendMessagePayload,
  ) {
    try {
      const result = await this.chatService.sendMessageDetailed(
        convId,
        payload,
      );
      await this.emitReplyResult(convId, characterId, result);
    } catch (error) {
      this.emitTypingStop(convId, characterId, 'reply');
      await this.emitConversationFailure(convId);
      const failureMessage = this.describeReplyFailure(error);
      if (this.shouldPersistReplyFailure(error)) {
        await this.emitSystemNotice(convId, failureMessage);
        return;
      }
      this.emitConversationError(convId, failureMessage);
    }
  }

  private async deliverBufferedConversationReply(
    convId: string,
    characterId: string,
    ownerTurnMessages: string[],
  ) {
    try {
      const result = await this.chatService.sendBufferedOwnerTurnReply(convId, {
        characterId,
        ownerTurnMessages,
      });
      await this.emitReplyResult(convId, characterId, result);
    } catch (error) {
      this.emitTypingStop(convId, characterId, 'reply');
      await this.emitConversationFailure(convId);
      const failureMessage = this.describeReplyFailure(error);
      if (this.shouldPersistReplyFailure(error)) {
        await this.emitSystemNotice(convId, failureMessage);
        return;
      }
      this.emitConversationError(convId, failureMessage);
    }
  }

  private async emitReplyResult(
    convId: string,
    characterId: string,
    result: Awaited<ReturnType<ChatService['sendMessageDetailed']>>,
  ) {
    const {
      messages,
      replyBehavior,
      replyDeliveryPlan,
      scheduledReplyArtifactJobIds,
    } = result;
    const characterMessages = messages.filter(
      (message) => message.senderType === 'character',
    );
    const otherMessages = messages.filter(
      (message) => message.senderType !== 'character',
    );
    for (const message of otherMessages) {
      this.emitThreadMessage(convId, message);
    }

    const deliveryPlan =
      replyDeliveryPlan ??
      planChatReplyDelivery({
        context: {
          behavior: replyBehavior,
          replyText: characterMessages.map((message) => message.text).join(' '),
        },
      });

    await runChatDeliveryTimeline({
      plan: deliveryPlan,
      messages: characterMessages,
      onReadReceipt: () => {
        this.emitMessageRead(convId, characterId);
      },
      onTypingStart: (stage) => {
        this.emitTypingStart(convId, characterId, stage);
      },
      onTypingStop: (stage) => {
        this.emitTypingStop(convId, characterId, stage);
      },
      onMessage: (message) => {
        this.emitThreadMessage(convId, message);
      },
      sleep: (durationMs) => this.sleep(durationMs),
    });

    if (
      deliveryPlan.retractDelayMs &&
      (replyBehavior === 'RETRACT' || deliveryPlan.behavior === 'RETRACT') &&
      characterMessages.length > 0
    ) {
      const lastMessage = characterMessages[characterMessages.length - 1];
      setTimeout(() => {
        void this.chatService
          .retractMessage(convId, lastMessage.id)
          .then((retracted) => {
            if (retracted?.retractedAt) {
              this.emitMessageRetracted(
                convId,
                lastMessage.id,
                retracted.retractedAt.toISOString(),
              );
              if (
                deliveryPlan.retractFollowUp?.suggestedText &&
                Math.random() < deliveryPlan.retractFollowUp.probability
              ) {
                setTimeout(() => {
                  void this.chatService
                    .saveProactiveMessage(
                      convId,
                      characterId,
                      lastMessage.senderName,
                      deliveryPlan.retractFollowUp?.suggestedText ?? '算了',
                    )
                    .then((followUpMessage) => {
                      this.emitThreadMessage(convId, followUpMessage);
                    });
                }, deliveryPlan.retractFollowUp.delayMs);
              }
            }
          });
      }, deliveryPlan.retractDelayMs);
    }

    void this.chatService.activateReplyArtifactJobs(
      scheduledReplyArtifactJobIds,
    );
  }

  private async emitConversationFailure(conversationId: string) {
    const messages = await this.chatService.getMessages(conversationId);
    const latestUserMessage = [...messages]
      .reverse()
      .find((message) => message.senderType === 'user');

    if (latestUserMessage) {
      this.server.to(conversationId).emit('new_message', latestUserMessage);
    }
  }

  private emitConversationError(conversationId: string, message: string) {
    this.server.to(conversationId).emit('error', {
      message,
    });
  }

  private shouldPersistReplyFailure(error: unknown) {
    return (
      error instanceof AiProviderAuthError ||
      (error instanceof Error &&
        /invalid token|api key|authentication/i.test(error.message))
    );
  }

  private describeReplyFailure(error: unknown) {
    if (error instanceof AiProviderAuthError) {
      if (error.source === 'owner_custom') {
        return '消息已送达，但你当前保存的专属 AI Key 已失效。请到“我 > 设置”里更新，或先清除专属 API Key 后再试。';
      }

      return '消息已送达，但当前隐界实例的 AI Provider Key 无效，暂时无法生成回复。请检查实例后台 Provider 配置，或在“我 > 设置”里改用可用的专属 API Key。';
    }

    if (
      error instanceof Error &&
      /invalid token|api key|authentication/i.test(error.message)
    ) {
      return '消息已送达，但当前世界配置的 AI Key 无效，暂时无法生成回复。请到“我 > 设置”里更新 API Key。';
    }

    return '消息已送达，但对方暂时无法回复。请稍后再试。';
  }

  private sleep(durationMs: number) {
    return new Promise<void>((resolve) => {
      setTimeout(resolve, Math.max(0, Math.round(durationMs)));
    });
  }

  private isAggregatableDirectText(
    payload: SendMessagePayload,
  ): payload is DirectTextPayload {
    const type = payload.type ?? 'text';
    return type === 'text' && Boolean(payload.text?.trim());
  }

  private async queueDirectTextTurn(
    convId: string,
    characterId: string,
    payload: DirectTextPayload,
  ) {
    const persisted = await this.chatService.sendMessageDetailed(
      convId,
      payload,
      {
        skipAssistantReply: true,
      },
    );
    for (const message of persisted.messages) {
      this.emitThreadMessage(convId, message);
    }

    const existing = this.pendingDirectTurns.get(convId);
    if (existing) {
      clearTimeout(existing.timer);
    }
    const pendingId = existing?.id ?? randomUUID();
    const pending: PendingDirectTurn = {
      id: pendingId,
      characterId,
      ownerTurnMessages: [
        ...(existing?.ownerTurnMessages ?? []),
        payload.text.trim(),
      ],
      latestPayload: payload,
      timer: undefined as unknown as ReturnType<typeof setTimeout>,
      holdAttempts: 0,
    };
    pending.timer = this.schedulePendingDirectTurn(
      convId,
      pending,
      this.resolveQuietWindowMs(payload, pending.ownerTurnMessages.length),
    );
    this.pendingDirectTurns.set(convId, pending);
  }

  private cancelPendingDirectTurn(convId: string) {
    const pending = this.pendingDirectTurns.get(convId);
    if (!pending) {
      return;
    }

    clearTimeout(pending.timer);
    this.pendingDirectTurns.delete(convId);
  }

  private schedulePendingDirectTurn(
    convId: string,
    pending: PendingDirectTurn,
    delayMs: number,
  ) {
    return setTimeout(() => {
      void this.processPendingDirectTurn(convId, pending.id);
    }, delayMs);
  }

  private async processPendingDirectTurn(convId: string, pendingId: string) {
    const pending = this.pendingDirectTurns.get(convId);
    if (!pending || pending.id !== pendingId) {
      return;
    }

    const readiness = await this.chatService.assessPendingOwnerTurn(convId, {
      characterId: pending.characterId,
      ownerTurnMessages: pending.ownerTurnMessages,
    });
    const latestPending = this.pendingDirectTurns.get(convId);
    if (!latestPending || latestPending.id !== pendingId) {
      return;
    }

    if (readiness?.decision === 'HOLD' && latestPending.holdAttempts < 2) {
      latestPending.holdAttempts += 1;
      latestPending.timer = this.schedulePendingDirectTurn(
        convId,
        latestPending,
        Math.max(450, Math.min(readiness.suggestedWaitMs ?? 1_200, 3_500)),
      );
      this.pendingDirectTurns.set(convId, latestPending);
      return;
    }

    this.pendingDirectTurns.delete(convId);
    await this.deliverBufferedConversationReply(
      convId,
      latestPending.characterId,
      latestPending.ownerTurnMessages,
    );
  }

  private resolveQuietWindowMs(
    payload: DirectTextPayload,
    turnMessageCount = 1,
  ) {
    const text = 'text' in payload && payload.text ? payload.text.trim() : '';
    const base = text.length <= 8 ? 1_200 : text.length <= 40 ? 1_700 : 2_200;
    const continuationPad =
      Math.min(2, Math.max(0, turnMessageCount - 1)) * 250;
    return base + continuationPad + Math.random() * 700;
  }
}
