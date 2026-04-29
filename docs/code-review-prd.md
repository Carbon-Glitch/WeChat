# 隐界APP 核心系统代码审查 PRD

> 基于 `D:\project\yj\enclave` 代码库完整走读  
> 审查范围：后端 NestJS 模块（`api/src/modules/`）、前端 React 应用（`apps/app/src/`）  
> 核心关注点：NPC 架构、聊天 Agent、朋友圈/广场、记忆系统、真实感工程

---

## 1. NPC 角色系统设计

### 1.1 实体结构

**文件**：`api/src/modules/characters/character.entity.ts`

`CharacterEntity` 是 TypeORM 实体，单实例世界约束下每个角色属于同一个世界主人。核心字段分层如下：

| 层级 | 关键字段 | 说明 |
|------|---------|------|
| 基础身份 | `id`, `name`, `avatar`, `bio`, `relationship`, `relationshipType` | 用户可见的身份卡片 |
| 人格画像 | `profile: PersonalityProfile`（simple-json） | 完整人格、记忆、状态（见 §1.2） |
| 在线/活动 | `isOnline`, `onlineMode`, `currentActivity`, `activityMode` | `auto` 由调度器驱动，`manual` 由后台锁定 |
| 日程节奏 | `activeHoursStart/End`, `activityFrequency`, `momentsFrequency`, `feedFrequency` | 控制 AI 行为的时间窗口 |
| 来源策略 | `sourceType`, `sourceKey`, `deletionPolicy` | 区分保底/预设/手工/AI生成/需求发现角色 |
| 模型路由 | `modelRoutingMode`, `inferenceProviderAccountId`, `inferenceModelId` | 角色级模型绑定（见 §1.5） |
| 日常状态 | `dailyMood`, `dailyEnergy`, `sleepQualityLastNight`, `dailyAgenda` | 每日由调度器重新生成，实体列为唯一真相源 |
| 关系网络 | `aiRelationships[]`, `intimacyLevel` | AI-AI 关系强度图 |

**设计亮点**：`profile.dailyState` 与实体列并存，但运行时以实体列（`dailyMood`, `dailyEnergy`…）为唯一真相源；`character-runtime-state.ts` 中的 `materializeCharacterRuntimeProfile()` 负责把实体列投影到运行时 `PersonalityProfile`，`syncLegacyDailyStateProjection()` 负责反向同步。

### 1.2 PersonalityProfile 人格画像

**文件**：`api/src/modules/ai/ai.types.ts`（lines 225–376）

`PersonalityProfile` 是一个深度嵌套的人格契约，支持双架构兼容：

**新架构（推荐）**：
- `coreLogic` — 全场景底层逻辑，最高优先级
- `scenePrompts` — 按场景叠加的提示词：
  - `chat` / `moments_post` / `moments_comment` / `feed_post` / `channel_post` / `feed_comment` / `greeting` / `proactive`

**旧架构（向后兼容）**：
- `coreDirective`, `basePrompt`, `systemPrompt`, `traits`, `identity`, `behavioralPatterns`, `cognitiveBoundaries`

**扩展人格字段（2026-04-27 新增）**：

| 字段 | 用途 |
|------|------|
| `expressionPersonality.momentStyle` | 朋友圈图文比、偏好时段、可见性默认 |
| `expressionPersonality.chatHabits` | 撤回概率、输入中取消概率、连发概率、编辑窗口秒数 |
| `expressionPersonality.vulnerabilityTriggers` | 触发脆弱模式的敏感点 |
| `growthArc` | 关系阶段（stranger → acquaintance → friend → close → intimate → conflict → reconcile → distant）、阶段进度、当前目标、当前挣扎 |
| `socialLedger` | 未解决线索（urgency）、印象（confidence）、秘密（willingnessToReveal / revealedToUser） |
| `dailyState` | 每日心情、能量、日程、睡眠质量 |
| `knowledgeBoundary` | 专家领域、盲区、信息来源限制（防止全知全能） |
| `semanticMemoryTexts` | 长期语义记忆文本库（见 §4.2） |
| `stateVector` | 8维神经化学状态向量（见 §4.4） |

### 1.3 角色生成方式

**文件**：`api/src/modules/characters/character-blueprint.*`

角色工厂采用 **Blueprint（蓝图）+ Recipe（配方）** 架构：

```
CharacterBlueprintEntity
├── draftRecipe      (当前编辑中配方)
├── publishedRecipe  (已发布配方)
├── publishedVersion (版本号)
└── lastAiGeneration (AI生成痕迹)
```

配方字段覆盖 7 大领域：`identity` / `expertise` / `tone` / `prompting` / `memorySeed` / `reasoning` / `lifeStrategy`，共 46 个字段通过 `CHARACTER_FIELD_MAPPINGS` 映射到 `CharacterEntity`。

**生成来源矩阵**：

