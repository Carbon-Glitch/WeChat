import { Injectable, Logger } from '@nestjs/common';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { resolveApiPath } from '../../database/database-path';
import { AiOrchestratorService } from '../ai/ai-orchestrator.service';
import { CHARACTER_AVATAR_ASSET_ROUTE } from './character-avatar-assets';
import {
  type CharacterAvatarSeedInput,
  normalizeCharacterAvatarVisualProfile,
} from './character-avatar.types';

const GENERATED_ASSET_DIRECTORY = resolveApiPath(
  'public',
  'character-assets',
  'generated',
);
const GENERATED_ASSET_ROUTE = `${CHARACTER_AVATAR_ASSET_ROUTE}/generated`;
const DICEBEAR_API_BASE = 'https://api.dicebear.com/9.x';

type CharacterAvatarResult = {
  avatarUrl: string;
  defaultAvatarUrl: string;
  upgradedAvatarUrl?: string | null;
};

@Injectable()
export class CharacterAvatarGenerationService {
  private readonly logger = new Logger(CharacterAvatarGenerationService.name);

  constructor(private readonly ai: AiOrchestratorService) {}

  async ensureDefaultAvatar(input: CharacterAvatarSeedInput): Promise<string> {
    await mkdir(GENERATED_ASSET_DIRECTORY, { recursive: true });
    const fileName = `${this.buildFileStem(input.characterId)}-dicebear.svg`;
    const filePath = path.join(GENERATED_ASSET_DIRECTORY, fileName);
    const route = `${GENERATED_ASSET_ROUTE}/${fileName}`;

    if (await this.fileExists(filePath)) {
      return route;
    }

    const svg =
      (await this.fetchDiceBearSvg(input).catch((error) => {
        this.logger.warn('dicebear fetch failed, using local avatar fallback', {
          characterId: input.characterId,
          name: input.name,
          errorMessage: error instanceof Error ? error.message : String(error),
        });
        return null;
      })) ?? this.buildLocalFallbackSvg(input);

    await writeFile(filePath, svg, 'utf8');
    return route;
  }

  async tryUpgradeAvatarToPreferredStyle(
    input: CharacterAvatarSeedInput,
  ): Promise<string | null> {
    try {
      await mkdir(GENERATED_ASSET_DIRECTORY, { recursive: true });
      const generated = await this.ai.generateImage({
        prompt: this.buildPreferredAvatarPrompt(input),
        characterId: input.characterId,
        size: '1024x1024',
      });
      const fileStem = this.buildFileStem(input.characterId);
      const fileName = `${fileStem}-avatar.${generated.fileExtension}`;
      const filePath = path.join(GENERATED_ASSET_DIRECTORY, fileName);
      await writeFile(filePath, generated.buffer);
      return `${GENERATED_ASSET_ROUTE}/${fileName}`;
    } catch (error) {
      this.logger.warn('preferred avatar upgrade skipped', {
        characterId: input.characterId,
        name: input.name,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }

  async ensureAvatar(
    input: CharacterAvatarSeedInput,
    options?: { tryPreferredAvatarUpgrade?: boolean },
  ): Promise<CharacterAvatarResult> {
    const defaultAvatarUrl = await this.ensureDefaultAvatar(input);
    if (!options?.tryPreferredAvatarUpgrade) {
      return {
        avatarUrl: defaultAvatarUrl,
        defaultAvatarUrl,
        upgradedAvatarUrl: null,
      };
    }

    const upgradedAvatarUrl =
      await this.tryUpgradeAvatarToPreferredStyle(input);
    return {
      avatarUrl: upgradedAvatarUrl ?? defaultAvatarUrl,
      defaultAvatarUrl,
      upgradedAvatarUrl,
    };
  }

  private async fileExists(filePath: string) {
    try {
      const fileStat = await stat(filePath);
      return fileStat.isFile() && fileStat.size > 0;
    } catch {
      return false;
    }
  }

  private buildFileStem(characterId: string) {
    return characterId
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);
  }

  private buildDiceBearUrl(input: CharacterAvatarSeedInput) {
    const style = this.resolveDiceBearStyle(input);
    const params = new URLSearchParams({
      seed: this.buildDiceBearSeed(input),
      radius: '18',
      scale: '95',
    });
    return `${DICEBEAR_API_BASE}/${style}/svg?${params.toString()}`;
  }

  private async fetchDiceBearSvg(input: CharacterAvatarSeedInput) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);

    try {
      const response = await fetch(this.buildDiceBearUrl(input), {
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`DiceBear responded with ${response.status}`);
      }

      const svg = await response.text();
      if (!svg.includes('<svg')) {
        throw new Error('DiceBear did not return an SVG document');
      }
      return svg;
    } finally {
      clearTimeout(timeout);
    }
  }

  private buildDiceBearSeed(input: CharacterAvatarSeedInput) {
    const parts = [
      input.sourceType?.trim(),
      input.sourceKey?.trim(),
      input.relationshipType?.trim(),
      input.name.trim(),
      input.characterId.trim(),
    ].filter(Boolean);
    return parts.join(':');
  }

  private resolveDiceBearStyle(input: CharacterAvatarSeedInput) {
    const visual = normalizeCharacterAvatarVisualProfile(input.visualProfile);
    if (
      visual.avatarKind === 'object' ||
      visual.avatarKind === 'landscape' ||
      visual.avatarKind === 'minimal'
    ) {
      return 'shapes';
    }

    if (visual.avatarKind === 'anime') {
      return 'lorelei-neutral';
    }

    if (visual.presentation === 'feminine') {
      return 'lorelei-neutral';
    }

    return 'personas';
  }

