import {
  isLikelyAvatarImageSource,
  normalizeCharacterAvatarVisualProfile,
  shouldAutoGenerateCharacterAvatar,
} from './character-avatar.types';

describe('character avatar types helpers', () => {
  it('keeps non-photo avatar kinds instead of collapsing them to portrait defaults', () => {
    expect(
      normalizeCharacterAvatarVisualProfile({
        avatarKind: 'pet',
      }).avatarKind,
    ).toBe('pet');
    expect(
      normalizeCharacterAvatarVisualProfile({
        avatarKind: 'object',
      }).avatarKind,
    ).toBe('object');
    expect(
      normalizeCharacterAvatarVisualProfile({
        avatarKind: 'anime',
      }).avatarKind,
    ).toBe('anime');
    expect(
      normalizeCharacterAvatarVisualProfile({
        avatarKind: 'landscape',
      }).avatarKind,
    ).toBe('landscape');
    expect(
      normalizeCharacterAvatarVisualProfile({
        avatarKind: 'minimal',
      }).avatarKind,
    ).toBe('minimal');
  });

  it('treats real image sources as already valid avatars', () => {
    expect(isLikelyAvatarImageSource('/api/character-assets/example.svg')).toBe(
      true,
    );
    expect(
      isLikelyAvatarImageSource('https://cdn.example.com/avatar.png'),
    ).toBe(true);
    expect(shouldAutoGenerateCharacterAvatar('🐈')).toBe(true);
    expect(shouldAutoGenerateCharacterAvatar('')).toBe(true);
    expect(
      shouldAutoGenerateCharacterAvatar('/api/character-assets/example.svg'),
    ).toBe(false);
  });
});