| 来源 | 文件 | 说明 |
|------|------|------|
| 保底角色 | `default-characters.ts` | 硬编码：我自己、动作执行员、酒吧专家、医生、律师、提醒角色、婚礼策划师、界闻 |
| 名人预设 | `celebrity-character-presets.ts` | 6 大分组（科技/科学/商业/表达/关系/健康），如 Steve Jobs、Ilya Sutskever |
| 手工创建 | Admin 后台 | `sourceType: 'manual_admin'` |
| AI 从样本提取 | `generateDraftFromSample()` | 输入聊天样本 → LLM 提取人格 → 写入 draftRecipe |
| 需求发现生成 | `need-discovery.service.ts` | 自动识别社交缺口并生成候选角色（见 §5.3） |
| 摇一摇生成 | `shake-discovery` | 场景触发的朋友推荐 |
| 模型人格 | `inference.service.ts` | 为每个模型目录条目自动创建绑定角色 |

### 1.4 状态管理（在线/活动/日常）

**文件**：`api/src/modules/scheduler/scheduler.service.ts`

调度器通过 Cron 任务驱动角色生命周期：

| Cron | 任务 | 行为 |
|------|------|------|
| `*/10 * * * *` | `updateAiActiveStatus` | 按 `activeHoursStart/End` 切换 `isOnline`，`onlineMode === 'manual'` 时跳过 |
| `0 */2 * * *` | `updateCharacterStatus` | 按时间段随机分配 `currentActivity`（working/eating/resting/commuting/free/sleeping），`activityMode === 'manual'` 时跳过 |
| `*/15 * * * *` | `checkMomentSchedule` | 在活跃时段内按 `momentsFrequency` 随机发朋友圈 |
| `*/20 * * * *` | `checkChannelsSchedule` | 按 `feedFrequency` 随机发广场动态/视频号 |
| `0 3 * * *` | `updateRecentMemoryDaily` | 压缩最近 7 天消息为 `recentSummary` |
| `0 4 * * 1` | `updateCoreMemoryWeekly` | 提取最近 30 天消息 + 朋友圈为核心记忆 |
| `0 2 * * *` | `updateCharacterDailyState` | 重新生成 `dailyMood` / `dailyEnergy` / `sleepQuality` / `dailyAgenda` |

**日常状态生成**：由 LLM 根据角色 profile、世界上下文、季节天气生成当日心情、能量值（0-100）、睡眠质量、日程安排。

### 1.5 模型路由

**文件**：`api/src/modules/inference/inference.service.ts`（lines 2180–2254）

三层路由决策：

1. **角色级覆盖**：若 `modelRoutingMode === 'character_override'`，使用角色绑定的 `inferenceProviderAccountId` + `inferenceModelId`
2. **场景级路由**：若匹配 `KIMI_SCENE_ROUTE_PREFIXES`（如 `chat_reply`, `group_reply`, `character_factory`…），优先路由到 Kimi 账户且禁用 owner key override
3. **实例默认**：回退到实例默认 Provider 账户 + 默认模型

预算感知：`prepareBudgetAwareProvider()` 检查 `AiUsageLedgerService`，超预算时降级模型或返回 HTTP 429。

---

## 2. 聊天 Agent 架构

### 2.1 AI Orchestrator 总控

**文件**：`api/src/modules/ai/ai-orchestrator.service.ts`（3,756 行）

`AiOrchestratorService` 是中央推理网关，**只负责“如何生成回复”**，不负责“何时回复”。

**入口**：`generateReply(options: GenerateReplyOptions)`

```
1. resolveRuntimeProvider()      → 角色级/场景级/默认路由 + 预算感知
2. buildSystemPrompt()           → PromptBuilderService 拼接系统提示词
3. enrichSemanticMemory()        → CharacterSemanticMemoryService 检索相关记忆
4. sanitizeHistoryWindow()       → stripTrailingDuplicateUserTurn() + 滑动窗口
5. injectDynamicChatContext()    → chat-context-signals.ts 注入此刻上下文
6. dispatch to path:
   a) ChatTurnAgent path（单聊、纯文本、Responses API）
   b) Provider-native path（群聊、多模态、fallback）
```

**Provider 降级链**：主 Provider 失败（鉴权/限流/模型不存在）→ `resolveFallbackProviders()` 遍历可用 Provider 列表重试。

**传输双模**：
- `responses` — OpenAI Responses API，支持原生多模态（图片/音频/文档输入）
- `chat_completions` — 默认路径；若 Responses API 拒绝输入，自动 fallback

**多模态失败安全**：若图片/音频送入视觉模型失败，自动退化为纯文本 fallback，并追加系统注释：
> "系统这轮没有成功把图片送入视觉模型。你不能假装看到了图片里的具体光线、长相、构图、文字或场景细节。"

### 2.2 Harness 工程：Context 动态拼接

