import {
  planChatReplyDelivery,
  resolveBuiltinStickerAttachment,
  runChatDeliveryTimeline,
  splitBurstReplyTexts,
  splitReplyTextsForDelivery,
} from './chat-orchestration';
import {
  buildTurnReplyGuidance,
  createAssistantReplyModalitiesPlan,
  normalizeAssistantReplyTextForModalities,
} from './assistant-reply-modalities';

function createSequenceRng(values: number[]) {
  let index = 0;
  return () => {
    const value = values[index];
    index += 1;
    return value ?? values[values.length - 1] ?? 0;
  };
}

describe('chat orchestration helpers', () => {
  it('keeps ignore mode as read-then-silence', () => {
    const plan = planChatReplyDelivery({
      context: {
        behavior: 'IGNORE',
        replyText: '',
      },
      rng: createSequenceRng([0.5]),
    });

    expect(plan.typing.enabled).toBe(false);
    expect(plan.emitReadReceipt).toBe(true);
    expect(plan.readDelayMs).toBeGreaterThanOrEqual(2_000);
    expect(plan.readDelayMs).toBeLessThanOrEqual(5_000);
  });

  it('typing duration changes with habits and energy instead of fixed delays', () => {
    const fastPlan = planChatReplyDelivery({
      context: {
        behavior: 'NORMAL',
        replyText: '今天这个我晚点跟你细说。',
        dailyState: {
          dailyMood: '兴奋',
          dailyEnergy: 0.92,
          dailyAgenda: [],
          sleepQuality: 0.9,
          updatedAt: '2026-04-27T10:00:00.000Z',
        },
      },
      traits: {
        responseLength: 'short',
        chatHabits: {
          burstSendProbability: 0.82,
        },
      },
      rng: createSequenceRng([0.4]),
    });
    const slowPlan = planChatReplyDelivery({
      context: {
        behavior: 'NORMAL',
        replyText: '今天这个我晚点跟你细说。',
        dailyState: {
          dailyMood: '很累',
          dailyEnergy: 0.18,
          dailyAgenda: [],
          sleepQuality: 0.22,
          updatedAt: '2026-04-27T10:00:00.000Z',
        },
      },
      traits: {
        responseLength: 'long',
        chatHabits: {
          typingThenCancelProbability: 0.4,
        },
      },
      rng: createSequenceRng([0.4]),
    });

    expect(fastPlan.typingDurationMs).toBeLessThan(slowPlan.typingDurationMs);
  });

  it('burst replies become staggered short segments instead of a single push', () => {
    const replyText =
      '我刚看到这个，真的有点离谱。你先别急，我马上看完再回你。';
    const plan = planChatReplyDelivery({
      context: {
        behavior: 'BURST',
        replyText,
      },
      traits: {
        emojiUsage: 'frequent',
      },
      rng: createSequenceRng([0.2, 0.2, 0.2]),
    });

    expect(plan.followUpDelayMs).toBeGreaterThanOrEqual(1_000);
    expect(splitBurstReplyTexts(replyText)).toEqual([
      '我刚看到这个，真的有点离谱。',
      '你先别急，我马上看完再回你。',
    ]);
  });

  it('splits long plain-text replies into chat-sized chunks even without burst mode', () => {
    expect(
      splitReplyTextsForDelivery({
        text: '我这边看到了，不过这张图我先不把它默认当成你本人。画风挺像网图模板的，你要是想让我按真实感来接，我就按你自己的描述走。',
        behavior: 'NORMAL',
      }),
    ).toEqual([
      '我这边看到了，不过这张图我先不把它默认当成你本人。',
      '画风挺像网图模板的，你要是想让我按真实感来接，我就按你自己的描述走。',
    ]);
  });

  it('supports stricter delivery caps for ambiguous image-share replies', () => {
    expect(
      splitReplyTextsForDelivery({
        text: '这张也太像手游卡面了吧。你是想让我吐槽它，还是想让我按这个感觉接着聊？',
        behavior: 'NORMAL',
        maxChunks: 2,
        maxChunkLength: 22,
      }),
    ).toEqual([
      '这张也太像手游卡面了吧。你是想让我吐槽它，',
      '还是想让我按这个感觉接着聊？',
    ]);
  });

  it('derives image reply delivery from semantics instead of text triggers', () => {
    const plan = createAssistantReplyModalitiesPlan({
      message: {
        type: 'text',
        text: '你自己看着办',
      },
      semantics: {
        wantsVoiceReply: false,
        wantsGeneratedImage: true,
        generatedImagePrompt:
          '一张冷淡日常感的下班自拍，城市夜色，克制真实，不要二次元',
        attachmentIntent: 'none',
        treatImageAsUserRepresentation: false,
        socialMode: 'task',
        preferredReplyDepth: 'normal',
        confidence: 0.92,
        rationale: 'user_wants_generated_image',
      },
      capabilities: {
        supportsSpeechSynthesis: true,
        supportsImageGeneration: true,
      },
    });

    expect(plan.imagePrompt).toContain('冷淡日常感的下班自拍');
    expect(plan.promptSections.join('\n')).toContain('<reply_image_mode>');
  });

  it('keeps casual image shares brief through semantic guidance', () => {
    const guidance = buildTurnReplyGuidance({
      attachment: {
        kind: 'image',
        fileName: 'share.png',
        mimeType: 'image/png',
        size: 1024,
        url: '/share.png',
      },
      semantics: {
        wantsVoiceReply: false,
        wantsGeneratedImage: false,
        attachmentIntent: 'casual_share',
        treatImageAsUserRepresentation: false,
        socialMode: 'social',
        preferredReplyDepth: 'brief',
        confidence: 0.88,
        rationale: 'casual_image_share',
      },
    });

    expect(guidance.replyFormatting).toEqual({
      maxTextMessages: 2,
      maxChunkLength: 22,
    });
    expect(guidance.promptSections.join('\n')).toContain('随手甩图');
    expect(guidance.promptSections.join('\n')).toContain(
      '不要默认把图中人物当成用户本人',
    );
  });

  it('strips staged image narration when a real image reply is scheduled', () => {
    expect(
      normalizeAssistantReplyTextForModalities(
        '（发了一张模糊侧脸，背景是窗台和雨）\n这下信了吧？该你了。',
        {
          includeVoice: false,
          imagePrompt: '一张自然真实的近照',
          promptSections: [],
        },
      ),
    ).toBe('这下信了吧？该你了。');
  });

  it('produces semantic sticker and image plans instead of immediate booleans', () => {
    const plan = planChatReplyDelivery({
      context: {
        behavior: 'BURST',
        replyText: '这会儿就想顺手跟你分享一下。',
        currentActivity: 'relaxing',
        dailyState: {
          dailyMood: '开心',
          dailyEnergy: 0.84,
          dailyAgenda: [],
          sleepQuality: 0.86,
          updatedAt: '2026-04-27T14:00:00.000Z',
        },
        stateVector: {
          M_Dopamine: 0.9,
          M_Cortisol: 0.16,
          M_Oxytocin: 0.78,
          M_Serotonin: 0.62,
          M_Trust: 0.88,
          M_Value: 0.22,
          M_Availability: 0.74,
          M_FearOfLoss: 0.24,
        },
      },
      traits: {
        emojiUsage: 'frequent',
      },
      rng: createSequenceRng([0.1, 0.1, 0.1]),
    });

    expect(plan.sticker?.probability).toBeGreaterThan(0);
    expect(plan.ambientImage?.probability).toBeGreaterThan(0);
    expect(
      resolveBuiltinStickerAttachment({
        behavior: plan.behavior,
        mood: plan.sticker?.moodMatch,
        replyText: '这会儿就想顺手跟你分享一下。',
        currentActivity: 'relaxing',
      })?.kind,
    ).toBe('sticker');
  });

  it('prefers explicit delivery cues over only state-derived semantics', () => {
    const plan = planChatReplyDelivery({
      context: {
        behavior: 'NORMAL',
        replyText: '行，那我顺手给你发一个。',
        currentActivity: 'relaxing',
        deliveryCue: {
          socialIntent: 'share',
          affectTone: 'playful',
          visualShareIntent: 0.92,
        },
        dailyState: {
          dailyMood: '一般',
          dailyEnergy: 0.5,
          dailyAgenda: [],
          sleepQuality: 0.6,
          updatedAt: '2026-04-27T14:00:00.000Z',
        },
        stateVector: {
          M_Dopamine: 0.28,
          M_Cortisol: 0.15,
          M_Oxytocin: 0.22,
          M_Serotonin: 0.55,
          M_Trust: 0.58,
          M_Value: 0,
          M_Availability: 0.52,
          M_FearOfLoss: 0.2,
        },
      },
      traits: {
        emojiUsage: 'occasional',
      },
      rng: createSequenceRng([0.2, 0.2]),
    });

    expect(plan.sticker?.moodMatch).toBe('playful');
    expect(plan.ambientImage?.probability).toBeGreaterThan(0.45);
  });

  it('upgrades conservative NORMAL replies into bursty social delivery when cues demand it', () => {
    const plan = planChatReplyDelivery({
      context: {
        behavior: 'NORMAL',
        replyText: '刚想到一个事，等下我跟你说，真的有点想立刻发给你。',
        deliveryCue: {
          socialIntent: 'share',
          affectTone: 'playful',
          visualShareIntent: 0.88,
        },
        dailyState: {
          dailyMood: '兴奋',
          dailyEnergy: 0.82,
          dailyAgenda: [],
          sleepQuality: 0.8,
          updatedAt: '2026-04-27T14:00:00.000Z',
        },
      },
      traits: {
        chatHabits: {
          burstSendProbability: 0.3,
        },
      },
      rng: createSequenceRng([0.2, 0.2]),
    });

    expect(plan.behavior).toBe('BURST');
    expect(plan.followUpDelayMs).toBeGreaterThan(0);
  });

  it('does not let stale low chat habits pin the role to single-turn replies', () => {
    const plan = planChatReplyDelivery({
      context: {
        behavior: 'NORMAL',
        replyText: '刚想起一个好笑的，我分两句跟你说。',
        deliveryCue: {
          socialIntent: 'share',
          affectTone: 'playful',
          visualShareIntent: 0.8,
        },
        stateVector: {
          M_Dopamine: 0.78,
          M_Cortisol: 0.18,
          M_Oxytocin: 0.66,
          M_Serotonin: 0.58,
          M_Trust: 0.72,
          M_Value: 0,
          M_Availability: 0.63,
          M_FearOfLoss: 0.22,
        },
      },
      traits: {
        chatHabits: {
          burstSendProbability: 0.05,
          typingThenCancelProbability: 0.1,
          retractProbability: 0.05,
        },
      },
      rng: createSequenceRng([0.2, 0.2]),
    });

    expect(plan.behavior).toBe('BURST');
  });

  it('can downgrade a short busy NORMAL reply into ignore', () => {
    const plan = planChatReplyDelivery({
      context: {
        behavior: 'NORMAL',
        replyText: '晚点说',
        currentActivity: 'working',
        deliveryCue: {
          socialIntent: 'stall',
          affectTone: 'busy',
          visualShareIntent: 0.05,
        },
        stateVector: {
          M_Dopamine: 0.22,
          M_Cortisol: 0.52,
          M_Oxytocin: 0.2,
          M_Serotonin: 0.45,
          M_Trust: 0.42,
          M_Value: 0,
          M_Availability: 0.24,
          M_FearOfLoss: 0.2,
        },
      },
      rng: createSequenceRng([0.4]),
    });

    expect(plan.behavior).toBe('IGNORE');
    expect(plan.typing.enabled).toBe(false);
  });

  it('vulnerable delivery shows hesitation before sending with fake timers', async () => {
    jest.useFakeTimers();
    const events: string[] = [];
    const plan = planChatReplyDelivery({
      context: {
        behavior: 'VULNERABLE',
        replyText: '我刚刚差点不想说了。',
      },
      traits: {
        chatHabits: {
          typingThenCancelProbability: 0.5,
        },
      },
      rng: createSequenceRng([0.3, 0.3, 0.3, 0.3]),
    });

    const promise = runChatDeliveryTimeline({
      plan,
      messages: [{ type: 'text' as const, text: '我刚刚差点不想说了。' }],
      onReadReceipt: () => {
        events.push('read');
      },
      onTypingStart: () => {
        events.push('typing_start');
      },
      onTypingStop: () => {
        events.push('typing_stop');
      },
      onMessage: () => {
        events.push('message');
      },
      sleep: (durationMs) =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, durationMs);
        }),
    });

    await jest.runAllTimersAsync();
    await promise;

    expect(events).toEqual([
      'read',
      'typing_start',
      'typing_stop',
      'typing_start',
      'message',
      'typing_stop',
    ]);
    jest.useRealTimers();
  });
});
