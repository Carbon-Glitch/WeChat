export type CharacterAvatarPresentation =
  | 'feminine'
  | 'masculine'
  | 'androgynous'
  | 'neutral';

export type CharacterAvatarAgeBand =
  | 'teen'
  | 'young_adult'
  | 'adult'
  | 'mature';

export type CharacterAvatarKind =
  | 'photo'
  | 'pet'
  | 'object'
  | 'anime'
  | 'landscape'
  | 'minimal';

export type CharacterAvatarVisualProfile = {
  avatarKind: CharacterAvatarKind;
  presentation: CharacterAvatarPresentation;
  ageBand: CharacterAvatarAgeBand;
  hairColor: string;
  hairStyle: string;
  outfitStyle: string;
  vibeKeywords: string[];
  notableFeatures: string[];
  avatarPrompt: string;
};

export type CharacterAvatarSeedInput = {
  characterId: string;
  name: string;
  relationship?: string | null;
  relationshipType?: string | null;
  sourceType?: string | null;
  sourceKey?: string | null;
  expertDomains?: string[] | null;
  occupation?: string | null;
  background?: string | null;
  motivation?: string | null;
  worldview?: string | null;
  emotionalTone?: string | null;
  hiddenIdentity?: string | null;
  visualProfile?: Partial<CharacterAvatarVisualProfile> | null;
};

function normalizeText(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeStringList(value: unknown, limit = 6) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item) => String(item ?? '').trim())
    .filter(Boolean)
    .slice(0, limit);
}

export function isLikelyAvatarImageSource(value: string | null | undefined) {
  const normalized = value?.trim() ?? '';
  if (!normalized) {
    return false;
  }

  return (
    normalized.startsWith('/') ||
    normalized.startsWith('./') ||
    normalized.startsWith('../') ||
    normalized.startsWith('blob:') ||
    /^https?:\/\//i.test(normalized) ||
    /^data:image\//i.test(normalized) ||
    /\.(png|jpe?g|gif|webp|avif|svg)(\?.*)?$/i.test(normalized)
  );
}

export function shouldAutoGenerateCharacterAvatar(
  avatar: string | null | undefined,
) {
  return !isLikelyAvatarImageSource(avatar);
}

export function normalizeCharacterAvatarVisualProfile(
  value: unknown,
): CharacterAvatarVisualProfile {
  const raw =
    typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)
      : {};
  const presentation = normalizeText(raw.presentation);
  const ageBand = normalizeText(raw.ageBand);

  return {
    avatarKind:
      normalizeText(raw.avatarKind) === 'pet' ||
      normalizeText(raw.avatarKind) === 'object' ||
      normalizeText(raw.avatarKind) === 'anime' ||
      normalizeText(raw.avatarKind) === 'landscape' ||
      normalizeText(raw.avatarKind) === 'minimal'
        ? (normalizeText(raw.avatarKind) as CharacterAvatarKind)
        : 'photo',
    presentation:
      presentation === 'feminine' ||
      presentation === 'masculine' ||
      presentation === 'androgynous'
        ? presentation
        : 'neutral',
    ageBand:
      ageBand === 'teen' || ageBand === 'young_adult' || ageBand === 'mature'
        ? ageBand
        : 'adult',
    hairColor: normalizeText(raw.hairColor),
    hairStyle: normalizeText(raw.hairStyle),
    outfitStyle: normalizeText(raw.outfitStyle),
    vibeKeywords: normalizeStringList(raw.vibeKeywords),
    notableFeatures: normalizeStringList(raw.notableFeatures),
    avatarPrompt: normalizeText(raw.avatarPrompt),
  };
}