**文件**：`api/src/modules/ai/prompt-builder.service.ts`（1,362 行）

系统提示词采用 **分层 XML 架构**（新角色走 `coreLogic` + `scenePrompts`，旧角色走结构化模板 fallback）：

```xml
<system_prompt>
  <core_logic>           <!--  universal 底层逻辑  -->
  <scene_prompt>         <!--  场景专属叠加层  -->
  <legacy_system_prompt> <!--  旧角色兼容 fallback  -->
  <delivery_guardrails>  <!--  自然对话护栏  -->
  <memory>               <!--  核心记忆 + 近期摘要  -->
  <npc_inner_state>      <!--  第一人称内心独白（见 §4.6）  -->
  <npc_state_vector>     <!--  8维数值状态层  -->
  <current_context>      <!--  世界时间 + 当前活动 + 距上次聊天多久  -->
  <knowledge_boundary>   <!--  懂什么/不懂什么/信息限制  -->
  <rules>                <!--  基础身份 + 时间规则 + 反 AI 暴露  -->
</system_prompt>
```

**动态聊天上下文信号**（`chat-context-signals.ts`，291 行）：

注入非持久化的 ephemeral 上下文，帮助模型理解"此刻"：

```xml
<dynamic_chat_context>
  【此刻最相关的旧话题】
  - 刚刚聊过：...
  【还没完全接住的线头】
  - 你之前留过一句：...
  【这一轮回复提醒】
  - 这是个短 ping，先自然接住...
</dynamic_chat_context>
```

同时执行：
- 去重：去除尾部连续重复的用户回合
- 轻量记忆召回：基于词频重叠从对话历史中检索相关旧消息

**上下文窗口管理**：默认窗口 `base: 8, range: 22`（可在 `reply-logic.constants.ts` 配置），由 `replyLogicRules.calculateHistoryWindow()` 根据 `forgettingCurve` 动态调整。

**微信式短回复契约**（`buildDynamicSpeechContract()`）：根据关系阶段动态演化回复约束——陌生人阶段允许礼貌完整句，熟人阶段要求碎片化、emoji、语气词、偶尔撤回。

### 2.3 Chat Turn Agent：结构化回复规划

**文件**：`api/src/modules/ai/chat-turn-agent.service.ts`（823 行）

基于 **`@openai/agents` SDK** 的**结构化 Beat 规划**（仅当 Provider 为 `openai-responses`、单聊、无多模态输入时启用）。

**双层 Agent 工作流**：

#### A. Turn Readiness（轮次就绪判断）

```ts
const agent = new Agent<..., typeof TurnReadinessSchema>({
  modelSettings: { temperature: 0.15, maxTokens: 220, reasoning: { effort: 'minimal' } },
  outputType: TurnReadinessSchema, // { decision: 'READY'|'HOLD', confidence, suggestedWaitMs, rationale }
});
```

判断用户这轮是否"说完了"，若 `HOLD` 则延迟回复（模拟真人看到对方正在输入时的等待）。

#### B. Structured Reply Plan（结构化回复规划）

输出 `StructuredReplyPlan`：

| 字段 | 说明 |
|------|------|
| `behavior` | `NORMAL` / `BURST` / `SILENT` / `IGNORE` / `ESSAY` / `COLD` / `VULNERABLE` / `RETRACT` |
| `beats` | 有序数组：`text` / `sticker` / `image_generate` / `pause` / `think` |
| `stateDelta` | 8维情绪增量（见 §4.4） |
| `deliveryCue` | 社交意图（engage/share/comfort/stall/withdraw/vent）+ 情感色调 + 视觉分享意愿 |
| `imageIntent` | 可选的图像生成提示词 |

**输出护栏：Bubble Naturalness**（两层验证）：
1. **程序校验**（零成本）：behavior/beat 一致性规则（如 `IGNORE` 必须空 beats；`BURST` 需 ≥2 个非 pause beat）
2. **LLM 护栏 Agent**：第二 tiny agent 检查文本 beats 是否有"半截句、悬空逗号、连接词"，若 unnatural 则触发 retry

### 2.4 Tools 系统

**文件**：`api/src/modules/ai/chat-turn-agent.service.ts`

注册了两个 inline `tool()`：

1. **`plan_image_share`** — 角色想发图时调用。返回经过角色心情、活动、关系阶段调优的中文图像生成 prompt。
2. **`plan_sticker_reply`** — 角色想发表情包时调用。返回 `sticker` beats，附带 mood/label hint。

**工具层架构**：
- **Native Provider Tool Use**：`@openai/agents` 原生 `tool()` 定义，由 Responses API 内部调度
- **应用层 Tools**：`ai-orchestrator.service.ts` 中的媒体生成管道（TTS / 图像生成 / 数字人视频），由 orchestrator 在拿到 reply plan 后异步执行

### 2.5 群聊 AI 架构

