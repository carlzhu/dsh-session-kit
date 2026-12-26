import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import vm from 'node:vm';

import { normalizeConfig, SessionKitError } from '../lib/config.js';
import { executeRewind, extractLatestSessionTitle, resolveRewindBoundary } from '../lib/rewind-core.js';
import { executeDeleteSession } from '../lib/delete-core.js';
import {
  apply,
  CONFIG_PATH,
  createDeleteHandler,
  createRewindHandler,
  DELETE_PATH,
  inject as hostInject,
  REWIND_PATH,
} from '../lib/index.js';

function makeSampleEvents() {
  return [
    { seq: 0, type: 'session/start', time: 1000, data: {} },
    { seq: 1, type: 'turn/start', time: 1001, data: { turn: 1 } },
    { seq: 2, type: 'user/message', time: 1002, data: { content: 'hi' } },
    { seq: 3, type: 'assistant/message', time: 1003, data: { turn: 1, step: 1, message: { id: 'msg-1', content: 'hello' } } },
    { seq: 4, type: 'turn/end', time: 1004, data: { turn: 1, reason: { kind: 'completed' } } },
    { seq: 5, type: 'turn/start', time: 2000, data: { turn: 2 } },
    { seq: 6, type: 'user/message', time: 2001, data: { content: 'wrong branch' } },
    { seq: 7, type: 'assistant/message', time: 2002, data: { turn: 2, step: 1, message: { id: 'msg-2', content: 'oops' } } },
    { seq: 8, type: 'turn/end', time: 2003, data: { turn: 2, reason: { kind: 'completed' } } },
    { seq: 9, type: 'session/title', time: 2004, data: { title: 'Auth Refactor' } },
  ];
}

describe('normalizeConfig', () => {
  it('applies safe defaults and validates originalAction', () => {
    assert.deepEqual(normalizeConfig(undefined), {
      features: { rewindHere: true, deleteSession: true },
      rewind: { requireConfirm: true, preserveTitle: true, originalAction: 'archive' },
    });
    assert.deepEqual(
      normalizeConfig({
        features: { rewindHere: true, deleteSession: false },
        rewind: { requireConfirm: false, originalAction: 'delete' },
      }),
      {
        features: { rewindHere: true, deleteSession: false },
        rewind: { requireConfirm: false, preserveTitle: true, originalAction: 'delete' },
      },
    );
    assert.equal(normalizeConfig({ rewind: { originalAction: 'invalid' } }).rewind.originalAction, 'archive');
  });
});

