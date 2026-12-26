/**
 * Feature 2 & Cleanup Center: Permanent session deletion (`deleteSession`) and
 * batch cleanup of archived / blank sessions (`purgeArchived`).
 *
 * @module dsh-session-kit/delete-core
 */

import { readdir, rm, stat as fsStat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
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
 * Compute recursive disk size of a directory (best-effort, returns 0 on ENOENT).
 * @param {string} dirPath
 * @returns {Promise<number>}
 */
export async function dirSizeBytes(dirPath) {
  try {
    const entries = await readdir(dirPath, { withFileTypes: true });
    let total = 0;
    for (const entry of entries) {
      const full = join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += await dirSizeBytes(full);
      } else {
        const st = await fsStat(full).catch(() => null);
        if (st) total += st.size;
      }
    }
    return total;
  } catch {
    return 0;
  }
}

/**
 * Resolve on-disk log file path for a session header (best-effort).
 */
export async function locateSessionLogPath({ sessionPersistence, dshHomePath }, meta) {
  if (sessionPersistence && typeof sessionPersistence.locate === 'function') {
    try {
      const located = sessionPersistence.locate(meta);
      if (located && typeof located.path === 'string' && located.path !== '') {
        return located.path;
      }
    } catch {
      // Fallback to directory scan below.
    }
  }

  if (typeof dshHomePath !== 'function') return undefined;
  const sessionsRoot = dshHomePath('sessions');
  let projects;
  try {
    projects = await readdir(sessionsRoot, { withFileTypes: true });
  } catch {
    return undefined;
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
        return join(projectDir, child.name, 'session.v4.jsonl.zstd');
      }
    }
  }
  return undefined;
}

async function removeSessionLogDir({ sessionPersistence, dshHomePath, removeDir }, meta) {
  const doRemove = removeDir ?? defaultRmWithRetry;
  const logPath = await locateSessionLogPath({ sessionPersistence, dshHomePath }, meta);
  if (!logPath) return false;
  await doRemove(dirname(logPath));
  return true;
}

async function removeProjcacheFile({ storageDomain, dshHomePath }, sessionId) {
  let removed = false;
  try {
    const projcache = typeof storageDomain?.get === 'function' ? storageDomain.get('session_projcache') : undefined;
    if (projcache && typeof projcache.table === 'function') {
      await projcache.table('sessions').delete(sessionId);
      removed = true;
    }
  } catch {
    // Non-fatal: fall through to direct JSON file removal below.
  }

  if (typeof dshHomePath === 'function') {
    const cacheFile = dshHomePath('storages', 'session_projcache', 'sessions', `${sessionId}.json`);
    try {
      await rm(cacheFile, { force: true });
      removed = true;
    } catch {
      // Non-fatal: cache file may not exist.
    }
  }
  return removed;
}

/**
 * Discover descendant subagent/side sessions owned by `rootSessionId` so
 * deleting a parent session does not leave orphan subagent directories behind.
 */
async function collectDescendantSubagents(sessionQuery, rootSessionId) {
  if (!sessionQuery || typeof sessionQuery.listSessions !== 'function') return [];
  let records;
  try {
    records = await sessionQuery.listSessions();
  } catch {
    return [];
  }
  const byParent = new Map();
  for (const rec of records ?? []) {
    const h = rec?.header;
    if (!h?.id || !h?.parentSession) continue;
    if (h.origin !== 'subagent' && h.origin !== 'side') continue;
    const list = byParent.get(h.parentSession) ?? [];
    list.push(h);
    byParent.set(h.parentSession, list);
  }
  const result = [];
  const visited = new Set([rootSessionId]);
  const queue = [rootSessionId];
  while (queue.length > 0) {
    const parentId = queue.shift();
    for (const child of byParent.get(parentId) ?? []) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      result.push(child);
      queue.push(child.id);
    }
  }
  return result;
}

/**
 * Permanently delete a single session and all of its local artifacts.
 */