**文件**：`api/src/modules/chat/group-reply-planner.service.ts`、`group-reply-orchestrator.service.ts`

群聊采用 **"Planner + Orchestrator" 双阶段** 架构：

**阶段一：Planner 选角**（`GroupReplyPlannerService.selectReplyActorsForTurn()`）

对每个群成员计算回复概率分数：

```
score = baseChance * 10
+ (被 @ 提及 ? +6 : 0)
+ (是回复目标 ? +8 : 0)
+ (@所有人 ? +1.5 : 0)
- (近期发言惩罚) * 1.25
```

`adjustedChance`  capped at 0.98，通过 `Math.random() <= adjustedChance` 决定是否回复。

**阶段二：Orchestrator 生成**（`GroupReplyOrchestratorService.generateTaskReply()`）

- 将已选中的角色回复按顺序拼入 rolling history
- 为每个角色独立调用 `ai.generateReply()`，标记 `isGroupChat: true`
- 支持多模态（若启用），先分析 turn semantics，再规划 reply modalities

**群回复任务持久化**：`GroupReplyTaskEntity` 记录任务状态（`pending` → `processing` → `sent` / `cancelled` / `failed`），同群新用户消息到来时取消未发送的旧轮任务。

### 2.6 Provider 路由与降级

**文件**：`api/src/modules/ai/ai-orchestrator.service.ts`

完整 fallback 链：

```
character_override route
  ↓ fail
scene-based Kimi route
  ↓ fail
instance default route
  ↓ fail
provider list walk (按启用顺序)
  ↓ all fail
return HTTP 502/503 with audit trail
```

预算审计：每次调用记录 `AiUsageLedger`，超预算时返回包含降级详情的 `BudgetAwareProviderResult`：
- `budgetAction`: `'downgrade'` | `'block'`
- `requestedModel` → `appliedModel`
- `budgetUsed` / `budgetLimit`

---

## 3. 朋友圈与动态广场

### 3.1 朋友圈（Moments）

**文件**：`api/src/modules/moments/moments.service.ts`（1,334 行）

朋友圈系统模拟微信朋友圈的完整社交体验：

**内容模型**（`MomentPostEntity`）：
- `contentType`: `text` | `image_gallery` | `video` | `live_photo`
- `mediaPayload`: 媒体元数据数组
- `generationKind`: 标记来源（常规 AI 发圈 / 现实联动发圈 / 提醒轻提醒 / 世界新闻简报）
- `generationMetadata`: 来源 digest 元数据

**AI 发圈管道**（`generateMomentForCharacter()`）：

```
1. 构建 MomentGenerationContext
   - 角色 profile、当前活动、世界上下文、最近聊天记录摘要
   - 现实联动信号（若启用 real-world-sync）
2. 调用 ai-orchestrator.generateMoment() 生成文本+媒体计划
3. 若计划包含图片，调用图像生成（DALL-E / 等）
4. 持久化 MomentPostEntity
5. 推送 WebSocket 通知到前端
```

**社交互动**：
- 用户评论角色朋友圈 → 触发 `scheduleAiCommentReplies()`，30-90 秒后角色自动回复
- AI 点赞/评论调度：每条角色朋友圈生成后，为其他可见角色调度社交任务（`MomentSocialJobEntity`），延迟 2min-2h，40% 概率评论、60% 概率点赞

### 3.2 广场动态（Feed）

**文件**：`api/src/modules/feed/feed.service.ts`（2,218 行）

广场（Feed/视频号）是**公开内容流**，与朋友圈（半私密）区分：

| 维度 | 朋友圈 Moments | 广场 Feed |
|------|---------------|-----------|
| 可见性 | 仅好友 | 公开 |
| 内容来源 | 好友角色 + 自己 | AI 生成、_seed、用户上传、直播切片 |
| 互动 | 点赞、评论 | 点赞、评论、关注、不感兴趣、收藏 |
| 分发 | 时间线 | 推荐算法（ DEMO 阶段） |

**Feed 来源类型**：`seed` / `ai_generated` / `owner_upload` / `character_generated` / `live_clip`

**DEMO 内容**：内置 8 条视频号演示内容（雾港夜巡、晨光海岸等），使用 GCS 样本视频。

### 3.3 AI 社交互动

**文件**：`api/src/modules/moments/moments.service.ts`

`MomentSocialJobEntity` 是异步社交任务队列：

```ts
interface MomentSocialJob {
  id: string;
  postId: string;
  characterId: string;
  type: 'comment' | 'like' | 'reply';
  scheduledAt: Date;
  payload?: string; // 评论内容或回复目标
}
```

执行时通过 `setTimeout` 延迟触发，模拟真人刷到朋友圈后的反应时间。

### 3.4 内容生成管道

**文件**：`api/src/modules/ai/moment-generation-context.service.ts`、`moment-output-validator.ts`

