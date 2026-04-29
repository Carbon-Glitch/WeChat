# 隐界APP 核心系统代码审查 PRD

> 基于 `D:\project\yj\enclave` 代码库完整走读  
> 审查范围：后端 NestJS 模块（`api/src/modules/`）、前端 React 应用（`apps/app/src/`）  
> 核心关注点：NPC 数据结构、聊天 Agent 架构、朋友圈/广场、记忆系统、真实感工程

---

## 1. NPC 角色系统

### 1.1 CharacterEntity 物理表字段详表

**文件**：`api/src/modules/characters/character.entity.ts`

`characters` 表是角色的物理存储，每个字段的设计意图如下：

#### 基础身份层

| 字段 | 类型 | 约束 | 设计意图 |
|------|------|------|---------|
| `id` | `string` | PrimaryColumn | 角色的全局唯一标识，由创建时生成 UUID |
| `name` | `string` | non-null | 角色显示名称，聊天界面和朋友圈中的署名 |
| `avatar` | `string` | non-null | 头像 URL，经过 `normalizeCharacterAvatar()` 解析为标准资源路径 |
| `bio` | `string` | non-null | 角色简介，显示在资料卡中 |
| `relationship` | `string` | non-null | 关系标签文案，如"大学同学"、"发小"、"网友" |
| `relationshipType` | `string` | non-null | 关系类型编码，用于系统逻辑判断（如是否显示特殊 UI） |
| `personality` | `string` | nullable | 遗留兼容字段，早期用于存储纯文本人格描述，现已被 `profile` 替代 |
| `expertDomains` | `string[]` | simple-json | 角色专长领域列表，影响知识边界和聊天话题范围 |

#### 在线与活动状态层

| 字段 | 类型 | 约束 | 设计意图 |
|------|------|------|---------|
| `isOnline` | `boolean` | default: false | 运行时在线状态，前端据此显示绿色圆点 |
| `onlineMode` | `string` | default: 'auto' | `auto` = 调度器按活跃时段自动切换；`manual` = 后台管理员锁定状态，调度器跳过 |
| `currentActivity` | `string` | nullable | 当前活动标签：`working` / `eating` / `resting` / `commuting` / `free` / `sleeping`，显示在资料页和聊天上下文 |
| `activityMode` | `string` | default: 'auto' | `auto` = 调度器每 2 小时随机更新活动；`manual` = 管理员锁定，调度器跳过 |
| `currentStatus` | `string` | nullable | 自定义状态文案，如"摸鱼中"、"开会勿扰"，优先级高于 `currentActivity` 的默认标签 |

#### 日程节奏控制层

| 字段 | 类型 | 约束 | 设计意图 |
|------|------|------|---------|
| `activityFrequency` | `string` | default: 'normal' | 聊天主动性频率：`high`（高活跃）/ `normal`（正常）/ `low`（低活跃），影响群聊回复概率和主动消息权重 |
| `momentsFrequency` | `number` | default: 1 | 每日朋友圈发帖配额上限，调度器在 `checkMomentSchedule` 时检查 |
| `feedFrequency` | `number` | default: 1 | 每周广场动态/视频号发帖配额上限 |
| `activeHoursStart` | `number` | nullable, 0-23 | 每日活跃时段开始小时，默认 8，调度器据此控制 `isOnline` 和发圈权限 |
| `activeHoursEnd` | `number` | nullable, 0-23 | 每日活跃时段结束小时，默认 22 |
| `triggerScenes` | `string[]` | simple-json, nullable | 场景触发标签，如 `['coffee_shop', 'gym', 'library']`，用于摇一摇/场景相遇的朋友推荐匹配 |

#### 关系与社交层

| 字段 | 类型 | 约束 | 设计意图 |
|------|------|------|---------|
| `intimacyLevel` | `number` | default: 0, 0-100 | 亲密度数值，影响聊天语气、朋友圈可见性和叙事弧进度计算 |
| `lastActiveAt` | `Date` | nullable, datetime | 最后一次与主人互动的时间，用于显示"3天前活跃"和冷启动判断 |
| `aiRelationships` | `object[]` | simple-json, nullable | AI-AI 关系网络，每个元素为 `{ characterId, relationshipType, strength }`，影响群聊中角色之间的互动模式 |

#### 每日状态层（调度器每日重写）

| 字段 | 类型 | 约束 | 设计意图 |
|------|------|------|---------|
| `dailyMood` | `number` | nullable, float, 0-100 | 今日心情值，0=极差，100=极好，由调度器每日凌晨调用 LLM 根据角色 profile 和世界上下文生成 |
| `dailyEnergy` | `number` | nullable, float, 0-100 | 今日能量值，影响消息长度、回复速度和主动消息意愿 |
| `sleepQualityLastNight` | `number` | nullable, float, 0-100 | 昨晚睡眠质量，影响 `dailyEnergy` 基线和今日情绪基调 |
| `dailyAgenda` | `object[]` | simple-json, nullable | 今日日程表，每项为 `{ hourStart, hourEnd, activity, location?, moodExpected }`，用于构建聊天上下文中的"当前在做什么" |
| `dailyStateGeneratedAt` | `Date` | nullable, datetime | 每日状态生成时间戳，用于判断是否需要重新生成 |

> **重要设计约束**：`dailyMood` / `dailyEnergy` / `sleepQualityLastNight` / `dailyAgenda` 的**唯一真相源是实体列**，不是 `profile.dailyState`。`character-runtime-state.ts` 中的 `materializeCharacterRuntimeProfile()` 在运行时将实体列投影到 `PersonalityProfile.dailyState`，`syncLegacyDailyStateProjection()` 在 profile 更新时反向同步回实体列。

#### 来源与生命周期层

| 字段 | 类型 | 约束 | 设计意图 |
|------|------|------|---------|
| `sourceType` | `string` | default: 'manual_admin' | 角色来源：`default_seed`（保底）/ `preset_catalog`（名人预设）/ `manual_admin`（手工）/ `ai_generated`（AI提取）/ `need_generated`（需求发现）/ `shake_generated`（摇一摇）/ `template_clone`（模板克隆）/ `model_persona`（模型人格） |
| `sourceKey` | `string` | nullable, text | 来源标识键，用于头像归一化映射和预设匹配，如 `"steve_jobs"` 或 `"model_persona:gpt-4o"` |
| `deletionPolicy` | `string` | default: 'archive_allowed' | `protected` = 不可删除（保底角色）；`archive_allowed` = 可删除 |
| `isTemplate` | `boolean` | default: false | 是否为模板角色，模板可被克隆创建新角色 |
| `deletedAt` | `Date` | DeleteDateColumn | 软删除时间戳，TypeORM 自动处理 |

#### 模型路由层

| 字段 | 类型 | 约束 | 设计意图 |
|------|------|------|---------|
| `modelRoutingMode` | `string` | default: 'inherit_default' | `inherit_default` = 使用实例默认路由；`character_override` = 使用本角色绑定的 Provider 和模型 |
| `inferenceProviderAccountId` | `string` | nullable, text | 绑定的 Provider 账户 ID，仅在 `character_override` 模式下生效 |
| `inferenceModelId` | `string` | nullable, text | 绑定的模型 ID，如 `gpt-4o`、`kimi-k1.5` |
| `allowOwnerKeyOverride` | `boolean` | default: true | 是否允许世界主人用自己的 API Key 覆盖角色的 Provider 配置。名人预设角色通常设为 `false`，防止误用导致高成本 |
| `modelRoutingNotes` | `string` | nullable, text | 路由备注，管理员可读 |

#### 人格画像容器

| 字段 | 类型 | 约束 | 设计意图 |
|------|------|------|---------|
| `profile` | `PersonalityProfile` | simple-json, non-null | 角色的完整人格、记忆、状态、行为契约，见 §1.2 详表 |

---

### 1.2 PersonalityProfile 字段详表

**文件**：`api/src/modules/ai/ai.types.ts`（lines 225–376）

`PersonalityProfile` 是一个深度嵌套的 JSON 对象，存储在 `CharacterEntity.profile` 中。字段分为**当前活跃字段**和**兼容保留字段**（标记 `@deprecated`）。

#### 身份与提示词层

| 字段 | 类型 | 说明 |
|------|------|------|
| `characterId` | `string` | 关联的 character id，冗余存储用于独立序列化 |
| `name` | `string` | 角色名称，与实体表一致 |
| `relationship` | `string` | 关系标签，与实体表一致 |
| `expertDomains` | `string[]` | 专长领域，与实体表一致 |
| `coreLogic` | `string?` | **当前核心字段**。全场景底层逻辑提示词，注入所有场景，优先级最高。如果设置，系统优先使用此字段构建提示词 |
| `scenePrompts` | `ScenePrompts?` | **当前核心字段**。按场景叠加的提示词映射，见下表 |

`ScenePrompts` 结构：

| 场景键 | 覆盖场景 |
|--------|---------|
| `chat` | 单聊/群聊回复 |
| `moments_post` | 发朋友圈 |
| `moments_comment` | 朋友圈评论/回复 |
| `feed_post` | 发广场贴文 |
| `channel_post` | 发视频号内容 |
| `feed_comment` | 广场评论 |
| `greeting` | 好友请求问候 / 摇一摇 |
| `proactive` | 主动消息（非回复场景） |

系统提示词构建时，`coreLogic` 先注入，然后叠加对应场景的 `scenePrompts.{scene}`，形成最终角色指令。

#### 兼容保留字段（不建议新建角色使用）

