/**
 * Feature: Cross-Workspace Multi-Session Merge (`mergeSessions`).
 *
 * Combines 2 or more sessions (from the same or DIFFERENT workspaces) into a
 * brand-new unified session in a chosen target workspace.
 *
 * Cross-workspace file safety:
 * - Every source session records its own `cwd` (workspace directory).
 * - File paths referenced in tool calls or messages are resolved against their
 *   owning session's `cwd` into canonical **absolute paths** so relative paths
 *   like `src/index.ts` from Workspace A are never confused with Workspace B.
 * - Generates a top-level **Cross-Workspace File Map** tagging files inside
 *   the target workspace vs external workspaces, plus explicit instructions
 *   guiding the model to always use absolute paths for external workspaces.
 * - If the merged bundle exceeds `MAX_INLINE_CHARS`, automatically persists a
 *   lossless Markdown archive under `<dshHome>/session-kit/merged/` and passes
 *   a concise prompt + file map + exact archive path to the new session.
 *
 * @module dsh-session-kit/merge-core
 */

import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve } from 'node:path';
import {
  disposeObservation,
  extractLatestSessionTitle,
  extractMessageParts,
  isHumanUserMessage,
  SessionKitError,
} from './config.js';
import { listWorkspaces } from './session-ops.js';

export const MAX_INLINE_CHARS = 48_000;

/** Common tool argument keys that hold file or directory paths. */
const PATH_ARG_KEYS = [
  'path',
  'file_path',
  'filePath',
  'Path',
  'TargetFile',
  'AbsolutePath',
  'target_path',
  'source_path',
  'dest_path',
  'directory',
  'dir',
  'SearchPath',
];

/** Matches file:// URLs or inline backticked file paths with an extension. */
const FILE_URL_RE = /file:\/\/(\/[^\s)#"']+)/g;
const REL_FILE_RE = /`((?:\.{0,2}\/)?[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+\.[A-Za-z0-9]{1,10})`/g;

function normalizeAbsPath(rawPath, sourceCwd) {
  if (typeof rawPath !== 'string') return undefined;
  let cleaned = rawPath.trim();
  if (!cleaned) return undefined;
  if (cleaned.startsWith('file://')) {
    cleaned = cleaned.slice('file://'.length).split('#')[0];
  }
  if (/^https?:\/\//i.test(cleaned) || cleaned.includes('\n')) return undefined;
  if (isAbsolute(cleaned)) return resolve(cleaned);
  if (sourceCwd && isAbsolute(sourceCwd)) return resolve(sourceCwd, cleaned);
  return undefined;
}

function collectPathsFromObject(obj, sourceCwd, out) {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      if (typeof item === 'string') {
        const abs = normalizeAbsPath(item, sourceCwd);
        if (abs) out.add(abs);
      } else {
        collectPathsFromObject(item, sourceCwd, out);
      }
    }
    return;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (PATH_ARG_KEYS.includes(k) && typeof v === 'string') {
      const abs = normalizeAbsPath(v, sourceCwd);
      if (abs) out.add(abs);
    } else if (k === 'files' && Array.isArray(v)) {
      collectPathsFromObject(v, sourceCwd, out);
    }
  }
}

/**
 * Extract all touched / referenced file paths from a session's events and
 * normalize relative paths against `sourceCwd` into unambiguous absolute paths.
 *
 * @param {readonly Record<string, any>[]} events
 * @param {string | undefined} sourceCwd
 * @returns {string[]}
 */
