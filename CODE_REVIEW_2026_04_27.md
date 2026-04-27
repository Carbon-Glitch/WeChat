# 隐界 APP 全面代码审查报告

> 审查范围：`api/` 后端、`apps/app/` 主应用、`apps/admin/` 管理后台、`packages/contracts/` 共享契约
> 审查日期：2026-04-27

---

## 一、产品功能全景

项目是一个功能极其完整的 **AI 数字人社交模拟系统**，对标微信式交互，同时叠加强大的 AI 运营后台。

### 后端能力（28 个模块）

| 领域 | 功能 |
|------|------|
| **核心社交** | 单聊、群聊、好友关系、好友申请、摇一摇 |
| **AI 对话** | 文本回复、语音通话、数字人视频通话、语音合成、图片生成、附件理解（音频/视频/文档转写） |
| **朋友圈** | 文本/图集/视频/实况照片、点赞、评论、AI 自动发圈 |
| **视频号/广场** | Feed 发布、评论、关注、互动 |
| **游戏中心** | 游戏目录、策展、审核、玩家状态 |
| **公众号** | 文章发布、关注、投递、服务号消息 |
| **角色系统** | 角色注册表、画像编辑、工厂（配方+AI生成）、预设安装、运行时观测 |
| **运营运行时** | 赛博分身、真实世界联动、主动跟进、提醒运行时、主代理心跳、需求发现、动作运行时 |
| **推理网关** | 多 Provider 账户管理、模型目录、人格预设、诊断、Token 用量追踪、预算预警 |
| **系统评测** | 数据集管理、实验对比、Trace 回放、生成评估 |
| **管理诊断** | 聊天记录复盘、回复逻辑调试、群回复任务重试、媒体理解作业调度 |

### 前端能力

- **移动端**：底部 Tab 导航（消息/通讯录/发现/我的），微信式二级页面
- **桌面端**：一级 Tab 工作区（聊天/通讯录/收藏/朋友圈/视频号/搜索/游戏/小程序），独立窗口支持
- **管理后台**：21 个管理页面，覆盖角色/聊天/推理/评测/用量/诊断/配置全场景

**结论**：产品功能矩阵非常庞大且深入，在同类 AI 角色扮演/社交产品中属于第一梯队。

---

## 二、🔴 安全漏洞（需立即修复）

### CRITICAL — 未鉴权接口泄露明文 API Key

- **`GET /api/system/provider`** 无任何认证，直接返回解密后的 `apiKey`、`transcriptionApiKey`、`ttsApiKey`、`imageGenerationApiKey`
- **`GET /api/system/status`** 返回 SQLite 数据库的绝对文件系统路径
- **`PUT /api/system/provider`** / **`POST /api/system/scheduler/run/:id`** 允许任意网络调用者修改 Provider 配置、触发调度任务
- **根因**：`SystemController` 的所有端点都未加 `@UseGuards(AdminGuard)`，而实例本身又是单用户无会话设计，导致整个系统接口对局域网完全敞开

### HIGH — SSRF + 命令执行风险

- **`DocumentExtractionService.loadAssetFromUrl()`** 调用 `fetch(input.url)` 无白名单/私网拦截，可被利用探测内网服务
- 文档提取服务调用 `pdftotext`/`unzip`/`tesseract`/`soffice` 等外部命令，临时文件扩展名来自用户上传的 `displayName`，存在 DoS/信息泄露风险

### MEDIUM — XSS

- `official-article-viewer.tsx` 使用 `dangerouslySetInnerHTML` 渲染公众号文章 HTML，无 DOMPurify 消毒
- `desktop-notes-workspace.tsx` 直接设置 `innerHTML = serverHtml`，笔记内容来自服务端，存在存储型 XSS
- `group-qr-page.tsx` 的 SVG 属性拼接存在注入面

### MEDIUM — Admin 认证脆弱

- `AdminGuard` 使用简单字符串比较 (`provided !== secret`)，无恒定时间比较、无速率限制、无审计日志
- 暴力破解或时序分析可获取管理后台权限

---

## 三、🔴 数据库设计缺陷

### 1. 核心表零索引

以下高频查询字段**没有任何索引**，数据量增长后必然性能崩溃：

