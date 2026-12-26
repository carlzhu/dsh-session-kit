/**
 * Additional session operations:
 * - `exportSession`: Export a session as clean Markdown or structured JSON.
 * - `moveSession`: Move a session from its current workspace to another workspace.
 * - `duplicateSession`: Clone a session at its latest completed turn boundary.
 * - `getSessionInfo`: Inspect turns, events, disk usage, lineage, and log path.
 *
 * @module dsh-session-kit/session-ops
 */

import { randomUUID } from 'node:crypto';
import { basename, dirname } from 'node:path';
import {
  disposeObservation,
  extractLatestSessionTitle,
  extractMessageParts,
  isHumanUserMessage,
  SessionKitError,
} from './config.js';
import { dirSizeBytes, locateSessionLogPath } from './delete-core.js';

function sanitizeFileSlug(text) {
  const cleaned = String(text || 'session')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return cleaned || 'session';
}

function formatIso(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '';
  try {
    return new Date(ms).toISOString();
  } catch {
    return '';
  }
}

/**
 * Render a session's events into clean, readable Markdown.
 *
 * @param {Record<string, any>} header
 * @param {readonly Record<string, any>[]} events
 * @param {{ includeReasoning?: boolean, includeTools?: boolean, locale?: string }} [options]
 */
export function renderSessionMarkdown(header, events, options = {}) {
  const includeReasoning = options.includeReasoning === true;
  const includeTools = options.includeTools === true;
  const isZh = typeof options.locale === 'string' && options.locale.toLowerCase().startsWith('zh');

  const title = extractLatestSessionTitle(events)?.title || (header.cwd ? basename(header.cwd) : header.id);
  const lines = [
    `# ${title}`,
    '',
    `- **Session ID**: \`${header.id}\``,
    ...(header.cwd ? [`- **Workspace**: \`${header.cwd}\``] : []),
    ...(header.createdAt ? [`- **Created**: ${formatIso(header.createdAt)}`] : []),
    ...(header.parentSession ? [`- **Parent Session**: \`${header.parentSession}\` (${header.origin || 'fork'})`] : []),
    '',
    '---',
    '',
  ];

  // Collect tool results keyed by callId so tool blocks stay compact & paired.
  const toolResults = new Map();
  for (const ev of events) {
    if (ev?.type === 'tool/result') {
      const callId = ev.data?.message?.source?.callId || ev.data?.callId;
      if (callId) {
        const { text } = extractMessageParts(ev.data?.message?.content ?? ev.data?.content);
        toolResults.set(callId, text);
      }
    }
  }

  let turnIdx = 0;
  for (const ev of events) {
    if (!ev) continue;
    if (isHumanUserMessage(ev)) {
      turnIdx += 1;
      const { text } = extractMessageParts(ev.data?.content);
      const ts = formatIso(ev.time);
      lines.push(`## ${isZh ? `第 ${turnIdx} 轮 · 用户` : `Turn ${turnIdx} · User`}${ts ? ` (${ts})` : ''}`);
      lines.push('');
      lines.push(text);
      lines.push('');
      continue;
    }

    if (ev.type === 'assistant/message') {
      const content = ev.data?.message?.content;
      const { text, reasoning } = extractMessageParts(content, { includeReasoning });
      if (!text && (!includeReasoning || !reasoning)) continue;

      if (includeReasoning && reasoning) {
        lines.push(`<details><summary>${isZh ? '思考过程' : 'Reasoning'}</summary>`);
        lines.push('');
        lines.push(reasoning);
        lines.push('');
        lines.push('</details>');
        lines.push('');
      }
      if (text) {
        lines.push(`### ${isZh ? '助手回复' : 'Assistant'}`);
        lines.push('');
        lines.push(text);
        lines.push('');
      }
      continue;
    }

    if (includeTools && ev.type === 'tool/call') {
      const toolName = ev.data?.name || 'tool';
      const args = typeof ev.data?.arguments === 'string' ? ev.data.arguments : JSON.stringify(ev.data?.arguments ?? {});
      const callId = ev.data?.callId;
      const output = callId ? toolResults.get(callId) : undefined;
      lines.push(`<details><summary>${isZh ? '工具调用' : 'Tool Call'}: <code>${toolName}</code></summary>`);
      lines.push('');
      lines.push('```json');
      lines.push(args.slice(0, 2000));
      lines.push('```');
      if (output) {
        lines.push('');
        lines.push('```text');
        lines.push(output.slice(0, 3000));
        lines.push('```');
      }
      lines.push('');
      lines.push('</details>');
      lines.push('');
    }
  }

  return {
    title,
    filename: `${sanitizeFileSlug(title)}.md`,
    content: lines.join('\n').trimEnd() + '\n',
  };
}