export function extractSessionFilePaths(events, sourceCwd) {
  const paths = new Set();

  for (const ev of events ?? []) {
    if (!ev) continue;

    if (ev.type === 'tool/call') {
      const rawArgs = ev.data?.arguments;
      if (typeof rawArgs === 'string') {
        try {
          collectPathsFromObject(JSON.parse(rawArgs), sourceCwd, paths);
        } catch {
          // Ignore unparseable partial JSON.
        }
      } else if (rawArgs && typeof rawArgs === 'object') {
        collectPathsFromObject(rawArgs, sourceCwd, paths);
      }
      continue;
    }

    if (ev.type === 'user/message' || ev.type === 'assistant/message') {
      const content = ev.type === 'user/message' ? ev.data?.content : ev.data?.message?.content;
      const { text } = extractMessageParts(content, { includeReasoning: false });
      if (!text) continue;

      for (const m of text.matchAll(FILE_URL_RE)) {
        const abs = normalizeAbsPath(m[1], sourceCwd);
        if (abs) paths.add(abs);
      }
      if (sourceCwd) {
        for (const m of text.matchAll(REL_FILE_RE)) {
          const abs = normalizeAbsPath(m[1], sourceCwd);
          if (abs) paths.add(abs);
        }
      }
    }
  }

  return [...paths].sort();
}

/**
 * Extract clean conversation turns from a session's events.
 */
export function extractSessionTurns(events, mode = 'compact') {
  const turns = [];
  let current = null;

  for (const ev of events ?? []) {
    if (!ev) continue;

    if (isHumanUserMessage(ev)) {
      if (current) turns.push(current);
      const { text } = extractMessageParts(ev.data?.content, { includeReasoning: false });
      current = {
        user: text,
        assistant: '',
        tools: [],
      };
      continue;
    }

    if (!current) continue;

    if (ev.type === 'tool/call' && mode === 'detailed') {
      const name = ev.data?.name || 'tool';
      const args = typeof ev.data?.arguments === 'string'
        ? ev.data.arguments.slice(0, 180)
        : JSON.stringify(ev.data?.arguments ?? {}).slice(0, 180);
      current.tools.push(`${name}(${args})`);
    } else if (ev.type === 'assistant/message') {
      const { text } = extractMessageParts(ev.data?.message?.content, { includeReasoning: false });
      if (text) {
        // In compact mode, keep the latest non-empty reply per turn; in detailed mode append steps.
        current.assistant = mode === 'detailed' && current.assistant
          ? `${current.assistant}\n\n${text}`
          : text;
      }
    }
  }
  if (current) turns.push(current);
  return turns;
}

/**
 * Build the structured multi-session merge prompt with explicit cross-workspace
 * file path mapping and safety guidance.
 */
