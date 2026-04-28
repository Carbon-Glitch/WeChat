import { useEffect, useRef, useState, type TouchEvent as ReactTouchEvent } from "react";
import { Link } from "@tanstack/react-router";
import { BellOff, CheckCheck, Circle, Pin, Trash2 } from "lucide-react";
import { cn } from "@yinjie/ui";
import { getConversations } from "@yinjie/contracts";
import { AvatarChip } from "../../components/avatar-chip";
import { useLocalChatMessageActionState } from "./local-chat-message-actions";
import {
  getConversationPreviewParts,
  getConversationVisibleLastMessage,
} from "../../lib/conversation-preview";
import { isPersistedGroupConversation } from "../../lib/conversation-route";
import { formatConversationTimestamp } from "../../lib/format";

export type ConversationListEntry = Awaited<
  ReturnType<typeof getConversations>
>[number];

const SWIPE_ACTION_BUTTON_WIDTH = 68;

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

export function canConversationBeMarkedUnread(conversation: ConversationListEntry) {
  return (
    conversation.unreadCount === 0 &&
    conversation.lastMessage?.senderType === "character"
  );
}

export function ConversationListItemLink({
  conversation,
  localMessageActionState,
  open,
  pending = false,
  onOpenChange,
  onTogglePinned,
  onToggleMuted,
  onToggleReadState,
  onHide,
  className,
}: {
  conversation: ConversationListEntry;
  localMessageActionState: ReturnType<typeof useLocalChatMessageActionState>;
  open: boolean;
  pending?: boolean;
  onOpenChange: (open: boolean) => void;
  onTogglePinned: () => void;
  onToggleMuted: () => void;
  onToggleReadState?: () => void;
  onHide: () => void;
  className?: string;
}) {
  const gestureRef = useRef<{
    startX: number;
    startY: number;
    initialOffset: number;
    dragging: boolean;
  } | null>(null);
  const showReadAction =
    conversation.unreadCount > 0 || canConversationBeMarkedUnread(conversation);
  const swipeActionWidth = (showReadAction ? 4 : 3) * SWIPE_ACTION_BUTTON_WIDTH;
  const readActionLabel = conversation.unreadCount > 0 ? "标已读" : "标未读";
  const muteActionClassName = conversation.isMuted
    ? "bg-[#07c160]"
    : "bg-[#9aa0a6]";
  const [swipeOffset, setSwipeOffset] = useState(open ? -swipeActionWidth : 0);
  const swipeOffsetRef = useRef(swipeOffset);
  const hasUnreadMessages = conversation.unreadCount > 0;
  const isPinned = conversation.isPinned;
  const isGroupConversation = isPersistedGroupConversation(conversation);
  const showMutedUnreadDot = conversation.isMuted && hasUnreadMessages;
  const visibleLastMessage = getConversationVisibleLastMessage(
    conversation,
    localMessageActionState,
  );
  const preview = getConversationPreviewParts(
    conversation,
    localMessageActionState,
    {
      emptyText: "从这里开始第一句问候",
    },
  );

  const updateSwipeOffset = (nextOffset: number) => {
    swipeOffsetRef.current = nextOffset;
    setSwipeOffset(nextOffset);
  };

  useEffect(() => {
    if (!gestureRef.current?.dragging) {
      const nextOffset = open ? -swipeActionWidth : 0;
      swipeOffsetRef.current = nextOffset;
      setSwipeOffset(nextOffset);
    }
  }, [open, swipeActionWidth]);

  const handleTouchStart = (event: ReactTouchEvent<HTMLDivElement>) => {
    if (pending) {
      return;
    }

    const touch = event.touches[0];
    if (!touch) {
      return;
    }

    gestureRef.current = {
      startX: touch.clientX,
      startY: touch.clientY,
      initialOffset: open ? -swipeActionWidth : 0,
      dragging: true,
    };
  };

  const handleTouchMove = (event: ReactTouchEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture?.dragging) {
      return;
    }

    const touch = event.touches[0];
    if (!touch) {
      return;
    }

    const deltaX = touch.clientX - gesture.startX;
    const deltaY = touch.clientY - gesture.startY;
    if (Math.abs(deltaY) > 14 && Math.abs(deltaY) > Math.abs(deltaX)) {
      gestureRef.current = null;
      updateSwipeOffset(open ? -swipeActionWidth : 0);
      return;
    }

    const nextOffset = clamp(
      gesture.initialOffset + deltaX,
      -swipeActionWidth,
      0,
    );
    if (Math.abs(deltaX) > 6) {
      event.preventDefault();
    }
    updateSwipeOffset(nextOffset);
  };

  const handleTouchEnd = () => {
    const gesture = gestureRef.current;
    if (!gesture) {
      return;
    }

    gestureRef.current = null;
    const shouldOpen = swipeOffsetRef.current <= -swipeActionWidth / 2;
    updateSwipeOffset(shouldOpen ? -swipeActionWidth : 0);
    onOpenChange(shouldOpen);
  };

  const content = (
    <div
      className={cn(
        "flex items-center gap-2.5 px-4 py-2.5",
        isPinned
          ? "bg-[#f5f5f5]"
          : "bg-[color:var(--bg-canvas-elevated)]",
      )}
    >
      <AvatarChip
        name={conversation.title}
        src={conversation.avatar}
        size="wechat"
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] font-normal leading-[1.25] text-[color:var(--text-primary)]">
              {conversation.title}
            </div>
            <div className="mt-0.5 truncate text-[11px] leading-[1.35] text-[color:var(--text-muted)]">
              {preview.prefix}
              {preview.text}
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-0.5">
            <div className="text-[9px] text-[color:var(--text-dim)]">
              {formatConversationTimestamp(
                visibleLastMessage?.createdAt ??
                  conversation.lastMessage?.createdAt ??
                  conversation.updatedAt,
              )}
            </div>
            <div className="flex min-h-[18px] items-center gap-1">
              {conversation.isMuted ? (
                <BellOff
                  size={11}
                  className="text-[color:var(--text-dim)]"
                  aria-label="消息免打扰"
                />
              ) : null}
              {hasUnreadMessages ? (
                showMutedUnreadDot ? (
                  <div
                    className="h-2 w-2 rounded-full bg-[#b8b8b8]"
                    aria-label="有未读消息"
                  />
                ) : (
                  <div
                    className={cn(
                      "flex min-h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#fa5151] px-1 text-[9px] leading-none text-white shadow-[0_4px_12px_rgba(250,81,81,0.18)]",
                      conversation.unreadCount > 9 ? "min-w-[22px]" : undefined,
                    )}
                  >
                    {conversation.unreadCount > 99
                      ? "99+"
                      : conversation.unreadCount}
                  </div>
                )
              ) : isPinned ? (
                <Pin
                  size={10}
                  className="text-[color:var(--text-dim)]"
                  aria-label="置顶聊天"
                />
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  const linkClassName = cn(
    "relative block transition-transform duration-[var(--motion-fast)] ease-[var(--ease-standard)]",
    pending ? "pointer-events-none opacity-70" : "",
  );

  const contentLink = isGroupConversation ? (
    <Link
      to="/group/$groupId"
      params={{ groupId: conversation.id }}
      search={{}}
      className={linkClassName}
      style={{ transform: `translateX(${swipeOffset}px)` }}
      onClick={(event) => {
        if (open || swipeOffset !== 0) {
          event.preventDefault();
          updateSwipeOffset(0);
          onOpenChange(false);
        }
      }}
    >
      {content}
    </Link>
  ) : (
    <Link
      to="/chat/$conversationId"
      params={{ conversationId: conversation.id }}
      search={{}}
      className={linkClassName}
      style={{ transform: `translateX(${swipeOffset}px)` }}
      onClick={(event) => {
        if (open || swipeOffset !== 0) {
          event.preventDefault();
          updateSwipeOffset(0);
          onOpenChange(false);
        }
      }}
    >
      {content}
    </Link>
  );

  return (
    <div
      className={cn("relative overflow-hidden bg-[#c4c7cc]", className)}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      <div className="absolute inset-y-0 right-0 flex">
        <button
          type="button"
          onClick={onTogglePinned}
          className="flex w-[68px] items-center justify-center bg-[#c4c7cc] text-white active:brightness-[0.96]"
        >
          <div className="flex flex-col items-center gap-0.5 text-[9px]">
            <Pin size={13} />
            <span>{conversation.isPinned ? "取消置顶" : "置顶"}</span>
          </div>
        </button>
        <button
          type="button"
          onClick={onToggleMuted}
          className={cn(
            "flex w-[68px] items-center justify-center text-white active:brightness-[0.96]",
            muteActionClassName,
          )}
        >
          <div className="flex flex-col items-center gap-0.5 text-[9px]">
            <BellOff size={13} />
            <span>{conversation.isMuted ? "取消免打扰" : "免打扰"}</span>
          </div>
        </button>
        {showReadAction ? (
          <button
            type="button"
            onClick={onToggleReadState}
            className="flex w-[68px] items-center justify-center bg-[#5b8efc] text-white active:brightness-[0.96]"
          >
            <div className="flex flex-col items-center gap-0.5 text-[9px]">
              {conversation.unreadCount > 0 ? (
                <CheckCheck size={13} />
              ) : (
                <Circle size={13} />
              )}
              <span>{readActionLabel}</span>
            </div>
          </button>
        ) : null}
        <button
          type="button"
          onClick={onHide}
          className="flex w-[68px] items-center justify-center bg-[#fa5151] text-white active:brightness-[0.96]"
        >
          <div className="flex flex-col items-center gap-0.5 text-[9px]">
            <Trash2 size={13} />
            <span>删除</span>
          </div>
        </button>
      </div>
      {contentLink}
    </div>
  );
}