/**
 * Export a session in Markdown or JSON format.
 */
export async function executeExportSession(deps, request) {
  const { sessionQuery } = deps;
  const sessionId = request?.sessionId;
  const format = request?.format === 'json' ? 'json' : 'markdown';
  if (typeof sessionId !== 'string' || sessionId.trim() === '') {
    throw new SessionKitError('export/invalid-session-id', 'sessionId must be a non-empty string.', 400);
  }
  if (!sessionQuery || typeof sessionQuery.observeSession !== 'function') {
    throw new SessionKitError('export/service-unavailable', 'sessionQuery service is unavailable.', 503);
  }

  let observed;
  try {
    observed = await sessionQuery.observeSession(sessionId);
  } catch (error) {
    const code = error && typeof error === 'object' ? error.code : undefined;
    if (code === 'SESSION_QUERY_SESSION_NOT_FOUND') {
      throw new SessionKitError('export/session-not-found', `Session "${sessionId}" was not found.`, 404);
    }
    throw new SessionKitError('export/observe-failed', error instanceof Error ? error.message : String(error), 500);
  }

  try {
    const header = observed.header ?? { id: sessionId };
    const events = observed.events ?? [];
    if (format === 'json') {
      const title = extractLatestSessionTitle(events)?.title || header.id;
      return {
        format: 'json',
        mimeType: 'application/json',
        filename: `${sanitizeFileSlug(title)}.json`,
        content: JSON.stringify({ header, events }, null, 2),
      };
    }

    const md = renderSessionMarkdown(header, events, {
      includeReasoning: Boolean(request?.includeReasoning),
      includeTools: Boolean(request?.includeTools),
      locale: request?.locale,
    });
    return {
      format: 'markdown',
      mimeType: 'text/markdown',
      filename: md.filename,
      content: md.content,
    };
  } finally {
    disposeObservation(observed);
  }
}

/**
 * List available workspaces (used by Move Session and Merge Sessions UIs).
 */
export function listWorkspaces(deps) {
  const { workspaceRegistry } = deps;
  const workspaces = typeof workspaceRegistry?.list === 'function' ? workspaceRegistry.list() : [];
  return workspaces.map((ws) => ({
    id: ws.id,
    title: ws.title || (ws.path ? basename(ws.path) : ws.id),
    path: ws.path ?? '',
    sessionCount: Array.isArray(ws.sessionIds) ? ws.sessionIds.length : 0,
  }));
}

/**
 * Move a session from its current workspace(s) into `targetWorkspaceId`.
 */
