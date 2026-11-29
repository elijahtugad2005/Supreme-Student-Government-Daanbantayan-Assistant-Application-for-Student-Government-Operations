/**
 * Centralized Application Feature Flags.
 * Toggle a boolean here to cleanly enable/disable standby modules without deleting code.
 */
export const FEATURE_FLAGS = Object.freeze({
  // Campus Interactive 2D Eagle-Eye Sky Map (on standby for now)
  CAMPUS_MAP_ENABLED: false,
});

export function isFeatureEnabled(flagName) {
  return Boolean(FEATURE_FLAGS[flagName]);
}
