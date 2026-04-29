import { mkdir, writeFile } from 'fs/promises';
import { randomUUID } from 'crypto';
import path from 'path';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { FindOptionsWhere, In, MoreThan, Repository } from 'typeorm';
import { AiOrchestratorService } from '../ai/ai-orchestrator.service';
import { AiSpeechAssetsService } from '../ai/ai-speech-assets.service';
import { ReplyLogicRulesService } from '../ai/reply-logic-rules.service';
import { sanitizeAiText } from '../ai/ai-text-sanitizer';
import {
  AiKeyOverride,
  AiMessagePart,
  ChatBehaviorMode,
  ChatMessage,
  ChatTurnReadinessResult,
  ChatTurnSemantics,
  GenerateReplyResult,
  StructuredReplyBeat,
  StructuredReplyPlan,
} from '../ai/ai.types';
import {
  applyNpcStateDelta,
  buildStructuredReplyHistoryText,
  buildStructuredReplyTimingText,
  buildInitialNpcStateVector,
  extractStructuredReplyBeats,
  normalizeStructuredReplyPlan,
  normalizeNpcStateVector,
} from '../ai/npc-state-vector';
import { WorldOwnerService } from '../auth/world-owner.service';
import { REMINDER_CHARACTER_ID } from '../characters/reminder-character';
import { CharacterEntity } from '../characters/character.entity';
import {
  materializeCharacterRuntimeProfile,
  buildDailyStateFromEntityColumns,
} from '../characters/character-runtime-state';
import { CharactersService } from '../characters/characters.service';
import { EmotionalCouplingService } from '../ai/emotional-coupling.service';
import { SocialLedgerUpdaterService } from '../ai/social-ledger-updater.service';
import { CharacterSemanticMemoryService } from '../ai/character-semantic-memory.service';
import { NarrativeService } from '../narrative/narrative.service';
import { ReminderRuntimeService } from '../reminder-runtime/reminder-runtime.service';
import { ActionRuntimeService } from '../action-runtime/action-runtime.service';
import { CyberAvatarService } from '../cyber-avatar/cyber-avatar.service';
import { SELF_CHARACTER_ID } from '../characters/default-characters';
import { SelfAgentService } from '../self-agent/self-agent.service';
import { FriendshipEntity } from '../social/friendship.entity';
import { ConversationEntity } from './conversation.entity';
import {
  filterUserFacingConversations,
  isNonUserFacingDirectConversationId,
} from './conversation-visibility';
import { GroupEntity } from './group.entity';
import { GroupMemberEntity } from './group-member.entity';
import { GroupMessageEntity } from './group-message.entity';
import { MessageEntity } from './message.entity';
import {
  searchMessages as searchVisibleMessages,
  sliceMessagesAround,
  type MessageSearchQuery,
  type MessageSearchResponse,
} from './message-search.utils';
import { buildVoiceAttachmentSummary } from './voice-attachment-summary';
import {
  ContactCardAttachment,
  Conversation,
  FileAttachment,
  ImageAttachment,
  LocationCardAttachment,
  Message,
  MessageAttachment,
  NoteCardAttachment,
  VoiceAttachment,
} from './chat.types';
import {
  CustomStickersService,
  type CustomStickerRecord,
} from './custom-stickers.service';
import {
  resolvePrimaryChatAttachmentStorageDir,
  resolveReadableChatAttachmentPath,
} from './chat-attachment-storage';
import {
  guessChatAttachmentExtension,
  normalizeChatAttachmentDisplayName,
  resolveChatPublicApiBaseUrl,
  sanitizeChatAttachmentFileName,
} from './chat-attachment-file.utils';
import {
  buildAssistantSpeechInstructions,
  buildTurnReplyGuidance,
  createAssistantReplyModalitiesPlan,
  resolveAssistantReplyText,
  shouldCreateVoiceReplyFromAttachment,
  type AssistantReplyModalitiesPlan,
  type AssistantReplyTargetMessage,
} from './assistant-reply-modalities';
import { ReplyArtifactJobService } from './reply-artifact-job.service';
import { MediaInsightJobService } from './media-insight-job.service';
import { buildDocumentPromptExcerpt } from './document-chunk-selection';
import { resolveGeneratedAttachmentHistoryText } from './assistant-attachment-history';
import { describeAttachmentForDisplay } from './attachment-semantic-text';
import { ConversationSemanticRecallService } from './conversation-semantic-recall.service';
import {
  buildAmbientImagePrompt,
  findKeywordStickerMatch,
  planChatReplyDelivery,
  resolveBuiltinStickerAttachment,
  splitReplyTextsForDelivery,
  type CharacterOrchestrationTraits,
  type ChatOrchestrationContext,
  type ChatReplyDeliveryPlan,
  type DeliveryPauseBeat,
} from './chat-orchestration';

type SendConversationMessageInput =
  | {
      type?: 'text';
      text: string;
      clientMessageId?: string;
    }
  | {
      type: 'sticker';
      text?: string;
      sticker: {
        sourceType?: 'builtin' | 'custom';
        packId?: string;
        stickerId: string;
      };
      clientMessageId?: string;
    }
  | {
      type: 'image';
      text?: string;
      attachment: ImageAttachment;
      clientMessageId?: string;
    }
  | {
      type: 'file';
      text?: string;
      attachment: FileAttachment;
      clientMessageId?: string;
    }
  | {
      type: 'voice';
      text?: string;
      attachment: VoiceAttachment;
      clientMessageId?: string;
    }
  | {
      type: 'contact_card';
      text?: string;
      attachment: ContactCardAttachment;
      clientMessageId?: string;
    }
  | {
      type: 'location_card';
      text?: string;
      attachment: LocationCardAttachment;
      clientMessageId?: string;
    }
  | {
      type: 'note_card';
      text?: string;
      attachment: NoteCardAttachment;
      clientMessageId?: string;
    };

type UploadedAttachmentFile = {
  buffer: Buffer;
  mimetype: string;
  originalname?: string;
  size: number;
};

type DeferredAssistantImageReply = {
  conversationId: string;
  characterId: string;
  characterName: string;
  imagePrompt: string;
};

type SendConversationResult = {
  messages: Message[];
  replyBehavior?: ChatBehaviorMode;
  replyDeliveryPlan?: ChatReplyDeliveryPlan;
  scheduledReplyArtifactJobIds?: string[];
};

type NormalizedConversationInput = {
  type:
    | 'text'
    | 'sticker'
    | 'image'
    | 'file'
    | 'voice'
    | 'contact_card'
    | 'location_card'
    | 'note_card';
  text: string;
  promptText: string;
  aiParts: AiMessagePart[];
  attachment?: MessageAttachment;
};

type SendConversationOptions = {
  skipAssistantReply?: boolean;
};

type DelegatedReplySource =
  | 'self_agent'
  | 'action_runtime'
  | 'reminder_runtime';

