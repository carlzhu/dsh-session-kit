/**
 * Configuration schema normalization for `dsh-session-kit`.
 *
 * Keeps all feature flags and module options explicit and backward-compatible
 * as new session utilities are added to the toolkit.
 *
 * @module dsh-session-kit/config
 */

/** Allowed actions for handling the superseded original session after a rewind. */
export const ORIGINAL_ACTIONS = Object.freeze(['archive', 'delete', 'keep']);

/** Default toolkit configuration. */
export const DEFAULT_CONFIG = Object.freeze({
  features: Object.freeze({
    rewindHere: true,
    deleteSession: true,
  }),
  rewind: Object.freeze({
    requireConfirm: true,
    preserveTitle: true,
    originalAction: 'archive',
  }),
});

/**
 * Normalize raw plugin configuration with safe defaults.
 *
 * @param {unknown} raw
 * @returns {{
 *   features: { rewindHere: boolean, deleteSession: boolean },
 *   rewind: { requireConfirm: boolean, preserveTitle: boolean, originalAction: 'archive' | 'delete' | 'keep' },
 * }}
 */
export function normalizeConfig(raw) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  const rawFeatures = obj.features && typeof obj.features === 'object' ? obj.features : {};
  const rawRewind = obj.rewind && typeof obj.rewind === 'object' ? obj.rewind : {};

  let originalAction = DEFAULT_CONFIG.rewind.originalAction;
  if (typeof rawRewind.originalAction === 'string' && ORIGINAL_ACTIONS.includes(rawRewind.originalAction)) {
    originalAction = rawRewind.originalAction;
  } else if (typeof rawRewind.archiveOriginal === 'boolean') {
    originalAction = rawRewind.archiveOriginal ? 'archive' : 'keep';
  }

  return {
    features: {
      rewindHere: typeof rawFeatures.rewindHere === 'boolean'
        ? rawFeatures.rewindHere
        : DEFAULT_CONFIG.features.rewindHere,
      deleteSession: typeof rawFeatures.deleteSession === 'boolean'
        ? rawFeatures.deleteSession
        : DEFAULT_CONFIG.features.deleteSession,
    },
    rewind: {
      requireConfirm: typeof rawRewind.requireConfirm === 'boolean'
        ? rawRewind.requireConfirm
        : DEFAULT_CONFIG.rewind.requireConfirm,
      preserveTitle: typeof rawRewind.preserveTitle === 'boolean'
        ? rawRewind.preserveTitle
        : DEFAULT_CONFIG.rewind.preserveTitle,
      originalAction,
    },
  };
}

/**
 * Shared typed domain error for all toolkit operations.
 */
export class SessionKitError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {number} [status=400]
   * @param {Record<string, unknown>} [details]
   */
  constructor(code, message, status = 400, details = {}) {
    super(message);
    this.name = 'SessionKitError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}