export function buildMergedPrompt({
  targetWorkspace,
  sources,
  mode = 'compact',
  instruction = '',
  locale = 'en',
  archivePath = null,
}) {
  const isZh = typeof locale === 'string' && locale.toLowerCase().startsWith('zh');
  const targetPath = targetWorkspace?.path || '';
  const distinctCwds = new Set(sources.map((s) => s.cwd).filter(Boolean));
  const isCrossWorkspace = distinctCwds.size > 1
    || (targetPath !== '' && [...distinctCwds].some((c) => c !== targetPath));

  const lines = [];
  lines.push(isZh
    ? '# 合并会话上下文（Merged Sessions Context）'
    : '# Merged Sessions Context');
  lines.push('');

  if (isZh) {
    lines.push(`本会话由以下 **${sources.length}** 个历史会话整合而成，当前主工作区为：\`${targetPath || targetWorkspace?.title || 'unknown'}\`。`);
  } else {
    lines.push(`This session combines **${sources.length}** prior sessions into target workspace: \`${targetPath || targetWorkspace?.title || 'unknown'}\`.`);
  }
  lines.push('');

  if (isCrossWorkspace) {
    if (isZh) {
      lines.push('> **跨工作区路径说明（重要）**：以下源会话来自多个不同工作区目录。所有文件引用均已按原会话所在工作区解析为**绝对路径**。操作非当前主工作区的文件时，请始终使用绝对路径并注意区分仓库归属，避免改错目录。');
    } else {
      lines.push('> **Cross-Workspace Path Notice (Important)**: The merged sessions originate from different workspace directories. Relative paths below have been resolved against each source session\'s `cwd` into **absolute paths**. Always reference files outside the target workspace by their exact absolute paths.');
    }
    lines.push('');
  }

  // Source table
  lines.push(isZh ? '## 源会话清单' : '## Source Sessions');
  lines.push('');
  sources.forEach((src, idx) => {
    const scopeTag = src.cwd && targetPath && src.cwd !== targetPath
      ? (isZh ? ' [跨工作区]' : ' [External Workspace]')
      : (isZh ? ' [主工作区]' : ' [Target Workspace]');
    lines.push(`${idx + 1}. **${src.title}** (\`${src.sessionId}\`)${scopeTag}`);
    if (src.cwd) lines.push(`   - Workspace: \`${src.cwd}\``);
    lines.push(`   - ${isZh ? `轮次：${src.turns.length}，涉及文件：${src.files.length}` : `Turns: ${src.turns.length}, Files referenced: ${src.files.length}`}`);
  });
  lines.push('');

  // Cross-workspace file map
  const allFilesByWorkspace = new Map();
  for (const src of sources) {
    const key = src.cwd || src.workspaceTitle || 'unknown';
    if (!allFilesByWorkspace.has(key)) allFilesByWorkspace.set(key, new Set());
    for (const f of src.files) allFilesByWorkspace.get(key).add(f);
  }
  const hasAnyFiles = [...allFilesByWorkspace.values()].some((s) => s.size > 0);
  if (hasAnyFiles) {
    lines.push(isZh ? '## 跨工作区文件映射表（绝对路径）' : '## Cross-Workspace File Map (Absolute Paths)');
    lines.push('');
    for (const [wsKey, fileSet] of allFilesByWorkspace.entries()) {
      if (fileSet.size === 0) continue;
      const badge = targetPath && wsKey === targetPath
        ? (isZh ? '（主工作区）' : ' (Target Workspace)')
        : (isZh ? '（外部工作区）' : ' (External Workspace)');
      lines.push(`### \`${wsKey}\`${badge}`);
      for (const f of [...fileSet].slice(0, 40)) {
        lines.push(`- \`${f}\``);
      }
      if (fileSet.size > 40) {
        lines.push(`- ... (+${fileSet.size - 40} more)`);
      }
      lines.push('');
    }
  }

  if (archivePath) {
    lines.push(isZh
      ? `> 完整合并记录因篇幅较长已保存至：\`${archivePath}\`，如需查看任意细节可直接读取该文件。`
      : `> Full lossless merged transcript saved to: \`${archivePath}\`. Read it directly whenever exact details are needed.`);
    lines.push('');
  } else {
    lines.push(isZh ? '## 合并内容明细' : '## Merged Transcript');
    lines.push('');
    sources.forEach((src, idx) => {
      lines.push(`<merged-session index="${idx + 1}" id="${src.sessionId}" cwd="${src.cwd || ''}" title="${src.title.replace(/"/g, '&quot;')}">`);
      lines.push('');
      src.turns.forEach((t, tIdx) => {
        lines.push(`### [${idx + 1}.${tIdx + 1}] ${isZh ? '用户' : 'User'}`);
        lines.push(t.user);
        lines.push('');
        if (mode === 'detailed' && t.tools.length > 0) {
          lines.push(`*${isZh ? '工具调用' : 'Tools'}*: ${t.tools.slice(0, 10).join('; ')}`);
          lines.push('');
        }
        if (t.assistant) {
          lines.push(`#### ${isZh ? '助手回复' : 'Assistant'}`);
          lines.push(t.assistant);
          lines.push('');
        }
      });
      lines.push('</merged-session>');
      lines.push('');
    });
  }

  const trimmedInstruction = String(instruction || '').trim();
  if (trimmedInstruction) {
    lines.push('---');
    lines.push('');
    lines.push(isZh ? '## 合并后的任务指令' : '## Next Task / Instruction');
    lines.push('');
    lines.push(trimmedInstruction);
  } else {
    lines.push('---');
    lines.push('');
    lines.push(isZh
      ? '请先吸收以上合并的多个会话上下文及各工作区绝对路径信息，简要确认已理解核心进展与关键文件，等待我接下来的指令。'
      : 'Please absorb the merged sessions and cross-workspace file paths above, briefly confirm your understanding of the key context and files, and await my next instruction.');
  }

  return {
    text: lines.join('\n').trimEnd() + '\n',
    crossWorkspace: isCrossWorkspace,
    workspaceCount: distinctCwds.size,
    totalFiles: [...allFilesByWorkspace.values()].reduce((sum, s) => sum + s.size, 0),
  };
}

