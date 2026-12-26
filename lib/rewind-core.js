/**
 * Feature 1: In-place context rewind (`rewindHere`).
 *
 * Rolls a conversation back to the exact turn boundary of any finalized
 * assistant reply using DeepSeek Harness's official `origin: 'rewind'` fork
 * contract and `sessionController.resolveAgent` activation.
 *
 * @module dsh-session-kit/rewind-core
 */

import { randomUUID } from 'node:crypto';
import { normalizeConfig, SessionKitError } from './config.js';

/** Event types that represent meaningful conversation progression after a turn boundary. */
const MEANINGFUL_SUBSEQUENT_EVENTS = new Set([
  'turn/start',
  'user/message',
  'assistant/message',
  'assistant/attempt',
  'tool/call',
  'tool/result',
  'developer/message',
  'command/invoke',
  'compaction/summary',
]);

/**
 * Resolve the exact inclusive event sequence (`boundarySeq`) to keep when
 * rewinding a session to a finalized assistant reply (`messageId`).
 *
 * @param {readonly Record<string, any>[]} events
 * @param {string} messageId
 */
export function resolveRewindBoundary(events, messageId) {
  if (!Array.isArray(events) || events.length === 0) {
    throw new SessionKitError('rewind/empty-session', 'Session has no events to rewind.', 400);
  }
  if (typeof messageId !== 'string' || messageId.trim() === '') {
    throw new SessionKitError('rewind/invalid-message-id', 'messageId must be a non-empty string.', 400);
  }

  let matchIndex = -1;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i];
    if (ev && ev.type === 'assistant/message' && ev.data?.message?.id === messageId) {
      matchIndex = i;
      break;
    }
  }

  if (matchIndex === -1) {
    throw new SessionKitError(
      'rewind/message-not-found',
      `Assistant message "${messageId}" was not found in this session.`,
      404,
      { messageId },
    );
  }

  const msgEvent = events[matchIndex];
  const messageSeq = typeof msgEvent.seq === 'number' ? msgEvent.seq : matchIndex;
  const turn = typeof msgEvent.data?.turn === 'number' ? msgEvent.data.turn : undefined;

  let boundaryIndex = matchIndex;
  if (turn !== undefined) {
    for (let i = matchIndex + 1; i < events.length; i += 1) {
      const ev = events[i];
      if (!ev) continue;
      if (ev.type === 'turn/end' && ev.data?.turn === turn) {
        boundaryIndex = i;
        break;
      }
      if (ev.type === 'turn/start' && ev.data?.turn !== turn) {
        break;
      }
    }
  }

  const boundaryEvent = events[boundaryIndex];
  const boundarySeq = typeof boundaryEvent.seq === 'number' ? boundaryEvent.seq : boundaryIndex;

  let hasLaterActivity = false;
  let discardedTurnCount = 0;
  for (let i = boundaryIndex + 1; i < events.length; i += 1) {
    const ev = events[i];
    if (!ev) continue;
    if (MEANINGFUL_SUBSEQUENT_EVENTS.has(ev.type)) {
      hasLaterActivity = true;
    }
    if (ev.type === 'turn/start') {
      discardedTurnCount += 1;
    }
  }

  return {
    messageSeq,
    boundarySeq,
    turn,
    hasLaterActivity,
    discardedEventCount: Math.max(0, events.length - 1 - boundaryIndex),
    discardedTurnCount,
  };
}

/**
 * Extract the latest non-empty `session/title` from a session's event log.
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

async function resolveOwnerWorkspace({ workspaceRegistry, sessionQuery }, header) {
  if (!workspaceRegistry || typeof workspaceRegistry.list !== 'function') return undefined;
  const workspaces = workspaceRegistry.list();
  const direct = workspaces.find((ws) => Array.isArray(ws.sessionIds) && ws.sessionIds.includes(header.id));
  if (direct !== undefined || header.parentSession === undefined) return direct;

  if (sessionQuery && typeof sessionQuery.traceSession === 'function') {
    try {
      const lineage = await sessionQuery.traceSession(header.id);
      for (const ancestor of lineage?.ancestors ?? []) {
        const found = workspaces.find(
          (ws) => Array.isArray(ws.sessionIds) && ws.sessionIds.includes(ancestor?.header?.id),
        );
        if (found !== undefined) return found;
      }
    } catch {
      // Best-effort lineage lookup.
    }
  }
  return undefined;
}

function disposeObservation(observation) {
  if (!observation) return;
  if (typeof observation[Symbol.dispose] === 'function') {
    observation[Symbol.dispose]();
  } else if (typeof observation.dispose === 'function') {
    observation.dispose();
  }
}

/**
 * Execute an in-place rewind of `sessionId` to the context immediately after
 * assistant reply `messageId`.
 *
 * Returns `originalAction` (`'archive' | 'delete' | 'keep'`) so the client
 * switches `mainView` to `sessionId` FIRST before disposing of `previousSessionId`.
 *
 * @param {object} deps
 * @param {object} request
 * @param {unknown} [rawConfig]
 */
