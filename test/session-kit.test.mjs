import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import vm from 'node:vm';

import { normalizeConfig, SessionKitError } from '../lib/config.js';
import {
  executeRecallPrompt,
  executeRewind,
  extractLatestSessionTitle,
  resolveRecallBoundary,
  resolveRewindBoundary,
} from '../lib/rewind-core.js';
import {
  executeDeleteSession,
  executePurgeSessions,
  executeUnarchiveSessions,
  listCleanupCandidates,
} from '../lib/delete-core.js';
import {
  buildImportPrompt,
  executeExportSession,
  executeGetSessionInfo,
  executeImportSession,
  parseImportedContent,
  renderSessionMarkdown,
} from '../lib/session-ops.js';
import { extractSessionFilePaths } from '../lib/transcript.js';
import {
  apply,
  createDeleteHandler,
  createRewindHandler,
  inject as hostInject,
  ROUTES,
} from '../lib/index.js';

function makeSampleEvents() {
  return [
    { seq: 0, type: 'session/start', time: 1000, data: {} },
    { seq: 1, type: 'turn/start', time: 1001, data: { turn: 1 } },
    {
      seq: 2,
      type: 'user/message',
      time: 1002,
      data: { id: 'u-1', content: [{ type: 'text', text: 'Inspect `src/auth.ts`' }], source: { kind: 'user' } },
    },
    {
      seq: 3,
      type: 'tool/call',
      time: 1003,
      data: { turn: 1, step: 1, callId: 'c1', name: 'read_file', arguments: JSON.stringify({ path: 'src/auth.ts' }) },
    },
    {
      seq: 4,
      type: 'tool/result',
      time: 1004,
      data: { message: { source: { callId: 'c1' }, content: [{ type: 'text', text: 'export const auth = 1;' }] } },
    },
    {
      seq: 5,
      type: 'assistant/message',
      time: 1005,
      data: {
        turn: 1,
        step: 1,
        message: {
          id: 'msg-1',
          content: [
            { type: 'reasoning', text: 'Checked auth file.' },
            { type: 'text', text: 'Auth looks clean.' },
          ],
        },
      },
    },
    { seq: 6, type: 'turn/end', time: 1006, data: { turn: 1, reason: { kind: 'completed' } } },
    { seq: 7, type: 'turn/start', time: 2000, data: { turn: 2 } },
    {
      seq: 8,
      type: 'user/message',
      time: 2001,
      data: { id: 'u-2', content: [{ type: 'text', text: 'Try wrong direction' }], source: { kind: 'user' } },
    },
    {
      seq: 9,
      type: 'assistant/message',
      time: 2002,
      data: { turn: 2, step: 1, message: { id: 'msg-2', content: [{ type: 'text', text: 'Oops.' }] } },
    },
    { seq: 10, type: 'turn/end', time: 2003, data: { turn: 2, reason: { kind: 'completed' } } },
    { seq: 11, type: 'session/title', time: 2004, data: { title: 'Auth Refactor' } },
  ];
}

describe('normalizeConfig', () => {
  it('enables all 7 features by default and validates rewind options', () => {
    const cfg = normalizeConfig(undefined);
    assert.deepEqual(Object.keys(cfg.features).sort(), [
      'deleteSession',
      'exportSession',
      'importSession',
      'purgeArchived',
      'recallPrompt',
      'rewindHere',
      'sessionInfo',
    ]);
    assert.equal(cfg.features.duplicateSession, undefined);
    assert.equal(cfg.features.mergeSessions, undefined);
    assert.equal(cfg.features.moveSession, undefined);
    assert.equal(cfg.rewind.originalAction, 'archive');
    assert.equal(normalizeConfig({ rewind: { originalAction: 'invalid' } }).rewind.originalAction, 'archive');
    assert.equal(normalizeConfig({ rewind: { originalAction: 'delete' } }).rewind.originalAction, 'delete');
  });
});

