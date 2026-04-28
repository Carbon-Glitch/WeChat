import { Injectable, Logger } from '@nestjs/common';
import {
  Agent,
  MemorySession,
  OpenAIResponsesModel,
  OutputGuardrailTripwireTriggered,
  Runner,
  assistant,
  run,
  system,
  tool,
  user,
  type AgentInputItem,
  type OutputGuardrail,
  type RunContext,
} from '@openai/agents';
import OpenAI from 'openai';
import { z } from 'zod';
import type {
  AiUsageContext,
  AiUsageMetrics,
  ChatMessage,
  ChatTurnReadinessResult,
  PersonalityProfile,
  StructuredReplyPlan,
} from './ai.types';
import {
  StructuredReplyPlanSchema,
  normalizeStructuredReplyPlan,
} from './npc-state-vector';

const TurnReadinessSchema = z.object({
  decision: z.enum(['READY', 'HOLD']),
  confidence: z.number().min(0).max(1),
  suggestedWaitMs: z.number().int().min(400).max(4_000).optional(),
  rationale: z.string().max(160),
  ownerTurnSummary: z.string().max(160).optional(),
});

const BubbleNaturalnessSchema = z.object({
  isNatural: z.boolean(),
  problematicIndexes: z.array(z.number().int().min(0).max(3)).max(4),
  rationale: z.string().max(160),
  recommendation: z.enum(['keep', 'retry_with_fewer_bubbles']),
});

const ImageSharePlannerInputSchema = z.object({
  shareKind: z.enum(['selfie', 'instant_photo', 'scene', 'proof', 'mood']),
  reason: z.string().min(1).max(120),
  subjectHint: z.string().max(80).optional(),
  moodHint: z.string().max(80).optional(),
});

type ImageSharePlannerInput = z.infer<typeof ImageSharePlannerInputSchema>;

type BubbleNaturalnessOutput = z.infer<typeof BubbleNaturalnessSchema>;

type SharedAgentContext = {
  profileName: string;
  relationship: string;
  currentActivity?: string | null;
  conversationId?: string;
  characterId?: string;
  ownerTurnMessages: string[];
  usageContext?: AiUsageContext;
};

type BeatPlanAgentContext = SharedAgentContext & {
  systemPrompt: string;
  retryReason?: string;
};

@Injectable()
export class ChatTurnAgentService {
  private readonly logger = new Logger(ChatTurnAgentService.name);

  async evaluateTurnReadiness(input: {
    client: OpenAI;
    model: string;
    profile: PersonalityProfile;
    conversationHistory: ChatMessage[];
    ownerTurnMessages: string[];
    chatContext?: { currentActivity?: string | null };
    usageContext?: AiUsageContext;
  }): Promise<ChatTurnReadinessResult> {
    const agent = new Agent<SharedAgentContext, typeof TurnReadinessSchema>({
      name: 'Direct chat turn readiness',
      model: new OpenAIResponsesModel(input.client, input.model),
      modelSettings: {
        temperature: 0.15,
        maxTokens: 220,
        truncation: 'auto',
        store: false,
        reasoning: { effort: 'minimal' },
        text: { verbosity: 'low' },
      },
      instructions: (runContext) => {
        const context = runContext.context;
        return [
          '你不是在替角色回复用户。',
          '你的任务是判断：在微信式聊天里，用户这轮是不是大概率已经说完了，还是像还在继续补充。',
          '把当前输入里的多条 user 消息视为同一个连续回合，而不是独立问题。',
          '只有当这一轮语义已经基本闭合，角色现在回复会显得自然时，才返回 READY。',
          '如果像是在继续铺垫、补充、修正、接着解释、刚发完图等补说明，优先返回 HOLD。',
          '不要因为用户发得短就机械 HOLD；只有在你真觉得对方还会继续发时才 HOLD。',
          'suggestedWaitMs 只在 HOLD 时填写，通常 700 到 2600ms，最多 4000ms。',
          `角色：${context.profileName}；关系：${context.relationship}。`,
          `角色当前状态：${context.currentActivity?.trim() || 'free'}。`,
          `这轮连续消息数：${context.ownerTurnMessages.length}。`,
        ].join('\n');
      },
      outputType: TurnReadinessSchema,
    });

    const result = await this.runWithEphemeralSession({
      agent,
      client: input.client,
      model: input.model,
      history: input.conversationHistory,
      currentTurnMessages: input.ownerTurnMessages,
      context: {
        profileName: input.profile.name,
        relationship: input.profile.relationship,
        currentActivity: input.chatContext?.currentActivity,
        conversationId: input.usageContext?.conversationId,
        characterId: input.profile.characterId,
        ownerTurnMessages: input.ownerTurnMessages,
        usageContext: input.usageContext,
      },
      workflowName: 'chat_turn_readiness',
      groupId: input.usageContext?.conversationId ?? input.profile.characterId,
      traceMetadata: {
        scene: input.usageContext?.scene ?? 'chat_turn_readiness',
        characterId: input.profile.characterId,
      },
      historyLimit: 20,
      modelSettings: {
        temperature: 0.15,
        maxTokens: 220,
        truncation: 'auto',
        store: false,
        reasoning: { effort: 'minimal' },
        text: { verbosity: 'low' },
      },
    });

    const parsedOutput = TurnReadinessSchema.safeParse(result.finalOutput);
    if (!parsedOutput.success) {
      return {
        decision: 'READY',
        confidence: 0.5,
        rationale: 'turn_readiness_empty_output',
      };
    }

    const finalOutput = parsedOutput.data;
    return {
      decision: finalOutput.decision,
      confidence: finalOutput.confidence,
      suggestedWaitMs:
        finalOutput.decision === 'HOLD'
          ? (finalOutput.suggestedWaitMs ?? 1_200)
          : undefined,
      rationale: finalOutput.rationale,
      ownerTurnSummary: finalOutput.ownerTurnSummary,
    };
  }