export async function executeDeleteSession(deps, request) {
  const sessionId = request?.sessionId;
  if (typeof sessionId !== 'string' || sessionId.trim() === '' || !SAFE_SESSION_ID_RE.test(sessionId)) {
    throw new SessionKitError('delete/invalid-session-id', 'sessionId must be a valid session identifier.', 400);
  }

  const {
    sessionQuery,
    sessions,
    agents,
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

  // 0. Discover descendant subagent/side sessions before removing the parent.
  const descendantSubagents = await collectDescendantSubagents(sessionQuery, sessionId);

  // 1. Stop any running agent activity cleanly and let final flush settle.
  if (typeof parallel === 'function') {
    for (const targetId of [sessionId, ...descendantSubagents.map((s) => s.id)]) {
      try {
        await parallel('workspace/session-stop', { sessionId: targetId });
      } catch {
        // Stop failure must not prevent deletion.
      }
    }
  }
  if (stopSettleMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, stopSettleMs));
  }

  // 1b. Evict any live in-memory Agent & Session from Host registries BEFORE
  // removing on-disk logs. Otherwise ApiSessionList continues returning the
  // detached live session as "Ungrouped" until DSH restarts!
  const allIds = [sessionId, ...descendantSubagents.map((s) => s.id)];
  for (const id of allIds) {
    try {
      const liveAgent = typeof agents?.get === 'function' ? agents.get(id) : undefined;
      if (liveAgent) {
        if (typeof liveAgent.cancel === 'function') {
          try { liveAgent.cancel({ kind: 'user' }); } catch { /* ignore */ }
        }
        if (typeof liveAgent.scope?.dispose === 'function') {
          await Promise.resolve(liveAgent.scope.dispose()).catch(() => {});
        } else if (typeof liveAgent.scope?.rawDispose === 'function') {
          await Promise.resolve(liveAgent.scope.rawDispose()).catch(() => {});
        }
      }
      const agentEntry = agents?.store && typeof agents.store.get === 'function' ? agents.store.get(id) : undefined;
      if (agentEntry && typeof agentEntry.detach === 'function') {
        agentEntry.detach();
      }
    } catch {
      // Best-effort live agent eviction.
    }

    try {
      const liveSession = typeof sessions?.get === 'function' ? sessions.get(id) : undefined;
      if (liveSession && typeof liveSession.data?.close === 'function') {
        await Promise.resolve(liveSession.data.close()).catch(() => {});
      }
      const sessionEntry = sessions?.store && typeof sessions.store.get === 'function' ? sessions.store.get(id) : undefined;
      if (sessionEntry && typeof sessionEntry.detach === 'function') {
        sessionEntry.detach();
      }
    } catch {
      // Best-effort live session eviction.
    }
  }

  // 2. Clear archive & pin markers (both idempotent) for parent and cascaded subagents.
  if (workspaceRegistry) {
    for (const id of allIds) {
      if (typeof workspaceRegistry.unarchiveSession === 'function') {
        await workspaceRegistry.unarchiveSession(id).catch(() => {});
      }
      if (typeof workspaceRegistry.unpinSession === 'function') {
        await workspaceRegistry.unpinSession(id).catch(() => {});
      }
    }

    // 3. Detach from every workspace accounting this session.
    if (typeof workspaceRegistry.list === 'function') {
      for (const workspace of workspaceRegistry.list()) {
        if (!Array.isArray(workspace.sessionIds)) continue;
        for (const id of allIds) {
          if (!workspace.sessionIds.includes(id)) continue;
          if (typeof workspace.detachSession === 'function') {
            await workspace.detachSession(id);
          }
        }
      }
    }
  }

  // 4. Purge projection cache entry (both domain API & per-record JSON file).
  for (const id of allIds) {
    await removeProjcacheFile({ storageDomain, dshHomePath }, id);
  }

  // 5. Remove persisted session directories (parent + cascaded subagents) from disk.
  const removedDiskDir = await removeSessionLogDir(
    { sessionPersistence, dshHomePath, removeDir },
    meta,
  );
  const cascadedSubagentIds = [];
  for (const childMeta of descendantSubagents) {
    await removeSessionLogDir({ sessionPersistence, dshHomePath, removeDir }, childMeta).catch(() => {});
    cascadedSubagentIds.push(childMeta.id);
  }

  // 6. Notify connected browsers to drop parent & cascaded subagent sessions immediately.
  if (typeof emit === 'function') {
    for (const id of allIds) {
      emit('api-session/removed', id);
    }
  }

  return {
    sessionId,
    deleted: true,
    removedDiskDir,
    cascadedSubagentIds,
  };
}

/**
 * List cleanup candidates: archived sessions and blank (empty) sessions across
 * all workspaces, enriched with title, workspace name, updatedAt, and disk size.
 */
