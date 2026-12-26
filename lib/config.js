/**
 * Configuration schema normalization for `dsh-session-kit`.
 *
 * Keeps all feature flags and module options explicit and backward-compatible
 * as new session utilities are added to the toolkit.
 *
 * @module dsh-session-kit/config
 */

/** Allowed actions for handling the superseded original session after a rewind/recall. */
export const ORIGINAL_ACTIONS = Object.freeze(['archive', 'delete', 'keep']);

/** Default toolkit configuration. */
export const DEFAULT_CONFIG = Object.freeze({
  features: Object.freeze({
    rewindHere: true,
    recallPrompt: true,
    deleteSession: true,
    purgeArchived: true,
    exportSession: true,
    moveSession: true,
    duplicateSession: true,
    sessionInfo: true,
    mergeSessions: true,
  }),
  rewind: Object.freeze({
    requireConfirm: true,
    preserveTitle: true,
    originalAction: 'archive',
  }),
});

function boolOr(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * Normalize raw plugin configuration with safe defaults.
 *
 * @param {unknown} raw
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
      rewindHere: boolOr(rawFeatures.rewindHere, DEFAULT_CONFIG.features.rewindHere),
      recallPrompt: boolOr(rawFeatures.recallPrompt, DEFAULT_CONFIG.features.recallPrompt),
      deleteSession: boolOr(rawFeatures.deleteSession, DEFAULT_CONFIG.features.deleteSession),
      purgeArchived: boolOr(rawFeatures.purgeArchived, DEFAULT_CONFIG.features.purgeArchived),
      exportSession: boolOr(rawFeatures.exportSession, DEFAULT_CONFIG.features.exportSession),
      moveSession: boolOr(rawFeatures.moveSession, DEFAULT_CONFIG.features.moveSession),
      duplicateSession: boolOr(rawFeatures.duplicateSession, DEFAULT_CONFIG.features.duplicateSession),
      sessionInfo: boolOr(rawFeatures.sessionInfo, DEFAULT_CONFIG.features.sessionInfo),
      mergeSessions: boolOr(rawFeatures.mergeSessions, DEFAULT_CONFIG.features.mergeSessions),
    },
    rewind: {
      requireConfirm: boolOr(rawRewind.requireConfirm, DEFAULT_CONFIG.rewind.requireConfirm),
      preserveTitle: boolOr(rawRewind.preserveTitle, DEFAULT_CONFIG.rewind.preserveTitle),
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

/**
 * Safely dispose a `SessionObservation`.
 * @param {any} observation
 */
export function disposeObservation(observation) {
  if (!observation) return;
  if (typeof observation[Symbol.dispose] === 'function') {
    observation[Symbol.dispose]();
  } else if (typeof observation.dispose === 'function') {
    observation.dispose();
  }
}

/**
 * Extract plain text from a DSH message's content field (string or content blocks).
 * @param {unknown} content
 * @param {{ includeReasoning?: boolean }} [opts]
 * @returns {{ text: string, reasoning: string }}
 */
export function extractMessageParts(content, opts = {}) {
  if (typeof content === 'string') {
    return { text: content, reasoning: '' };
  }
  if (!Array.isArray(content)) {
    return { text: '', reasoning: '' };
  }
  const textParts = [];
  const reasoningParts = [];
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    if (part.type === 'text' && typeof part.text === 'string') {
      textParts.push(part.text);
    } else if (part.type === 'reasoning' && typeof part.text === 'string') {
      if (opts.includeReasoning !== false) reasoningParts.push(part.text);
    } else if (part.type === 'image') {
      textParts.push('[image]');
    } else if (part.type === 'file') {
      textParts.push(`[file: ${part.name || part.path || 'attachment'}]`);
    }
  }
  return {
    text: textParts.join('\n').trim(),
    reasoning: reasoningParts.join('\n').trim(),
  };
}

/**
 * Whether a `user/message` event is a genuine human-authored prompt (not a
 * synthetic `<system-reminder>` / plugin-injected context block).
 * @param {Record<string, any>} ev
 */
export function isHumanUserMessage(ev) {
  if (!ev || ev.type !== 'user/message') return false;
  const srcKind = ev.data?.source?.kind;
  if (srcKind !== undefined && srcKind !== 'user') return false;
  if (ev.surfaceOp && typeof ev.surfaceOp === 'object' && ev.surfaceOp.op === 'replace') return false;
  const { text } = extractMessageParts(ev.data?.content);
  if (!text) return false;
  if (text.startsWith('<system-reminder>') || text.startsWith('[MNEMON]') || text.startsWith('MNEMON RUNTIME MEMORY')) {
    return false;
  }
  return true;
}

/**
 * Extract the latest non-empty `session/title` from an event log.
 * @param {readonly Record<string, any>[]} events
 * @returns {{ title: string, seq: number } | undefined}
 */
export function extractLatestSessionTitle(events) {
  if (!Array.isArray(events)) return undefined;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i];
    if (ev && ev.type === 'session/title' && typeof ev.data?.title === 'string') {
      const title = ev.data.title.trim();
      if (title.length > 0) {
        return { title, seq: typeof ev.seq === 'number' ? ev.seq : i };
      }
    }
  }
  return undefined;
}