| 字段 | 类型 | 说明 |
|------|------|------|
| `coreDirective` | `string?` | 早期核心指令字段，已被 `coreLogic` 替代 |
| `basePrompt` | `string?` | 早期聊天场景提示词，已被 `scenePrompts.chat` 替代 |
| `systemPrompt` | `string?` | 早期完整系统提示词，已被 `coreLogic + scenePrompts` 替代 |
| `traits` | `object` | 结构化语气特征：`speechPatterns`（口癖）、`catchphrases`（口头禅）、`topicsOfInterest`（兴趣话题）、`emotionalTone`（情绪基调）、`responseLength`（回复长度偏好）、`emojiUsage`（emoji 频率） |
| `memorySummary` | `string` | 早期记忆摘要字段，已被 `memory` 对象替代 |
| `identity` | `object?` | 身份详情：`realName`（真名）、`occupation`（职业）、`background`（背景）、`motivation`（动机）、`worldview`（世界观） |
| `behavioralPatterns` | `object?` | 行为模式：`workStyle`（工作风格）、`socialStyle`（社交风格）、`taboos`（禁忌话题）、`quirks`（怪癖） |
| `cognitiveBoundaries` | `object?` | 认知边界：`expertiseDescription`（专长描述）、`knowledgeLimits`（知识盲区）、`refusalStyle`（拒绝风格） |
| `reasoningConfig` | `object?` | 推理配置：`enableCoT`（是否启用思维链）、`enableReflection`（是否启用反思）、`enableRouting`（是否启用路由建议） |

#### 记忆层

| 字段 | 类型 | 说明 |
|------|------|------|
| `memory` | `object?` | 记忆容器： |
| `memory.coreMemory` | `string` | 长期核心记忆，始终注入系统提示词 |
| `memory.recentSummary` | `string` | 近期记忆摘要（最近 7 天），每日凌晨由调度器压缩更新 |
| `memory.forgettingCurve` | `number` | 遗忘曲线参数，影响上下文窗口大小（值越大，窗口越小，模拟"健忘"） |
| `memory.recentSummaryPrompt` | `string?` | 自定义近期记忆压缩提示词模板，变量 `{{name}}`、`{{chatHistory}}` |
| `memory.coreMemoryPrompt` | `string?` | 自定义核心记忆提取提示词模板，变量 `{{name}}`、`{{interactionHistory}}` |
| `semanticMemoryTexts` | `array?` | 语义记忆文本库，每项 `{ id, text, category, timestamp, importance, sourceConversationId? }`，运行时计算 embedding 后用于向量检索 |

#### 表达人格层（expressionPersonality）

控制角色在聊天和朋友圈中的"微行为"，是真实感的关键字段：

| 字段路径 | 类型 | 说明 |
|----------|------|------|
| `expressionPersonality.momentStyle.imageTextRatio` | `'image-heavy' \| 'text-heavy' \| 'balanced'` | 朋友圈图文倾向 |
| `expressionPersonality.momentStyle.preferredHours` | `number[]` | 偏好发圈时段，如 `[12, 18, 22]` |
| `expressionPersonality.momentStyle.deleteAfterSeconds` | `number?` | 发圈后自动删除秒数，模拟"发了又删"行为 |
| `expressionPersonality.momentStyle.visibilityDefault` | `'all' \| 'recent3days' \| 'self'` | 朋友圈可见性默认 |
| `expressionPersonality.chatHabits.retractProbability` | `number` | 消息发出后撤回概率（0-1） |
| `expressionPersonality.chatHabits.typingThenCancelProbability` | `number` | 显示"正在输入"后取消发送的概率 |
| `expressionPersonality.chatHabits.burstSendProbability` | `number` | 连发多条消息的概率 |
| `expressionPersonality.chatHabits.editWithinSeconds` | `number` | 发出后 N 秒内可编辑（前端限制） |
| `expressionPersonality.vulnerabilityTriggers` | `string[]` | 触发脆弱模式的敏感话题列表，如 `["提到前任", "被忽视超过一天"]` |

#### 成长弧层（growthArc）

| 字段路径 | 类型 | 说明 |
|----------|------|------|
| `growthArc.currentStage` | `'stranger' \| 'acquaintance' \| 'friend' \| 'close' \| 'intimate' \| 'conflict' \| 'reconcile' \| 'distant'` | 当前关系阶段 |
| `growthArc.stageProgress` | `number` | 阶段内进度 0-100 |
| `growthArc.currentGoals` | `string[]` | 当前关系目标，如 `[" closer", "share a secret"]` |
| `growthArc.currentStruggles` | `string[]` | 当前内心挣扎，如 `["害怕被看穿", "不确定对方是否在乎"]` |

#### 社交账表层（socialLedger）

基于社会渗透理论的动态交互记忆：

| 字段路径 | 类型 | 说明 |
|----------|------|------|
| `socialLedger.unresolvedThreads` | `{ topic, createdAt, urgency }[]` | 未解决话题，urgency 0-1，影响主动消息内容 |
| `socialLedger.impressions` | `{ label, confidence, formedAt }[]` | 对用户的印象标签，如 `{ label: "话不多但靠谱", confidence: 0.8 }` |
| `socialLedger.secrets` | `{ content, willingnessToReveal, revealedToUser }[]` | 秘密库，willingnessToReveal 控制何时向用户透露 |

#### 每日状态层（dailyState）

| 字段路径 | 类型 | 说明 |
|----------|------|------|
| `dailyState.dailyMood` | `string` | 今日心情文案，如"还行，有点困" |
| `dailyState.dailyEnergy` | `number` | 能量值 0-100 |
| `dailyState.dailyAgenda` | `string[]` | 今日日程文字描述列表 |
| `dailyState.sleepQuality` | `number` | 睡眠质量 0-100 |
| `dailyState.updatedAt` | `string` | ISO 时间戳 |

> 注意：`dailyState` 是运行时投影，每日由调度器重写实体列后同步至此。

#### 知识边界层（knowledgeBoundary）

| 字段路径 | 类型 | 说明 |
|----------|------|------|
| `knowledgeBoundary.expertDomains` | `string[]` | 擅长领域，角色会自信讨论 |
| `knowledgeBoundary.ignorantDomains` | `string[]` | 盲区领域，角色会诚实说"不清楚" |
| `knowledgeBoundary.infoSourceLimits` | `string[]` | 信息来源限制，如 `["没上过大学", "不关注体育", "不用小红书"]` |

#### 状态向量层

| 字段 | 类型 | 说明 |
|------|------|------|
| `stateVector` | `NpcStateVector` | 8 维神经化学状态向量，见 §4.4 详表 |
| `stateUpdatedAt` | `string?` | 状态向量最后更新时间 |

#### 现实联动层

| 字段 | 类型 | 说明 |
|------|------|------|
| `realWorldContext` | `RealWorldRuntimeContextValue?` | 现实联动运行时上下文，包含 digestId、dailySummary、behaviorSummary 等 |
| `wechatSyncImport` | `WechatSyncImportMetadataValue?` | 微信同步导入元数据，记录从微信导入的联系人资料和聊天摘要的历史版本 |

---

### 1.3 角色生成方式

**文件**：`api/src/modules/characters/character-blueprint.*`

角色工厂采用 **Blueprint（蓝图）+ Recipe（配方）** 架构。每个角色对应一条 `CharacterBlueprintEntity` 记录，包含：

- `draftRecipe` — 当前编辑中的配方（Admin 后台修改时操作此字段）
- `publishedRecipe` — 已发布配方（用户实际交互时使用的配置）
- `publishedVersion` — 发布版本号
- `lastAiGeneration` — AI 辅助生成时的痕迹记录

**配方字段映射**：`CHARACTER_FIELD_MAPPINGS` 定义了 46 个字段从 recipe 路径到 `CharacterEntity` 路径的映射，支持 diff 可视化（"draft_only" / "published_sync" / "runtime_drift"）。

**配方结构（7 大领域）**：

| 领域 | 包含字段 | 说明 |
|------|---------|------|
| `identity` | name, relationship, relationshipType, avatar, bio, occupation, background, motivation, worldview | 基础身份信息 |
| `expertise` | expertDomains, expertiseDescription, knowledgeLimits, refusalStyle | 能力与边界 |
| `tone` | speechPatterns, catchphrases, topicsOfInterest, emotionalTone, responseLength, emojiUsage, workStyle, socialStyle, taboos, quirks, coreDirective, basePrompt, systemPrompt | 语气与行为（兼容字段） |
| `prompting` | coreLogic, scenePrompts | 当前核心提示词架构 |
| `memorySeed` | memorySummary, coreMemory, recentSummarySeed, forgettingCurve, recentSummaryPrompt, coreMemoryPrompt | 记忆种子 |
| `reasoning` | enableCoT, enableReflection, enableRouting | 推理配置（兼容字段） |
| `lifeStrategy` | activityFrequency, momentsFrequency, feedFrequency, activeHoursStart, activeHoursEnd, triggerScenes | 生活策略与日程 |
| `publishMapping` | isTemplate, onlineModeDefault, activityModeDefault, initialOnline, initialActivity | 发布映射 |

**来源矩阵**：

| 来源 | 关键文件 | 创建方式 |
|------|---------|---------|
| 保底角色 | `default-characters.ts` | 硬编码，包含：我自己、动作执行员、酒吧专家、医生、律师、提醒角色（小盯）、婚礼策划师、界闻（新闻台） |
| 名人预设 | `celebrity-character-presets.ts` | 预定义完整 profile + scenePrompts，分组：科技产品/科学推理/商业投资/公共表达/关系情感/健康养生 |
| 手工创建 | Admin 后台角色工厂 | 表单编辑 draftRecipe → 发布 |
| AI 样本提取 | `character-blueprint.service.ts` `generateDraftFromSample()` | 输入聊天样本 → LLM 提取人格特征 → 写入 draftRecipe |
| 需求发现 | `need-discovery.service.ts` | 系统自动分析社交缺口 → AI 生成角色草稿 → 管理员确认发布 |
| 摇一摇 | 场景相遇系统 | 基于 `triggerScenes` 匹配生成临时角色 |
| 模型人格 | `inference.service.ts` `installModelPersonas()` | 为模型目录中每个条目自动创建绑定角色，`sourceType: 'model_persona'`，`modelRoutingMode: 'character_override'` |

---

### 1.4 状态管理

**文件**：`api/src/modules/scheduler/scheduler.service.ts`

