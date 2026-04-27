import type { ChatMessage } from './ai.types';
import { sanitizeAiText } from './ai-text-sanitizer';

const GENERIC_CJK_TERMS = new Set([
  '今天',
  '刚刚',
  '现在',
  '那个',
  '这个',
  '一下',
  '一点',
  '真的',
  '就是',
  '还是',
  '然后',
  '我们',
  '你们',
  '事情',
  '问题',
  '感觉',
  '消息',
  '时候',
  '最近',
  '之前',
  '后面',
  '这里',
  '那里',
]);

const GENERIC_LATIN_TERMS = new Set([
  'this',
  'that',
  'with',
  'from',
  'have',
  'just',
  'then',
  'really',
  'about',
  'your',
  'you',
  'me',
  'and',
  'the',
]);

const EMOTIONAL_CUE_PATTERN =
  /烦|累|崩|难受|委屈|焦虑|失眠|撑不住|想哭|压得慌|心慌|难熬|低落|没劲|好怕|糟透|压抑/u;
const COMMITMENT_PATTERN =
  /我帮你|我去看|我去问|我去查|回头|稍后|晚点|一会|待会|下次|之后发你|我再想想|我补给你/u;
const MULTI_QUESTION_PATTERN =
  /[?？].*[?？]|怎么.*怎么|要不要.*还是|能不能.*要不要/u;

type RelevantMemoryRecord = {
  summary: string;
  distance: number;
  score: number;
};

