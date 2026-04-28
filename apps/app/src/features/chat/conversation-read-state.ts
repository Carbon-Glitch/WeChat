type ConversationUnreadCandidate = {
  unreadCount: number;
  lastMessage?: {
    senderType?: string | null;
  } | null;
};

export function canConversationBeMarkedUnread(
  conversation: ConversationUnreadCandidate,
) {
  return (
    conversation.unreadCount === 0 &&
    conversation.lastMessage?.senderType === "character"
  );
}