/**
 * List sessions available for merging across all workspaces, together with
 * available target workspaces.
 */
export async function listMergeCandidates(deps) {
  const { sessionQuery, workspaceRegistry } = deps;
  if (!sessionQuery || typeof sessionQuery.listSessions !== 'function') {
    throw new SessionKitError('merge/service-unavailable', 'sessionQuery.listSessions is unavailable.', 503);
  }

  const workspaces = listWorkspaces({ workspaceRegistry });
  const wsList = typeof workspaceRegistry?.list === 'function' ? workspaceRegistry.list() : [];
  const archivedSet = new Set(workspaceRegistry?.archivedSessionIds ?? []);
  const wsBySession = new Map();
  for (const ws of wsList) {
    const title = ws.title || (ws.path ? basename(ws.path) : ws.id);
    for (const sid of ws.sessionIds ?? []) {
      wsBySession.set(sid, { id: ws.id, title, path: ws.path ?? '' });
    }
  }

  const records = await sessionQuery.listSessions();
  const sessions = [];
  for (const rec of records ?? []) {
    const header = rec?.header;
    if (!header?.id || header.origin === 'subagent' || header.origin === 'side') continue;
    const meta = rec?.projections?.values?.sessionListMetadata;
    if (meta?.blank === true) continue;

    const sid = header.id;
    const titleProj = rec?.projections?.values?.title;
    const title = typeof titleProj === 'string'
      ? titleProj
      : (typeof titleProj?.title === 'string' ? titleProj.title : (header.cwd ? basename(header.cwd) : sid));
    const ws = wsBySession.get(sid);

    sessions.push({
      sessionId: sid,
      title,
      workspaceId: ws?.id ?? null,
      workspaceTitle: ws?.title ?? (header.cwd ? basename(header.cwd) : ''),
      cwd: header.cwd ?? ws?.path ?? '',
      updatedAt: typeof meta?.updatedAt === 'number' ? meta.updatedAt : (header.createdAt ?? 0),
      archived: archivedSet.has(sid),
    });
  }

  sessions.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return { workspaces, sessions };
}

/**
 * Merge 2+ source sessions into a brand-new session inside `targetWorkspaceId`.
 */