export async function executeRewind(deps, request, rawConfig) {
  const config = normalizeConfig(rawConfig);
  const { sessionQuery, sessionController, workspaceRegistry } = deps;
  const generateId = deps.generateId ?? (() => `session-${randomUUID()}`);

  const sessionId = request?.sessionId;
  const messageId = request?.messageId;

  if (typeof sessionId !== 'string' || sessionId.trim() === '') {
    throw new SessionKitError('rewind/invalid-session-id', 'sessionId must be a non-empty string.', 400);
  }
  if (typeof messageId !== 'string' || messageId.trim() === '') {
    throw new SessionKitError('rewind/invalid-message-id', 'messageId must be a non-empty string.', 400);
  }
  if (!sessionQuery || typeof sessionQuery.observeSession !== 'function') {
    throw new SessionKitError('rewind/service-unavailable', 'sessionQuery service is unavailable.', 503);
  }

  let observed;
  try {
    observed = await sessionQuery.observeSession(sessionId);
  } catch (error) {
    const code = error && typeof error === 'object' ? error.code : undefined;
    if (code === 'SESSION_QUERY_SESSION_NOT_FOUND') {
      throw new SessionKitError('rewind/session-not-found', `Session "${sessionId}" was not found.`, 404, { sessionId });
    }
    throw new SessionKitError(
      'rewind/observe-failed',
      `Unable to read session "${sessionId}": ${error instanceof Error ? error.message : String(error)}`,
      500,
    );
  }

  let childId;
  let resolved;
  let latestTitle;
  let workspace;
  let wasPinned = false;

  try {
    const header = observed.header ?? { id: sessionId };
    if (header.origin === 'subagent') {
      throw new SessionKitError(
        'rewind/unsupported-origin',
        'Subagent sessions cannot be rewound directly.',
        400,
        { sessionId },
      );
    }

    const events = observed.events ?? [];
    resolved = resolveRewindBoundary(events, messageId);

    if (!resolved.hasLaterActivity) {
      return {
        alreadyAtBoundary: true,
        sessionId,
        previousSessionId: sessionId,
        boundarySeq: resolved.boundarySeq,
        discardedEventCount: 0,
        discardedTurnCount: 0,
        originalAction: 'keep',
      };
    }

    latestTitle = config.rewind.preserveTitle ? extractLatestSessionTitle(events) : undefined;
    workspace = await resolveOwnerWorkspace({ workspaceRegistry, sessionQuery }, header);
    wasPinned = Boolean(
      workspaceRegistry
      && workspaceRegistry.pinnedSessionIds
      && typeof workspaceRegistry.pinnedSessionIds.has === 'function'
      && workspaceRegistry.pinnedSessionIds.has(sessionId),
    );

    childId = generateId();
    const forkMeta = {
      origin: 'rewind',
      parentSession: sessionId,
      ...(header.agentPreset !== undefined ? { agentPreset: header.agentPreset } : {}),
    };

    const child = await observed.data.fork(childId, {
      at: resolved.boundarySeq,
      meta: forkMeta,
    });

    try {
      if (typeof child.flush === 'function') {
        await child.flush();
      }
    } finally {
      if (typeof child.close === 'function') {
        await child.close();
      }
    }
  } finally {
    disposeObservation(observed);
  }

  if (sessionController && typeof sessionController.resolveAgent === 'function') {
    const activated = await sessionController.resolveAgent(childId);
    if (activated && typeof activated === 'object' && 'error' in activated && activated.error) {
      const errMsg = activated.error.message || String(activated.error);
      throw new SessionKitError('rewind/activate-failed', `Rewound session could not be activated: ${errMsg}`, 500);
    }
  }

  if (
    latestTitle
    && latestTitle.seq > resolved.boundarySeq
    && sessionController
    && typeof sessionController.rename === 'function'
  ) {
    try {
      await sessionController.rename({ sessionId: childId, title: latestTitle.title });
    } catch {
      // Title copy is best-effort.
    }
  }

  if (workspace && typeof workspace.attachSession === 'function') {
    await workspace.attachSession(childId);
  }

  if (wasPinned && workspaceRegistry) {
    if (typeof workspaceRegistry.pinSession === 'function') {
      await workspaceRegistry.pinSession(childId).catch(() => {});
    }
    if (typeof workspaceRegistry.unpinSession === 'function') {
      await workspaceRegistry.unpinSession(sessionId).catch(() => {});
    }
  }

  // If deleteSession is disabled, gracefully fall back from 'delete' to 'archive'.
  let originalAction = config.rewind.originalAction;
  if (originalAction === 'delete' && !config.features.deleteSession) {
    originalAction = 'archive';
  }

  return {
    alreadyAtBoundary: false,
    sessionId: childId,
    previousSessionId: sessionId,
    boundarySeq: resolved.boundarySeq,
    discardedEventCount: resolved.discardedEventCount,
    discardedTurnCount: resolved.discardedTurnCount,
    originalAction,
    preservedTitle: latestTitle?.title,
  };
}