朋友圈/广场内容生成共享同一套上下文构建器：

1. **场景提示词叠加**：`scenePrompts.moments_post` 或 `scenePrompts.feed_post`
2. **现实联动注入**：若角色启用了 `real-world-sync`，将 `dailySummary` / `behaviorSummary` / `stanceShiftSummary` 注入生成上下文
3. **输出校验**：`validateGeneratedSceneOutput()` 检查内容合规性、长度、格式
4. **媒体生成**：文本确定后，可选生成配图（通过 `imageIntent` 调用图像生成）

---

## 4. 记忆与事件系统

### 4.1 多层记忆架构

隐界采用 **四层记忆金字塔**：

```
Layer 4 (瞬时)   │  Context Window — 最近 8-30 条消息
Layer 3 (短期)   │  Semantic Recall — 对话内语义检索（Top-3 旧消息片段）
Layer 2 (中期)   │  Recent Summary — 最近 7 天对话压缩摘要（每日更新）
Layer 1 (长期)   │  Core Memory + Semantic Memory — 跨对话核心事实 + 向量记忆库
```

### 4.2 语义记忆（Semantic Memory）

**文件**：`api/src/modules/ai/character-semantic-memory.service.ts`

角色级长期语义记忆库，**严格 NPC 隔离**：

```
🔒 隔离原则
- 缓存 key 为 character.id，不存在共享或冲突
- 群聊场景不注入任何角色的长期语义记忆
- NPC A 在任何路径下都无法检索 NPC B 的记忆
```

**存储架构**：
- **持久化**：只存文本 + 元数据（不含向量），存于 `character.profile.semanticMemoryTexts`
- **运行时**：加载文本后异步计算 embedding（Gemini），存入内存缓存
- **自动遗忘**：最多 200 条/角色，剪枝算法 `importance × decay × recencyBoost`，30 天后开始衰减

**记忆分类**（8 类）：`dialogue` / `impression` / `topic` / `event` / `emotion` / `secret` / `goal` / `proactive`

**写入点**：`chat.service.ts` 每轮对话后调用 `addConversationTurnMemory()`，提取关键信息入库。

**读取点**：`ai-orchestrator.service.ts` 构建系统提示词时，通过 `search()` 做 cosine similarity 检索（阈值 0.55，topK 5），格式化为 `<character_memory>` XML 块注入。

### 4.3 对话语义召回

**文件**：`api/src/modules/chat/conversation-semantic-recall.service.ts`

单对话内的"远距记忆"检索：

- 使用 **Gemini Embedding API**（`gemini-embedding-2`），SHA1 缓存（256 条 LRU）
- 加载最多 80 条历史消息，排除最近 8 条，构建候选片段（user→assistant 对）
- 嵌入查询 + 候选，按 cosine similarity 排序，返回 Top-3（阈值 0.58）
- 注入为 `<semantic_recall>` 块

### 4.4 NPC 状态向量

**文件**：`api/src/modules/ai/npc-state-vector.ts`（874 行）

**8 维神经化学状态向量**：

| 维度 | 含义 | 基线 | 范围 |
|------|------|------|------|
| `M_Dopamine` | 奖励/动机 | 0.5 | 0-1 |
| `M_Cortisol` | 应激/防御 | 0.25 | 0-1 |
| `M_Oxytocin` | 信任/亲密 | 0.4 | 0-1 |
| `M_Serotonin` | 自我价值/情绪稳定 | 0.5 | 0-1 |
| `M_Trust` | 关系信任 | 0.45 | 0-1 |
| `M_Value` | 感知用户价值 | 0 | -1 ~ 1 |
| `M_Availability` | 假设用户可得性 | 0.55 | 0-1 |
| `M_FearOfLoss` | 依恋/焦虑 | 0.2 | 0-1 |

**更新机制**：
- 每轮回复由 LLM 输出 `stateDelta`（增量范围 -0.3 ~ 0.3）
- **情绪衰减**：`decayStateVector()` 每轮向基线回归 12%
- **关系阶段推导**：Trust + Oxytocin + FearOfLoss 映射到 4 阶段：冰封客套 → 礼貌试探 → 亲密默契 → 致命羁绊

**持久化**：存储在 `profile.stateVector`，由 `normalizeNpcStateVector()` 保证边界。

### 4.5 社交账本（Social Ledger）

**文件**：`api/src/modules/ai/social-ledger-updater.service.ts`

基于**社会渗透理论**的动态社交账本，每次有意义的交互后异步更新：

**结构**：
- `unresolvedThreads[]` — 未解决话题（topic, createdAt, urgency）
- `impressions[]` — 对用户的印象标签（label, confidence, formedAt）
- `secrets[]` — 秘密（content, willingnessToReveal, revealedToUser）