type ConversationMessageListQuery = {
  limit?: number;
  aroundMessageId?: string;
  before?: number;
  after?: number;
};

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);
  private conversationHistory: Map<string, ChatMessage[]> = new Map();
  private readonly defaultStrongReminderHours = 3;
  private readonly maxStrongReminderHours = 24;
  private readonly conversationHistoryLimit = 30;
  // Client-message-id deduplication: conversationId + clientMessageId -> messageId
  private readonly clientMessageIdDedupe = new Map<
    string,
    { messageId: string; createdAt: number }
  >();
  private readonly clientMessageIdDedupeTtlMs = 5 * 60 * 1000; // 5 minutes

  constructor(
    private readonly ai: AiOrchestratorService,
    private readonly speechAssets: AiSpeechAssetsService,
    private readonly characters: CharactersService,
    private readonly narrativeService: NarrativeService,
    private readonly worldOwnerService: WorldOwnerService,
    private readonly replyLogicRules: ReplyLogicRulesService,
    private readonly selfAgent: SelfAgentService,
    private readonly actionRuntime: ActionRuntimeService,
    private readonly cyberAvatar: CyberAvatarService,
    private readonly customStickersService: CustomStickersService,
    private readonly reminderRuntime: ReminderRuntimeService,
    @Inject(forwardRef(() => ReplyArtifactJobService))
    private readonly replyArtifactJobs: ReplyArtifactJobService,
    private readonly mediaInsightJobs: MediaInsightJobService,
    private readonly semanticRecall: ConversationSemanticRecallService,
    private readonly emotionalCoupling: EmotionalCouplingService,
    private readonly socialLedgerUpdater: SocialLedgerUpdaterService,
    private readonly characterSemanticMemory: CharacterSemanticMemoryService,
    @InjectRepository(ConversationEntity)
    private convRepo: Repository<ConversationEntity>,
    @InjectRepository(MessageEntity)
    private msgRepo: Repository<MessageEntity>,
    @InjectRepository(GroupEntity)
    private groupRepo: Repository<GroupEntity>,
    @InjectRepository(GroupMemberEntity)
    private groupMemberRepo: Repository<GroupMemberEntity>,
    @InjectRepository(GroupMessageEntity)
    private groupMessageRepo: Repository<GroupMessageEntity>,
    @InjectRepository(FriendshipEntity)
    private friendshipRepo: Repository<FriendshipEntity>,
  ) {}

  async getOrCreateConversation(
    characterId: string,
    conversationId?: string,
  ): Promise<Conversation> {
    const owner = await this.worldOwnerService.getOwnerOrThrow();
    const convId = conversationId ?? `direct_${characterId}`;
    const isNonUserFacingConversation =
      isNonUserFacingDirectConversationId(convId);

    let entity = await this.convRepo.findOneBy({ id: convId });
    if (!entity) {
      const char = await this.characters.findById(characterId);
      entity = this.convRepo.create({
        id: convId,
        ownerId: owner.id,
        type: 'direct',
        title: char?.name ?? characterId,
        participants: [characterId],
        isPinned: false,
        isHidden: isNonUserFacingConversation,
        hiddenAt: isNonUserFacingConversation ? new Date() : null,
        lastActivityAt: new Date(),
      });
      entity = await this.convRepo.save(entity);
      this.conversationHistory.set(convId, []);
    } else {
      entity = await this.normalizeLegacyConversationEntity(entity);
    }

    if (isNonUserFacingConversation && !entity.isHidden) {
      entity = await this.convRepo.save({
        ...entity,
        isHidden: true,
        hiddenAt: entity.hiddenAt ?? new Date(),
      });
    } else if (entity.isHidden) {
      entity = await this.convRepo.save({
        ...entity,
        isHidden: false,
        hiddenAt: null,
      });
    }

    return this.serializeConversation(entity);
  }

  invalidateConversationHistory(conversationId: string) {
    this.conversationHistory.delete(conversationId);
  }

  async getConversation(convId: string): Promise<Conversation | undefined> {
    const entity = await this.convRepo.findOneBy({ id: convId });
    if (!entity) {
      return undefined;
    }

    const normalized = await this.normalizeLegacyConversationEntity(entity);
    return this.serializeConversation(normalized);
  }

  async getConversations(): Promise<
    (Conversation & { lastMessage?: Message; unreadCount: number })[]
  > {
    const owner = await this.worldOwnerService.getOwnerOrThrow();
    const convs = filterUserFacingConversations(
      await this.convRepo.find({
        where: { ownerId: owner.id, isHidden: false },
      }),
    );

    const result: (Conversation & {
      lastMessage?: Message;
      unreadCount: number;
    })[] = [];
    for (const rawConversation of convs) {
      const conv =
        await this.normalizeLegacyConversationEntity(rawConversation);
      const cutoff = this.getVisibleMessageCutoff(conv);
      const lastMsgEntity = await this.msgRepo.findOne({
        where: this.buildMessageWhere(conv.id, cutoff),
        order: { createdAt: 'DESC' },
      });
      const lastMessage = lastMsgEntity
        ? await this.serializeMessage(lastMsgEntity)
        : undefined;

      const unreadCutoff = this.getUnreadCutoff(conv);
      const unreadCount = await this.msgRepo.count({
        where: this.buildMessageWhere(conv.id, unreadCutoff, {
          senderType: 'character',
        }),
      });

      result.push({
        ...(await this.serializeConversation(conv)),
        lastMessage,
        unreadCount,
      });
    }

    const groupMemberships = await this.groupMemberRepo.find({
      where: {
        memberId: owner.id,
        memberType: 'user',
      },
    });
    const groupIds = [...new Set(groupMemberships.map((item) => item.groupId))];
    const groups = groupIds.length
      ? await this.groupRepo.find({
          where: { id: In(groupIds), isHidden: false },
        })
      : [];

    for (const group of groups) {
      const members = await this.groupMemberRepo.find({
        where: { groupId: group.id },
        order: { joinedAt: 'ASC' },
      });
      const lastGroupMessage = await this.groupMessageRepo.findOne({
        where: group.lastClearedAt
          ? {
              groupId: group.id,
              createdAt: MoreThan(group.lastClearedAt),
            }
          : { groupId: group.id },
        order: { createdAt: 'DESC' },
      });
      const unreadCutoff = this.getGroupUnreadCutoff(group);
      const unreadCount = await this.groupMessageRepo.count({
        where: this.buildGroupMessageWhere(group.id, unreadCutoff, {
          senderType: 'character',
        }),
      });

      result.push({
        ...this.groupToConversation(group, members, lastGroupMessage),
        unreadCount,
      });
    }

    result.sort((left, right) => {
      if (left.isPinned !== right.isPinned) {
        return left.isPinned ? -1 : 1;
      }

      const pinnedDelta =
        this.getSortableTimestamp(right.pinnedAt) -
        this.getSortableTimestamp(left.pinnedAt);
      if (pinnedDelta !== 0) {
        return pinnedDelta;
      }

      return (
        this.getSortableTimestamp(right.lastActivityAt) -
        this.getSortableTimestamp(left.lastActivityAt)
      );
    });

    return result;
  }

  async markConversationRead(convId: string): Promise<void> {
    const entity = await this.requireOwnedConversation(convId);
    await this.convRepo.save({
      ...entity,
      lastReadAt: new Date(),
    });
  }

  async markConversationUnread(convId: string): Promise<Conversation> {
    const entity = await this.requireOwnedConversation(convId);
    const lastCharacterMessage = await this.msgRepo.findOne({
      where: this.buildMessageWhere(
        convId,
        this.getVisibleMessageCutoff(entity),
        {
          senderType: 'character',
        },
      ),
      order: { createdAt: 'DESC' },
    });

    if (!lastCharacterMessage) {
      return this.serializeConversation(entity);
    }

    const previousReadAt = new Date(
      lastCharacterMessage.createdAt.getTime() - 1,
    );
    const lastClearedAt = entity.lastClearedAt
      ? new Date(entity.lastClearedAt)
      : null;
    const nextReadAt =
      lastClearedAt && previousReadAt.getTime() < lastClearedAt.getTime()
        ? lastClearedAt
        : previousReadAt;
    const updated = await this.convRepo.save({
      ...entity,
      lastReadAt: nextReadAt,
    });

    return this.serializeConversation(updated);
  }

  async recallConversationMessage(
    convId: string,
    messageId: string,
  ): Promise<Message> {
    const entity = await this.requireOwnedConversation(convId);
    const owner = await this.worldOwnerService.getOwnerOrThrow();
    const message = await this.msgRepo.findOneBy({
      id: messageId,
      conversationId: convId,
    });

    if (!message) {
      throw new NotFoundException(`Message ${messageId} not found`);
    }

    if (message.senderType !== 'user' || message.senderId !== owner.id) {
      throw new BadRequestException('只能撤回自己发送的消息。');
    }

    const recalled = await this.msgRepo.save({
      ...message,
      senderType: 'system',
      senderId: 'system',
      senderName: 'system',
      type: 'system',
      text: '你撤回了一条消息',
      attachmentKind: null,
      attachmentPayload: null,
    });

    await this.replyArtifactJobs.cancelConversationJobs(
      convId,
      'source_message_recalled',
      message.id,
    );
    await this.mediaInsightJobs.cancelConversationJobs(
      convId,
      'source_message_recalled',
      message.id,
    );
    this.conversationHistory.delete(entity.id);
    return this.serializeMessage(recalled);
  }

  async retractMessage(
    convId: string,
    messageId: string,
  ): Promise<Message | null> {
    const message = await this.msgRepo.findOneBy({
      id: messageId,
      conversationId: convId,
    });

    if (!message) {
      return null;
    }

    const retracted = await this.msgRepo.save({
      ...message,
      retractedAt: new Date(),
    });

    return this.serializeMessage(retracted);
  }

  async deleteConversationMessage(
    convId: string,
    messageId: string,
  ): Promise<{ success: true }> {
    const entity = await this.requireOwnedConversation(convId);
    const message = await this.msgRepo.findOneBy({
      id: messageId,
      conversationId: convId,
    });

    if (!message) {
      throw new NotFoundException(`Message ${messageId} not found`);
    }

    await this.msgRepo.delete({ id: message.id });
    await this.replyArtifactJobs.cancelConversationJobs(
      convId,
      'source_message_deleted',
      message.id,
    );
    await this.mediaInsightJobs.cancelConversationJobs(
      convId,
      'source_message_deleted',
      message.id,
    );
    this.conversationHistory.delete(entity.id);
    await this.syncConversationLastActivity(entity);

    return { success: true };
  }

  async setConversationPinned(
    convId: string,
    pinned: boolean,
  ): Promise<Conversation> {
    const entity = await this.requireOwnedConversation(convId);
    const updated = await this.convRepo.save({
      ...entity,
      isPinned: pinned,
      pinnedAt: pinned ? new Date() : null,
    });

    return this.serializeConversation(updated);
  }

  async setConversationMuted(
    convId: string,
    muted: boolean,
  ): Promise<Conversation> {
    const entity = await this.requireOwnedConversation(convId);
    const updated = await this.convRepo.save({
      ...entity,
      isMuted: muted,
      mutedAt: muted ? new Date() : null,
    });
    return this.serializeConversation(updated);
  }

  async setConversationStrongReminder(
    convId: string,
    enabled: boolean,
    durationHours?: number,
  ): Promise<Conversation> {
    const entity = await this.requireOwnedConversation(convId);
    const nextStrongReminderUntil = enabled
      ? new Date(
          Date.now() +
            this.resolveStrongReminderDurationHours(durationHours) *
              60 *
              60 *
              1000,
        )
      : null;
    const updated = await this.convRepo.save({
      ...entity,
      strongReminderUntil: nextStrongReminderUntil,
    });
    return this.serializeConversation(updated);
  }

  async hideConversation(convId: string): Promise<Conversation> {
    const entity = await this.requireOwnedConversation(convId);
    const updated = await this.convRepo.save({
      ...entity,
      isHidden: true,
      hiddenAt: new Date(),
    });

    return this.serializeConversation(updated);
  }

  async clearConversationHistory(convId: string): Promise<Conversation> {
    const entity = await this.requireOwnedConversation(convId);
    const now = new Date();
    const updated = await this.convRepo.save({
      ...entity,
      lastClearedAt: now,
      lastReadAt: now,
    });

    await this.replyArtifactJobs.cancelConversationJobs(
      convId,
      'conversation_cleared',
    );
    await this.mediaInsightJobs.cancelConversationJobs(
      convId,
      'conversation_cleared',
    );
    this.conversationHistory.set(convId, []);
    return this.serializeConversation(updated);
  }

  async getMessages(
    conversationId: string,
    query: number | ConversationMessageListQuery = {},
  ): Promise<Message[]> {
    const conversation = await this.requireOwnedConversation(conversationId);
    const options: ConversationMessageListQuery =
      typeof query === 'number' ? { limit: query } : query;
    const aroundMessageId = options.aroundMessageId?.trim();

    if (aroundMessageId) {
      const entities =
        await this.listVisibleConversationMessageEntities(conversation);
      const window = sliceMessagesAround(
        entities,
        aroundMessageId,
        options.before,
        options.after,
      );
      if (!window) {
        throw new NotFoundException(`Message ${aroundMessageId} not found`);
      }

      return this.serializeMessages(window);
    }

    const limit = options.limit;
    if (typeof limit === 'number' && Number.isFinite(limit) && limit > 0) {
      const where = this.buildMessageWhere(
        conversationId,
        this.getVisibleMessageCutoff(conversation),
      );
      const entities = (
        await this.msgRepo.find({
          where,
          order: { createdAt: 'DESC', id: 'DESC' },
          take: limit,
        })
      ).reverse();
      return this.serializeMessages(entities);
    }

    return this.serializeMessages(
      await this.listVisibleConversationMessageEntities(conversation),
    );
  }

  async searchConversationMessages(
    conversationId: string,
    query: MessageSearchQuery,
  ): Promise<MessageSearchResponse> {
    const conversation = await this.requireOwnedConversation(conversationId);
    const messages = await this.serializeMessages(
      await this.listVisibleConversationMessageEntities(conversation),
    );

    return searchVisibleMessages(messages, query);
  }

  async getCharacterActivity(charId: string): Promise<string | undefined> {
    const char = await this.characters.findById(charId);
    return char?.currentActivity;
  }

  async saveUploadedAttachment(
    file: UploadedAttachmentFile,
    metadata: { width?: number; height?: number; durationMs?: number },
  ): Promise<ImageAttachment | FileAttachment | VoiceAttachment> {
    const isImage = file.mimetype.startsWith('image/');
    const isVoice = file.mimetype.startsWith('audio/');
    const displayName = normalizeChatAttachmentDisplayName(
      file.originalname,
      isImage ? 'image' : isVoice ? 'voice' : 'file',
      file.mimetype,
    );
    const extension =
      path.extname(displayName) || guessChatAttachmentExtension(file.mimetype);
    const baseName = path.basename(displayName, extension) || 'attachment';
    const storedFileName = `${Date.now()}-${randomUUID().slice(0, 8)}-${sanitizeChatAttachmentFileName(baseName)}${extension}`;
    const storageDir = this.resolveAttachmentStorageDir();
    const normalizedMimeType = file.mimetype || 'application/octet-stream';

    await mkdir(storageDir, { recursive: true });
    await writeFile(path.join(storageDir, storedFileName), file.buffer);

    if (isImage) {
      return {
        kind: 'image',
        url: `${this.resolvePublicApiBaseUrl()}/api/chat/attachments/${storedFileName}`,
        mimeType: normalizedMimeType,
        fileName: displayName,
        size: file.size,
        width: normalizeOptionalDimension(metadata.width),
        height: normalizeOptionalDimension(metadata.height),
      };
    }

    if (isVoice) {
      return {
        kind: 'voice',
        url: `${this.resolvePublicApiBaseUrl()}/api/chat/attachments/${storedFileName}`,
        mimeType: normalizedMimeType,
        fileName: displayName,
        size: file.size,
        durationMs: normalizeOptionalDimension(metadata.durationMs),
      };
    }

    return {
      kind: 'file',
      url: `${this.resolvePublicApiBaseUrl()}/api/chat/attachments/${storedFileName}`,
      mimeType: normalizedMimeType,
      fileName: displayName,
      size: file.size,
    };
  }

  getAttachmentStorageDir(): string {
    return this.resolveAttachmentStorageDir();
  }

  resolveAttachmentFilePath(fileName: string): string {
    return resolveReadableChatAttachmentPath(fileName);
  }

  normalizeAttachmentFileName(fileName: string): string {
    const normalized = path.basename(fileName).trim();
    if (!normalized) {
      throw new NotFoundException('Attachment not found');
    }

    return normalized;
  }

  async saveProactiveMessage(
    conversationId: string,
    characterId: string,
    characterName: string,
    text: string,
  ): Promise<Message> {
    const entity = await this.requireOwnedConversation(conversationId);

    const messageEntity = this.msgRepo.create({
      id: `msg_${Date.now()}_proactive`,
      conversationId,
      senderType: 'character',
      senderId: characterId,
      senderName: characterName,
      type: 'proactive',
      text,
    });

    await this.msgRepo.save(messageEntity);
    await this.touchConversationActivity(
      entity,
      messageEntity.createdAt ?? new Date(),
    );

    const history = await this.ensureConversationHistory(entity);
    history.push({
      role: 'assistant',
      content: sanitizeAiText(text),
      parts: this.buildTextAiParts(sanitizeAiText(text)),
      characterId,
    });
    this.conversationHistory.set(conversationId, history);

    return this.serializeMessage(messageEntity);
  }

  async saveProactiveAttachmentMessage(
    conversationId: string,
    characterId: string,
    characterName: string,
    attachment: MessageAttachment,
    text?: string,
  ): Promise<Message> {
    const entity = await this.requireOwnedConversation(conversationId);
    const fallbackText =
      text?.trim() || this.getAttachmentFallbackText(attachment);

    const messageEntity = this.msgRepo.create({
      id: `msg_${Date.now()}_${attachment.kind}`,
      conversationId,
      senderType: 'character',
      senderId: characterId,
      senderName: characterName,
      type: attachment.kind,
      text: fallbackText,
      attachmentKind: attachment.kind,
      attachmentPayload: JSON.stringify(attachment),
    });

    await this.msgRepo.save(messageEntity);
    await this.touchConversationActivity(
      entity,
      messageEntity.createdAt ?? new Date(),
    );

    const history = await this.ensureConversationHistory(entity);
    const assistantHistoryText = this.resolveAssistantHistoryText(
      fallbackText,
      attachment,
    );
    if (this.shouldIncludeAssistantMessageInHistory(assistantHistoryText)) {
      history.push({
        role: 'assistant',
        content: assistantHistoryText,
        parts: this.buildTextAiParts(assistantHistoryText),
        characterId,
      });
    }
    this.conversationHistory.set(conversationId, history);

    return this.serializeMessage(messageEntity);
  }

  async getDirectThreadContextForCharacter(
    characterId: string,
    options?: { historyLimit?: number },
  ): Promise<{
    conversation: ConversationEntity | null;
    history: ChatMessage[];
    lastOwnerMessageAt?: Date;
    lastActivityAt?: Date;
    visibleCutoff?: Date;
  }> {
    const userFacingConversations = filterUserFacingConversations(
      await this.convRepo.find({
        order: { lastActivityAt: 'DESC', updatedAt: 'DESC', createdAt: 'DESC' },
      }),
    );
    const conversation =
      userFacingConversations.find(
        (item) =>
          item.type !== 'group' && item.participants.includes(characterId),
      ) ?? null;
    if (!conversation) {
      return {
        conversation: null,
        history: [],
      };
    }

    const normalizedConversation =
      await this.normalizeLegacyConversationEntity(conversation);
    const history = await this.ensureConversationHistory(
      normalizedConversation,
    );
    const historyLimit = Math.max(1, Math.min(options?.historyLimit ?? 14, 40));
    const lastOwnerMessage = await this.msgRepo.findOne({
      where: {
        conversationId: normalizedConversation.id,
        senderType: 'user',
      },
      order: { createdAt: 'DESC' },
    });
    return {
      conversation: normalizedConversation,
      history: history.slice(-historyLimit),
      lastOwnerMessageAt: lastOwnerMessage?.createdAt,
      lastActivityAt:
        normalizedConversation.lastActivityAt ??
        normalizedConversation.updatedAt,
      visibleCutoff: this.getVisibleMessageCutoff(normalizedConversation),
    };
  }

  async saveSystemMessage(
    conversationId: string,
    text: string,
  ): Promise<Message> {
    const entity = await this.requireOwnedConversation(conversationId);

    const messageEntity = this.msgRepo.create({
      id: `msg_${Date.now()}_sys`,
      conversationId,
      senderType: 'system',
      senderId: 'system',
      senderName: 'system',
      type: 'system',
      text,
    });

    await this.msgRepo.save(messageEntity);
    await this.touchConversationActivity(
      entity,
      messageEntity.createdAt ?? new Date(),
    );
    return this.serializeMessage(messageEntity);
  }

  async sendMessage(
    convId: string,
    input: SendConversationMessageInput,
  ): Promise<Message[]> {
    const result = await this.sendMessageDetailed(convId, input);
    if (result.scheduledReplyArtifactJobIds?.length) {
      void this.activateReplyArtifactJobs(result.scheduledReplyArtifactJobIds);
    }
    return result.messages;
  }

  async activateReplyArtifactJobs(jobIds?: string[]) {
    const normalizedJobIds = jobIds
      ?.map((jobId) => jobId.trim())
      .filter(Boolean);
    if (!normalizedJobIds?.length) {
      return 0;
    }

    return this.replyArtifactJobs.activateJobs(normalizedJobIds);
  }

  async sendMessageDetailed(
    convId: string,
    input: SendConversationMessageInput,
    options?: SendConversationOptions,
  ): Promise<SendConversationResult> {
    const entity = await this.requireOwnedConversation(convId);

    const owner = await this.worldOwnerService.getOwnerOrThrow();
    const aiKeyOverride =
      (await this.worldOwnerService.getOwnerAiConfig()) ?? undefined;
    const normalizedInput = await this.normalizeOutgoingMessageInput(input);

    // Idempotency: deduplicate by clientMessageId
    const clientMessageId =
      'clientMessageId' in input ? input.clientMessageId : undefined;
    let dedupeKey: string | undefined;
    let skipUserMessageSave = false;
    let userMsgEntity: MessageEntity;

    if (clientMessageId) {
      dedupeKey = `${convId}:${clientMessageId}`;
      const existing = this.clientMessageIdDedupe.get(dedupeKey);
      const now = Date.now();
      if (
        existing &&
        now - existing.createdAt < this.clientMessageIdDedupeTtlMs
      ) {
        const existingMsg = await this.msgRepo.findOneBy({
          id: existing.messageId,
          conversationId: convId,
        });
        if (existingMsg) {
          this.logger.debug(
            `Deduplicated message ${clientMessageId} -> ${existing.messageId}`,
          );
          if (options?.skipAssistantReply) {
            return {
              messages: [await this.serializeMessage(existingMsg)],
            };
          }
          // 非 skipAssistantReply：跳过保存，继续执行 AI 回复
          skipUserMessageSave = true;
          userMsgEntity = existingMsg;
        }
      }
      // Clean up expired entries periodically
      if (Math.random() < 0.05) {
        this.cleanupClientMessageIdDedupe();
      }
    }

    // Build conversation history BEFORE saving to DB, to avoid the message
    // being picked up by ensureConversationHistory and then pushed again.
    const history = await this.ensureConversationHistory(entity);

    let resolvedInput: NormalizedConversationInput;

    if (skipUserMessageSave && userMsgEntity!) {
      // 使用已保存的消息重建上下文，继续执行 AI 回复
      const existingAttachment = userMsgEntity.attachmentPayload
        ? (JSON.parse(userMsgEntity.attachmentPayload) as MessageAttachment)
        : undefined;
      resolvedInput = {
        type: userMsgEntity.type as NormalizedConversationInput['type'],
        text: userMsgEntity.text,
        promptText: userMsgEntity.text,
        aiParts: this.buildTextAiParts(userMsgEntity.text),
        attachment: existingAttachment,
      };
      history.push({
        role: 'user',
        content: resolvedInput.promptText,
        parts: resolvedInput.aiParts,
      });
    } else {
      history.push({
        role: 'user',
        content: normalizedInput.promptText,
        parts: normalizedInput.aiParts,
      });

      userMsgEntity = this.msgRepo.create({
        id: `msg_${Date.now()}`,
        conversationId: convId,
        senderType: 'user',
        senderId: owner.id,
        senderName: owner.username?.trim() || 'You',
        type: normalizedInput.type,
        text: normalizedInput.text,
        attachmentKind: normalizedInput.attachment?.kind ?? null,
        attachmentPayload: normalizedInput.attachment
          ? JSON.stringify(normalizedInput.attachment)
          : null,
      });
      await this.msgRepo.save(userMsgEntity);
      if (dedupeKey) {
        this.clientMessageIdDedupe.set(dedupeKey, {
          messageId: userMsgEntity.id,
          createdAt: Date.now(),
        });
      }
      await this.touchConversationActivity(
        entity,
        userMsgEntity.createdAt ?? new Date(),
      );

      const enrichedAttachment = normalizedInput.attachment
        ? await this.mediaInsightJobs.ensureConversationMessageInsight({
            conversationId: convId,
            sourceMessageId: userMsgEntity.id,
            sourceMessageCreatedAt: userMsgEntity.createdAt ?? new Date(),
            attachment: normalizedInput.attachment,
            characterId: entity.participants[0],
          })
        : undefined;
      resolvedInput = {
        ...normalizedInput,
        attachment: enrichedAttachment,
        promptText: enrichedAttachment
          ? this.buildMessagePromptText(normalizedInput.text, enrichedAttachment)
          : normalizedInput.promptText,
        aiParts: enrichedAttachment
          ? this.buildAiParts(normalizedInput.text, enrichedAttachment)
          : normalizedInput.aiParts,
      };
      if (resolvedInput.attachment) {
        userMsgEntity.attachmentKind = resolvedInput.attachment.kind;
        userMsgEntity.attachmentPayload = JSON.stringify(
          resolvedInput.attachment,
        );
      }

      const userMsg = await this.serializeMessage(userMsgEntity);

      const charId = entity.participants[0];
      void this.cyberAvatar.captureSignal({
        ownerId: owner.id,
        signalType: 'direct_message',
        sourceSurface: 'chat',
        sourceEntityType: 'conversation_message',
        sourceEntityId: userMsgEntity.id,
        dedupeKey: `direct_message:${userMsgEntity.id}`,
        summaryText: `单聊对 ${entity.title} 发送：${resolvedInput.promptText.slice(0, 120)}`,
        payload: {
          conversationId: convId,
          conversationTitle: entity.title,
          characterId: charId,
          messageType: resolvedInput.type,
          text: resolvedInput.promptText,
        },
        occurredAt: userMsgEntity.createdAt ?? new Date(),
      });

      if (options?.skipAssistantReply) {
        this.conversationHistory.set(convId, history);
        return {
          messages: [userMsg],
        };
      }
    }

    const userMsg = await this.serializeMessage(userMsgEntity);
    const results: Message[] = [userMsg];

    if (options?.skipAssistantReply) {
      this.conversationHistory.set(convId, history);
      return {
        messages: results,
      };
    }

    const assistantResult = await this.finishDirectConversationTurn({
      conversationId: convId,
      entity,
      ownerId: owner.id,
      aiKeyOverride,
      history,
      replyConversationHistory: history,
      resolvedInput,
      sourceMessageId: userMsgEntity.id,
      sourceMessageCreatedAt: userMsgEntity.createdAt ?? new Date(),
      ownerTurnMessages: [resolvedInput.promptText],
    });
    return {
      messages: [...results, ...assistantResult.messages],
      replyBehavior: assistantResult.replyBehavior,
      replyDeliveryPlan: assistantResult.replyDeliveryPlan,
      scheduledReplyArtifactJobIds:
        assistantResult.scheduledReplyArtifactJobIds,
    };
  }

  async assessPendingOwnerTurn(
    convId: string,
    input: {
      characterId?: string;
      ownerTurnMessages: string[];
    },
  ): Promise<ChatTurnReadinessResult | undefined> {
    const entity = await this.requireOwnedConversation(convId);
    const ownerTurnMessages = input.ownerTurnMessages
      .map((message) => sanitizeAiText(message).trim())
      .filter(Boolean);
    if (!ownerTurnMessages.length) {
      return undefined;
    }

    const charId = input.characterId ?? entity.participants[0];
    const profile = await this.characters.getProfile(charId);
    if (!profile) {
      return undefined;
    }

    const charEntity = await this.characters.findById(charId);
    const effectiveProfile =
      (charEntity
        ? materializeCharacterRuntimeProfile(charEntity)
        : undefined) ?? profile;
    const history = await this.ensureConversationHistory(entity);
    const replyConversationHistory = this.trimTrailingOwnerTurnMessages(
      history,
      ownerTurnMessages,
    );
    const aiKeyOverride =
      (await this.worldOwnerService.getOwnerAiConfig()) ?? undefined;
    const lastOwnerMessage = await this.msgRepo.findOne({
      where: {
        conversationId: convId,
        senderType: 'user',
      },
      order: { createdAt: 'DESC', id: 'DESC' },
    });

    return this.ai.assessChatTurnReadiness({
      profile: effectiveProfile,
      conversationHistory: replyConversationHistory,
      ownerTurnMessages,
      chatContext: {
        currentActivity: charEntity?.currentActivity,
        lastChatAt: lastOwnerMessage?.createdAt,
      },
      aiKeyOverride,
      usageContext: {
        surface: 'app',
        scene: 'chat_turn_readiness',
        scopeType: 'conversation',
        scopeId: convId,
        scopeLabel: entity.title,
        ownerId: entity.ownerId,
        characterId: charId,
        characterName: effectiveProfile.name,
        conversationId: convId,
      },
    });
  }

  async sendBufferedOwnerTurnReply(
    convId: string,
    input: {
      characterId?: string;
      ownerTurnMessages: string[];
    },
  ): Promise<SendConversationResult> {
    const entity = await this.requireOwnedConversation(convId);
    const owner = await this.worldOwnerService.getOwnerOrThrow();
    const aiKeyOverride =
      (await this.worldOwnerService.getOwnerAiConfig()) ?? undefined;
    const ownerTurnMessages = input.ownerTurnMessages
      .map((message) => sanitizeAiText(message).trim())
      .filter(Boolean);
    if (!ownerTurnMessages.length) {
      return {
        messages: [],
      };
    }

    const history = await this.ensureConversationHistory(entity);
    const latestUserMessage = await this.msgRepo.findOne({
      where: {
        conversationId: convId,
        senderType: 'user',
      },
      order: { createdAt: 'DESC', id: 'DESC' },
    });
    const aggregateText = this.buildOwnerTurnAggregateText(ownerTurnMessages);

    return this.finishDirectConversationTurn({
      conversationId: convId,
      entity,
      ownerId: owner.id,
      aiKeyOverride,
      history,
      replyConversationHistory: this.trimTrailingOwnerTurnMessages(
        history,
        ownerTurnMessages,
      ),
      resolvedInput: {
        type: 'text',
        text: aggregateText,
        promptText: aggregateText,
        aiParts: this.buildTextAiParts(aggregateText),
      },
      sourceMessageId: latestUserMessage?.id ?? `turn_${Date.now()}`,
      sourceMessageCreatedAt: latestUserMessage?.createdAt ?? new Date(),
      ownerTurnMessages,
      characterId: input.characterId,
    });
  }

  private async finishDirectConversationTurn(input: {
    conversationId: string;
    entity: ConversationEntity;
    ownerId: string;
    aiKeyOverride?: AiKeyOverride;
    history: ChatMessage[];
    replyConversationHistory: ChatMessage[];
    resolvedInput: NormalizedConversationInput;
    sourceMessageId: string;
    sourceMessageCreatedAt: Date;
    ownerTurnMessages: string[];
    characterId?: string;
  }): Promise<SendConversationResult> {
    const convId = input.conversationId;
    const charId = input.characterId ?? input.entity.participants[0];
    const profile = await this.characters.getProfile(charId);
    if (!profile) {
      throw new Error(`Profile not found for ${charId}`);
    }

    const charEntity = await this.characters.findById(charId);

    // Phase 2: 加载角色语义记忆缓存
    if (charEntity) {
      try {
        await this.characterSemanticMemory.load(charEntity);
      } catch {
        // 加载失败不阻塞主流程
      }
    }

    const runtimeCharacterProfile = charEntity
      ? materializeCharacterRuntimeProfile(charEntity)
      : undefined;
    const effectiveProfile = runtimeCharacterProfile ?? profile;
    const chatContext = {
      currentActivity: charEntity?.currentActivity,
      lastChatAt: input.sourceMessageCreatedAt,
    };
    const isSelfConversation = Boolean(
      charEntity &&
      (charEntity.id === SELF_CHARACTER_ID ||
        charEntity.relationshipType === 'self' ||
        charEntity.sourceKey?.trim() === 'self'),
    );
    const selfAgentResult =
      isSelfConversation && charEntity
        ? await this.selfAgent.handleConversationTurn({
            conversationId: convId,
            ownerId: input.ownerId,
            character: charEntity,
            userMessage: input.resolvedInput.promptText,
            sourceMessageId: input.sourceMessageId,
          })
        : { handled: false };
    const actionResult =
      charEntity && !isSelfConversation
        ? await this.actionRuntime.handleConversationTurn({
            conversationId: convId,
            ownerId: input.ownerId,
            character: charEntity,
            userMessage: input.resolvedInput.promptText,
          })
        : { handled: false };
    const reminderResult =
      charId === REMINDER_CHARACTER_ID
        ? await this.reminderRuntime.handleConversationTurn({
            conversationId: convId,
            userMessage: input.resolvedInput.promptText,
            sourceMessageId: input.sourceMessageId,
          })
        : { handled: false };
    const turnSemantics = await this.ai.analyzeChatTurnSemantics({
      characterId: charId,
      messageType: input.resolvedInput.type,
      text: input.resolvedInput.text,
      attachmentKind: input.resolvedInput.attachment?.kind,
      usageContext: {
        surface: 'app',
        scene: 'chat_turn_semantics',
        scopeType: 'conversation',
        scopeId: convId,
        scopeLabel: input.entity.title,
        ownerId: input.ownerId,
        characterId: charId,
        characterName: profile.name,
        conversationId: convId,
      },
    });
    const replyModalities = await this.planAssistantReplyModalities({
      characterId: charId,
      message: {
        type: input.resolvedInput.type,
        text: input.resolvedInput.text,
        attachment: input.resolvedInput.attachment,
      },
      turnSemantics,
    });
    const turnReplyGuidance = buildTurnReplyGuidance({
      attachment: input.resolvedInput.attachment,
      semantics: turnSemantics,
    });
    const semanticRecallSection = await this.semanticRecall.buildPromptSection({
      conversationId: convId,
      conversationTitle: input.entity.title,
      queryMessages: input.ownerTurnMessages,
      recentHistory: input.replyConversationHistory,
      visibleCutoff: this.getVisibleMessageCutoff(input.entity),
    });
    const relationshipStateSection =
      await this.buildRelationshipStatePromptSection({
        ownerId: input.ownerId,
        character: charEntity,
        conversation: input.entity,
      });
    const extraSystemPromptSections = [
      ...replyModalities.promptSections,
      ...turnReplyGuidance.promptSections,
      ...(relationshipStateSection ? [relationshipStateSection] : []),
      ...(semanticRecallSection ? [semanticRecallSection] : []),
    ];
    let selfAgentWorkspaceSections: string[] = [];
    if (
      isSelfConversation &&
      charEntity &&
      !selfAgentResult.handled &&
      !actionResult.handled &&
      !reminderResult.handled
    ) {
      selfAgentWorkspaceSections = await this.selfAgent.buildChatPromptSections(
        {
          character: charEntity,
        },
      );
      extraSystemPromptSections.push(...selfAgentWorkspaceSections);
    }

    let aiReplyResult: GenerateReplyResult | undefined;
    let assistantReplyText: string;
    const delegatedReplySource: DelegatedReplySource | null =
      selfAgentResult.handled
        ? 'self_agent'
        : actionResult.handled
          ? 'action_runtime'
          : reminderResult.handled
            ? 'reminder_runtime'
            : null;
    const delegatedReplyText =
      delegatedReplySource === 'self_agent'
        ? (selfAgentResult.responseText?.trim() ?? '')
        : delegatedReplySource === 'action_runtime'
          ? (actionResult.responseText?.trim() ?? '')
          : delegatedReplySource === 'reminder_runtime'
            ? (reminderResult.responseText?.trim() ?? '')
            : '';
    if (delegatedReplySource && delegatedReplyText) {
      aiReplyResult = await this.generateExpressiveDelegatedReply({
        profile: effectiveProfile,
        conversationHistory: input.replyConversationHistory,
        userMessage: input.resolvedInput.promptText,
        ownerTurnMessages: input.ownerTurnMessages,
        userMessageParts: input.resolvedInput.aiParts,
        chatContext,
        extraSystemPromptSections,
        aiKeyOverride: input.aiKeyOverride,
        delegatedReplySource,
        delegatedReplyText,
        usageContext: {
          surface: 'app',
          scene: 'chat_reply_expression',
          scopeType: 'conversation',
          scopeId: convId,
          scopeLabel: input.entity.title,
          ownerId: input.ownerId,
          characterId: charId,
          characterName: effectiveProfile.name,
          conversationId: convId,
        },
      });
      assistantReplyText = aiReplyResult?.text ?? delegatedReplyText;
      await this.persistStructuredNpcStateDelta(charEntity, aiReplyResult, {
        userMessageText: input.resolvedInput.promptText,
        assistantReplyText,
        turnSemantics,
        conversationHistoryLength: input.replyConversationHistory.length,
        lastUserReplyDelayMs: input.entity.lastActivityAt
          ? Math.max(
              0,
              input.sourceMessageCreatedAt.getTime() -
                input.entity.lastActivityAt.getTime(),
            )
          : undefined,
        usageContext: {
          surface: 'app',
          scene: 'chat_reply_expression',
          scopeType: 'conversation',
          scopeId: convId,
          scopeLabel: input.entity.title,
          ownerId: input.ownerId,
          characterId: charId,
          characterName: effectiveProfile.name,
          conversationId: convId,
        },
      });
    } else if (selfAgentResult.handled) {
      assistantReplyText = selfAgentResult.responseText?.trim() ?? '';
    } else if (actionResult.handled) {
      assistantReplyText = actionResult.responseText?.trim() ?? '';
    } else if (reminderResult.handled) {
      assistantReplyText = reminderResult.responseText?.trim() ?? '';
    } else {
      aiReplyResult = await this.ai.generateReply({
        profile: effectiveProfile,
        conversationHistory: input.replyConversationHistory,
        userMessage: input.resolvedInput.promptText,
        ownerTurnMessages: input.ownerTurnMessages,
        userMessageParts: input.resolvedInput.aiParts,
        chatContext,
        extraSystemPromptSections,
        aiKeyOverride: input.aiKeyOverride,
        emptyTextFallback: '',
        usageContext: {
          surface: 'app',
          scene: 'chat_reply',
          scopeType: 'conversation',
          scopeId: convId,
          scopeLabel: input.entity.title,
          ownerId: input.ownerId,
          characterId: charId,
          characterName: effectiveProfile.name,
          conversationId: convId,
        },
      });
      assistantReplyText = aiReplyResult.text;
      await this.persistStructuredNpcStateDelta(charEntity, aiReplyResult, {
        userMessageText: input.resolvedInput.promptText,
        assistantReplyText,
        turnSemantics,
        conversationHistoryLength: input.replyConversationHistory.length,
        lastUserReplyDelayMs: input.entity.lastActivityAt
          ? Math.max(
              0,
              input.sourceMessageCreatedAt.getTime() -
                input.entity.lastActivityAt.getTime(),
            )
          : undefined,
        usageContext: {
          surface: 'app',
          scene: 'chat_reply',
          scopeType: 'conversation',
          scopeId: convId,
          scopeLabel: input.entity.title,
          ownerId: input.ownerId,
          characterId: charId,
          characterName: effectiveProfile.name,
          conversationId: convId,
        },
      });
    }
    const structuredReplyPlan = aiReplyResult?.structuredPlan;
    const plannedReplyBeats = extractStructuredReplyBeats(structuredReplyPlan);
    const hasPlannedRichReply = plannedReplyBeats.some(
      (beat) => beat.kind !== 'text',
    );
    const normalizedAssistantReplyText =
      structuredReplyPlan?.behavior === 'IGNORE' ||
      structuredReplyPlan?.behavior === 'SILENT'
        ? ''
        : resolveAssistantReplyText({
            text: assistantReplyText,
            promptText: input.resolvedInput.promptText,
            plan: {
              ...replyModalities,
              imagePrompt:
                structuredReplyPlan?.imageIntent?.prompt ??
                replyModalities.imagePrompt,
            },
            fallbackText: '收到。',
          });
    const replyTimingText =
      buildStructuredReplyTimingText(structuredReplyPlan) ||
      normalizedAssistantReplyText;
    const orchestrationContext: ChatOrchestrationContext = {
      behavior: structuredReplyPlan?.behavior,
      stateVector:
        charEntity?.profile?.stateVector ?? effectiveProfile.stateVector,
      stateDelta: structuredReplyPlan?.stateDelta,
      deliveryCue: structuredReplyPlan?.deliveryCue,
      dailyState: charEntity
        ? buildDailyStateFromEntityColumns(charEntity) ?? undefined
        : undefined,
      scene: 'chat',
      currentActivity: chatContext.currentActivity,
      replyText: replyTimingText,
      hasExplicitRichReply:
        hasPlannedRichReply ||
        replyModalities.includeVoice ||
        Boolean(
          structuredReplyPlan?.imageIntent?.prompt ??
          replyModalities.imagePrompt,
        ),
      now: new Date(),
      activeHoursStart: charEntity?.activeHoursStart ?? null,
      activeHoursEnd: charEntity?.activeHoursEnd ?? null,
    };
    const orchestrationTraits: CharacterOrchestrationTraits = {
      name: effectiveProfile.name,
      emojiUsage: effectiveProfile.traits?.emojiUsage,
      responseLength: effectiveProfile.traits?.responseLength,
      chatHabits:
        charEntity?.profile?.expressionPersonality?.chatHabits ??
        effectiveProfile.expressionPersonality?.chatHabits,
      vulnerabilityTriggers:
        charEntity?.profile?.expressionPersonality?.vulnerabilityTriggers ??
        effectiveProfile.expressionPersonality?.vulnerabilityTriggers,
    };
    const replyDeliveryPlan = planChatReplyDelivery({
      context: orchestrationContext,
      traits: orchestrationTraits,
    });

    // Agentic pause beats: 从LLM的 structuredPlan 中提取节奏控制
    if (structuredReplyPlan?.beats) {
      const pauseBeats: DeliveryPauseBeat[] = structuredReplyPlan.beats
        .filter(
          (beat): beat is Extract<StructuredReplyBeat, { kind: 'pause' }> =>
            beat.kind === 'pause',
        )
        .map((beat) => ({
          kind: 'pause' as const,
          durationMs: beat.durationMs,
          reason: beat.reason,
        }));
      if (pauseBeats.length > 0) {
        replyDeliveryPlan.deliveryBeats = pauseBeats;
      }
    }

    const effectiveAssistantReplyText =
      replyDeliveryPlan.behavior === 'IGNORE' ||
      replyDeliveryPlan.behavior === 'SILENT'
        ? ''
        : normalizedAssistantReplyText;
    orchestrationContext.replyText =
      replyTimingText || effectiveAssistantReplyText;
    const supplementalSticker = await this.resolveReplyStickerAttachment({
      plan: replyDeliveryPlan,
      behavior: replyDeliveryPlan.behavior,
      currentActivity: chatContext.currentActivity,
      replyText: effectiveAssistantReplyText,
    });
    const ambientImagePrompt = await this.resolveAmbientImagePrompt({
      conversationId: convId,
      characterId: charId,
      plan: replyDeliveryPlan,
      context: orchestrationContext,
      traits: orchestrationTraits,
    });
    if (
      effectiveAssistantReplyText &&
      isSelfConversation &&
      charEntity &&
      !selfAgentResult.handled &&
      !actionResult.handled &&
      !reminderResult.handled
    ) {
      await this.selfAgent.recordFallbackConversationTurn({
        conversationId: convId,
        ownerId: input.ownerId,
        character: charEntity,
        sourceMessageId: input.sourceMessageId,
        userMessage: input.resolvedInput.promptText,
        assistantReplyText: effectiveAssistantReplyText,
        workspaceSectionCount: selfAgentWorkspaceSections.length,
      });
    }

    const results: Message[] = [];
    if (
      effectiveAssistantReplyText ||
      supplementalSticker ||
      plannedReplyBeats.length > 0
    ) {
      const assistantReply = await this.createAssistantReplyMessages({
        conversationId: convId,
        characterId: charId,
        characterName: profile.name,
        text: effectiveAssistantReplyText,
        behavior: replyDeliveryPlan.behavior,
        structuredPlan: structuredReplyPlan,
        currentActivity: chatContext.currentActivity,
        modalities: replyModalities,
        explicitImagePrompt: structuredReplyPlan?.imageIntent?.prompt,
        supplementalSticker,
        ambientImagePrompt,
        replyFormatting: turnReplyGuidance.replyFormatting,
      });
      const draftOrder = new Map(
        assistantReply.drafts.map((draft, index) => [draft.id, index]),
      );
      const savedAiEntities = (
        await this.msgRepo.save(
          assistantReply.drafts.map((draft) => this.msgRepo.create(draft)),
        )
      ).sort(
        (left, right) =>
          (draftOrder.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
          (draftOrder.get(right.id) ?? Number.MAX_SAFE_INTEGER),
      );
      const latestAiEntity = savedAiEntities[savedAiEntities.length - 1];
      if (latestAiEntity) {
        await this.touchConversationActivity(
          input.entity,
          latestAiEntity.createdAt ?? new Date(),
        );
      }
      const assistantHistoryText =
        buildStructuredReplyHistoryText(structuredReplyPlan) ||
        effectiveAssistantReplyText;
      if (this.shouldIncludeAssistantMessageInHistory(assistantHistoryText)) {
        input.history.push({
          role: 'assistant',
          content: assistantHistoryText,
          parts: this.buildTextAiParts(assistantHistoryText),
          characterId: charId,
        });
      }
      this.conversationHistory.set(convId, input.history);
      results.push(
        ...(await Promise.all(
          savedAiEntities.map((savedAiEntity) =>
            this.serializeMessage(savedAiEntity),
          ),
        )),
      );

      if (assistantReply.deferredImageReply) {
        const scheduledImageJob =
          await this.replyArtifactJobs.scheduleConversationImageReplyJob({
            conversationId: convId,
            sourceMessageId: input.sourceMessageId,
            sourceMessageCreatedAt: input.sourceMessageCreatedAt,
            characterId: charId,
            characterName: profile.name,
            characterAvatar: charEntity?.avatar ?? null,
            imagePrompt: assistantReply.deferredImageReply.imagePrompt,
          });
        await this.maybeCompressConversationMemory(input.entity, input.history);
        await this.syncNarrativeArc(input.entity);
        return {
          messages: results,
          replyBehavior: aiReplyResult?.structuredPlan?.behavior,
          replyDeliveryPlan,
          scheduledReplyArtifactJobIds: [scheduledImageJob.id],
        };
      }
    }
    if (!effectiveAssistantReplyText) {
      this.conversationHistory.set(convId, input.history);
    }

    await this.maybeCompressConversationMemory(input.entity, input.history);
    await this.syncNarrativeArc(input.entity);
    return {
      messages: results,
      replyBehavior: aiReplyResult?.structuredPlan?.behavior,
      replyDeliveryPlan,
    };
  }

  private async persistStructuredNpcStateDelta(
    character: CharacterEntity | null,
    result?: GenerateReplyResult,
    turnContext?: {
      userMessageText: string;
      assistantReplyText: string;
      turnSemantics: ChatTurnSemantics;
      conversationHistoryLength: number;
      lastUserReplyDelayMs?: number;
      usageContext: {
        surface: 'app';
        scene: string;
        scopeType: 'conversation';
        scopeId: string;
        scopeLabel: string;
        ownerId: string;
        characterId: string;
        characterName: string;
        conversationId: string;
      };
    },
  ) {
    const plan = result?.structuredPlan;
    if (!character || !plan) {
      return;
    }

    const runtimeProfile = materializeCharacterRuntimeProfile(character);
    if (!runtimeProfile) {
      return;
    }

    const baseline = buildInitialNpcStateVector({
      intimacyLevel: character.intimacyLevel,
    });
    let currentState = normalizeNpcStateVector(
      runtimeProfile.stateVector,
      baseline,
    );

    // 1. 应用 LLM 生成的 stateDelta
    currentState = applyNpcStateDelta(currentState, plan.stateDelta);

    // 2. 应用情感耦合（动态状态演化）
    if (turnContext) {
      const coupling = this.emotionalCoupling.computeCoupling({
        previousState: currentState,
        userMessageLength: turnContext.userMessageText.length,
        assistantReplyPlan: plan,
        turnSemantics: turnContext.turnSemantics,
        conversationHistoryLength: turnContext.conversationHistoryLength,
        lastUserReplyDelayMs: turnContext.lastUserReplyDelayMs,
      });

      // 应用耦合增量
      currentState = applyNpcStateDelta(currentState, coupling.stateDelta);

      // 情绪衰减：向 baseline 回归
      currentState = this.emotionalCoupling.decayStateVector(
        currentState,
        baseline,
      );

      // 能量消耗
      const currentEnergy = character.dailyEnergy ?? 60;
      character.dailyEnergy = Math.max(
        10,
        Math.round(currentEnergy - coupling.energyCost * 100),
      );

      this.logger.debug(
        `[EmotionalCoupling] ${character.name}: ${coupling.rationale}`,
      );
    }

    // 3. 更新 profile
    character.profile = {
      ...runtimeProfile,
      stateVector: currentState,
      stateUpdatedAt: new Date().toISOString(),
    };

    // 4. 更新社交账本（异步，失败不影响主流程）
    if (turnContext && runtimeProfile.socialLedger) {
      try {
        const ledgerResult = await this.socialLedgerUpdater.updateLedger({
          previousLedger: runtimeProfile.socialLedger,
          userMessageText: turnContext.userMessageText,
          assistantReplyText: turnContext.assistantReplyText,
          assistantReplyPlan: plan,
          conversationTurnCount: turnContext.conversationHistoryLength,
          currentTrust: currentState.M_Trust,
          currentOxytocin: currentState.M_Oxytocin,
          satisfactionDelta: 0, // Phase 1 简化为 0，后续可从 coupling 获取
          usageContext: turnContext.usageContext,
        });
        if (ledgerResult.hasChanges) {
          character.profile = {
            ...character.profile,
            socialLedger: ledgerResult.updatedLedger,
          };
          this.logger.debug(
            `[SocialLedger] ${character.name}: ${ledgerResult.changeSummary}`,
          );
        }
      } catch (e) {
        this.logger.warn(`[SocialLedger] ${character.name} 更新失败: ${e}`);
      }
    }

    // 5. 编码语义记忆（异步，失败不影响主流程）
    if (turnContext && character) {
      try {
        await this.characterSemanticMemory.addConversationTurnMemory(
          character.id,
          {
            userMessage: turnContext.userMessageText,
            assistantReply: turnContext.assistantReplyText,
            turnSemantics: turnContext.turnSemantics,
            conversationId: turnContext.usageContext?.conversationId,
          },
        );
        // 持久化记忆文本到 profile
        character.profile = {
          ...character.profile,
          semanticMemoryTexts: this.characterSemanticMemory.getSerializable(
            character.id,
          ),
        };
      } catch (e) {
        this.logger.warn(`[SemanticMemory] ${character.name} 编码失败: ${e}`);
      }
    }

    await this.characters.upsert(character);
  }

  private async generateExpressiveDelegatedReply(input: {
    profile: CharacterEntity['profile'];
    conversationHistory: ChatMessage[];
    userMessage: string;
    ownerTurnMessages?: string[];
    userMessageParts?: AiMessagePart[];
    chatContext?: { currentActivity?: string; lastChatAt?: Date };
    extraSystemPromptSections: string[];
    aiKeyOverride?: AiKeyOverride;
    usageContext: {
      surface: 'app';
      scene: string;
      scopeType: 'conversation';
      scopeId: string;
      scopeLabel: string;
      ownerId: string;
      characterId: string;
      characterName: string;
      conversationId: string;
    };
    delegatedReplySource: DelegatedReplySource;
    delegatedReplyText: string;
  }): Promise<GenerateReplyResult | undefined> {
    const delegatedReplyText = sanitizeAiText(input.delegatedReplyText).trim();
    if (!delegatedReplyText) {
      return undefined;
    }

    try {
      return await this.ai.generateReply({
        profile: input.profile,
        conversationHistory: input.conversationHistory,
        userMessage: input.userMessage,
        ownerTurnMessages: input.ownerTurnMessages,
        userMessageParts: input.userMessageParts,
        chatContext: input.chatContext,
        extraSystemPromptSections: [
          ...input.extraSystemPromptSections,
          this.buildDelegatedReplyExpressionSection({
            delegatedReplySource: input.delegatedReplySource,
            delegatedReplyText,
          }),
        ],
        aiKeyOverride: input.aiKeyOverride,
        emptyTextFallback: delegatedReplyText,
        usageContext: input.usageContext,
      });
    } catch (error) {
      this.logger.warn(
        `Delegated reply expression failed, falling back to raw handled reply: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return undefined;
    }
  }

  private async maybeCompressConversationMemory(
    entity: ConversationEntity,
    history: ChatMessage[],
  ) {
    const runtimeRules = await this.replyLogicRules.getRules();
    if (
      history.length % runtimeRules.memoryCompressionEveryMessages !== 0 ||
      history.length === 0
    ) {
      return;
    }

    const primaryCharId = entity.participants[0];
    const char = await this.characters.findById(primaryCharId);
    if (!char) {
      return;
    }

    const runtimeProfile =
      (await this.characters.getRuntimeProfileFromCharacter(char)) ??
      char.profile;
    const newMemory = await this.ai.compressMemory(history, runtimeProfile, {
      surface: 'app',
      scene: 'memory_compress',
      scopeType: 'conversation',
      scopeId: entity.id,
      scopeLabel: entity.title,
      ownerId: entity.ownerId,
      characterId: primaryCharId,
      characterName: char.name,
      conversationId: entity.id,
    });
    if (!char.profile.memory) {
      char.profile.memory = {
        coreMemory: char.profile.memorySummary ?? '',
        recentSummary: newMemory,
        forgettingCurve: 70,
      };
    } else {
      char.profile.memory.recentSummary = newMemory;
    }
    await this.characters.upsert(char);
  }

  private buildDelegatedReplyExpressionSection(input: {
    delegatedReplySource: DelegatedReplySource;
    delegatedReplyText: string;
  }) {
    const sourceLabel =
      input.delegatedReplySource === 'self_agent'
        ? 'self-agent'
        : input.delegatedReplySource === 'action_runtime'
          ? 'action-runtime'
          : 'reminder-runtime';
    return [
      '<delegated_reply_expression>',
      `这轮对话的事实结果已经由 ${sourceLabel} 决定，不要重新规划业务逻辑、动作或提醒解析。`,
      '你现在只负责“怎么说”，不是“说什么事实”。',
      '必须完整保留下方结果里的关键事实、问题、时间、状态和请求，不要遗漏，不要新增不存在的信息。',
      '可以把它说得更像真人聊天：更口语、更有角色感、更自然地停顿或分条，但不要变成客服公告腔。',
      '如果这是补充信息、确认请求、缺失字段追问或任务状态反馈，核心要求必须保留。',
      '<delegated_reply_facts>',
      input.delegatedReplyText,
      '</delegated_reply_facts>',
      '</delegated_reply_expression>',
    ].join('\n');
  }

  private buildImageAttachmentPromptText(caption?: string) {
    return caption
      ? `我发了一张图片，补充说明：${caption}`
      : '我发了一张图片。';
  }

  private async planAssistantReplyModalities(input: {
    characterId: string;
    message: AssistantReplyTargetMessage;
    turnSemantics: ChatTurnSemantics;
  }): Promise<AssistantReplyModalitiesPlan> {
    const wantsAttachmentVoice = shouldCreateVoiceReplyFromAttachment(
      input.message,
    );
    const wantsSemanticVoice = input.turnSemantics.wantsVoiceReply;
    const wantsSemanticImage = input.turnSemantics.wantsGeneratedImage;
    if (!wantsAttachmentVoice && !wantsSemanticVoice && !wantsSemanticImage) {
      return {
        includeVoice: false,
        promptSections: [],
      };
    }

    const capabilities = await this.ai.resolveRuntimeCapabilityProfile({
      characterId: input.characterId,
    });
    return createAssistantReplyModalitiesPlan({
      message: input.message,
      semantics: input.turnSemantics,
      capabilities,
    });
  }

  private async createAssistantReplyMessages(input: {
    conversationId: string;
    characterId: string;
    characterName: string;
    text: string;
    behavior?: ChatBehaviorMode;
    structuredPlan?: StructuredReplyPlan;
    currentActivity?: string | null;
    modalities: AssistantReplyModalitiesPlan;
    explicitImagePrompt?: string;
    supplementalSticker?: MessageAttachment;
    ambientImagePrompt?: string;
    replyFormatting?: {
      maxTextMessages?: number;
      maxChunkLength?: number;
    };
  }): Promise<{
    drafts: Array<
      Pick<
        MessageEntity,
        | 'id'
        | 'conversationId'
        | 'senderType'
        | 'senderId'
        | 'senderName'
        | 'type'
        | 'text'
        | 'createdAt'
        | 'attachmentKind'
        | 'attachmentPayload'
      >
    >;
    deferredImageReply?: DeferredAssistantImageReply;
  }> {
    const drafts: Array<
      Pick<
        MessageEntity,
        | 'id'
        | 'conversationId'
        | 'senderType'
        | 'senderId'
        | 'senderName'
        | 'type'
        | 'text'
        | 'createdAt'
        | 'attachmentKind'
        | 'attachmentPayload'
      >
    > = [];
    const burstBaseTimestampMs = Date.now();
    let draftSequence = 0;
    const nextAssistantDraftStamp = (kind: 'text' | 'sticker' | 'voice') => {
      const timestampMs = burstBaseTimestampMs + draftSequence;
      draftSequence += 1;
      return {
        id: `msg_${timestampMs}_ai_${kind}_${randomUUID().slice(0, 8)}`,
        createdAt: new Date(timestampMs),
      };
    };
    const normalizedPlan = input.structuredPlan
      ? normalizeStructuredReplyPlan(input.structuredPlan)
      : undefined;
    const plannedBeats = extractStructuredReplyBeats(normalizedPlan);
    let deferredImageReply: DeferredAssistantImageReply | undefined;

    if (plannedBeats.length > 0) {
      for (const beat of plannedBeats) {
        if (beat.kind === 'text') {
          const draftStamp = nextAssistantDraftStamp('text');
          drafts.push({
            ...draftStamp,
            conversationId: input.conversationId,
            senderType: 'character' as const,
            senderId: input.characterId,
            senderName: input.characterName,
            type: 'text' as const,
            text: beat.text,
            attachmentKind: null as string | null,
            attachmentPayload: null as string | null,
          });
          continue;
        }

        if (beat.kind === 'sticker') {
          const stickerAttachment = await this.resolvePlannedStickerAttachment({
            beat,
            behavior: input.behavior,
            currentActivity: input.currentActivity,
            replyText: input.text,
          });
          if (!stickerAttachment) {
            continue;
          }

          const draftStamp = nextAssistantDraftStamp('sticker');
          drafts.push({
            ...draftStamp,
            conversationId: input.conversationId,
            senderType: 'character' as const,
            senderId: input.characterId,
            senderName: input.characterName,
            type: 'sticker' as const,
            text: `[表情包] ${
              stickerAttachment.label ?? stickerAttachment.stickerId
            }`,
            attachmentKind: stickerAttachment.kind,
            attachmentPayload: JSON.stringify(stickerAttachment),
          });
          continue;
        }

        if (beat.kind !== 'image_generate') {
          continue;
        }

        if (!deferredImageReply) {
          deferredImageReply = {
            conversationId: input.conversationId,
            characterId: input.characterId,
            characterName: input.characterName,
            imagePrompt: beat.prompt,
          };
        }
      }
    } else {
      const textParts = splitReplyTextsForDelivery({
        text: input.text,
        behavior: input.behavior,
        maxChunks: input.replyFormatting?.maxTextMessages,
        maxChunkLength: input.replyFormatting?.maxChunkLength,
      });

      for (let i = 0; i < textParts.length; i++) {
        const draftStamp = nextAssistantDraftStamp('text');
        drafts.push({
          ...draftStamp,
          conversationId: input.conversationId,
          senderType: 'character' as const,
          senderId: input.characterId,
          senderName: input.characterName,
          type: 'text' as const,
          text: textParts[i],
          attachmentKind: null as string | null,
          attachmentPayload: null as string | null,
        });
      }
      if (input.supplementalSticker?.kind === 'sticker') {
        const draftStamp = nextAssistantDraftStamp('sticker');
        drafts.push({
          ...draftStamp,
          conversationId: input.conversationId,
          senderType: 'character' as const,
          senderId: input.characterId,
          senderName: input.characterName,
          type: 'sticker' as const,
          text: `[表情包] ${
            input.supplementalSticker.label ??
            input.supplementalSticker.stickerId
          }`,
          attachmentKind: input.supplementalSticker.kind,
          attachmentPayload: JSON.stringify(input.supplementalSticker),
        });
      }
      const deferredImagePrompt =
        input.explicitImagePrompt ??
        input.modalities.imagePrompt ??
        input.ambientImagePrompt;
      deferredImageReply = deferredImagePrompt
        ? {
            conversationId: input.conversationId,
            characterId: input.characterId,
            characterName: input.characterName,
            imagePrompt: deferredImagePrompt,
          }
        : undefined;
    }

    if (
      input.supplementalSticker?.kind === 'sticker' &&
      !drafts.some((draft) => draft.type === 'sticker')
    ) {
      const draftStamp = nextAssistantDraftStamp('sticker');
      drafts.push({
        ...draftStamp,
        conversationId: input.conversationId,
        senderType: 'character' as const,
        senderId: input.characterId,
        senderName: input.characterName,
        type: 'sticker' as const,
        text: `[表情包] ${
          input.supplementalSticker.label ?? input.supplementalSticker.stickerId
        }`,
        attachmentKind: input.supplementalSticker.kind,
        attachmentPayload: JSON.stringify(input.supplementalSticker),
      });
    }

    if (!deferredImageReply) {
      const deferredImagePrompt =
        input.explicitImagePrompt ??
        input.modalities.imagePrompt ??
        input.ambientImagePrompt;
      deferredImageReply = deferredImagePrompt
        ? {
            conversationId: input.conversationId,
            characterId: input.characterId,
            characterName: input.characterName,
            imagePrompt: deferredImagePrompt,
          }
        : undefined;
    }

    if (!input.modalities.includeVoice) {
      return {
        drafts,
        deferredImageReply,
      };
    }

    try {
      const synthesized = await this.ai.synthesizeSpeech({
        text: input.text,
        conversationId: input.conversationId,
        characterId: input.characterId,
        instructions: buildAssistantSpeechInstructions(input.characterName),
      });
      const asset = await this.speechAssets.saveGeneratedSpeech(
        synthesized.buffer,
        {
          mimeType: synthesized.mimeType,
          fileExtension: synthesized.fileExtension,
          baseName: `chat-reply-${input.characterId}`,
        },
      );
      const attachment: VoiceAttachment = {
        kind: 'voice',
        url: asset.audioUrl,
        mimeType: asset.mimeType,
        fileName: asset.fileName,
        size: synthesized.buffer.length,
        durationMs: synthesized.durationMs,
        transcriptText: input.text,
      };
      const draftStamp = nextAssistantDraftStamp('voice');
      drafts.push({
        ...draftStamp,
        conversationId: input.conversationId,
        senderType: 'character' as const,
        senderId: input.characterId,
        senderName: input.characterName,
        type: 'voice' as const,
        text: input.text,
        attachmentKind: attachment.kind,
        attachmentPayload: JSON.stringify(attachment),
      });
    } catch (error) {
      this.logger.warn(
        'Failed to synthesize assistant voice reply, falling back to text.',
        {
          conversationId: input.conversationId,
          characterId: input.characterId,
          errorMessage: error instanceof Error ? error.message : String(error),
        },
      );
    }

    return {
      drafts,
      deferredImageReply,
    };
  }

  private async buildRelationshipStatePromptSection(input: {
    ownerId: string;
    character: CharacterEntity | null;
    conversation: ConversationEntity;
  }) {
    if (!input.character) {
      return null;
    }

    const friendship = await this.friendshipRepo.findOneBy({
      ownerId: input.ownerId,
      characterId: input.character.id,
    });
    const runtimeProfile =
      (await this.characters.getRuntimeProfileFromCharacter(input.character)) ??
      input.character.profile;
    const openThreads =
      runtimeProfile?.socialLedger?.unresolvedThreads
        ?.map((thread) => thread.topic?.trim())
        .filter(Boolean)
        .slice(0, 3) ?? [];
    const activeGoals =
      runtimeProfile?.growthArc?.currentGoals
        ?.map((goal) => goal.trim())
        .filter(Boolean)
        .slice(0, 3) ?? [];
    const relationshipTags =
      friendship?.tags?.map((tag) => tag.trim()).filter(Boolean) ?? [];
    const relationshipAgeDays = friendship?.createdAt
      ? Math.max(
          0,
          Math.floor(
            (Date.now() - friendship.createdAt.getTime()) /
              (1000 * 60 * 60 * 24),
          ),
        )
      : null;

    return [
      '<relationship_runtime_snapshot>',
      `- 关系定位：${input.character.relationship || runtimeProfile?.relationship || '好友'}`,
      friendship?.status ? `- 好友状态：${friendship.status}` : '',
      `- 亲密度：${friendship?.intimacyLevel ?? input.character.intimacyLevel ?? 0}/100`,
      runtimeProfile?.growthArc?.currentStage
        ? `- 关系阶段：${runtimeProfile.growthArc.currentStage}`
        : '',
      friendship?.remarkName?.trim()
        ? `- 用户给你的备注：${friendship.remarkName.trim()}`
        : '',
      relationshipTags.length > 0
        ? `- 用户给你打的标签：${relationshipTags.join('、')}`
        : '',
      friendship?.source?.trim()
        ? `- 这段关系的来源：${friendship.source.trim()}`
        : '',
      relationshipAgeDays !== null
        ? `- 成为好友时长：${relationshipAgeDays}天`
        : '',
      friendship?.lastInteractedAt
        ? `- 关系侧最后互动时间：${friendship.lastInteractedAt.toISOString()}`
        : '',
      input.conversation.lastActivityAt
        ? `- 会话最后活跃时间：${input.conversation.lastActivityAt.toISOString()}`
        : '',
      activeGoals.length > 0
        ? `- 你最近在意的事：${activeGoals.join(' / ')}`
        : '',
      openThreads.length > 0
        ? `- 还没收尾的话题：${openThreads.join(' / ')}`
        : '',
      '</relationship_runtime_snapshot>',
    ]
      .filter(Boolean)
      .join('\n');
  }

  private async resolvePlannedStickerAttachment(input: {
    beat: Extract<StructuredReplyBeat, { kind: 'sticker' }>;
    behavior?: ChatBehaviorMode;
    currentActivity?: string | null;
    replyText: string;
  }) {
    const stickerCatalog = await this.customStickersService.getStickerCatalog();
    const mood = input.beat.mood;
    const replyText = [input.beat.label?.trim() || '', input.replyText]
      .filter(Boolean)
      .join(' ');
    const customMatch = findKeywordStickerMatch<CustomStickerRecord>({
      mood,
      replyText,
      stickers: stickerCatalog.customStickers,
    });
    if (customMatch) {
      return customMatch;
    }

    return resolveBuiltinStickerAttachment({
      behavior: input.behavior ?? 'NORMAL',
      mood,
      replyText,
      currentActivity: input.currentActivity,
    });
  }

  private async resolveReplyStickerAttachment(input: {
    plan: ChatReplyDeliveryPlan;
    behavior: ChatBehaviorMode;
    currentActivity?: string | null;
    replyText: string;
  }): Promise<MessageAttachment | undefined> {
    const stickerPlan = input.plan.sticker;
    if (!stickerPlan || !input.replyText.trim()) {
      return undefined;
    }
    if (Math.random() >= stickerPlan.probability) {
      return undefined;
    }

    const stickerCatalog = await this.customStickersService.getStickerCatalog();
    const customMatch = findKeywordStickerMatch<CustomStickerRecord>({
      mood: stickerPlan.moodMatch,
      replyText: input.replyText,
      stickers: stickerCatalog.customStickers,
    });
    if (customMatch) {
      return customMatch;
    }

    return resolveBuiltinStickerAttachment({
      behavior: input.behavior,
      mood: stickerPlan.moodMatch,
      replyText: input.replyText,
      currentActivity: input.currentActivity,
    });
  }

  private async resolveAmbientImagePrompt(input: {
    conversationId: string;
    characterId: string;
    plan: ChatReplyDeliveryPlan;
    context: ChatOrchestrationContext;
    traits: CharacterOrchestrationTraits;
  }) {
    const ambientImagePlan = input.plan.ambientImage;
    if (!ambientImagePlan || !input.context.replyText.trim()) {
      return undefined;
    }

    let probability = ambientImagePlan.probability;
    probability *= await this.resolveAmbientImageCooldownMultiplier({
      conversationId: input.conversationId,
      characterId: input.characterId,
      now: input.context.now ?? new Date(),
    });
    if (Math.random() >= probability) {
      return undefined;
    }

    return buildAmbientImagePrompt({
      context: input.context,
      traits: input.traits,
      plan: input.plan,
    });
  }

  private async resolveAmbientImageCooldownMultiplier(input: {
    conversationId: string;
    characterId: string;
    now: Date;
  }) {
    const recentAmbientImage = await this.msgRepo.findOne({
      where: this.buildMessageWhere(
        input.conversationId,
        new Date(input.now.getTime() - 10 * 60 * 1000),
        {
          senderType: 'character',
          senderId: input.characterId,
          type: 'image',
        },
      ),
      order: {
        createdAt: 'DESC',
      },
    });
    return recentAmbientImage ? 0.3 : 1;
  }

  private trimTrailingOwnerTurnMessages(
    history: ChatMessage[],
    ownerTurnMessages: string[],
  ) {
    const expected = ownerTurnMessages
      .map((message) => sanitizeAiText(message).trim())
      .filter(Boolean);
    if (!expected.length) {
      return [...history];
    }

    const trimmed = [...history];
    for (let index = expected.length - 1; index >= 0; index -= 1) {
      const candidate = trimmed[trimmed.length - 1];
      if (!candidate || candidate.role !== 'user') {
        break;
      }

      if (sanitizeAiText(candidate.content).trim() !== expected[index]) {
        break;
      }

      trimmed.pop();
    }

    return trimmed;
  }

  private buildOwnerTurnAggregateText(ownerTurnMessages: string[]) {
    return ownerTurnMessages
      .map((message) => sanitizeAiText(message).trim())
      .filter(Boolean)
      .join('\n');
  }

  private async syncNarrativeArc(
    conversation: ConversationEntity,
  ): Promise<void> {
    const primaryCharacterId = conversation.participants[0];
    if (!primaryCharacterId) {
      return;
    }

    const messageCount = await this.msgRepo.count({
      where: this.buildMessageWhere(
        conversation.id,
        this.getVisibleMessageCutoff(conversation),
      ),
    });

    if (messageCount < 4) {
      return;
    }

    const primaryCharacter = await this.characters.findById(primaryCharacterId);
    await this.narrativeService.recordConversationTurn({
      characterId: primaryCharacterId,
      characterName: primaryCharacter?.name,
      messageCount,
    });
  }

  private async ensureConversationHistory(
    conversation: ConversationEntity,
  ): Promise<ChatMessage[]> {
    const existing = this.conversationHistory.get(conversation.id);
    if (existing) {
      // Trim existing cached history to limit growth over long sessions
      if (existing.length > this.conversationHistoryLimit) {
        existing.splice(0, existing.length - this.conversationHistoryLimit);
      }
      return existing;
    }

    const allMsgs = await this.msgRepo.find({
      where: this.buildMessageWhere(
        conversation.id,
        this.getVisibleMessageCutoff(conversation),
      ),
      order: { createdAt: 'ASC', id: 'ASC' },
      take: this.conversationHistoryLimit * 2, // buffer for filtering
    });
    const rebuiltHistory: ChatMessage[] = [];
    for (const message of allMsgs) {
      if (message.senderType === 'system') {
        continue;
      }

      const attachment = this.parseAttachment(message);
      const baseText =
        message.senderType === 'user'
          ? message.text
          : sanitizeAiText(message.text);
      const assistantHistoryText =
        message.senderType === 'character'
          ? this.resolveAssistantHistoryText(baseText, attachment)
          : '';

      if (
        message.senderType === 'character' &&
        !this.shouldIncludeAssistantMessageInHistory(assistantHistoryText)
      ) {
        continue;
      }

      rebuiltHistory.push({
        role: message.senderType === 'user' ? 'user' : 'assistant',
        content:
          message.senderType === 'user'
            ? this.buildMessagePromptText(baseText, attachment)
            : assistantHistoryText,
        parts:
          message.senderType === 'user'
            ? this.buildAiParts(baseText, attachment)
            : this.buildTextAiParts(assistantHistoryText),
        characterId:
          message.senderType === 'character' ? message.senderId : undefined,
      });
    }

    if (rebuiltHistory.length > this.conversationHistoryLimit) {
      rebuiltHistory.splice(
        0,
        rebuiltHistory.length - this.conversationHistoryLimit,
      );
    }
    this.conversationHistory.set(conversation.id, rebuiltHistory);
    return rebuiltHistory;
  }

  private async requireOwnedConversation(
    convId: string,
  ): Promise<ConversationEntity> {
    const owner = await this.worldOwnerService.getOwnerOrThrow();
    const entity = await this.convRepo.findOneBy({
      id: convId,
      ownerId: owner.id,
    });
    if (!entity) {
      throw new NotFoundException(`Conversation ${convId} not found`);
    }

    return this.normalizeLegacyConversationEntity(entity);
  }

  private buildMessageWhere(
    conversationId: string,
    cutoff?: Date,
    extra: Partial<FindOptionsWhere<MessageEntity>> = {},
  ): FindOptionsWhere<MessageEntity> {
    return {
      conversationId,
      ...extra,
      ...(cutoff ? { createdAt: MoreThan(cutoff) } : {}),
    };
  }

  private listVisibleConversationMessageEntities(
    conversation: ConversationEntity,
  ) {
    return this.msgRepo.find({
      where: this.buildMessageWhere(
        conversation.id,
        this.getVisibleMessageCutoff(conversation),
      ),
      order: { createdAt: 'ASC', id: 'ASC' },
    });
  }

  private getVisibleMessageCutoff(
    conversation: ConversationEntity,
  ): Date | undefined {
    return conversation.lastClearedAt
      ? new Date(conversation.lastClearedAt)
      : undefined;
  }

  private getUnreadCutoff(conversation: ConversationEntity): Date | undefined {
    const timestamps = [conversation.lastReadAt, conversation.lastClearedAt]
      .filter((value): value is Date => Boolean(value))
      .map((value) => new Date(value).getTime());

    if (timestamps.length === 0) {
      return undefined;
    }

    return new Date(Math.max(...timestamps));
  }

  private shouldIncludeAssistantMessageInHistory(text: string) {
    const normalized = sanitizeAiText(text).trim();
    if (!normalized) {
      return false;
    }

    return !(
      normalized.startsWith('消息已送达，但') ||
      normalized.includes('没有配置可用的 AI Key') ||
      normalized.includes('AI Provider Key 无效') ||
      normalized.includes('AI Key 无效') ||
      normalized.includes('专属 AI Key 已失效')
    );
  }

  private resolveAssistantHistoryText(
    text: string,
    attachment?: MessageAttachment,
  ) {
    const generatedHistoryText =
      resolveGeneratedAttachmentHistoryText(attachment);
    if (generatedHistoryText) {
      return generatedHistoryText;
    }

    const normalizedText = sanitizeAiText(text).trim();
    if (normalizedText) {
      return normalizedText;
    }

    return attachment ? this.getAttachmentFallbackText(attachment) : '';
  }

  private getSortableTimestamp(value?: Date): number {
    if (!value) {
      return 0;
    }

    return new Date(value).getTime();
  }

  private async syncConversationLastActivity(
    conversation: ConversationEntity,
  ): Promise<void> {
    const lastMessage = await this.msgRepo.findOne({
      where: this.buildMessageWhere(
        conversation.id,
        this.getVisibleMessageCutoff(conversation),
      ),
      order: { createdAt: 'DESC' },
    });
    const timestamps = [
      lastMessage?.createdAt,
      conversation.lastClearedAt ?? undefined,
      conversation.createdAt,
    ]
      .filter((value): value is Date => Boolean(value))
      .map((value) => new Date(value).getTime());

    if (!timestamps.length) {
      return;
    }

    const nextLastActivityAt = new Date(Math.max(...timestamps));
    if (
      conversation.lastActivityAt &&
      conversation.lastActivityAt.getTime() === nextLastActivityAt.getTime()
    ) {
      return;
    }

    conversation.lastActivityAt = nextLastActivityAt;
    await this.convRepo.save(conversation);
  }

  private async touchConversationActivity(
    conversation: ConversationEntity,
    at: Date,
  ) {
    conversation.lastActivityAt = at;
    if (
      conversation.isHidden &&
      !isNonUserFacingDirectConversationId(conversation.id)
    ) {
      conversation.isHidden = false;
      conversation.hiddenAt = null;
    }
    await this.convRepo.save(conversation);
  }

  private _entityToConversation(entity: ConversationEntity): Conversation {
    return {
      id: entity.id,
      type: 'direct',
      source: 'conversation',
      title: entity.title,
      avatar: undefined,
      participants: entity.participants,
      messages: [],
      isPinned: entity.isPinned ?? false,
      pinnedAt: entity.pinnedAt ?? undefined,
      isMuted: entity.isMuted ?? false,
      mutedAt: entity.mutedAt ?? undefined,
      strongReminderUntil: entity.strongReminderUntil ?? undefined,
      lastReadAt: entity.lastReadAt ?? undefined,
      lastClearedAt: entity.lastClearedAt ?? undefined,
      lastActivityAt:
        entity.lastActivityAt ?? entity.updatedAt ?? entity.createdAt,
      createdAt: entity.createdAt,
      updatedAt: entity.updatedAt,
    };
  }

  private async normalizeLegacyConversationEntity(
    entity: ConversationEntity,
  ): Promise<ConversationEntity> {
    const normalizedParticipants = [
      ...new Set(
        (entity.participants ?? []).map((item) => item.trim()).filter(Boolean),
      ),
    ];
    const primaryCharacterId = normalizedParticipants[0];
    const normalizedTitle = entity.title?.trim() ?? '';
    const needsNormalization =
      entity.type !== 'direct' ||
      normalizedParticipants.length !== 1 ||
      !normalizedTitle;

    if (!needsNormalization) {
      return entity;
    }

    const primaryCharacter = primaryCharacterId
      ? await this.characters.findById(primaryCharacterId)
      : null;
    const nextTitle =
      primaryCharacter?.name?.trim() ||
      normalizedTitle ||
      primaryCharacterId ||
      'Direct conversation';

    this.conversationHistory.delete(entity.id);

    return this.convRepo.save({
      ...entity,
      type: 'direct',
      participants: primaryCharacterId ? [primaryCharacterId] : [],
      title: nextTitle,
    });
  }

  private _entityToMessage(entity: MessageEntity): Message {
    return {
      id: entity.id,
      conversationId: entity.conversationId,
      senderType: entity.senderType as 'user' | 'character' | 'system',
      senderId: entity.senderId,
      senderName: entity.senderName,
      senderAvatar: undefined,
      type: entity.type as
        | 'text'
        | 'system'
        | 'proactive'
        | 'sticker'
        | 'image'
        | 'file'
        | 'voice'
        | 'contact_card'
        | 'location_card'
        | 'note_card',
      text:
        entity.senderType === 'user'
          ? entity.text
          : sanitizeAiText(entity.text),
      attachment: this.parseAttachment(entity),
      createdAt: entity.createdAt,
    };
  }

  private groupToConversation(
    group: GroupEntity,
    members: GroupMemberEntity[],
    lastMessageEntity?: GroupMessageEntity | null,
  ): Conversation & { lastMessage?: Message } {
    const lastMessage = lastMessageEntity
      ? this.groupMessageToConversationMessage(group.id, lastMessageEntity)
      : undefined;

    return {
      id: group.id,
      type: 'group',
      source: 'group',
      title: group.name,
      avatar: group.avatar ?? undefined,
      participants: members.map((member) => member.memberId),
      messages: [],
      isPinned: group.isPinned ?? false,
      pinnedAt: group.pinnedAt ?? undefined,
      isMuted: group.isMuted ?? false,
      mutedAt: group.mutedAt ?? undefined,
      lastReadAt: group.lastReadAt ?? undefined,
      lastClearedAt: group.lastClearedAt ?? undefined,
      lastActivityAt:
        group.lastActivityAt ??
        lastMessage?.createdAt ??
        group.updatedAt ??
        group.createdAt,
      createdAt: group.createdAt,
      updatedAt: group.updatedAt,
      lastMessage,
    };
  }

  private async serializeConversation(
    entity: ConversationEntity,
  ): Promise<Conversation> {
    const conversation = this._entityToConversation(entity);
    const characterId = conversation.participants[0]?.trim();
    if (!characterId) {
      return conversation;
    }

    const avatar = await this.resolveCharacterAvatar(characterId);
    if (!avatar) {
      return conversation;
    }

    return {
      ...conversation,
      avatar,
    };
  }

  private async serializeMessages(
    entities: MessageEntity[],
  ): Promise<Message[]> {
    return Promise.all(entities.map((entity) => this.serializeMessage(entity)));
  }

  private async serializeMessage(entity: MessageEntity): Promise<Message> {
    const message = this._entityToMessage(entity);
    if (message.senderType !== 'character') {
      return message;
    }

    const senderAvatar = await this.resolveCharacterAvatar(message.senderId);
    if (!senderAvatar) {
      return message;
    }

    return {
      ...message,
      senderAvatar,
    };
  }

  private async resolveCharacterAvatar(characterId?: string | null) {
    const normalizedCharacterId = characterId?.trim();
    if (!normalizedCharacterId) {
      return undefined;
    }

    const character = await this.characters.findById(normalizedCharacterId);
    return character?.avatar?.trim() || undefined;
  }

  private resolveStrongReminderDurationHours(durationHours?: number) {
    if (
      !Number.isFinite(durationHours) ||
      !durationHours ||
      durationHours <= 0
    ) {
      return this.defaultStrongReminderHours;
    }

    return Math.min(durationHours, this.maxStrongReminderHours);
  }

  private groupMessageToConversationMessage(
    conversationId: string,
    entity: GroupMessageEntity,
  ): Message {
    return {
      id: entity.id,
      conversationId,
      senderType: entity.senderType as 'user' | 'character' | 'system',
      senderId: entity.senderId,
      senderName: entity.senderName,
      type: entity.type as
        | 'text'
        | 'system'
        | 'proactive'
        | 'sticker'
        | 'image'
        | 'file'
        | 'voice'
        | 'contact_card'
        | 'location_card',
      text:
        entity.senderType === 'user'
          ? entity.text
          : sanitizeAiText(entity.text),
      attachment: this.parseGroupAttachment(entity),
      createdAt: entity.createdAt,
    };
  }

  private parseGroupAttachment(
    entity: GroupMessageEntity,
  ): MessageAttachment | undefined {
    if (!entity.attachmentKind || !entity.attachmentPayload) {
      return undefined;
    }

    try {
      const parsed = JSON.parse(entity.attachmentPayload) as MessageAttachment;
      if (parsed.kind !== entity.attachmentKind) {
        return undefined;
      }

      return parsed;
    } catch {
      return undefined;
    }
  }

  private buildGroupMessageWhere(
    groupId: string,
    since?: Date,
    extra: Partial<
      Pick<GroupMessageEntity, 'senderType' | 'senderId' | 'type'>
    > = {},
  ): FindOptionsWhere<GroupMessageEntity> {
    return {
      groupId,
      ...(since ? { createdAt: MoreThan(since) } : {}),
      ...extra,
    };
  }

  private getGroupUnreadCutoff(group: GroupEntity): Date | undefined {
    const timestamps = [group.lastReadAt, group.lastClearedAt]
      .filter(Boolean)
      .map((value) => new Date(value!));

    if (!timestamps.length) {
      return undefined;
    }

    return timestamps.reduce((latest, current) =>
      current.getTime() > latest.getTime() ? current : latest,
    );
  }

  private async normalizeOutgoingMessageInput(
    input: SendConversationMessageInput,
  ): Promise<{
    type:
      | 'text'
      | 'sticker'
      | 'image'
      | 'file'
      | 'voice'
      | 'contact_card'
      | 'location_card'
      | 'note_card';
    text: string;
    promptText: string;
    aiParts: AiMessagePart[];
    attachment?: MessageAttachment;
  }> {
    if (input.type === 'sticker') {
      const attachment =
        await this.customStickersService.resolveStickerAttachment({
          sourceType: input.sticker.sourceType,
          packId: input.sticker.packId,
          stickerId: input.sticker.stickerId,
        });
      if (!attachment) {
        throw new NotFoundException('Sticker not found');
      }

      const fallbackText =
        input.text?.trim() ||
        `[表情包] ${attachment.label ?? attachment.stickerId}`;
      return {
        type: 'sticker',
        text: fallbackText,
        promptText: fallbackText,
        aiParts: this.buildAiParts(fallbackText, attachment),
        attachment,
      };
    }

    if (
      input.type === 'image' ||
      input.type === 'file' ||
      input.type === 'voice' ||
      input.type === 'contact_card' ||
      input.type === 'location_card' ||
      input.type === 'note_card'
    ) {
      if (!input.attachment || input.attachment.kind !== input.type) {
        throw new NotFoundException('Attachment payload is invalid');
      }
      const attachment = input.attachment;

      const fallbackText =
        input.text?.trim() || this.getAttachmentFallbackText(attachment);
      const promptText = this.buildMessagePromptText(fallbackText, attachment);
      return {
        type: input.type,
        text: fallbackText,
        promptText,
        aiParts: this.buildAiParts(fallbackText, attachment),
        attachment,
      };
    }

    const text = input.text.trim();
    if (!text) {
      throw new NotFoundException('Message text is required');
    }

    return {
      type: 'text',
      text,
      promptText: text,
      aiParts: this.buildTextAiParts(text),
    };
  }

  private buildAiParts(
    text: string,
    attachment?: MessageAttachment,
  ): AiMessagePart[] {
    if (!attachment) {
      return this.buildTextAiParts(text);
    }

    const promptText = this.buildMessagePromptText(text, attachment);

    if (attachment.kind === 'image') {
      return [
        {
          type: 'image',
          imageUrl: attachment.url,
          detail: 'auto',
          altText: promptText,
          mimeType: attachment.mimeType,
        },
      ];
    }

    if (attachment.kind === 'file') {
      if (this.isAudioMimeType(attachment.mimeType)) {
        return [
          {
            type: 'audio',
            audioUrl: attachment.url,
            mimeType: attachment.mimeType,
            fileName: attachment.fileName,
            transcriptText: attachment.transcriptText,
            summaryText: promptText,
          },
        ];
      }

      if (this.isVideoMimeType(attachment.mimeType)) {
        return [
          {
            type: 'video',
            videoUrl: attachment.url,
            mimeType: attachment.mimeType,
            fileName: attachment.fileName,
            transcriptText: attachment.transcriptText,
            summaryText: promptText,
          },
        ];
      }

      if (this.isDocumentMimeType(attachment.mimeType, attachment.fileName)) {
        return [
          {
            type: 'document',
            url: attachment.url,
            mimeType: attachment.mimeType,
            fileName: attachment.fileName,
            extractedText: attachment.extractedText,
            summaryText: promptText,
          },
        ];
      }

      return [
        {
          type: 'file',
          fileName: attachment.fileName,
          mimeType: attachment.mimeType,
          url: attachment.url,
          summaryText: promptText,
        },
      ];
    }

    if (attachment.kind === 'voice') {
      return [
        {
          type: 'audio',
          audioUrl: attachment.url,
          mimeType: attachment.mimeType,
          fileName: attachment.fileName,
          durationMs: attachment.durationMs,
          transcriptText: attachment.transcriptText,
          summaryText: promptText,
        },
      ];
    }

    if (attachment.kind === 'contact_card') {
      return [
        {
          type: 'contact_card',
          name: attachment.name,
          relationship: attachment.relationship,
          bio: attachment.bio,
          summaryText: promptText,
        },
      ];
    }

    if (attachment.kind === 'location_card') {
      return [
        {
          type: 'location_card',
          title: attachment.title,
          subtitle: attachment.subtitle,
          summaryText: promptText,
        },
      ];
    }

    if (attachment.kind === 'note_card') {
      return this.buildTextAiParts(promptText);
    }

    return [
      {
        type: 'sticker',
        label: attachment.label,
        summaryText: promptText,
      },
    ];
  }

  private buildTextAiParts(text: string): AiMessagePart[] {
    return [{ type: 'text', text }];
  }

  private isAudioMimeType(mimeType?: string) {
    return Boolean(mimeType && /^audio\//i.test(mimeType));
  }

  private isVideoMimeType(mimeType?: string) {
    return Boolean(mimeType && /^video\//i.test(mimeType));
  }

  private isDocumentMimeType(mimeType?: string, fileName?: string) {
    if (mimeType) {
      if (/^text\//i.test(mimeType)) {
        return true;
      }

      if (
        /^(application\/pdf|application\/msword|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document|application\/json|application\/xml|text\/markdown|text\/csv)$/i.test(
          mimeType,
        )
      ) {
        return true;
      }
    }

    return /\.(pdf|txt|md|markdown|csv|json|doc|docx)$/i.test(fileName ?? '');
  }

  private buildMessagePromptText(
    text: string,
    attachment?: MessageAttachment,
  ): string {
    if (!attachment) {
      return text;
    }

    const fallbackText = this.getAttachmentFallbackText(attachment);
    const caption =
      text.trim() && text.trim() !== fallbackText ? text.trim() : undefined;

    if (attachment.kind === 'image') {
      return this.buildImageAttachmentPromptText(caption);
    }

    /*
    if ((attachment.kind as string) === 'image') {
      const imageAttachment = attachment as Extract<
        MessageAttachment,
        { kind: 'image' }
      >;
      const generatedImagePrompt =
        imageAttachment.generatedContext?.imagePrompt?.trim() || '';
      const generatedImageHistoryText =
        resolveGeneratedAttachmentHistoryText(imageAttachment);
      const dimensions =
        imageAttachment.width && imageAttachment.height
          ? `，尺寸 ${attachment.width}x${attachment.height}`
          : '';
      const captionText = caption ? `，补充说明：${caption}` : '';
      if (generatedImagePrompt) {
        return `发来一张图片，内容大致是：${generatedImagePrompt}${dimensions}${captionText}`.trim();
      }
      if (generatedImageHistoryText) {
        return [
          generatedImageHistoryText,
          caption ? `补充说明：${caption}` : '',
        ]
          .filter(Boolean)
          .join('，')
          .trim();
      }
      return `发来一张图片，文件名：${attachment.fileName}${dimensions}${captionText}`.trim();
    }

    */
    if (attachment.kind === 'file') {
      const sizeText = formatAttachmentSize(attachment.size);
      const captionText = caption ? `，补充说明：${caption}` : '';
      const documentExcerpt = buildDocumentPromptExcerpt({
        attachment,
        queryText: caption,
      });
      if (
        /^(audio|video)\//i.test(attachment.mimeType) &&
        attachment.transcriptText?.trim()
      ) {
        const mediaLabel = attachment.mimeType.startsWith('video/')
          ? '视频'
          : '音频';
        return `发来一个${mediaLabel}文件《${attachment.fileName}》${sizeText ? `，大小：${sizeText}` : ''}${captionText}，转写内容：${attachment.transcriptText.trim()}`.trim();
      }

      if (documentExcerpt) {
        return `发来一个文档《${attachment.fileName}》${attachment.mimeType ? `，类型：${attachment.mimeType}` : ''}${sizeText ? `，大小：${sizeText}` : ''}${captionText}，提取内容：${documentExcerpt}`.trim();
      }

      return `发来一个文件《${attachment.fileName}》${attachment.mimeType ? `，类型：${attachment.mimeType}` : ''}${sizeText ? `，大小：${sizeText}` : ''}${captionText}`.trim();
    }

    if (attachment.kind === 'voice') {
      const durationText =
        attachment.durationMs && attachment.durationMs > 0
          ? `，时长：${formatAttachmentDuration(attachment.durationMs)}`
          : '';
      const captionText = caption ? `，补充说明：${caption}` : '';
      return buildVoiceAttachmentSummary({
        durationText,
        captionText,
        transcriptText: attachment.transcriptText,
      });
    }

    if (attachment.kind === 'contact_card') {
      return `分享了一张名片：${attachment.name}${attachment.relationship ? `，关系：${attachment.relationship}` : ''}${attachment.bio ? `，简介：${attachment.bio}` : ''}`.trim();
    }

    if (attachment.kind === 'location_card') {
      return `分享了一个位置：${attachment.title}${attachment.subtitle ? `，${attachment.subtitle}` : ''}`.trim();
    }

    if (attachment.kind === 'note_card') {
      const detailParts = [
        `分享了一条笔记：${attachment.title}`,
        attachment.excerpt ? `摘要：${attachment.excerpt}` : '',
        attachment.tags.length
          ? `标签：${attachment.tags.map((tag) => `#${tag}`).join(' ')}`
          : '',
      ].filter(Boolean);
      const captionText = caption ? `，补充说明：${caption}` : '';
      return `${detailParts.join('，')}${captionText}`.trim();
    }

    return caption
      ? `发送了一个表情包：${attachment.label ?? attachment.stickerId}，补充说明：${caption}`
      : `发送了一个表情包：${attachment.label ?? attachment.stickerId}`;
  }

  private getAttachmentFallbackText(attachment: MessageAttachment): string {
    return (
      describeAttachmentForDisplay(attachment, {
        maxChars: 160,
      }) || '附件消息'
    );
  }

  private parseAttachment(
    entity: MessageEntity,
  ): MessageAttachment | undefined {
    if (!entity.attachmentKind || !entity.attachmentPayload) {
      return undefined;
    }

    try {
      const parsed = JSON.parse(entity.attachmentPayload) as MessageAttachment;
      if (parsed.kind !== entity.attachmentKind) {
        return undefined;
      }

      return parsed;
    } catch {
      return undefined;
    }
  }

  private resolveAttachmentStorageDir(): string {
    return resolvePrimaryChatAttachmentStorageDir();
  }

  private resolvePublicApiBaseUrl(): string {
    return resolveChatPublicApiBaseUrl();
  }

  private cleanupClientMessageIdDedupe(): void {
    const now = Date.now();
    const expired: string[] = [];
    for (const [key, entry] of this.clientMessageIdDedupe.entries()) {
      if (now - entry.createdAt > this.clientMessageIdDedupeTtlMs) {
        expired.push(key);
      }
    }
    for (const key of expired) {
      this.clientMessageIdDedupe.delete(key);
    }
  }
}

function formatAttachmentSize(size: number) {
  if (!Number.isFinite(size) || size <= 0) {
    return '';
  }

  if (size >= 1024 * 1024) {
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  }

  if (size >= 1024) {
    return `${Math.round(size / 1024)} KB`;
  }

  return `${size} B`;
}

function formatAttachmentDuration(durationMs: number) {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return '';
  }

  const totalSeconds = Math.max(1, Math.round(durationMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return minutes > 0
    ? `${minutes}:${String(seconds).padStart(2, '0')}`
    : `${seconds}"`;
}

function normalizeOptionalDimension(value?: number) {
  if (!value || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }

  return Math.round(value);
}
