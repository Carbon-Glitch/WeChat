import {
  buildDynamicChatContextSection,
  retrieveRelevantConversationMemories,
  stripTrailingDuplicateUserTurn,
} from './chat-context-signals';
import type { ChatMessage } from './ai.types';

describe('chat context signals', () => {
  const history: ChatMessage[] = [
    {
      role: 'user',
      content: '我最近在改简历，卡在项目经历那一段。',
    },
    {
      role: 'assistant',
      content: '你先别急，我回头帮你顺一版项目经历。',
    },
    {
      role: 'user',
      content: '昨晚又因为这个失眠了，脑子一直转。',
    },
    {
      role: 'assistant',
      content: '先睡，明天我们继续，不用一口气全扛完。',
    },
  ];

  it('retrieves relevant memories for resumed topics', () => {
    const memories = retrieveRelevantConversationMemories({
      conversationHistory: history,
      userMessage: '你上次说的简历项目经历那块还能继续帮我看看吗？',
    });

    expect(memories.length).toBeGreaterThan(0);
    expect(memories[0]?.summary).toContain('简历');
  });

  it('builds dynamic chat context with topic recall, open loop, and emotional cue', () => {
    const section = buildDynamicChatContextSection({
      conversationHistory: history,
      userMessage: '我有点崩，你上次答应帮我看的简历还能继续吗？',
    });

    expect(section).toContain('此刻最相关的旧话题');
    expect(section).toContain('还没完全接住的线头');
    expect(section).toContain('用户情绪在前');
    expect(section).toContain('自然想起来');
  });

  it('strips a duplicated trailing user turn before model request assembly', () => {
    const deduped = stripTrailingDuplicateUserTurn({
      conversationHistory: [
        ...history,
        {
          role: 'user',
          content: '你上次说的简历项目经历那块还能继续帮我看看吗？',
        },
      ],
      userMessage: '你上次说的简历项目经历那块还能继续帮我看看吗？',
    });

    expect(deduped).toHaveLength(history.length);
    expect(deduped[deduped.length - 1]?.content).toBe(
      history[history.length - 1]?.content,
    );
  });
});