function normalizeText(value: string) {
  return value
    .toLowerCase()
    .replace(/\[\[[^\]]+\]\]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractSemanticTerms(input: string) {
  const normalized = normalizeText(input);
  if (!normalized) {
    return [];
  }

  const terms = new Set<string>();
  const latinMatches = normalized.match(/[a-z0-9]{2,}/g) ?? [];
  latinMatches.forEach((term) => {
    if (!GENERIC_LATIN_TERMS.has(term)) {
      terms.add(term);
    }
  });

  const cjkMatches = normalized.match(/[\u4e00-\u9fff]{2,16}/g) ?? [];
  cjkMatches.forEach((segment) => {
    if (!GENERIC_CJK_TERMS.has(segment)) {
      terms.add(segment);
    }
    for (let index = 0; index < segment.length - 1; index += 1) {
      const bigram = segment.slice(index, index + 2);
      if (!GENERIC_CJK_TERMS.has(bigram)) {
        terms.add(bigram);
      }
    }
  });

  return [...terms].slice(0, 24);
}

function truncateForPrompt(text: string, maxChars = 110) {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) {
    return trimmed;
  }

  return `${trimmed.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

function resolveReplyCue(input: { userMessage: string; lastChatAt?: Date }) {
  const message = input.userMessage.trim();
  if (!message) {
    return [] as string[];
  }

  const cues: string[] = [];
  if (message.length <= 12 && !/[?？吗么呢呀啊]/u.test(message)) {
    cues.push('这是个短 ping，先自然接住，不要突然展开成长文。');
  }
  if (EMOTIONAL_CUE_PATTERN.test(message)) {
    cues.push('用户情绪在前，先接情绪和状态，再决定要不要给建议。');
  }
  if (MULTI_QUESTION_PATTERN.test(message)) {
    cues.push('这轮问题不止一个，优先回应最核心的一点，别机械逐条作答。');
  }
  if (input.lastChatAt) {
    const gapHours = Math.floor(
      (Date.now() - input.lastChatAt.getTime()) / (1000 * 60 * 60),
    );
    if (gapHours >= 72) {
      cues.push('隔了一段时间才续上，先轻轻续接关系，再进入正题。');
    }
  }

  return cues.slice(0, 2);
}

function resolvePendingThread(conversationHistory: ChatMessage[]) {
  const recentAssistantMessages = [...conversationHistory]
    .reverse()
    .filter((message) => message.role === 'assistant')
    .slice(0, 6);

  for (const message of recentAssistantMessages) {
    const text = sanitizeAiText(message.content).trim();
    if (!text || !COMMITMENT_PATTERN.test(text)) {
      continue;
    }

    return truncateForPrompt(text, 90);
  }

  return '';
}

export function retrieveRelevantConversationMemories(input: {
  conversationHistory: ChatMessage[];
  userMessage: string;
  limit?: number;
}) {
  const queryTerms = extractSemanticTerms(input.userMessage);
  if (!queryTerms.length) {
    return [] satisfies RelevantMemoryRecord[];
  }

  const limit = Math.max(1, Math.min(input.limit ?? 3, 5));
  const candidates = input.conversationHistory
    .map((message) => ({
      message,
      text: sanitizeAiText(message.content).trim(),
    }))
    .filter(
      (candidate) =>
        candidate.message.role !== 'system' &&
        candidate.text.length >= 6 &&
        candidate.text !== sanitizeAiText(input.userMessage).trim(),
    )
    .slice(-28);

  const scored = candidates
    .map((candidate, candidateIndex) => {
      const candidateTerms = extractSemanticTerms(candidate.text);
      const overlap = queryTerms.filter((term) =>
        candidateTerms.some(
          (candidateTerm) =>
            candidateTerm.includes(term) || term.includes(candidateTerm),
        ),
      );
      if (!overlap.length) {
        return null;
      }

      const distance = candidates.length - candidateIndex;
      const recencyBoost = Math.max(0, 6 - Math.min(distance, 6));
      const speakerBoost = candidate.message.role === 'user' ? 1.2 : 0.6;
      return {
        summary: truncateForPrompt(candidate.text),
        distance,
        score: overlap.length * 4 + recencyBoost + speakerBoost,
      } satisfies RelevantMemoryRecord;
    })
    .filter(
      (candidate): candidate is RelevantMemoryRecord => candidate !== null,
    )
    .sort((left, right) => right.score - left.score);

  const unique: RelevantMemoryRecord[] = [];
  const seenSummaries = new Set<string>();
  for (const candidate of scored) {
    if (seenSummaries.has(candidate.summary)) {
      continue;
    }
    seenSummaries.add(candidate.summary);
    unique.push(candidate);
    if (unique.length >= limit) {
      break;
    }
  }

  return unique;
}

export function stripTrailingDuplicateUserTurn(input: {
  conversationHistory: ChatMessage[];
  userMessage: string;
}) {
  if (!input.conversationHistory.length) {
    return input.conversationHistory;
  }

  const lastMessage =
    input.conversationHistory[input.conversationHistory.length - 1];
  if (!lastMessage || lastMessage.role !== 'user') {
    return input.conversationHistory;
  }

  const normalizedLastMessage = lastMessage.content.trim();
  const normalizedUserMessage = input.userMessage.trim();
  if (
    !normalizedLastMessage ||
    !normalizedUserMessage ||
    normalizedLastMessage !== normalizedUserMessage
  ) {
    return input.conversationHistory;
  }

  return input.conversationHistory.slice(0, -1);
}

export function buildDynamicChatContextSection(input: {
  conversationHistory: ChatMessage[];
  userMessage: string;
  lastChatAt?: Date;
}) {
  const relevantMemories = retrieveRelevantConversationMemories({
    conversationHistory: input.conversationHistory,
    userMessage: input.userMessage,
  });
  const pendingThread = resolvePendingThread(input.conversationHistory);
  const replyCues = resolveReplyCue({
    userMessage: input.userMessage,
    lastChatAt: input.lastChatAt,
  });

  if (!relevantMemories.length && !pendingThread && !replyCues.length) {
    return '';
  }

  const lines = ['<dynamic_chat_context>'];
  if (relevantMemories.length) {
    lines.push('【此刻最相关的旧话题】');
    relevantMemories.forEach((memory) => {
      const ageLabel =
        memory.distance <= 2
          ? '刚刚聊过'
          : memory.distance <= 6
            ? '前几轮提过'
            : '更早前聊过';
      lines.push(`- ${ageLabel}：${memory.summary}`);
    });
  }
  if (pendingThread) {
    lines.push('【还没完全接住的线头】');
    lines.push(`- 你之前留过一句：${pendingThread}`);
  }
  if (replyCues.length) {
    lines.push('【这一轮回复提醒】');
    replyCues.forEach((cue) => lines.push(`- ${cue}`));
  }
  lines.push('- 如果提到旧事，要像自然想起来，不要像在念聊天档案。');
  lines.push('</dynamic_chat_context>');
  return lines.join('\n');
}