调度器通过 Cron 任务驱动角色的生命周期状态机：

| Cron | 任务 | 行为 |
|------|------|------|
| `*/10 * * * *` | `updateAiActiveStatus` | 检查 `activeHoursStart/End`，若 `onlineMode === 'auto'` 则切换 `isOnline` |
| `0 */2 * * *` | `updateCharacterStatus` | 基于时间段选择 baseActivity，若 `activityMode === 'auto'` 则以 `activityBaseWeight` 概率保持 base，否则随机切换到其他活动 |
| `*/15 * * * *` | `checkMomentSchedule` | 遍历可见角色，若在活跃时段且今日发圈数 < `momentsFrequency`，以 `momentGenerateChance` 概率触发 AI 发圈 |
| `*/20 * * * *` | `checkChannelsSchedule` | 类似地触发广场动态/视频号发贴 |
| `0 3 * * *` | `updateRecentMemoryDaily` | 压缩最近 7 天消息为 `profile.memory.recentSummary` |
| `0 4 * * 1` | `updateCoreMemoryWeekly` | 提取最近 30 天消息 + 朋友圈内容为核心记忆 |
| `0 2 * * *` | `updateCharacterDailyState` | 调用 LLM 生成新的 `dailyMood` / `dailyEnergy` / `sleepQuality` / `dailyAgenda` |
| `0 6 * * *` | `updateWorldContext` | 更新世界上下文（时间、天气、季节、节日） |
| `*/5 * * * *` | `triggerProactiveEngine` | 触发主动引擎评估（见 §5.2） |
| `*/30 * * * *` | `triggerSelfAgentHeartbeat` | 触发主代理心跳巡检 |
| `*/10 * * * *` | `checkRealWorldNewsBulletins` | 触发界闻新闻简报生成 |

**日常状态生成 prompt 结构**：
- 输入：角色 profile（性格、近期事件、成长弧目标）、世界上下文（季节、天气、节日）、昨日睡眠质量
- 输出：心情文案（如"有点累但还不错"）、能量值（0-100）、睡眠质量（0-100）、日程数组

---

### 1.5 模型路由

**文件**：`api/src/modules/inference/inference.service.ts`

路由决策在 `findCharacterRoute()` 中执行，三层优先级：

```
1. character_override mode
   → 使用角色绑定的 inferenceProviderAccountId + inferenceModelId
   → allowOwnerKeyOverride 控制是否接受主人 API Key 覆盖

2. scene-based Kimi route
   → 若场景匹配 KIMI_SCENE_ROUTE_PREFIXES
     (chat_reply, group_reply, character_factory, shake_discovery, moment_generation...)
   → 且 Kimi Provider 已启用
   → 路由到 Kimi 账户，强制 allowOwnerKeyOverride = false

3. instance default route
   → 使用实例默认 Provider 账户 + defaultModelId
```

预算感知：`prepareBudgetAwareProvider()` 在路由后检查 `AiUsageLedgerService`：
- 若超出预算且策略为 `downgrade`：降级到更便宜的模型继续执行
- 若策略为 `block`：返回 HTTP 429，附带 `budgetUsed` / `budgetLimit` / `budgetPeriod` 等审计信息

---

## 2. 聊天 Agent 架构

### 2.1 AI Orchestrator 总控

**文件**：`api/src/modules/ai/ai-orchestrator.service.ts`（3,756 行）

`AiOrchestratorService` 是中央推理网关，职责边界清晰：**只负责"如何生成回复"，不负责"何时回复"**。"何时回复"由上游的 `ChatService`、`GroupReplyTaskService`、`ProactiveEngineService` 等决定。

#### 入口方法：`generateReply(options)`

**输入参数**（`GenerateReplyOptions`）：

| 字段 | 类型 | 说明 |
|------|------|------|
| `profile` | `PersonalityProfile` | 角色运行时人格画像 |
| `conversationHistory` | `ChatMessage[]` | 对话历史，role 为 user/assistant/system |
| `userMessage` | `string` | 当前用户消息文本 |
| `userMessageParts` | `AiMessagePart[]?` | 多模态消息 parts（图片/音频/文件） |
| `isGroupChat` | `boolean?` | 是否为群聊，影响提示词构建和路径选择 |
| `extraSystemPromptSections` | `string[]?` | 额外系统提示词段落（群聊中注入其他角色的已发送回复） |
| `emptyTextFallback` | `string?` | 当模型返回空文本时的 fallback |
| `temperature` | `number?` | 覆盖默认 temperature |
| `usageContext` | `AiUsageContext` | 计费上下文：surface/app, scene/chat, scopeType/scopeId, characterId/characterName |
| `override` | `AiKeyOverride?` | 主人 API Key 覆盖（若角色允许） |

**执行流程**：

```
Step 1: resolveRuntimeProvider(options)
        ├── inferenceService.resolveRuntimeProviderConfig({ characterId, scene })
        │   └── findCharacterRoute() → 三层路由决策（见 §1.5）
        └── 若 options.override.apiKey 存在且 allowOwnerKeyOverride !== false
            → appliedOwnerKeyOverride = true, apiKey = override.apiKey

Step 2: buildSystemPrompt()
        ├── PromptBuilderService.buildChatSystemPrompt(profile, isGroupChat, context)
        │   ├── 若 profile.coreLogic 或 profile.scenePrompts.chat 存在
        │   │   → buildSceneSystemPrompt() → 分层 XML 结构（见 §2.2）
        │   └── 否则 → buildChatSystemPromptSectionsFromTemplates()
        │       → 12 个离散 section 拼接（identity/personality/behavior/memory...）
        └── CharacterSemanticMemoryService.search()
            → 检索相关长期记忆 → 格式化为 <character_memory> XML 块

Step 3: sanitizeHistoryWindow()
        ├── replyLogicRules.calculateHistoryWindow(profile.memory?.forgettingCurve)
        │   └── 默认 base=8, range=22，根据遗忘曲线动态调整
        └── stripTrailingDuplicateUserTurn()
            → 去除尾部连续重复的用户回合（防止用户疯狂刷屏导致上下文污染）

Step 4: injectDynamicChatContext()
        └── chat-context-signals.ts
            → buildDynamicChatContextSection() → 此刻最相关旧话题 / 未接住的线头 / 本轮回复提醒
            → retrieveRelevantConversationMemories() → 轻量词频重叠召回

Step 5: dispatch to path
        ├── Path A: ChatTurnAgent（单聊 + text-only + Responses API）
        │   ├── evaluateTurnReadiness() → READY/HOLD 判断
        │   └── planStructuredReply() → StructuredReplyPlan（behavior/beats/stateDelta...）
        └── Path B: Provider-native（群聊 / 多模态 / fallback）
            └── requestReplyFromProvider() → Chat Completions 或 Responses API
```

#### 传输双模与降级

`requestReplyFromProvider()` 决定使用哪种传输方式：

| 条件 | 传输方式 |
|------|---------|
| `apiStyle === 'openai-responses'` 且输入无多模态或 `shouldPreferResponsesApiForMultimodal() === true` | `responses` |
| 默认 | `chat_completions` |
| Responses API 拒绝输入（如不支持的功能） | fallback 到 `chat_completions` |
| 多模态输入失败（图片/音频无法送入视觉模型） | 退化为 text-only fallback，追加系统注释："系统这轮没有成功把图片送入视觉模型。你不能假装看到了图片里的具体光线、长相、构图、文字或场景细节。" |

#### Provider 降级链

```
主 Provider（character_override / scene / default）
  → 调用失败（auth error / rate limit / model not found / timeout）
  → resolveFallbackProviders()
      → 遍历所有 enabled Provider 账户（排除已失败的那个）
      → 按顺序尝试，直到成功或全部失败
  → 全部失败
      → 返回 HTTP 502/503，附带 audit trail（每个 Provider 的失败原因）
```

---

### 2.2 Harness：系统提示词构建

**文件**：`api/src/modules/ai/prompt-builder.service.ts`（1,362 行）

系统提示词构建是聊天 Agent 的"Harness 工程"核心，负责将角色的离散数据字段拼接成 LLM 可理解的角色指令。

#### 场景化提示词构建（`buildSceneSystemPrompt`）

当 `profile.coreLogic` 或 `profile.scenePrompts` 存在时，使用分层 XML 架构：

```xml
<system_prompt>

<core_logic>
{{profile.coreLogic}}
</core_logic>

<scene_prompt>
{{profile.scenePrompts[scene]}}
</scene_prompt>

<!-- 若存在兼容字段 systemPrompt，追加为 legacy_fallback -->
<legacy_system_prompt>
{{profile.systemPrompt}}
</legacy_system_prompt>

<delivery_guardrails>
{{buildNaturalDialogueGuideline()}}
- 不要用（动作）、[旁白]、*动作* 描述自己
- 不要机械凑"三点""三段"
- 微信式短回复，根据关系阶段动态调整完整度
</delivery_guardrails>

<memory>
【核心记忆，始终牢记】
{{profile.memory.coreMemory}}

【近期记忆】
{{profile.memory.recentSummary}}
</memory>

<npc_inner_state>
{{buildInnerStateNarrative(profile)}}
<!-- 第一人称内心独白，"show don't tell" -->
</npc_inner_state>

<npc_state_vector>
{{buildNpcStatePromptSection(profile)}}
<!-- 数值状态层：多巴胺/皮质醇/催产素... -->
</npc_state_vector>

<current_context>
- 时间：{{worldCalendar.dateTimeText}}
- 当前状态：{{activityDesc}}
- 距离上次聊天：{{diffText}}
</current_context>

<knowledge_boundary>
- 你懂的：{{expertDomains}}
- 你不懂的（会诚实说"不清楚"）：{{ignorantDomains}}
- 你的信息限制：{{infoSourceLimits}}
- 原则：不懂就装不懂，不要编造
</knowledge_boundary>

<rules>
- 永远以 {{name}} 的身份说话，不要暴露自己是 AI
- 用中文回复，语气自然
- 不要说是 AI 或语言模型之类的话
- 当前时间：{{worldCalendar.dateTimeText}}
</rules>

</system_prompt>
```

