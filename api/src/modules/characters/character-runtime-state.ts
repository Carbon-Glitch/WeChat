import type { NpcStateVector, PersonalityProfile } from '../ai/ai.types';
import {
  buildDefaultPersonalityExtensions,
  buildInitialNpcStateVector,
  normalizeNpcStateVector,
} from '../ai/npc-state-vector';
import type { CharacterEntity } from './character.entity';

type RuntimeStateCharacter = Pick<
  CharacterEntity,
  | 'intimacyLevel'
  | 'profile'
  | 'dailyMood'
  | 'dailyEnergy'
  | 'sleepQualityLastNight'
  | 'dailyAgenda'
  | 'dailyStateGeneratedAt'
>;

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function cloneStringArray(values?: string[] | null) {
  return [...(values ?? [])];
}

function cloneUnresolvedThreads(
  values?:
    | NonNullable<PersonalityProfile['socialLedger']>['unresolvedThreads']
    | null,
) {
  return (values ?? []).map((item) => ({
    topic: item.topic,
    createdAt: item.createdAt,
    urgency: item.urgency,
  }));
}

function cloneImpressions(
  values?:
    | NonNullable<PersonalityProfile['socialLedger']>['impressions']
    | null,
) {
  return (values ?? []).map((item) => ({
    label: item.label,
    confidence: item.confidence,
    formedAt: item.formedAt,
  }));
}

function cloneSecrets(
  values?: NonNullable<PersonalityProfile['socialLedger']>['secrets'] | null,
) {
  return (values ?? []).map((item) => ({
    content: item.content,
    revealedToUser: item.revealedToUser,
    willingnessToReveal: item.willingnessToReveal,
  }));
}

function cloneStateVector(value?: Partial<NpcStateVector> | null) {
  return value ? normalizeNpcStateVector(value) : undefined;
}

export function scoreToMoodLabel(value?: number | null): string | undefined {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return undefined;
  }
  if (value >= 80) return '兴奋';
  if (value >= 65) return '不错';
  if (value >= 45) return '平静';
  if (value >= 25) return '有点累';
  return '很累';
}

export function buildDailyStateFromEntityColumns(
  character: RuntimeStateCharacter,
) {
  const hasState =
    typeof character.dailyMood === 'number' ||
    typeof character.dailyEnergy === 'number' ||
    typeof character.sleepQualityLastNight === 'number' ||
    Boolean(character.dailyAgenda?.length);
  if (!hasState) {
    return undefined;
  }
  const agenda = (character.dailyAgenda ?? []).map((item) => {
    const timeWindow =
      typeof item.hourStart === 'number' && typeof item.hourEnd === 'number'
        ? `${item.hourStart}:00-${item.hourEnd}:00`
        : '';
    const location = item.location?.trim() ? ` @ ${item.location.trim()}` : '';
    return `${timeWindow ? `${timeWindow} ` : ''}${item.activity}${location}`.trim();
  });
  return {
    dailyMood: scoreToMoodLabel(character.dailyMood) ?? '平静',
    dailyEnergy: clamp((character.dailyEnergy ?? 60) / 100, 0, 1),
    dailyAgenda: agenda,
    sleepQuality: clamp((character.sleepQualityLastNight ?? 70) / 100, 0, 1),
    updatedAt:
      character.dailyStateGeneratedAt?.toISOString() ??
      new Date().toISOString(),
  };
}

export function clonePersonalityProfile(
  profile: PersonalityProfile,
): PersonalityProfile {
  return {
    ...profile,
    expertDomains: cloneStringArray(profile.expertDomains),
    scenePrompts: profile.scenePrompts
      ? { ...profile.scenePrompts }
      : undefined,
    traits: {
      ...profile.traits,
      speechPatterns: cloneStringArray(profile.traits?.speechPatterns),
      catchphrases: cloneStringArray(profile.traits?.catchphrases),
      topicsOfInterest: cloneStringArray(profile.traits?.topicsOfInterest),
    },
    identity: profile.identity ? { ...profile.identity } : undefined,
    behavioralPatterns: profile.behavioralPatterns
      ? {
          ...profile.behavioralPatterns,
          taboos: cloneStringArray(profile.behavioralPatterns.taboos),
          quirks: cloneStringArray(profile.behavioralPatterns.quirks),
        }
      : undefined,
    cognitiveBoundaries: profile.cognitiveBoundaries
      ? { ...profile.cognitiveBoundaries }
      : undefined,
    reasoningConfig: profile.reasoningConfig
      ? { ...profile.reasoningConfig }
      : undefined,
    memory: profile.memory
      ? {
          ...profile.memory,
          // Runtime migration: copy legacy memorySummary into memory.recentSummary
          // if recentSummary is empty. This allows read-side to use memory.recentSummary
          // as the single source of truth while keeping backward compatibility.
          recentSummary:
            profile.memory.recentSummary?.trim() ||
            profile.memorySummary?.trim() ||
            '',
        }
      : profile.memorySummary?.trim()
        ? {
            coreMemory: profile.memorySummary.trim(),
            recentSummary: profile.memorySummary.trim(),
            forgettingCurve: 70,
          }
        : undefined,
    realWorldContext: profile.realWorldContext
      ? {
          ...profile.realWorldContext,
          sceneOverlays: profile.realWorldContext.sceneOverlays
            ? { ...profile.realWorldContext.sceneOverlays }
            : undefined,
          signalTitles: cloneStringArray(profile.realWorldContext.signalTitles),
        }
      : undefined,
    wechatSyncImport: profile.wechatSyncImport
      ? (JSON.parse(
          JSON.stringify(profile.wechatSyncImport),
        ) as PersonalityProfile['wechatSyncImport'])
      : undefined,
    stateVector: cloneStateVector(profile.stateVector),
    expressionPersonality: profile.expressionPersonality
      ? {
          ...profile.expressionPersonality,
          momentStyle: {
            ...profile.expressionPersonality.momentStyle,
            preferredHours: [
              ...profile.expressionPersonality.momentStyle.preferredHours,
            ],
          },
          chatHabits: { ...profile.expressionPersonality.chatHabits },
          vulnerabilityTriggers: cloneStringArray(
            profile.expressionPersonality.vulnerabilityTriggers,
          ),
        }
      : undefined,
    growthArc: profile.growthArc
      ? {
          ...profile.growthArc,
          currentGoals: cloneStringArray(profile.growthArc.currentGoals),
          currentStruggles: cloneStringArray(
            profile.growthArc.currentStruggles,
          ),
        }
      : undefined,
    socialLedger: profile.socialLedger
      ? {
          ...profile.socialLedger,
          unresolvedThreads: cloneUnresolvedThreads(
            profile.socialLedger.unresolvedThreads,
          ),
          impressions: cloneImpressions(profile.socialLedger.impressions),
          secrets: cloneSecrets(profile.socialLedger.secrets),
        }
      : undefined,

  };
}