  private buildPreferredAvatarPrompt(input: CharacterAvatarSeedInput) {
    const visual = normalizeCharacterAvatarVisualProfile(input.visualProfile);
    const promptParts =
      visual.avatarKind === 'pet'
        ? [
            'A believable messaging-app avatar image centered on one pet.',
            'Natural candid photo feeling.',
            'Cute but not cartoonish.',
            'No text, no watermark, no collage.',
          ]
        : visual.avatarKind === 'object'
          ? [
              'A believable messaging-app avatar image centered on one object or symbolic personal item.',
              'Tasteful composition, close framing.',
              'No text, no watermark, no collage.',
            ]
          : visual.avatarKind === 'anime'
            ? [
                'A polished anime-style avatar illustration for a messaging app profile.',
                'Bust shot or icon composition.',
                'Clean background, expressive style.',
                'No text, no watermark.',
              ]
            : visual.avatarKind === 'landscape'
              ? [
                  'A believable messaging-app avatar image focused on scenery or place.',
                  'Strong composition, atmospheric light.',
                  'No people as the main subject unless tiny and distant.',
                  'No text, no watermark.',
                ]
              : visual.avatarKind === 'minimal'
                ? [
                    'A minimal stylish avatar image for a messaging app profile.',
                    'Abstract or symbolic composition.',
                    'Clean shapes, tasteful color palette.',
                    'No text, no watermark.',
                  ]
                : [
                    'A realistic smartphone profile avatar photo of one fictional person.',
                    'Head and shoulders framing.',
                    'Natural everyday lighting.',
                    'Looks like a real WeChat avatar photo, not a studio glamour shot.',
                    'No illustration, no painting, no 3D render, no text, no watermark.',
                    'Modern casual styling.',
                  ];

    if (visual.avatarPrompt) {
      promptParts.push(visual.avatarPrompt);
    }

    if (input.occupation?.trim()) {
      promptParts.push(`Occupation vibe: ${input.occupation.trim()}.`);
    }

    if (visual.avatarKind === 'photo' && input.relationship?.trim()) {
      promptParts.push(`Social impression: ${input.relationship.trim()}.`);
    }

    if (input.emotionalTone?.trim()) {
      promptParts.push(`Mood: ${input.emotionalTone.trim()}.`);
    }

    if (visual.avatarKind === 'photo' && visual.ageBand !== 'adult') {
      promptParts.push(`Age band: ${visual.ageBand.replace(/_/g, ' ')}.`);
    }

    if (visual.avatarKind === 'photo' && visual.presentation !== 'neutral') {
      promptParts.push(`Presentation: ${visual.presentation}.`);
    }

    if (visual.avatarKind === 'photo' && visual.hairColor) {
      promptParts.push(`Hair color: ${visual.hairColor}.`);
    }

    if (visual.avatarKind === 'photo' && visual.hairStyle) {
      promptParts.push(`Hair style: ${visual.hairStyle}.`);
    }

    if (visual.outfitStyle) {
      promptParts.push(`Outfit style: ${visual.outfitStyle}.`);
    }

    if (visual.vibeKeywords.length > 0) {
      promptParts.push(`Vibe keywords: ${visual.vibeKeywords.join(', ')}.`);
    }

    if (visual.notableFeatures.length > 0) {
      promptParts.push(
        `Notable features: ${visual.notableFeatures.join(', ')}.`,
      );
    }

    if (input.expertDomains?.length) {
      promptParts.push(
        `Feels connected to ${input.expertDomains.slice(0, 3).join(', ')}.`,
      );
    }

    if (input.hiddenIdentity?.trim()) {
      promptParts.push('Subtle mysterious undertone.');
    }

    return promptParts.join(' ');
  }

  private buildLocalFallbackSvg(input: CharacterAvatarSeedInput) {
    const seed = this.buildDiceBearSeed(input);
    const palette = this.pickFallbackPalette(seed);
    const initials = this.buildInitials(input.name);
    return [
      '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256" role="img" aria-label="avatar">',
      '<defs>',
      `<linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">`,
      `<stop offset="0%" stop-color="${palette[0]}"/>`,
      `<stop offset="100%" stop-color="${palette[1]}"/>`,
      '</linearGradient>',
      '</defs>',
      '<rect width="256" height="256" rx="72" fill="url(#bg)"/>',
      `<text x="128" y="146" text-anchor="middle" font-size="88" font-family="Arial, Helvetica, sans-serif" font-weight="700" fill="rgba(255,255,255,0.92)">${this.escapeXml(initials)}</text>`,
      '</svg>',
    ].join('');
  }

  private pickFallbackPalette(seed: string) {
    const palettes = [
      ['#7C8CF8', '#50C9C3'],
      ['#FF8C69', '#FFB86B'],
      ['#61C7B5', '#377DFF'],
      ['#E07BE0', '#6E8EFB'],
      ['#6BCB77', '#4D96FF'],
      ['#FF6B6B', '#C77DFF'],
    ] as const;
    let hash = 0;
    for (const character of seed) {
      hash = (hash * 33 + (character.codePointAt(0) ?? 0)) >>> 0;
    }
    return palettes[hash % palettes.length] ?? palettes[0];
  }

  private buildInitials(name: string) {
    const trimmed = name.trim();
    if (!trimmed) {
      return 'NPC';
    }

    const chars = Array.from(trimmed.replace(/\s+/g, ''));
    return chars.slice(0, Math.min(chars.length, 2)).join('').toUpperCase();
  }

  private escapeXml(value: string) {
    return value
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&apos;');
  }
}
