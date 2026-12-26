/**
 * dsh-session-kit — Browser half for DeepSeek Harness Web / Desktop UI.
 *
 * Bilingual (ZH / EN) session management toolkit following DSH's `ctx.locale`:
 * - Assistant reply action: Rewind to this context
 * - User message action: Recall & edit prompt (refills composer)
 * - Session menu actions: Duplicate, Move workspace, Merge sessions (cross-workspace),
 *   Export (Markdown/JSON), Session info, Permanent delete, Cleanup archived/blank
 *
 * @module dsh-session-kit/client
 */

window.__ModuleLoader__.load({
  id: 'dsh-session-kit',
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;

    const React = require('react');
    const primitives = require('@deepseek-ai/dsh-client-ui-primitives');
    const {
      Tooltip,
      MenuItemButton,
      Modal,
      Button,
      IconTrashOutlineRegular,
      IconCopyOutlineRegular,
      IconBranchOutlineRegular,
    } = primitives;
    const { createSnapshotStore } = require('@deepseek-ai/dsh-client-store');

    const API = {
      CONFIG: 'api/dsh-session-kit/config',
      REWIND: 'api/dsh-session-kit/rewind',
      RECALL: 'api/dsh-session-kit/recall',
      DELETE: 'api/dsh-session-kit/delete',
      CLEANUP_CANDIDATES: 'api/dsh-session-kit/cleanup-candidates',
      PURGE: 'api/dsh-session-kit/purge',
      EXPORT: 'api/dsh-session-kit/export',
      WORKSPACES: 'api/dsh-session-kit/workspaces',
      MOVE: 'api/dsh-session-kit/move',
      DUPLICATE: 'api/dsh-session-kit/duplicate',
      INFO: 'api/dsh-session-kit/info',
      MERGE_CANDIDATES: 'api/dsh-session-kit/merge-candidates',
      MERGE: 'api/dsh-session-kit/merge',
    };

    const STYLE_ID = 'dsh-session-kit-style';
    const NS = 'dsh-session-kit';

    const zh = {
      'common.cancel': '取消',
      'common.close': '关闭',
      'common.loading': '加载中…',
      'common.copy': '复制',
      'common.copied': '已复制',
      'common.failed': '操作失败：',

      'rewind.label': '回退到此上下文',
      'rewind.confirm': '确认回退',
      'rewind.running': '正在回退…',
      'rewind.toast.archived': '已回退到此回复上下文（原会话已自动归档）',
      'rewind.toast.deleted': '已回退到此回复上下文（原会话已永久删除）',
      'rewind.toast.kept': '已回退到此回复上下文',
      'rewind.toast.alreadyLatest': '当前已处于此回复上下文，无需回退',
      'rewind.toast.failed': '回退失败：',

      'recall.label': '撤回并编辑',
      'recall.confirm': '确认撤回',
      'recall.running': '正在撤回…',
      'recall.toast.done': '已撤回该提问并回填至输入框',
      'recall.toast.copiedFallback': '已回退上下文，原提问已复制到剪贴板',
      'recall.toast.failed': '撤回失败：',

      'delete.menu': '删除会话',
      'delete.modal.title': '删除会话',
      'delete.modal.desc': '将永久删除该会话及其全部本地数据（会话日志、投影缓存与工作区记账），此操作不可恢复。',
      'delete.modal.session': '会话：',
      'delete.modal.id': '会话 ID：',
      'delete.modal.confirm': '确定删除',
      'delete.modal.deleting': '删除中…',
      'delete.toast.success': '会话已永久删除',

      'duplicate.menu': '复制会话',
      'duplicate.toast.success': '已复制为新会话',

      'move.menu': '移动到工作区…',
      'move.modal.title': '移动到工作区',
      'move.modal.desc': '选择要将此会话移入的目标工作区：',
      'move.modal.empty': '未找到可用工作区。',
      'move.modal.confirm': '确认移动',
      'move.modal.moving': '移动中…',
      'move.toast.success': '会话已移动到目标工作区',

      'export.menu': '导出会话…',
      'export.modal.title': '导出会话',
      'export.modal.format': '导出格式',
      'export.modal.markdown': 'Markdown（.md，适合 Obsidian / 飞书文档）',
      'export.modal.json': '结构化 JSON（.json，完整事件）',
      'export.modal.includeReasoning': '包含思考过程（折叠块）',
      'export.modal.includeTools': '包含工具调用详情（折叠块）',
      'export.modal.download': '下载文件',
      'export.modal.copy': '复制内容',
      'export.modal.exporting': '导出中…',
      'export.toast.downloaded': '导出文件已下载',
      'export.toast.copied': '已复制导出内容到剪贴板',

      'info.menu': '会话详情',
      'info.modal.title': '会话详情',
      'info.field.title': '标题',
      'info.field.id': '会话 ID',
      'info.field.workspace': '所属工作区',
      'info.field.cwd': '工作目录',
      'info.field.origin': '来源类型',
      'info.field.parent': '父会话',
      'info.field.stats': '对话统计',
      'info.field.size': '磁盘占用',
      'info.field.created': '创建时间',
      'info.field.updated': '最近更新',
      'info.field.logPath': '日志路径',
      'info.copyPath': '复制日志路径',

      'cleanup.menu': '清理归档与空会话…',
      'cleanup.modal.title': '会话清理中心',
      'cleanup.tab.archived': '已归档会话',
      'cleanup.tab.blank': '空白会话',
      'cleanup.filter.all': '全部',
      'cleanup.filter.7d': '7 天前',
      'cleanup.filter.30d': '30 天前',
      'cleanup.selectAll': '全选当前列表',
      'cleanup.empty': '当前分类下没有可清理的会话。',
      'cleanup.summary': '已选 {count} 个会话（预计释放 {size}）',
      'cleanup.confirm': '永久删除所选',
      'cleanup.running': '正在清理…',
      'cleanup.toast.done': '已永久清理 {count} 个会话',

      'merge.menu': '合并会话…',
      'merge.modal.title': '合并多个会话为新会话',
      'merge.modal.search': '按标题或工作区筛选会话…',
      'merge.modal.selectedCount': '已选择 {count} 个会话（至少选 2 个）',
      'merge.modal.targetWs': '目标工作区',
      'merge.modal.crossWsWarn': '检测到跨工作区合并（涉及 {count} 个工作区）：将自动把各源会话的相对路径解析为绝对路径，并在新会话顶部生成「跨工作区文件映射表」，避免模型改错目录。',
      'merge.modal.mode': '合并粒度',
      'merge.modal.modeCompact': '精简整合（用户提问 + 最终回复 + 绝对文件路径表，推荐）',
      'merge.modal.modeDetailed': '完整整合（附加工具调用摘要）',
      'merge.modal.delivery': '创建方式',
      'merge.modal.deliveryDraft': '预填到新会话输入框（可先审阅编辑再发送）',
      'merge.modal.deliverySend': '立即发送给 AI 吸收上下文',
      'merge.modal.titleLabel': '新会话标题（可选）',
      'merge.modal.titlePlaceholder': '留空则自动生成合并标题',
      'merge.modal.instructionLabel': '合并后首条指令（可选）',
      'merge.modal.instructionPlaceholder': '例如：结合以上两个仓库的讨论，给出联调接口方案…',
      'merge.modal.includeArchived': '显示已归档会话',
      'merge.modal.confirm': '创建合并会话',
      'merge.modal.merging': '正在合并…',
      'merge.toast.draft': '已创建合并会话并预填上下文（含跨工作区文件路径表）',
      'merge.toast.sent': '已创建合并会话并发送上下文',
      'merge.badge.archived': '已归档',
    };

    const en = {
      'common.cancel': 'Cancel',
      'common.close': 'Close',
      'common.loading': 'Loading…',
      'common.copy': 'Copy',
      'common.copied': 'Copied',
      'common.failed': 'Failed: ',

      'rewind.label': 'Rewind to this context',
      'rewind.confirm': 'Confirm rewind',
      'rewind.running': 'Rewinding…',
      'rewind.toast.archived': 'Rewound to this reply context (original session archived)',
      'rewind.toast.deleted': 'Rewound to this reply context (original session deleted)',
      'rewind.toast.kept': 'Rewound to this reply context',
      'rewind.toast.alreadyLatest': 'Already at this reply context',
      'rewind.toast.failed': 'Rewind failed: ',

      'recall.label': 'Recall & edit',
      'recall.confirm': 'Confirm recall',
      'recall.running': 'Recalling…',
      'recall.toast.done': 'Prompt recalled into composer',
      'recall.toast.copiedFallback': 'Context rewound; prompt copied to clipboard',
      'recall.toast.failed': 'Recall failed: ',

      'delete.menu': 'Delete session',
      'delete.modal.title': 'Delete session',
      'delete.modal.desc': 'This permanently deletes the session and all local data (session log, projection cache, and workspace entry). This action cannot be undone.',
      'delete.modal.session': 'Session: ',
      'delete.modal.id': 'Session ID: ',
      'delete.modal.confirm': 'Delete permanently',
      'delete.modal.deleting': 'Deleting…',
      'delete.toast.success': 'Session permanently deleted',

      'duplicate.menu': 'Duplicate session',
      'duplicate.toast.success': 'Session duplicated',

      'move.menu': 'Move to workspace…',
      'move.modal.title': 'Move session to workspace',
      'move.modal.desc': 'Choose the target workspace for this session:',
      'move.modal.empty': 'No workspaces found.',
      'move.modal.confirm': 'Move session',
      'move.modal.moving': 'Moving…',
      'move.toast.success': 'Session moved to target workspace',

      'export.menu': 'Export session…',
      'export.modal.title': 'Export session',
      'export.modal.format': 'Format',
      'export.modal.markdown': 'Markdown (.md, great for Obsidian / docs)',
      'export.modal.json': 'Structured JSON (.json, full events)',
      'export.modal.includeReasoning': 'Include reasoning (collapsible)',
      'export.modal.includeTools': 'Include tool calls (collapsible)',
      'export.modal.download': 'Download file',
      'export.modal.copy': 'Copy to clipboard',
      'export.modal.exporting': 'Exporting…',
      'export.toast.downloaded': 'Export downloaded',
      'export.toast.copied': 'Export copied to clipboard',

      'info.menu': 'Session info',
      'info.modal.title': 'Session details',
      'info.field.title': 'Title',
      'info.field.id': 'Session ID',
      'info.field.workspace': 'Workspace',
      'info.field.cwd': 'Directory',
      'info.field.origin': 'Origin',
      'info.field.parent': 'Parent session',
      'info.field.stats': 'Stats',
      'info.field.size': 'Disk size',
      'info.field.created': 'Created',
      'info.field.updated': 'Updated',
      'info.field.logPath': 'Log path',
      'info.copyPath': 'Copy log path',

      'cleanup.menu': 'Cleanup archived & blank…',
      'cleanup.modal.title': 'Session Cleanup Center',
      'cleanup.tab.archived': 'Archived',
      'cleanup.tab.blank': 'Blank',
      'cleanup.filter.all': 'All',
      'cleanup.filter.7d': '> 7 days',
      'cleanup.filter.30d': '> 30 days',
      'cleanup.selectAll': 'Select all visible',
      'cleanup.empty': 'No sessions to clean up in this category.',
      'cleanup.summary': '{count} selected ({size} reclaimable)',
      'cleanup.confirm': 'Delete selected permanently',
      'cleanup.running': 'Cleaning up…',
      'cleanup.toast.done': 'Permanently deleted {count} session(s)',

      'merge.menu': 'Merge sessions…',
      'merge.modal.title': 'Merge sessions into a new session',
      'merge.modal.search': 'Filter sessions by title or workspace…',
      'merge.modal.selectedCount': '{count} selected (pick at least 2)',
      'merge.modal.targetWs': 'Target workspace',
      'merge.modal.crossWsWarn': 'Cross-workspace merge detected ({count} workspaces): relative paths from each source session are resolved into absolute paths with a Cross-Workspace File Map at the top so the agent never edits the wrong repo.',
      'merge.modal.mode': 'Merge granularity',
      'merge.modal.modeCompact': 'Compact (user prompts + final replies + absolute file map, recommended)',
      'merge.modal.modeDetailed': 'Detailed (includes tool call summaries)',
      'merge.modal.delivery': 'Delivery',
      'merge.modal.deliveryDraft': 'Prefill in new session composer (review/edit before sending)',
      'merge.modal.deliverySend': 'Send immediately to absorb context',
      'merge.modal.titleLabel': 'New session title (optional)',
      'merge.modal.titlePlaceholder': 'Leave blank for auto-generated title',
      'merge.modal.instructionLabel': 'Opening instruction (optional)',
      'merge.modal.instructionPlaceholder': 'e.g. Synthesize the discussions across both repos into an integration plan…',
      'merge.modal.includeArchived': 'Show archived sessions',
      'merge.modal.confirm': 'Create merged session',
      'merge.modal.merging': 'Merging…',
      'merge.toast.draft': 'Merged session created & context prefilled',
      'merge.toast.sent': 'Merged session created & sent',
      'merge.badge.archived': 'Archived',
    };

    function detectLocaleCode() {
      const lang = typeof navigator !== 'undefined' ? (navigator.language || '') : '';
      return lang.toLowerCase().startsWith('zh') ? 'zh' : 'en';
    }

    function fallbackTranslate(key) {
      const dict = detectLocaleCode() === 'zh' ? zh : en;
      return dict[key] || en[key] || key;
    }

    function fmt(template, vars) {
      return String(template).replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : ''));
    }

    function formatBytes(bytes) {
      const n = Number(bytes) || 0;
      if (n < 1024) return `${n} B`;
      if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
      return `${(n / (1024 * 1024)).toFixed(2)} MB`;
    }

    function formatTime(ms) {
      if (!ms) return '-';
      try {
        return new Date(ms).toLocaleString();
      } catch {
        return '-';
      }
    }

    function ensureStyle() {
      if (typeof document === 'undefined') return;
      if (document.getElementById(STYLE_ID)) return;
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = [
        '.dsh-sk-btn { display:inline-flex; align-items:center; justify-content:center; width:calc(28px + var(--dsh-content-font-delta,0px)); height:calc(28px + var(--dsh-content-font-delta,0px)); padding:6px; border:none; border-radius:var(--dsw-radius-sm,6px); background:transparent; color:var(--dsw-alias-label-tertiary,#6b7280); cursor:pointer; }',
        '@media (hover:hover){ .dsh-sk-btn:hover:not(:disabled){ background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06)); color:var(--dsw-alias-label-secondary,#374151); } }',
        '.dsh-sk-btn:disabled { opacity:.45; cursor:default; }',
        '.dsh-sk-btn svg { flex:none; width:calc(16px + var(--dsh-content-font-delta,0px)); height:calc(16px + var(--dsh-content-font-delta,0px)); }',
        '.dsh-sk-confirm { display:inline-flex; align-items:center; gap:4px; height:calc(26px + var(--dsh-content-font-delta,0px)); }',
        '.dsh-sk-chip { display:inline-flex; align-items:center; height:22px; padding:0 8px; border-radius:var(--dsw-radius-sm,6px); border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3)); background:var(--dsw-alias-bg-layer-1,transparent); color:var(--dsw-alias-label-secondary,inherit); font-size:12px; line-height:1; cursor:pointer; white-space:nowrap; }',
        '.dsh-sk-chip--primary { border-color:var(--dsw-alias-state-warn-primary,#d97706); color:var(--dsw-alias-state-warn-primary,#d97706); font-weight:500; }',
        '.dsh-sk-chip--primary:hover:not(:disabled) { background:var(--dsw-alias-state-warn-primary,#d97706); color:#fff; }',
        '.dsh-sk-chip:hover:not(:disabled):not(.dsh-sk-chip--primary) { background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06)); }',
        '.dsh-sk-chip:disabled { opacity:.5; cursor:default; }',
        '.dsh-sk-danger:not(:disabled) { color:var(--dsw-alias-state-error-primary,#dc2626); border-color:var(--dsw-alias-state-error-primary,#dc2626); }',
        '.dsh-sk-danger:not(:disabled):hover { background:var(--dsw-alias-state-error-primary,#dc2626); color:var(--dsw-alias-label-on-primary,#fff); }',
        '.dsh-sk-meta { margin-top:8px; font-size:12px; line-height:18px; color:var(--dsw-alias-label-tertiary,#6b7280); word-break:break-all; }',
        '.dsh-sk-section { margin-top:12px; display:flex; flex-direction:column; gap:6px; }',
        '.dsh-sk-label { font-size:12px; font-weight:600; color:var(--dsw-alias-label-secondary,#374151); }',
        '.dsh-sk-input, .dsh-sk-select, .dsh-sk-textarea { width:100%; box-sizing:border-box; padding:7px 10px; border-radius:var(--dsw-radius-sm,6px); border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3)); background:var(--dsw-alias-bg-layer-1,transparent); color:var(--dsw-alias-label-primary,inherit); font-size:13px; font-family:inherit; }',
        '.dsh-sk-textarea { min-height:64px; resize:vertical; }',
        '.dsh-sk-list { max-height:240px; overflow-y:auto; border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.22)); border-radius:var(--dsw-radius-sm,6px); padding:4px; display:flex; flex-direction:column; gap:2px; }',
        '.dsh-sk-row { display:flex; align-items:center; gap:8px; padding:6px 8px; border-radius:6px; cursor:pointer; font-size:13px; }',
        '.dsh-sk-row:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.04)); }',
        '.dsh-sk-row-main { flex:1; min-width:0; display:flex; flex-direction:column; gap:2px; }',
        '.dsh-sk-row-title { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--dsw-alias-label-primary,inherit); }',
        '.dsh-sk-row-sub { font-size:11px; color:var(--dsw-alias-label-tertiary,#6b7280); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }',
        '.dsh-sk-badge { font-size:11px; padding:1px 6px; border-radius:999px; background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12)); color:var(--dsw-alias-label-secondary,inherit); white-space:nowrap; }',
        '.dsh-sk-warn { padding:8px 10px; border-radius:6px; font-size:12px; line-height:1.5; border:1px solid var(--dsw-alias-state-warn-primary,#d97706); background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d97706) 10%,transparent); color:var(--dsw-alias-label-primary,inherit); }',
        '.dsh-sk-tabs { display:flex; gap:6px; align-items:center; flex-wrap:wrap; }',
        '.dsh-sk-tab { padding:4px 10px; border-radius:6px; border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.28)); background:transparent; color:var(--dsw-alias-label-secondary,inherit); font-size:12px; cursor:pointer; }',
        '.dsh-sk-tab--active { background:var(--dsw-alias-state-business-primary,#2563eb); border-color:var(--dsw-alias-state-business-primary,#2563eb); color:#fff; }',
        '.dsh-sk-kv { display:grid; grid-template-columns:96px 1fr; gap:6px 10px; font-size:12px; line-height:1.5; }',
        '.dsh-sk-k { color:var(--dsw-alias-label-tertiary,#6b7280); }',
        '.dsh-sk-v { color:var(--dsw-alias-label-primary,inherit); word-break:break-all; }',
        '.dsh-sk-check { display:flex; align-items:center; gap:6px; font-size:13px; cursor:pointer; }',
        '.dsh-sk-err { margin-top:8px; font-size:12px; color:var(--dsw-alias-state-error-primary,#dc2626); }',
        '.dsh-sk-toast { position:fixed; left:50%; bottom:24px; transform:translateX(-50%); z-index:9999; padding:8px 14px; border-radius:8px; font-size:13px; line-height:1.4; color:var(--dsw-alias-label-primary,#111827); background:var(--dsw-alias-bg-layer-2,#ffffff); border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12)); box-shadow:0 6px 20px rgba(0,0,0,.14); pointer-events:none; max-width:min(480px,90vw); }',
        '.dsh-sk-toast[data-tone="error"] { border-color:var(--dsw-alias-state-error-primary,#dc2626); color:var(--dsw-alias-state-error-primary,#dc2626); }',
      ].join('\n');
      document.head.appendChild(style);
    }

    function RewindIcon() {
      return React.createElement(
        'svg',
        { viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        React.createElement('path', {
          d: 'M4.5 5.25H9.25C11.4591 5.25 13.25 7.04086 13.25 9.25C13.25 11.4591 11.4591 13.25 9.25 13.25H5.75',
          stroke: 'currentColor', strokeWidth: '1.4', strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
        React.createElement('path', {
          d: 'M6.75 2.75L4 5.25L6.75 7.75',
          stroke: 'currentColor', strokeWidth: '1.4', strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
      );
    }

    function RecallIcon() {
      return React.createElement(
        'svg',
        { viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        React.createElement('path', {
          d: 'M3.25 6.25H9.5C11.2949 6.25 12.75 7.70507 12.75 9.5C12.75 11.2949 11.2949 12.75 9.5 12.75H7.25',
          stroke: 'currentColor', strokeWidth: '1.4', strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
        React.createElement('path', {
          d: 'M5.75 3.75L3.25 6.25L5.75 8.75',
          stroke: 'currentColor', strokeWidth: '1.4', strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
      );
    }

    function SmallSvg({ d, size = 14 }) {
      return React.createElement(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        React.createElement('path', {
          d, stroke: 'currentColor', strokeWidth: '1.4', strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
      );
    }

    function triggerDownload(filename, content, mimeType) {
      if (typeof document === 'undefined' || typeof Blob === 'undefined') return;
      const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => { URL.revokeObjectURL(url); }, 1000);
    }

    async function copyText(text) {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
      return false;
    }

    async function apiFetch(url, options) {
      const response = await globalThis.fetch(url, {
        credentials: 'same-origin',
        ...options,
      });
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok || !payload || !payload.ok) {
        return {
          ok: false,
          message: payload?.error?.message || `HTTP ${response.status}`,
        };
      }
      return { ok: true, value: payload.value };
    }

    function ToastOverlay({ useNotice }) {
      const notice = useNotice((value) => value);
      React.useEffect(() => { ensureStyle(); }, []);
      if (!notice) return null;
      return React.createElement(
        'div',
        { className: 'dsh-sk-toast', role: 'status', 'aria-live': 'polite', 'data-tone': notice.tone || 'info' },
        notice.text,
      );
    }

    function InlineConfirmIconAction({
      allowed,
      enabled,
      requireConfirm,
      label,
      confirmLabel,
      cancelLabel,
      runningLabel,
      icon,
      resetKey,
      onExecute,
    }) {
      const [confirming, setConfirming] = React.useState(false);
      const [busy, setBusy] = React.useState(false);

      React.useEffect(() => { ensureStyle(); }, []);
      React.useEffect(() => {
        if (!confirming || busy) return undefined;
        const timer = setTimeout(() => { setConfirming(false); }, 5000);
        return () => { clearTimeout(timer); };
      }, [confirming, busy]);
      React.useEffect(() => {
        setConfirming(false);
        setBusy(false);
      }, [resetKey]);

      if (!allowed || !enabled) return null;

      const run = async () => {
        if (busy) return;
        setBusy(true);
        try {
          await onExecute();
        } finally {
          setBusy(false);
          setConfirming(false);
        }
      };

      const onInitialClick = () => {
        if (busy) return;
        if (!requireConfirm) void run();
        else setConfirming(true);
      };

      if (confirming || busy) {
        return React.createElement(
          'span',
          { className: 'dsh-sk-confirm', 'data-action-ongoing': '' },
          React.createElement(
            'button',
            { type: 'button', className: 'dsh-sk-chip dsh-sk-chip--primary', disabled: busy, onClick: run },
            busy ? runningLabel : confirmLabel,
          ),
          !busy && React.createElement(
            'button',
            { type: 'button', className: 'dsh-sk-chip', onClick: () => { setConfirming(false); } },
            cancelLabel,
          ),
        );
      }

      const btn = React.createElement(
        'button',
        { type: 'button', className: 'dsh-sk-btn', 'aria-label': label, title: Tooltip ? undefined : label, onClick: onInitialClick },
        icon,
      );
      return Tooltip ? React.createElement(Tooltip, { label, side: 'bottom' }, btn) : btn;
    }

    function RewindHereAction({ sessionId, messageId, useAccess, t, performRewind, useConfig }) {
      const forkAllowed = typeof useAccess === 'function' ? useAccess('session/fork') : true;
      const cfg = useConfig((v) => v);
      const tr = typeof t === 'function' ? t : fallbackTranslate;
      return React.createElement(InlineConfirmIconAction, {
        allowed: Boolean(forkAllowed && sessionId && messageId),
        enabled: cfg?.features?.rewindHere !== false,
        requireConfirm: cfg?.rewind?.requireConfirm !== false,
        label: tr('rewind.label'),
        confirmLabel: tr('rewind.confirm'),
        cancelLabel: tr('common.cancel'),
        runningLabel: tr('rewind.running'),
        icon: React.createElement(RewindIcon),
        resetKey: `${sessionId}:${messageId}`,
        onExecute: () => performRewind(sessionId, messageId, tr),
      });
    }

    function RecallPromptAction({ sessionId, messageId, useAccess, t, performRecall, useConfig }) {
      const forkAllowed = typeof useAccess === 'function' ? useAccess('session/fork') : true;
      const cfg = useConfig((v) => v);
      const tr = typeof t === 'function' ? t : fallbackTranslate;
      return React.createElement(InlineConfirmIconAction, {
        allowed: Boolean(forkAllowed && sessionId && messageId),
        enabled: cfg?.features?.recallPrompt !== false,
        requireConfirm: cfg?.rewind?.requireConfirm !== false,
        label: tr('recall.label'),
        confirmLabel: tr('recall.confirm'),
        cancelLabel: tr('common.cancel'),
        runningLabel: tr('recall.running'),
        icon: React.createElement(RecallIcon),
        resetKey: `${sessionId}:${messageId}`,
        onExecute: () => performRecall(sessionId, messageId, tr),
      });
    }

    function makeSessionMenuItem({ featureKey, labelKey, iconEl, danger, onTrigger }) {
      return function SessionKitMenuItem({ sessionId, displayTitle, useMenuOpenState, useConfig, t }) {
        const cfg = useConfig((v) => v);
        const [, setMenuOpen] = typeof useMenuOpenState === 'function' ? useMenuOpenState() : [null, () => {}];
        if (!MenuItemButton) return null;
        if (cfg && cfg.features && cfg.features[featureKey] === false) return null;
        const tr = typeof t === 'function' ? t : fallbackTranslate;
        return React.createElement(MenuItemButton, {
          icon: iconEl,
          danger: Boolean(danger),
          onSelect: () => {
            setMenuOpen(false);
            onTrigger({ sessionId, displayTitle: displayTitle ?? null, tr });
          },
          children: tr(labelKey),
        });
      };
    }

    // ---- Modal Body Components ----

    function DeleteModal({ modal, close, performDelete, tr }) {
      const [busy, setBusy] = React.useState(false);
      const [err, setErr] = React.useState(null);
      const title = modal.displayTitle && String(modal.displayTitle).trim() !== ''
        ? String(modal.displayTitle)
        : modal.sessionId;

      const confirm = async () => {
        if (busy) return;
        setBusy(true);
        setErr(null);
        const res = await performDelete(modal.sessionId, tr);
        if (res.ok) close();
        else {
          setErr(res.message);
          setBusy(false);
        }
      };

      return React.createElement(Modal, {
        open: true,
        onClose: () => { if (!busy) close(); },
        closeLabel: tr('common.close'),
        title: tr('delete.modal.title'),
        footer: React.createElement(
          React.Fragment, null,
          React.createElement(Button, { variant: 'outline', disabled: busy, onClick: close, children: tr('common.cancel') }),
          React.createElement(Button, {
            variant: 'outline', className: 'dsh-sk-danger', disabled: busy,
            onClick: () => { void confirm(); },
            children: busy ? tr('delete.modal.deleting') : tr('delete.modal.confirm'),
          }),
        ),
        children: [
          React.createElement('div', { key: 'd' }, tr('delete.modal.desc')),
          React.createElement('div', { key: 't', className: 'dsh-sk-meta' }, tr('delete.modal.session') + title),
          React.createElement('div', { key: 'i', className: 'dsh-sk-meta' }, tr('delete.modal.id') + modal.sessionId),
          err ? React.createElement('div', { key: 'e', className: 'dsh-sk-err', role: 'alert' }, tr('common.failed') + err) : null,
        ],
      });
    }

    function ExportModal({ modal, close, showNotice, tr }) {
      const [format, setFormat] = React.useState('markdown');
      const [includeReasoning, setIncludeReasoning] = React.useState(false);
      const [includeTools, setIncludeTools] = React.useState(false);
      const [busy, setBusy] = React.useState(false);
      const [err, setErr] = React.useState(null);

      const run = async (mode) => {
        if (busy) return;
        setBusy(true);
        setErr(null);
        const res = await apiFetch(API.EXPORT, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            sessionId: modal.sessionId,
            format,
            includeReasoning,
            includeTools,
            locale: detectLocaleCode(),
          }),
        });
        setBusy(false);
        if (!res.ok) {
          setErr(res.message);
          return;
        }
        if (mode === 'copy') {
          await copyText(res.value.content);
          showNotice(tr('export.toast.copied'), 'info', 2600);
        } else {
          triggerDownload(res.value.filename, res.value.content, res.value.mimeType);
          showNotice(tr('export.toast.downloaded'), 'info', 2600);
        }
        close();
      };

      return React.createElement(Modal, {
        open: true,
        onClose: () => { if (!busy) close(); },
        closeLabel: tr('common.close'),
        title: tr('export.modal.title'),
        footer: React.createElement(
          React.Fragment, null,
          React.createElement(Button, { variant: 'outline', disabled: busy, onClick: close, children: tr('common.cancel') }),
          React.createElement(Button, { variant: 'outline', disabled: busy, onClick: () => { void run('copy'); }, children: tr('export.modal.copy') }),
          React.createElement(Button, {
            variant: 'primary', disabled: busy, onClick: () => { void run('download'); },
            children: busy ? tr('export.modal.exporting') : tr('export.modal.download'),
          }),
        ),
        children: [
          React.createElement('div', { key: 'fmt', className: 'dsh-sk-section' },
            React.createElement('div', { className: 'dsh-sk-label' }, tr('export.modal.format')),
            React.createElement('label', { className: 'dsh-sk-check' },
              React.createElement('input', { type: 'radio', name: 'dsh-sk-fmt', checked: format === 'markdown', onChange: () => setFormat('markdown') }),
              tr('export.modal.markdown'),
            ),
            React.createElement('label', { className: 'dsh-sk-check' },
              React.createElement('input', { type: 'radio', name: 'dsh-sk-fmt', checked: format === 'json', onChange: () => setFormat('json') }),
              tr('export.modal.json'),
            ),
          ),
          format === 'markdown' ? React.createElement('div', { key: 'opts', className: 'dsh-sk-section' },
            React.createElement('label', { className: 'dsh-sk-check' },
              React.createElement('input', { type: 'checkbox', checked: includeReasoning, onChange: (e) => setIncludeReasoning(e.target.checked) }),
              tr('export.modal.includeReasoning'),
            ),
            React.createElement('label', { className: 'dsh-sk-check' },
              React.createElement('input', { type: 'checkbox', checked: includeTools, onChange: (e) => setIncludeTools(e.target.checked) }),
              tr('export.modal.includeTools'),
            ),
          ) : null,
          err ? React.createElement('div', { key: 'e', className: 'dsh-sk-err', role: 'alert' }, tr('common.failed') + err) : null,
        ],
      });
    }

    function MoveModal({ modal, close, showNotice, tr }) {
      const [workspaces, setWorkspaces] = React.useState([]);
      const [selected, setSelected] = React.useState('');
      const [loading, setLoading] = React.useState(true);
      const [busy, setBusy] = React.useState(false);
      const [err, setErr] = React.useState(null);

      React.useEffect(() => {
        let active = true;
        void apiFetch(API.WORKSPACES, { method: 'GET' }).then((res) => {
          if (!active) return;
          setLoading(false);
          if (!res.ok) {
            setErr(res.message);
            return;
          }
          const list = res.value.workspaces || [];
          setWorkspaces(list);
          if (list.length > 0) setSelected(list[0].id);
        });
        return () => { active = false; };
      }, [modal.sessionId]);

      const confirm = async () => {
        if (busy || !selected) return;
        setBusy(true);
        setErr(null);
        const res = await apiFetch(API.MOVE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: modal.sessionId, targetWorkspaceId: selected }),
        });
        setBusy(false);
        if (!res.ok) {
          setErr(res.message);
          return;
        }
        showNotice(tr('move.toast.success'), 'info', 2600);
        close();
      };

      return React.createElement(Modal, {
        open: true,
        onClose: () => { if (!busy) close(); },
        closeLabel: tr('common.close'),
        title: tr('move.modal.title'),
        footer: React.createElement(
          React.Fragment, null,
          React.createElement(Button, { variant: 'outline', disabled: busy, onClick: close, children: tr('common.cancel') }),
          React.createElement(Button, {
            variant: 'primary', disabled: busy || loading || !selected,
            onClick: () => { void confirm(); },
            children: busy ? tr('move.modal.moving') : tr('move.modal.confirm'),
          }),
        ),
        children: [
          React.createElement('div', { key: 'desc' }, tr('move.modal.desc')),
          loading ? React.createElement('div', { key: 'l', className: 'dsh-sk-meta' }, tr('common.loading'))
            : workspaces.length === 0
              ? React.createElement('div', { key: 'em', className: 'dsh-sk-meta' }, tr('move.modal.empty'))
              : React.createElement('div', { key: 'list', className: 'dsh-sk-list', style: { marginTop: '10px' } },
                workspaces.map((ws) => React.createElement('label', { key: ws.id, className: 'dsh-sk-row' },
                  React.createElement('input', { type: 'radio', name: 'dsh-sk-ws', checked: selected === ws.id, onChange: () => setSelected(ws.id) }),
                  React.createElement('div', { className: 'dsh-sk-row-main' },
                    React.createElement('span', { className: 'dsh-sk-row-title' }, ws.title),
                    React.createElement('span', { className: 'dsh-sk-row-sub' }, ws.path || ws.id),
                  ),
                )),
              ),
          err ? React.createElement('div', { key: 'e', className: 'dsh-sk-err', role: 'alert' }, tr('common.failed') + err) : null,
        ],
      });
    }

    function InfoModal({ modal, close, showNotice, tr }) {
      const [info, setInfo] = React.useState(null);
      const [err, setErr] = React.useState(null);

      React.useEffect(() => {
        let active = true;
        void apiFetch(API.INFO, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: modal.sessionId }),
        }).then((res) => {
          if (!active) return;
          if (!res.ok) setErr(res.message);
          else setInfo(res.value);
        });
        return () => { active = false; };
      }, [modal.sessionId]);

      const rows = info ? [
        [tr('info.field.title'), info.title],
        [tr('info.field.id'), info.sessionId],
        [tr('info.field.workspace'), info.workspaceTitle || '-'],
        [tr('info.field.cwd'), info.cwd || '-'],
        [tr('info.field.origin'), info.origin],
        ...(info.parentSession ? [[tr('info.field.parent'), info.parentSession]] : []),
        [tr('info.field.stats'), `${info.turnCount} turns · ${info.userMessageCount} user · ${info.assistantMessageCount} assistant · ${info.toolCallCount} tools (${info.eventCount} events)`],
        [tr('info.field.size'), formatBytes(info.sizeBytes)],
        [tr('info.field.created'), formatTime(info.createdAt)],
        [tr('info.field.updated'), formatTime(info.updatedAt)],
        ...(info.logPath ? [[tr('info.field.logPath'), info.logPath]] : []),
      ] : [];

      return React.createElement(Modal, {
        open: true,
        onClose: close,
        closeLabel: tr('common.close'),
        title: tr('info.modal.title'),
        footer: React.createElement(
          React.Fragment, null,
          info?.logPath ? React.createElement(Button, {
            variant: 'outline',
            onClick: async () => {
              await copyText(info.logPath);
              showNotice(tr('common.copied'), 'info', 2000);
            },
            children: tr('info.copyPath'),
          }) : null,
          React.createElement(Button, { variant: 'primary', onClick: close, children: tr('common.close') }),
        ),
        children: err
          ? React.createElement('div', { className: 'dsh-sk-err', role: 'alert' }, tr('common.failed') + err)
          : !info
            ? React.createElement('div', { className: 'dsh-sk-meta' }, tr('common.loading'))
            : React.createElement('div', { className: 'dsh-sk-kv' },
              rows.flatMap(([k, v], idx) => [
                React.createElement('div', { key: `k${idx}`, className: 'dsh-sk-k' }, k),
                React.createElement('div', { key: `v${idx}`, className: 'dsh-sk-v' }, v),
              ]),
            ),
      });
    }

    function CleanupModal({ close, showNotice, tr }) {
      const [data, setData] = React.useState(null);
      const [tab, setTab] = React.useState('archived');
      const [ageDays, setAgeDays] = React.useState(0);
      const [selected, setSelected] = React.useState(() => new Set());
      const [busy, setBusy] = React.useState(false);
      const [err, setErr] = React.useState(null);

      const load = () => {
        setErr(null);
        void apiFetch(API.CLEANUP_CANDIDATES, { method: 'GET' }).then((res) => {
          if (!res.ok) setErr(res.message);
          else {
            setData(res.value);
            setSelected(new Set());
          }
        });
      };

      React.useEffect(() => { load(); }, []);

      const rawList = data ? (tab === 'archived' ? data.archived : data.blank) : [];
      const cutoff = ageDays > 0 ? Date.now() - ageDays * 86400_000 : 0;
      const visible = ageDays > 0
        ? rawList.filter((item) => (item.updatedAt || item.createdAt || 0) <= cutoff)
        : rawList;

      const selectedItems = visible.filter((item) => selected.has(item.sessionId));
      const totalBytes = selectedItems.reduce((sum, x) => sum + (x.sizeBytes || 0), 0);

      const toggleOne = (id) => {
        const next = new Set(selected);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        setSelected(next);
      };

      const toggleAll = () => {
        if (selectedItems.length === visible.length) {
          setSelected(new Set());
        } else {
          setSelected(new Set(visible.map((x) => x.sessionId)));
        }
      };

      const runPurge = async () => {
        if (busy || selectedItems.length === 0) return;
        setBusy(true);
        setErr(null);
        const res = await apiFetch(API.PURGE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionIds: selectedItems.map((x) => x.sessionId) }),
        });
        setBusy(false);
        if (!res.ok) {
          setErr(res.message);
          return;
        }
        showNotice(fmt(tr('cleanup.toast.done'), { count: res.value.deletedCount }), 'info', 3000);
        load();
      };

      return React.createElement(Modal, {
        open: true,
        onClose: () => { if (!busy) close(); },
        closeLabel: tr('common.close'),
        title: tr('cleanup.modal.title'),
        footer: React.createElement(
          React.Fragment, null,
          React.createElement(Button, { variant: 'outline', disabled: busy, onClick: close, children: tr('common.close') }),
          React.createElement(Button, {
            variant: 'outline', className: 'dsh-sk-danger',
            disabled: busy || selectedItems.length === 0,
            onClick: () => { void runPurge(); },
            children: busy ? tr('cleanup.running') : tr('cleanup.confirm'),
          }),
        ),
        children: [
          React.createElement('div', { key: 'tabs', className: 'dsh-sk-tabs' },
            React.createElement('button', {
              type: 'button',
              className: `dsh-sk-tab${tab === 'archived' ? ' dsh-sk-tab--active' : ''}`,
              onClick: () => { setTab('archived'); setSelected(new Set()); },
            }, `${tr('cleanup.tab.archived')} (${data ? data.archived.length : '-'})`),
            React.createElement('button', {
              type: 'button',
              className: `dsh-sk-tab${tab === 'blank' ? ' dsh-sk-tab--active' : ''}`,
              onClick: () => { setTab('blank'); setSelected(new Set()); },
            }, `${tr('cleanup.tab.blank')} (${data ? data.blank.length : '-'})`),
            React.createElement('div', { style: { marginLeft: 'auto', display: 'flex', gap: '4px' } },
              [[0, 'cleanup.filter.all'], [7, 'cleanup.filter.7d'], [30, 'cleanup.filter.30d']].map(([days, key]) =>
                React.createElement('button', {
                  key: days, type: 'button',
                  className: `dsh-sk-tab${ageDays === days ? ' dsh-sk-tab--active' : ''}`,
                  onClick: () => setAgeDays(days),
                }, tr(key)),
              ),
            ),
          ),
          !data && !err
            ? React.createElement('div', { key: 'ld', className: 'dsh-sk-meta' }, tr('common.loading'))
            : visible.length === 0
              ? React.createElement('div', { key: 'em', className: 'dsh-sk-meta', style: { marginTop: '12px' } }, tr('cleanup.empty'))
              : React.createElement('div', { key: 'body', className: 'dsh-sk-section' },
                React.createElement('label', { className: 'dsh-sk-check' },
                  React.createElement('input', {
                    type: 'checkbox',
                    checked: visible.length > 0 && selectedItems.length === visible.length,
                    onChange: toggleAll,
                  }),
                  tr('cleanup.selectAll'),
                ),
                React.createElement('div', { className: 'dsh-sk-list' },
                  visible.map((item) => React.createElement('label', { key: item.sessionId, className: 'dsh-sk-row' },
                    React.createElement('input', {
                      type: 'checkbox',
                      checked: selected.has(item.sessionId),
                      onChange: () => toggleOne(item.sessionId),
                    }),
                    React.createElement('div', { className: 'dsh-sk-row-main' },
                      React.createElement('span', { className: 'dsh-sk-row-title' }, item.title),
                      React.createElement('span', { className: 'dsh-sk-row-sub' }, `${item.workspaceTitle || '-'} · ${formatTime(item.updatedAt)}`),
                    ),
                    React.createElement('span', { className: 'dsh-sk-badge' }, formatBytes(item.sizeBytes)),
                  )),
                ),
                React.createElement('div', { className: 'dsh-sk-meta' },
                  fmt(tr('cleanup.summary'), { count: selectedItems.length, size: formatBytes(totalBytes) }),
                ),
              ),
          err ? React.createElement('div', { key: 'e', className: 'dsh-sk-err', role: 'alert' }, tr('common.failed') + err) : null,
        ],
      });
    }

    function MergeModal({ modal, close, performMerge, tr }) {
      const [data, setData] = React.useState(null);
      const [query, setQuery] = React.useState('');
      const [showArchived, setShowArchived] = React.useState(false);
      const [selectedIds, setSelectedIds] = React.useState(() => (modal.sessionId ? [modal.sessionId] : []));
      const [targetWsId, setTargetWsId] = React.useState('');
      const [mode, setMode] = React.useState('compact');
      const [delivery, setDelivery] = React.useState('draft');
      const [title, setTitle] = React.useState('');
      const [instruction, setInstruction] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      const [err, setErr] = React.useState(null);

      React.useEffect(() => {
        let active = true;
        void apiFetch(API.MERGE_CANDIDATES, { method: 'GET' }).then((res) => {
          if (!active) return;
          if (!res.ok) {
            setErr(res.message);
            return;
          }
          setData(res.value);
          const initialSession = (res.value.sessions || []).find((s) => s.sessionId === modal.sessionId);
          if (initialSession?.workspaceId) {
            setTargetWsId(initialSession.workspaceId);
          } else if ((res.value.workspaces || []).length > 0) {
            setTargetWsId(res.value.workspaces[0].id);
          }
        });
        return () => { active = false; };
      }, [modal.sessionId]);

      const sessions = data?.sessions || [];
      const workspaces = data?.workspaces || [];
      const q = query.trim().toLowerCase();
      const filtered = sessions.filter((s) => {
        if (!showArchived && s.archived && !selectedIds.includes(s.sessionId)) return false;
        if (!q) return true;
        return (s.title || '').toLowerCase().includes(q)
          || (s.workspaceTitle || '').toLowerCase().includes(q)
          || (s.cwd || '').toLowerCase().includes(q);
      });

      const selectedSet = new Set(selectedIds);
      const selectedObjects = selectedIds.map((id) => sessions.find((s) => s.sessionId === id)).filter(Boolean);
      const targetWs = workspaces.find((w) => w.id === targetWsId);
      const distinctCwds = new Set(selectedObjects.map((s) => s.cwd).filter(Boolean));
      const isCrossWs = distinctCwds.size > 1
        || (targetWs?.path && [...distinctCwds].some((c) => c !== targetWs.path));

      const toggleId = (id) => {
        if (selectedSet.has(id)) {
          setSelectedIds(selectedIds.filter((x) => x !== id));
        } else {
          setSelectedIds([...selectedIds, id]);
        }
      };

      const runMerge = async () => {
        if (busy || selectedIds.length < 2 || !targetWsId) return;
        setBusy(true);
        setErr(null);
        const res = await performMerge({
          sessionIds: selectedIds,
          targetWorkspaceId: targetWsId,
          mode,
          delivery,
          title,
          instruction,
          locale: detectLocaleCode(),
        }, tr);
        setBusy(false);
        if (res.ok) close();
        else setErr(res.message);
      };

      return React.createElement(Modal, {
        open: true,
        onClose: () => { if (!busy) close(); },
        closeLabel: tr('common.close'),
        title: tr('merge.modal.title'),
        footer: React.createElement(
          React.Fragment, null,
          React.createElement(Button, { variant: 'outline', disabled: busy, onClick: close, children: tr('common.cancel') }),
          React.createElement(Button, {
            variant: 'primary',
            disabled: busy || selectedIds.length < 2 || !targetWsId,
            onClick: () => { void runMerge(); },
            children: busy ? tr('merge.modal.merging') : tr('merge.modal.confirm'),
          }),
        ),
        children: !data && !err
          ? React.createElement('div', { className: 'dsh-sk-meta' }, tr('common.loading'))
          : [
            React.createElement('div', { key: 'top', className: 'dsh-sk-section', style: { marginTop: 0 } },
              React.createElement('input', {
                type: 'text', className: 'dsh-sk-input',
                placeholder: tr('merge.modal.search'), value: query,
                onChange: (e) => setQuery(e.target.value),
              }),
              React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                React.createElement('span', { className: 'dsh-sk-meta', style: { marginTop: 0 } },
                  fmt(tr('merge.modal.selectedCount'), { count: selectedIds.length }),
                ),
                React.createElement('label', { className: 'dsh-sk-check', style: { fontSize: '12px' } },
                  React.createElement('input', { type: 'checkbox', checked: showArchived, onChange: (e) => setShowArchived(e.target.checked) }),
                  tr('merge.modal.includeArchived'),
                ),
              ),
              React.createElement('div', { className: 'dsh-sk-list', style: { maxHeight: '170px' } },
                filtered.map((s) => {
                  const orderNum = selectedIds.indexOf(s.sessionId);
                  return React.createElement('label', { key: s.sessionId, className: 'dsh-sk-row' },
                    React.createElement('input', {
                      type: 'checkbox',
                      checked: orderNum !== -1,
                      onChange: () => toggleId(s.sessionId),
                    }),
                    React.createElement('div', { className: 'dsh-sk-row-main' },
                      React.createElement('span', { className: 'dsh-sk-row-title' },
                        orderNum !== -1 ? `#${orderNum + 1} ${s.title}` : s.title,
                      ),
                      React.createElement('span', { className: 'dsh-sk-row-sub' }, `${s.workspaceTitle || '-'} · ${s.cwd || s.sessionId}`),
                    ),
                    s.archived ? React.createElement('span', { className: 'dsh-sk-badge' }, tr('merge.badge.archived')) : null,
                  );
                }),
              ),
            ),
            React.createElement('div', { key: 'ws', className: 'dsh-sk-section' },
              React.createElement('div', { className: 'dsh-sk-label' }, tr('merge.modal.targetWs')),
              React.createElement('select', {
                className: 'dsh-sk-select', value: targetWsId,
                onChange: (e) => setTargetWsId(e.target.value),
              }, workspaces.map((w) => React.createElement('option', { key: w.id, value: w.id }, `${w.title} (${w.path || w.id})`))),
              isCrossWs ? React.createElement('div', { className: 'dsh-sk-warn' },
                fmt(tr('merge.modal.crossWsWarn'), { count: Math.max(distinctCwds.size, 2) }),
              ) : null,
            ),
            React.createElement('div', { key: 'opts', className: 'dsh-sk-section' },
              React.createElement('div', { className: 'dsh-sk-label' }, tr('merge.modal.mode')),
              React.createElement('label', { className: 'dsh-sk-check' },
                React.createElement('input', { type: 'radio', name: 'dsh-sk-mmode', checked: mode === 'compact', onChange: () => setMode('compact') }),
                tr('merge.modal.modeCompact'),
              ),
              React.createElement('label', { className: 'dsh-sk-check' },
                React.createElement('input', { type: 'radio', name: 'dsh-sk-mmode', checked: mode === 'detailed', onChange: () => setMode('detailed') }),
                tr('merge.modal.modeDetailed'),
              ),
              React.createElement('div', { className: 'dsh-sk-label', style: { marginTop: '4px' } }, tr('merge.modal.delivery')),
              React.createElement('label', { className: 'dsh-sk-check' },
                React.createElement('input', { type: 'radio', name: 'dsh-sk-mdel', checked: delivery === 'draft', onChange: () => setDelivery('draft') }),
                tr('merge.modal.deliveryDraft'),
              ),
              React.createElement('label', { className: 'dsh-sk-check' },
                React.createElement('input', { type: 'radio', name: 'dsh-sk-mdel', checked: delivery === 'send', onChange: () => setDelivery('send') }),
                tr('merge.modal.deliverySend'),
              ),
            ),
            React.createElement('div', { key: 'meta', className: 'dsh-sk-section' },
              React.createElement('div', { className: 'dsh-sk-label' }, tr('merge.modal.titleLabel')),
              React.createElement('input', {
                type: 'text', className: 'dsh-sk-input',
                placeholder: tr('merge.modal.titlePlaceholder'), value: title,
                onChange: (e) => setTitle(e.target.value),
              }),
              React.createElement('div', { className: 'dsh-sk-label' }, tr('merge.modal.instructionLabel')),
              React.createElement('textarea', {
                className: 'dsh-sk-textarea',
                placeholder: tr('merge.modal.instructionPlaceholder'), value: instruction,
                onChange: (e) => setInstruction(e.target.value),
              }),
            ),
            err ? React.createElement('div', { key: 'e', className: 'dsh-sk-err', role: 'alert' }, tr('common.failed') + err) : null,
          ],
      });
    }

    function ToolkitModalHost({ useModal, dismissModal, performDelete, performMerge, showNotice, t }) {
      const modal = useModal((v) => v);
      React.useEffect(() => { ensureStyle(); }, []);
      if (!modal || !Modal || !Button) return null;
      const tr = typeof t === 'function' ? t : fallbackTranslate;

      switch (modal.kind) {
        case 'delete':
          return React.createElement(DeleteModal, { modal, close: dismissModal, performDelete, tr });
        case 'export':
          return React.createElement(ExportModal, { modal, close: dismissModal, showNotice, tr });
        case 'move':
          return React.createElement(MoveModal, { modal, close: dismissModal, showNotice, tr });
        case 'info':
          return React.createElement(InfoModal, { modal, close: dismissModal, showNotice, tr });
        case 'cleanup':
          return React.createElement(CleanupModal, { close: dismissModal, showNotice, tr });
        case 'merge':
          return React.createElement(MergeModal, { modal, close: dismissModal, performMerge, tr });
        default:
          return null;
      }
    }

    function apply(ctx) {
      try {
        const slots = ctx.get ? ctx.get('slots') : ctx.slots;
        if (!slots || typeof slots.inject !== 'function' || typeof slots.register !== 'function') {
          if (typeof console !== 'undefined') console.warn('[dsh-session-kit] slots unavailable');
          return;
        }

        const locale = ctx.get ? ctx.get('locale') : ctx.locale;
        if (locale && typeof locale.register === 'function') {
          ctx.effect(() => locale.register(NS, { zh, en }));
        }

        const configStore = createSnapshotStore({
          features: {
            rewindHere: true,
            recallPrompt: true,
            deleteSession: true,
            purgeArchived: true,
            exportSession: true,
            moveSession: true,
            duplicateSession: true,
            sessionInfo: true,
            mergeSessions: true,
          },
          rewind: { requireConfirm: true, preserveTitle: true, originalAction: 'archive' },
        });
        const modalStore = createSnapshotStore(null);
        const noticeStore = createSnapshotStore(null);
        let noticeTimer = null;

        const showNotice = (text, tone = 'info', durationMs = 3200) => {
          if (noticeTimer !== null) clearTimeout(noticeTimer);
          noticeStore.set({ text, tone });
          noticeTimer = setTimeout(() => {
            noticeTimer = null;
            noticeStore.set(null);
          }, durationMs);
        };

        ctx.effect(() => () => {
          if (noticeTimer !== null) clearTimeout(noticeTimer);
          noticeTimer = null;
        });

        if (typeof globalThis.fetch === 'function') {
          void apiFetch(API.CONFIG, { method: 'GET' }).then((res) => {
            if (res.ok && res.value) configStore.set(res.value);
          });
        }

        const getService = (key) => (ctx.get ? ctx.get(key) : undefined) || ctx[key];

        const prefillSessionDraft = (sessionId, promptText) => {
          if (!sessionId || !promptText) return false;
          const sessions = getService('sessions');
          const conversation = getService('conversation');
          if (!sessions || typeof sessions.binding !== 'function' || !conversation?.input?.requestDraftInitialization) {
            return false;
          }
          const binding = sessions.binding(sessionId);
          if (!binding) return false;
          try {
            const status = conversation.input.requestDraftInitialization(binding, {
              prompt: promptText,
              whenDraftExists: 'replace',
            });
            return status !== 'blocked';
          } catch {
            return false;
          }
        };

        const disposeSupersededSession = async (prevId, newId, action) => {
          if (!prevId || prevId === newId) return 'kept';
          const uiWorkspace = getService('uiWorkspace');
          if (action === 'archive' && uiWorkspace && typeof uiWorkspace.archiveSession === 'function') {
            try {
              await uiWorkspace.archiveSession(prevId, { stopActivity: true });
              return 'archived';
            } catch {
              return 'kept';
            }
          }
          if (action === 'delete') {
            const del = await apiFetch(API.DELETE, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sessionId: prevId }),
            });
            return del.ok ? 'deleted' : 'kept';
          }
          return 'kept';
        };

        const performDelete = async (sessionId, tr) => {
          try {
            const res = await apiFetch(API.DELETE, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sessionId }),
            });
            if (!res.ok) return res;
            showNotice(tr('delete.toast.success'), 'info', 2600);
            return { ok: true };
          } catch (error) {
            return { ok: false, message: error instanceof Error ? error.message : String(error) };
          }
        };

        const performRewind = async (sessionId, messageId, tr) => {
          try {
            const res = await apiFetch(API.REWIND, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sessionId, messageId }),
            });
            if (!res.ok) {
              showNotice(`${tr('rewind.toast.failed')}${res.message}`, 'error', 4500);
              return;
            }
            const result = res.value;
            if (result.alreadyAtBoundary) {
              showNotice(tr('rewind.toast.alreadyLatest'), 'info', 2600);
              return;
            }
            const uiWorkspace = getService('uiWorkspace');
            if (uiWorkspace && typeof uiWorkspace.openSession === 'function') {
              uiWorkspace.openSession(result.sessionId);
            }
            const outcome = await disposeSupersededSession(result.previousSessionId, result.sessionId, result.originalAction);
            showNotice(tr(`rewind.toast.${outcome}`), 'info', 3200);
          } catch (error) {
            showNotice(`${tr('rewind.toast.failed')}${error instanceof Error ? error.message : String(error)}`, 'error', 4500);
          }
        };

        const performRecall = async (sessionId, messageId, tr) => {
          try {
            const res = await apiFetch(API.RECALL, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sessionId, messageId }),
            });
            if (!res.ok) {
              showNotice(`${tr('recall.toast.failed')}${res.message}`, 'error', 4500);
              return;
            }
            const result = res.value;
            const uiWorkspace = getService('uiWorkspace');
            let filled = false;

            if (result.sessionId && uiWorkspace && typeof uiWorkspace.openSession === 'function') {
              uiWorkspace.openSession(result.sessionId);
              filled = prefillSessionDraft(result.sessionId, result.promptText);
            } else if (result.isFirstTurn && result.workspaceId && uiWorkspace && typeof uiWorkspace.startSession === 'function') {
              uiWorkspace.startSession(result.workspaceId, {
                prompt: result.promptText,
                whenDraftExists: 'replace',
              });
              filled = true;
            }

            await disposeSupersededSession(result.previousSessionId, result.sessionId, result.originalAction);

            if (!filled && result.promptText) {
              await copyText(result.promptText);
              showNotice(tr('recall.toast.copiedFallback'), 'info', 3500);
            } else {
              showNotice(tr('recall.toast.done'), 'info', 3000);
            }
          } catch (error) {
            showNotice(`${tr('recall.toast.failed')}${error instanceof Error ? error.message : String(error)}`, 'error', 4500);
          }
        };

        const performDuplicate = async ({ sessionId, tr }) => {
          const res = await apiFetch(API.DUPLICATE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, locale: detectLocaleCode() }),
          });
          if (!res.ok) {
            showNotice(`${tr('common.failed')}${res.message}`, 'error', 4000);
            return;
          }
          const uiWorkspace = getService('uiWorkspace');
          if (uiWorkspace && typeof uiWorkspace.openSession === 'function') {
            uiWorkspace.openSession(res.value.sessionId);
          }
          showNotice(tr('duplicate.toast.success'), 'info', 2600);
        };

        const performMerge = async (payload, tr) => {
          try {
            const res = await apiFetch(API.MERGE, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(payload),
            });
            if (!res.ok) return res;
            const result = res.value;
            const uiWorkspace = getService('uiWorkspace');
            if (uiWorkspace && typeof uiWorkspace.openSession === 'function') {
              uiWorkspace.openSession(result.sessionId);
            }
            if (result.delivery === 'draft' && result.draftPrompt) {
              const filled = prefillSessionDraft(result.sessionId, result.draftPrompt);
              if (!filled) {
                await copyText(result.draftPrompt);
              }
              showNotice(tr('merge.toast.draft'), 'info', 3600);
            } else {
              showNotice(tr('merge.toast.sent'), 'info', 3200);
            }
            return { ok: true };
          } catch (error) {
            return { ok: false, message: error instanceof Error ? error.message : String(error) };
          }
        };

        const localeOpt = locale ? NS : undefined;

        slots.inject('conversation.chat.assistant-actions', function* () {
          yield slots.register({
            name: 'conversation.chat.assistant-actions',
            id: 'rewind-here',
            order: 80,
            locale: localeOpt,
            inject: () => ({ hooks: { config: configStore }, performRewind }),
          }, RewindHereAction);
        });

        slots.inject('conversation.chat.user-actions', function* () {
          yield slots.register({
            name: 'conversation.chat.user-actions',
            id: 'recall-prompt',
            order: 80,
            locale: localeOpt,
            inject: () => ({ hooks: { config: configStore }, performRecall }),
          }, RecallPromptAction);
        });

        const menuItems = [
          {
            id: 'duplicate-session', order: 320, featureKey: 'duplicateSession', labelKey: 'duplicate.menu',
            iconEl: IconCopyOutlineRegular ? React.createElement(IconCopyOutlineRegular, { size: 14 }) : null,
            onTrigger: (args) => { void performDuplicate(args); },
          },
          {
            id: 'move-session', order: 330, featureKey: 'moveSession', labelKey: 'move.menu',
            iconEl: React.createElement(SmallSvg, { d: 'M3 4.5H13M3 8H9.5M10.5 6L13 8L10.5 10M3 11.5H9.5' }),
            onTrigger: ({ sessionId, displayTitle }) => modalStore.set({ kind: 'move', sessionId, displayTitle }),
          },
          {
            id: 'merge-sessions', order: 340, featureKey: 'mergeSessions', labelKey: 'merge.menu',
            iconEl: IconBranchOutlineRegular ? React.createElement(IconBranchOutlineRegular, { size: 14 }) : null,
            onTrigger: ({ sessionId, displayTitle }) => modalStore.set({ kind: 'merge', sessionId, displayTitle }),
          },
          {
            id: 'export-session', order: 350, featureKey: 'exportSession', labelKey: 'export.menu',
            iconEl: React.createElement(SmallSvg, { d: 'M8 2.5V10M5.25 7.25L8 10L10.75 7.25M3 12.5H13' }),
            onTrigger: ({ sessionId, displayTitle }) => modalStore.set({ kind: 'export', sessionId, displayTitle }),
          },
          {
            id: 'session-info', order: 360, featureKey: 'sessionInfo', labelKey: 'info.menu',
            iconEl: React.createElement(SmallSvg, { d: 'M8 7V11.5M8 4.75V4.85M13.5 8A5.5 5.5 0 1 1 2.5 8A5.5 5.5 0 1 1 13.5 8Z' }),
            onTrigger: ({ sessionId, displayTitle }) => modalStore.set({ kind: 'info', sessionId, displayTitle }),
          },
          {
            id: 'delete-session', order: 410, featureKey: 'deleteSession', labelKey: 'delete.menu',
            danger: true,
            iconEl: IconTrashOutlineRegular ? React.createElement(IconTrashOutlineRegular, { size: 14 }) : null,
            onTrigger: ({ sessionId, displayTitle }) => modalStore.set({ kind: 'delete', sessionId, displayTitle }),
          },
          {
            id: 'cleanup-sessions', order: 420, featureKey: 'purgeArchived', labelKey: 'cleanup.menu',
            iconEl: React.createElement(SmallSvg, { d: 'M3 5H13M5.5 5V3.5H10.5V5M4.5 5L5.2 13H10.8L11.5 5' }),
            onTrigger: () => modalStore.set({ kind: 'cleanup' }),
          },
        ];

        slots.inject('sidebar.workspaces.session.menu.item', function* () {
          for (const item of menuItems) {
            yield slots.register({
              name: 'sidebar.workspaces.session.menu.item',
              id: item.id,
              order: item.order,
              locale: localeOpt,
              inject: () => ({ hooks: { config: configStore } }),
            }, makeSessionMenuItem(item));
          }
        });

        slots.inject('shell.overlay', function* () {
          yield slots.register({
            name: 'shell.overlay',
            id: 'dsh-session-kit-modal',
            locale: localeOpt,
            inject: () => ({
              hooks: { modal: modalStore },
              dismissModal: () => { modalStore.set(null); },
              performDelete,
              performMerge,
              showNotice,
            }),
          }, ToolkitModalHost);

          yield slots.register({
            name: 'shell.overlay',
            id: 'dsh-session-kit-toast',
            inject: () => ({ hooks: { notice: noticeStore } }),
          }, ToastOverlay);
        });

        if (typeof console !== 'undefined') console.info('[dsh-session-kit] client half active');
      } catch (error) {
        if (typeof console !== 'undefined') console.warn('[dsh-session-kit] failed to register entries', error);
      }
    }

    exports.name = 'dsh-session-kit';
    exports.inject = ['slots'];
    exports.apply = apply;
    return module.exports;
  },
});
