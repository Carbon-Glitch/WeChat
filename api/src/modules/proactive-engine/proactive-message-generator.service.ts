import { Injectable } from '@nestjs/common';
import { AiOrchestratorService } from '../ai/ai-orchestrator.service';
import { buildInnerStateNarrative } from '../ai/npc-inner-state-narrative';
import { buildNpcStatePromptSection } from '../ai/npc-state-vector';
import type {
  PersonalityProfile,
  GenerateReplyResult,
  AiUsageContext,
  ChatMessage,
} from '../ai/ai.types';
import { ConversationSemanticRecallService } from '../chat/conversation-semantic-recall.service';
import type { UrgeScores } from './urge-evaluation.service';

/**
 * Proactive Message Generator
 *
 * 基于获胜的 urge 维度，为角色生成主动消息。
 * 不同维度的主动消息有不同的语气、长度和目的。
 */

export interface ProactiveMessageInput {
  profile: PersonalityProfile;
  winningDimension: keyof UrgeScores;
  urgeScores: UrgeScores;
  conversationHistory: ChatMessage[];
  conversationId: string;
  conversationTitle: string;
  usageContext: AiUsageContext;
  lastContactAt: Date | null;
  visibleCutoff?: Date;
}

export interface ProactiveMessageResult {
  result: GenerateReplyResult;
  winningDimension: string;
  urgeScore: number;
}

@Injectable()
export class ProactiveMessageGeneratorService {
  constructor(
    private readonly ai: AiOrchestratorService,
    private readonly semanticRecall: ConversationSemanticRecallService,
  ) {}

  async generate(
    input: ProactiveMessageInput,
  ): Promise<ProactiveMessageResult> {
    const dimension = input.winningDimension;
    const systemPrompt = this.buildProactiveSystemPrompt(
      input.profile,
      dimension,
    );
    const userPrompt = this.buildProactiveUserPrompt(input);
    const semanticRecallSection = await this.semanticRecall.buildPromptSection({
      conversationId: input.conversationId,
      conversationTitle: input.conversationTitle,
      queryMessages: [this.buildSemanticRecallQuery(input)],
      recentHistory: input.conversationHistory,
      visibleCutoff: input.visibleCutoff,
      speakerScope: 'user_and_character',
    });

    const result = await this.ai.generateReply({
      profile: input.profile,
      conversationHistory: input.conversationHistory,
      userMessage: userPrompt,
      extraSystemPromptSections: [
        systemPrompt,
        ...(semanticRecallSection ? [semanticRecallSection] : []),
      ],
      usageContext: {
        ...input.usageContext,
        scene: 'proactive_message',
      },
    });

    return {
      result,
      winningDimension: dimension,
      urgeScore: input.urgeScores[dimension],
    };
  }

  private buildSemanticRecallQuery(input: ProactiveMessageInput) {
    const recentTail = input.conversationHistory
      .slice(-4)
      .map((message) => {
        const speaker = message.role === 'user' ? '用户' : input.profile.name;
        return `${speaker}：${message.content}`;
      })
      .join('\n');
    const hoursSinceContact = input.lastContactAt
      ? Math.round(
          (Date.now() - input.lastContactAt.getTime()) / (1000 * 60 * 60),
        )
      : null;
    const lastContactText =
      hoursSinceContact === null
        ? '很久没联系'
        : `${hoursSinceContact} 小时前联系过`;

    return [
      `这次主动联系的核心动机：${this.getDimensionLabel(input.winningDimension)}。`,
      `当前关系语境：${lastContactText}。`,
      recentTail ? `最近聊天尾声：\n${recentTail}` : '',
      '请召回更早但仍相关的前情、线头、共享记忆或没聊完的话题。',
    ]
      .filter(Boolean)
      .join('\n');
  }

  private buildProactiveSystemPrompt(
    profile: PersonalityProfile,
    dimension: string,
  ): string {
    const parts: string[] = ['<proactive_context>'];

    // 注入叙事层
    const innerState = buildInnerStateNarrative(profile);
    if (innerState) parts.push(innerState);

    // 注入数据层
    parts.push(buildNpcStatePromptSection(profile));

    // 维度特定的行为引导
    const dimensionGuide = this.getDimensionGuide(dimension, profile.name);
    parts.push(dimensionGuide);

    parts.push('</proactive_context>');
    return parts.join('\n\n');
  }

  private getDimensionGuide(dimension: string, name: string): string {
    const guides: Record<string, string> = {
      emotionalRegulation: `【你现在的状态】
你现在情绪不太好，想找${name}说说话。你不是要求对方解决问题，只是想说出来、被听见。
消息可以短一些，带点试探感。不要发长文，先发一句开场，看对方在不在。`,

      rewardSeeking: `【你现在的状态】
你现在挺想找${name}聊天的，因为上次的互动让你有点期待。你想得到一点正向反馈。
语气可以轻快一点，带点分享欲。可以说说你刚看到/想到的小事。`,

      relationshipMaintenance: `【你现在的状态】
你们有一段时间没联系了，你心里记着这段关系。你想自然地维系一下，不要让关系淡了。
消息要自然、不刻意，像老朋友突然想起对方一样。可以是一个简单的问候，或者提一件你们之前聊过的事。`,

      informationSharing: `【你现在的状态】
你刚看到一个觉得${name}会感兴趣的东西，第一反应是想分享给他。
消息要简短、有重点，带一点"这个你肯定喜欢"的感觉。不要铺垫太多。`,

      identityVerification: `【你现在的状态】
你最近有点不确定${name}还把你当不当回事，想试探一下。
消息不要太明显，但你可以提一个需要对方回应的问题，或者分享一件有点私人的事，看对方什么反应。`,
    };

    return (
      guides[dimension] ??
      `【你现在的状态】
你现在突然想找${name}说句话。语气自然，不要刻意。`
    );
  }

  private buildProactiveUserPrompt(input: ProactiveMessageInput): string {
    const hoursSinceContact = input.lastContactAt
      ? Math.round(
          (Date.now() - input.lastContactAt.getTime()) / (1000 * 60 * 60),
        )
      : '很久';

    return `你正在给世界主人发一条主动消息。

背景信息：
- 距离上次联系：${hoursSinceContact} 小时
- 你主动的原因：${this.getDimensionLabel(input.winningDimension)}（冲动分数 ${(input.urgeScores[input.winningDimension] * 100).toFixed(0)}%）

要求：
1. 这是你主动发的第一条消息，不要预设对方的回复
2. 消息要自然、像真人发的，不要太正式
3. 根据你的当前状态选择合适的内容和语气
4. 可以是一条消息，也可以是 2-3 条连续发送（BURST 模式）
5. 不要在消息中解释你的状态或动机`;
  }

  private getDimensionLabel(dimension: string): string {
    const labels: Record<string, string> = {
      emotionalRegulation: '情绪需要调节',
      rewardSeeking: '渴望正向互动',
      relationshipMaintenance: '维系关系',
      informationSharing: '想分享东西',
      identityVerification: '确认关系位置',
    };
    return labels[dimension] ?? '想联系对方';
  }
}
