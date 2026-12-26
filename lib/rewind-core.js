/**
 * Features:
 * - `rewindHere`: Rewind a conversation in-place to right AFTER a finalized assistant reply.
 * - `recallPrompt`: Recall a user prompt back to right BEFORE that turn and return
 *   its text so the browser refills the composer for immediate editing & resending.
 *
 * Both use DeepSeek Harness's official `origin: 'rewind'` fork contract and
 * `sessionController.resolveAgent` activation.
 *
 * @module dsh-session-kit/rewind-core
 */

import { randomUUID } from 'node:crypto';
import {
  disposeObservation,
  extractLatestSessionTitle,
  extractMessageParts,
  normalizeConfig,
  SessionKitError,
} from './config.js';

export { extractLatestSessionTitle };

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
 * Resolve the cut point BEFORE a human `user/message` (`messageId`), returning
 * both the recalled prompt text and the preceding `turn/end` sequence (or `null`
 * if this user message was the very first turn of the session).
 */
export function resolveRecallBoundary(events, messageId) {
  if (!Array.isArray(events) || events.length === 0) {
    throw new SessionKitError('recall/empty-session', 'Session has no events to recall.', 400);
  }
  if (typeof messageId !== 'string' || messageId.trim() === '') {
    throw new SessionKitError('recall/invalid-message-id', 'messageId must be a non-empty string.', 400);
  }

  let matchIndex = -1;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i];
    if (ev && ev.type === 'user/message' && ev.data?.id === messageId) {
      matchIndex = i;
      break;
    }
  }

  if (matchIndex === -1) {
    throw new SessionKitError(
      'recall/message-not-found',
      `User message "${messageId}" was not found in this session.`,
      404,
      { messageId },
    );
  }

  const msgEvent = events[matchIndex];
  const { text: promptText } = extractMessageParts(msgEvent.data?.content);

  // Walk backward to find the turn/start containing this user message,
  // then the preceding turn/end before it.
  let previousTurnEndSeq = null;
  let passedOwningTurnStart = false;
  for (let i = matchIndex - 1; i >= 0; i -= 1) {
    const ev = events[i];
    if (!ev) continue;
    if (!passedOwningTurnStart && ev.type === 'turn/start') {
      passedOwningTurnStart = true;
      continue;
    }
    if (ev.type === 'turn/end') {
      previousTurnEndSeq = typeof ev.seq === 'number' ? ev.seq : i;
      break;
    }
  }

  return {
    messageSeq: typeof msgEvent.seq === 'number' ? msgEvent.seq : matchIndex,
    previousTurnEndSeq,
    isFirstTurn: previousTurnEndSeq === null,
    promptText,
  };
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

