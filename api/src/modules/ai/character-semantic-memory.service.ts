import { Injectable, Logger } from '@nestjs/common';
import { CharacterEntity } from '../characters/character.entity';
import { ConversationSemanticRecallService, cosineSimilarity } from '../chat/conversation-semantic-recall.service';

/**
 * Character Semantic Memory Service
 *
 * 角色级长期语义记忆库。将角色的跨对话记忆（印象、话题、事件、秘密等）
 * 编码为向量，支持基于语义的 Top-K 检索。
 *
 * 🔒 NPC 记忆隔离原则（核心架构约束）：
 * - 每个 NPC 的记忆缓存严格按 characterId 隔离
 * - NPC A 在任何路径下都无法检索到 NPC B 的对话记忆、朋友圈回复或语义记忆
 * - 群聊场景不注入任何角色的长期语义记忆（isGroupChat 为 true 时跳过）
 * - 缓存 key 为 character.id，不存在共享或冲突可能
 *
 * 设计：
 * - 持久化：只存文本+元数据（不含向量），存于 character.profile.semanticMemoryTexts
 * - 运行时：加载文本后异步计算 embedding，存入内存缓存
 * - 自动遗忘：按重要性+时间衰减，最多保留 200 条/角色
 *
 * 集成点：
 * - chat.service.ts: 每轮对话后将关键信息编码入库
 * - ai-orchestrator.service.ts: buildSystemPrompt 时检索相关记忆注入
 */

export interface SemanticMemoryItem {
  id: string;
  text: string;
  category: MemoryCategory;
  timestamp: string; // ISO
  importance: number; // 0-1
  sourceConversationId?: string;
}

export type MemoryCategory =
  | 'dialogue'      // 对话片段
  | 'impression'    // 对用户的印象
  | 'topic'         // 话题/兴趣
  | 'event'         // 事件/经历
  | 'emotion'       // 情绪标记
  | 'secret'        // 秘密/隐私
  | 'goal'          // 目标/愿望
  | 'proactive';    // 主动触发上下文

export interface SemanticSearchOptions {
  category?: MemoryCategory | MemoryCategory[];
  minImportance?: number;
  maxAgeDays?: number;
  minScore?: number;
  topK?: number;
}

interface CachedMemory {
  item: SemanticMemoryItem;
  embedding: number[];
  decay: number; // 遗忘衰减系数
}

const MAX_MEMORIES_PER_CHARACTER = 200;

@Injectable()
export class CharacterSemanticMemoryService {
  private readonly logger = new Logger(CharacterSemanticMemoryService.name);
  private readonly cache = new Map<string, CachedMemory[]>();

  constructor(private readonly semanticRecall: ConversationSemanticRecallService) {}

  /**
   * 加载角色的语义记忆（从 profile 到内存缓存）
   */
  async load(character: CharacterEntity): Promise<void> {
    const raw = (character.profile as any)?.semanticMemoryTexts;
    if (!Array.isArray(raw) || raw.length === 0) {
      this.cache.set(character.id, []);
      return;
    }

    // 批量计算 embedding
    const items: SemanticMemoryItem[] = raw.slice(0, MAX_MEMORIES_PER_CHARACTER);
    const embeddings: (number[] | null)[] = [];

    // 串行计算避免 rate limit（角色记忆通常 < 50 条，可以接受）
    for (const item of items) {
      try {
        const vector = await this.semanticRecall.embedText(item.text);
        embeddings.push(vector);
      } catch {
        embeddings.push(null);
      }
    }

    const cached: CachedMemory[] = [];
    for (let i = 0; i < items.length; i++) {
      if (embeddings[i]) {
        cached.push({
          item: items[i],
          embedding: embeddings[i]!,
          decay: this.calculateDecay(items[i]),
        });
      }
    }

    this.cache.set(character.id, cached);
    this.logger.debug(`角色 ${character.name} 加载 ${cached.length} 条语义记忆`);
  }

