import { lazy } from "react";

function lazyRoute<T extends Record<string, React.ComponentType<unknown>>>(
  factory: () => Promise<T>,
  exportName: keyof T,
) {
  return lazy(async () => {
    const mod = await factory();
    return { default: mod[exportName] as React.ComponentType<unknown> };
  });
}

import {
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
} from "@tanstack/react-router";
import { RootLayout } from "./features/shell/root-layout";
import { useWorldOwnerStore } from "./store/world-owner-store";

// 核心 Tab 页面同步加载，消除切换闪屏
import { ChatListPage } from "./routes/chat-list-page";
import { ContactsPage } from "./routes/contacts-page";
import { DiscoverPage } from "./routes/discover-page";
import { ProfilePage } from "./routes/profile-page";

const SplashPage = lazyRoute(() => import("./routes/splash-page"), "SplashPage");

const WelcomePage = lazyRoute(() => import("./routes/welcome-page"), "WelcomePage");

const MomentsPage = lazyRoute(() => import("./routes/moments-page"), "MomentsPage");

const MobileMomentsPublishPage = lazyRoute(() => import("./routes/mobile-moments-publish-page"), "MobileMomentsPublishPage");

const FriendMomentsPage = lazyRoute(() => import("./routes/friend-moments-page"), "FriendMomentsPage");

const MobileFriendMomentsPage = lazyRoute(() => import("./routes/mobile-friend-moments-page"), "MobileFriendMomentsPage");

const LegacyFriendMomentsRedirectPage = lazyRoute(() => import("./routes/legacy-friend-moments-redirect-page"), "LegacyFriendMomentsRedirectPage");

const FeedPage = lazyRoute(() => import("./routes/feed-page"), "FeedPage");

const ChannelsPage = lazyRoute(() => import("./routes/channels-page"), "ChannelsPage");

const ChannelAuthorPage = lazyRoute(() => import("./routes/channel-author-page"), "ChannelAuthorPage");

const SearchPage = lazyRoute(() => import("./routes/search-page"), "SearchPage");

const GamesPage = lazyRoute(() => import("./routes/games-page"), "GamesPage");

const MiniProgramsPage = lazyRoute(() => import("./routes/mini-programs-page"), "MiniProgramsPage");

const DiscoverEncounterPage = lazyRoute(() => import("./routes/discover-encounter-page"), "DiscoverEncounterPage");

const DiscoverScenePage = lazyRoute(() => import("./routes/discover-scene-page"), "DiscoverScenePage");

const DiscoverFeedPage = lazyRoute(() => import("./routes/discover-feed-page"), "DiscoverFeedPage");

const DiscoverChannelsPage = lazyRoute(() => import("./routes/channels-page"), "ChannelsPage");

const StarredFriendsPage = lazyRoute(() => import("./routes/starred-friends-page"), "StarredFriendsPage");

const WorldCharactersPage = lazyRoute(() => import("./routes/world-characters-page"), "WorldCharactersPage");

const OfficialAccountsPage = lazyRoute(() => import("./routes/official-accounts-page"), "OfficialAccountsPage");

const GroupContactsPage = lazyRoute(() => import("./routes/group-contacts-page"), "GroupContactsPage");

const TagsPage = lazyRoute(() => import("./routes/tags-page"), "TagsPage");

const OfficialAccountDetailPage = lazyRoute(() => import("./routes/official-account-detail-page"), "OfficialAccountDetailPage");

const OfficialAccountArticlePage = lazyRoute(() => import("./routes/official-account-article-page"), "OfficialAccountArticlePage");

const OfficialAccountServicePage = lazyRoute(() => import("./routes/official-account-service-page"), "OfficialAccountServicePage");

const SubscriptionInboxPage = lazyRoute(() => import("./routes/subscription-inbox-page"), "SubscriptionInboxPage");

const ProfileSettingsPage = lazyRoute(() => import("./routes/profile-settings-page"), "ProfileSettingsPage");

const DesktopMobilePage = lazyRoute(() => import("./routes/desktop-mobile-page"), "DesktopMobilePage");

const DesktopChatFilesPage = lazyRoute(() => import("./routes/desktop-chat-files-page"), "DesktopChatFilesPage");

