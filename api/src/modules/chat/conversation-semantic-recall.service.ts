import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Repository } from 'typeorm';
import type { ChatMessage } from '../ai/ai.types';
import { sanitizeAiText } from '../ai/ai-text-sanitizer';
import { resolveAttachmentSemanticText } from './attachment-semantic-text';
import type { MessageAttachment } from './chat.types';
import { MessageEntity } from './message.entity';

const GEMINI_EMBEDDING_URL =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:embedContent';
const GEMINI_EMBEDDING_MODEL = 'models/gemini-embedding-2';
const MAX_RECALL_MESSAGES = 80;
const MAX_RECALL_CANDIDATES = 12;
const MAX_RECALL_RESULTS = 3;
const RECENT_MESSAGE_EXCLUSION = 8;
const MIN_RECALL_SIMILARITY = 0.58;
const EMBEDDING_CACHE_LIMIT = 256;
const EMBEDDING_TIMEOUT_MS = 12_000;

type SemanticRecallSnippet = {
  id: string;
  createdAt: Date;
  text: string;
  embeddingText: string;
};

type CachedEmbedding = {
  vector: number[];
  lastUsedAt: number;
};

@Injectable()
export class ConversationSemanticRecallService {
  private readonly logger = new Logger(ConversationSemanticRecallService.name);
  private readonly embeddingCache = new Map<string, CachedEmbedding>();
  private lastMissingApiKeyLogAt = 0;

  constructor(
    private readonly config: ConfigService,
    @InjectRepository(MessageEntity)
    private readonly messageRepo: Repository<MessageEntity>,
  ) {}