  async planStructuredReply(input: {
    client: OpenAI;
    model: string;
    profile: PersonalityProfile;
    systemPrompt: string;
    conversationHistory: ChatMessage[];
    ownerTurnMessages: string[];
    chatContext?: { currentActivity?: string | null };
    temperature?: number;
    usageContext?: AiUsageContext;
  }): Promise<{
    plan: StructuredReplyPlan;
    usage?: AiUsageMetrics;
    model?: string;
  }> {
    const context: BeatPlanAgentContext = {
      systemPrompt: input.systemPrompt,
      profileName: input.profile.name,
      relationship: input.profile.relationship,
      currentActivity: input.chatContext?.currentActivity,
      conversationId: input.usageContext?.conversationId,
      characterId: input.profile.characterId,
      ownerTurnMessages: input.ownerTurnMessages,
      usageContext: input.usageContext,
    };
    const sharedModelSettings = {
      temperature: input.temperature ?? 0.85,
      maxTokens: 700,
      truncation: 'auto' as const,
      store: false,
      reasoning: { effort: 'low' as const },
      text: { verbosity: 'low' as const },
    };
    const outputGuardrail = this.createBubbleNaturalnessGuardrail(
      input.client,
      input.model,
    );

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const attemptContext: BeatPlanAgentContext =
        attempt === 0
          ? context
          : {
              ...context,
              retryReason:
                '上一版 messages 有半截句、悬空连接词或不适合单独发出的气泡。减少条数，并确保每条都能单独成立。',
            };
      const agent = new Agent<
        BeatPlanAgentContext,
        typeof StructuredReplyPlanSchema
      >({
        name: 'NPC beat planner',
        model: new OpenAIResponsesModel(input.client, input.model),
        modelSettings: sharedModelSettings,
        instructions: (runContext) => {
          const agentContext = runContext.context;
          return [
            agentContext.systemPrompt,
            '<sdk_chat_delivery_contract>',
            '你必须返回结构化 reply plan。',
            'messages 是最终真正要发给用户的聊天气泡，不是段落切分结果。',
            '把当前输入里的多条 user 消息视为同一个连续回合整体理解，不要只抓最后一句。',
            '回复长度规则（必须遵守）：NORMAL=1条短句(2-20字)；BURST=2-5条短句；SILENT=1条只发"。""…"或" "；ESSAY=1条长文(100-300字)；IGNORE=空。',
            '真人的回复经常只有2-5个字：哈哈、确实、笑死、？、嗯嗯、哦。',
            '情绪主导决策：如果此刻不想说话，用 SILENT 或 IGNORE；如果情绪激动想倾诉，用 ESSAY。',
            '不要每条都回，你不是客服。如果用户的消息无聊/重复/让你无语，优先 SILENT。',
            '如果 behavior 是 NORMAL/BURST，每条消息最多20字，总字数不超过50字。',
            '如果 behavior 是 ESSAY，可以写 100-300 字，不受20字限制。',
            '如果 behavior 是 SILENT，messages 必须是 ["."] 或 ["…"] 或 [" "]，表示无语但不想晾着对方。',
            '如果你判断这轮应该真的发一张生成图片，而不是只用文字假装，请调用 plan_image_share 工具来准备图片提示词，并把返回的 prompt 写进 imageIntent.prompt。',
            '只有在你真的要发图片附件时才填写 imageIntent。不要在 messages 里写“（发了一张……）”“[图片]”这种舞台说明冒充发图。',
            '当用户发来照片、现场图、证明图，然后用“该你了”“轮到你了”“你也来一张”这类社交语气把球踢回来时，如果角色会顺手回图，就调用 plan_image_share。',
            '如果要 BURST，必须让每条气泡都像真人会单独发出去的一条消息。',
            '每条消息都必须语义完整、独立成立。',
            '不要输出只剩逗号、顿号、连接词、铺垫词的半截气泡。',
            '严禁长段落、书面语、客服话术（ESSAY 除外）。',
            `角色：${agentContext.profileName}；关系：${agentContext.relationship}。`,
            `角色当前状态：${agentContext.currentActivity?.trim() || 'free'}。`,
            `用户这一回合连续发了 ${agentContext.ownerTurnMessages.length} 条。`,
            agentContext.retryReason
              ? `修正要求：${agentContext.retryReason}`
              : '',
            '</sdk_chat_delivery_contract>',
          ]
            .filter(Boolean)
            .join('\n\n');
        },
        outputType: StructuredReplyPlanSchema,
        outputGuardrails: [outputGuardrail],
        tools: [this.createImageSharePlannerTool()],
      });

      try {
        const result = await this.runWithEphemeralSession({
          agent,
          client: input.client,
          model: input.model,
          history: input.conversationHistory,
          currentTurnMessages: input.ownerTurnMessages,
          context: attemptContext,
          workflowName: 'chat_beat_plan',
          groupId:
            input.usageContext?.conversationId ?? input.profile.characterId,
          traceMetadata: {
            scene: input.usageContext?.scene ?? 'chat_reply',
            characterId: input.profile.characterId,
            attempt: String(attempt + 1),
          },
          historyLimit: 28,
          modelSettings: sharedModelSettings,
        });
        const parsedPlan = StructuredReplyPlanSchema.safeParse(
          result.finalOutput,
        );
        const plan = parsedPlan.success
          ? normalizeStructuredReplyPlan(parsedPlan.data)
          : normalizeStructuredReplyPlan({
              behavior: 'NORMAL',
              messages: ['收到。'],
              stateDelta: {},
              deliveryCue: {
                socialIntent: 'engage',
                affectTone: 'warm',
                visualShareIntent: 0.2,
              },
            });
        return {
          plan,
          usage: this.toAiUsageMetrics(result.state.usage),
          model: input.model,
        };
      } catch (error) {
        if (
          error instanceof OutputGuardrailTripwireTriggered &&
          attempt === 0
        ) {
          this.logger.warn(
            `Beat plan guardrail tripped for ${input.profile.characterId}, retrying with stricter standalone-bubble instruction.`,
          );
          continue;
        }
        throw error;
      }
    }