const DesktopChatHistoryPage = lazyRoute(() => import("./routes/desktop-chat-history-page"), "DesktopChatHistoryPage");

const DesktopChatImageViewerPage = lazyRoute(() => import("./routes/desktop-chat-image-viewer-page"), "DesktopChatImageViewerPage");

const DesktopChatWindowPage = lazyRoute(() => import("./routes/desktop-chat-window-page"), "DesktopChatWindowPage");

const DesktopOfficialArticleWindowPage = lazyRoute(() => import("./routes/desktop-official-article-window-page"), "DesktopOfficialArticleWindowPage");

const DesktopNoteWindowPage = lazyRoute(() => import("./routes/desktop-note-window-page"), "DesktopNoteWindowPage");

const DesktopFeedbackPage = lazyRoute(() => import("./routes/desktop-feedback-page"), "DesktopFeedbackPage");

const DesktopAddFriendPage = lazyRoute(() => import("./routes/desktop-add-friend-page"), "DesktopAddFriendPage");

const DesktopSettingsPage = lazyRoute(() => import("./routes/desktop-settings-page"), "DesktopSettingsPage");

const LiveCompanionPage = lazyRoute(() => import("./routes/live-companion-page"), "LiveCompanionPage");

const ChatRoomPage = lazyRoute(() => import("./routes/chat-room-page"), "ChatRoomPage");

const ChatVoiceCallPage = lazyRoute(() => import("./routes/chat-voice-call-page"), "ChatVoiceCallPage");

const ChatVideoCallPage = lazyRoute(() => import("./routes/chat-video-call-page"), "ChatVideoCallPage");

const GroupVoiceCallPage = lazyRoute(() => import("./routes/group-voice-call-page"), "GroupVoiceCallPage");

const GroupVideoCallPage = lazyRoute(() => import("./routes/group-video-call-page"), "GroupVideoCallPage");

const ChatBackgroundPage = lazyRoute(() => import("./routes/chat-background-page"), "ChatBackgroundPage");

const GroupChatBackgroundPage = lazyRoute(() => import("./routes/group-chat-background-page"), "GroupChatBackgroundPage");

const ChatDetailsPage = lazyRoute(() => import("./routes/chat-details-page"), "ChatDetailsPage");

const ChatMessageSearchPage = lazyRoute(() => import("./routes/chat-message-search-page"), "ChatMessageSearchPage");

const CharacterDetailPage = lazyRoute(() => import("./routes/character-detail-page"), "CharacterDetailPage");

const FriendRequestsPage = lazyRoute(() => import("./routes/friend-requests-page"), "FriendRequestsPage");

const GroupChatPage = lazyRoute(() => import("./routes/group-chat-page"), "GroupChatPage");

const GroupChatDetailsPage = lazyRoute(() => import("./routes/group-chat-details-page"), "GroupChatDetailsPage");

const GroupChatNameEditPage = lazyRoute(() => import("./routes/group-chat-edit-page"), "GroupChatNameEditPage");

const GroupChatNicknameEditPage = lazyRoute(() => import("./routes/group-chat-edit-page"), "GroupChatNicknameEditPage");

const GroupAnnouncementPage = lazyRoute(() => import("./routes/group-announcement-page"), "GroupAnnouncementPage");

const GroupQrPage = lazyRoute(() => import("./routes/group-qr-page"), "GroupQrPage");

const GroupMessageSearchPage = lazyRoute(() => import("./routes/group-message-search-page"), "GroupMessageSearchPage");

const GroupMemberAddPage = lazyRoute(() => import("./routes/group-member-picker-page"), "GroupMemberAddPage");

const GroupMemberRemovePage = lazyRoute(() => import("./routes/group-member-picker-page"), "GroupMemberRemovePage");

const CreateGroupPage = lazyRoute(() => import("./routes/create-group-page"), "CreateGroupPage");

const LegalPrivacyPage = lazyRoute(() => import("./routes/legal-privacy-page"), "LegalPrivacyPage");

const LegalTermsPage = lazyRoute(() => import("./routes/legal-terms-page"), "LegalTermsPage");