  async buildPromptSection(input: {
    conversationId: string;
    conversationTitle: string;
    queryMessages: string[];
    recentHistory: ChatMessage[];
    visibleCutoff?: Date;
    speakerScope?: 'user_only' | 'user_and_character';
  }): Promise<string | null> {
    const apiKey = this.resolveApiKey();
    if (!apiKey) {
      this.logMissingApiKeyOnce();
      return null;
    }

    const normalizedQuery = input.queryMessages
      .map((message) => sanitizeAiText(message).trim())
      .filter(Boolean)
      .join('\n');
    if (normalizedQuery.length < 8) {
      return null;
    }

    const candidates = await this.loadCandidateSnippets({
      conversationId: input.conversationId,
      conversationTitle: input.conversationTitle,
      visibleCutoff: input.visibleCutoff,
      recentHistory: input.recentHistory,
      speakerScope: input.speakerScope ?? 'user_only',
    });
    if (candidates.length < 2) {
      return null;
    }

    try {
      const queryVector = await this.embedText(
        buildEmbeddingQueryText(normalizedQuery),
        apiKey,
      );
      const scored = await Promise.all(
        candidates.map(async (candidate) => ({
          candidate,
          score: cosineSimilarity(
            queryVector,
            await this.embedText(candidate.embeddingText, apiKey),
          ),
        })),
      );
      const relevant = scored
        .filter((item) => item.score >= MIN_RECALL_SIMILARITY)
        .sort((left, right) => right.score - left.score)
        .slice(0, MAX_RECALL_RESULTS);

      if (!relevant.length) {
        return null;
      }

      return [
        '<semantic_recall>',
        '以下是从更早的聊天里语义召回到的相关片段，它们不在最近窗口里，但可能解释这轮话里的暗线、前情或没聊完的话题。',
        '只在确实相关时自然吸收，不要逐条复述，不要暴露这是检索结果，也不要为了“证明记得”而生硬引用。',
        ...relevant.map(({ candidate, score }, index) =>
          formatSemanticRecallBullet({
            index,
            score,
            createdAt: candidate.createdAt,
            text: candidate.text,
          }),
        ),
        '</semantic_recall>',
      ].join('\n');
    } catch (error) {
      this.logger.warn('semantic recall skipped after embedding failure', {
        conversationId: input.conversationId,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }

  private resolveApiKey() {
    return (
      this.config.get<string>('GEMINI_API_KEY')?.trim() ||
      this.config.get<string>('GOOGLE_API_KEY')?.trim() ||
      ''
    );
  }

  private logMissingApiKeyOnce() {
    const now = Date.now();
    if (now - this.lastMissingApiKeyLogAt < 5 * 60 * 1000) {
      return;
    }

    this.lastMissingApiKeyLogAt = now;
    this.logger.debug(
      'semantic recall disabled because GEMINI_API_KEY / GOOGLE_API_KEY is not configured',
    );
  }

  private async loadCandidateSnippets(input: {
    conversationId: string;
    conversationTitle: string;
    recentHistory: ChatMessage[];
    visibleCutoff?: Date;
    speakerScope: 'user_only' | 'user_and_character';
  }): Promise<SemanticRecallSnippet[]> {
    const messages = (
      await this.messageRepo.find({
        where: {
          conversationId: input.conversationId,
          ...(input.visibleCutoff
            ? { createdAt: MoreThan(input.visibleCutoff) }
            : {}),
        },
        order: { createdAt: 'DESC', id: 'DESC' },
        take: MAX_RECALL_MESSAGES,
      })
    ).reverse();
    const messagesWithoutRecent = messages.slice(
      0,
      Math.max(0, messages.length - RECENT_MESSAGE_EXCLUSION),
    );
    if (!messagesWithoutRecent.length) {
      return [];
    }

    const recentHistoryTexts = new Set(
      input.recentHistory
        .map((message) => sanitizeAiText(message.content).trim())
        .filter(Boolean),
    );
    const snippets: SemanticRecallSnippet[] = [];
    for (
      let index = 0;
      index < messagesWithoutRecent.length &&
      snippets.length < MAX_RECALL_CANDIDATES;
      index += 1
    ) {
      const message = messagesWithoutRecent[index];
      if (
        message.senderType === 'system' ||
        (input.speakerScope === 'user_only' && message.senderType !== 'user')
      ) {
        continue;
      }

      const lines = [this.formatEntityLine(message, input.conversationTitle)];
      let nextIndex = index + 1;
      while (nextIndex < messagesWithoutRecent.length && lines.length < 3) {
        const next = messagesWithoutRecent[nextIndex];
        if (next.senderType === 'system') {
          nextIndex += 1;
          continue;
        }

        lines.push(this.formatEntityLine(next, input.conversationTitle));
        if (next.senderType === 'user') {
          break;
        }
        nextIndex += 1;
      }

      const text = lines
        .map((line) => line.trim())
        .filter(Boolean)
        .join('\n');
      if (!isUsefulRecallSnippet(text)) {
        index = Math.max(index, nextIndex - 1);
        continue;
      }

      if (
        Array.from(recentHistoryTexts).some(
          (recentText) =>
            recentText.includes(text) || text.includes(recentText),
        )
      ) {
        index = Math.max(index, nextIndex - 1);
        continue;
      }

      snippets.push({
        id: message.id,
        createdAt: message.createdAt ?? new Date(),
        text,
        embeddingText: buildEmbeddingDocumentText(
          input.conversationTitle,
          text,
        ),
      });
      index = Math.max(index, nextIndex - 1);
    }

    return snippets;
  }

  private formatEntityLine(message: MessageEntity, conversationTitle: string) {
    const content = this.resolveEntitySemanticText(message);
    const speaker =
      message.senderType === 'user'
        ? '用户'
        : message.senderName?.trim() || conversationTitle || '对方';
    return `${speaker}：${content}`;
  }

  private resolveEntitySemanticText(message: MessageEntity) {
    const normalizedText =
      message.senderType === 'character'
        ? sanitizeAiText(message.text).trim()
        : message.text.trim();
    if (normalizedText) {
      return normalizedText;
    }

    const attachment = this.parseAttachment(message);
    return (
      resolveAttachmentSemanticText(attachment, {
        maxChars: 160,
      }) || '附件消息'
    );
  }

  private parseAttachment(
    entity: Pick<MessageEntity, 'attachmentKind' | 'attachmentPayload'>,
  ): MessageAttachment | undefined {
    if (!entity.attachmentKind || !entity.attachmentPayload) {
      return undefined;
    }

    try {
      const parsed = JSON.parse(entity.attachmentPayload) as MessageAttachment;
      return parsed.kind === entity.attachmentKind ? parsed : undefined;
    } catch {
      return undefined;
    }
  }

  async embedText(text: string, apiKey?: string) {
    const resolvedKey = apiKey ?? this.resolveApiKey();
    if (!resolvedKey) {
      throw new Error('No Gemini API key configured');
    }
    const cacheKey = createHash('sha1').update(text).digest('hex');
    const cached = this.embeddingCache.get(cacheKey);
    if (cached) {
      cached.lastUsedAt = Date.now();
      return cached.vector;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), EMBEDDING_TIMEOUT_MS);
    try {
      const response = await fetch(GEMINI_EMBEDDING_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': resolvedKey,
        },
        body: JSON.stringify({
          model: GEMINI_EMBEDDING_MODEL,
          content: {
            parts: [{ text }],
          },
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`Gemini embeddings responded with ${response.status}`);
      }

      const payload = (await response.json()) as {
        embedding?: { values?: number[] };
      };
      const values = payload.embedding?.values;
      if (!Array.isArray(values) || values.length === 0) {
        throw new Error('Gemini embeddings returned no vector values');
      }

      this.embeddingCache.set(cacheKey, {
        vector: values,
        lastUsedAt: Date.now(),
      });
      this.trimEmbeddingCache();
      return values;
    } finally {
      clearTimeout(timeout);
    }
  }

  private trimEmbeddingCache() {
    if (this.embeddingCache.size <= EMBEDDING_CACHE_LIMIT) {
      return;
    }

    const entries = [...this.embeddingCache.entries()].sort(
      (left, right) => left[1].lastUsedAt - right[1].lastUsedAt,
    );
    const overflow = entries.length - EMBEDDING_CACHE_LIMIT;
    for (let index = 0; index < overflow; index += 1) {
      const key = entries[index]?.[0];
      if (key) {
        this.embeddingCache.delete(key);
      }
    }
  }
}

function buildEmbeddingQueryText(content: string) {
  return `task: search result | query: ${content}`;
}

function buildEmbeddingDocumentText(title: string, content: string) {
  return `title: ${title.trim() || 'none'} | text: ${content}`;
}

export function cosineSimilarity(left: number[], right: number[]) {
  if (!left.length || left.length !== right.length) {
    return -1;
  }

  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index];
    leftNorm += left[index] * left[index];
    rightNorm += right[index] * right[index];
  }

  if (leftNorm === 0 || rightNorm === 0) {
    return -1;
  }

  return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
}

function isUsefulRecallSnippet(text: string) {
  const normalized = sanitizeAiText(text).replace(/\s+/g, ' ').trim();
  if (normalized.length < 18) {
    return false;
  }

  if (
    /^(用户|对方|你|ta)：?[嗯哦啊哈好行收到在的啦～,\s。！？!?-]+$/iu.test(
      normalized,
    )
  ) {
    return false;
  }

  return true;
}

function formatSemanticRecallBullet(input: {
  index: number;
  score: number;
  createdAt: Date;
  text: string;
}) {
  const scoreText = input.score.toFixed(2);
  const dateText = new Date(input.createdAt).toISOString().slice(0, 10);
  return `${input.index + 1}. [相关度 ${scoreText} | ${dateText}]\n${input.text}`;
}
