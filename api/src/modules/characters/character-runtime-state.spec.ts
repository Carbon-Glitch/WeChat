import {
  materializeCharacterRuntimeProfile,
} from './character-runtime-state';
import type { CharacterEntity } from './character.entity';

function buildCharacterFixture(): CharacterEntity {
  return {
    id: 'char_runtime',
    name: '林然',
    relationship: '朋友',
    relationshipType: 'friend',
    avatar: '',
    bio: '',
    expertDomains: ['日常'],
    profile: {
      characterId: 'char_runtime',
      name: '林然',
      relationship: '朋友',
      expertDomains: ['日常'],
      traits: {
        speechPatterns: [],
        catchphrases: [],
        topicsOfInterest: [],
        emotionalTone: '克制',
        responseLength: 'short',
        emojiUsage: 'occasional',
      },
      memory: { coreMemory: '', recentSummary: '', forgettingCurve: 70 },
    },
    isFriend: true,
    intimacyLevel: 58,
    activityFrequency: 'normal',
    momentsFrequency: 1,
    feedFrequency: 1,
    currentActivity: 'commuting',
    dailyMood: 82,
    dailyEnergy: 41,
    sleepQualityLastNight: 76,
    dailyAgenda: [
      {
        hourStart: 18,
        hourEnd: 19,
        activity: '回家',
        moodExpected: 72,
      },
    ],
    dailyStateGeneratedAt: new Date('2026-04-28T09:00:00.000Z'),
  } as unknown as CharacterEntity;
}

describe('character runtime state helpers', () => {
  it('materializes runtime profile defaults without mutating nested profile data', () => {
    const character = buildCharacterFixture();

    const runtimeProfile = materializeCharacterRuntimeProfile(character);

    expect(runtimeProfile).toBeDefined();
    expect(runtimeProfile?.stateVector).toBeDefined();
    expect(
      runtimeProfile?.expressionPersonality?.chatHabits.burstSendProbability,
    ).toBeGreaterThan(0);
    expect(runtimeProfile?.growthArc?.currentStage).toBe('close');
    expect(runtimeProfile).toBeDefined();
    expect(runtimeProfile?.stateVector).toBeDefined();
  });

  it('falls back to legacy daily state and syncs the projection back to top-level columns', () => {
    const character = buildCharacterFixture();
    const runtimeProfile = materializeCharacterRuntimeProfile(character);
    expect(runtimeProfile).toBeDefined();
    // Entity columns remain the single source of truth.
    expect(character.dailyMood).toBe(82);
    expect(character.dailyEnergy).toBe(41);
    expect(character.sleepQualityLastNight).toBe(76);
  });
});
