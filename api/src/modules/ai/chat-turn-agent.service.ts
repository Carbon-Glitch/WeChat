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
  StructuredAffectTone,
  StructuredReplyBeat,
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

const StickerReplyPlannerInputSchema = z.object({
  count: z.number().int().min(1).max(3).default(1),
  mood: z
    .enum([
      'happy',
      'playful',
      'warm',
      'comfort',
      'tired',
      'awkward',
      'anxious',
      'grateful',
      'annoyed',
      'busy',
    ] as const satisfies readonly StructuredAffectTone[])
    .optional(),
  reason: z.string().min(1).max(120),
  labelHint: z.string().max(40).optional(),
});

type StickerReplyPlannerInput = z.infer<typeof StickerReplyPlannerInputSchema>;

type BubbleNaturalnessOutput = z.infer<typeof BubbleNaturalnessSchema>;

type SharedAgentContext = {
  profileName: string;
  relationship: string;
  relationshipStage?: string;
  dailyMood?: string;
  dailyEnergy?: number;
  openThreads: string[];
  activeGoals: string[];
  currentActivity?: string | null;
  conversationId?: string;
  characterId?: string;
  ownerTurnMessages: string[];
  usageContext?: AiUsageContext;
};

type BeatPlanAgentContext = SharedAgentContext & {
  systemPrompt: string;
  retryReason?: string;
  /** 动态注入的 few-shot 示例，根据当前状态选择 */
  fewShotExamples?: string;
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
          context.relationshipStage
            ? `关系阶段：${context.relationshipStage}。`
            : '',
          context.dailyMood ? `今日情绪：${context.dailyMood}。` : '',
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
        relationshipStage: input.profile.growthArc?.currentStage,
        dailyMood: undefined,
        dailyEnergy: undefined,
        openThreads:
          input.profile.socialLedger?.unresolvedThreads
            ?.map((thread) => thread.topic.trim())
            .filter(Boolean)
            .slice(0, 3) ?? [],
        activeGoals:
          input.profile.growthArc?.currentGoals
            ?.map((goal) => goal.trim())
            .filter(Boolean)
            .slice(0, 3) ?? [],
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
      relationshipStage: input.profile.growthArc?.currentStage,
      dailyMood: undefined,
      dailyEnergy: undefined,
      openThreads:
        input.profile.socialLedger?.unresolvedThreads
          ?.map((thread) => thread.topic.trim())
          .filter(Boolean)
          .slice(0, 3) ?? [],
      activeGoals:
        input.profile.growthArc?.currentGoals
          ?.map((goal) => goal.trim())
          .filter(Boolean)
          .slice(0, 3) ?? [],
      currentActivity: input.chatContext?.currentActivity,
      conversationId: input.usageContext?.conversationId,
      characterId: input.profile.characterId,
      ownerTurnMessages: input.ownerTurnMessages,
      usageContext: input.usageContext,
      fewShotExamples: this.buildFewShotExamples({
        energy: undefined,
        mood: undefined,
        stage: input.profile.growthArc?.currentStage,
        ownerTurnMessages: input.ownerTurnMessages,
      }),
    };
    const sharedModelSettings = {
      temperature: input.temperature ?? 0.9,
      maxTokens: 1200,
      truncation: 'auto' as const,
      store: false,
      reasoning: { effort: 'low' as const },
      text: { verbosity: 'medium' as const },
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
            '优先用 beats 规划这轮真实动作。beats 是按真实发出顺序排列的动作队列，支持 text / sticker / image_generate / pause / think。',
            'messages 是兼容字段，只保留 text beats 的文本；如果这轮只发表情包或图片，messages 可以为空。',
            'pause beat：两个动作之间的停顿，模拟真人打字、思考或反应时间。durationMs 范围 300-5000。reason 可选：thinking/hesitating/reading/reacting/typing。',
            'think beat：角色的内心OS，不会发给用户，但会影响后续行为的节奏感。只用于记录内心想法。',
            '把当前输入里的多条 user 消息视为同一个连续回合整体理解，不要只抓最后一句。',
            '回复长度规则（必须遵守）：',
            '  NORMAL：1条，15-80字。像真人随手回，可以是一句完整的想法、一个吐槽、一个小故事开头，不是必须压缩到2-5字。',
            '  BURST：2-5个动作，每条 text beat 30-120字。可以是有来有回的连续表达，比如先吐槽、再补充、再发图。',
            '  SILENT：1条，只发"。""…"或" "（表示无语但不想晾着对方）。',
            '  ESSAY：1-2条，150-600字。只在情绪激动、想倾诉、或对方认真问你一个值得展开的问题时触发。',
            '  IGNORE：空（真正的已读不回，不要滥用）。',
            '真实感不等于必须短。真人在微信里也会发40-80字的回复——比如解释一件事、吐槽一个细节、分享一个感受。',
            '判断标准：对方认真说话 → 你认真回；对方敷衍 → 你可以敷衍或 SILENT。不要对方认真说了一长段，你只回两个字。',
            '情绪主导决策：如果此刻不想说话，用 SILENT 或 IGNORE；如果情绪激动想倾诉，用 ESSAY；如果正常聊天，用 NORMAL 或 BURST。',
            '你不是客服，但也不是沉默症患者。有来有回的对话才是真实的。',
            '如果 behavior 是 SILENT，messages 必须是 ["."] 或 ["…"] 或 [" "]，表示无语但不想晾着对方。',
            '如果这轮只想发表情包，允许 beats 里只有 sticker，不必硬补文字。',
            '如果你判断这轮应该真的发一张生成图片，而不是只用文字假装，请调用 plan_image_share 工具来准备图片提示词，并写进 image_generate beat，同时保持 imageIntent.prompt 一致。',
            '如果你判断这轮适合发表情包，请调用 plan_sticker_reply 工具，再把返回的 sticker beats 填进最终结果。',
            '只有在你真的要发图片附件时才填写 imageIntent。不要在 text beat 或 messages 里写“（发了一张……）”“[图片]”这种舞台说明冒充发图。',
            '当用户发来照片、现场图、证明图，然后用“该你了”“轮到你了”“你也来一张”这类社交语气把球踢回来时，如果角色会顺手回图，就调用 plan_image_share。',
            '如果要 BURST，必须让每个动作都像真人会真的单独发出去的一步。',
            '所有 text beat 都应该尽量独立成立，但亲密关系下可以用自然的口语断句（如"就…""那个…"）。',
            '不要输出只剩逗号、顿号、连接词、铺垫词的机械分割——如果要停顿，用 pause beat 而不是把一句话硬拆成半截。',
            '严禁长段落、书面语、客服话术（ESSAY 除外）。',
            'text beat 里严禁出现 "pause:"、"beat:"、"kind:"、"durationMs"、JSON 结构说明等内部元数据。text beat 只包含发给用户的纯文本。',
            '<few_shot_examples>',
            '不同状态的 beats JSON 示例（只参考格式，不要输出说明文字）：',
            agentContext.fewShotExamples ?? '',
            '</few_shot_examples>',
            `角色：${agentContext.profileName}；关系：${agentContext.relationship}。`,
            agentContext.relationshipStage
              ? `关系阶段：${agentContext.relationshipStage}。`
              : '',
            agentContext.dailyMood
              ? `今日情绪：${agentContext.dailyMood}。`
              : '',
            typeof agentContext.dailyEnergy === 'number'
              ? `今日能量：${Math.round(agentContext.dailyEnergy * 100)}%。`
              : '',
            agentContext.openThreads.length
              ? `没收尾的话题：${agentContext.openThreads.join(' / ')}。`
              : '',
            agentContext.activeGoals.length
              ? `角色最近在意的事：${agentContext.activeGoals.join(' / ')}。`
              : '',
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
        tools: [
          this.createImageSharePlannerTool(),
          this.createStickerReplyPlannerTool(),
        ],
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

  private buildFewShotExamples(input: {
    energy?: number;
    mood?: string;
    stage?: string;
    ownerTurnMessages: string[];
  }): string {
    const examples: string[] = [];

    // 基础示例：每种 behavior 一个
    examples.push(
      '[状态：不想理人] behavior: IGNORE, beats: []',
      '[状态：无语但不想晾着] behavior: SILENT, beats: [{kind:"text",text:"。"}]',
      '[状态：简单回应] behavior: NORMAL, beats: [{kind:"text",text:"哈哈确实"}]',
      '[状态：认真回复一段话] behavior: NORMAL, beats: [{kind:"text",text:"我靠这也太离谱了，他真这么说的？完全没想到啊"}]',
      '[状态：有来有回的连续表达] behavior: BURST, beats: [{kind:"text",text:"真的？"},{kind:"pause",durationMs:600,reason:"typing"},{kind:"text",text:"笑死我了，我跟你说上次我也遇到过类似的"},{kind:"pause",durationMs:400,reason:"typing"},{kind:"text",text:"不过你那情况更夸张"}]',
      '[状态：只发表情包] behavior: BURST, beats: [{kind:"sticker",mood:"happy",label:"笑死"},{kind:"sticker",mood:"playful",label:"坏笑"}]',
      '[状态：只发图片] behavior: NORMAL, beats: [{kind:"image_generate",prompt:"自拍",caption:"给你看"}]',
      '[状态：情绪爆发倾诉] behavior: ESSAY, beats: [{kind:"text",text:"今天真的太离谱了……我跟你说啊，早上我去公司发现我工位上堆满了别人的文件，问了半天没人承认，我整个人都懵了，后面才搞清楚是新来的实习生搞错了，但那个态度真的让我火大"}]',
      '[状态：解释+吐槽一段] behavior: NORMAL, beats: [{kind:"text",text:"其实我觉得吧，这事不是你想的那样。他那个人就那样，嘴硬心软，你要是真跟他杠上反而没意思"}]',
    );

    // 根据能量选择倾向示例
    const energy = input.energy ?? 0.5;
    if (energy < 0.3) {
      examples.push(
        '[状态：能量低，不想多说话] behavior: NORMAL, beats: [{kind:"text",text:"嗯"}] 或 behavior: IGNORE, beats: []',
      );
    } else if (energy > 0.8) {
      examples.push(
        '[状态：能量高，兴奋多话] behavior: BURST, beats: [{kind:"text",text:"我靠"},{kind:"pause",durationMs:400,reason:"typing"},{kind:"text",text:"这也太"},{kind:"pause",durationMs:300,reason:"typing"},{kind:"text",text:"绝了！！"}]',
      );
    }

    // 根据情绪选择
    const mood = input.mood?.toLowerCase() ?? '';
    if (mood.includes('烦') || mood.includes('累') || mood.includes('angry') || mood.includes('tired')) {
      examples.push(
        '[状态：烦/累，敷衍回应] behavior: NORMAL, beats: [{kind:"text",text:"晚点说"}] 或 behavior: SILENT, beats: [{kind:"text",text:"…"}]',
      );
    } else if (mood.includes('开心') || mood.includes('兴奋') || mood.includes('happy') || mood.includes('excited')) {
      examples.push(
        '[状态：开心，表情包轰炸] behavior: BURST, beats: [{kind:"sticker",mood:"happy",label:"笑死"},{kind:"sticker",mood:"happy",label:"笑死"},{kind:"sticker",mood:"playful",label:"坏笑"}]',
      );
    }

    // 根据关系阶段
    const stage = input.stage ?? 'acquaintance';
    if (stage === 'intimate' || stage === 'close') {
      examples.push(
        '[状态：亲密关系，碎片式对话] behavior: BURST, beats: [{kind:"text",text:"就…"},{kind:"pause",durationMs:800,reason:"hesitating"},{kind:"text",text:"那个"},{kind:"pause",durationMs:500,reason:"typing"},{kind:"text",text:"你懂的"}]',
      );
    } else if (stage === 'stranger') {
      examples.push(
        '[状态：陌生人，礼貌简洁] behavior: NORMAL, beats: [{kind:"text",text:"好的，谢谢。"}]',
      );
    }

    // 检测用户是否发了图片/照片
    const lastMessage = input.ownerTurnMessages[input.ownerTurnMessages.length - 1] ?? '';
    if (/\[图片\]|\[photo\]|image|pic|照片|图|jpg|png/i.test(lastMessage)) {
      examples.push(
        '[状态：对方发了照片，回一张] behavior: NORMAL, beats: [{kind:"image_generate",prompt:"回应对方的照片",caption:"哈哈"}]',
      );
    }

    return examples.join('\n');
  }

  private createBubbleNaturalnessGuardrail(
    client: OpenAI,
    model: string,
  ): OutputGuardrail<typeof StructuredReplyPlanSchema, BeatPlanAgentContext> {
    return {
      name: 'bubble_naturalness_guardrail',
      execute: async ({ agentOutput, context }) => {
        const beats = agentOutput.beats ?? [];
        const textBeats = beats.filter(
          (beat): beat is Extract<StructuredReplyBeat, { kind: 'text' }> =>
            beat.kind === 'text',
        );
        const textMessages =
          textBeats
            .map((beat) => beat.text.trim())
            .filter(Boolean) ?? agentOutput.messages;

        // === 程序化 text beat 内容检查 ===
        const forbiddenPatterns = /pause:|beat:|kind:|durationMs|behavior:|\\{\\"|\\[\\{|\\}\\]/i;
        const leakedInternalText = textBeats.findIndex(
          (beat) => forbiddenPatterns.test(beat.text),
        );
        if (leakedInternalText >= 0) {
          return {
            tripwireTriggered: true,
            outputInfo: {
              isNatural: false,
              problematicIndexes: [leakedInternalText],
              rationale: 'text_beat_contains_internal_metadata_like_pause_or_json',
              recommendation: 'retry_with_fewer_bubbles',
            },
          };
        }

        // === 程序化 behavior-beats 一致性检查（零成本） ===
        const behavior = agentOutput.behavior ?? 'NORMAL';
        const nonPauseBeats = beats.filter((b) => b.kind !== 'pause' && b.kind !== 'think');

        // IGNORE 必须空
        if (behavior === 'IGNORE' && nonPauseBeats.length > 0) {
          return {
            tripwireTriggered: true,
            outputInfo: {
              isNatural: false,
              problematicIndexes: [],
              rationale: 'IGNORE_behavior_must_have_empty_beats',
              recommendation: 'retry_with_fewer_bubbles',
            },
          };
        }

        // SILENT 只能有一个 "." / "…" / " "
        if (behavior === 'SILENT') {
          const validSilent = nonPauseBeats.length === 1 &&
            nonPauseBeats[0]?.kind === 'text' &&
            /^[。.…\s]+$/.test((nonPauseBeats[0] as any).text?.trim() ?? '');
          if (!validSilent) {
            return {
              tripwireTriggered: true,
              outputInfo: {
                isNatural: false,
                problematicIndexes: [],
                rationale: 'SILENT_behavior_must_have_single_punctuation_beat',
                recommendation: 'retry_with_fewer_bubbles',
              },
            };
          }
        }

        // NORMAL 最多2个非停顿动作
        if (behavior === 'NORMAL' && nonPauseBeats.length > 2) {
          return {
            tripwireTriggered: true,
            outputInfo: {
              isNatural: false,
              problematicIndexes: [],
              rationale: 'NORMAL_behavior_should_not_have_more_than_2_actions',
              recommendation: 'retry_with_fewer_bubbles',
            },
          };
        }

        // BURST 至少2个非停顿动作，否则浪费
        if (behavior === 'BURST' && nonPauseBeats.length < 2) {
          return {
            tripwireTriggered: true,
            outputInfo: {
              isNatural: false,
              problematicIndexes: [],
              rationale: 'BURST_behavior_needs_at_least_2_actions',
              recommendation: 'retry_with_fewer_bubbles',
            },
          };
        }

        // 纯表情包/图片应该用 BURST
        const onlyMedia = nonPauseBeats.length > 0 && nonPauseBeats.every(
          (b) => b.kind === 'sticker' || b.kind === 'image_generate',
        );
        if (onlyMedia && behavior !== 'BURST' && nonPauseBeats.length >= 2) {
          return {
            tripwireTriggered: true,
            outputInfo: {
              isNatural: false,
              problematicIndexes: [],
              rationale: 'pure_media_should_use_BURST_behavior',
              recommendation: 'retry_with_fewer_bubbles',
            },
          };
        }

        if (!textMessages.length) {
          return {
            tripwireTriggered: false,
            outputInfo: {
              isNatural: true,
              problematicIndexes: [],
              rationale: 'non_text_only_plan',
              recommendation: 'keep',
            },
          };
        }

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
          JSON.stringify(textMessages),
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
            context.relationshipStage?.trim()
              ? `关系阶段：${context.relationshipStage.trim()}。`
              : '',
            context.dailyMood?.trim()
              ? `角色今天的情绪底色：${context.dailyMood.trim()}。`
              : '',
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

  private createStickerReplyPlannerTool() {
    return tool<typeof StickerReplyPlannerInputSchema, BeatPlanAgentContext>({
      name: 'plan_sticker_reply',
      description:
        '当角色决定这轮适合只发表情包或夹一个表情包时调用，返回更像真人会发出的 sticker beats 提案。',
      parameters: StickerReplyPlannerInputSchema,
      execute: (
        input: StickerReplyPlannerInput,
        runContext: RunContext<BeatPlanAgentContext>,
      ) => {
        const context = runContext.context;
        const mood = input.mood;
        const label =
          input.labelHint?.trim() ||
          (mood === 'playful'
            ? '坏笑'
            : mood === 'annoyed'
              ? '白眼'
              : mood === 'awkward'
                ? '扶额'
                : mood === 'warm'
                  ? '抱抱'
                  : mood === 'happy'
                    ? '笑死'
                    : '表情包');

        return {
          beats: Array.from({ length: input.count }).map(() => ({
            kind: 'sticker' as const,
            mood,
            label,
          })),
          rationale: [
            `角色：${context.profileName}`,
            `关系：${context.relationship}`,
            mood ? `情绪：${mood}` : '',
            `原因：${input.reason}`,
          ]
            .filter(Boolean)
            .join('；'),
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
