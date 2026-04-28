import {
  materializeCharacterRuntimeProfile,
  syncLegacyDailyStateProjection,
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
      memorySummary: '',
      dailyState: {
        dailyMood: '平静',
        dailyEnergy: 0.66,
        dailyAgenda: ['18:00 下班回家'],
        sleepQuality: 0.72,
        updatedAt: '2026-04-28T10:00:00.000Z',
      },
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
    expect(runtimeProfile?.dailyState?.dailyMood).toBe('平静');
    expect(runtimeProfile?.dailyState?.dailyAgenda).toEqual(['18:00 下班回家']);

    runtimeProfile?.dailyState?.dailyAgenda.push('22:00 散步');
    expect(character.profile.dailyState?.dailyAgenda).toEqual([
      '18:00 下班回家',
    ]);
  });

  it('falls back to legacy daily state and syncs the projection back to top-level columns', () => {
    const character = buildCharacterFixture();
    delete character.profile.dailyState;

    const runtimeProfile = materializeCharacterRuntimeProfile(character);

    expect(runtimeProfile?.dailyState).toEqual({
      dailyMood: '兴奋',
      dailyEnergy: 0.41,
      dailyAgenda: ['18:00-19:00 回家'],
      sleepQuality: 0.76,
      updatedAt: '2026-04-28T09:00:00.000Z',
    });

    character.profile = runtimeProfile as CharacterEntity['profile'];
    character.profile.dailyState = {
      dailyMood: '很累',
      dailyEnergy: 0.22,
      dailyAgenda: ['回去就睡'],
      sleepQuality: 0.81,
      updatedAt: '2026-04-28T11:30:00.000Z',
    };
    syncLegacyDailyStateProjection(character);

    expect(character.dailyMood).toBe(18);
    expect(character.dailyEnergy).toBe(22);
    expect(character.sleepQualityLastNight).toBe(81);
    expect(character.dailyStateGeneratedAt?.toISOString()).toBe(
      '2026-04-28T11:30:00.000Z',
    );
  });
});