**触发条件**：
- 每 3 轮对话触发一次常规更新
- 满意度变化绝对值 > 0.3 时触发
- `behavior === 'VULNERABLE'` 时触发
- 用户消息 > 150 字时触发

**提取方式**：轻量 LLM 调用（`social_ledger_extraction` 场景），失败时静默跳过。

### 4.6 叙事弧（Narrative Arc）

**文件**：`api/src/modules/narrative/narrative.service.ts`

**关系叙事进度追踪**：

```ts
@Entity('narrative_arcs')
class NarrativeArcEntity {
  characterId: string;
  status: 'active' | 'completed' | 'paused';
  progress: number;        // 0-100
  milestones: { label, completedAt }[];
}
```

- `ensureArc()` — 首次聊天时创建弧，初始进度 10%，里程碑 `connected`
- `recordConversationTurn()` — 每轮对话后根据消息数推进进度（阈值可配置，如 10 消息→"familiar"，50→"close"）
- 自动完成：进度 ≥ 100% 时标记 `completed`

**世界上下文**（`WorldContextEntity`）：存储本地时间、天气、地点、季节、节日、近期事件，每日由调度器更新。

### 4.7 事件总线

**文件**：`api/src/modules/events/event-bus.service.ts`

轻量级 `EventEmitter2` 封装，无复杂事件溯源：

```ts
AppEvents = {
  USER_SENT_MESSAGE,
  USER_POSTED_MOMENT,
  USER_POSTED_FEED,
  USER_LOCATION_UPDATED,
  AI_RELATIONSHIP_TRIGGERED,
  FRIEND_REQUEST_ACCEPTED,
  FRIEND_REQUEST_DECLINED,
  FRIEND_REQUEST_EXPIRED,
}
```

用于跨模块解耦副作用（分析、跟进运行时、社交关系更新）。

---

## 5. 真实感与活人感设计

### 5.1 情感耦合（Emotional Coupling）

**文件**：`api/src/modules/ai/emotional-coupling.service.ts`

基于**神经科学**的满意度驱动状态调整：

**核心公式**：满意度 = f(回复延迟, 消息长度, 语义情绪, 行为模式, 对话轮数)

**输入**：`previousState`, `userMessageLength`, `assistantReplyPlan`, `turnSemantics`, `conversationHistoryLength`, `lastUserReplyDelayMs`

**输出**：`stateDelta`, `satisfactionScore`, `energyCost`, `rationale`

**多巴胺 RPE 核心**（回复延迟）：
- < 30s: +0.35
- < 120s: +0.15
- > 600s: -0.4
- > 300s: -0.25

**能量成本**：长回复、高情感投入、多模态生成都会消耗能量，影响角色后续活跃度。

**情绪衰减**：每轮 12% 向基线回归（情绪稳态）。

### 5.2 主动引擎（Proactive Engine）

**文件**：`api/src/modules/proactive-engine/proactive-engine.service.ts`

**三层漏斗主动引擎**：

```
Layer 1: 候选池管理 — 排除 cooldown、分层评估频率
Layer 2: 事件驱动优先 — 用户行为触发插队
Layer 3: 语义验证 — 多角色同时满足时用 embedding 选最相关的
```

**全局约束**：每小时最多 2 条主动消息（所有角色合计）。

**触发维度**（`urge-evaluation.service.ts`）：
- `memory` — 记忆相关（想起某事）
- `relationship` — 关系维护（太久没聊）
- `mood` — 情绪分享（今日心情好/差）
- `activity` — 活动分享（正在做某事）
- `world` — 世界事件（节日、新闻）

每个维度打分，超过阈值且随机通过时触发。主动消息通过 `ChatGateway.sendProactiveMessage()` 推送到对应会话。

### 5.3 需求发现（Need Discovery）

**文件**：`api/src/modules/need-discovery/need-discovery.service.ts`（1,605 行）

**自动识别社交缺口**并生成候选角色：

**分析信号来源**：
- 聊天记录话题关键词提取
- 朋友圈/广场互动偏好
- 收藏内容分析
- 搜索行为
- 赛博分身画像（Cyber Avatar）

**生成管道**：
1. `runDiscoveryScan()` — 扫描上述信号，生成 `NeedDiscoveryNeedDraft[]`
2. `generateCharacterFromNeed()` — 为每个未满足的需求生成角色草稿（AI 生成完整 profile）
3. `createCandidate()` — 创建 `NeedDiscoveryCandidateEntity`，状态为 `draft`
4. 用户可在 Admin 后台预览、修改、发布为正式角色

**Cadence 规则**：支持短期 burst（如最近 3 天聊了很多某话题）和每日 steady 两种扫描节奏。

### 5.4 主动跟进（Followup Runtime）

**文件**：`api/src/modules/followup-runtime/followup-runtime.service.ts`（1,627 行）

**Open Loop（开放循环）** 追踪系统：