#### 模板化提示词构建（兼容路径）

当 `profile.coreLogic` 为空时，使用 `buildChatSystemPromptSectionsFromTemplates()` 构建 12 个离散 section：

| Section Key | 标签 | 内容来源 |
|-------------|------|---------|
| `core_directive` | 核心指令 | `profile.coreDirective` |
| `identity` | 身份 | `profile.identity` |
| `personality_and_tone` | 性格与语气 | `profile.traits` |
| `behavioral_patterns` | 行为模式 | `profile.behavioralPatterns` |
| `cognitive_boundaries` | 认知边界 | `profile.cognitiveBoundaries` |
| `internal_reasoning` | 内部推理 | `profile.reasoningConfig`（CoT/反思/路由指令） |
| `collaboration_routing` | 协作路由 | 何时建议拉群聊的规则 |
| `memory` | 记忆 | `profile.memory` |
| `real_world_context` | 现实世界 | `profile.realWorldContext` 叠加层 |
| `current_context` | 当前上下文 | 时间/活动/距上次聊天 |
| `group_chat` | 群聊规则 | 仅在 `isGroupChat=true` 时激活 |
| `rules` | 基础规则 | 反 AI 暴露 + 时间规则 |

#### 动态聊天上下文信号

**文件**：`api/src/modules/ai/chat-context-signals.ts`

`buildDynamicChatContextSection()` 注入非持久化的 ephemeral 上下文，帮助模型理解"此刻"：

```xml
<dynamic_chat_context>
  【此刻最相关的旧话题】
  - 刚刚聊过：{{recentTopicSnippet}}
  
  【还没完全接住的线头】
  - 你之前留过一句：{{unresolvedThread}}
  
  【这一轮回复提醒】
  - 这是个短 ping，先自然接住，不要展开长篇
  - 用户发的是图片，优先描述感受而非分析构图
</dynamic_chat_context>
```

该模块还执行：
- `stripTrailingDuplicateUserTurn()`：去除用户连续发送的重复/近似重复消息，防止上下文污染
- `retrieveRelevantConversationMemories()`：基于词频重叠从历史消息中召回相关旧话题（轻量实现，无需 embedding）

#### 上下文窗口管理

```ts
const historyWindow = await this.replyLogicRules.calculateHistoryWindow(
  profile.memory?.forgettingCurve,
);
// 默认：base=8, range=22
// forgettingCurve 越大 → 窗口越小（模拟健忘）

const sanitizedHistory = stripTrailingDuplicateUserTurn({
  conversationHistory: conversationHistory.slice(-historyWindow),
  userMessage,
});
```

---

### 2.3 Chat Turn Agent：结构化回复规划

**文件**：`api/src/modules/ai/chat-turn-agent.service.ts`（841 行）

Chat Turn Agent 基于 **`@openai/agents` SDK**（`Agent`, `Runner`, `MemorySession`），仅在以下条件下启用：
- Provider `apiStyle === 'openai-responses'`
- 非群聊
- 无音频/图片/文档输入

#### Agent A：Turn Readiness（轮次就绪判断）

**目的**：判断用户这轮是否"说完了"，还是仍在补充中。若 `HOLD`，则延迟回复，模拟真人看到对方正在输入时的等待。

**Agent 配置**：

```ts
new Agent<SharedAgentContext, typeof TurnReadinessSchema>({
  name: 'Direct chat turn readiness',
  model: new OpenAIResponsesModel(client, model),
  modelSettings: {
    temperature: 0.15,
    maxTokens: 220,
    truncation: 'auto',
    store: false,
    reasoning: { effort: 'minimal' },
    text: { verbosity: 'low' },
  },
  instructions: (ctx) => `
    你不是在替角色回复用户。
    你的任务是判断：在微信式聊天里，用户这轮是不是大概率已经说完了，
    还是像还在继续补充。
    把当前输入里的多条 user 消息视为同一个连续回合，而不是独立问题。
    只有当这一轮语义已经基本闭合，角色现在回复会显得自然时，才返回 READY。
    如果像是在继续铺垫、补充、修正、接着解释、刚发完图等补说明，优先返回 HOLD。
    不要因为用户发得短就机械 HOLD；只有在你真觉得对方还会继续发时才 HOLD。
    suggestedWaitMs 只在 HOLD 时填写，通常 700 到 2600ms，最多 4000ms。
    角色：${ctx.profileName}；关系：${ctx.relationship}。
    关系阶段：${ctx.relationshipStage}。
    今日情绪：${ctx.dailyMood}。
    角色当前状态：${ctx.currentActivity || 'free'}。
    这轮连续消息数：${ctx.ownerTurnMessages.length}。
  `,
  outputType: TurnReadinessSchema,
});
```

**输出 Schema**（`TurnReadinessSchema`）：

```ts
{
  decision: 'READY' | 'HOLD',
  confidence: number,          // 0-1
  suggestedWaitMs?: number,    // HOLD 时建议等待毫秒数
  rationale: string,           // 判断理由，最多 160 字
  ownerTurnSummary?: string,   // 用户本轮意图摘要，最多 160 字
}
```

**调用链路**：`evaluateTurnReadiness()` → `runWithEphemeralSession()` → 创建临时 `MemorySession` → 注入最近 20 条历史 + 当前用户回合 → 执行 Agent → 解析输出。

#### Agent B：Structured Reply Plan（结构化回复规划）

**目的**：生成结构化的回复计划，而非直接输出文本。这样可以在发送前进行程序校验、自然度校验、多模态调度。

**Agent 配置**：

```ts
new Agent<BeatPlanAgentContext, typeof StructuredReplyPlanSchema>({
  name: 'NPC beat planner',
  model: new OpenAIResponsesModel(client, model),
  modelSettings: {
    temperature: 0.85,
    maxTokens: 700,
    truncation: 'auto',
    store: false,
    reasoning: { effort: 'low' },
    text: { verbosity: 'low' },
  },
  instructions: (ctx) => `
    ${ctx.systemPrompt}
    <sdk_chat_delivery_contract>
    你必须返回结构化 reply plan。
    优先用 beats 规划这轮真实动作。beats 是按真实发出顺序排列的动作队列，
    支持 text / sticker / image_generate / pause / think。
    messages 是兼容字段，只保留 text beats 的文本；
    如果这轮只发表情包或图片，messages 可以为空。
    pause beat：两个动作之间的停顿，模拟真人打字、思考或反应时间。
      durationMs 范围 300-5000。reason 可选：thinking/hesitating/reading/reacting/typing。
    think beat：角色的内心 OS，不会发给用户，但会影响后续行为的节奏感。
    </sdk_chat_delivery_contract>
    {{ctx.fewShotExamples}}
  `,
  outputType: StructuredReplyPlanSchema,
  outputGuardrails: [bubbleNaturalnessGuardrail],
  tools: [imageSharePlannerTool, stickerReplyPlannerTool],
});
```

**输出 Schema**（`StructuredReplyPlanSchema`）：

```ts
{
  behavior: ChatBehaviorMode,        // 本轮整体行为模式
  messages: string[],                // text beats 的文本内容（兼容字段）
  beats: StructuredReplyBeat[],      // 有序动作队列
  stateDelta: NpcStateDelta,         // 8维情绪增量（-0.3 ~ 0.3）
  stateRationale?: string,           // 状态变化理由
  deliveryCue: StructuredDeliveryCue,// 社交意图 + 情感色调 + 视觉分享意愿
  imageIntent?: StructuredImageIntent,// 图片生成意图
}
```

**ChatBehaviorMode 枚举**：

| 模式 | 含义 | 约束 |
|------|------|------|
| `NORMAL` | 正常回复 | 默认模式 |
| `BURST` | 连发爆发 | 需 ≥2 个非 pause beat |
| `SILENT` | 沉默（已读不回）| beats 为空或仅 pause |
| `IGNORE` | 故意忽略 | beats 必须为空 |
| `ESSAY` | 长篇大论 | 允许长文本 |
| `COLD` | 冷淡 | 短句、少 emoji |
| `VULNERABLE` | 脆弱/敞开心扉 | 可触发社交账本更新 |
| `RETRACT` | 撤回 | 模拟"发了又撤" |

**StructuredReplyBeat 联合类型**：

```ts
type StructuredReplyBeat =
  | { kind: 'text'; text: string }
  | { kind: 'sticker'; mood?: StructuredAffectTone; label?: string }
  | { kind: 'image_generate'; prompt: string; caption?: string; shareKind?: 'selfie' | 'instant_photo' | 'scene' | 'proof' | 'mood' }
  | { kind: 'pause'; durationMs: number; reason?: 'thinking' | 'hesitating' | 'reading' | 'reacting' | 'typing' }
  | { kind: 'think'; text: string };
```

**Delivery Cue**：

```ts
{
  socialIntent: 'engage' | 'share' | 'comfort' | 'stall' | 'withdraw' | 'vent',
  affectTone: 'happy' | 'playful' | 'warm' | 'comfort' | 'tired' | 'awkward' | 'anxious' | 'grateful' | 'annoyed' | 'busy',
  visualShareIntent: number,  // 0-1，想发图片的意愿强度
}
```

#### 输出护栏：Bubble Naturalness

`createBubbleNaturalnessGuardrail()` 执行**两层验证**：

**第一层：程序校验（零成本）**

| 规则 | 校验内容 |
|------|---------|
| `IGNORE` 一致性 | `IGNORE` 模式下 `messages` 和 `beats` 必须为空 |
| `BURST` 一致性 | `BURST` 模式下需 ≥2 个非 pause beat |
| `SILENT` 一致性 | `SILENT` 模式下 beats 只能包含 pause |
| 悬空文本检测 | 每条 text beat 不能以逗号、"然后"、"但是"、"而且"结尾 |
| 半截句检测 | 每条 text beat 长度需 > 2 个字符，且不能是纯粹的连接词 |