export function materializeCharacterRuntimeProfile(
  character: RuntimeStateCharacter,
): PersonalityProfile | undefined {
  if (!character.profile) {
    return undefined;
  }

  const profile = clonePersonalityProfile(character.profile);
  const defaults = buildDefaultPersonalityExtensions({
    name: profile.name,
    intimacyLevel: character.intimacyLevel,
  });

  profile.stateVector = normalizeNpcStateVector(
    profile.stateVector,
    buildInitialNpcStateVector({ intimacyLevel: character.intimacyLevel }),
  );
  profile.stateUpdatedAt =
    profile.stateUpdatedAt ??
    character.dailyStateGeneratedAt?.toISOString() ??
    new Date().toISOString();
  profile.expressionPersonality = {
    momentStyle: {
      ...(defaults.expressionPersonality?.momentStyle ?? {
        imageTextRatio: 'balanced',
        preferredHours: [9, 12, 18, 21],
        visibilityDefault: 'all',
      }),
      ...(profile.expressionPersonality?.momentStyle ?? {}),
      preferredHours: profile.expressionPersonality?.momentStyle?.preferredHours
        ?.length
        ? [...profile.expressionPersonality.momentStyle.preferredHours]
        : [
            ...((defaults.expressionPersonality?.momentStyle
              ?.preferredHours as number[]) ?? [9, 12, 18, 21]),
          ],
    },
    chatHabits: {
      ...(defaults.expressionPersonality?.chatHabits ?? {
        retractProbability: 0.1,
        typingThenCancelProbability: 0.16,
        burstSendProbability: 0.2,
        editWithinSeconds: 0,
      }),
      ...(profile.expressionPersonality?.chatHabits ?? {}),
    },
    vulnerabilityTriggers: profile.expressionPersonality?.vulnerabilityTriggers
      ?.length
      ? [...profile.expressionPersonality.vulnerabilityTriggers]
      : cloneStringArray(defaults.expressionPersonality?.vulnerabilityTriggers),
  };
  profile.growthArc = {
    ...(defaults.growthArc ?? {
      currentStage: 'stranger',
      stageProgress: 0,
      currentGoals: [],
      currentStruggles: [],
    }),
    ...(profile.growthArc ?? {}),
    currentGoals: profile.growthArc?.currentGoals?.length
      ? [...profile.growthArc.currentGoals]
      : cloneStringArray(defaults.growthArc?.currentGoals),
    currentStruggles: profile.growthArc?.currentStruggles?.length
      ? [...profile.growthArc.currentStruggles]
      : cloneStringArray(defaults.growthArc?.currentStruggles),
  };
  profile.socialLedger = {
    ...(defaults.socialLedger ?? {
      unresolvedThreads: [],
      impressions: [],
      secrets: [],
    }),
    ...(profile.socialLedger ?? {}),
    unresolvedThreads: profile.socialLedger?.unresolvedThreads?.length
      ? cloneUnresolvedThreads(profile.socialLedger.unresolvedThreads)
      : cloneUnresolvedThreads(defaults.socialLedger?.unresolvedThreads),
    impressions: profile.socialLedger?.impressions?.length
      ? cloneImpressions(profile.socialLedger.impressions)
      : cloneImpressions(defaults.socialLedger?.impressions),
    secrets: profile.socialLedger?.secrets?.length
      ? cloneSecrets(profile.socialLedger.secrets)
      : cloneSecrets(defaults.socialLedger?.secrets),
  };
  return profile;
}