  /**
   * 添加一条记忆
   */
  async addMemory(
    characterId: string,
    text: string,
    category: MemoryCategory,
    options: {
      importance?: number;
      sourceConversationId?: string;
    } = {},
  ): Promise<SemanticMemoryItem | null> {
    let embedding: number[] | null = null;
    try {
      embedding = await this.semanticRecall.embedText(text);
    } catch (error) {
      this.logger.warn(`记忆 embedding 失败: ${text.slice(0, 40)}...`, error);
    }

    const item: SemanticMemoryItem = {
      id: `${characterId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      text,
      category,
      timestamp: new Date().toISOString(),
      importance: options.importance ?? 0.5,
      sourceConversationId: options.sourceConversationId,
    };

    const list = this.cache.get(characterId) ?? [];
    list.push({
      item,
      embedding: embedding ?? [],
      decay: 1.0,
    });
    this.cache.set(characterId, list);

    // 自动遗忘
    this.autoPrune(characterId);

    return item;
  }

  /**
   * 语义检索
   */
  async search(
    characterId: string,
    queryText: string,
    options: SemanticSearchOptions = {},
  ): Promise<Array<{ item: SemanticMemoryItem; score: number }>> {
    let queryVector: number[];
    try {
      queryVector = await this.semanticRecall.embedText(queryText);
    } catch {
      return [];
    }
    return this.searchByVector(characterId, queryVector, options);
  }

  /**
   * 基于向量检索
   */
  searchByVector(
    characterId: string,
    queryVector: number[],
    options: SemanticSearchOptions = {},
  ): Array<{ item: SemanticMemoryItem; score: number }> {
    const {
      category,
      minImportance = 0,
      maxAgeDays,
      minScore = 0.55,
      topK = 5,
    } = options;

    const now = Date.now();
    const list = this.cache.get(characterId) ?? [];

    const filtered = list.filter((m) => {
      if (m.item.importance < minImportance) return false;
      if (maxAgeDays !== undefined) {
        const ageMs = now - new Date(m.item.timestamp).getTime();
        if (ageMs > maxAgeDays * 86400000) return false;
      }
      if (category !== undefined) {
        const cats = Array.isArray(category) ? category : [category];
        if (!cats.includes(m.item.category)) return false;
      }
      return true;
    });

    const scored = filtered
      .map((m) => ({
        item: m.item,
        score: m.embedding.length > 0 ? cosineSimilarity(queryVector, m.embedding) * m.decay : 0,
      }))
      .filter((s) => s.score >= minScore)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);

    return scored;
  }

  /**
   * 获取可持久化的数据（保存到 profile.semanticMemoryTexts）
   */
  getSerializable(characterId: string): SemanticMemoryItem[] {
    const list = this.cache.get(characterId) ?? [];
    return list.map((m) => m.item);
  }

  /**
   * 应用时间衰减（每天调用一次）
   */
  applyDecay(characterId: string, rate: number = 0.05): void {
    const list = this.cache.get(characterId);
    if (!list) return;

    for (const m of list) {
      const resistance = 0.3 + m.item.importance * 0.7;
      m.decay = Math.max(0.1, m.decay - rate * (1 - resistance));
    }

    const pruned = list.filter((m) => m.decay > 0.15);
    if (pruned.length < list.length) {
      this.cache.set(characterId, pruned);
    }
  }

  /**
   * 构建 prompt section（用于注入到 system prompt）
   */
  async buildPromptSection(
    characterId: string,
    queryText: string,
    options: SemanticSearchOptions & { sectionTitle?: string } = {},
  ): Promise<string | null> {
    const results = await this.search(characterId, queryText, {
      topK: 5,
      minScore: 0.5,
      ...options,
    });

    if (!results.length) return null;

    const title = options.sectionTitle ?? '你记得的相关往事';
    const lines = results.map((r, i) => {
      const date = new Date(r.item.timestamp).toISOString().slice(0, 10);
      const catLabel = categoryLabel(r.item.category);
      return `${i + 1}. [${catLabel} | ${date} | 相关度 ${(r.score * 100).toFixed(0)}%]\n${r.item.text}`;
    });

    return [
      `<character_memory>`,
      `【${title}】`,
      `以下是从你的长期记忆中检索到的、与当前情境最相关的片段。`,
      `只在确实相关时自然吸收，不要逐条复述，不要暴露这是检索结果。`,
      ...lines,
      `</character_memory>`,
    ].join('\n\n');
  }

  /**
   * 快速添加一轮对话的关键记忆（用于 chat.service.ts 集成）
   */
  async addConversationTurnMemory(
    characterId: string,
    input: {
      userMessage: string;
      assistantReply: string;
      turnSemantics?: any;
      conversationId?: string;
    },
  ): Promise<void> {
    const items: Array<{ text: string; category: MemoryCategory; importance: number }> = [];

    // 用户消息中的印象线索
    if (input.userMessage.length > 10) {
      items.push({
        text: `用户说：${input.userMessage.slice(0, 200)}`,
        category: 'dialogue',
        importance: 0.4,
      });
    }

    // 如果用户分享了情绪/感受，提升为印象
    const emotionalSignals = /(开心|难过|累|烦|焦虑|期待|失望|生气|感动|紧张|放松)/;
    if (emotionalSignals.test(input.userMessage)) {
      items.push({
        text: `用户在这轮对话中表达了情绪：${input.userMessage.slice(0, 120)}`,
        category: 'emotion',
        importance: 0.6,
      });
    }

    // 秘密/隐私线索
    const secretSignals = /(秘密|隐私|没告诉|只跟你|别告诉别人|不能说)/;
    if (secretSignals.test(input.userMessage)) {
      items.push({
        text: `用户分享了一个不愿公开的线索：${input.userMessage.slice(0, 120)}`,
        category: 'secret',
        importance: 0.75,
      });
    }

    // 目标/愿望线索
    const goalSignals = /(想|希望|打算|计划|梦想|目标)/;
    if (goalSignals.test(input.userMessage) && input.userMessage.length > 15) {
      items.push({
        text: `用户提到了一个愿望或计划：${input.userMessage.slice(0, 150)}`,
        category: 'goal',
        importance: 0.6,
      });
    }

    // NPC 自己的回复也要记住（形成完整的对话上下文）
    if (input.assistantReply.length > 5) {
      items.push({
        text: `你回复说：${input.assistantReply.slice(0, 200)}`,
        category: 'dialogue',
        importance: 0.3,
      });
    }

    for (const item of items) {
      await this.addMemory(characterId, item.text, item.category, {
        importance: item.importance,
        sourceConversationId: input.conversationId,
      });
    }
  }

  // ── 内部方法 ──────────────────────────────────────────────

  private calculateDecay(item: SemanticMemoryItem): number {
    const ageDays =
      (Date.now() - new Date(item.timestamp).getTime()) / 86400000;
    // 30 天内不衰减，超过后逐渐衰减
    if (ageDays <= 30) return 1.0;
    return Math.max(0.3, 1.0 - (ageDays - 30) * 0.01);
  }

  private autoPrune(characterId: string): void {
    const list = this.cache.get(characterId);
    if (!list || list.length <= MAX_MEMORIES_PER_CHARACTER) return;

    const now = Date.now();
    const scored = list.map((m) => {
      const ageDays = (now - new Date(m.item.timestamp).getTime()) / 86400000;
      const recencyBoost = Math.max(0.3, 1 - ageDays / 30);
      const score = m.item.importance * m.decay * recencyBoost;
      return { m, score };
    });

    scored.sort((a, b) => b.score - a.score);
    const keep = scored.slice(0, MAX_MEMORIES_PER_CHARACTER).map((s) => s.m);
    this.cache.set(characterId, keep);
    this.logger.debug(`角色 ${characterId} 记忆自动遗忘: ${list.length} → ${keep.length}`);
  }
}

function categoryLabel(cat: MemoryCategory): string {
  const labels: Record<MemoryCategory, string> = {
    dialogue: '对话',
    impression: '印象',
    topic: '话题',
    event: '事件',
    emotion: '情绪',
    secret: '秘密',
    goal: '目标',
    proactive: '主动',
  };
  return labels[cat] ?? '记忆';
}