describe('rewind-core & recallPrompt', () => {
  it('resolves earlier assistant reply to matching turn/end seq', () => {
    const res = resolveRewindBoundary(makeSampleEvents(), 'msg-1');
    assert.equal(res.boundarySeq, 6);
    assert.equal(res.hasLaterActivity, true);
    assert.equal(res.discardedTurnCount, 1);
  });

  it('resolves recall boundary for Turn 2 and Turn 1 accurately', () => {
    const events = makeSampleEvents();
    const r2 = resolveRecallBoundary(events, 'u-2');
    assert.equal(r2.isFirstTurn, false);
    assert.equal(r2.previousTurnEndSeq, 6);
    assert.equal(r2.promptText, 'Try wrong direction');

    const r1 = resolveRecallBoundary(events, 'u-1');
    assert.equal(r1.isFirstTurn, true);
    assert.equal(r1.previousTurnEndSeq, null);
    assert.equal(r1.promptText, 'Inspect `src/auth.ts`');
  });

  it('executes rewind and activates child via sessionController', async () => {
    const events = makeSampleEvents();
    const calls = [];
    const observed = {
      header: { id: 'session-orig', agentPreset: 'standard' },
      events,
      data: {
        async fork(childId, options) {
          calls.push({ op: 'fork', childId, options });
          return { async flush() {}, async close() { calls.push({ op: 'close' }); } };
        },
      },
      [Symbol.dispose]() {},
    };
    const res = await executeRewind(
      {
        sessionQuery: { async observeSession() { return observed; } },
        sessionController: {
          async resolveAgent(id) { calls.push({ op: 'resolveAgent', id }); return { agent: { id } }; },
          async rename(req) { calls.push({ op: 'rename', req }); return { title: req.title, seq: 7 }; },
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
    );

    assert.equal(res.sessionId, 'session-rewound-1');
    assert.equal(res.preservedTitle, 'Auth Refactor');
    assert.ok(calls.findIndex((c) => c.op === 'resolveAgent') > calls.findIndex((c) => c.op === 'close'));
  });

  it('executes recallPrompt on Turn 2 (forks before Turn 2) and Turn 1 (creates fresh session)', async () => {
    const events = makeSampleEvents();
    const makeObs = () => ({
      header: { id: 'session-orig', agentPreset: 'standard' },
      events,
      data: {
        async fork() { return { async flush() {}, async close() {} }; },
      },
      [Symbol.dispose]() {},
    });

    const r2 = await executeRecallPrompt(
      {
        sessionQuery: { async observeSession() { return makeObs(); } },
        sessionController: { async resolveAgent(id) { return { agent: { id } }; }, async rename() {} },
        workspaceRegistry: { list: () => [{ id: 'ws-1', sessionIds: ['session-orig'], async attachSession() {} }] },
        generateId: () => 'session-recalled-2',
      },
      { sessionId: 'session-orig', messageId: 'u-2' },
    );
    assert.equal(r2.isFirstTurn, false);
    assert.equal(r2.sessionId, 'session-recalled-2');
    assert.equal(r2.promptText, 'Try wrong direction');

    const r1 = await executeRecallPrompt(
      {
        sessionQuery: { async observeSession() { return makeObs(); } },
        sessionController: { async create({ workspaceId }) { return { sessionId: `fresh-${workspaceId}` }; } },
        workspaceRegistry: { list: () => [{ id: 'ws-1', sessionIds: ['session-orig'] }] },
      },
      { sessionId: 'session-orig', messageId: 'u-1' },
    );
    assert.equal(r1.isFirstTurn, true);
    assert.equal(r1.sessionId, 'fresh-ws-1');
    assert.equal(r1.promptText, 'Inspect `src/auth.ts`');

    // Fallback: if sessionController.create fails on Turn 1, recall still returns workspaceId + promptText cleanly
    const r1Fallback = await executeRecallPrompt(
      {
        sessionQuery: { async observeSession() { return makeObs(); } },
        sessionController: { async create() { throw new Error('temporary host error'); } },
        workspaceRegistry: { list: () => [{ id: 'ws-1', sessionIds: ['session-orig'] }] },
      },
      { sessionId: 'session-orig', messageId: 'u-1' },
    );
    assert.equal(r1Fallback.isFirstTurn, true);
    assert.equal(r1Fallback.sessionId, null);
    assert.equal(r1Fallback.workspaceId, 'ws-1');
    assert.equal(r1Fallback.promptText, 'Inspect `src/auth.ts`');
  });
});

describe('delete-core & cleanup center', () => {
  it('deletes a session end-to-end and supports batch purge + cleanup listing', async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-sk-del-'));
    const dirA = join(tempRoot, 'proj', 'session-a');
    const dirB = join(tempRoot, 'proj', 'session-b');
    await mkdir(dirA, { recursive: true });
    await mkdir(dirB, { recursive: true });
    const logA = join(dirA, 'session.v4.jsonl.zstd');
    const logB = join(dirB, 'session.v4.jsonl.zstd');
    await writeFile(logA, '1234567890');
    await writeFile(logB, '12345');

    try {
      const candidates = await listCleanupCandidates({
        sessionQuery: {
          async listSessions() {
            return [
              { header: { id: 'session-a', cwd: '/tmp/proj', createdAt: 100 }, projections: { values: { title: 'Old Archived', sessionListMetadata: { blank: false, updatedAt: 200 } } } },
              { header: { id: 'session-b', cwd: '/tmp/proj', createdAt: 300 }, projections: { values: { sessionListMetadata: { blank: true, updatedAt: 300 } } } },
            ];
          },
        },
        sessionPersistence: {
          locate(meta) { return { path: meta.id === 'session-a' ? logA : logB }; },
        },
        workspaceRegistry: {
          archivedSessionIds: ['session-a'],
          list: () => [{ id: 'ws-1', title: 'proj', path: '/tmp/proj', sessionIds: ['session-a', 'session-b'] }],
        },
      });
      assert.equal(candidates.archived.length, 1);
      assert.equal(candidates.blank.length, 1);
      assert.equal(candidates.totalArchivedBytes, 10);
      assert.equal(candidates.totalBlankBytes, 5);

      const emitted = [];
      const purgeRes = await executePurgeSessions(
        {
          sessions: { get: () => undefined },
          sessionPersistence: {
            async stat(id) { return { header: { id } }; },
            locate(meta) { return { path: meta.id === 'session-a' ? logA : logB }; },
          },
          workspaceRegistry: {
            async unarchiveSession() {},
            async unpinSession() {},
            list: () => [{ id: 'ws-1', sessionIds: ['session-a', 'session-b'], async detachSession() {} }],
          },
          emit: (ev, id) => emitted.push(`${ev}:${id}`),
          stopSettleMs: 0,
        },
        { sessionIds: ['session-a', 'session-b'] },
      );
      assert.equal(purgeRes.deletedCount, 2);
      assert.equal(purgeRes.failedCount, 0);
      assert.deepEqual(emitted, ['api-session/removed:session-a', 'api-session/removed:session-b']);
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('rejects path-traversal sessionIds', async () => {
    await assert.rejects(
      () => executeDeleteSession({}, { sessionId: '../etc/passwd' }),
      (err) => err instanceof SessionKitError && err.status === 400,
    );
  });

  it('cascade-deletes descendant subagent sessions and removes session_projcache JSON files', async () => {
    const tempHome = await mkdtemp(join(tmpdir(), 'dsh-sk-cascade-'));
    const parentDir = join(tempHome, 'sessions', 'proj', 'sess-parent');
    const childDir = join(tempHome, 'sessions', 'proj', 'sub-child-1');
    const cacheDir = join(tempHome, 'storages', 'session_projcache', 'sessions');
    await mkdir(parentDir, { recursive: true });
    await mkdir(childDir, { recursive: true });
    await mkdir(cacheDir, { recursive: true });
    const parentLog = join(parentDir, 'session.v4.jsonl.zstd');
    const childLog = join(childDir, 'session.v4.jsonl.zstd');
    const parentCache = join(cacheDir, 'sess-parent.json');
    const childCache = join(cacheDir, 'sub-child-1.json');
    await writeFile(parentLog, 'parent');
    await writeFile(childLog, 'child');
    await writeFile(parentCache, '{}');
    await writeFile(childCache, '{}');

    try {
      const unarchived = [];
      const emitted = [];
      const res = await executeDeleteSession(
        {
          sessionQuery: {
            async listSessions() {
              return [
                { header: { id: 'sess-parent', origin: 'normal' } },
                { header: { id: 'sub-child-1', origin: 'subagent', parentSession: 'sess-parent' } },
              ];
            },
          },
          sessions: { get: () => undefined },
          sessionPersistence: {
            async stat(id) { return { header: { id, origin: 'normal' } }; },
            locate(meta) { return { path: meta.id === 'sess-parent' ? parentLog : childLog }; },
          },
          workspaceRegistry: {
            async unarchiveSession(id) { unarchived.push(id); },
            async unpinSession() {},
            list: () => [],
          },
          dshHomePath: (...parts) => join(tempHome, ...parts),
          emit: (ev, id) => emitted.push(`${ev}:${id}`),
          stopSettleMs: 0,
        },
        { sessionId: 'sess-parent' },
      );

      assert.equal(res.deleted, true);
      assert.equal(res.removedDiskDir, true);
      assert.deepEqual(res.cascadedSubagentIds, ['sub-child-1']);
      assert.deepEqual(unarchived, ['sess-parent', 'sub-child-1']);
      assert.deepEqual(emitted, ['api-session/removed:sess-parent', 'api-session/removed:sub-child-1']);
      await assert.rejects(() => readFile(parentCache));
      await assert.rejects(() => readFile(childCache));
      await assert.rejects(() => readFile(childLog));
    } finally {
      await rm(tempHome, { recursive: true, force: true });
    }
  });

  it('evicts live in-memory agent & session from Host registries so deleted sessions never bounce into Ungrouped', async () => {
    const events = [];
    const liveSessionStore = new Map();
    const liveAgentStore = new Map();
    const liveSession = {
      header: { id: 'sess-live', origin: 'normal' },
      data: { async close() { events.push('data.close'); } },
    };
    const liveAgent = {
      id: 'sess-live',
      cancel() { events.push('agent.cancel'); },
      scope: { dispose() { events.push('agent.scope.dispose'); } },
    };
    liveSessionStore.set('sess-live', {
      id: 'sess-live',
      session: liveSession,
      detach() { liveSessionStore.delete('sess-live'); events.push('session.detach'); },
    });
    liveAgentStore.set('sess-live', {
      id: 'sess-live',
      agent: liveAgent,
      detach() { liveAgentStore.delete('sess-live'); events.push('agent.detach'); },
    });

    const res = await executeDeleteSession(
      {
        sessions: {
          get: (id) => liveSessionStore.get(id)?.session,
          store: liveSessionStore,
        },
        agents: {
          get: (id) => liveAgentStore.get(id)?.agent,
          store: liveAgentStore,
        },
        workspaceRegistry: {
          async unarchiveSession() {},
          async unpinSession() {},
          list: () => [{ id: 'ws-1', sessionIds: ['sess-live'], async detachSession() { events.push('ws.detach'); } }],
        },
        emit: (ev, id) => events.push(`${ev}:${id}`),
        stopSettleMs: 0,
      },
      { sessionId: 'sess-live' },
    );

    assert.equal(res.deleted, true);
    assert.equal(liveSessionStore.has('sess-live'), false);
    assert.equal(liveAgentStore.has('sess-live'), false);
    assert.ok(events.includes('agent.scope.dispose'));
    assert.ok(events.includes('agent.detach'));
    assert.ok(events.includes('data.close'));
    assert.ok(events.includes('session.detach'));
    assert.ok(events.includes('ws.detach'));
  });

  it('batch-restores (unarchives) selected archived sessions and skips invalid IDs safely', async () => {
    const unarchived = [];
    const res = await executeUnarchiveSessions(
      {
        workspaceRegistry: {
          async unarchiveSession(id) {
            if (id === 'bad-boom') throw new Error('storage error');
            unarchived.push(id);
          },
        },
      },
      { sessionIds: ['s-1', 's-2', 's-1', '../evil', 'bad-boom'] },
    );
    assert.deepEqual(unarchived, ['s-1', 's-2']);
    assert.equal(res.restoredCount, 2);
    assert.equal(res.failedCount, 2);
    assert.deepEqual(res.restored, ['s-1', 's-2']);
  });
});

describe('session-ops (export, import, info)', () => {
  it('exports Markdown (with optional reasoning & tools) and JSON', async () => {
    const events = makeSampleEvents();
    const md = renderSessionMarkdown({ id: 's1', cwd: '/repo-a' }, events, {
      includeReasoning: true,
      includeTools: true,
      locale: 'zh',
    });
    assert.ok(md.content.includes('# Auth Refactor'));
    assert.ok(md.content.includes('思考过程'));
    assert.ok(md.content.includes('工具调用'));
    assert.ok(md.content.includes('Auth looks clean.'));

    const exportedJson = await executeExportSession(
      {
        sessionQuery: {
          async observeSession() {
            return { header: { id: 's1' }, events, [Symbol.dispose]() {} };
          },
        },
      },
      { sessionId: 's1', format: 'json' },
    );
    assert.equal(exportedJson.format, 'json');
    assert.equal(JSON.parse(exportedJson.content).events.length, events.length);
  });

  it('normalizes referenced files against the source workspace cwd', () => {
    const paths = extractSessionFilePaths(makeSampleEvents(), '/Users/dev/repo-backend');
    assert.deepEqual(paths, ['/Users/dev/repo-backend/src/auth.ts']);
  });

  it('imports exported JSON backups & Markdown transcripts with cross-workspace notice and overflow archive', async () => {
    const events = makeSampleEvents();
    const jsonPayload = JSON.stringify({
      version: 1,
      header: { id: 'orig-s1', cwd: '/Users/dev/repo-a' },
      events,
    });

    const parsedJson = parseImportedContent(jsonPayload, 'auth-refactor.json');
    assert.equal(parsedJson.format, 'json');
    assert.equal(parsedJson.title, 'Auth Refactor');
    assert.equal(parsedJson.sourceSessionId, 'orig-s1');
    assert.equal(parsedJson.sourceCwd, '/Users/dev/repo-a');
    assert.equal(parsedJson.turns.length, 2);
    assert.deepEqual(parsedJson.files, ['/Users/dev/repo-a/src/auth.ts']);

    const prompt = buildImportPrompt({
      parsed: parsedJson,
      targetWorkspace: { id: 'ws-b', title: 'repo-b', path: '/Users/dev/repo-b' },
      locale: 'zh',
    });
    assert.ok(prompt.includes('跨工作区提示'));
    assert.ok(prompt.includes('/Users/dev/repo-a/src/auth.ts'));
    assert.ok(prompt.includes('Auth looks clean.'));

    const mdDoc = '# Design Review\n\n- **Session ID**: `md-s9`\n- **Workspace**: `/Users/dev/docs`\n\n## Turn 1\nHello world\n';
    const parsedMd = parseImportedContent(mdDoc, 'review.md');
    assert.equal(parsedMd.format, 'markdown');
    assert.equal(parsedMd.title, 'Design Review');
    assert.equal(parsedMd.sourceSessionId, 'md-s9');
    assert.equal(parsedMd.sourceCwd, '/Users/dev/docs');

    const tempHome = await mkdtemp(join(tmpdir(), 'dsh-sk-import-'));
    try {
      let renamed = null;
      let sentPrompt = null;
      const wsList = [
        { id: 'ws-a', title: 'repo-a', path: '/Users/dev/repo-a', sessionIds: [] },
        { id: 'ws-b', title: 'repo-b', path: '/Users/dev/repo-b', sessionIds: [] },
      ];

      // 1) Draft mode (JSON)
      const draftRes = await executeImportSession(
        {
          sessionController: {
            async create({ workspaceId }) { return { sessionId: `imp-${workspaceId}` }; },
            async rename(req) { renamed = req; },
          },
          workspaceRegistry: { list: () => wsList },
        },
        { content: jsonPayload, targetWorkspaceId: 'ws-b', delivery: 'draft', locale: 'en' },
      );
      assert.equal(draftRes.sessionId, 'imp-ws-b');
      assert.equal(draftRes.format, 'json');
      assert.equal(draftRes.delivery, 'draft');
      assert.equal(draftRes.turnCount, 2);
      assert.equal(renamed.title, 'Auth Refactor');
      assert.ok(draftRes.draftPrompt.includes('Cross-Workspace Notice'));

      // 2) Send mode + overflow archive (Markdown)
      const sendRes = await executeImportSession(
        {
          sessionController: {
            async create({ workspaceId }) { return { sessionId: `imp-send-${workspaceId}` }; },
            async rename() {},
            async prompt(req) { sentPrompt = req; return { accepted: true }; },
          },
          workspaceRegistry: { list: () => wsList },
          dshHomePath: (...parts) => join(tempHome, ...parts),
          maxInlineChars: 120,
          generateId: () => 'abcdef12-3456-7890',
        },
        { content: mdDoc, targetWorkspaceId: 'ws-a', delivery: 'send', title: 'Custom Title', locale: 'en' },
      );
      assert.equal(sendRes.delivery, 'send');
      assert.equal(sendRes.title, 'Custom Title');
      assert.ok(sendRes.archivePath && sendRes.archivePath.endsWith('import-abcdef12.md'));
      assert.ok(sentPrompt && sentPrompt.content[0].text.includes(sendRes.archivePath));
      const archived = await readFile(sendRes.archivePath, 'utf8');
      assert.ok(archived.includes('Design Review'));
    } finally {
      await rm(tempHome, { recursive: true, force: true });
    }
  });

  it('returns detailed session info including counts and disk size', async () => {
    const events = makeSampleEvents();
    const info = await executeGetSessionInfo(
      {
        sessionQuery: {
          async observeSession() {
            return { header: { id: 's1', cwd: '/repo', createdAt: 1000 }, events, [Symbol.dispose]() {} };
          },
        },
        sessionPersistence: { locate: () => ({ path: '/tmp/s1/session.v4.jsonl.zstd' }) },
        workspaceRegistry: {
          archivedSessionIds: [],
          pinnedSessionIds: new Set(['s1']),
          list: () => [{ id: 'ws-1', title: 'repo', path: '/repo', sessionIds: ['s1'] }],
        },
        measureSize: async () => 4096,
      },
      { sessionId: 's1' },
    );
    assert.equal(info.turnCount, 2);
    assert.equal(info.userMessageCount, 2);
    assert.equal(info.assistantMessageCount, 2);
    assert.equal(info.toolCallCount, 1);
    assert.equal(info.sizeBytes, 4096);
    assert.equal(info.pinned, true);
  });
});

describe('host routes & browser bundle (lib/index.js + lib/client.js)', () => {
  it('registers all 11 authenticated routes, respects feature flags, and validates locale meta', async () => {
    assert.ok(Array.isArray(hostInject));
    assert.deepEqual(hostInject, ['sessionQuery']);

    for (const file of ['../locale/zh.json', '../locale/en.json']) {
      const parsed = JSON.parse(await readFile(new URL(file, import.meta.url), 'utf8'));
      assert.ok(parsed.meta?.title && parsed.meta?.description);
    }

    const routes = new Map();
    const cleanups = [];
    const services = {
      sessionQuery: {
        async observeSession() { throw new Error('boom internal'); },
        async listSessions() { return []; },
      },
      connection: {
        fetch: {
          register(r) { routes.set(r.path, r); return () => routes.delete(r.path); },
        },
      },
      logger: { info() {}, warn() {} },
    };

    // Strict Cordis v4 Context proxy: throws "cannot get property <p> without inject"
    // on ANY direct property read not in `allowed` (catching bugs like `ctx.root`!).
    const allowedHostProps = new Set(['sessionQuery', 'get', 'inject', 'effect', 'emit', 'parallel', 'on']);
    const rawHostCtx = {
      sessionQuery: services.sessionQuery,
      get(k) { return services[k]; },
      inject(deps, fn) { if (deps.includes('connection')) fn(ctx); },
      effect(fn) { cleanups.push(fn()); },
      emit() {},
      parallel: async () => {},
    };
    const ctx = new Proxy(rawHostCtx, {
      get(target, prop, receiver) {
        if (typeof prop === 'symbol' || allowedHostProps.has(prop)) return Reflect.get(target, prop, receiver);
        throw new Error(`cannot get property "${String(prop)}" without inject`);
      },
    });

    apply(ctx, { features: { importSession: false, purgeArchived: false } });
    assert.equal(routes.size, Object.keys(ROUTES).length);
    assert.equal(routes.size, 11);
    assert.ok(routes.has(ROUTES.UNARCHIVE));
    assert.equal('MOVE' in ROUTES, false);
    assert.equal('MERGE' in ROUTES, false);
    assert.equal('MERGE_CANDIDATES' in ROUTES, false);

    // Verify unexpected host errors return sanitized internal error (not raw proxy/internal crash)
    const recallErr = await routes.get(ROUTES.RECALL).fetch(
      new Request('http://localhost/api/dsh-session-kit/recall', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 's1', messageId: 'u1' }),
      }),
    );
    assert.equal(recallErr.status, 500);
    const recallErrBody = await recallErr.json();
    assert.equal(recallErrBody.ok, false);
    assert.ok(!String(recallErrBody.error?.message || '').includes('cannot get property'));

    const unarchiveDisabled = await routes.get(ROUTES.UNARCHIVE).fetch(
      new Request('http://localhost/api/dsh-session-kit/unarchive', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionIds: ['s-1'] }),
      }),
    );
    assert.equal(unarchiveDisabled.status, 403);

    const importDisabled = await routes.get(ROUTES.IMPORT).fetch(
      new Request('http://localhost/api/dsh-session-kit/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: 'hello', targetWorkspaceId: 'w1' }),
      }),
    );
    assert.equal(importDisabled.status, 403);

    const badRewind = await createRewindHandler(ctx, normalizeConfig({}))(
      new Request('http://localhost/api', { method: 'POST', body: 'bad' }),
    );
    assert.equal(badRewind.status, 400);

    const badDelete = await createDeleteHandler(ctx, normalizeConfig({}))(
      new Request('http://localhost/api', { method: 'POST', body: '[]' }),
    );
    assert.equal(badDelete.status, 400);

    for (const c of cleanups) await c();
    assert.equal(routes.size, 0);
  });

  it('loads client bundle, verifies zh/en key parity, registers native cascading context menus & slots, and orders openSession -> draft -> archive', async () => {
    const code = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8');
    let loadedModule = null;
    let dicts = null;
    const order = [];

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
                  useRef: (v) => ({ current: v }),
                };
              }
              if (dep === '@deepseek-ai/dsh-client-ui-primitives') {
                return {
                  Tooltip: () => null,
                  Modal: () => null,
                  Button: () => null,
                  IconTrashOutlineRegular: () => null,
                  IconBranchOutlineRegular: () => null,
                  IconLayersOutlineRegular: () => null,
                  IconDeliverDocRegular: () => null,
                };
              }
              if (dep === '@deepseek-ai/dsh-client-store') {
                return {
                  createSnapshotStore: (v) => ({
                    getSnapshot: () => v,
                    set: () => {},
                    subscribe: () => () => {},
                  }),
                };
              }
              throw new Error(`Unexpected require: ${dep}`);
            });
          },
        },
      },
      fetch: async (url) => {
        if (url === 'api/dsh-session-kit/delete') {
          return {
            ok: true,
            status: 200,
            async json() {
              return { ok: true, value: { sessionId: 's-del', deleted: true, cascadedSubagentIds: ['sub-1'] } };
            },
          };
        }
        if (url === 'api/dsh-session-kit/recall') {
          return {
            ok: true,
            status: 200,
            async json() {
              return {
                ok: true,
                value: {
                  isFirstTurn: false,
                  sessionId: 'session-recalled',
                  previousSessionId: 'session-orig',
                  promptText: 'edited prompt',
                  originalAction: 'archive',
                },
              };
            },
          };
        }
        return { ok: true, status: 200, async json() { return { ok: true, value: normalizeConfig({}) }; } };
      },
      console,
      setTimeout,
      clearTimeout,
    };

    vm.runInNewContext(code, sandbox);
    const slotIds = [];
    const iconKeys = [];
    const menuProviders = new Map();
    let recallInjected = null;
    let modalInjected = null;
    const removedEvents = [];
    let refreshCount = 0;

    const clientServices = {
      slots: {
        inject(name, factory) {
          for (const entry of factory()) {
            if (name === 'contextMenu.icon') {
              iconKeys.push(entry.meta.key);
            } else {
              slotIds.push(`${name}:${entry.meta.id}`);
              if (entry.meta.id === 'recall-prompt') recallInjected = entry.meta.inject();
              if (entry.meta.id === 'dsh-session-kit-modal') modalInjected = entry.meta.inject();
            }
          }
        },
        register(meta, component) { return { meta, component }; },
      },
      contextMenus: {
        register(provider) {
          menuProviders.set(provider.id, provider);
          return () => menuProviders.delete(provider.id);
        },
      },
      locale: {
        register(ns, d) {
          assert.equal(ns, 'dsh-session-kit');
          dicts = d;
          return () => {};
        },
        bind() {
          return (key) => dicts?.en?.[key] ?? key;
        },
        getSnapshot() { return { locale: 'en', revision: 1 }; },
        subscribe() { return () => {}; },
      },
      uiWorkspace: {
        openSession(id) { order.push(`open:${id}`); },
        async archiveSession(id) { order.push(`archive:${id}`); },
      },
      sessions: {
        binding: (id) => ({ id }),
        handleSessionRemoved(id) { removedEvents.push(id); },
        async refresh() { refreshCount += 1; },
      },
      conversation: {
        input: {
          requestDraftInitialization(binding, opts) {
            order.push(`draft:${binding.id}:${opts.prompt}`);
            return 'applied';
          },
        },
      },
    };
    const allowedClientProps = new Set(['slots', 'get', 'inject', 'effect']);
    const rawClientCtx = {
      slots: clientServices.slots,
      inject(deps, fn) { if (deps.includes('contextMenus')) fn(mockCtx); },
      get(k) { return clientServices[k]; },
      effect(fn) { fn(); },
    };
    const mockCtx = new Proxy(rawClientCtx, {
      get(target, prop, receiver) {
        if (typeof prop === 'symbol' || allowedClientProps.has(prop)) return Reflect.get(target, prop, receiver);
        throw new Error(`cannot get property "${String(prop)}" without inject`);
      },
    });

    loadedModule.apply(mockCtx);
    assert.deepEqual(
      Object.keys(dicts.zh).sort(),
      Object.keys(dicts.en).sort(),
      'zh and en locale keys must match 100%',
    );

    // Action-bar & overlay slots
    assert.ok(slotIds.includes('conversation.chat.assistant-actions:rewind-here'));
    assert.ok(slotIds.includes('conversation.chat.user-actions:recall-prompt'));
    assert.ok(slotIds.includes('shell.overlay:dsh-session-kit-modal'));
    assert.ok(slotIds.includes('shell.overlay:dsh-session-kit-toast'));

    // Context menu icon registrations
    assert.deepEqual(iconKeys.sort(), [
      'session-kit.cleanup',
      'session-kit.delete',
      'session-kit.export',
      'session-kit.import',
      'session-kit.info',
      'session-kit.root',
    ]);

    // Native cascading context menus (single cohesive submenu per target, zero clutter)
    assert.ok(menuProviders.has('session-kit.session.tools'));
    assert.equal(menuProviders.has('session-kit.session.delete'), false);
    assert.ok(menuProviders.has('session-kit.workspace.tools'));

    const sessionTools = menuProviders.get('session-kit.session.tools').resolve({ sessionId: 's1', displayTitle: 'Demo' });
    assert.equal(sessionTools.length, 1);
    assert.equal(sessionTools[0].separatorBefore, true);
    assert.deepEqual(
      Array.from(sessionTools[0].children, (c) => c.id),
      ['export', 'import', 'info', 'cleanup', 'delete'],
    );
    const deleteChild = sessionTools[0].children.find((c) => c.id === 'delete');
    assert.equal(deleteChild.danger, true);
    assert.equal(deleteChild.separatorBefore, true);

    const wsTools = menuProviders.get('session-kit.workspace.tools').resolve({ workspaceId: 'ws-1' });
    assert.equal(wsTools.length, 1);
    assert.deepEqual(Array.from(wsTools[0].children, (c) => c.id), ['ws-import', 'ws-cleanup']);

    await recallInjected.performRecall('session-orig', 'u-2', (k) => dicts.en[k]);
    assert.deepEqual(order, [
      'open:session-recalled',
      'draft:session-recalled:edited prompt',
      'archive:session-orig',
    ]);

    // Deleting a session immediately removes parent + cascaded subagent & refreshes sidebar list without restart
    const beforeDelRefresh = refreshCount;
    const delResult = await modalInjected.performDelete('s-del', (k) => dicts.en[k]);
    assert.equal(delResult.ok, true);
    assert.deepEqual(removedEvents, ['s-del', 'sub-1']);
    assert.equal(refreshCount, beforeDelRefresh + 1);
  });
});