| 表 | 缺失索引字段 | 影响 |
|---|---|---|
| `messages` | `conversationId`, `senderId` | 单聊消息列表全表扫描 |
| `group_messages` | `groupId`, `senderId` | 群消息列表全表扫描 |
| `conversations` | `ownerId`(`userId`), `lastActivityAt` | 会话列表全表扫描 |
| `friendships` | `ownerId` + `characterId` | 好友查询全表扫描 |
| `group_members` | `groupId`, `memberId` | 群成员/用户所在群全表扫描 |
| `moment_posts` | `authorId` | 某人朋友圈全表扫描 |
| `moment_comments` | `postId` | 评论列表全表扫描 |

### 2. 零外键 + 零 TypeORM 关系装饰器

所有实体仅用 `@Entity` + `@Column`，没有 `@OneToMany` / `@ManyToOne` / `@JoinColumn`。这导致：
- 无级联删除，删除 `Character` 后 `Message`、`Friendship`、`GroupMember` 等全部成为孤儿记录
- 无引用完整性保障
- 关联查询全靠手动字符串 ID 拼接

### 3. `synchronize: true` 且无迁移文件

生产/用户端启动时自动改表结构，无版本控制、无回滚能力。团队协同开发时 Schema 变更无法通过代码审查管控。

### 4. 时间戳混乱

- `CharacterEntity`（最核心的表）**没有任何时间戳**
- `postedAt`（朋友圈）、`joinedAt`（群成员）、`followedAt`（关注）等命名不统一
- 大量实体仅有 `createdAt` 而无 `updatedAt`

### 5. 反规范化冗余

`MomentPost`、`GroupMember`、`FriendRequest`、`GroupMessage`、`FeedPost` 等均冗余存储 `authorName`/`authorAvatar`。角色信息变更后需批量更新，存在数据一致风险。

---

## 四、🟡 架构与代码质量问题

### 后端

| 问题 | 严重程度 | 说明 |
|------|---------|------|
| **14 处模块级 forwardRef 循环依赖** | 🔴 高 | `ai` ↔ `world` ↔ `cyber-avatar` ↔ `ai`；`chat` ↔ `ai` ↔ `cyber-avatar` ↔ `chat` 等，模块边界名存实亡 |
| **3 处服务级三角循环** | 🔴 高 | `ChatService` ↔ `ReplyArtifactJobService` ↔ `ChatGateway` 互相注入 |
| **`AiOrchestratorService` 3100+ 行** | 🔴 高 | 混合文本回复、语音转写、TTS、图像生成、文档提取、Provider 回退、用量记账——典型的上帝类 |
| **`ChatService` 2200+ 行** | 🔴 高 | 混合单聊/群聊/附件/收藏/提醒/数字人/动作运行时/赛博分身/自代理 |
| **`SchedulerService` 1774+ 行，注入 17 个依赖** | 🔴 高 | 上帝对象，管理 16+ Cron Job，直接调用 8+ 业务服务 |
| **跨模块直接引用 Entity** | 🔴 高 | `need-discovery.module.ts` 直接导入 16 个跨模块 Entity；`admin.module.ts` 导入 14+ 个；正确做法应通过模块 `imports`/`exports` |
| **`analytics` 模块不存在** | 🟡 中 | 目录下只有 `*.entity.ts` + `*.service.ts`，无 `analytics.module.ts`，被 `ai.module.ts` 直接路径引用 |
| **`AdminGuard` 被重复注册为 Provider** | 🟡 中 | `inference.module.ts`、`action-runtime.module.ts`、`games.module.ts` 各自重复声明 |
| **缺少全局 ValidationPipe** | 🟡 中 | `main.ts` 未注册 `useGlobalPipes`，输入校验依赖各接口手动处理 |
| **`GroupReplyTaskService` 与 `ReplyArtifactJobService` 重复模式** | 🟡 中 | 两者实现了几乎相同的作业调度、重试、批量处理逻辑，应抽象为 `JobQueueService` 基类 |

### 共享契约 (`packages/contracts`)

| 问题 | 严重程度 | 说明 |
|------|---------|------|
| **`client.ts` 3083 行、197 个函数** | 🔴 高 | 全部平铺在一个文件，应按业务域拆分为 `client/chat.ts`、`client/games.ts` 等 |
| **前后端类型完全重复但未共享** | 🔴 高 | `api/src/modules/chat/chat.types.ts` 与 `packages/contracts/src/attachments.ts` + `chat.ts` 几乎逐字重复；后端完全不 import `@yinjie/contracts` |
| **Date vs string 序列化错位** | 🟡 中 | 后端内部类型声明 `createdAt: Date`，但 HTTP JSON 实际是字符串；contracts 虽然匹配运行时，但后端没有引用 contracts |
| **无运行时校验** | 🟡 中 | 纯 TypeScript `interface`，无 Zod / io-ts；API 漂移时前端直接崩溃 |
| **错误处理原始** | 🟡 中 | 裸 `Error(string)`，无状态码、无重试、无超时、无 AbortSignal |