describe('rewind-core', () => {
  it('resolves earlier assistant reply to matching turn/end seq', () => {
    const res = resolveRewindBoundary(makeSampleEvents(), 'msg-1');
    assert.equal(res.boundarySeq, 4);
    assert.equal(res.hasLaterActivity, true);
    assert.equal(res.discardedTurnCount, 1);
  });

  it('detects latest turn as alreadyAtBoundary', () => {
    const res = resolveRewindBoundary(makeSampleEvents(), 'msg-2');
    assert.equal(res.boundarySeq, 8);
    assert.equal(res.hasLaterActivity, false);
  });

  it('extracts latest non-empty session title', () => {
    assert.deepEqual(extractLatestSessionTitle(makeSampleEvents()), { title: 'Auth Refactor', seq: 9 });
  });

  it('forks with origin=rewind, activates via sessionController, preserves title & pin, and falls back to archive if delete disabled', async () => {
    const events = makeSampleEvents();
    const calls = [];
    const observed = {
      header: { id: 'session-orig', agentPreset: 'standard' },
      events,
      data: {
        async fork(childId, options) {
          calls.push({ op: 'fork', childId, options });
          return {
            async flush() { calls.push({ op: 'flush', childId }); },
            async close() { calls.push({ op: 'close', childId }); },
          };
        },
      },
      [Symbol.dispose]() { calls.push({ op: 'dispose' }); },
    };

    const result = await executeRewind(
      {
        sessionQuery: { async observeSession() { return observed; } },
        sessionController: {
          async resolveAgent(id) { calls.push({ op: 'resolveAgent', id }); return { agent: { id } }; },
          async rename(req) { calls.push({ op: 'rename', req }); return { title: req.title, seq: 6 }; },
        },
        workspaceRegistry: {
          pinnedSessionIds: new Set(['session-orig']),
          list: () => [{ id: 'ws-1', sessionIds: ['session-orig'], async attachSession(id) { calls.push({ op: 'attach', id }); } }],
          async pinSession(id) { calls.push({ op: 'pin', id }); },
          async unpinSession(id) { calls.push({ op: 'unpin', id }); },
        },
        generateId: () => 'session-rewound-1',
      },
      { sessionId: 'session-orig', messageId: 'msg-1' },
      { features: { rewindHere: true, deleteSession: false }, rewind: { originalAction: 'delete' } },
    );

    assert.equal(result.sessionId, 'session-rewound-1');
    assert.equal(result.originalAction, 'archive');
    assert.equal(result.preservedTitle, 'Auth Refactor');
    assert.ok(calls.findIndex((c) => c.op === 'resolveAgent') > calls.findIndex((c) => c.op === 'close'));
    assert.ok(calls.some((c) => c.op === 'rename' && c.req.title === 'Auth Refactor'));
    assert.ok(calls.some((c) => c.op === 'attach' && c.id === 'session-rewound-1'));
  });
});