    throw new Error('Beat plan generation failed after retry');
  }

  private createBubbleNaturalnessGuardrail(
    client: OpenAI,
    model: string,
  ): OutputGuardrail<typeof StructuredReplyPlanSchema, BeatPlanAgentContext> {
    return {
      name: 'bubble_naturalness_guardrail',
      execute: async ({ agentOutput, context }) => {
        const guardrailAgent = new Agent<
          BeatPlanAgentContext,
          typeof BubbleNaturalnessSchema
        >({
          name: 'Bubble naturalness guardrail',
          model: new OpenAIResponsesModel(client, model),
          modelSettings: {
            temperature: 0,
            maxTokens: 220,
            truncation: 'auto',
            store: false,
            reasoning: { effort: 'minimal' },
            text: { verbosity: 'low' },
          },
          instructions: (runContext) => {
            const guardrailContext = runContext.context;
            return [
              '你在做微信聊天气泡质量检查，不是在继续回复用户。',
              '判断下面这组 messages 是否适合作为真人连续发出的聊天气泡。',
              '如果某条消息是半截句、悬空逗号、只剩连接词、明显依赖上一条才成立，就判为不自然。',
              '像“行”“哈哈”“嗯”“晚点回你”这种本来就能独立成立的短句，不算问题。',
              `角色：${guardrailContext.profileName}；关系：${guardrailContext.relationship}。`,
            ].join('\n');
          },
          outputType: BubbleNaturalnessSchema,
        });

        const inspectionInput = [
          '请检查这组 messages 是否自然：',
          JSON.stringify(agentOutput.messages),
        ].join('\n');
        const result = await run(guardrailAgent, inspectionInput, {
          context: context.context,
          maxTurns: 1,
        });
        const parsedOutput = BubbleNaturalnessSchema.safeParse(
          result.finalOutput,
        );
        const finalOutput: BubbleNaturalnessOutput | undefined =
          parsedOutput.success ? parsedOutput.data : undefined;
        return {
          tripwireTriggered: finalOutput?.isNatural === false,
          outputInfo: finalOutput,
        };
      },
    };
  }

  private createImageSharePlannerTool() {
    const shareLabels: Record<ImageSharePlannerInput['shareKind'], string> = {
      selfie: '自然真实的自拍或近照',
      instant_photo: '随手拍的即时照片',
      scene: '眼前场景或所在环境的现场照片',
      proof: '用来回应对方、证明自己确实在场的照片',
      mood: '氛围感照片',
    };

    return tool<typeof ImageSharePlannerInputSchema, BeatPlanAgentContext>({
      name: 'plan_image_share',
      description:
        '当角色决定这轮要真的发一张图片附件时调用，返回更适合文生图的图片提示词。',
      parameters: ImageSharePlannerInputSchema,
      execute: (
        input: ImageSharePlannerInput,
        runContext: RunContext<BeatPlanAgentContext>,
      ) => {
        const context = runContext.context;
        const shareLabel = shareLabels[input.shareKind];
        const recentTurn = context.ownerTurnMessages
          .map((message) => message.trim())
          .filter(Boolean)
          .slice(-3)
          .join(' / ');

        return {
          prompt: [
            `${context.profileName}，${shareLabel}。`,
            `当前关系：${context.relationship}。`,
            context.currentActivity?.trim()
              ? `当前状态或活动：${context.currentActivity.trim()}。`
              : '',
            `发图动机：${input.reason}。`,
            input.subjectHint?.trim()
              ? `主体重点：${input.subjectHint.trim()}。`
              : '',
            input.moodHint?.trim()
              ? `氛围要求：${input.moodHint.trim()}。`
              : '',
            recentTurn ? `这轮聊天语境：${recentTurn}。` : '',
            '要求：真实微信聊天里会顺手发出来的照片质感，克制自然，不要二次元，不要海报感，不要拼贴，不要文字水印。',
          ]
            .filter(Boolean)
            .join(' '),
        };
      },
    });
  }

  private async runWithEphemeralSession<TContext>(input: {
    agent: Agent<TContext, any>;
    client: OpenAI;
    model: string;
    history: ChatMessage[];
    currentTurnMessages: string[];
    context: TContext;
    workflowName: string;
    groupId?: string;
    traceMetadata?: Record<string, string>;
    historyLimit: number;
    modelSettings: {
      temperature: number;
      maxTokens: number;
      truncation: 'auto';
      store: boolean;
      reasoning: { effort: 'minimal' | 'low' | 'medium' | 'high' };
      text: { verbosity: 'low' | 'medium' | 'high' };
    };
  }) {
    const session = new MemorySession({
      initialItems: this.buildHistoryItems(input.history),
    });
    const runner = new Runner({
      model: new OpenAIResponsesModel(input.client, input.model),
      modelSettings: input.modelSettings,
      tracingDisabled: false,
      traceIncludeSensitiveData: false,
      workflowName: input.workflowName,
      groupId: input.groupId,
      traceMetadata: input.traceMetadata,
    });
    return runner.run(
      input.agent,
      input.currentTurnMessages.map((message) => user(message)),
      {
        context: input.context,
        session,
        sessionInputCallback: (historyItems, newItems) => [
          ...historyItems.slice(-input.historyLimit),
          ...newItems,
        ],
        maxTurns: 1,
      },
    );
  }

  private buildHistoryItems(history: ChatMessage[]): AgentInputItem[] {
    const items: AgentInputItem[] = [];
    for (const message of history) {
      const text = message.content.trim();
      if (!text) {
        continue;
      }

      if (message.role === 'assistant') {
        items.push(assistant(text));
        continue;
      }
      if (message.role === 'system') {
        items.push(system(text));
        continue;
      }
      items.push(user(text));
    }

    return items;
  }

  private toAiUsageMetrics(usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  }) {
    if (!usage) {
      return undefined;
    }

    const metrics: AiUsageMetrics = {
      promptTokens: usage.inputTokens,
      completionTokens: usage.outputTokens,
      totalTokens: usage.totalTokens,
      raw: {
        inputTokens: usage.inputTokens ?? 0,
        outputTokens: usage.outputTokens ?? 0,
        totalTokens: usage.totalTokens ?? 0,
      },
    };

    return metrics;
  }
}
