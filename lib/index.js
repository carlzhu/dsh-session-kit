/**
 * dsh-session-kit — Host half (Cordis plugin for DeepSeek Harness >= 0.3.0-rc.1).
 *
 * Registers all toolkit endpoints exclusively on DSH's shared `/api` admission
 * channel (`ctx.connection.fetch.register`), enforcing Host/Origin trust and
 * owner authentication automatically.
 *
 * @module dsh-session-kit
 */

import { normalizeConfig, SessionKitError } from './config.js';
import { executeRecallPrompt, executeRewind } from './rewind-core.js';
import {
  executeDeleteSession,
  executePurgeSessions,
  executeUnarchiveSessions,
  listCleanupCandidates,
} from './delete-core.js';
import {
  executeExportSession,
  executeGetSessionInfo,
  executeImportSession,
  executeMoveSession,
  listWorkspaces,
} from './session-ops.js';
import { executeMergeSessions, listMergeCandidates } from './merge-core.js';

export const name = 'dsh-session-kit';

/** Cordis v4 array inject; optional services resolved via ctx.get / ctx.inject. */
export const inject = ['sessionQuery'];

export const ROUTES = Object.freeze({
  CONFIG: '/api/dsh-session-kit/config',
  REWIND: '/api/dsh-session-kit/rewind',
  RECALL: '/api/dsh-session-kit/recall',
  DELETE: '/api/dsh-session-kit/delete',
  CLEANUP_CANDIDATES: '/api/dsh-session-kit/cleanup-candidates',
  PURGE: '/api/dsh-session-kit/purge',
  UNARCHIVE: '/api/dsh-session-kit/unarchive',
  EXPORT: '/api/dsh-session-kit/export',
  IMPORT: '/api/dsh-session-kit/import',
  WORKSPACES: '/api/dsh-session-kit/workspaces',
  MOVE: '/api/dsh-session-kit/move',
  INFO: '/api/dsh-session-kit/info',
  MERGE_CANDIDATES: '/api/dsh-session-kit/merge-candidates',
  MERGE: '/api/dsh-session-kit/merge',
});

export const CONFIG_PATH = ROUTES.CONFIG;
export const REWIND_PATH = ROUTES.REWIND;
export const DELETE_PATH = ROUTES.DELETE;

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

async function parseJsonObject(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    throw new SessionKitError('session-kit/bad-json', 'Request body must be valid JSON.', 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new SessionKitError('session-kit/bad-request', 'Request body must be a JSON object.', 400);
  }
  return body;
}

function errorResponse(ctx, tag, error) {
  if (error instanceof SessionKitError) {
    return jsonResponse(error.status, {
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        details: error.details,
      },
    });
  }
  const logger = readService(ctx, 'logger');
  logger?.warn?.(`[dsh-session-kit] unexpected ${tag} error`, error);
  return jsonResponse(500, {
    ok: false,
    error: {
      code: 'session-kit/internal',
      message: 'Unexpected internal error while processing the request.',
    },
  });
}

function readService(ctx, key) {
  if (!ctx) return undefined;
  return typeof ctx.get === 'function' ? ctx.get(key) : ctx[key];
}

function buildDeps(ctx) {
  return {
    sessionQuery: readService(ctx, 'sessionQuery'),
    sessionController: readService(ctx, 'sessionController'),
    sessions: readService(ctx, 'sessions'),
    agents: readService(ctx, 'agents'),
    sessionPersistence: readService(ctx, 'sessionPersistence'),
    workspaceRegistry: readService(ctx, 'workspaceRegistry'),
    storageDomain: readService(ctx, 'storageDomain'),
    dshHomePath: readService(ctx, 'dshHomePath'),
    parallel: typeof ctx.parallel === 'function' ? ctx.parallel.bind(ctx) : undefined,
    emit: typeof ctx.emit === 'function' ? ctx.emit.bind(ctx) : undefined,
  };
}

function wrapPost(ctx, tag, enabledCheck, fn) {
  return async (request) => {
    try {
      if (!enabledCheck()) {
        throw new SessionKitError(`${tag}/disabled`, `Feature "${tag}" is disabled in plugin config.`, 403);
      }
      const body = await parseJsonObject(request);
      const value = await fn(buildDeps(ctx), body);
      return jsonResponse(200, { ok: true, value });
    } catch (error) {
      return errorResponse(ctx, tag, error);
    }
  };
}

function wrapGet(ctx, tag, enabledCheck, fn) {
  return async () => {
    try {
      if (!enabledCheck()) {
        throw new SessionKitError(`${tag}/disabled`, `Feature "${tag}" is disabled in plugin config.`, 403);
      }
      const value = await fn(buildDeps(ctx));
      return jsonResponse(200, { ok: true, value });
    } catch (error) {
      return errorResponse(ctx, tag, error);
    }
  };
}