describe('delete-core', () => {
  it('stops activity, unarchives/unpins, detaches workspace, purges projcache, removes disk dir, and emits api-session/removed', async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-sk-test-'));
    const sessionDir = join(tempRoot, 'proj-a', 'session-target-1');
    await mkdir(sessionDir, { recursive: true });
    const logPath = join(sessionDir, 'session.v4.jsonl.zstd');
    await writeFile(logPath, 'dummy');

    const steps = [];
    try {
      const result = await executeDeleteSession(
        {
          sessions: { get: () => undefined },
          sessionPersistence: {
            async stat(id) {
              return id === 'session-target-1' ? { header: { id, cwd: '/tmp/proj-a' } } : undefined;
            },
            locate() { return { path: logPath }; },
          },
          workspaceRegistry: {
            async unarchiveSession(id) { steps.push(`unarchive:${id}`); },
            async unpinSession(id) { steps.push(`unpin:${id}`); },
            list: () => [{
              id: 'ws-1',
              sessionIds: ['session-target-1', 'session-other'],
              async detachSession(id) { steps.push(`detach:${id}`); },
            }],
          },
          storageDomain: {
            get(name) {
              if (name !== 'session_projcache') return undefined;
              return {
                table(tbl) {
                  return { async delete(id) { steps.push(`projcache:${tbl}:${id}`); } };
                },
              };
            },
          },
          async parallel(ev, payload) { steps.push(`parallel:${ev}:${payload.sessionId}`); },
          emit(ev, id) { steps.push(`emit:${ev}:${id}`); },
          stopSettleMs: 0,
        },
        { sessionId: 'session-target-1' },
      );

      assert.deepEqual(result, {
        sessionId: 'session-target-1',
        deleted: true,
        removedDiskDir: true,
      });
      assert.deepEqual(steps, [
        'parallel:workspace/session-stop:session-target-1',
        'unarchive:session-target-1',
        'unpin:session-target-1',
        'detach:session-target-1',
        'projcache:sessions:session-target-1',
        'emit:api-session/removed:session-target-1',
      ]);

      await assert.rejects(() => readFile(logPath), { code: 'ENOENT' });
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('rejects path-traversal sessionIds with 400', async () => {
    await assert.rejects(
      () => executeDeleteSession({}, { sessionId: '../escape' }),
      (err) => err instanceof SessionKitError && err.code === 'delete/invalid-session-id' && err.status === 400,
    );
  });

  it('returns 404 when session does not exist', async () => {
    await assert.rejects(
      () => executeDeleteSession(
        {
          sessions: { get: () => undefined },
          sessionPersistence: { async stat() { return undefined; } },
        },
        { sessionId: 'session-missing' },
      ),
      (err) => err instanceof SessionKitError && err.code === 'delete/session-not-found' && err.status === 404,
    );
  });

  it('refuses deleting subagent sessions', async () => {
    await assert.rejects(
      () => executeDeleteSession(
        {
          sessions: { get: () => ({ header: { id: 'session-sub', origin: 'subagent' } }) },
        },
        { sessionId: 'session-sub' },
      ),
      (err) => err instanceof SessionKitError && err.code === 'delete/unsupported-origin' && err.status === 400,
    );
  });
});

describe('host routes & manifest contracts (lib/index.js)', () => {
  it('exports Cordis v4 array inject and valid zh/en locale meta files', async () => {
    assert.ok(Array.isArray(hostInject));
    assert.deepEqual(hostInject, ['sessionQuery']);

    for (const file of ['../locale/zh.json', '../locale/en.json']) {
      const parsed = JSON.parse(await readFile(new URL(file, import.meta.url), 'utf8'));
      assert.equal(typeof parsed.meta?.title, 'string');
      assert.ok(parsed.meta.title.trim().length > 0);
      assert.equal(typeof parsed.meta?.description, 'string');
      assert.ok(parsed.meta.description.trim().length > 0);
    }
  });

  it('registers config/rewind/delete routes, enforces feature flags, and disposes cleanly', async () => {
    const routes = new Map();
    const cleanups = [];
    const ctx = {
      sessionQuery: {
        async observeSession() {
          const e = new Error('missing');
          e.code = 'SESSION_QUERY_SESSION_NOT_FOUND';
          throw e;
        },
      },
      connection: {
        fetch: {
          register(route) {
            routes.set(route.path, route);
            return () => { routes.delete(route.path); };
          },
        },
      },
      get(k) { return this[k]; },
      inject(deps, fn) { if (deps.includes('connection')) fn(this); },
      effect(fn) { cleanups.push(fn()); },
      logger: { info() {}, warn() {} },
    };

    apply(ctx, { features: { rewindHere: true, deleteSession: false } });
    assert.ok(routes.has(CONFIG_PATH));
    assert.ok(routes.has(REWIND_PATH));
    assert.ok(routes.has(DELETE_PATH));

    const cfgRes = await routes.get(CONFIG_PATH).fetch(new Request('http://localhost/api/dsh-session-kit/config'));
    const cfgBody = await cfgRes.json();
    assert.equal(cfgBody.ok, true);
    assert.equal(cfgBody.value.features.deleteSession, false);

    const disabledDel = await routes.get(DELETE_PATH).fetch(
      new Request('http://localhost/api/dsh-session-kit/delete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 'session-1' }),
      }),
    );
    assert.equal(disabledDel.status, 403);

    const disabledRewindHandler = createRewindHandler(ctx, normalizeConfig({ features: { rewindHere: false } }));
    const disabledRewind = await disabledRewindHandler(
      new Request('http://localhost/api', { method: 'POST', body: JSON.stringify({ sessionId: 's', messageId: 'm' }) }),
    );
    assert.equal(disabledRewind.status, 403);

    const badDeleteHandler = createDeleteHandler(ctx, normalizeConfig({}));
    const badDel = await badDeleteHandler(new Request('http://localhost/api', { method: 'POST', body: 'bad-json' }));
    assert.equal(badDel.status, 400);

    for (const cleanup of cleanups) await cleanup();
    assert.equal(routes.size, 0);
  });
});

describe('browser bundle (lib/client.js)', () => {
  it('registers bilingual zh/en locale, rewind button, delete menu item + dialog, and switches before archiving', async () => {
    const code = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8');
    let loadedModule = null;
    const order = [];
    let registeredDicts = null;

    const sandbox = {
      window: {
        __ModuleLoader__: {
          load({ id, factory }) {
            assert.equal(id, 'dsh-session-kit');
            loadedModule = factory((dep) => {
              if (dep === 'react') {
                return {
                  Fragment: Symbol('Fragment'),
                  createElement: () => null,
                  useState: (v) => [v, () => {}],
                  useEffect: () => {},
                };
              }
              if (dep === '@deepseek-ai/dsh-client-ui-primitives') {
                return {
                  Tooltip: () => null,
                  MenuItemButton: () => null,
                  Modal: () => null,
                  Button: () => null,
                  IconTrashOutlineRegular: () => null,
                };
              }
              if (dep === '@deepseek-ai/dsh-client-store') {
                return { createSnapshotStore: (v) => ({ getSnapshot: () => v, set: () => {} }) };
              }
              throw new Error(`Unexpected require: ${dep}`);
            });
          },
        },
      },
      fetch: async (url) => {
        if (url === 'api/dsh-session-kit/rewind') {
          return {
            ok: true,
            status: 200,
            async json() {
              return {
                ok: true,
                value: {
                  alreadyAtBoundary: false,
                  sessionId: 'session-child',
                  previousSessionId: 'session-orig',
                  originalAction: 'archive',
                },
              };
            },
          };
        }
        if (url === 'api/dsh-session-kit/delete') {
          order.push('fetch:delete');
          return { ok: true, status: 200, async json() { return { ok: true, value: { deleted: true } }; } };
        }
        return {
          ok: true,
          status: 200,
          async json() { return { ok: true, value: normalizeConfig({}) }; },
        };
      },
      console,
      setTimeout,
      clearTimeout,
    };

    vm.runInNewContext(code, sandbox);
    assert.ok(loadedModule && typeof loadedModule.apply === 'function');

    const slotsRegistered = [];
    let rewindInjected = null;
    let deleteDialogInjected = null;

    const mockCtx = {
      slots: {
        inject(name, factory) {
          for (const entry of factory()) {
            slotsRegistered.push({ name, id: entry.meta.id, locale: entry.meta.locale });
            if (entry.meta.id === 'rewind-here') rewindInjected = entry.meta.inject();
            if (entry.meta.id === 'dsh-session-kit-delete-dialog') deleteDialogInjected = entry.meta.inject();
          }
        },
        register(meta, component) { return { meta, component }; },
      },
      locale: {
        register(ns, dicts) {
          assert.equal(ns, 'dsh-session-kit');
          registeredDicts = dicts;
          return () => {};
        },
      },
      uiWorkspace: {
        openSession(id) { order.push(`open:${id}`); },
        async archiveSession(id, opts) { order.push(`archive:${id}:${opts?.stopActivity}`); },
      },
      get(k) { return this[k]; },
      effect(fn) { fn(); },
    };

    loadedModule.apply(mockCtx);

    assert.ok(registeredDicts?.zh && registeredDicts?.en);
    assert.deepEqual(
      Object.keys(registeredDicts.zh).sort(),
      Object.keys(registeredDicts.en).sort(),
      'zh and en locale dictionaries must have identical key sets',
    );
    assert.deepEqual(
      slotsRegistered.map((s) => `${s.name}:${s.id}`),
      [
        'conversation.chat.assistant-actions:rewind-here',
        'sidebar.workspaces.session.menu.item:delete-session',
        'shell.overlay:dsh-session-kit-delete-dialog',
        'shell.overlay:dsh-session-kit-toast',
      ],
    );

    await rewindInjected.performRewind('session-orig', 'msg-1', (k) => registeredDicts.en[k]);
    assert.deepEqual(order, ['open:session-child', 'archive:session-orig:true']);

    const delRes = await deleteDialogInjected.performDelete('session-old', (k) => registeredDicts.en[k]);
    assert.equal(delRes.ok, true);
    assert.ok(order.includes('fetch:delete'));
  });
});
