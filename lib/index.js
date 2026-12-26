/**
 * dsh-session-kit — Host half (Cordis plugin for DeepSeek Harness >= 0.3.0-rc.1).
 *
 * Registers owner-authenticated routes on DSH's shared `/api` admission channel
 * (`ctx.connection.fetch.register`), where DSH enforces its Host/Origin trust
 * fence and browser session authentication automatically:
 *
 * - `GET  /api/dsh-session-kit/config` — returns normalized feature flags & UI config.
 * - `POST /api/dsh-session-kit/rewind` — rewinds a session to an assistant reply's context.
 * - `POST /api/dsh-session-kit/delete` — permanently deletes a session & its local artifacts.
 *
 * @module dsh-session-kit
 */

import { normalizeConfig, SessionKitError } from './config.js';
import { executeRewind } from './rewind-core.js';
import { executeDeleteSession } from './delete-core.js';

export const name = 'dsh-session-kit';

/**
 * Cordis v4 requires an array of required service names. Optional services
 * (`connection`, `sessionController`, `workspaceRegistry`, `sessions`,
 * `sessionPersistence`, `storageDomain`, `dshHomePath`) are resolved lazily via
 * `ctx.inject(['connection'], ...)` and `ctx.get(...)`.
 */
export const inject = ['sessionQuery'];

export const CONFIG_PATH = '/api/dsh-session-kit/config';
export const REWIND_PATH = '/api/dsh-session-kit/rewind';
export const DELETE_PATH = '/api/dsh-session-kit/delete';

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
  ctx.logger?.warn?.(`[dsh-session-kit] unexpected ${tag} error`, error);
  return jsonResponse(500, {
    ok: false,
    error: {
      code: 'session-kit/internal',
      message: error instanceof Error ? error.message : String(error),
    },
  });
}

function readService(ctx, key) {
  return ctx.get ? ctx.get(key) : ctx[key];
}

/**
 * Build Fetch handler for `POST /api/dsh-session-kit/rewind`.
 */
export function createRewindHandler(ctx, config) {
  return async (request) => {
    try {
      if (!config.features.rewindHere) {
        throw new SessionKitError('rewind/disabled', 'Rewind feature is disabled in plugin config.', 403);
      }
      const body = await parseJsonObject(request);
      const value = await executeRewind(
        {
          sessionQuery: ctx.sessionQuery,
          sessionController: readService(ctx, 'sessionController'),
          workspaceRegistry: readService(ctx, 'workspaceRegistry'),
        },
        {
          sessionId: body.sessionId,
          messageId: body.messageId,
        },
        config,
      );
      return jsonResponse(200, { ok: true, value });
    } catch (error) {
      return errorResponse(ctx, 'rewind', error);
    }
  };
}

/**
 * Build Fetch handler for `POST /api/dsh-session-kit/delete`.
 */
export function createDeleteHandler(ctx, config) {
  return async (request) => {
    try {
      if (!config.features.deleteSession) {
        throw new SessionKitError('delete/disabled', 'Delete session feature is disabled in plugin config.', 403);
      }
      const body = await parseJsonObject(request);
      const value = await executeDeleteSession(
        {
          sessions: readService(ctx, 'sessions'),
          sessionPersistence: readService(ctx, 'sessionPersistence'),
          workspaceRegistry: readService(ctx, 'workspaceRegistry'),
          storageDomain: readService(ctx, 'storageDomain'),
          dshHomePath: readService(ctx, 'dshHomePath'),
          parallel: typeof ctx.parallel === 'function' ? ctx.parallel.bind(ctx) : undefined,
          emit: typeof ctx.emit === 'function' ? ctx.emit.bind(ctx) : undefined,
        },
        {
          sessionId: body.sessionId,
        },
      );
      return jsonResponse(200, { ok: true, value });
    } catch (error) {
      return errorResponse(ctx, 'delete', error);
    }
  };
}

/**
 * Mount all host routes on `ctx.connection.fetch`.
 * @param {any} ctx
 * @param {unknown} [rawConfig]
 */
export function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig);

  const mountRoutes = (scope) => {
    const connection = readService(scope, 'connection');
    if (!connection?.fetch || typeof connection.fetch.register !== 'function') {
      scope.logger?.warn?.('[dsh-session-kit] connection.fetch unavailable; HTTP routes not registered');
      return;
    }

    const disposeConfig = connection.fetch.register({
      path: CONFIG_PATH,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async () => jsonResponse(200, { ok: true, value: config }),
    });

    const disposeRewind = connection.fetch.register({
      path: REWIND_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: createRewindHandler(scope, config),
    });

    const disposeDelete = connection.fetch.register({
      path: DELETE_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: createDeleteHandler(scope, config),
    });

    scope.effect(() => async () => {
      await Promise.allSettled([
        Promise.resolve(disposeConfig?.()),
        Promise.resolve(disposeRewind?.()),
        Promise.resolve(disposeDelete?.()),
      ]);
    }, 'dsh-session-kit: api routes');

    scope.logger?.info?.('[dsh-session-kit] host routes registered');
  };

  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection'], mountRoutes);
  } else if (ctx.connection) {
    mountRoutes(ctx);
  }
}
