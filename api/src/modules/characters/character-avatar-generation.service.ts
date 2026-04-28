import { Injectable, Logger } from '@nestjs/common';
import { writeFile } from 'node:fs/promises';
import { AiOrchestratorService } from '../ai/ai-orchestrator.service';
import type { NeedDiscoveryGeneratedCharacterDraft } from '../need-discovery/need-discovery.types';

const CHARACTER_AVATAR_ASSET_ROUTE = '/api/character-assets';

@Injectable()
export class CharacterAvatarGenerationService {
  private readonly logger = new Logger(CharacterAvatarGenerationService.name);

  constructor(private readonly ai: AiOrchestratorService) {}

  async generateAndSaveAvatar(
    characterId: string,
    draft: NeedDiscoveryGeneratedCharacterDraft,
  ): Promise<string> {
    const prompt = this.buildAvatarPrompt(draft);
    this.logger.log(`Generating avatar for ${characterId}: ${draft.name}`);

    try {
      const generated = await this.ai.generateImage({
        prompt,
        characterId,
        size: '1024x1024',
      });

      const fileName = `char-${characterId}.png`;
      const filePath = `${process.cwd()}/public/character-assets/${fileName}`;
      await writeFile(filePath, generated.buffer);
      this.logger.log(`Avatar saved: ${fileName} (${generated.buffer.length} bytes)`);

      return `${CHARACTER_AVATAR_ASSET_ROUTE}/${fileName}`;
    } catch (error) {
      this.logger.error(
        `Failed to generate avatar for ${characterId}: ${error instanceof Error ? error.message : String(error)}`,
      );
      // Fallback to emoji avatar
      return draft.avatar || '🙂';
    }
  }

  private buildAvatarPrompt(draft: NeedDiscoveryGeneratedCharacterDraft): string {
    const parts: string[] = [
      'A high-quality portrait headshot',
      'anime art style',
      'clean soft gradient background',
      'front-facing',
      'shoulders up',
      'expressive eyes',
    ];

    // Add character-specific visual cues
    if (draft.emotionalTone === 'playful' || draft.emotionalTone === 'energetic') {
      parts.push('bright energetic expression');
    } else if (draft.emotionalTone === 'melancholic' || draft.emotionalTone === 'serious') {
      parts.push('subtle serious expression');
    } else if (draft.emotionalTone === 'sarcastic' || draft.emotionalTone === 'chaotic') {
      parts.push('mischievous smirk');
    } else {
      parts.push('natural relaxed expression');
    }

    // Add occupation/style hints
    if (draft.occupation) {
      parts.push(`dressed as ${draft.occupation}`);
    }

    // Hidden identity hint (subtle)
    if (draft.hiddenIdentity && draft.hiddenIdentity !== '无') {
      parts.push('mysterious aura, intriguing gaze');
    }

    // Gender/color hint from name or narrative
    const nameLower = draft.name.toLowerCase();
    if (nameLower.includes('男') || /boy|guy|man/i.test(draft.narrativeHook)) {
      parts.push('male character');
    } else if (nameLower.includes('女') || /girl|woman|she|her/i.test(draft.narrativeHook)) {
      parts.push('female character');
    }

    // Style consistency
    parts.push('consistent anime illustration style');
    parts.push('suitable for a messaging app avatar');

    return parts.join(', ');
  }
}