async function forkActivateAndAttach({
  observed,
  sessionId,
  boundarySeq,
  latestTitle,
  workspace,
  wasPinned,
  sessionController,
  workspaceRegistry,
  generateId,
  errorPrefix,
}) {
  const header = observed.header ?? { id: sessionId };
  const childId = generateId();
  const forkMeta = {
    origin: 'rewind',
    parentSession: sessionId,
    ...(header.agentPreset !== undefined ? { agentPreset: header.agentPreset } : {}),
  };

  const child = await observed.data.fork(childId, {
    at: boundarySeq,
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

  // Observation is released by the caller before activation; return info for activation.
  return { childId, header, latestTitle, workspace, wasPinned, sessionController, workspaceRegistry, errorPrefix, boundarySeq };
}

async function finalizeActivatedChild({
  childId,
  sessionId,
  boundarySeq,
  latestTitle,
  workspace,
  wasPinned,
  sessionController,
  workspaceRegistry,
  errorPrefix,
}) {
  if (sessionController && typeof sessionController.resolveAgent === 'function') {
    const activated = await sessionController.resolveAgent(childId);
    if (activated && typeof activated === 'object' && 'error' in activated && activated.error) {
      const errMsg = activated.error.message || String(activated.error);
      throw new SessionKitError(`${errorPrefix}/activate-failed`, `Session could not be activated: ${errMsg}`, 500);
    }
  }

  if (
    latestTitle
    && latestTitle.seq > boundarySeq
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
}

/**
 * Execute an in-place rewind of `sessionId` to right AFTER assistant reply `messageId`.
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

  let pending;
  let resolved;

  try {
    const header = observed.header ?? { id: sessionId };
    if (header.origin === 'subagent') {
      throw new SessionKitError('rewind/unsupported-origin', 'Subagent sessions cannot be rewound directly.', 400, { sessionId });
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

    const latestTitle = config.rewind.preserveTitle ? extractLatestSessionTitle(events) : undefined;
    const workspace = await resolveOwnerWorkspace({ workspaceRegistry, sessionQuery }, header);
    const wasPinned = Boolean(workspaceRegistry?.pinnedSessionIds?.has?.(sessionId));

    pending = await forkActivateAndAttach({
      observed,
      sessionId,
      boundarySeq: resolved.boundarySeq,
      latestTitle,
      workspace,
      wasPinned,
      sessionController,
      workspaceRegistry,
      generateId,
      errorPrefix: 'rewind',
    });
  } finally {
    disposeObservation(observed);
  }

  await finalizeActivatedChild({ ...pending, sessionId });

  let originalAction = config.rewind.originalAction;
  if (originalAction === 'delete' && !config.features.deleteSession) {
    originalAction = 'archive';
  }

  return {
    alreadyAtBoundary: false,
    sessionId: pending.childId,
    previousSessionId: sessionId,
    boundarySeq: resolved.boundarySeq,
    discardedEventCount: resolved.discardedEventCount,
    discardedTurnCount: resolved.discardedTurnCount,
    originalAction,
    preservedTitle: pending.latestTitle?.title,
  };
}

/**
 * Recall a user prompt (`messageId`), rolling the conversation back to right
 * BEFORE that turn and returning `promptText` for composer refill.
 *
 * If the recalled message was Turn 1 (no preceding turn), creates a fresh
 * session in the same workspace (or returns `workspaceId`) so the user can
 * edit & resend cleanly while disposing of the old Turn-1 session.
 */
export async function executeRecallPrompt(deps, request, rawConfig) {
  const config = normalizeConfig(rawConfig);
  const { sessionQuery, sessionController, workspaceRegistry } = deps;
  const generateId = deps.generateId ?? (() => `session-${randomUUID()}`);

  const sessionId = request?.sessionId;
  const messageId = request?.messageId;

  if (typeof sessionId !== 'string' || sessionId.trim() === '') {
    throw new SessionKitError('recall/invalid-session-id', 'sessionId must be a non-empty string.', 400);
  }
  if (typeof messageId !== 'string' || messageId.trim() === '') {
    throw new SessionKitError('recall/invalid-message-id', 'messageId must be a non-empty string.', 400);
  }
  if (!sessionQuery || typeof sessionQuery.observeSession !== 'function') {
    throw new SessionKitError('recall/service-unavailable', 'sessionQuery service is unavailable.', 503);
  }

  let observed;
  try {
    observed = await sessionQuery.observeSession(sessionId);
  } catch (error) {
    const code = error && typeof error === 'object' ? error.code : undefined;
    if (code === 'SESSION_QUERY_SESSION_NOT_FOUND') {
      throw new SessionKitError('recall/session-not-found', `Session "${sessionId}" was not found.`, 404, { sessionId });
    }
    throw new SessionKitError('recall/observe-failed', error instanceof Error ? error.message : String(error), 500);
  }

  let recall;
  let pending = null;
  let workspace;
  let agentPreset;

  try {
    const header = observed.header ?? { id: sessionId };
    if (header.origin === 'subagent') {
      throw new SessionKitError('recall/unsupported-origin', 'Subagent sessions cannot be recalled directly.', 400);
    }
    agentPreset = header.agentPreset;
    const events = observed.events ?? [];
    recall = resolveRecallBoundary(events, messageId);
    workspace = await resolveOwnerWorkspace({ workspaceRegistry, sessionQuery }, header);

    if (!recall.isFirstTurn) {
      const latestTitle = config.rewind.preserveTitle ? extractLatestSessionTitle(events) : undefined;
      const wasPinned = Boolean(workspaceRegistry?.pinnedSessionIds?.has?.(sessionId));
      pending = await forkActivateAndAttach({
        observed,
        sessionId,
        boundarySeq: recall.previousTurnEndSeq,
        latestTitle,
        workspace,
        wasPinned,
        sessionController,
        workspaceRegistry,
        generateId,
        errorPrefix: 'recall',
      });
    }
  } finally {
    disposeObservation(observed);
  }

  let originalAction = config.rewind.originalAction;
  if (originalAction === 'delete' && !config.features.deleteSession) {
    originalAction = 'archive';
  }

  if (recall.isFirstTurn) {
    // Turn 1 recalled: create a clean new session in the same workspace if possible.
    // Fallback gracefully to `sessionId: null` so the client can still open a fresh
    // draft via `uiWorkspace.startSession(workspaceId, { prompt })` if create fails.
    let newSessionId = null;
    if (sessionController && typeof sessionController.create === 'function' && workspace?.id) {
      try {
        const created = await sessionController.create({
          workspaceId: workspace.id,
          ...(agentPreset !== undefined ? { agentPreset } : {}),
        });
        newSessionId = created?.sessionId ?? null;
      } catch {
        newSessionId = null;
      }
    }
    return {
      isFirstTurn: true,
      sessionId: newSessionId,
      workspaceId: workspace?.id ?? null,
      previousSessionId: sessionId,
      promptText: recall.promptText,
      originalAction,
    };
  }

  await finalizeActivatedChild({ ...pending, sessionId });

  return {
    isFirstTurn: false,
    sessionId: pending.childId,
    workspaceId: workspace?.id ?? null,
    previousSessionId: sessionId,
    boundarySeq: recall.previousTurnEndSeq,
    promptText: recall.promptText,
    originalAction,
  };
}