export async function executeMoveSession(deps, request) {
  const { workspaceRegistry } = deps;
  const sessionId = request?.sessionId;
  const targetWorkspaceId = request?.targetWorkspaceId;

  if (typeof sessionId !== 'string' || sessionId.trim() === '') {
    throw new SessionKitError('move/invalid-session-id', 'sessionId must be a non-empty string.', 400);
  }
  if (typeof targetWorkspaceId !== 'string' || targetWorkspaceId.trim() === '') {
    throw new SessionKitError('move/invalid-workspace-id', 'targetWorkspaceId must be a non-empty string.', 400);
  }
  if (!workspaceRegistry || typeof workspaceRegistry.list !== 'function') {
    throw new SessionKitError('move/service-unavailable', 'workspaceRegistry is unavailable.', 503);
  }

  const workspaces = workspaceRegistry.list();
  const target = workspaces.find((ws) => ws.id === targetWorkspaceId);
  if (!target) {
    throw new SessionKitError('move/workspace-not-found', `Workspace "${targetWorkspaceId}" was not found.`, 404);
  }

  const detachedFrom = [];
  for (const ws of workspaces) {
    if (ws.id === target.id) continue;
    if (Array.isArray(ws.sessionIds) && ws.sessionIds.includes(sessionId)) {
      if (typeof ws.detachSession === 'function') {
        await ws.detachSession(sessionId);
        detachedFrom.push(ws.id);
      }
    }
  }

  const alreadyInTarget = Array.isArray(target.sessionIds) && target.sessionIds.includes(sessionId);
  if (!alreadyInTarget && typeof target.attachSession === 'function') {
    await target.attachSession(sessionId);
  }

  return {
    sessionId,
    targetWorkspaceId: target.id,
    targetWorkspaceTitle: target.title || (target.path ? basename(target.path) : target.id),
    detachedFrom,
    moved: !alreadyInTarget || detachedFrom.length > 0,
  };
}

/**
 * Duplicate a session at its latest completed turn boundary (or end of log).
 */
export async function executeDuplicateSession(deps, request) {
  const { sessionQuery, sessionController, workspaceRegistry } = deps;
  const generateId = deps.generateId ?? (() => `session-${randomUUID()}`);
  const sessionId = request?.sessionId;
  const isZh = typeof request?.locale === 'string' && request.locale.toLowerCase().startsWith('zh');

  if (typeof sessionId !== 'string' || sessionId.trim() === '') {
    throw new SessionKitError('duplicate/invalid-session-id', 'sessionId must be a non-empty string.', 400);
  }
  if (!sessionQuery || typeof sessionQuery.observeSession !== 'function') {
    throw new SessionKitError('duplicate/service-unavailable', 'sessionQuery service is unavailable.', 503);
  }

  let observed;
  try {
    observed = await sessionQuery.observeSession(sessionId);
  } catch (error) {
    const code = error && typeof error === 'object' ? error.code : undefined;
    if (code === 'SESSION_QUERY_SESSION_NOT_FOUND') {
      throw new SessionKitError('duplicate/session-not-found', `Session "${sessionId}" was not found.`, 404);
    }
    throw new SessionKitError('duplicate/observe-failed', error instanceof Error ? error.message : String(error), 500);
  }

  let childId;
  let newTitle;
  let workspace;

  try {
    const header = observed.header ?? { id: sessionId };
    if (header.origin === 'subagent') {
      throw new SessionKitError('duplicate/unsupported-origin', 'Subagent sessions cannot be duplicated.', 400);
    }
    const events = observed.events ?? [];
    if (events.length === 0) {
      throw new SessionKitError('duplicate/empty-session', 'Cannot duplicate an empty session.', 400);
    }

    // Prefer the latest turn/end seq so the clone is cleanly closed; otherwise latest event.
    let cutSeq = events[events.length - 1].seq ?? events.length - 1;
    for (let i = events.length - 1; i >= 0; i -= 1) {
      if (events[i]?.type === 'turn/end') {
        cutSeq = events[i].seq ?? i;
        break;
      }
    }

    const origTitle = extractLatestSessionTitle(events)?.title;
    const suffix = isZh ? '（副本）' : ' (Copy)';
    newTitle = origTitle ? `${origTitle}${suffix}` : undefined;

    const workspaces = typeof workspaceRegistry?.list === 'function' ? workspaceRegistry.list() : [];
    workspace = workspaces.find((ws) => Array.isArray(ws.sessionIds) && ws.sessionIds.includes(header.id));

    childId = generateId();
    const child = await observed.data.fork(childId, {
      at: cutSeq,
      meta: {
        parentSession: sessionId,
        ...(header.agentPreset !== undefined ? { agentPreset: header.agentPreset } : {}),
      },
    });
    try {
      if (typeof child.flush === 'function') await child.flush();
    } finally {
      if (typeof child.close === 'function') await child.close();
    }
  } finally {
    disposeObservation(observed);
  }

  if (sessionController && typeof sessionController.resolveAgent === 'function') {
    const activated = await sessionController.resolveAgent(childId);
    if (activated && typeof activated === 'object' && 'error' in activated && activated.error) {
      throw new SessionKitError(
        'duplicate/activate-failed',
        activated.error.message || 'Failed to activate duplicated session.',
        500,
      );
    }
  }

  if (newTitle && sessionController && typeof sessionController.rename === 'function') {
    await sessionController.rename({ sessionId: childId, title: newTitle }).catch(() => {});
  }

  if (workspace && typeof workspace.attachSession === 'function') {
    await workspace.attachSession(childId);
  }

  return {
    sessionId: childId,
    sourceSessionId: sessionId,
    title: newTitle,
  };
}