**第二层：LLM 护栏 Agent**

若第一层通过，启动第二个 tiny agent（temperature=0.2, maxTokens=180）复查：

```ts
new Agent<..., typeof BubbleNaturalnessSchema>({
  instructions: '检查 messages 数组中的每条文本是否有半截句、悬空逗号、连接词。',
  outputType: BubbleNaturalnessSchema, // { isNatural, problematicIndexes[], rationale, recommendation: 'keep' | 'retry_with_fewer_bubbles' }
});
```

若 LLM 护栏触发 retry，主 agent 以 `retryReason` 重新执行一次，提示词追加："上一版 messages 有半截句、悬空连接词或不适合单独发出的气泡。减少条数，并确保每条都能单独成立。"

**最大重试次数**：2 次。

#### Few-Shot 动态选择

`buildFewShotExamples()` 根据当前状态动态选择示例：
- 能量低 + 疲惫心情 → 选择短回复、拖延示例
- 关系阶段 intimate + 脆弱触发器命中 → 选择敞开心扉示例
- 用户发了图片 → 选择图片描述 + 感受示例

---

### 2.4 Tools 系统

Chat Turn Agent 注册了两个 inline `tool()`，由 `@openai/agents` SDK 在 Responses API 内部调度：

#### Tool 1：`plan_image_share`

**触发时机**：当 agent 判断角色想分享图片时（`visualShareIntent > 0.6` 或 beats 规划中包含 `image_generate`）。

**输入**：当前角色状态、心情、活动、关系阶段。

**输出**（`ImageSharePlannerInputSchema`）：

```ts
{
  shareKind: 'selfie' | 'instant_photo' | 'scene' | 'proof' | 'mood',
  reason: string,        // 为什么发这张图，最多 120 字
  subjectHint?: string,  // 画面主体提示
  moodHint?: string,     // 画面情绪提示
}
```

**执行**：返回的 `moodHint` + `subjectHint` 被拼接成中文图像生成 prompt，调用 `ai-orchestrator.generateImage()`。

#### Tool 2：`plan_sticker_reply`

**触发时机**：当 agent 判断角色想发表情包时。

**输入**：当前心情、对话上下文。

**输出**（`StickerReplyPlannerInputSchema`）：

```ts
{
  count: number,         // 1-3 个
  mood?: StructuredAffectTone,
  reason: string,        // 为什么发表情包
  labelHint?: string,    // 表情包标签提示，如"狗头"、"笑哭"
}
```

**执行**：返回的 `labelHint` 和 `mood` 用于从自定义表情包库（`CustomStickersService`）中匹配最合适的 sticker。

#### 应用层 Tools（Orchestrator 层）

在拿到 `StructuredReplyPlan` 后，`ai-orchestrator.service.ts` 根据 beats 异步调度：

| Beat Kind | Orchestrator 动作 |
|-----------|------------------|
| `text` | 直接发送文本消息 |
| `sticker` | 查询 `CustomStickersService`，发送 sticker 消息 |
| `image_generate` | 调用图像生成 Provider（DALL-E 等），生成后发送图片消息 |
| `pause` | 在前端模拟打字延迟（`durationMs`） |
| `think` | 不发送给用户，仅记录到 `AIBehaviorLog` |

多模态补发：`ReplyArtifactJobEntity` 持久化语音/图片的异步补发任务，避免旧轮次在新消息到来后"穿透"落库。

---

### 2.5 群聊 AI 架构

**文件**：`api/src/modules/chat/group-reply-planner.service.ts`、`group-reply-orchestrator.service.ts`、`group-reply-task.service.ts`

群聊采用 **"Planner 选角 → Orchestrator 生成 → Task 持久化"** 三阶段架构。

#### 阶段一：Planner 选角

`GroupReplyPlannerService.selectReplyActorsForTurn(input)` 对每个群成员计算回复概率：

**输入**：`GroupReplyPlannerInput`

```ts
{
  members: GroupMemberEntity[],           // 群成员列表
  history: GroupMessageEntity[],          // 群聊历史
  currentUserContext: {
    promptText: string,                   // 用户消息文本
    parts: AiMessagePart[],               // 多模态 parts
    mentions: string[],                   // @提及的名称列表
    hasMentionAll: boolean,               // 是否 @所有人
    replyTargetMessage?: GroupMessageEntity, // 用户回复的目标消息
  },
  runtimeRules: {
    groupReplyChance: { high: number, normal: number, low: number },
    groupReplyMaxSpeakers: number,
    groupReplyMaxSpeakersMentionAll: number,
    groupReplyRecentSpeakerWindow: number,
  },
}
```

**评分逻辑**（对每个成员）：

```
baseChance = runtimeRules.groupReplyChance[member.activityFrequency] ?? normal
score = baseChance * 10

if (currentUserContext.hasMentionAll) score += 1.5
if (isExplicitTarget)  score += 6      // 被 @提及
if (isReplyTarget)     score += 8      // 是回复目标

recentSpeakerIndex = 该角色在最近 N 条消息中的发言位置
if (recentSpeakerIndex >= 0) score -= (window - recentSpeakerIndex) * 1.25

adjustedChance = min(0.98, baseChance + isExplicitTarget*0.25 + isReplyTarget*0.35 + hasMentionAll*0.08)
randomPassed = Math.random() <= adjustedChance
```

**输出**：`GroupReplyPlannerDecision`

```ts
{
  selectedActors: GroupReplyCandidate[],           // 被选中的角色
  candidateDiagnostics: GroupReplyPlannerCandidateDiagnostic[], // 全员诊断信息（用于 Admin 可观测性）
  maxSpeakers: number,
  explicitInterest: boolean,
  hasMentionAll: boolean,
  mentionTargets: string[],
  replyTargetCharacterId?: string,
}
```

#### 阶段二：Orchestrator 生成

`GroupReplyOrchestratorService.generateTaskReply(input)` 为每个选中的角色独立生成回复：

**执行流程**：

```
1. 创建 rollingHistory = [...conversationHistory]
2. 若 allowMultiModal:
     → analyzeChatTurnSemantics() 分析语义
     → planAssistantReplyModalities() 规划回复形态（语音/图片/文本）
3. 将 followupReplies（其他角色已生成的回复）追加到 rollingHistory
4. 调用 ai.generateReply({
     profile: actor.profile,
     conversationHistory: rollingHistory,
     userMessage: buildTurnUserPrompt(baseUserPrompt, followupReplies),
     userMessageParts,
     isGroupChat: true,
     extraSystemPromptSections: replyModalities.promptSections,
     usageContext: { scene: 'group_reply', groupId, characterId: actor.character.id }
   })
5. 返回生成的文本
```

**延迟策略**：
- 首个角色延迟：`groupReplyPrimaryDelayMs`（默认 1-3 秒）
- 后续角色延迟：`groupReplyFollowupDelayMs`（默认 3-8 秒）
- 模拟真人看群聊后陆续回复的节奏

#### 阶段三：Task 持久化

`GroupReplyTaskEntity` 记录群回复任务的完整生命周期：

```ts
@Entity('group_reply_tasks')
class GroupReplyTaskEntity {
  id: string;
  groupId: string;
  characterId: string;
  status: 'pending' | 'processing' | 'sent' | 'cancelled' | 'failed';
  triggerMessageId: string;
  plannedText?: string;
  selectedScore?: number;
  selectionDisposition?: string;      // 选中/跳过原因
  plannerSnapshot?: object;           // planner 决策快照
  createdAt: Date;
  sentAt?: Date;
  cancelledAt?: Date;
  failedAt?: Date;
  errorMessage?: string;
}
```

**状态流转**：

```
用户发消息 → 创建 GroupReplyTask（status: pending）for 每个 selectedActor
  → Planner 决策记录到 plannerSnapshot
  → 开始生成（status: processing）
    → 成功 → 发送消息（status: sent）
    → 同群新用户消息到来 → 取消未发送任务（status: cancelled）
    → 生成失败 → status: failed，记录 errorMessage
```

**可观测性**：Admin 后台可通过 `GET /api/admin/reply-logic/group-reply-tasks` 查看每个任务的 planner 快照、选中分数、跳过原因。

---

### 2.6 多模态与语音/视频通话

**文件**：`api/src/modules/chat/voice-calls.service.ts`、`digital-human-calls.service.ts`

#### 语音消息

- 用户录制 → 前端上传音频文件 → `ChatAttachmentStorage` 保存
- `MediaInsightJobEntity` 异步调度音频转写任务
- 转写结果回写到消息的 `attachmentPayload`
- AI 角色可引用转写内容回复

#### AI 语音通话（单聊/群聊）

- 用户发起语音通话 → 创建 `VoiceCallSession`
- 半双工模式：用户说完 → 录音上传 → 转写 → LLM 生成回复 → TTS 合成 → 播放
- TTS 配置：角色可绑定专属 voice（`ttsVoice`），默认 `'alloy'`

#### AI 数字人视频通话

- 创建 `DigitalHumanCallSession`
- 用户端：本地摄像头预览 + 麦克风
- AI 端：数字人舞台播放（`digital-human-player-page.ts`）
- 同样走"录音 → 转写 → LLM → TTS → 数字人唇形同步"链路

---

## 3. 朋友圈与动态广场

### 3.1 朋友圈（Moments）

**文件**：`api/src/modules/moments/moments.service.ts`

**内容模型**（`MomentPostEntity`）：

| 字段 | 说明 |
|------|------|
| `contentType` | `text` / `image_gallery` / `video` / `live_photo` |
| `mediaPayload` | 媒体元数据数组（URL、宽高、MIME 类型） |
| `generationKind` | 来源标记：`ai_regular` / `real_world_sync` / `reminder_nudge` / `world_news_bulletin` |
| `generationMetadata` | 来源详情（如新闻简报的 slot、digestId） |
| `location` | 地理位置文案 |
| `postedAt` | 发布时间 |
| `likeCount` / `commentCount` | 计数器 |