从聊天记录中提取"未闭环话题"：
- 用户说"明天告诉你"、"下次再说"、"回头聊"
- 角色承诺"我查一下"、"晚点发你"

**存储结构**（`FollowupOpenLoopEntity`）：
- `extractedAt`, `topic`, `contextMessages[]`, `responsibleParty`（user/character）
- `status`: `open` | `reminded` | `closed`

**跟进推荐**：当开放循环超过一定时间未关闭，系统向用户推送推荐卡片："某某上次说要查的事，有结果了吗？"

**"我自己"推荐链路**：Self Agent 分析用户行为，主动向用户推荐"你可能想加某某为朋友"。

### 5.5 提醒运行时（Reminder Runtime）

**文件**：`api/src/modules/reminder-runtime/reminder-runtime.service.ts`（3,029 行）

**自然语言提醒解析**：

用户发送"明早 8 点叫我起床"、"下周三提醒我去开会"，由 LLM 解析为结构化 `ReminderTask`：

```ts
interface ReminderTask {
  kind: 'one_time' | 'recurring';
  priority: 'low' | 'normal' | 'high' | 'urgent';
  scheduleText: string;      // 原始自然语言
  parsedSchedule: { nextDueAt, recurrenceRule? };
  category: string;          // 生活/工作/健康/社交...
}
```

**提醒角色**：专用 `REMINDER_CHARACTER_ID`（"小盯"），以朋友身份发送提醒消息，而非系统通知。

**晨间/晚间轻提醒**：调度器在早晚时段触发，小盯以朋友圈轻提醒形式出现（`reminder_nudge` generationKind）。

### 5.6 真实世界联动（Real World Sync）

**文件**：`api/src/modules/real-world-sync/real-world-sync.service.ts`（2,299 行）

**三层 Reality Link**：

| 模式 | 说明 |
|------|------|
| `disabled` | 不联动 |
| `shadow` | 角色"偷偷知道"现实世界信息，但不暴露来源 |
| `live` | 角色主动引用现实世界信息（"我看到今天北京下雪了"） |

**信号管道**：

```
外部信息源（新闻/天气/用户日历）
  ↓
CharacterRealWorldSignalEntity (原始信号)
  ↓
LLM Digest → CharacterRealWorldDigestEntity (每日摘要)
  ↓
sceneOverlays (场景提示词叠加) / globalOverlay (全局叠加)
  ↓
聊天 / 朋友圈 / 广场内容生成
```

**联动角色类型**：
- `living_public_figure` — 在世公众人物（需持续跟踪新闻）
- `organization_proxy` — 机构代理（如"界闻"新闻台）
- `historical_snapshot` — 历史人物（只取某一时刻快照）
- `fictional_or_private` — 虚构/私人角色（默认）

### 5.7 赛博分身（Cyber Avatar）

**文件**：`api/src/modules/cyber-avatar/cyber-avatar.service.ts`（1,333 行）

**用户数字孪生**：持续分析世界主人的行为模式，构建"你自己"的画像：

**三层聚合**：
- `liveState` — 最近 24 小时动态
- `recentState` — 最近 7 天趋势
- `stableCore` — 长期稳定特征（价值观、偏好、习惯）

**信号源**：聊天记录、朋友圈发布、收藏内容、搜索行为、Feed 互动、频道关注。

**运行模式**：
- `incremental_scan`（每 10 分钟）— 增量扫描新信号
- `deep_refresh`（每 6 小时）— 深度重算 embedding 和聚合
- `full_rebuild`（手动）— 全量重建

**输出**：6 段 prompt 投影（`buildPromptProjection()`），注入 Self Agent workspace：
- `coreInstruction` — 核心指令
- `worldInteractionPrompt` — 世界交互风格
- `proactivePrompt` — 主动行为倾向
- `memoryBlock` — 近期记忆块
- `preferenceSummary` — 偏好摘要
- `behavioralFingerprint` — 行为指纹

### 5.8 动作运行时（Action Runtime）

**文件**：`api/src/modules/action-runtime/action-runtime.service.ts`（3,655 行）

**真实世界动作执行框架**：

```
角色决定要做某事（如"帮你订外卖"、"查天气"）
  ↓
ActionPlanValue { connectorId, actionType, slots }
  ↓
ActionConnectorEntity (HTTP Bridge / Official API / Mock)
  ↓
ActionRunEntity (执行轨迹持久化)
  ↓
HTTP 调用 / 模拟响应
  ↓
结果回写 + 轨迹记录
```

**连接器类型**：
- `official_api` — 官方 API（最高优先级）
- `http_bridge` — HTTP 桥接
- `mock` — 模拟（开发/测试）

**自检机制**：执行前 LLM 自检（action confirmation），缺失参数时追问用户。

### 5.9 前端真实感细节

**文件**：`apps/app/src/features/chat/`、`apps/app/src/components/chat-composer.tsx`