### 前端 (`apps/app`)

| 问题 | 严重程度 | 说明 |
|------|---------|------|
| **近 1000 处硬编码 Tailwind 颜色/样式** | 🔴 高 | `bg-[#07c160]`、`shadow-[0_28px_72px_rgba(160,90,10,0.22)]` 遍布 routes/features/components，主题切换几乎不可能 |
| **巨型页面文件** | 🔴 高 | `chat-list-page.tsx` 1436 行、`moments-page.tsx` 1229 行、`desktop-shell.tsx` 1375 行、`welcome-page.tsx` 1062 行 |
| **移动端/桌面端代码大量重复** | 🔴 高 | `chat-room-page.tsx` 与 `group-chat-page.tsx` 高度重复；大量页面采用 `if (isDesktop) <DesktopUI/> else <MobileUI/>` 但两边几乎无共享 |
| **API 调用缺乏统一 Hook 层** | 🟡 中 | `routes/` 中 313 处 `useQuery`/`useMutation`，`features/` 中 218 处，每个页面重复写 `refetchInterval`/`retry`/`invalidateQueries` |
| **过度依赖 URL hash 跨页通信** | 🟡 中 | 聊天返回路径、朋友圈状态、公众号阅读位置等通过 hash 传递，URL 复杂化，解析逻辑分散在 20+ 文件 |
| **i18n 基础设施形同虚设** | 🟡 中 | `@lingui/macro` 和 `@yinjie/i18n` 已配置，但实际使用率极低，几乎每个页面都硬编码中文 |
| **Query Key 管理分散** | 🟢 低 | 各页面自行定义，无集中管理，拼写不一致可能导致缓存失效 |

### 管理后台 (`apps/admin`)

| 问题 | 严重程度 | 说明 |
|------|---------|------|
| **`wechat-sync-page.tsx` 8797 行** | 🔴 高 | 单文件接近 9000 行，已失控 |
| **`reply-logic-page.tsx` 5599 行** | 🔴 高 | 包含大量内联辅助函数和复杂状态 |
| **`token-usage-page.tsx` 3836 行** | 🔴 高 | 手动展开 15+ 个查询的错误状态 |
| **`chat-records-api.ts` 与 `admin-api.ts` 重复 ~80%** | 🟡 中 | 认证逻辑、401 降级、`isNotConfigured` 判断完全重复 |
| **`setup-page.tsx` 是虚假页面** | 🟡 中 | 只是 `DashboardPage` 的别名导出，造成困惑 |
| **`users-page.tsx` 已废弃未删除** | 🟢 低 | 仅显示"已下线"错误块，仍保留在路由树中 |

---

## 五、用户体验问题

1. **欢迎页"云世界"模式在本地部署时直接报错**
   - 用户首次打开看到的默认选项是"云世界"，输入手机号后 `Failed to fetch`
   - 本地测试应默认选中"本地世界"，或云世界不可用时自动降级/给出明确提示

2. **CORS 限制过窄**
   - 默认只允许 `localhost:5180`，用户通过 `127.0.0.1:5180` 访问时请求被拦截
   - 本地开发环境应允许所有 loopback origin

3. **管理后台页面加载状态无统一封装**
   - 几乎每个页面都重复写 `{query.isLoading ? <LoadingBlock/> : null}` / `{query.isError ? <ErrorBlock/> : null}`

4. **桌面端 Shell 过于臃肿**
   - `desktop-shell.tsx` 同时处理窗口控制、标题栏、导航、锁定、快捷键、收藏同步，建议拆分为独立组件

---

## 六、优化建议（按优先级排序）

### P0 — 安全与稳定性