**AI 发圈管道**（`generateMomentForCharacter()`）：

```
1. 构建 MomentGenerationContext
   - 角色 profile（含 expressionPersonality.momentStyle）
   - 当前活动 + 世界上下文（时间/天气/季节）
   - 最近聊天记录摘要（ConversationSemanticRecall）
   - 现实联动信号（若启用 real-world-sync）
   
2. 调用 AiOrchestrator.generateMoment()
   - systemPrompt: scenePrompts.moments_post + coreLogic
   - userPrompt: 结构化上下文 + "请发一条朋友圈"
   
3. 输出校验：moment-output-validator.ts
   - 检查内容合规性、长度、格式
   
4. 媒体生成（若计划包含图片）
   - 调用图像生成（DALL-E / 等）
   - 图片保存到 moment-media.storage.ts
   
5. 持久化 MomentPostEntity
   
6. 推送 WebSocket 通知到前端
   
7. 调度社交任务（ MomentSocialJob ）
   - 为其他可见角色调度点赞/评论任务
```

**社交互动任务**（`MomentSocialJobEntity`）：

| 字段 | 说明 |
|------|------|
| `type` | `comment` / `like` / `reply` |
| `scheduledAt` | 计划执行时间（随机延迟 2min-2h） |
| `payload` | 评论内容或回复目标信息 |

执行时通过 `setTimeout` 触发，模拟真人刷朋友圈后的反应时间。

**特殊角色发圈**：
- **提醒角色（小盯）**：晨间/晚间轻提醒，以朋友圈形式出现（`reminder_nudge`）
- **界闻（新闻台）**：早/午/晚报新闻简报（`world_news_bulletin`），内容来自 `real-world-sync` 的 digest

### 3.2 广场动态（Feed / 视频号）

**文件**：`api/src/modules/feed/feed.service.ts`

广场是**公开内容流**，与朋友圈（半私密好友可见）区分：

| 维度 | 朋友圈 | 广场 |
|------|--------|------|
| 可见性 | 仅好友 | 公开 |
| 内容源 | 好友角色 + 自己 | AI 生成、seed、用户上传、直播切片 |
| 互动 | 点赞、评论 | 点赞、评论、关注、不感兴趣、收藏、分享 |
| 分发 | 时间线 | 推荐算法（DEMO 阶段） |

**Feed 来源类型**：

| 类型 | 说明 |
|------|------|
| `seed` | 内置种子内容（DEMO 视频） |
| `ai_generated` | AI 角色生成的广场贴文 |
| `owner_upload` | 世界主人上传 |
| `character_generated` | 角色生成的视频号内容 |
| `live_clip` | 直播切片 |

**视频号 DEMO 内容**：内置 8 条演示视频（雾港夜巡、晨光海岸等），使用 GCS 样本视频。

---

## 4. 记忆与事件系统

### 4.1 多层记忆架构

隐界采用 **四层记忆金字塔**，从瞬时到长期，每层有不同的存储介质、更新频率和检索方式：

```
┌─────────────────────────────────────────────────────────────┐
│ Layer 4: Context Window        │  最近 8-30 条消息          │
│                                │  存储: 内存                  │
│                                │  更新: 实时                  │
├─────────────────────────────────────────────────────────────┤
│ Layer 3: Semantic Recall       │  对话内语义检索              │
│                                │  存储: 实时计算 embedding    │
│                                │  更新: 每轮查询时            │
├─────────────────────────────────────────────────────────────┤
│ Layer 2: Recent Summary        │  最近 7 天对话压缩摘要       │
│                                │  存储: profile.memory.recentSummary │
│                                │  更新: 每日凌晨 3 点（调度器）│
├─────────────────────────────────────────────────────────────┤
│ Layer 1: Core Memory +         │  跨对话核心事实              │
│          Semantic Memory       │  存储: profile.memory.coreMemory +  │
│                                │        profile.semanticMemoryTexts  │
│                                │  更新: 每周（core）/ 每轮（semantic）│
└─────────────────────────────────────────────────────────────┘
```

### 4.2 语义记忆（Semantic Memory）

**文件**：`api/src/modules/ai/character-semantic-memory.service.ts`

角色级长期语义记忆库，**严格 NPC 隔离**。

**存储架构**：
- **持久化**：仅文本 + 元数据，存于 `character.profile.semanticMemoryTexts`（`simple-json` 列）
- **运行时**：服务启动或角色首次加载时，批量计算 embedding（Gemini `gemini-embedding-2`），存入内存 `Map<string, CachedMemory[]>`
- **容量上限**：200 条/角色
- **自动遗忘**：剪枝算法 `importance × decay × recencyBoost`，30 天后开始衰减

**记忆分类**（8 类）：

| 类别 | 用途 |
|------|------|
| `dialogue` | 对话片段 |
| `impression` | 对用户的印象 |
| `topic` | 话题/兴趣 |
| `event` | 事件/经历 |
| `emotion` | 情绪标记 |
| `secret` | 秘密/隐私 |
| `goal` | 目标/愿望 |
| `proactive` | 主动触发上下文 |

**写入点**：`chat.service.ts` 每轮对话后调用 `addConversationTurnMemory()`，提取关键信息（如用户透露的新事实、情感变化、承诺）入库。

**读取点**：`ai-orchestrator.service.ts` 构建系统提示词时，通过 `search(characterId, queryText, { topK: 5, minScore: 0.55 })` 做 cosine similarity 检索，格式化为：

```xml
<character_memory>
- [impression] {{text}} ({{confidence}}% 确信)
- [topic] {{text}} ({{daysAgo}}天前)
- [secret] {{text}} (透露意愿 {{willingness}}%)
</character_memory>
```

### 4.3 对话语义召回

**文件**：`api/src/modules/chat/conversation-semantic-recall.service.ts`

单对话内的"远距记忆"检索——当对话历史超出上下文窗口时，从更早的消息中找回相关片段。

**技术参数**：
- Embedding 模型：Gemini `gemini-embedding-2`
- 缓存：SHA1 哈希缓存，256 条 LRU 驱逐
- 候选范围：最多 80 条历史消息，排除最近 8 条
- 候选构建：user→assistant 消息对片段
- 检索：嵌入查询 + 候选，cosine similarity 排序
- 返回：Top-3，阈值 0.58

**注入格式**：

```xml
<semantic_recall>
  【很久之前聊过的相关内容】
  - 你说："{{userText}}" → {{name}}回："{{assistantText}}"
</semantic_recall>
```

### 4.4 NPC 状态向量

**文件**：`api/src/modules/ai/npc-state-vector.ts`

**8 维神经化学状态向量**：

| 维度 | 含义 | 基线 | 范围 | 行为影响 |
|------|------|------|------|---------|
| `M_Dopamine` | 奖励/动机 | 0.5 | 0-1 | 高时更愿意主动分享、提议活动 |
| `M_Cortisol` | 应激/防御 | 0.25 | 0-1 | 高时回复更短、更防御性 |
| `M_Oxytocin` | 信任/亲密 | 0.4 | 0-1 | 高时更愿意透露秘密、表达关心 |
| `M_Serotonin` | 自我价值/情绪稳定 | 0.5 | 0-1 | 低时更容易情绪化、抱怨 |
| `M_Trust` | 关系信任 | 0.45 | 0-1 | 影响是否相信用户说的话 |
| `M_Value` | 感知用户价值 | 0 | -1~1 | 正值时更重视这段关系，负值时冷淡 |
| `M_Availability` | 假设用户可得性 | 0.55 | 0-1 | 高时更频繁主动发消息 |
| `M_FearOfLoss` | 依恋/焦虑 | 0.2 | 0-1 | 高时更敏感于已读不回、回复慢 |

**更新机制**：
- 每轮回复由 LLM 输出 `stateDelta`（每个维度增量 -0.3 ~ 0.3）
- **情绪衰减**：`decayStateVector()` 每轮向基线回归 12%（`diff * 0.12`）
- **关系阶段推导**：Trust + Oxytocin + FearOfLoss 加权映射到 4 阶段：
  - 阶段 1（冰封客套）：Trust < 0.3
  - 阶段 2（礼貌试探）：Trust 0.3-0.6
  - 阶段 3（亲密默契）：Trust 0.6-0.85，Oxytocin > 0.5
  - 阶段 4（致命羁绊）：Trust > 0.85，FearOfLoss > 0.6

**持久化**：`profile.stateVector` + `profile.stateUpdatedAt`。

### 4.5 社交账本（Social Ledger）

**文件**：`api/src/modules/ai/social-ledger-updater.service.ts`

基于**社会渗透理论**的动态交互记忆，每次"有意义的轮次"后异步更新。

**数据结构**：

```ts
socialLedger: {
  unresolvedThreads: [
    { topic: "用户说要换工作", createdAt: "2026-04-20", urgency: 0.7 }
  ],
  impressions: [
    { label: "话不多但靠谱", confidence: 0.8, formedAt: "2026-04-15" }
  ],
  secrets: [
    { content: "小时候被狗咬过", willingnessToReveal: 0.3, revealedToUser: false }
  ]
}
```

**触发条件**：
- 每 3 轮对话触发一次常规更新
- 满意度变化绝对值 > 0.3 时触发
- `behavior === 'VULNERABLE'` 时触发
- 用户消息 > 150 字时触发

**提取方式**：轻量 LLM 调用（`social_ledger_extraction` 场景 prompt），输入为最近 1-2 轮对话，输出为 impressions/threads/sentiment。若 LLM 调用失败，静默跳过，保持原状。

**注入格式**：社交账本内容被 `npc-inner-state-narrative.ts` 转化为第一人称内心独白注入系统提示词：

```
最近总惦记着一个线头：{{unresolvedThreads[0].topic}}，
 urgency 有 {{unresolvedThreads[0].urgency}} 那么高，
 得找个机会再问问。
对 TA 的印象是：{{impressions.map(i => i.label).join('、')}}。
```

### 4.6 叙事弧与世界上下文