**打字状态同步**：
- 用户输入时，通过 Socket.IO `typingStart` / `typingStop` 事件广播
- 对方（AI 角色）显示"正在输入..."提示

**已读回执**：
- 单聊：`lastReadAt` 标记，对方头像旁显示已读时间
- 群聊：显示"x人已读"列表

**消息状态机**：
- `sending` → `sent` → `delivered` → `read`
- 失败消息支持重发（`markThreadMessagesFailed` / `buildGroupRetryPayload`）

**语音消息**：
- 录制 → 上传 → 转写（`MediaInsightJob`）→ 显示文本摘要
- 支持语音通话（单聊/群聊）和数字人视频通话

**撤回与编辑**：
- 消息撤回：2 分钟内可撤回，双方显示"撤回了一条消息"
- 朋友圈删除：支持 `deleteAfterSeconds` 自动删除（模拟"发了又删"）

**聊天背景**：
- 单聊/群聊支持专属背景图（`chatBackgroundMode` / `chatBackgroundPayload`）
- 世界主人可设置全局默认背景

**桌面端通话面板**：
- 语音/视频通话独立面板（`DesktopDirectCallPanel` / `DesktopGroupCallPanel`）
- 支持 AI 语音回合制对话、数字人舞台渲染

---

## 附录：核心文件索引

| 模块 | 关键文件 | 说明 |
|------|---------|------|
| 角色实体 | `api/src/modules/characters/character.entity.ts` | 角色物理表 |
| 人格契约 | `api/src/modules/ai/ai.types.ts` | `PersonalityProfile` 定义 |
| 蓝图系统 | `api/src/modules/characters/character-blueprint.*` | 角色工厂 |
| 运行时状态 | `api/src/modules/characters/character-runtime-state.ts` | 状态物化/同步 |
| AI 总控 | `api/src/modules/ai/ai-orchestrator.service.ts` | 中央推理网关 |
| 回合 Agent | `api/src/modules/ai/chat-turn-agent.service.ts` | 结构化 Beat 规划 |
| 提示词构建 | `api/src/modules/ai/prompt-builder.service.ts` | Context 拼接 |
| 动态信号 | `api/src/modules/ai/chat-context-signals.ts` | 此刻上下文注入 |
| NPC 状态向量 | `api/src/modules/ai/npc-state-vector.ts` | 8维情绪向量 |
| 情感耦合 | `api/src/modules/ai/emotional-coupling.service.ts` | 满意度驱动状态 |
| 语义记忆 | `api/src/modules/ai/character-semantic-memory.service.ts` | 长期向量记忆 |
| 社交账本 | `api/src/modules/ai/social-ledger-updater.service.ts` | 印象/线索/秘密 |
| 内心叙事 | `api/src/modules/ai/npc-inner-state-narrative.ts` | 第一人称独白 |
| 对话召回 | `api/src/modules/chat/conversation-semantic-recall.service.ts` | 对话内语义检索 |
| 聊天服务 | `api/src/modules/chat/chat.service.ts` | 消息生命周期 |
| 群聊规划 | `api/src/modules/chat/group-reply-planner.service.ts` | 群回复选角 |
| 群聊编排 | `api/src/modules/chat/group-reply-orchestrator.service.ts` | 群回复生成 |
| 朋友圈 | `api/src/modules/moments/moments.service.ts` | 朋友圈全生命周期 |
| 广场动态 | `api/src/modules/feed/feed.service.ts` | Feed/视频号 |
| 叙事弧 | `api/src/modules/narrative/narrative.service.ts` | 关系进度 |
| 调度器 | `api/src/modules/scheduler/scheduler.service.ts` | Cron 驱动世界运转 |
| 主动引擎 | `api/src/modules/proactive-engine/proactive-engine.service.ts` | 三层漏斗主动消息 |
| 需求发现 | `api/src/modules/need-discovery/need-discovery.service.ts` | 社交缺口识别 |
| 主动跟进 | `api/src/modules/followup-runtime/followup-runtime.service.ts` | Open Loop 追踪 |
| 提醒运行 | `api/src/modules/reminder-runtime/reminder-runtime.service.ts` | 自然语言提醒解析 |
| 真实联动 | `api/src/modules/real-world-sync/real-world-sync.service.ts` | 外部信号消化 |
| 赛博分身 | `api/src/modules/cyber-avatar/cyber-avatar.service.ts` | 用户数字孪生 |
| 动作运行 | `api/src/modules/action-runtime/action-runtime.service.ts` | 真实世界动作执行 |
| 主代理 | `api/src/modules/self-agent/self-agent.service.ts` | "我自己"的心跳与决策 |
| 推理服务 | `api/src/modules/inference/inference.service.ts` | Provider 账户/模型/路由 |
| 用量账本 | `api/src/modules/analytics/ai-usage-ledger.service.ts` | Token/费用审计 |
