import { ChatGateway } from './chat.gateway';
import type { Message } from './chat.types';
import type { ChatService } from './chat.service';

function createReplyMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: overrides.id ?? 'msg_1',
    conversationId: overrides.conversationId ?? 'conv_1',
    senderType: overrides.senderType ?? 'character',
    senderId: overrides.senderId ?? 'char_1',
    senderName: overrides.senderName ?? '小隐',
    type: overrides.type ?? 'text',
    text: overrides.text ?? '我刚刚差点不想说了。',
    createdAt: overrides.createdAt ?? new Date('2026-04-27T12:00:00.000Z'),
    attachment: overrides.attachment,
    retractedAt: overrides.retractedAt,
  };
}

describe('ChatGateway delivery orchestration', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('emits vulnerable delivery in the expected websocket order', async () => {
    jest.useFakeTimers();
    const events: string[] = [];
    const server = {
      to: jest.fn().mockImplementation(() => ({
        emit: (event: string) => {
          events.push(event);
        },
      })),
    };
    const chatService = {
      sendMessageDetailed: jest.fn().mockResolvedValue({
        messages: [createReplyMessage()],
        replyBehavior: 'VULNERABLE',
        replyDeliveryPlan: {
          behavior: 'VULNERABLE',
          emitReadReceipt: true,
          readDelayMs: 50,
          typingDurationMs: 50,
          typing: {
            enabled: true,
            msPerChar: 1,
            speedMultiplier: 1,
            minMs: 40,
            maxMs: 40,
            stickerMs: 10,
          },
          hesitationGesture: 'typing_then_cancel',
          hesitationPauseMs: 30,
        },
        scheduledReplyArtifactJobIds: [],
      }),
      activateReplyArtifactJobs: jest.fn().mockResolvedValue(undefined),
    } satisfies Partial<ChatService>;
    const gateway = new ChatGateway(
      chatService as unknown as ChatService,
      {} as never,
    );
    gateway.server = server as never;

    const promise = gateway['deliverConversationReply']('conv_1', 'char_1', {
      conversationId: 'conv_1',
      characterId: 'char_1',
      text: '你好',
    });

    await jest.runAllTimersAsync();
    await promise;

    expect(events).toEqual([
      'message_read',
      'typing_start',
      'typing_stop',
      'typing_start',
      'new_message',
      'typing_stop',
    ]);
  });

  it('emits retract follow-up beats through websocket after the original message', async () => {
    jest.useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(0);

    const events: string[] = [];
    const server = {
      to: jest.fn().mockImplementation(() => ({
        emit: (event: string) => {
          events.push(event);
        },
      })),
    };
    const chatService = {
      sendMessageDetailed: jest.fn().mockResolvedValue({
        messages: [
          createReplyMessage({
            id: 'msg_retract',
            text: '刚才那句算了。',
          }),
        ],
        replyBehavior: 'RETRACT',
        replyDeliveryPlan: {
          behavior: 'RETRACT',
          emitReadReceipt: true,
          readDelayMs: 20,
          typingDurationMs: 20,
          typing: {
            enabled: true,
            msPerChar: 1,
            speedMultiplier: 1,
            minMs: 10,
            maxMs: 10,
            stickerMs: 10,
          },
          retractDelayMs: 40,
          retractFollowUp: {
            probability: 1,
            delayMs: 25,
            suggestedText: '算了',
          },
        },
        scheduledReplyArtifactJobIds: [],
      }),
      retractMessage: jest.fn().mockResolvedValue({
        retractedAt: new Date('2026-04-27T12:01:00.000Z'),
      }),
      saveProactiveMessage: jest.fn().mockResolvedValue(
        createReplyMessage({
          id: 'msg_followup',
          type: 'proactive',
          text: '算了',
        }),
      ),
      activateReplyArtifactJobs: jest.fn().mockResolvedValue(undefined),
    } satisfies Partial<ChatService>;
    const gateway = new ChatGateway(
      chatService as unknown as ChatService,
      {} as never,
    );
    gateway.server = server as never;

    const promise = gateway['deliverConversationReply']('conv_1', 'char_1', {
      conversationId: 'conv_1',
      characterId: 'char_1',
      text: '你好',
    });

    await jest.runAllTimersAsync();
    await promise;

    expect(events).toEqual([
      'message_read',
      'typing_start',
      'new_message',
      'typing_stop',
      'message_retracted',
      'new_message',
    ]);
  });

  it('preserves burst message order when emitting multiple replies', async () => {
    jest.useFakeTimers();

    const emittedTexts: string[] = [];
    const server = {
      to: jest.fn().mockImplementation(() => ({
        emit: (event: string, payload?: Message) => {
          if (event === 'new_message' && payload?.senderType === 'character') {
            emittedTexts.push(payload.text);
          }
        },
      })),
    };
    const chatService = {
      sendMessageDetailed: jest.fn().mockResolvedValue({
        messages: [
          createReplyMessage({
            id: 'msg_1',
            text: '第一条',
            createdAt: new Date('2026-04-27T12:00:00.000Z'),
          }),
          createReplyMessage({
            id: 'msg_2',
            text: '第二条',
            createdAt: new Date('2026-04-27T12:00:00.001Z'),
          }),
          createReplyMessage({
            id: 'msg_3',
            text: '第三条',
            createdAt: new Date('2026-04-27T12:00:00.002Z'),
          }),
        ],
        replyBehavior: 'BURST',
        replyDeliveryPlan: {
          behavior: 'BURST',
          emitReadReceipt: false,
          readDelayMs: 0,
          typingDurationMs: 0,
          typing: {
            enabled: true,
            msPerChar: 1,
            speedMultiplier: 1,
            minMs: 1,
            maxMs: 1,
            stickerMs: 1,
          },
          followUpDelayMs: 1,
        },
        scheduledReplyArtifactJobIds: [],
      }),
      activateReplyArtifactJobs: jest.fn().mockResolvedValue(undefined),
    } satisfies Partial<ChatService>;
    const gateway = new ChatGateway(
      chatService as unknown as ChatService,
      {} as never,
    );
    gateway.server = server as never;

    const promise = gateway['deliverConversationReply']('conv_1', 'char_1', {
      conversationId: 'conv_1',
      characterId: 'char_1',
      text: '你好',
    });

    await jest.runAllTimersAsync();
    await promise;

    expect(emittedTexts).toEqual(['第一条', '第二条', '第三条']);
  });

  it('sends structured proactive burst messages through the same timeline order', async () => {
    jest.useFakeTimers();

    const emittedTexts: string[] = [];
    const server = {
      to: jest.fn().mockImplementation(() => ({
        emit: (event: string, payload?: Message) => {
          if (event === 'new_message' && payload?.senderType === 'character') {
            emittedTexts.push(payload.text);
          }
        },
      })),
    };
    const chatService = {
      saveProactiveMessage: jest
        .fn()
        .mockImplementation(
          (
            conversationId: string,
            characterId: string,
            characterName: string,
            text: string,
          ) =>
            createReplyMessage({
              id: `msg_${text}`,
              conversationId,
              senderId: characterId,
              senderName: characterName,
              type: 'proactive',
              text,
            }),
        ),
    } satisfies Partial<ChatService>;
    const gateway = new ChatGateway(
      chatService as unknown as ChatService,
      {} as never,
    );
    gateway.server = server as never;

    const promise = gateway.sendStructuredProactiveMessages({
      conversationId: 'conv_1',
      characterId: 'char_1',
      characterName: '小隐',
      messages: ['第一句', '第二句', '第三句'],
      deliveryPlan: {
        behavior: 'BURST',
        emitReadReceipt: true,
        readDelayMs: 5,
        typingDurationMs: 0,
        typing: {
          enabled: true,
          msPerChar: 1,
          speedMultiplier: 1,
          minMs: 1,
          maxMs: 1,
          stickerMs: 1,
        },
        followUpDelayMs: 1,
      },
    });

    await jest.runAllTimersAsync();
    await promise;

    expect(emittedTexts).toEqual(['第一句', '第二句', '第三句']);
  });

  it('buffers consecutive user texts into one owner turn before replying', async () => {
    jest.useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(0);

    const server = {
      to: jest.fn().mockImplementation(() => ({
        emit: jest.fn(),
      })),
    };
    const chatService = {
      getConversation: jest.fn().mockResolvedValue({
        id: 'conv_1',
      }),
      getCharacterActivity: jest.fn().mockResolvedValue(null),
      sendMessageDetailed: jest
        .fn()
        .mockImplementation(
          (
            _convId: string,
            payload: { text: string },
            options?: { skipAssistantReply?: boolean },
          ) => {
            if (!options?.skipAssistantReply) {
              throw new Error('unexpected eager assistant reply');
            }

            return {
              messages: [
                createReplyMessage({
                  id: `user_${payload.text}`,
                  senderType: 'user',
                  senderId: 'owner_1',
                  senderName: '我',
                  text: payload.text,
                }),
              ],
            };
          },
        ),
      assessPendingOwnerTurn: jest.fn().mockResolvedValue({
        decision: 'READY',
        confidence: 0.92,
      }),
      sendBufferedOwnerTurnReply: jest.fn().mockResolvedValue({
        messages: [
          createReplyMessage({
            id: 'msg_buffered',
            text: '我一起回你。',
          }),
        ],
        replyBehavior: 'NORMAL',
        replyDeliveryPlan: {
          behavior: 'NORMAL',
          emitReadReceipt: true,
          readDelayMs: 10,
          typingDurationMs: 10,
          typing: {
            enabled: true,
            msPerChar: 1,
            speedMultiplier: 1,
            minMs: 5,
            maxMs: 5,
            stickerMs: 5,
          },
        },
        scheduledReplyArtifactJobIds: [],
      }),
      activateReplyArtifactJobs: jest.fn().mockResolvedValue(undefined),
    } satisfies Partial<ChatService>;
    const replyLogicRules = {
      getRules: jest.fn().mockResolvedValue({
        sleepHintMessages: [],
        busyHintMessages: { working: [], commuting: [] },
        sleepDelayMs: { min: 0, max: 0 },
        busyDelayMs: { min: 0, max: 0 },
        normalDelayMs: { min: 0, max: 0 },
      }),
    };
    const gateway = new ChatGateway(
      chatService as unknown as ChatService,
      replyLogicRules as never,
    );
    gateway.server = server as never;

    await gateway.handleMessage(
      {
        conversationId: 'conv_1',
        characterId: 'char_1',
        text: '第一句',
      },
      { emit: jest.fn() } as never,
    );
    await gateway.handleMessage(
      {
        conversationId: 'conv_1',
        characterId: 'char_1',
        text: '第二句',
      },
      { emit: jest.fn() } as never,
    );

    await jest.runAllTimersAsync();

    expect(chatService.sendMessageDetailed).toHaveBeenCalledTimes(2);
    expect(chatService.assessPendingOwnerTurn).toHaveBeenCalledWith('conv_1', {
      characterId: 'char_1',
      ownerTurnMessages: ['第一句', '第二句'],
    });
    expect(chatService.sendBufferedOwnerTurnReply).toHaveBeenCalledWith(
      'conv_1',
      {
        characterId: 'char_1',
        ownerTurnMessages: ['第一句', '第二句'],
      },
    );
  });

  it('re-checks readiness when the SDK classifies the owner turn as HOLD', async () => {
    jest.useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(0);

    const server = {
      to: jest.fn().mockImplementation(() => ({
        emit: jest.fn(),
      })),
    };
    const chatService = {
      getConversation: jest.fn().mockResolvedValue({
        id: 'conv_1',
      }),
      getCharacterActivity: jest.fn().mockResolvedValue(null),
      sendMessageDetailed: jest.fn().mockResolvedValue({
        messages: [
          createReplyMessage({
            id: 'user_msg',
            senderType: 'user',
            senderId: 'owner_1',
            senderName: '我',
            text: '还没说完',
          }),
        ],
      }),
      assessPendingOwnerTurn: jest
        .fn()
        .mockResolvedValueOnce({
          decision: 'HOLD',
          confidence: 0.78,
          suggestedWaitMs: 50,
        })
        .mockResolvedValueOnce({
          decision: 'READY',
          confidence: 0.9,
        }),
      sendBufferedOwnerTurnReply: jest.fn().mockResolvedValue({
        messages: [
          createReplyMessage({
            id: 'msg_hold_done',
            text: '你说完我再接。',
          }),
        ],
        replyBehavior: 'NORMAL',
        replyDeliveryPlan: {
          behavior: 'NORMAL',
          emitReadReceipt: false,
          readDelayMs: 0,
          typingDurationMs: 0,
          typing: {
            enabled: true,
            msPerChar: 1,
            speedMultiplier: 1,
            minMs: 1,
            maxMs: 1,
            stickerMs: 1,
          },
        },
        scheduledReplyArtifactJobIds: [],
      }),
      activateReplyArtifactJobs: jest.fn().mockResolvedValue(undefined),
    } satisfies Partial<ChatService>;
    const replyLogicRules = {
      getRules: jest.fn().mockResolvedValue({
        sleepHintMessages: [],
        busyHintMessages: { working: [], commuting: [] },
        sleepDelayMs: { min: 0, max: 0 },
        busyDelayMs: { min: 0, max: 0 },
        normalDelayMs: { min: 0, max: 0 },
      }),
    };
    const gateway = new ChatGateway(
      chatService as unknown as ChatService,
      replyLogicRules as never,
    );
    gateway.server = server as never;

    await gateway.handleMessage(
      {
        conversationId: 'conv_1',
        characterId: 'char_1',
        text: '还没说完',
      },
      { emit: jest.fn() } as never,
    );

    await jest.runAllTimersAsync();

    expect(chatService.assessPendingOwnerTurn).toHaveBeenCalledTimes(2);
    expect(chatService.sendBufferedOwnerTurnReply).toHaveBeenCalledTimes(1);
  });
});
