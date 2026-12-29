/**
 * Shared transcript helpers used by session import: turn extraction and
 * referenced-file path normalization.
 *
 * @module dsh-session-kit/transcript
 */

import { isAbsolute, resolve } from 'node:path';
import { extractMessageParts, isHumanUserMessage } from './config.js';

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
