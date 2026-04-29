import {
  buildRecipeFromRichCharacterDraft,
  normalizeRichGeneratedCharacterDraft,
  type GeneratedCharacterDraftContext,
} from './generated-character-draft';

describe('generated character draft helpers', () => {
  const context: GeneratedCharacterDraftContext = {
    roleBrief: '能长期陪伴处理验证冲突的情绪支持伙伴',
    relationshipLabel: '能长期陪伴处理验证冲突的情绪支持伙伴',
    relationshipType: 'expert',
    expertDomains: ['情绪支持', '关系沟通'],
    coverageGapSummary: '现有好友里缺少一个能稳稳接住这类情绪的人',
    matchReasonHint: '这段时间反复出现这种冲突，认识这样的人不突兀。',
  };

  it('rejects descriptive role labels as display names and falls back to a concise name', () => {
    const draft = normalizeRichGeneratedCharacterDraft(
      {
        name: '能长期陪伴处理验证冲突的情绪支持伙伴',
        relationship: '能接住情绪波动的人',
      },
      context,
    );

    expect(draft.name).not.toBe(context.relationshipLabel);
    expect(draft.name.length).toBeLessThanOrEqual(24);
    expect(draft.name).not.toContain('长期');
    expect(draft.name).not.toContain('处理');
  });

  it('maps rich draft fields into a character recipe with hidden identity preserved in memory', () => {
    const draft = normalizeRichGeneratedCharacterDraft(
      {
        name: '薄荷桥',
        realName: '林晓雨',
        relationship: '半熟的夜聊对象',
        hiddenIdentity: '白天在心理热线值班',
        bio: '她总能把人从情绪边缘拉回来一点。',
        occupation: '夜班编辑',
        background: '经常在夜里处理别人的情绪求助，也在学着处理自己的。',
        motivation: '不想让人一个人熬过去。',
        worldview: '先把今晚过完，再谈更远的答案。',
        narrativeHook: '她像是总能在凌晨两点上线的人。',
        coreLogic: '先接住，再慢慢拆。',
        chatScenePrompt: '聊天时不抢答，不灌鸡汤。',
        momentsPostPrompt: '朋友圈像夜里留声机。',
        momentsCommentPrompt: '评论短一点，留一点余地。',
        greeting: '你好呀，最近总觉得会遇见你。',
        proactivePrompt: '只在对方明显快撑不住时才主动发消息。',
        memorySummary: '她记得用户在冲突里最怕被误解。',
      },
      context,
    );

    const recipe = buildRecipeFromRichCharacterDraft(draft);

    expect(recipe.identity.name).toBe('薄荷桥');
    expect(recipe.prompting.scenePrompts.chat).toBe('聊天时不抢答，不灌鸡汤。');
    expect(recipe.prompting.scenePrompts.greeting).toBe(
      '你好呀，最近总觉得会遇见你。',
    );
    expect(recipe.memorySeed.coreMemory).toContain(
      '隐藏身份：白天在心理热线值班',
    );
    expect(recipe.prompting.coreLogic).toBe('先接住，再慢慢拆。');
  });
});