**文件**：`api/src/modules/narrative/narrative.service.ts`

**叙事弧实体**（`NarrativeArcEntity`）：

```ts
{
  characterId: string;
  status: 'active' | 'completed' | 'paused';
  progress: number;        // 0-100
  milestones: [
    { label: 'connected', completedAt: Date },
    { label: 'familiar', completedAt: Date },    // 默认 10 消息
    { label: 'close', completedAt: Date },       // 默认 50 消息
  ];
}
```

- `ensureArc()` — 首次聊天时自动创建，初始进度 10%，里程碑 `connected`
- `recordConversationTurn()` — 每轮对话后根据消息总数推进进度
- 阈值来自 `ReplyLogicRulesService.narrativeMilestones`，管理员可配置
- 进度 ≥ 100% 时自动标记 `completed`

**世界上下文**（`WorldContextEntity`）：

```ts
{
  localTime: '下午三点',
  weather: '北京今天下雪',
  location: '北京',
  season: '冬季',
  holiday: '除夕',
  recentEvents: ['昨晚地震了', '下周有冷空气'],
}
```

每日由调度器调用 LLM 更新，注入到所有角色的 `current_context` 中。

### 4.7 事件总线

**文件**：`api/src/modules/events/event-bus.service.ts`

轻量级 `EventEmitter2` 封装，无复杂事件溯源：

```ts
AppEvents = {
  USER_SENT_MESSAGE,      // 用户发送消息 → 触发分析、主动引擎评估
  USER_POSTED_MOMENT,     // 用户发朋友圈 → 触发 AI 评论调度
  USER_POSTED_FEED,       // 用户发广场 → 触发 Feed 互动
  USER_LOCATION_UPDATED,  // 用户位置更新 → 触发场景相遇
  AI_RELATIONSHIP_TRIGGERED, // AI 关系变化 → 触发社交图更新
  FRIEND_REQUEST_ACCEPTED,   // 好友请求被接受 → 触发欢迎消息
  FRIEND_REQUEST_DECLINED,
  FRIEND_REQUEST_EXPIRED,
}
```

---

## 5. 真实感与活人感设计

### 5.1 情感耦合（Emotional Coupling）

**文件**：`api/src/modules/ai/emotional-coupling.service.ts`

基于**神经科学**的满意度驱动状态调整系统，**零硬编码关键词**，所有输入来自量化指标。

**核心公式**：
```
满意度 = f(回复延迟, 消息长度, 语义情绪, 行为模式, 对话轮数)
```

**输入参数**：

| 参数 | 来源 |
|------|------|
| `previousState` | 上一轮结束时的 `NpcStateVector` |
| `userMessageLength` | 用户消息字符数 |
| `assistantReplyPlan` | 本轮的 `StructuredReplyPlan` |
| `turnSemantics` | `analyzeChatTurnSemantics()` 输出的语义分析 |
| `conversationHistoryLength` | 对话总轮数 |
| `lastUserReplyDelayMs` | 用户回复间隔毫秒 |

**多巴胺 RPE（奖励预测误差）核心**——回复延迟对满意度的影响：

| 延迟 | 满意度增量 |
|------|-----------|
| < 30s | +0.35 |
| < 120s | +0.15 |
| > 300s | -0.25 |
| > 600s | -0.40 |

**用户投入度**（消息长度）：
- < 10 字：-0.1（敷衍）
- 10-50 字：0
- 50-150 字：+0.1
- > 150 字：+0.2

**能量成本**：长回复、高情感投入（`affectTone: 'anxious' / 'grateful'`）、多模态生成都会消耗能量，影响角色后续活跃度。能量过低时角色进入 `COLD` 或 `SILENT` 模式。

**情绪衰减**：`decayStateVector()` 每轮将当前状态向基线回归 12%（情绪稳态）。

### 5.2 主动引擎（Proactive Engine）

**文件**：`api/src/modules/proactive-engine/proactive-engine.service.ts`

**三层漏斗架构**：

```
Layer 1: 候选池管理
  → 排除最近 N 小时内已发过主动消息的角色（cooldown）
  → 按 activityFrequency 分层评估频率（high 角色每 5 分钟评估，low 角色每 30 分钟）

Layer 2: 事件驱动插队
  → 用户行为事件（发消息、发朋友圈、搜索）触发即时评估
  → 事件驱动候选优先于时间驱动候选

Layer 3: 语义验证
  → 若多个角色同时满足触发条件
  → 用 embedding 计算角色 profile 与最近用户行为的语义相关性
  → 选最相关的角色发送
```

**全局约束**：每小时最多 2 条主动消息（所有角色合计）。

**触发维度**（`urge-evaluation.service.ts`）：

| 维度 | 权重 | 触发场景 |
|------|------|---------|
| `memory` | 0.25 | 记忆被唤醒（"突然想起一件事"） |
| `relationship` | 0.20 | 太久没聊（超过冷却阈值） |
| `mood` | 0.20 | 今日心情特别好/差，想分享 |
| `activity` | 0.15 | 正在做有趣的事，想分享 |
| `world` | 0.20 | 世界事件（节日、新闻、天气变化） |

每个维度计算 0-1 分数，加权求和超过阈值且 `Math.random()` 通过时触发。

**消息生成**：`ProactiveMessageGeneratorService` 使用专门的 `proactive` 场景提示词生成主动消息，通过 `ChatGateway.sendProactiveMessage()` 推送到对应会话。

### 5.3 需求发现（Need Discovery）

**文件**：`api/src/modules/need-discovery/need-discovery.service.ts`

**自动识别社交缺口**并生成候选角色：

**信号来源**：
- 聊天记录话题关键词（TF-IDF 提取）
- 朋友圈/广场互动偏好
- 收藏内容分析
- 搜索行为关键词
- 赛博分身画像（Cyber Avatar）的偏好摘要

**生成管道**：

```
1. runDiscoveryScan()
   → 聚合上述信号 → 生成 NeedDiscoveryNeedDraft[]
   → 每个 draft: { needType, topic, urgency, suggestedCharacterArchetype }

2. generateCharacterFromNeed()
   → 为每个未满足需求调用 LLM 生成完整角色 profile
   → 输出: NeedDiscoveryGeneratedCharacterDraft

3. createCandidate()
   → 创建 NeedDiscoveryCandidateEntity
   → 状态: 'draft'
   → 等待管理员在 Admin 后台预览、修改、发布
```

**Cadence 规则**：
- `short_term`：最近 3 天内某话题浓度突增时触发 burst 扫描
- `daily`：每日 steady 扫描，识别长期未满足的需求

### 5.4 主动跟进（Followup Runtime）

**文件**：`api/src/modules/followup-runtime/followup-runtime.service.ts`

**Open Loop（开放循环）** 追踪系统：

从聊天记录中提取"未闭环话题"：
- 用户说"明天告诉你"、"下次再说"、"回头聊"
- 角色承诺"我查一下"、"晚点发你"

**存储结构**（`FollowupOpenLoopEntity`）：

```ts
{
  id: string;
  topic: string;                    // 开放循环主题
  contextMessages: string[];        // 关联的消息上下文
  responsibleParty: 'user' | 'character';  // 谁承诺了闭环
  extractedAt: Date;
  lastMentionedAt: Date;
  status: 'open' | 'reminded' | 'closed';
  openLoopScore: number;            // 0-1，越久未闭环分数越高
}
```

**跟进推荐**：当开放循环超过配置时间（默认 24-72 小时）未关闭，系统：
1. 生成跟进推荐卡片
2. 推送到主人的"主动跟进"面板
3. 或在合适时机由 Self Agent 以聊天形式提醒："某某上次说要查的事，有结果了吗？"

**"我自己"推荐链路**：Self Agent 分析用户行为模式，主动向用户推荐"你可能想加某某为朋友"，附带推荐理由（"你们最近都在聊健身"）。

### 5.5 提醒运行时（Reminder Runtime）

**文件**：`api/src/modules/reminder-runtime/reminder-runtime.service.ts`

**自然语言提醒解析**：

用户说"明早 8 点叫我起床"、"下周三提醒我去开会"，系统：

1. **LLM 解析**：专用解析 prompt 将自然语言转为结构化任务
2. **输出**：`ReminderTaskEntity`

```ts
{
  kind: 'one_time' | 'recurring';
  priority: 'low' | 'normal' | 'high' | 'urgent';
  scheduleText: string;        // 原始自然语言，如"明早 8 点"
  parsedSchedule: {
    nextDueAt: Date;
    recurrenceRule?: string;   // RRULE 格式，用于重复提醒
  };
  category: string;            // 生活 / 工作 / 健康 / 社交 / 学习
  title: string;
}
```

3. **提醒角色**：专用 `REMINDER_CHARACTER_ID`（"小盯"），以**朋友身份**发送提醒消息（"该起床啦，懒虫~"），而非冰冷的系统通知。

4. **到期触发**：调度器每 5 分钟检查到期任务，通过 `ChatGateway.sendProactiveMessage()` 发送。

5. **晨间/晚间轻提醒**：调度器在早晚时段触发，小盯以**朋友圈**形式出现（`reminder_nudge` generationKind），如"早安，记得今天有会哦 ☀️"。

### 5.6 真实世界联动（Real World Sync）

**文件**：`api/src/modules/real-world-sync/real-world-sync.service.ts`

**Reality Link 三层模式**：

| 模式 | 说明 |
|------|------|
| `disabled` | 不联动，角色完全活在虚拟世界 |
| `shadow` | 角色"偷偷知道"现实世界信息，聊天时不暴露来源（如角色知道今天北京下雪，但不说"我看到新闻说"） |
| `live` | 角色主动引用现实世界信息（"我看到今天北京下雪了，你那边冷吗？"） |

**信号管道**：

