import {
  applyNpcStateDelta,
  buildStructuredReplyHistoryText,
  buildStructuredReplyTimingText,
  buildNpcStatePromptSection,
  extractStructuredReplyBeats,
  hasStructuredReplyNonTextBeats,
  normalizeNpcStateVector,
  normalizeStructuredReplyPlan,
  structuredPlanToReplyText,
} from './npc-state-vector';
import type { PersonalityProfile } from './ai.types';

describe('npc state vector helpers', () => {
  it('normalizes state values into their allowed ranges', () => {
    const state = normalizeNpcStateVector({
      M_Dopamine: 2,
      M_Cortisol: -1,
      M_Oxytocin: 0.33333,
      M_Serotonin: 0.5,
      M_Trust: 0.45,
      M_Value: -2,
      M_Availability: 1.5,
      M_FearOfLoss: Number.NaN,
    });

    expect(state).toMatchObject({
      M_Dopamine: 1,
      M_Cortisol: 0,
      M_Oxytocin: 0.333,
      M_Value: -1,
      M_Availability: 1,
      M_FearOfLoss: 0.2,
    });
  });

  it('applies bounded deltas without leaving vector ranges', () => {
    const state = normalizeNpcStateVector({
      M_Dopamine: 0.9,
      M_Cortisol: 0.1,
      M_Oxytocin: 0.4,
      M_Serotonin: 0.5,
      M_Trust: 0.45,
      M_Value: 0.9,
      M_Availability: 0.55,
      M_FearOfLoss: 0.2,
    });

    expect(
      applyNpcStateDelta(state, {
        M_Dopamine: 0.8,
        M_Cortisol: -0.8,
        M_Value: 0.8,
      }),
    ).toMatchObject({
      M_Dopamine: 1,
      M_Cortisol: 0,
      M_Value: 1,
    });
  });

  it('keeps IGNORE silent and converts burst messages to split text', () => {
    const ignored = normalizeStructuredReplyPlan({
      behavior: 'IGNORE',
      messages: ['不该发出'],
      stateDelta: { M_Cortisol: 0.2 },
      deliveryCue: {
        socialIntent: 'stall',
        affectTone: 'busy',
        visualShareIntent: 0.1,
      },
    });
    expect(ignored.messages).toEqual([]);
    expect(structuredPlanToReplyText(ignored)).toBe('');

    const burst = normalizeStructuredReplyPlan({
      behavior: 'BURST',
      messages: ['第一句', '第二句', '第三句'],
      stateDelta: {},
      deliveryCue: {
        socialIntent: 'share',
        affectTone: 'playful',
        visualShareIntent: 0.8,
      },
    });
    expect(structuredPlanToReplyText(burst)).toBe(
      '第一句||SPLIT||第二句||SPLIT||第三句',
    );
    expect(burst.deliveryCue.socialIntent).toBe('share');
  });

  it('normalizes beats and derives text/image metadata from them', () => {
    const plan = normalizeStructuredReplyPlan({
      behavior: 'BURST',
      messages: ['旧字段会被 beats 覆盖'],
      beats: [
        { kind: 'text', text: '先等下' },
        { kind: 'sticker', mood: 'playful', label: '坏笑' },
        {
          kind: 'image_generate',
          prompt: '冷淡日常感的下班自拍，窗边自然光，真实手机随手拍',
          caption: '该我了',
          shareKind: 'selfie',
        },
      ],
      stateDelta: {},
      deliveryCue: {
        socialIntent: 'share',
        affectTone: 'playful',
        visualShareIntent: 0.9,
      },
    });

    expect(plan.messages).toEqual(['先等下']);
    expect(plan.imageIntent?.prompt).toContain('冷淡日常感的下班自拍');
    expect(extractStructuredReplyBeats(plan)).toHaveLength(3);
    expect(hasStructuredReplyNonTextBeats(plan)).toBe(true);
    expect(buildStructuredReplyTimingText(plan)).toBe('先等下');
    expect(buildStructuredReplyHistoryText(plan)).toContain('发送了一个表情包');
    expect(buildStructuredReplyHistoryText(plan)).toContain('发了一张图');
  });

  it('renders state into the chat prompt', () => {
    const profile = {
      characterId: 'char_test',
      name: '测试',
      relationship: '朋友',
      expertDomains: [],
      traits: {
        speechPatterns: [],
        catchphrases: [],
        topicsOfInterest: [],
        emotionalTone: '自然',
        responseLength: 'short',
        emojiUsage: 'none',
      },
      memorySummary: '',
      stateVector: {
        M_Dopamine: 0.8,
        M_Cortisol: 0.2,
        M_Oxytocin: 0.7,
        M_Serotonin: 0.5,
        M_Trust: 0.7,
        M_Value: 0.1,
        M_Availability: 0.5,
        M_FearOfLoss: 0.3,
      },
    } satisfies PersonalityProfile;

    const section = buildNpcStatePromptSection(profile);
    expect(section).toContain('<npc_state_vector>');
    expect(section).toContain('M_Dopamine=0.80');
    expect(section).toContain('Stage 3');
  });
});