export async function listCleanupCandidates(deps) {
  const { sessionQuery, sessionPersistence, workspaceRegistry, dshHomePath, measureSize } = deps;
  if (!sessionQuery || typeof sessionQuery.listSessions !== 'function') {
    throw new SessionKitError('cleanup/service-unavailable', 'sessionQuery.listSessions is unavailable.', 503);
  }

  const archivedSet = new Set(workspaceRegistry?.archivedSessionIds ?? []);
  const workspaces = typeof workspaceRegistry?.list === 'function' ? workspaceRegistry.list() : [];
  const wsBySession = new Map();
  for (const ws of workspaces) {
    const title = ws.title || (ws.path ? basename(ws.path) : ws.id);
    for (const sid of ws.sessionIds ?? []) {
      wsBySession.set(sid, { id: ws.id, title, path: ws.path });
    }
  }

  const records = await sessionQuery.listSessions();
  const archived = [];
  const blank = [];
  const getSize = measureSize ?? dirSizeBytes;

  for (const rec of records ?? []) {
    const header = rec?.header;
    if (!header?.id || header.origin === 'subagent' || header.origin === 'side') continue;
    const sid = header.id;
    const isArchived = archivedSet.has(sid);
    const meta = rec?.projections?.values?.sessionListMetadata;
    const isBlank = Boolean(meta?.blank === true && !isArchived);
    if (!isArchived && !isBlank) continue;

    const titleProj = rec?.projections?.values?.title;
    const title = typeof titleProj === 'string'
      ? titleProj
      : (typeof titleProj?.title === 'string' ? titleProj.title : (header.cwd ? basename(header.cwd) : sid));
    const updatedAt = typeof meta?.updatedAt === 'number' ? meta.updatedAt : (header.createdAt ?? 0);
    const ws = wsBySession.get(sid);

    let sizeBytes = 0;
    const logPath = await locateSessionLogPath({ sessionPersistence, dshHomePath }, header);
    if (logPath) {
      sizeBytes = await getSize(dirname(logPath));
    }

    const item = {
      sessionId: sid,
      title,
      workspaceId: ws?.id ?? null,
      workspaceTitle: ws?.title ?? (header.cwd ? basename(header.cwd) : ''),
      cwd: header.cwd ?? null,
      createdAt: header.createdAt ?? 0,
      updatedAt,
      sizeBytes,
      archived: isArchived,
      blank: isBlank,
    };

    if (isArchived) archived.push(item);
    else if (isBlank) blank.push(item);
  }

  archived.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  blank.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  return {
    archived,
    blank,
    totalArchivedBytes: archived.reduce((sum, x) => sum + x.sizeBytes, 0),
    totalBlankBytes: blank.reduce((sum, x) => sum + x.sizeBytes, 0),
  };
}

/**
 * Permanently delete a batch of sessions by ID, reporting per-session outcome.
 */
export async function executePurgeSessions(deps, request) {
  const rawIds = request?.sessionIds;
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    throw new SessionKitError('cleanup/empty-selection', 'sessionIds must be a non-empty array.', 400);
  }
  const uniqueIds = [...new Set(rawIds.filter((x) => typeof x === 'string' && x.trim() !== ''))];
  if (uniqueIds.length === 0) {
    throw new SessionKitError('cleanup/empty-selection', 'No valid sessionIds provided.', 400);
  }

  const deleted = [];
  const failed = [];
  for (const sessionId of uniqueIds) {
    try {
      await executeDeleteSession(deps, { sessionId });
      deleted.push(sessionId);
    } catch (error) {
      failed.push({
        sessionId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    deletedCount: deleted.length,
    failedCount: failed.length,
    deleted,
    failed,
  };
}

/**
 * Restore (unarchive) a batch of archived sessions by ID.
 */
export async function executeUnarchiveSessions(deps, request) {
  const { workspaceRegistry } = deps;
  if (!workspaceRegistry || typeof workspaceRegistry.unarchiveSession !== 'function') {
    throw new SessionKitError('unarchive/service-unavailable', 'workspaceRegistry.unarchiveSession is unavailable.', 503);
  }

  const rawIds = request?.sessionIds;
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    throw new SessionKitError('unarchive/empty-selection', 'sessionIds must be a non-empty array.', 400);
  }
  const uniqueIds = [...new Set(rawIds.filter((x) => typeof x === 'string' && x.trim() !== ''))];
  if (uniqueIds.length === 0) {
    throw new SessionKitError('unarchive/empty-selection', 'No valid sessionIds provided.', 400);
  }

  const restored = [];
  const failed = [];
  for (const sessionId of uniqueIds) {
    if (!SAFE_SESSION_ID_RE.test(sessionId)) {
      failed.push({ sessionId, error: 'Invalid session identifier.' });
      continue;
    }
    try {
      await workspaceRegistry.unarchiveSession(sessionId);
      restored.push(sessionId);
    } catch (error) {
      failed.push({
        sessionId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    restoredCount: restored.length,
    failedCount: failed.length,
    restored,
    failed,
  };
}