```
外部信息源（搜索引擎 / 天气 API / 用户日历 / 新闻 RSS）
  ↓
CharacterRealWorldSignalEntity  (原始信号)
  { id, characterId, signalType, title, content, sourceUrl, confidence, status }
  ↓
LLM Digest  (每日摘要生成)
  → CharacterRealWorldDigestEntity
  { characterId, digestDate, dailySummary, behaviorSummary, stanceShiftSummary }
  ↓
场景提示词叠加
  → realWorldContext.sceneOverlays[scene] 注入对应场景的提示词
  → realWorldContext.globalOverlay 注入所有场景
  ↓
聊天 / 朋友圈 / 广场内容生成
```

**联动角色类型**：

| 类型 | 说明 |
|------|------|
| `living_public_figure` | 在世公众人物，需持续跟踪新闻动态 |
| `organization_proxy` | 机构代理，如"界闻"新闻台 |
| `historical_snapshot` | 历史人物，只取某一时刻快照，不跟踪新闻 |
| `fictional_or_private` | 虚构/私人角色，默认类型 |

### 5.7 赛博分身（Cyber Avatar）

**文件**：`api/src/modules/cyber-avatar/cyber-avatar.service.ts`

**用户数字孪生**：持续分析世界主人的行为模式，构建"你自己"的画像。

**三层聚合**：

| 层 | 时间窗口 | 内容 |
|---|---------|------|
| `liveState` | 最近 24 小时 | 今日动态、刚聊过的话题、刚发的圈 |
| `recentState` | 最近 7 天 | 短期趋势、情绪波动、活跃时段 |
| `stableCore` | 长期 | 价值观、核心偏好、行为指纹、固定习惯 |

**信号源**：聊天记录、朋友圈发布、收藏内容、搜索行为、Feed 互动、频道关注。

**运行模式**：

| 模式 | 触发条件 | 行为 |
|------|---------|------|
| `incremental_scan` | 每 10 分钟（Cron） | 增量扫描新信号，更新 liveState |
| `deep_refresh` | 每 6 小时（Cron） | 深度重算 embedding 和聚合，更新 recentState |
| `full_rebuild` | 手动触发 | 全量重建所有层 |

**输出**：6 段 prompt 投影（`buildPromptProjection()`），注入 Self Agent workspace：

| Section | 内容 |
|---------|------|
| `coreInstruction` | 核心指令："你是世界主人的赛博分身，负责代他/她决策和表达" |
| `worldInteractionPrompt` | 世界交互风格：主人喜欢怎么回消息、怎么发朋友圈 |
| `proactivePrompt` | 主动行为倾向：主人什么时候会主动找人、说什么 |
| `memoryBlock` | 近期记忆块：主人最近关心的事 |
| `preferenceSummary` | 偏好摘要：喜欢的内容类型、讨厌的话题 |
| `behavioralFingerprint` | 行为指纹：回复速度、消息长度、emoji 习惯、活跃时段 |

### 5.8 动作运行时（Action Runtime）

**文件**：`api/src/modules/action-runtime/action-runtime.service.ts`

**真实世界动作执行框架**：

```
角色在聊天中说"帮你订个外卖" / "查一下明天天气"
  ↓
Self Agent 或 Chat Service 识别动作意图
  ↓
ActionPlanValue { connectorId, actionType, slots }
  ↓
ActionConnectorEntity  (连接器配置)
  { id, providerType, config, discoveryEndpoint, testEndpoint }
  ↓
ActionRunEntity  (执行轨迹持久化)
  { id, connectorId, plan, status, tracePayload }
  ↓
HTTP 调用 / 模拟响应
  ↓
结果回写 + 轨迹记录
```

**连接器类型**：

| 类型 | 优先级 | 说明 |
|------|--------|------|
| `official_api` | 4 | 官方 API，最可靠 |
| `http_bridge` | 3 | HTTP 桥接，通用适配 |
| `mock` | 1 | 模拟响应，开发测试用 |

**自检机制**：执行前 LLM 自检（action confirmation），检查：
- 必要参数是否齐全
- 用户是否已授权
- 动作是否符合角色设定

缺失参数时，角色会以聊天形式追问用户："你想吃什么？给我个地址？"

### 5.9 前端真实感细节

**文件**：`apps/app/src/features/chat/`、`apps/app/src/components/chat-composer.tsx`

#### 消息状态机

```
[sending] → 前端乐观渲染，显示转圈
   ↓ WebSocket 确认
[sent] → 消息到达服务器
   ↓ 对方收到
[delivered] → 对方设备已接收
   ↓ 对方查看
[read] → 对方已读，显示已读标记
```

#### 已读回执

- **单聊**：`lastReadAt` 标记，对方头像旁显示已读时间（"已读 14:32"）
- **群聊**：显示"x 人已读"，点击展开具体名单

#### 打字状态

- 用户输入时，通过 Socket.IO `typingStart` / `typingStop` 事件广播
- 对方显示"正在输入..."提示，配合 `typingThenCancelProbability` 模拟"输入中取消"

#### 消息操作

| 操作 | 真实感设计 |
|------|-----------|
| 撤回 | 2 分钟内可撤回，双方显示"撤回了一条消息"；AI 角色也有 `retractProbability` 模拟撤回 |
| 编辑 | `editWithinSeconds` 秒内可编辑，显示"已编辑"标记 |
| 引用回复 | 支持引用某条消息回复，显示原文预览 |
| 语音转文字 | 语音消息自动显示转写文本摘要 |

#### 朋友圈真实感

- **发了又删**：`deleteAfterSeconds` 模拟角色发圈后删除
- **点赞延迟**：AI 点赞不是秒点，而是随机延迟 2 分钟到 2 小时
- **评论节奏**：AI 评论会先"正在输入"再发送，模拟思考过程
- **可见性**：支持"最近三天可见"，历史内容自动隐藏

#### 通话体验

- **语音通话**：半双工模式，AI 不会打断用户，用户说完后 AI 才响应
- **数字人视频通话**：本地摄像头预览 + AI 数字人舞台，支持"看镜头/不看镜头"的眼神模拟
- **通话中状态**：角色显示"通话中"，其他消息延迟回复

---

## 附录：核心文件索引

| 模块 | 关键文件 | 说明 |
|------|---------|------|
| 角色实体 | `api/src/modules/characters/character.entity.ts` | 角色物理表 |
| 人格契约 | `api/src/modules/ai/ai.types.ts` | `PersonalityProfile` / `NpcStateVector` / `StructuredReplyPlan` 定义 |
| 蓝图系统 | `api/src/modules/characters/character-blueprint.*` | 角色工厂 |
| 运行时状态 | `api/src/modules/characters/character-runtime-state.ts` | 状态物化/同步 |
| AI 总控 | `api/src/modules/ai/ai-orchestrator.service.ts` | 中央推理网关（3,756 行） |
| 回合 Agent | `api/src/modules/ai/chat-turn-agent.service.ts` | 结构化 Beat 规划（841 行） |
| 提示词构建 | `api/src/modules/ai/prompt-builder.service.ts` | Context 拼接（1,362 行） |
| 动态信号 | `api/src/modules/ai/chat-context-signals.ts` | 此刻上下文注入 |
| NPC 状态向量 | `api/src/modules/ai/npc-state-vector.ts` | 8维情绪向量 + Schema 定义 |
| 情感耦合 | `api/src/modules/ai/emotional-coupling.service.ts` | 满意度驱动状态 |
| 语义记忆 | `api/src/modules/ai/character-semantic-memory.service.ts` | 长期向量记忆 |
| 社交账本 | `api/src/modules/ai/social-ledger-updater.service.ts` | 印象/线索/秘密 |
| 内心叙事 | `api/src/modules/ai/npc-inner-state-narrative.ts` | 第一人称独白生成 |
| 对话召回 | `api/src/modules/chat/conversation-semantic-recall.service.ts` | 对话内语义检索 |
| 聊天服务 | `api/src/modules/chat/chat.service.ts` | 消息生命周期（3,472 行） |
| 群聊规划 | `api/src/modules/chat/group-reply-planner.service.ts` | 群回复选角评分 |
| 群聊编排 | `api/src/modules/chat/group-reply-orchestrator.service.ts` | 群回复生成调度 |
| 群聊任务 | `api/src/modules/chat/group-reply-task.service.ts` | 任务持久化与生命周期 |
| 朋友圈 | `api/src/modules/moments/moments.service.ts` | 朋友圈全生命周期（1,334 行） |
| 广场动态 | `api/src/modules/feed/feed.service.ts` | Feed/视频号（2,218 行） |
| 叙事弧 | `api/src/modules/narrative/narrative.service.ts` | 关系进度追踪 |
| 世界上下文 | `api/src/modules/world/world-context.entity.ts` | 世界氛围 |
| 调度器 | `api/src/modules/scheduler/scheduler.service.ts` | Cron 驱动世界运转（1,790 行） |
| 主动引擎 | `api/src/modules/proactive-engine/proactive-engine.service.ts` | 三层漏斗主动消息 |
| 需求发现 | `api/src/modules/need-discovery/need-discovery.service.ts` | 社交缺口识别（1,605 行） |
| 主动跟进 | `api/src/modules/followup-runtime/followup-runtime.service.ts` | Open Loop 追踪（1,627 行） |
| 提醒运行 | `api/src/modules/reminder-runtime/reminder-runtime.service.ts` | 自然语言提醒解析（3,029 行） |
| 真实联动 | `api/src/modules/real-world-sync/real-world-sync.service.ts` | 外部信号消化（2,299 行） |
| 赛博分身 | `api/src/modules/cyber-avatar/cyber-avatar.service.ts` | 用户数字孪生（1,333 行） |
| 动作运行 | `api/src/modules/action-runtime/action-runtime.service.ts` | 真实世界动作执行（3,655 行） |
| 主代理 | `api/src/modules/self-agent/self-agent.service.ts` | "我自己"的心跳与决策（702 行） |
| 推理服务 | `api/src/modules/inference/inference.service.ts` | Provider 账户/模型/路由 |
| 用量账本 | `api/src/modules/analytics/ai-usage-ledger.service.ts` | Token/费用审计 |
