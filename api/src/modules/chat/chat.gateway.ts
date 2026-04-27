import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Inject, Logger, forwardRef } from '@nestjs/common';
import { Server, Socket } from 'socket.io';
import { ChatService } from './chat.service';
import { AiProviderAuthError, ChatBehaviorMode } from '../ai/ai.types';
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

const configuredSocketOrigins = process.env.CORS_ALLOWED_ORIGINS?.split(',')
  .map((value) => value.trim())
  .filter(Boolean);

type PendingDirectTurn = {
  characterId: string;
  payload: SendMessagePayload;
  timer: ReturnType<typeof setTimeout>;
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
    stage: 'reply' | 'image_generation' = 'reply',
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
    stage: 'reply' | 'image_generation' = 'reply',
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

  emitMessageRetracted(
    roomId: string,
    messageId: string,
    retractedAt: string,
  ) {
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

      await this.flushPendingDirectTurn(convId, 'non_text_message');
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
      this.emitMessageRead(convId, characterId);

      const readDelay = 400 + Math.random() * 700;
      await this.sleep(readDelay);

      this.emitTypingStart(convId, characterId, 'reply');

      const { messages, replyBehavior, scheduledReplyArtifactJobIds } =
        await this.chatService.sendMessageDetailed(convId, payload);
      const characterMessages = messages.filter(
        (message) => message.senderType === 'character',
      );
      const otherMessages = messages.filter(
        (message) => message.senderType !== 'character',
      );
      for (const message of otherMessages) {
        this.emitThreadMessage(convId, message);
      }

      if (characterMessages.length > 0) {
        await this.applyBehaviorPrelude(convId, characterId, replyBehavior);
        // Send character messages one by one with realistic typing intervals
        for (let i = 0; i < characterMessages.length; i++) {
          const msg = characterMessages[i];
          const textLength =
            msg.type === 'sticker' ? 0 : (msg.text?.length ?? 0);

          // Realistic typing speed:
          // - Short messages (< 20 chars): fast typing, 25-45ms/char
          // - Medium messages (20-80 chars): normal, 40-65ms/char
          // - Long messages (> 80 chars): slower, 55-80ms/char (fatigue effect)
          // - Caps: 300ms minimum (even for stickers / very short replies)
          // - Caps: 5s maximum (avoid excessive wait for very long messages)
          let typingSpeed: number;
          if (textLength < 20) {
            typingSpeed = 25 + Math.random() * 20;
          } else if (textLength <= 80) {
            typingSpeed = 40 + Math.random() * 25;
          } else {
            typingSpeed = 55 + Math.random() * 25;
          }
          const typingDelay = Math.min(
            Math.max(textLength * typingSpeed, 300),
            5_000,
          );
          await this.sleep(
            this.resolveBehaviorTypingDelay(typingDelay, replyBehavior),
          );

          this.emitThreadMessage(convId, msg);

          // Burst mode: if there are more messages, pause before next typing
          // Pause varies by message length: longer messages → longer pause to "think"
          if (i < characterMessages.length - 1) {
            this.emitTypingStop(convId, characterId, 'reply');
            const pauseDelay = this.resolveBehaviorPauseDelay(
              1_500 + Math.random() * 2_500 + textLength * 10,
              replyBehavior,
            );
            await this.sleep(Math.min(pauseDelay, 5_000));
            this.emitTypingStart(convId, characterId, 'reply');
          }
        }
      }

      this.emitTypingStop(convId, characterId, 'reply');

      // RETRACT behavior: retract the last character message after a delay
      if (replyBehavior === 'RETRACT' && characterMessages.length > 0) {
        const lastMessage = characterMessages[characterMessages.length - 1];
        const retractDelayMs = 5_000 + Math.random() * 10_000;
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
              }
            });
        }, retractDelayMs);
      }

      void this.chatService.activateReplyArtifactJobs(
        scheduledReplyArtifactJobIds,
      );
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
  ): payload is Extract<SendMessagePayload, { type?: 'text'; text: string }> {
    const type = payload.type ?? 'text';
    return type === 'text' && Boolean(payload.text?.trim());
  }

  private async queueDirectTextTurn(
    convId: string,
    characterId: string,
    payload: SendMessagePayload,
  ) {
    await this.flushPendingDirectTurn(convId, 'continued_user_input');

    const quietWindowMs = this.resolveQuietWindowMs(payload);
    const timer = setTimeout(() => {
      this.pendingDirectTurns.delete(convId);
      void this.deliverConversationReply(convId, characterId, payload);
    }, quietWindowMs);

    this.pendingDirectTurns.set(convId, {
      characterId,
      payload,
      timer,
    });
  }

  private async flushPendingDirectTurn(convId: string, reason: string) {
    const pending = this.pendingDirectTurns.get(convId);
    if (!pending) {
      return;
    }

    clearTimeout(pending.timer);
    this.pendingDirectTurns.delete(convId);
    try {
      const result = await this.chatService.sendMessageDetailed(
        convId,
        pending.payload,
        {
          skipAssistantReply: true,
        },
      );
      for (const message of result.messages) {
        this.emitThreadMessage(convId, message);
      }
    } catch (error) {
      this.logger.warn(
        `Failed to persist pending direct turn (${reason}): ${this.describeReplyFailure(error)}`,
      );
      this.emitConversationError(convId, this.describeReplyFailure(error));
    }
  }

  private resolveQuietWindowMs(payload: SendMessagePayload) {
    const text =
      'text' in payload && payload.text ? payload.text.trim() : '';
    const base =
      text.length <= 8 ? 1_200 : text.length <= 40 ? 1_700 : 2_200;
    return base + Math.random() * 700;
  }

  private async applyBehaviorPrelude(
    convId: string,
    characterId: string,
    behavior?: ChatBehaviorMode,
  ) {
    if (behavior === 'VULNERABLE' || behavior === 'RETRACT') {
      this.emitTypingStop(convId, characterId, 'reply');
      await this.sleep(1_200 + Math.random() * 2_400);
      this.emitTypingStart(convId, characterId, 'reply');
    }

    if (behavior === 'COLD') {
      await this.sleep(1_500 + Math.random() * 2_500);
    }
  }

  private resolveBehaviorTypingDelay(
    typingDelay: number,
    behavior?: ChatBehaviorMode,
  ) {
    if (behavior === 'COLD') {
      return Math.min(typingDelay * 1.7 + 800, 7_500);
    }
    if (behavior === 'BURST') {
      return Math.max(typingDelay * 0.65, 250);
    }
    if (behavior === 'VULNERABLE') {
      return Math.min(typingDelay * 1.25 + 500, 6_500);
    }
    return typingDelay;
  }

  private resolveBehaviorPauseDelay(
    pauseDelay: number,
    behavior?: ChatBehaviorMode,
  ) {
    if (behavior === 'BURST') {
      return 500 + Math.random() * 1_500;
    }
    if (behavior === 'COLD') {
      return pauseDelay + 1_500;
    }
    return pauseDelay;
  }
}
