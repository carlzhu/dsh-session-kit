/**
 * Session operations:
 * - `exportSession`: Export a session as clean Markdown or structured JSON.
 * - `importSession`: Import an exported JSON or Markdown transcript into a new
 *   session inside a chosen workspace (with cross-workspace path notice & overflow archive).
 * - `moveSession`: Move a session from its current workspace to another workspace.
 * - `getSessionInfo`: Inspect turns, events, disk usage, lineage, and log path.
 *
 * Note: Cloning/branching a session is already provided natively by DSH's
 * built-in "Fork" context-menu action, so we intentionally omit duplicate
 * functionality to keep the menu clean and non-redundant.
 *
 * @module dsh-session-kit/session-ops
 */

import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import {
  disposeObservation,
  extractLatestSessionTitle,
  extractMessageParts,
  isHumanUserMessage,
  SessionKitError,
} from './config.js';
import { dirSizeBytes, locateSessionLogPath } from './delete-core.js';
import { extractSessionFilePaths, extractSessionTurns, MAX_INLINE_CHARS } from './merge-core.js';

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
 * Parse an imported session payload (either DSH Session Kit JSON `{ header, events }`
 * or Markdown transcript) into a normalized structure ready for seeding a new session.
 */
export function parseImportedContent(rawContent, filename = '') {
  if (typeof rawContent !== 'string' || rawContent.trim() === '') {
    throw new SessionKitError('import/empty-content', 'Imported content must be non-empty.', 400);
  }

  const trimmed = rawContent.trim();
  const looksJson = trimmed.startsWith('{') || String(filename).toLowerCase().endsWith('.json');

  if (looksJson) {
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      if (String(filename).toLowerCase().endsWith('.json')) {
        throw new SessionKitError('import/invalid-json', 'Invalid JSON file format.', 400);
      }
      parsed = null;
    }

    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.events)) {
      const header = parsed.header && typeof parsed.header === 'object' ? parsed.header : {};
      const sourceCwd = typeof header.cwd === 'string' ? header.cwd : '';
      const title = extractLatestSessionTitle(parsed.events)?.title
        || (typeof header.title === 'string' && header.title.trim() ? header.title.trim() : '')
        || (filename ? filename.replace(/\.(json|md)$/i, '') : 'Imported Session');
      const turns = extractSessionTurns(parsed.events, 'compact');
      const files = extractSessionFilePaths(parsed.events, sourceCwd);

      return {
        format: 'json',
        title,
        sourceSessionId: typeof header.id === 'string' ? header.id : null,
        sourceCwd,
        turns,
        files,
        rawMarkdown: null,
      };
    }
  }

  // Markdown / plain text transcript import
  const headingMatch = /^#\s+(.+)$/m.exec(trimmed);
  const wsMatch = /^-\s+\*\*Workspace\*\*:\s+`([^`]+)`/m.exec(trimmed);
  const idMatch = /^-\s+\*\*Session ID\*\*:\s+`([^`]+)`/m.exec(trimmed);
  const title = (headingMatch && headingMatch[1].trim())
    || (filename ? filename.replace(/\.(md|markdown|txt)$/i, '') : 'Imported Session');

  return {
    format: 'markdown',
    title,
    sourceSessionId: idMatch ? idMatch[1].trim() : null,
    sourceCwd: wsMatch ? wsMatch[1].trim() : '',
    turns: [],
    files: [],
    rawMarkdown: trimmed,
  };
}

/**
 * Build the structured import seed prompt for a newly created session.
 */
export function buildImportPrompt({
  parsed,
  targetWorkspace,
  instruction = '',
  locale = 'en',
  archivePath = null,
}) {
  const isZh = typeof locale === 'string' && locale.toLowerCase().startsWith('zh');
  const targetPath = targetWorkspace?.path || '';
  const crossWs = Boolean(parsed.sourceCwd && targetPath && parsed.sourceCwd !== targetPath);

  const lines = [];
  lines.push(isZh ? `# 导入会话上下文：${parsed.title}` : `# Imported Session Context: ${parsed.title}`);
  lines.push('');
  if (parsed.sourceSessionId) lines.push(`- **Source Session ID**: \`${parsed.sourceSessionId}\``);
  if (parsed.sourceCwd) lines.push(`- **Original Workspace**: \`${parsed.sourceCwd}\``);
  if (targetPath) lines.push(`- **Target Workspace**: \`${targetPath}\``);
  lines.push('');

  if (crossWs) {
    lines.push(isZh
      ? '> **跨工作区提示**：该导入会话原属其他工作区目录，以下涉及的文件已解析为绝对路径，请注意区分当前主工作区与原仓库路径。'
      : '> **Cross-Workspace Notice**: This imported session originated in another workspace. File references below are normalized to absolute paths.');
    lines.push('');
  }

  if (parsed.files && parsed.files.length > 0) {
    lines.push(isZh ? '## 涉及文件（绝对路径）' : '## Referenced Files (Absolute Paths)');
    lines.push('');
    for (const f of parsed.files.slice(0, 40)) lines.push(`- \`${f}\``);
    lines.push('');
  }

  if (archivePath) {
    lines.push(isZh
      ? `> 完整导入内容因篇幅较长已保存至：\`${archivePath}\`，如需完整细节请直接读取该文件。`
      : `> Full imported transcript saved to: \`${archivePath}\`. Read it directly whenever full details are needed.`);
    lines.push('');
  } else if (parsed.format === 'json' && parsed.turns.length > 0) {
    lines.push(isZh ? '## 导入的对话历史' : '## Imported Conversation History');
    lines.push('');
    lines.push(`<imported-session title="${parsed.title.replace(/"/g, '&quot;')}" cwd="${parsed.sourceCwd || ''}">`);
    lines.push('');
    parsed.turns.forEach((t, idx) => {
      lines.push(`### [${idx + 1}] ${isZh ? '用户' : 'User'}`);
      lines.push(t.user);
      lines.push('');
      if (t.assistant) {
        lines.push(`#### ${isZh ? '助手回复' : 'Assistant'}`);
        lines.push(t.assistant);
        lines.push('');
      }
    });
    lines.push('</imported-session>');
    lines.push('');
  } else if (parsed.rawMarkdown) {
    lines.push('<imported-transcript>');
    lines.push(parsed.rawMarkdown);
    lines.push('</imported-transcript>');
    lines.push('');
  }

  lines.push('---');
  lines.push('');
  const extra = String(instruction || '').trim();
  if (extra) {
    lines.push(extra);
  } else {
    lines.push(isZh
      ? '请吸收以上导入的会话上下文，简要确认已理解核心背景与关键文件，等待我接下来的指令。'
      : 'Please absorb the imported session context above, briefly confirm your understanding, and await my next instruction.');
  }

  return lines.join('\n').trimEnd() + '\n';
}

/**
 * Import an exported `.json` or `.md` session into a new session inside `targetWorkspaceId`.
 */
export async function executeImportSession(deps, request) {
  const { sessionController, workspaceRegistry, dshHomePath } = deps;
  const maxInlineChars = typeof deps.maxInlineChars === 'number' ? deps.maxInlineChars : MAX_INLINE_CHARS;
  const generateId = deps.generateId ?? (() => randomUUID());

  const targetWorkspaceId = request?.targetWorkspaceId;
  if (typeof targetWorkspaceId !== 'string' || targetWorkspaceId.trim() === '') {
    throw new SessionKitError('import/invalid-workspace-id', 'targetWorkspaceId is required.', 400);
  }
  if (!sessionController || typeof sessionController.create !== 'function') {
    throw new SessionKitError('import/service-unavailable', 'sessionController.create is unavailable.', 503);
  }

  const wsList = typeof workspaceRegistry?.list === 'function' ? workspaceRegistry.list() : [];
  const targetWs = wsList.find((w) => w.id === targetWorkspaceId);
  if (!targetWs) {
    throw new SessionKitError('import/workspace-not-found', `Workspace "${targetWorkspaceId}" was not found.`, 404);
  }

  const parsed = parseImportedContent(request?.content, request?.filename || '');
  const locale = typeof request?.locale === 'string' ? request.locale : 'en';
  const delivery = request?.delivery === 'send' ? 'send' : 'draft';
  const targetWorkspaceInfo = {
    id: targetWs.id,
    title: targetWs.title || (targetWs.path ? basename(targetWs.path) : targetWs.id),
    path: targetWs.path ?? '',
  };

  let promptText = buildImportPrompt({
    parsed,
    targetWorkspace: targetWorkspaceInfo,
    instruction: request?.instruction,
    locale,
  });

  let archivePath = null;
  if (promptText.length > maxInlineChars && typeof dshHomePath === 'function') {
    const importDir = dshHomePath('session-kit', 'imported');
    await mkdir(importDir, { recursive: true });
    archivePath = join(importDir, `import-${generateId().slice(0, 8)}.md`);
    await writeFile(archivePath, promptText, 'utf8');
    promptText = buildImportPrompt({
      parsed,
      targetWorkspace: targetWorkspaceInfo,
      instruction: request?.instruction,
      locale,
      archivePath,
    });
  }

  const finalTitle = typeof request?.title === 'string' && request.title.trim() !== ''
    ? request.title.trim()
    : parsed.title;

  const created = await sessionController.create({ workspaceId: targetWs.id });
  const newSessionId = created?.sessionId;
  if (!newSessionId) {
    throw new SessionKitError('import/create-failed', 'Failed to create imported session.', 500);
  }

  if (typeof sessionController.rename === 'function') {
    await sessionController.rename({ sessionId: newSessionId, title: finalTitle }).catch(() => {});
  }

  let sent = false;
  if (delivery === 'send' && typeof sessionController.prompt === 'function') {
    await sessionController.prompt(
      {
        sessionId: newSessionId,
        requestId: generateId(),
        content: [{ type: 'text', text: promptText }],
        mode: 'queue',
      },
      new AbortController().signal,
    );
    sent = true;
  }

  return {
    sessionId: newSessionId,
    title: finalTitle,
    format: parsed.format,
    turnCount: parsed.turns.length,
    archivePath,
    delivery: sent ? 'send' : 'draft',
    draftPrompt: sent ? undefined : promptText,
  };
}

/**
 * List available workspaces (used by Move, Import, and Merge UIs).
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
