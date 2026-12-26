/**
 * Feature 2: Permanent session deletion (`deleteSession`).
 *
 * Performs an ordered, clean removal of a session:
 * 1. Validate `sessionId` and verify existence (live or persisted).
 * 2. Stop active work (`workspace/session-stop`) and wait briefly for flush.
 * 3. Remove archive & pin flags (`unarchiveSession` / `unpinSession`).
 * 4. Detach from every workspace (`workspace.detachSession`).
 * 5. Remove projection cache entry (`session_projcache`).
 * 6. Remove persisted session directory on disk (with retry for transient locks).
 * 7. Broadcast `api-session/removed` so all connected UIs drop the row cleanly.
 *
 * @module dsh-session-kit/delete-core
 */

import { readdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { SessionKitError } from './config.js';

const DEFAULT_STOP_SETTLE_MS = 350;
const RM_RETRY = 6;
const RM_RETRY_GAP_MS = 150;

/** Strict pattern rejecting path traversal or control characters in session IDs. */
const SAFE_SESSION_ID_RE = /^[A-Za-z0-9._-]+$/;

function isBusyError(error) {
  const code = error && typeof error === 'object' ? error.code : undefined;
  return code === 'EBUSY' || code === 'EPERM' || code === 'EACCES' || code === 'ENOTEMPTY';
}

async function defaultRmWithRetry(target, retryGapMs = RM_RETRY_GAP_MS) {
  let lastError;
  for (let attempt = 0; attempt < RM_RETRY; attempt += 1) {
    try {
      await rm(target, { recursive: true, force: true });
      return;
    } catch (error) {
      if (!isBusyError(error)) throw error;
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, retryGapMs));
    }
  }
  throw lastError;
}

/**
 * Remove the persisted session log directory on disk.
 * Prefers `sessionPersistence.locate(meta)`, falling back to scanning
 * `<dshHome>/sessions/<project>/<id>` with strict basename matching.
 */
async function removeSessionLogDir({ sessionPersistence, dshHomePath, removeDir }, meta) {
  const doRemove = removeDir ?? defaultRmWithRetry;

  if (sessionPersistence && typeof sessionPersistence.locate === 'function') {
    const located = sessionPersistence.locate(meta);
    if (located && typeof located.path === 'string' && located.path !== '') {
      await doRemove(dirname(located.path));
      return true;
    }
  }

  if (typeof dshHomePath !== 'function') {
    return false;
  }

  const sessionsRoot = dshHomePath('sessions');
  let projects;
  try {
    projects = await readdir(sessionsRoot, { withFileTypes: true });
  } catch {
    return false;
  }

  for (const project of projects) {
    if (!project.isDirectory()) continue;
    const projectDir = join(sessionsRoot, project.name);
    let children;
    try {
      children = await readdir(projectDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const child of children) {
      if (child.isDirectory() && child.name === meta.id) {
        await doRemove(join(projectDir, child.name));
        return true;
      }
    }
  }

  return false;
}

/**
 * Permanently delete a session and all of its local artifacts.
 *
 * @param {object} deps
 * @param {any} [deps.sessions]
 * @param {any} [deps.sessionPersistence]
 * @param {any} [deps.workspaceRegistry]
 * @param {any} [deps.storageDomain]
 * @param {(...parts: string[]) => string} [deps.dshHomePath]
 * @param {(event: string, ...args: any[]) => Promise<void>} [deps.parallel]
 * @param {(event: string, ...args: any[]) => void} [deps.emit]
 * @param {(dir: string) => Promise<void>} [deps.removeDir]
 * @param {number} [deps.stopSettleMs]
 * @param {{ sessionId: string }} request
 */
export async function executeDeleteSession(deps, request) {
  const sessionId = request?.sessionId;
  if (typeof sessionId !== 'string' || sessionId.trim() === '' || !SAFE_SESSION_ID_RE.test(sessionId)) {
    throw new SessionKitError('delete/invalid-session-id', 'sessionId must be a valid session identifier.', 400);
  }

  const {
    sessions,
    sessionPersistence,
    workspaceRegistry,
    storageDomain,
    dshHomePath,
    parallel,
    emit,
    removeDir,
    stopSettleMs = DEFAULT_STOP_SETTLE_MS,
  } = deps;

  let meta;
  const live = sessions && typeof sessions.get === 'function' ? sessions.get(sessionId) : undefined;
  if (live !== undefined) {
    meta = live.header;
  } else if (sessionPersistence && typeof sessionPersistence.stat === 'function') {
    const stat = await sessionPersistence.stat(sessionId);
    if (stat !== undefined) {
      meta = stat.header;
    }
  }

  if (!meta) {
    throw new SessionKitError('delete/session-not-found', `Session "${sessionId}" was not found.`, 404, { sessionId });
  }

  if (meta.origin === 'subagent') {
    throw new SessionKitError(
      'delete/unsupported-origin',
      'Subagent sessions cannot be deleted independently.',
      400,
      { sessionId },
    );
  }

  // 1. Stop any running agent activity cleanly and let final flush settle.
  if (typeof parallel === 'function') {
    try {
      await parallel('workspace/session-stop', { sessionId });
    } catch {
      // Stop failure must not prevent deletion.
    }
  }
  if (stopSettleMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, stopSettleMs));
  }

  // 2. Clear archive & pin markers (both idempotent).
  if (workspaceRegistry) {
    if (typeof workspaceRegistry.unarchiveSession === 'function') {
      await workspaceRegistry.unarchiveSession(sessionId).catch(() => {});
    }
    if (typeof workspaceRegistry.unpinSession === 'function') {
      await workspaceRegistry.unpinSession(sessionId).catch(() => {});
    }

    // 3. Detach from every workspace accounting this session.
    if (typeof workspaceRegistry.list === 'function') {
      for (const workspace of workspaceRegistry.list()) {
        if (!Array.isArray(workspace.sessionIds) || !workspace.sessionIds.includes(sessionId)) continue;
        if (typeof workspace.detachSession === 'function') {
          await workspace.detachSession(sessionId);
        }
      }
    }
  }

  // 4. Purge projection cache entry (derived data; best-effort).
  try {
    const projcache = typeof storageDomain?.get === 'function' ? storageDomain.get('session_projcache') : undefined;
    if (projcache && typeof projcache.table === 'function') {
      await projcache.table('sessions').delete(sessionId);
    }
  } catch {
    // Non-fatal: cache is derived.
  }

  // 5. Remove persisted session directory from disk.
  const removedDiskDir = await removeSessionLogDir(
    { sessionPersistence, dshHomePath, removeDir },
    meta,
  );

  // 6. Notify connected browsers to drop this session immediately.
  if (typeof emit === 'function') {
    emit('api-session/removed', sessionId);
  }

  return {
    sessionId,
    deleted: true,
    removedDiskDir,
  };
}