1. **给 `SystemController` 所有端点加 `@UseGuards(AdminGuard)`**（或至少要求某种认证）
2. **`GET /api/system/provider` 返回脱敏后的 API Key**（如 `sk-...xxxx`）而非明文
3. **从 `GET /api/system/status` 移除 `database.path` 绝对路径**
4. **给 `DocumentExtractionService` 加 URL 白名单 + 私网拦截**（复用 `ai-orchestrator` 的 `isPrivateHostname` 逻辑）
5. **给外部命令调用加文件扩展名白名单**（仅允许 `pdf`/`docx`/`txt` 等）
6. **前端 XSS 消毒**：`official-article-viewer` 和 `desktop-notes-workspace` 引入 DOMPurify
7. **AdminGuard 改用 `crypto.timingSafeEqual`** + 增加速率限制
8. **为核心表补齐索引**：`messages.conversationId`、`group_messages.groupId`、`moment_posts.authorId`、`friendships.ownerId+characterId`、`group_members.groupId+memberId`

### P1 — 架构解耦

9. **创建 `AnalyticsModule`**，停止直接路径引用跨模块 Entity
10. **所有跨模块 Entity 引用改为 `imports` 对应模块**
11. **`AdminGuard` 由 `AdminModule` 统一导出**，停止重复注册
12. **拆分 `AiOrchestratorService`**：按模态拆分为 `TextInferenceService`、`SpeechService`、`ImageGenerationService`、`UsageLedgerService`
13. **拆分 `ChatService`**：将群聊、附件、收藏、提醒拆为独立 Service
14. **拆分 `SchedulerService`**：每个 Cron Job 拆为独立的 `SchedulerJob` 类，通过注册表统一调度
15. **抽象 `JobQueueService` 基类**：统一 `GroupReplyTaskService` 与 `ReplyArtifactJobService` 的调度逻辑
16. **解除服务级三角循环**：`ChatService` ↔ `ReplyArtifactJobService` ↔ `ChatGateway`

### P2 — 前后端契约

17. **后端主 API import `@yinjie/contracts`**，删除 `chat.types.ts` 等重复类型文件
18. **按业务域拆分 `client.ts`**：`client/chat.ts`、`client/games.ts`、`client/moments.ts` 等
19. **引入 Zod / Valibot 做运行时校验**，替代纯 TypeScript interface
20. **统一错误类型**：创建 `ApiError` 类，暴露 HTTP status code、错误码、可重试标志

### P3 — 前端工程化

21. **提取通用颜色到 CSS 变量/设计 Token**，逐步替换 1000 处硬编码颜色
22. **建立 `lib/api-hooks.ts` 统一封装高频 API 调用**（如会话列表、朋友圈、Feed）
23. **拆分巨型页面**：`wechat-sync-page`、`reply-logic-page`、`token-usage-page`、`chat-list-page`、`moments-page`
24. **提取共享 Hook**：`useChatRouteEffects`、`useDesktopLayout` 的通用模式
25. **路由状态管理收敛**：从 20+ 个独立 hash 解析文件按业务域统一管理
26. **合并 `chat-records-api.ts` 与 `admin-api.ts`** 的重复认证逻辑
27. **清理废弃代码**：删除 `users-page.tsx`，修复 `setup-page.tsx`

### P4 — 数据库

28. **引入 TypeORM 迁移文件**，关闭 `synchronize: true`
29. **统一时间戳命名**：全部改为 `createdAt`/`updatedAt`
30. **为 `CharacterEntity` 添加 `createdAt`/`updatedAt`**
31. **评估引入软删除**：核心内容表（`Message`、`MomentPost`、`FeedPost`）考虑添加 `@DeleteDateColumn`

---

## 七、总体评价

| 维度 | 评分 | 说明 |
|------|------|------|
| **产品功能完整性** | ⭐⭐⭐⭐⭐ | 功能矩阵极其庞大，AI 社交场景覆盖全面 |
| **用户体验** | ⭐⭐⭐⭐ | 微信式交互成熟，但本地部署入口体验有瑕疵 |
| **代码架构** | ⭐⭐ | 模块边界模糊，循环依赖严重，上帝类泛滥 |
| **安全性** | ⭐⭐ | 存在未鉴权接口泄露密钥、SSRF、XSS 等高危漏洞 |
| **数据库设计** | ⭐⭐ | 零索引、零外键、无迁移、时间戳混乱 |
| **前端工程化** | ⭐⭐ | 硬编码样式泛滥、巨型页面、i18n 形同虚设 |
| **可维护性** | ⭐⭐ | 技术债较重，但随着业务稳定，值得投入重构 |

**核心判断**：这是一个**功能极强但架构债较重**的项目。当前阶段建议优先堵住安全漏洞和补齐数据库索引，然后逐步拆分上帝类、统一前后端契约。产品本身的创意和功能深度在同类项目中非常有竞争力。
