import Constants from 'expo-constants';

export function getLegacyTokenLifetimeMinutes(): number {
  const minutes = Number(Constants.expoConfig?.extra?.LEGACY_MINUTES_LIFE_TIME_TOKEN ?? 24 * 60);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : 24 * 60;
}
