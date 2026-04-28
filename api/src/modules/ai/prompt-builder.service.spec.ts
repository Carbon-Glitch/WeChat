import { PromptBuilderService } from './prompt-builder.service';
import { DEFAULT_REPLY_LOGIC_RUNTIME_RULES } from './reply-logic.constants';
import type { PersonalityProfile } from './ai.types';

function buildProfile(
  overrides: Partial<PersonalityProfile> = {},
): PersonalityProfile {
  return {
    characterId: 'char-1',
    name: '测试角色',
    relationship: '朋友',
    expertDomains: [],
    traits: {
      speechPatterns: [],
      catchphrases: [],
      topicsOfInterest: [],
      emotionalTone: '自然',
      responseLength: 'medium',
      emojiUsage: 'occasional',
    },
    memorySummary: '',
    ...overrides,
  };
}

describe('PromptBuilderService legacy system prompt fallback', () => {
  const replyLogicRules = {
    getRules: jest.fn().mockResolvedValue(DEFAULT_REPLY_LOGIC_RUNTIME_RULES),
  };
  const worldService = {
    getWorldCalendar: jest.fn().mockResolvedValue({
      location: {
        source: 'default',
        sourceIp: null,
        country: '中国',
        region: '浙江',
        city: '杭州',
        latitude: 30.2741,
        longitude: 120.1551,
        timezone: 'Asia/Shanghai',
        resolvedAt: '2026-04-28T10:00:00.000Z',
      },
      year: 2026,
      month: 4,
      day: 28,
      hour: 10,
      minute: 0,
      weekday: 2,
      dateTimeText: '2026-04-28 10:00',
      timeText: '10:00',
      displayLocation: '杭州',
    }),
  };

  const service = new PromptBuilderService(
    replyLogicRules as never,
    worldService as never,
  );

  it('ignores legacy systemPrompt once modern scene prompting is configured', async () => {
    const prompt = await service.buildChatSystemPrompt(
      buildProfile({
        coreLogic: '新的底层逻辑',
        scenePrompts: {
          chat: '新的聊天场景提示词',
        },
        systemPrompt: '旧 system prompt',
      }),
    );

    expect(prompt).toContain('新的底层逻辑');
    expect(prompt).toContain('新的聊天场景提示词');
    expect(prompt).not.toContain('旧 system prompt');
    expect(prompt).not.toContain('<legacy_system_prompt>');
  });

  it('keeps legacy systemPrompt fallback for characters still on the old prompt path', async () => {
    const prompt = await service.buildChatSystemPrompt(
      buildProfile({
        basePrompt: '旧基础提示词',
        systemPrompt: '旧 system prompt',
      }),
    );

    expect(prompt).toContain('<legacy_system_prompt>');
    expect(prompt).toContain('旧 system prompt');
  });
});