export function createRewindHandler(ctx, config) {
  return wrapPost(ctx, 'rewind', () => config.features.rewindHere, (deps, body) => executeRewind(deps, body, config));
}

export function createRecallHandler(ctx, config) {
  return wrapPost(ctx, 'recall', () => config.features.recallPrompt, (deps, body) => executeRecallPrompt(deps, body, config));
}

export function createDeleteHandler(ctx, config) {
  return wrapPost(ctx, 'delete', () => config.features.deleteSession, (deps, body) => executeDeleteSession(deps, body));
}

/**
 * Mount all host routes on `ctx.connection.fetch`.
 * @param {any} ctx
 * @param {unknown} [rawConfig]
 */
export function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig);

  const mountRoutes = (scope) => {
    const logger = readService(scope, 'logger');
    const connection = readService(scope, 'connection');
    if (!connection?.fetch || typeof connection.fetch.register !== 'function') {
      logger?.warn?.('[dsh-session-kit] connection.fetch unavailable; HTTP routes not registered');
      return;
    }

    const registrations = [
      {
        path: ROUTES.CONFIG,
        methods: ['GET'],
        fetch: async () => jsonResponse(200, { ok: true, value: config }),
      },
      {
        path: ROUTES.REWIND,
        methods: ['POST'],
        fetch: createRewindHandler(scope, config),
      },
      {
        path: ROUTES.RECALL,
        methods: ['POST'],
        fetch: createRecallHandler(scope, config),
      },
      {
        path: ROUTES.DELETE,
        methods: ['POST'],
        fetch: createDeleteHandler(scope, config),
      },
      {
        path: ROUTES.CLEANUP_CANDIDATES,
        methods: ['GET'],
        fetch: wrapGet(scope, 'cleanup', () => config.features.purgeArchived, (deps) => listCleanupCandidates(deps)),
      },
      {
        path: ROUTES.PURGE,
        methods: ['POST'],
        fetch: wrapPost(scope, 'cleanup', () => config.features.purgeArchived, (deps, body) => executePurgeSessions(deps, body)),
      },
      {
        path: ROUTES.UNARCHIVE,
        methods: ['POST'],
        fetch: wrapPost(scope, 'unarchive', () => config.features.purgeArchived, (deps, body) => executeUnarchiveSessions(deps, body)),
      },
      {
        path: ROUTES.EXPORT,
        methods: ['POST'],
        fetch: wrapPost(scope, 'export', () => config.features.exportSession, (deps, body) => executeExportSession(deps, body)),
      },
      {
        path: ROUTES.IMPORT,
        methods: ['POST'],
        fetch: wrapPost(scope, 'import', () => config.features.importSession, (deps, body) => executeImportSession(deps, body)),
      },
      {
        path: ROUTES.WORKSPACES,
        methods: ['GET'],
        fetch: wrapGet(
          scope,
          'workspaces',
          () => config.features.moveSession || config.features.mergeSessions || config.features.importSession,
          (deps) => ({ workspaces: listWorkspaces(deps) }),
        ),
      },
      {
        path: ROUTES.MOVE,
        methods: ['POST'],
        fetch: wrapPost(scope, 'move', () => config.features.moveSession, (deps, body) => executeMoveSession(deps, body)),
      },
      {
        path: ROUTES.INFO,
        methods: ['POST'],
        fetch: wrapPost(scope, 'info', () => config.features.sessionInfo, (deps, body) => executeGetSessionInfo(deps, body)),
      },
      {
        path: ROUTES.MERGE_CANDIDATES,
        methods: ['GET'],
        fetch: wrapGet(scope, 'merge', () => config.features.mergeSessions, (deps) => listMergeCandidates(deps)),
      },
      {
        path: ROUTES.MERGE,
        methods: ['POST'],
        fetch: wrapPost(scope, 'merge', () => config.features.mergeSessions, (deps, body) => executeMergeSessions(deps, body)),
      },
    ];

    const disposers = registrations.map((r) => connection.fetch.register({
      path: r.path,
      methods: r.methods,
      requestBody: 'buffered',
      fetch: r.fetch,
    }));

    scope.effect(() => async () => {
      await Promise.allSettled(disposers.map((dispose) => Promise.resolve(dispose?.())));
    }, 'dsh-session-kit: api routes');

    logger?.info?.(`[dsh-session-kit] ${registrations.length} host routes registered`);
  };

  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection'], mountRoutes);
  } else if (readService(ctx, 'connection')) {
    mountRoutes(ctx);
  }
}
