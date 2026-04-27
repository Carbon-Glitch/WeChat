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
import { AiProviderAuthError } from '../ai/ai.types';
import { ReplyLogicRulesService } from '../ai/reply-logic-rules.service';
import { describeAttachmentForDisplay } from './attachment-semantic-text';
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

  emitMessageRead(
    roomId: string,
    characterId: string,
    messageId?: string,
  ) {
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
    const replyText =
      payload.type === 'sticker'
        ? (payload.text ?? '[表情包]')
        : 'attachment' in payload
          ? (payload.text ?? describeAttachmentForDisplay(payload.attachment))
          : payload.text;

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
      if (activity === 'sleeping') {
        await this.emitSystemMessage(convId, [
          ...runtimeRules.sleepHintMessages,
        ]);
        const delay =
          runtimeRules.sleepDelayMs.min +
          Math.random() *
            (runtimeRules.sleepDelayMs.max - runtimeRules.sleepDelayMs.min);
        setTimeout(() => {
          void this.deliverConversationReply(
            convId,
            characterId,
            payload,
            replyText,
          );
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
          void this.deliverConversationReply(
            convId,
            characterId,
            payload,
            replyText,
          );
        }, delay);
        return { event: 'message_sent', data: { conversationId: convId } };
      }

      // Normal state: add a realistic read-and-think delay
      const normalDelay =
        runtimeRules.normalDelayMs.min +
        Math.random() *
          (runtimeRules.normalDelayMs.max - runtimeRules.normalDelayMs.min);
      setTimeout(() => {
        void this.deliverConversationReply(
          convId,
          characterId,
          payload,
          replyText,
        );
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
    replyText: string,
  ) {
    try {
      const { messages, scheduledReplyArtifactJobIds } =
        await this.chatService.sendMessageDetailed(convId, payload);
      const characterMessages = messages.filter(
        (message) => message.senderType === 'character',
      );

      if (characterMessages.length > 0) {
        // Emit 'read' receipt before typing, simulating the character opening the chat
        this.emitMessageRead(convId, characterId);

        // Read-and-think delay: simulate opening chat + reading message (600-1500ms)
        const readDelay = 600 + Math.random() * 900;
        await this.sleep(readDelay);

        this.emitTypingStart(convId, characterId, 'reply');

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
          await this.sleep(typingDelay);

          this.emitThreadMessage(convId, msg);

          // Burst mode: if there are more messages, pause before next typing
          // Pause varies by message length: longer messages → longer pause to "think"
          if (i < characterMessages.length - 1) {
            this.emitTypingStop(convId, characterId, 'reply');
            const pauseDelay = 1_500 + Math.random() * 2_500 + textLength * 10;
            await this.sleep(Math.min(pauseDelay, 5_000));
            this.emitTypingStart(convId, characterId, 'reply');
          }
        }
      }

      // Emit non-character messages (system, user) immediately
      const otherMessages = messages.filter(
        (message) => message.senderType !== 'character',
      );
      for (const message of otherMessages) {
        this.emitThreadMessage(convId, message);
      }

      this.emitTypingStop(convId, characterId, 'reply');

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
}