export async function executeMergeSessions(deps, request) {
  const { sessionQuery, sessionController, workspaceRegistry, dshHomePath } = deps;
  const maxInlineChars = typeof deps.maxInlineChars === 'number' ? deps.maxInlineChars : MAX_INLINE_CHARS;
  const generateId = deps.generateId ?? (() => randomUUID());

  const rawIds = request?.sessionIds;
  const sessionIds = Array.isArray(rawIds)
    ? [...new Set(rawIds.filter((x) => typeof x === 'string' && x.trim() !== ''))]
    : [];

  if (sessionIds.length < 2) {
    throw new SessionKitError('merge/min-two-sessions', 'Please select at least 2 sessions to merge.', 400);
  }

  const targetWorkspaceId = request?.targetWorkspaceId;
  if (typeof targetWorkspaceId !== 'string' || targetWorkspaceId.trim() === '') {
    throw new SessionKitError('merge/invalid-workspace-id', 'targetWorkspaceId is required.', 400);
  }

  if (!sessionQuery || typeof sessionQuery.observeSession !== 'function') {
    throw new SessionKitError('merge/service-unavailable', 'sessionQuery is unavailable.', 503);
  }
  if (!sessionController || typeof sessionController.create !== 'function') {
    throw new SessionKitError('merge/service-unavailable', 'sessionController.create is unavailable.', 503);
  }

  const wsList = typeof workspaceRegistry?.list === 'function' ? workspaceRegistry.list() : [];
  const targetWs = wsList.find((w) => w.id === targetWorkspaceId);
  if (!targetWs) {
    throw new SessionKitError('merge/workspace-not-found', `Workspace "${targetWorkspaceId}" was not found.`, 404);
  }

  const mode = request?.mode === 'detailed' ? 'detailed' : 'compact';
  const delivery = request?.delivery === 'send' ? 'send' : 'draft';
  const locale = typeof request?.locale === 'string' ? request.locale : 'en';
  const isZh = locale.toLowerCase().startsWith('zh');

  const sources = [];
  for (const sid of sessionIds) {
    let observed;
    try {
      observed = await sessionQuery.observeSession(sid);
    } catch (error) {
      throw new SessionKitError(
        'merge/source-not-found',
        `Unable to read source session "${sid}": ${error instanceof Error ? error.message : String(error)}`,
        404,
      );
    }
    try {
      const header = observed.header ?? { id: sid };
      const events = observed.events ?? [];
      const cwd = header.cwd || '';
      const title = extractLatestSessionTitle(events)?.title || (cwd ? basename(cwd) : sid);
      const turns = extractSessionTurns(events, mode);
      const files = extractSessionFilePaths(events, cwd);
      const ownerWs = wsList.find((w) => Array.isArray(w.sessionIds) && w.sessionIds.includes(sid));
      sources.push({
        sessionId: sid,
        title,
        cwd,
        workspaceTitle: ownerWs ? (ownerWs.title || basename(ownerWs.path || ownerWs.id)) : basename(cwd || sid),
        turns,
        files,
      });
    } finally {
      disposeObservation(observed);
    }
  }

  const targetWorkspaceInfo = {
    id: targetWs.id,
    title: targetWs.title || (targetWs.path ? basename(targetWs.path) : targetWs.id),
    path: targetWs.path ?? '',
  };

  let built = buildMergedPrompt({
    targetWorkspace: targetWorkspaceInfo,
    sources,
    mode,
    instruction: request?.instruction,
    locale,
  });

  let archivePath = null;
  if (built.text.length > maxInlineChars && typeof dshHomePath === 'function') {
    const mergeDir = dshHomePath('session-kit', 'merged');
    await mkdir(mergeDir, { recursive: true });
    const fileId = `merge-${generateId().slice(0, 8)}.md`;
    archivePath = join(mergeDir, fileId);
    await writeFile(archivePath, built.text, 'utf8');

    built = buildMergedPrompt({
      targetWorkspace: targetWorkspaceInfo,
      sources,
      mode,
      instruction: request?.instruction,
      locale,
      archivePath,
    });
  }

  const defaultTitle = isZh
    ? `合并会话：${sources.map((s) => s.title).slice(0, 2).join(' + ')}${sources.length > 2 ? ` 等${sources.length}个` : ''}`
    : `Merged: ${sources.map((s) => s.title).slice(0, 2).join(' + ')}${sources.length > 2 ? ` (+${sources.length - 2})` : ''}`;
  const mergedTitle = typeof request?.title === 'string' && request.title.trim() !== ''
    ? request.title.trim()
    : defaultTitle;

  const created = await sessionController.create({ workspaceId: targetWs.id });
  const newSessionId = created?.sessionId;
  if (!newSessionId) {
    throw new SessionKitError('merge/create-failed', 'Failed to create merged session.', 500);
  }

  if (typeof sessionController.rename === 'function') {
    await sessionController.rename({ sessionId: newSessionId, title: mergedTitle }).catch(() => {});
  }

  let sent = false;
  if (delivery === 'send' && typeof sessionController.prompt === 'function') {
    await sessionController.prompt(
      {
        sessionId: newSessionId,
        requestId: generateId(),
        content: [{ type: 'text', text: built.text }],
        mode: 'queue',
      },
      new AbortController().signal,
    );
    sent = true;
  }

  return {
    sessionId: newSessionId,
    title: mergedTitle,
    targetWorkspaceId: targetWs.id,
    targetWorkspacePath: targetWorkspaceInfo.path,
    sourceCount: sources.length,
    crossWorkspace: built.crossWorkspace,
    workspaceCount: built.workspaceCount,
    totalFiles: built.totalFiles,
    archivePath,
    delivery: sent ? 'send' : 'draft',
    draftPrompt: sent ? undefined : built.text,
  };
}