const LegalCommunityPage = lazyRoute(() => import("./routes/legal-community-page"), "LegalCommunityPage");

const rootRoute = createRootRoute({
  component: RootLayout,
});

function requireWorldReady() {
  const state = useWorldOwnerStore.getState();
  if (!state.onboardingCompleted) {
    throw redirect({ to: "/welcome" });
  }
}

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: SplashPage,
});

const welcomeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/welcome",
  component: WelcomePage,
});

const onboardingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/onboarding",
  beforeLoad: () => {
    throw redirect({ to: "/welcome", replace: true });
  },
});

const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/setup",
  beforeLoad: () => {
    throw redirect({ to: "/welcome", replace: true });
  },
});

const tabsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/tabs",
  beforeLoad: requireWorldReady,
});

const chatListRoute = createRoute({
  getParentRoute: () => tabsRoute,
  path: "/chat",
  component: ChatListPage,
});

const subscriptionInboxRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/chat/subscription-inbox",
  beforeLoad: requireWorldReady,
  component: SubscriptionInboxPage,
});

const momentsRoute = createRoute({
  getParentRoute: () => tabsRoute,
  path: "/moments",
  component: MomentsPage,
});

const friendMomentsRoute = createRoute({
  getParentRoute: () => tabsRoute,
  path: "/moments/friend/$characterId",
  component: LegacyFriendMomentsRedirectPage,
});

const mobileFriendMomentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/friend-moments/$characterId",
  beforeLoad: requireWorldReady,
  component: MobileFriendMomentsPage,
});

const desktopFriendMomentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/desktop/friend-moments/$characterId",
  beforeLoad: requireWorldReady,
  component: FriendMomentsPage,
});

const feedRoute = createRoute({
  getParentRoute: () => tabsRoute,
  path: "/feed",
  beforeLoad: () => {
    throw redirect({ to: "/tabs/discover" });
  },
  component: FeedPage,
});

const channelsRoute = createRoute({
  getParentRoute: () => tabsRoute,
  path: "/channels",
  beforeLoad: () => {
    throw redirect({ to: "/tabs/discover" });
  },
  component: ChannelsPage,
});

const channelAuthorRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/channels/authors/$authorId",
  beforeLoad: requireWorldReady,
  component: ChannelAuthorPage,
});

const searchRoute = createRoute({
  getParentRoute: () => tabsRoute,
  path: "/search",
  component: SearchPage,
});

const gamesRoute = createRoute({
  getParentRoute: () => tabsRoute,
  path: "/games",
  beforeLoad: () => {
    throw redirect({ to: "/tabs/discover" });
  },
  component: GamesPage,
});

const miniProgramsRoute = createRoute({
  getParentRoute: () => tabsRoute,
  path: "/mini-programs",
  component: MiniProgramsPage,
});

const discoverRoute = createRoute({
  getParentRoute: () => tabsRoute,
  path: "/discover",
  component: DiscoverPage,
});

const contactsRoute = createRoute({
  getParentRoute: () => tabsRoute,
  path: "/contacts",
  component: ContactsPage,
});

const profileRoute = createRoute({
  getParentRoute: () => tabsRoute,
  path: "/profile",
  component: ProfilePage,
});

const chatRoomRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/chat/$conversationId",
  beforeLoad: requireWorldReady,
  component: ChatRoomPage,
});

const chatDetailsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/chat/$conversationId/details",
  beforeLoad: requireWorldReady,
  component: ChatDetailsPage,
});

const chatVoiceCallRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/chat/$conversationId/voice-call",
  beforeLoad: requireWorldReady,
  component: ChatVoiceCallPage,
});

const chatVideoCallRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/chat/$conversationId/video-call",
  beforeLoad: requireWorldReady,
  component: ChatVideoCallPage,
});

const chatBackgroundRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/chat/$conversationId/background",
  beforeLoad: requireWorldReady,
  component: ChatBackgroundPage,
});

const chatMessageSearchRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/chat/$conversationId/search",
  beforeLoad: requireWorldReady,
  component: ChatMessageSearchPage,
});

const characterDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/character/$characterId",
  beforeLoad: requireWorldReady,
  component: CharacterDetailPage,
});

const friendRequestsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/friend-requests",
  beforeLoad: requireWorldReady,
  component: FriendRequestsPage,
});

const starredFriendsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/contacts/starred",
  beforeLoad: requireWorldReady,
  component: StarredFriendsPage,
});

const worldCharactersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/contacts/world-characters",
  beforeLoad: requireWorldReady,
  component: WorldCharactersPage,
});

const groupContactsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/contacts/groups",
  beforeLoad: requireWorldReady,
  component: GroupContactsPage,
});

const tagsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/contacts/tags",
  beforeLoad: requireWorldReady,
  component: TagsPage,
});

const officialAccountsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/contacts/official-accounts",
  beforeLoad: requireWorldReady,
  component: OfficialAccountsPage,
});

const officialAccountDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/official-accounts/$accountId",
  beforeLoad: requireWorldReady,
  component: OfficialAccountDetailPage,
});

const officialAccountArticleRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/official-accounts/articles/$articleId",
  beforeLoad: requireWorldReady,
  component: OfficialAccountArticlePage,
});

const officialAccountServiceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/official-accounts/service/$accountId",
  beforeLoad: requireWorldReady,
  component: OfficialAccountServicePage,
});

const groupChatRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/group/$groupId",
  beforeLoad: requireWorldReady,
  component: GroupChatPage,
});

const groupVoiceCallRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/group/$groupId/voice-call",
  beforeLoad: requireWorldReady,
  component: GroupVoiceCallPage,
});

const groupVideoCallRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/group/$groupId/video-call",
  beforeLoad: requireWorldReady,
  component: GroupVideoCallPage,
});

const groupChatDetailsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/group/$groupId/details",
  beforeLoad: requireWorldReady,
  component: GroupChatDetailsPage,
});

const groupChatNameEditRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/group/$groupId/edit/name",
  beforeLoad: requireWorldReady,
  component: GroupChatNameEditPage,
});

const groupChatNicknameEditRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/group/$groupId/edit/nickname",
  beforeLoad: requireWorldReady,
  component: GroupChatNicknameEditPage,
});

const groupChatBackgroundRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/group/$groupId/background",
  beforeLoad: requireWorldReady,
  component: GroupChatBackgroundPage,
});

const groupAnnouncementRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/group/$groupId/announcement",
  beforeLoad: requireWorldReady,
  component: GroupAnnouncementPage,
});

const groupQrRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/group/$groupId/qr",
  beforeLoad: requireWorldReady,
  component: GroupQrPage,
});

const groupMessageSearchRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/group/$groupId/search",
  beforeLoad: requireWorldReady,
  component: GroupMessageSearchPage,
});

const groupMemberAddRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/group/$groupId/members/add",
  beforeLoad: requireWorldReady,
  component: GroupMemberAddPage,
});

const groupMemberRemoveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/group/$groupId/members/remove",
  beforeLoad: requireWorldReady,
  component: GroupMemberRemovePage,
});

const createGroupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/group/new",
  beforeLoad: requireWorldReady,
  component: CreateGroupPage,
});

const discoverMomentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/discover/moments",
  beforeLoad: requireWorldReady,
  component: MomentsPage,
});

const discoverMomentsPublishRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/discover/moments/publish",
  beforeLoad: requireWorldReady,
  component: MobileMomentsPublishPage,
});

const discoverEncounterRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/discover/encounter",
  beforeLoad: requireWorldReady,
  component: DiscoverEncounterPage,
});

const discoverSceneRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/discover/scene",
  beforeLoad: requireWorldReady,
  component: DiscoverScenePage,
});

const discoverFeedRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/discover/feed",
  beforeLoad: () => {
    throw redirect({ to: "/tabs/discover" });
  },
  component: DiscoverFeedPage,
});

const discoverChannelsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/discover/channels",
  beforeLoad: () => {
    throw redirect({ to: "/tabs/discover" });
  },
  component: DiscoverChannelsPage,
});

const discoverGamesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/discover/games",
  beforeLoad: () => {
    throw redirect({ to: "/tabs/discover" });
  },
  component: GamesPage,
});

const discoverMiniProgramsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/discover/mini-programs",
  beforeLoad: requireWorldReady,
  component: MiniProgramsPage,
});

const profileSettingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/profile/settings",
  beforeLoad: requireWorldReady,
  component: ProfileSettingsPage,
});

const desktopMobileRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/desktop/mobile",
  beforeLoad: requireWorldReady,
  component: DesktopMobilePage,
});

const desktopChatFilesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/desktop/chat-files",
  beforeLoad: requireWorldReady,
  component: DesktopChatFilesPage,
});

const desktopChatHistoryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/desktop/chat-history",
  beforeLoad: requireWorldReady,
  component: DesktopChatHistoryPage,
});

const desktopChatImageViewerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/desktop/chat-image-viewer",
  beforeLoad: requireWorldReady,
  component: DesktopChatImageViewerPage,
});

const desktopChatWindowRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/desktop/chat-window",
  beforeLoad: requireWorldReady,
  component: DesktopChatWindowPage,
});

const desktopOfficialArticleWindowRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/desktop/official-article-window",
  beforeLoad: requireWorldReady,
  component: DesktopOfficialArticleWindowPage,
});

const desktopNoteWindowRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/desktop/note-window",
  beforeLoad: requireWorldReady,
  component: DesktopNoteWindowPage,
});

const desktopFeedbackRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/desktop/feedback",
  beforeLoad: requireWorldReady,
  component: DesktopFeedbackPage,
});

const desktopAddFriendRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/desktop/add-friend",
  beforeLoad: requireWorldReady,
  component: DesktopAddFriendPage,
});

const desktopSettingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/desktop/settings",
  beforeLoad: requireWorldReady,
  component: DesktopSettingsPage,
});

const liveCompanionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/desktop/channels/live-companion",
  beforeLoad: requireWorldReady,
  component: LiveCompanionPage,
});

const legalPrivacyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/legal/privacy",
  component: LegalPrivacyPage,
});

const legalTermsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/legal/terms",
  component: LegalTermsPage,
});

const legalCommunityRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/legal/community",
  component: LegalCommunityPage,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  welcomeRoute,
  onboardingRoute,
  setupRoute,
  tabsRoute.addChildren([
    chatListRoute,
    momentsRoute,
    friendMomentsRoute,
    feedRoute,
    channelsRoute,
    searchRoute,
    gamesRoute,
    miniProgramsRoute,
    discoverRoute,
    contactsRoute,
    profileRoute,
  ]),
  channelAuthorRoute,
  subscriptionInboxRoute,
  chatRoomRoute,
  chatDetailsRoute,
  chatVoiceCallRoute,
  chatVideoCallRoute,
  chatBackgroundRoute,
  chatMessageSearchRoute,
  characterDetailRoute,
  friendRequestsRoute,
  starredFriendsRoute,
  worldCharactersRoute,
  groupContactsRoute,
  tagsRoute,
  officialAccountsRoute,
  officialAccountDetailRoute,
  officialAccountArticleRoute,
  officialAccountServiceRoute,
  groupChatRoute,
  groupVoiceCallRoute,
  groupVideoCallRoute,
  groupChatDetailsRoute,
  groupChatNameEditRoute,
  groupChatNicknameEditRoute,
  groupChatBackgroundRoute,
  groupAnnouncementRoute,
  groupQrRoute,
  groupMessageSearchRoute,
  groupMemberAddRoute,
  groupMemberRemoveRoute,
  createGroupRoute,
  discoverMomentsRoute,
  discoverMomentsPublishRoute,
  discoverEncounterRoute,
  discoverSceneRoute,
  discoverFeedRoute,
  discoverChannelsRoute,
  discoverGamesRoute,
  discoverMiniProgramsRoute,
  profileSettingsRoute,
  desktopMobileRoute,
  mobileFriendMomentsRoute,
  desktopFriendMomentsRoute,
  desktopChatFilesRoute,
  desktopChatHistoryRoute,
  desktopChatImageViewerRoute,
  desktopChatWindowRoute,
  desktopOfficialArticleWindowRoute,
  desktopNoteWindowRoute,
  desktopFeedbackRoute,
  desktopAddFriendRoute,
  desktopSettingsRoute,
  liveCompanionRoute,
  legalPrivacyRoute,
  legalTermsRoute,
  legalCommunityRoute,
]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