/**
 * Inspect detailed metadata, turn/event counts, lineage, and disk size of a session.
 */
export async function executeGetSessionInfo(deps, request) {
  const { sessionQuery, sessionPersistence, workspaceRegistry, dshHomePath, measureSize } = deps;
  const sessionId = request?.sessionId;
  if (typeof sessionId !== 'string' || sessionId.trim() === '') {
    throw new SessionKitError('info/invalid-session-id', 'sessionId must be a non-empty string.', 400);
  }
  if (!sessionQuery || typeof sessionQuery.observeSession !== 'function') {
    throw new SessionKitError('info/service-unavailable', 'sessionQuery service is unavailable.', 503);
  }

  let observed;
  try {
    observed = await sessionQuery.observeSession(sessionId);
  } catch (error) {
    const code = error && typeof error === 'object' ? error.code : undefined;
    if (code === 'SESSION_QUERY_SESSION_NOT_FOUND') {
      throw new SessionKitError('info/session-not-found', `Session "${sessionId}" was not found.`, 404);
    }
    throw new SessionKitError('info/observe-failed', error instanceof Error ? error.message : String(error), 500);
  }

  try {
    const header = observed.header ?? { id: sessionId };
    const events = observed.events ?? [];
    let turnCount = 0;
    let userMessageCount = 0;
    let assistantMessageCount = 0;
    let toolCallCount = 0;
    let lastEventTime = header.createdAt ?? 0;

    for (const ev of events) {
      if (!ev) continue;
      if (typeof ev.time === 'number' && ev.time > lastEventTime) lastEventTime = ev.time;
      if (ev.type === 'turn/start') turnCount += 1;
      else if (isHumanUserMessage(ev)) userMessageCount += 1;
      else if (ev.type === 'assistant/message') assistantMessageCount += 1;
      else if (ev.type === 'tool/call') toolCallCount += 1;
    }

    const workspaces = typeof workspaceRegistry?.list === 'function' ? workspaceRegistry.list() : [];
    const ownerWs = workspaces.find((ws) => Array.isArray(ws.sessionIds) && ws.sessionIds.includes(sessionId));
    const archived = Boolean(workspaceRegistry?.archivedSessionIds?.includes?.(sessionId));
    const pinned = Boolean(workspaceRegistry?.pinnedSessionIds?.has?.(sessionId));

    const logPath = await locateSessionLogPath({ sessionPersistence, dshHomePath }, header);
    const getSize = measureSize ?? dirSizeBytes;
    const sizeBytes = logPath ? await getSize(dirname(logPath)) : 0;

    return {
      sessionId: header.id,
      title: extractLatestSessionTitle(events)?.title || (header.cwd ? basename(header.cwd) : header.id),
      cwd: header.cwd ?? null,
      workspaceId: ownerWs?.id ?? null,
      workspaceTitle: ownerWs ? (ownerWs.title || (ownerWs.path ? basename(ownerWs.path) : ownerWs.id)) : null,
      origin: header.origin ?? 'normal',
      parentSession: header.parentSession ?? null,
      agentPreset: header.agentPreset ?? null,
      createdAt: header.createdAt ?? 0,
      updatedAt: lastEventTime,
      eventCount: events.length,
      turnCount,
      userMessageCount,
      assistantMessageCount,
      toolCallCount,
      archived,
      pinned,
      sizeBytes,
      logPath: logPath ?? null,
    };
  } finally {
    disposeObservation(observed);
  }
}
