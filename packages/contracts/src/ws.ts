import type {
  ContactCardAttachment,
  FileAttachment,
  ImageAttachment,
  LocationCardAttachment,
  NoteCardAttachment,
  StickerAttachment,
  VoiceAttachment,
} from "./attachments";
import type { GroupMessage, Message } from "./chat";

export const CHAT_NAMESPACE = "/chat";

export const CHAT_EVENTS = {
  joinConversation: "join_conversation",
  sendMessage: "send_message",
  newMessage: "new_message",
  typingStart: "typing_start",
  typingStop: "typing_stop",
  conversationUpdated: "conversation_updated",
  messageRead: "message_read",
  messageRetracted: "message_retracted",
  error: "error",
} as const;

export type ChatEventName = (typeof CHAT_EVENTS)[keyof typeof CHAT_EVENTS];
export type RealtimeChatMessage = Message | GroupMessage;

export interface JoinConversationPayload {
  conversationId: string;
}

export type SendMessagePayload =
  | {
      conversationId: string;
      characterId: string;
      type?: "text";
      text: string;
      clientMessageId?: string;
    }
  | {
      conversationId: string;
      characterId: string;
      type: "sticker";
      text?: string;
      sticker: {
        sourceType?: "builtin" | "custom";
        packId?: string;
        stickerId: string;
      };
      attachment?: StickerAttachment;
      clientMessageId?: string;
    }
  | {
      conversationId: string;
      characterId: string;
      type: "image";
      text?: string;
      attachment: ImageAttachment;
      clientMessageId?: string;
    }
  | {
      conversationId: string;
      characterId: string;
      type: "file";
      text?: string;
      attachment: FileAttachment;
      clientMessageId?: string;
    }
  | {
      conversationId: string;
      characterId: string;
      type: "voice";
      text?: string;
      attachment: VoiceAttachment;
      clientMessageId?: string;
    }
  | {
      conversationId: string;
      characterId: string;
      type: "contact_card";
      text?: string;
      attachment: ContactCardAttachment;
      clientMessageId?: string;
    }
  | {
      conversationId: string;
      characterId: string;
      type: "location_card";
      text?: string;
      attachment: LocationCardAttachment;
      clientMessageId?: string;
    }
  | {
      conversationId: string;
      characterId: string;
      type: "note_card";
      text?: string;
      attachment: NoteCardAttachment;
      clientMessageId?: string;
    };

export interface TypingPayload {
  conversationId: string;
  characterId: string;
  stage?: "reply" | "follow_up" | "hesitation" | "image_generation";
}

export interface ConversationUpdatedPayload {
  id: string;
  type: "direct" | "group";
  title: string;
  participants: string[];
}

export interface MessageReadPayload {
  conversationId: string;
  characterId: string;
  messageId?: string;
  readAt: string;
}

export interface MessageRetractedPayload {
  conversationId: string;
  messageId: string;
  retractedAt: string;
}

export interface ChatErrorPayload {
  message: string;
}
