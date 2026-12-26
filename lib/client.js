/**
 * dsh-session-kit — Browser half for DeepSeek Harness Web / Desktop UI (v0.3.0).
 *
 * Native-grade DSH integration:
 * - Uses DSH's official `ctx.contextMenus.register` with cascading submenus
 *   (`children`), `separatorBefore`, `contextMenu.icon`, and `target: 'workspace'`
 *   so the right-click menu stays ultra-clean and zero-redundancy.
 * - Assistant reply action: Rewind to this context
 * - User message action: Recall & edit prompt (refills composer)
 * - Polished wide modals matching DSH's `--dsw-alias-*` design system tokens.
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
      Modal,
      Button,
      IconTrashOutlineRegular,
      IconBranchOutlineRegular,
      IconLayersOutlineRegular,
      IconDeliverDocRegular,
    } = primitives;
    const { createSnapshotStore } = require('@deepseek-ai/dsh-client-store');

    const API = {
      CONFIG: 'api/dsh-session-kit/config',
      REWIND: 'api/dsh-session-kit/rewind',
      RECALL: 'api/dsh-session-kit/recall',
      DELETE: 'api/dsh-session-kit/delete',
      CLEANUP_CANDIDATES: 'api/dsh-session-kit/cleanup-candidates',
      PURGE: 'api/dsh-session-kit/purge',
      UNARCHIVE: 'api/dsh-session-kit/unarchive',
      EXPORT: 'api/dsh-session-kit/export',
      IMPORT: 'api/dsh-session-kit/import',
      WORKSPACES: 'api/dsh-session-kit/workspaces',
      MOVE: 'api/dsh-session-kit/move',
      INFO: 'api/dsh-session-kit/info',
      MERGE_CANDIDATES: 'api/dsh-session-kit/merge-candidates',
      MERGE: 'api/dsh-session-kit/merge',
    };

    const STYLE_ID = 'dsh-session-kit-style-v3';
    const NS = 'dsh-session-kit';

    const zh = {
      'common.cancel': '取消',
      'common.close': '关闭',
      'common.loading': '加载中…',
      'common.copy': '复制',
      'common.copied': '已复制',
      'common.failed': '操作失败：',

      'err.internal': '服务暂时异常，请重试或稍后再试',
      'err.network': '无法连接到 DSH 本地服务，请稍后重试',
      'err.disabled': '该功能已在插件配置中关闭',
      'err.serviceUnavailable': 'DSH 宿主服务暂不可用，请稍后重试',
      'err.sessionNotFound': '未找到目标会话，可能已被移除',
      'err.workspaceNotFound': '未找到目标工作区',
      'err.messageNotFound': '未在会话记录中找到该条消息，请刷新后重试',
      'err.unsupportedOrigin': '子代理会话不支持此操作',
      'err.invalidImport': '导入内容格式无法识别，请确认是有效的 .json 或 .md 文件',
      'err.tooFewMerge': '请至少选择 2 个会话进行合并',

      'menu.root': '会话工具',
      'menu.merge': '合并会话…',
      'menu.mergeHere': '合并会话到此工作区…',
      'menu.move': '移动到工作区…',
      'menu.export': '导出会话…',
      'menu.import': '导入会话…',
      'menu.importHere': '导入会话到此工作区…',
      'menu.info': '会话详情',
      'menu.cleanup': '归档与清理中心…',
      'menu.delete': '删除会话',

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

      'delete.modal.title': '永久删除会话',
      'delete.modal.desc': '将永久删除该会话及其全部本地数据（会话日志、投影缓存与工作区记账），此操作不可恢复。',
      'delete.modal.session': '会话名称',
      'delete.modal.id': '会话 ID',
      'delete.modal.confirm': '永久删除',
      'delete.modal.deleting': '删除中…',
      'delete.toast.success': '会话已永久删除',

      'move.modal.title': '移动到工作区',
      'move.modal.desc': '选择要将此会话归属到的目标工作区：',
      'move.modal.empty': '未找到可用工作区。',
      'move.modal.sessions': '{count} 个会话',
      'move.modal.confirm': '确认移动',
      'move.modal.moving': '移动中…',
      'move.toast.success': '会话已移动到目标工作区',

      'export.modal.title': '导出会话',
      'export.modal.format': '导出格式',
      'export.modal.mdTitle': 'Markdown (.md)',
      'export.modal.mdDesc': '排版清晰，适合存档到 Obsidian、飞书文档或分享阅读',
      'export.modal.jsonTitle': '结构化 JSON (.json)',
      'export.modal.jsonDesc': '包含完整事件与元数据，支持通过「导入会话」无损还原',
      'export.modal.options': 'Markdown 内容选项',
      'export.modal.includeReasoning': '包含思考过程（折叠块）',
      'export.modal.includeTools': '包含工具调用与输出（折叠块）',
      'export.modal.download': '下载文件',
      'export.modal.copy': '复制全文',
      'export.modal.exporting': '导出中…',
      'export.toast.downloaded': '导出文件已下载',
      'export.toast.copied': '已复制导出内容到剪贴板',

      'import.modal.title': '导入会话',
      'import.modal.sourceFile': '上传文件 (.json / .md)',
      'import.modal.sourcePaste': '直接粘贴内容',
      'import.modal.dropHint': '点击选择或拖拽导出的 .json / .md 文件到此处',
      'import.modal.dropSub': '支持本插件导出的 JSON 完整备份及任意 Markdown 对话文档',
      'import.modal.pastePlaceholder': '粘贴导出的 JSON 或 Markdown 对话内容…',
      'import.modal.targetWs': '目标工作区',
      'import.modal.titleLabel': '新会话标题（可选）',
      'import.modal.titlePlaceholder': '留空则自动从导入内容提取标题',
      'import.modal.delivery': '导入方式',
      'import.modal.deliveryDraft': '预填到输入框',
      'import.modal.deliveryDraftSub': '打开新会话并预填上下文，确认后再发送',
      'import.modal.deliverySend': '立即发送导入',
      'import.modal.deliverySendSub': '创建后立刻发送给 AI 吸收上下文',
      'import.modal.confirm': '开始导入',
      'import.modal.importing': '正在导入…',
      'import.toast.draft': '已导入为新会话并预填上下文',
      'import.toast.sent': '已导入为新会话并发送上下文',

      'info.modal.title': '会话详情',
      'info.stat.turns': '对话轮次',
      'info.stat.messages': '收发消息',
      'info.stat.tools': '工具调用',
      'info.stat.size': '磁盘占用',
      'info.field.title': '标题',
      'info.field.id': '会话 ID',
      'info.field.workspace': '所属工作区',
      'info.field.cwd': '工作目录',
      'info.field.origin': '来源类型',
      'info.field.parent': '父会话',
      'info.field.created': '创建时间',
      'info.field.updated': '最近更新',
      'info.field.logPath': '日志路径',
      'info.copyId': '复制 ID',
      'info.copyPath': '复制日志路径',

      'cleanup.modal.title': '归档与清理中心',
      'cleanup.search': '按会话标题、工作区名称或 ID 搜索…',
      'cleanup.tab.archived': '已归档',
      'cleanup.tab.blank': '空白会话',
      'cleanup.filter.all': '全部时间',
      'cleanup.filter.7d': '7 天前',
      'cleanup.filter.30d': '30 天前',
      'cleanup.selectAll': '全选当前列表',
      'cleanup.open': '打开',
      'cleanup.empty': '当前筛选条件下没有匹配的会话。',
      'cleanup.summary': '已选 {count} 个会话 · 占用 {size}',
      'cleanup.restore': '恢复所选',
      'cleanup.restoring': '正在恢复…',
      'cleanup.toast.restored': '已恢复 {count} 个归档会话',
      'cleanup.confirm': '永久删除所选',
      'cleanup.running': '正在清理…',
      'cleanup.toast.done': '已永久清理 {count} 个会话',

      'merge.modal.title': '合并多个会话为新会话',
      'merge.modal.search': '按会话标题、工作区名称或路径筛选…',
      'merge.modal.selectedCount': '已选择 {count} 个会话（至少选 2 个）',
      'merge.modal.targetWs': '目标工作区',
      'merge.modal.crossWsWarn': '跨工作区合并（涉及 {count} 个目录）：已自动按源会话 cwd 解析所有文件为绝对路径，并在顶部生成「跨工作区文件映射表」，避免模型改错仓库。',
      'merge.modal.mode': '合并粒度',
      'merge.modal.modeCompact': '精简整合（推荐）',
      'merge.modal.modeCompactSub': '保留每轮提问、最终回复与绝对文件路径表',
      'merge.modal.modeDetailed': '完整整合',
      'merge.modal.modeDetailedSub': '额外附带每轮的工具调用摘要',
      'merge.modal.delivery': '创建方式',
      'merge.modal.deliveryDraft': '预填到输入框',
      'merge.modal.deliverySend': '立即发送吸收',
      'merge.modal.titleLabel': '新会话标题（可选）',
      'merge.modal.titlePlaceholder': '留空则自动生成合并标题',
      'merge.modal.instructionLabel': '合并后首条指令（可选）',
      'merge.modal.instructionPlaceholder': '例如：结合以上两个仓库的讨论，给出联调接口方案…',
      'merge.modal.includeArchived': '包含已归档',
      'merge.modal.confirm': '创建合并会话',
      'merge.modal.merging': '正在合并…',
      'merge.toast.draft': '已创建合并会话并预填上下文',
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

      'err.internal': 'Something went wrong; please try again shortly',
      'err.network': 'Could not reach the local DSH host; please retry',
      'err.disabled': 'This feature is disabled in plugin config',
      'err.serviceUnavailable': 'Required DSH host service is temporarily unavailable',
      'err.sessionNotFound': 'Session not found; it may have been removed',
      'err.workspaceNotFound': 'Target workspace was not found',
      'err.messageNotFound': 'Message not found in this session; please refresh and retry',
      'err.unsupportedOrigin': 'This action is not supported on subagent sessions',
      'err.invalidImport': 'Unrecognized import content; provide a valid .json or .md file',
      'err.tooFewMerge': 'Select at least 2 sessions to merge',

      'menu.root': 'Session Kit',
      'menu.merge': 'Merge sessions…',
      'menu.mergeHere': 'Merge sessions into workspace…',
      'menu.move': 'Move to workspace…',
      'menu.export': 'Export session…',
      'menu.import': 'Import session…',
      'menu.importHere': 'Import session into workspace…',
      'menu.info': 'Session info',
      'menu.cleanup': 'Archive & cleanup…',
      'menu.delete': 'Delete session',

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

      'delete.modal.title': 'Delete session permanently',
      'delete.modal.desc': 'This permanently deletes the session and all local data (session log, projection cache, and workspace entry). This action cannot be undone.',
      'delete.modal.session': 'Session',
      'delete.modal.id': 'Session ID',
      'delete.modal.confirm': 'Delete permanently',
      'delete.modal.deleting': 'Deleting…',
      'delete.toast.success': 'Session permanently deleted',

      'move.modal.title': 'Move session to workspace',
      'move.modal.desc': 'Select the target workspace for this session:',
      'move.modal.empty': 'No workspaces found.',
      'move.modal.sessions': '{count} sessions',
      'move.modal.confirm': 'Move session',
      'move.modal.moving': 'Moving…',
      'move.toast.success': 'Session moved to target workspace',

      'export.modal.title': 'Export session',
      'export.modal.format': 'Format',
      'export.modal.mdTitle': 'Markdown (.md)',
      'export.modal.mdDesc': 'Clean readable transcript for Obsidian, docs, or sharing',
      'export.modal.jsonTitle': 'Structured JSON (.json)',
      'export.modal.jsonDesc': 'Full events & metadata, re-importable via Import session',
      'export.modal.options': 'Markdown options',
      'export.modal.includeReasoning': 'Include reasoning (collapsible)',
      'export.modal.includeTools': 'Include tool calls & outputs (collapsible)',
      'export.modal.download': 'Download file',
      'export.modal.copy': 'Copy text',
      'export.modal.exporting': 'Exporting…',
      'export.toast.downloaded': 'Export downloaded',
      'export.toast.copied': 'Export copied to clipboard',

      'import.modal.title': 'Import session',
      'import.modal.sourceFile': 'Upload file (.json / .md)',
      'import.modal.sourcePaste': 'Paste content',
      'import.modal.dropHint': 'Click to browse or drop a .json / .md file here',
      'import.modal.dropSub': 'Supports Session Kit JSON backups and Markdown transcripts',
      'import.modal.pastePlaceholder': 'Paste exported JSON or Markdown conversation content…',
      'import.modal.targetWs': 'Target workspace',
      'import.modal.titleLabel': 'New session title (optional)',
      'import.modal.titlePlaceholder': 'Leave blank to infer from imported content',
      'import.modal.delivery': 'Delivery',
      'import.modal.deliveryDraft': 'Prefill composer',
      'import.modal.deliveryDraftSub': 'Open new session with context prefilled for review',
      'import.modal.deliverySend': 'Send immediately',
      'import.modal.deliverySendSub': 'Submit right away so the agent absorbs context',
      'import.modal.confirm': 'Import session',
      'import.modal.importing': 'Importing…',
      'import.toast.draft': 'Imported into new session (prefilled in composer)',
      'import.toast.sent': 'Imported into new session & sent',

      'info.modal.title': 'Session details',
      'info.stat.turns': 'Turns',
      'info.stat.messages': 'Messages',
      'info.stat.tools': 'Tool calls',
      'info.stat.size': 'Disk size',
      'info.field.title': 'Title',
      'info.field.id': 'Session ID',
      'info.field.workspace': 'Workspace',
      'info.field.cwd': 'Directory',
      'info.field.origin': 'Origin',
      'info.field.parent': 'Parent',
      'info.field.created': 'Created',
      'info.field.updated': 'Updated',
      'info.field.logPath': 'Log path',
      'info.copyId': 'Copy ID',
      'info.copyPath': 'Copy log path',

      'cleanup.modal.title': 'Archive & Cleanup Center',
      'cleanup.search': 'Search by title, workspace, or ID…',
      'cleanup.tab.archived': 'Archived',
      'cleanup.tab.blank': 'Blank',
      'cleanup.filter.all': 'All time',
      'cleanup.filter.7d': '> 7 days',
      'cleanup.filter.30d': '> 30 days',
      'cleanup.selectAll': 'Select all visible',
      'cleanup.open': 'Open',
      'cleanup.empty': 'No sessions match this filter.',
      'cleanup.summary': '{count} selected · {size}',
      'cleanup.restore': 'Restore selected',
      'cleanup.restoring': 'Restoring…',
      'cleanup.toast.restored': 'Restored {count} archived session(s)',
      'cleanup.confirm': 'Delete selected permanently',
      'cleanup.running': 'Cleaning up…',
      'cleanup.toast.done': 'Permanently deleted {count} session(s)',

      'merge.modal.title': 'Merge sessions into a new session',
      'merge.modal.search': 'Filter by title, workspace, or path…',
      'merge.modal.selectedCount': '{count} selected (pick at least 2)',
      'merge.modal.targetWs': 'Target workspace',
      'merge.modal.crossWsWarn': 'Cross-workspace merge ({count} directories): relative paths are resolved to absolute paths with a Cross-Workspace File Map at the top so the agent never edits the wrong repo.',
      'merge.modal.mode': 'Granularity',
      'merge.modal.modeCompact': 'Compact (recommended)',
      'merge.modal.modeCompactSub': 'User prompts, final replies & absolute file map',
      'merge.modal.modeDetailed': 'Detailed',
      'merge.modal.modeDetailedSub': 'Also includes tool call summaries per turn',
      'merge.modal.delivery': 'Delivery',
      'merge.modal.deliveryDraft': 'Prefill composer',
      'merge.modal.deliverySend': 'Send immediately',
      'merge.modal.titleLabel': 'New session title (optional)',
      'merge.modal.titlePlaceholder': 'Leave blank for auto-generated title',
      'merge.modal.instructionLabel': 'Opening instruction (optional)',
      'merge.modal.instructionPlaceholder': 'e.g. Combine both repos’ context into a single integration plan…',
      'merge.modal.includeArchived': 'Show archived',
      'merge.modal.confirm': 'Create merged session',
      'merge.modal.merging': 'Merging…',
      'merge.toast.draft': 'Merged session created & prefilled',
      'merge.toast.sent': 'Merged session created & sent',
      'merge.badge.archived': 'Archived',
    };

    function detectLocaleCode(localeSvc) {
      const active = typeof localeSvc?.getSnapshot === 'function' ? localeSvc.getSnapshot() : undefined;
      const lang = typeof active === 'string' && active ? active : (typeof navigator !== 'undefined' ? (navigator.language || '') : '');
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
        '.dsh-sk-modal--md { width: min(468px, 100%) !important; }',
        '.dsh-sk-modal--lg { width: min(568px, 100%) !important; }',
        '.dsh-sk-btn { display:inline-flex; align-items:center; justify-content:center; width:calc(28px + var(--dsh-content-font-delta,0px)); height:calc(28px + var(--dsh-content-font-delta,0px)); padding:6px; border:none; border-radius:var(--dsw-radius-sm,6px); background:transparent; color:var(--dsw-alias-label-tertiary,#6b7280); cursor:pointer; transition:background 120ms ease,color 120ms ease; }',
        '@media (hover:hover){ .dsh-sk-btn:hover:not(:disabled){ background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06)); color:var(--dsw-alias-label-secondary,#374151); } }',
        '.dsh-sk-btn:disabled { opacity:.45; cursor:default; }',
        '.dsh-sk-btn svg { flex:none; width:calc(16px + var(--dsh-content-font-delta,0px)); height:calc(16px + var(--dsh-content-font-delta,0px)); }',
        '.dsh-sk-confirm { display:inline-flex; align-items:center; gap:4px; height:calc(26px + var(--dsh-content-font-delta,0px)); }',
        '.dsh-sk-chip { display:inline-flex; align-items:center; height:22px; padding:0 9px; border-radius:var(--dsw-radius-sm,6px); border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.28)); background:var(--dsw-alias-bg-layer-1,transparent); color:var(--dsw-alias-label-secondary,inherit); font-size:12px; line-height:1; cursor:pointer; white-space:nowrap; transition:all 120ms ease; }',
        '.dsh-sk-chip--primary { border-color:var(--dsw-alias-state-warn-primary,#d97706); color:var(--dsw-alias-state-warn-primary,#d97706); font-weight:500; }',
        '.dsh-sk-chip--primary:hover:not(:disabled) { background:var(--dsw-alias-state-warn-primary,#d97706); color:#fff; }',
        '.dsh-sk-chip:hover:not(:disabled):not(.dsh-sk-chip--primary) { background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06)); }',
        '.dsh-sk-chip:disabled { opacity:.5; cursor:default; }',
        '.dsh-sk-danger:not(:disabled) { color:var(--dsw-alias-state-error-primary,#dc2626); border-color:var(--dsw-alias-state-error-primary,#dc2626); }',
        '.dsh-sk-danger:not(:disabled):hover { background:var(--dsw-alias-state-error-primary,#dc2626); color:var(--dsw-alias-label-on-primary,#fff); }',

        '.dsh-sk-stack { display:flex; flex-direction:column; gap:14px; }',
        '.dsh-sk-field { display:flex; flex-direction:column; gap:6px; }',
        '.dsh-sk-label { font-size:12px; font-weight:500; color:var(--dsw-alias-label-secondary,#4b5563); }',
        '.dsh-sk-muted { font-size:12px; line-height:1.5; color:var(--dsw-alias-label-tertiary,#6b7280); }',
        '.dsh-sk-input, .dsh-sk-select, .dsh-sk-textarea { width:100%; box-sizing:border-box; padding:8px 11px; border-radius:var(--dsw-radius-md,8px); border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.25)); background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.04)); color:var(--dsw-alias-label-primary,inherit); font-size:13px; font-family:inherit; outline:none; transition:border-color 120ms ease,box-shadow 120ms ease; }',
        '.dsh-sk-input:focus, .dsh-sk-select:focus, .dsh-sk-textarea:focus { border-color:var(--dsw-alias-state-business-primary,#2563eb); box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 18%,transparent); }',
        '.dsh-sk-textarea { min-height:76px; resize:vertical; line-height:1.5; }',

        '.dsh-sk-grid2 { display:grid; grid-template-columns:1fr 1fr; gap:8px; }',
        '.dsh-sk-card-opt { text-align:left; padding:10px 12px; border-radius:var(--dsw-radius-md,8px); border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.22)); background:var(--dsw-alias-bg-layer-1,transparent); cursor:pointer; display:flex; flex-direction:column; gap:3px; transition:border-color 120ms ease,background 120ms ease; }',
        '.dsh-sk-card-opt:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.04)); }',
        '.dsh-sk-card-opt--active { border-color:var(--dsw-alias-state-business-primary,#2563eb); background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 8%,transparent); }',
        '.dsh-sk-card-opt-title { font-size:13px; font-weight:500; color:var(--dsw-alias-label-primary,inherit); }',
        '.dsh-sk-card-opt-sub { font-size:11.5px; line-height:1.4; color:var(--dsw-alias-label-tertiary,#6b7280); }',

        '.dsh-sk-seg { display:inline-flex; padding:3px; gap:2px; border-radius:var(--dsw-radius-md,8px); background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.08)); border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.16)); }',
        '.dsh-sk-seg-btn { padding:5px 11px; border:none; border-radius:6px; background:transparent; color:var(--dsw-alias-label-secondary,#4b5563); font-size:12px; font-weight:500; cursor:pointer; transition:all 120ms ease; white-space:nowrap; }',
        '.dsh-sk-seg-btn--active { background:var(--dsw-alias-bg-layer-2,#fff); color:var(--dsw-alias-label-primary,#111827); box-shadow:0 1px 3px rgba(0,0,0,.1); }',

        '.dsh-sk-surface { border-radius:var(--dsw-radius-md,8px); border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.2)); background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.03)); padding:10px 12px; }',
        '.dsh-sk-list { max-height:210px; overflow-y:auto; border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.2)); border-radius:var(--dsw-radius-md,8px); background:var(--dsw-alias-bg-layer-1,transparent); padding:4px; display:flex; flex-direction:column; gap:2px; }',
        '.dsh-sk-row { display:flex; align-items:center; gap:9px; padding:7px 9px; border-radius:7px; cursor:pointer; font-size:13px; transition:background 100ms ease; }',
        '.dsh-sk-row:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.04)); }',
        '.dsh-sk-row--selected { background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 9%,transparent); }',
        '.dsh-sk-row-main { flex:1; min-width:0; display:flex; flex-direction:column; gap:2px; }',
        '.dsh-sk-row-title { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-weight:500; color:var(--dsw-alias-label-primary,inherit); }',
        '.dsh-sk-row-sub { font-size:11.5px; color:var(--dsw-alias-label-tertiary,#6b7280); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }',
        '.dsh-sk-num { flex:none; width:20px; height:20px; border-radius:999px; display:inline-flex; align-items:center; justify-content:center; font-size:11px; font-weight:600; background:var(--dsw-alias-state-business-primary,#2563eb); color:#fff; }',
        '.dsh-sk-badge { flex:none; font-size:11px; padding:2px 7px; border-radius:999px; background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12)); color:var(--dsw-alias-label-secondary,inherit); white-space:nowrap; }',

        '.dsh-sk-dropzone { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:6px; padding:22px 16px; border-radius:var(--dsw-radius-md,10px); border:1.5px dashed var(--dsw-alias-border-l2,rgba(128,128,128,.35)); background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.03)); cursor:pointer; text-align:center; transition:border-color 140ms ease,background 140ms ease; }',
        '.dsh-sk-dropzone:hover, .dsh-sk-dropzone--drag { border-color:var(--dsw-alias-state-business-primary,#2563eb); background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 7%,transparent); }',
        '.dsh-sk-dropzone-title { font-size:13px; font-weight:500; color:var(--dsw-alias-label-primary,inherit); }',

        '.dsh-sk-stats { display:grid; grid-template-columns:repeat(4,1fr); gap:8px; }',
        '.dsh-sk-stat { padding:10px 8px; border-radius:var(--dsw-radius-md,8px); border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.18)); background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.03)); text-align:center; }',
        '.dsh-sk-stat-val { font-size:15px; font-weight:600; color:var(--dsw-alias-label-primary,inherit); }',
        '.dsh-sk-stat-lbl { margin-top:2px; font-size:11px; color:var(--dsw-alias-label-tertiary,#6b7280); }',
        '.dsh-sk-kv { display:grid; grid-template-columns:84px 1fr; gap:7px 12px; font-size:12px; line-height:1.5; }',
        '.dsh-sk-k { color:var(--dsw-alias-label-tertiary,#6b7280); }',
        '.dsh-sk-v { color:var(--dsw-alias-label-primary,inherit); word-break:break-all; font-family:var(--dsw-font-mono,ui-monospace,monospace); font-size:11.5px; }',

        '.dsh-sk-warn { padding:9px 11px; border-radius:var(--dsw-radius-md,8px); font-size:12px; line-height:1.5; border:1px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d97706) 45%,transparent); background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d97706) 9%,transparent); color:var(--dsw-alias-label-primary,inherit); }',
        '.dsh-sk-check { display:flex; align-items:center; gap:7px; font-size:12.5px; color:var(--dsw-alias-label-primary,inherit); cursor:pointer; }',
        '.dsh-sk-row-btn { flex-shrink:0; padding:3px 9px; border-radius:6px; border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.26)); background:transparent; color:var(--dsw-alias-label-secondary,inherit); font-size:11.5px; font-weight:500; cursor:pointer; transition:background .12s,color .12s,border-color .12s; }',
        '.dsh-sk-row-btn:hover { background:var(--dsw-alias-bg-hover,rgba(128,128,128,.12)); color:var(--dsw-alias-label-primary,inherit); border-color:var(--dsw-alias-brand-primary,#3b82f6); }',
        '.dsh-sk-err { font-size:12px; color:var(--dsw-alias-state-error-primary,#dc2626); }',
        '.dsh-sk-toast { position:fixed; left:50%; bottom:24px; transform:translateX(-50%); z-index:9999; padding:9px 16px; border-radius:10px; font-size:13px; line-height:1.4; color:var(--dsw-alias-label-primary,#111827); background:var(--dsw-alias-bg-layer-2,#ffffff); border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12)); box-shadow:0 8px 24px rgba(0,0,0,.16); pointer-events:none; max-width:min(480px,90vw); }',
        '.dsh-sk-toast[data-tone="error"] { border-color:var(--dsw-alias-state-error-primary,#dc2626); color:var(--dsw-alias-state-error-primary,#dc2626); }',
      ].join('\n');
      document.head.appendChild(style);
    }

    // ---- Crisp Outline Icons ----

    function makeIcon(paths) {
      return function KitIcon(props) {
        const size = props?.size || 15;
        return React.createElement(
          'svg',
          { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', className: props?.className },
          paths.map((d, i) => React.createElement('path', {
            key: i, d, stroke: 'currentColor', strokeWidth: '1.4', strokeLinecap: 'round', strokeLinejoin: 'round',
          })),
        );
      };
    }

    const RewindIcon = makeIcon([
      'M4.5 5.25H9.25C11.4591 5.25 13.25 7.04086 13.25 9.25C13.25 11.4591 11.4591 13.25 9.25 13.25H5.75',
      'M6.75 2.75L4 5.25L6.75 7.75',
    ]);
    const RecallIcon = makeIcon([
      'M3.25 6.25H9.5C11.2949 6.25 12.75 7.70507 12.75 9.5C12.75 11.2949 11.2949 12.75 9.5 12.75H7.25',
      'M5.75 3.75L3.25 6.25L5.75 8.75',
    ]);
    const MoveIcon = makeIcon(['M2.75 4.5H13.25', 'M2.75 8H9.5', 'M10.5 5.75L13 8L10.5 10.25', 'M2.75 11.5H9.5']);
    const ExportIcon = makeIcon(['M8 2.5V10', 'M5.25 7.25L8 10L10.75 7.25', 'M3 12.75H13']);
    const ImportIcon = makeIcon(['M8 10V2.5', 'M5.25 5.25L8 2.5L10.75 5.25', 'M3 12.75H13']);
    const InfoIcon = makeIcon(['M8 7.25V11.25', 'M8 4.75V4.85', 'M13.5 8A5.5 5.5 0 1 1 2.5 8A5.5 5.5 0 1 1 13.5 8Z']);
    const CleanupIcon = makeIcon(['M3 5H13', 'M5.5 5V3.25H10.5V5', 'M4.5 5L5.2 13H10.8L11.5 5', 'M6.8 7.75V10.5', 'M9.2 7.75V10.5']);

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
      try {
        const response = await globalThis.fetch(url, { credentials: 'same-origin', ...options });
        let payload = null;
        try { payload = await response.json(); } catch { payload = null; }
        if (!response.ok || !payload || !payload.ok) {
          return {
            ok: false,
            code: payload?.error?.code || `http/${response.status}`,
            message: payload?.error?.message || `HTTP ${response.status}`,
          };
        }
        return { ok: true, value: payload.value };
      } catch (error) {
        return {
          ok: false,
          code: 'session-kit/network',
          message: error instanceof Error ? error.message : String(error),
        };
      }
    }

    /**
     * Translate structured host error codes into concise, user-friendly copy
     * instead of exposing raw internal JS/Cordis exception strings.
     */
    function friendlyError(res, tr) {
      const code = typeof res?.code === 'string' ? res.code : '';
      if (code === 'session-kit/internal') return tr('err.internal');
      if (code === 'session-kit/network') return tr('err.network');
      if (code.endsWith('/disabled')) return tr('err.disabled');
      if (code.endsWith('/service-unavailable')) return tr('err.serviceUnavailable');
      if (code.endsWith('/session-not-found')) return tr('err.sessionNotFound');
      if (code.endsWith('/workspace-not-found')) return tr('err.workspaceNotFound');
      if (code.endsWith('/message-not-found')) return tr('err.messageNotFound');
      if (code.endsWith('/unsupported-origin')) return tr('err.unsupportedOrigin');
      if (code.startsWith('import/invalid') || code === 'import/empty-content') return tr('err.invalidImport');
      if (code === 'merge/too-few-sessions') return tr('err.tooFewMerge');
      // Hide raw internal proxy / TypeError stacks behind a safe fallback.
      const msg = typeof res?.message === 'string' ? res.message : '';
      if (!msg || /cannot get property|TypeError|ReferenceError|SyntaxError/i.test(msg)) {
        return tr('err.internal');
      }
      return msg;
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

    // ---- Inline Confirm Message Bar Actions ----

    function InlineConfirmIconAction({
      allowed, enabled, requireConfirm, label, confirmLabel, cancelLabel, runningLabel, icon, resetKey, onExecute,
    }) {
      const [confirming, setConfirming] = React.useState(false);
      const [busy, setBusy] = React.useState(false);

      React.useEffect(() => { ensureStyle(); }, []);
      React.useEffect(() => {
        if (!confirming || busy) return undefined;
        const timer = setTimeout(() => { setConfirming(false); }, 5000);
        return () => { clearTimeout(timer); };
      }, [confirming, busy]);
      React.useEffect(() => { setConfirming(false); setBusy(false); }, [resetKey]);

      if (!allowed || !enabled) return null;

      const run = async () => {
        if (busy) return;
        setBusy(true);
        try { await onExecute(); } finally { setBusy(false); setConfirming(false); }
      };

      if (confirming || busy) {
        return React.createElement(
          'span', { className: 'dsh-sk-confirm', 'data-action-ongoing': '' },
          React.createElement('button', { type: 'button', className: 'dsh-sk-chip dsh-sk-chip--primary', disabled: busy, onClick: run }, busy ? runningLabel : confirmLabel),
          !busy && React.createElement('button', { type: 'button', className: 'dsh-sk-chip', onClick: () => setConfirming(false) }, cancelLabel),
        );
      }

      const btn = React.createElement(
        'button',
        { type: 'button', className: 'dsh-sk-btn', 'aria-label': label, title: Tooltip ? undefined : label, onClick: () => { if (!requireConfirm) void run(); else setConfirming(true); } },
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
        icon: React.createElement(RewindIcon, { size: 16 }),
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
        icon: React.createElement(RecallIcon, { size: 16 }),
        resetKey: `${sessionId}:${messageId}`,
        onExecute: () => performRecall(sessionId, messageId, tr),
      });
    }

    // ---- Polished First-Party Modals ----

    function DeleteModal({ modal, close, performDelete, tr }) {
      const [busy, setBusy] = React.useState(false);
      const [err, setErr] = React.useState(null);
      const title = modal.displayTitle && String(modal.displayTitle).trim() !== '' ? String(modal.displayTitle) : modal.sessionId;

      const confirm = async () => {
        if (busy) return;
        setBusy(true);
        setErr(null);
        const res = await performDelete(modal.sessionId, tr);
        if (res.ok) close();
        else { setErr(friendlyError(res, tr)); setBusy(false); }
      };

      return React.createElement(Modal, {
        open: true,
        tone: 'warning',
        className: 'dsh-sk-modal--md',
        onClose: () => { if (!busy) close(); },
        closeLabel: tr('common.close'),
        title: tr('delete.modal.title'),
        description: tr('delete.modal.desc'),
        footer: React.createElement(
          React.Fragment, null,
          React.createElement(Button, { variant: 'outline', disabled: busy, onClick: close, children: tr('common.cancel') }),
          React.createElement(Button, {
            variant: 'outline', className: 'dsh-sk-danger', disabled: busy,
            onClick: () => { void confirm(); },
            children: busy ? tr('delete.modal.deleting') : tr('delete.modal.confirm'),
          }),
        ),
        children: React.createElement('div', { className: 'dsh-sk-stack' },
          React.createElement('div', { className: 'dsh-sk-surface dsh-sk-kv' },
            React.createElement('div', { className: 'dsh-sk-k' }, tr('delete.modal.session')),
            React.createElement('div', { className: 'dsh-sk-v', style: { fontFamily: 'inherit', fontSize: '12.5px' } }, title),
            React.createElement('div', { className: 'dsh-sk-k' }, tr('delete.modal.id')),
            React.createElement('div', { className: 'dsh-sk-v' }, modal.sessionId),
          ),
          err ? React.createElement('div', { className: 'dsh-sk-err', role: 'alert' }, tr('common.failed') + err) : null,
        ),
      });
    }

    function ExportModal({ modal, close, showNotice, localeSvc, tr }) {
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
            locale: detectLocaleCode(localeSvc),
          }),
        });
        setBusy(false);
        if (!res.ok) { setErr(friendlyError(res, tr)); return; }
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
        className: 'dsh-sk-modal--md',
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
        children: React.createElement('div', { className: 'dsh-sk-stack' },
          React.createElement('div', { className: 'dsh-sk-field' },
            React.createElement('div', { className: 'dsh-sk-label' }, tr('export.modal.format')),
            React.createElement('div', { className: 'dsh-sk-grid2' },
              React.createElement('button', {
                type: 'button',
                className: `dsh-sk-card-opt${format === 'markdown' ? ' dsh-sk-card-opt--active' : ''}`,
                onClick: () => setFormat('markdown'),
              },
                React.createElement('span', { className: 'dsh-sk-card-opt-title' }, tr('export.modal.mdTitle')),
                React.createElement('span', { className: 'dsh-sk-card-opt-sub' }, tr('export.modal.mdDesc')),
              ),
              React.createElement('button', {
                type: 'button',
                className: `dsh-sk-card-opt${format === 'json' ? ' dsh-sk-card-opt--active' : ''}`,
                onClick: () => setFormat('json'),
              },
                React.createElement('span', { className: 'dsh-sk-card-opt-title' }, tr('export.modal.jsonTitle')),
                React.createElement('span', { className: 'dsh-sk-card-opt-sub' }, tr('export.modal.jsonDesc')),
              ),
            ),
          ),
          format === 'markdown' ? React.createElement('div', { className: 'dsh-sk-surface dsh-sk-stack', style: { gap: '8px' } },
            React.createElement('div', { className: 'dsh-sk-label' }, tr('export.modal.options')),
            React.createElement('label', { className: 'dsh-sk-check' },
              React.createElement('input', { type: 'checkbox', checked: includeReasoning, onChange: (e) => setIncludeReasoning(e.target.checked) }),
              tr('export.modal.includeReasoning'),
            ),
            React.createElement('label', { className: 'dsh-sk-check' },
              React.createElement('input', { type: 'checkbox', checked: includeTools, onChange: (e) => setIncludeTools(e.target.checked) }),
              tr('export.modal.includeTools'),
            ),
          ) : null,
          err ? React.createElement('div', { className: 'dsh-sk-err', role: 'alert' }, tr('common.failed') + err) : null,
        ),
      });
    }

    function ImportModal({ modal, close, performImport, localeSvc, tr }) {
      const [workspaces, setWorkspaces] = React.useState([]);
      const [targetWsId, setTargetWsId] = React.useState(modal.workspaceId || '');
      const [sourceTab, setSourceTab] = React.useState('file');
      const [filename, setFilename] = React.useState('');
      const [content, setContent] = React.useState('');
      const [title, setTitle] = React.useState('');
      const [delivery, setDelivery] = React.useState('draft');
      const [dragging, setDragging] = React.useState(false);
      const [busy, setBusy] = React.useState(false);
      const [err, setErr] = React.useState(null);
      const fileInputRef = React.useRef(null);

      React.useEffect(() => {
        let active = true;
        void apiFetch(API.WORKSPACES, { method: 'GET' }).then((res) => {
          if (!active || !res.ok) return;
          const list = res.value.workspaces || [];
          setWorkspaces(list);
          if (!targetWsId && list.length > 0) setTargetWsId(list[0].id);
        });
        return () => { active = false; };
      }, []);

      const readFileObj = (file) => {
        if (!file) return;
        setFilename(file.name || 'session.json');
        const reader = new FileReader();
        reader.onload = () => { setContent(typeof reader.result === 'string' ? reader.result : ''); setErr(null); };
        reader.readAsText(file);
      };

      const run = async () => {
        if (busy || !content.trim() || !targetWsId) return;
        setBusy(true);
        setErr(null);
        const res = await performImport({
          content,
          filename,
          title,
          targetWorkspaceId: targetWsId,
          delivery,
          locale: detectLocaleCode(localeSvc),
        }, tr);
        setBusy(false);
        if (res.ok) close();
        else setErr(friendlyError(res, tr));
      };

      return React.createElement(Modal, {
        open: true,
        className: 'dsh-sk-modal--md',
        onClose: () => { if (!busy) close(); },
        closeLabel: tr('common.close'),
        title: tr('import.modal.title'),
        footer: React.createElement(
          React.Fragment, null,
          React.createElement(Button, { variant: 'outline', disabled: busy, onClick: close, children: tr('common.cancel') }),
          React.createElement(Button, {
            variant: 'primary',
            disabled: busy || !content.trim() || !targetWsId,
            onClick: () => { void run(); },
            children: busy ? tr('import.modal.importing') : tr('import.modal.confirm'),
          }),
        ),
        children: React.createElement('div', { className: 'dsh-sk-stack' },
          React.createElement('div', { className: 'dsh-sk-seg' },
            React.createElement('button', {
              type: 'button',
              className: `dsh-sk-seg-btn${sourceTab === 'file' ? ' dsh-sk-seg-btn--active' : ''}`,
              onClick: () => setSourceTab('file'),
            }, tr('import.modal.sourceFile')),
            React.createElement('button', {
              type: 'button',
              className: `dsh-sk-seg-btn${sourceTab === 'paste' ? ' dsh-sk-seg-btn--active' : ''}`,
              onClick: () => setSourceTab('paste'),
            }, tr('import.modal.sourcePaste')),
          ),
          sourceTab === 'file'
            ? React.createElement('div', {
              className: `dsh-sk-dropzone${dragging ? ' dsh-sk-dropzone--drag' : ''}`,
              onClick: () => fileInputRef.current?.click(),
              onDragOver: (e) => { e.preventDefault(); setDragging(true); },
              onDragLeave: () => setDragging(false),
              onDrop: (e) => {
                e.preventDefault();
                setDragging(false);
                readFileObj(e.dataTransfer?.files?.[0]);
              },
            },
              React.createElement('input', {
                ref: fileInputRef,
                type: 'file',
                accept: '.json,.md,.markdown,.txt',
                style: { display: 'none' },
                onChange: (e) => readFileObj(e.target.files?.[0]),
              }),
              React.createElement(ImportIcon, { size: 22 }),
              React.createElement('div', { className: 'dsh-sk-dropzone-title' }, filename || tr('import.modal.dropHint')),
              React.createElement('div', { className: 'dsh-sk-muted' },
                filename && content ? `${formatBytes(content.length)}` : tr('import.modal.dropSub'),
              ),
            )
            : React.createElement('textarea', {
              className: 'dsh-sk-textarea',
              style: { minHeight: '110px' },
              placeholder: tr('import.modal.pastePlaceholder'),
              value: content,
              onChange: (e) => setContent(e.target.value),
            }),
          React.createElement('div', { className: 'dsh-sk-field' },
            React.createElement('div', { className: 'dsh-sk-label' }, tr('import.modal.targetWs')),
            React.createElement('select', {
              className: 'dsh-sk-select', value: targetWsId,
              onChange: (e) => setTargetWsId(e.target.value),
            }, workspaces.map((w) => React.createElement('option', { key: w.id, value: w.id }, `${w.title} (${w.path || w.id})`))),
          ),
          React.createElement('div', { className: 'dsh-sk-field' },
            React.createElement('div', { className: 'dsh-sk-label' }, tr('import.modal.titleLabel')),
            React.createElement('input', {
              type: 'text', className: 'dsh-sk-input',
              placeholder: tr('import.modal.titlePlaceholder'),
              value: title,
              onChange: (e) => setTitle(e.target.value),
            }),
          ),
          React.createElement('div', { className: 'dsh-sk-field' },
            React.createElement('div', { className: 'dsh-sk-label' }, tr('import.modal.delivery')),
            React.createElement('div', { className: 'dsh-sk-grid2' },
              React.createElement('button', {
                type: 'button',
                className: `dsh-sk-card-opt${delivery === 'draft' ? ' dsh-sk-card-opt--active' : ''}`,
                onClick: () => setDelivery('draft'),
              },
                React.createElement('span', { className: 'dsh-sk-card-opt-title' }, tr('import.modal.deliveryDraft')),
                React.createElement('span', { className: 'dsh-sk-card-opt-sub' }, tr('import.modal.deliveryDraftSub')),
              ),
              React.createElement('button', {
                type: 'button',
                className: `dsh-sk-card-opt${delivery === 'send' ? ' dsh-sk-card-opt--active' : ''}`,
                onClick: () => setDelivery('send'),
              },
                React.createElement('span', { className: 'dsh-sk-card-opt-title' }, tr('import.modal.deliverySend')),
                React.createElement('span', { className: 'dsh-sk-card-opt-sub' }, tr('import.modal.deliverySendSub')),
              ),
            ),
          ),
          err ? React.createElement('div', { className: 'dsh-sk-err', role: 'alert' }, tr('common.failed') + err) : null,
        ),
      });
    }

    function MoveModal({ modal, close, syncSessionList, showNotice, tr }) {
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
          if (!res.ok) { setErr(friendlyError(res, tr)); return; }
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
        if (!res.ok) { setErr(friendlyError(res, tr)); return; }
        if (typeof syncSessionList === 'function') await syncSessionList();
        showNotice(tr('move.toast.success'), 'info', 2600);
        close();
      };

      return React.createElement(Modal, {
        open: true,
        className: 'dsh-sk-modal--md',
        onClose: () => { if (!busy) close(); },
        closeLabel: tr('common.close'),
        title: tr('move.modal.title'),
        description: tr('move.modal.desc'),
        footer: React.createElement(
          React.Fragment, null,
          React.createElement(Button, { variant: 'outline', disabled: busy, onClick: close, children: tr('common.cancel') }),
          React.createElement(Button, {
            variant: 'primary', disabled: busy || loading || !selected,
            onClick: () => { void confirm(); },
            children: busy ? tr('move.modal.moving') : tr('move.modal.confirm'),
          }),
        ),
        children: React.createElement('div', { className: 'dsh-sk-stack' },
          loading ? React.createElement('div', { className: 'dsh-sk-muted' }, tr('common.loading'))
            : workspaces.length === 0
              ? React.createElement('div', { className: 'dsh-sk-muted' }, tr('move.modal.empty'))
              : React.createElement('div', { className: 'dsh-sk-list' },
                workspaces.map((ws) => React.createElement('div', {
                  key: ws.id,
                  className: `dsh-sk-row${selected === ws.id ? ' dsh-sk-row--selected' : ''}`,
                  onClick: () => setSelected(ws.id),
                },
                  React.createElement('div', { className: 'dsh-sk-row-main' },
                    React.createElement('span', { className: 'dsh-sk-row-title' }, ws.title),
                    React.createElement('span', { className: 'dsh-sk-row-sub' }, ws.path || ws.id),
                  ),
                  React.createElement('span', { className: 'dsh-sk-badge' }, fmt(tr('move.modal.sessions'), { count: ws.sessionCount })),
                )),
              ),
          err ? React.createElement('div', { className: 'dsh-sk-err', role: 'alert' }, tr('common.failed') + err) : null,
        ),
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
          if (!res.ok) setErr(friendlyError(res, tr));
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
        [tr('info.field.created'), formatTime(info.createdAt)],
        [tr('info.field.updated'), formatTime(info.updatedAt)],
        ...(info.logPath ? [[tr('info.field.logPath'), info.logPath]] : []),
      ] : [];

      return React.createElement(Modal, {
        open: true,
        className: 'dsh-sk-modal--md',
        onClose: close,
        closeLabel: tr('common.close'),
        title: tr('info.modal.title'),
        footer: React.createElement(
          React.Fragment, null,
          info ? React.createElement(Button, {
            variant: 'outline',
            onClick: async () => { await copyText(info.sessionId); showNotice(tr('common.copied'), 'info', 2000); },
            children: tr('info.copyId'),
          }) : null,
          info?.logPath ? React.createElement(Button, {
            variant: 'outline',
            onClick: async () => { await copyText(info.logPath); showNotice(tr('common.copied'), 'info', 2000); },
            children: tr('info.copyPath'),
          }) : null,
          React.createElement(Button, { variant: 'primary', onClick: close, children: tr('common.close') }),
        ),
        children: err
          ? React.createElement('div', { className: 'dsh-sk-err', role: 'alert' }, tr('common.failed') + err)
          : !info
            ? React.createElement('div', { className: 'dsh-sk-muted' }, tr('common.loading'))
            : React.createElement('div', { className: 'dsh-sk-stack' },
              React.createElement('div', { className: 'dsh-sk-stats' },
                [
                  [info.turnCount, tr('info.stat.turns')],
                  [info.userMessageCount + info.assistantMessageCount, tr('info.stat.messages')],
                  [info.toolCallCount, tr('info.stat.tools')],
                  [formatBytes(info.sizeBytes), tr('info.stat.size')],
                ].map(([val, lbl], i) => React.createElement('div', { key: i, className: 'dsh-sk-stat' },
                  React.createElement('div', { className: 'dsh-sk-stat-val' }, String(val)),
                  React.createElement('div', { className: 'dsh-sk-stat-lbl' }, lbl),
                )),
              ),
              React.createElement('div', { className: 'dsh-sk-surface dsh-sk-kv' },
                rows.flatMap(([k, v], idx) => [
                  React.createElement('div', { key: `k${idx}`, className: 'dsh-sk-k' }, k),
                  React.createElement('div', { key: `v${idx}`, className: 'dsh-sk-v' }, v),
                ]),
              ),
            ),
      });
    }

    function CleanupModal({ close, openSession, syncSessionList, showNotice, tr }) {
      const [data, setData] = React.useState(null);
      const [tab, setTab] = React.useState('archived');
      const [query, setQuery] = React.useState('');
      const [ageDays, setAgeDays] = React.useState(0);
      const [selected, setSelected] = React.useState(() => new Set());
      const [busyMode, setBusyMode] = React.useState(null); // 'restore' | 'purge' | null
      const [err, setErr] = React.useState(null);
      const busy = busyMode !== null;

      const load = () => {
        setErr(null);
        void apiFetch(API.CLEANUP_CANDIDATES, { method: 'GET' }).then((res) => {
          if (!res.ok) setErr(friendlyError(res, tr));
          else { setData(res.value); setSelected(new Set()); }
        });
      };
      React.useEffect(() => { load(); }, []);

      const rawList = data ? (tab === 'archived' ? data.archived : data.blank) : [];
      const cutoff = ageDays > 0 ? Date.now() - ageDays * 86400_000 : 0;
      const needle = query.trim().toLowerCase();
      const visible = rawList.filter((item) => {
        if (ageDays > 0 && (item.updatedAt || item.createdAt || 0) > cutoff) return false;
        if (needle) {
          const hay = `${item.title || ''} ${item.workspaceTitle || ''} ${item.cwd || ''} ${item.sessionId || ''}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      });
      const selectedItems = visible.filter((item) => selected.has(item.sessionId));
      const totalBytes = selectedItems.reduce((sum, x) => sum + (x.sizeBytes || 0), 0);

      const toggleOne = (id) => {
        const next = new Set(selected);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        setSelected(next);
      };

      const toggleAll = () => {
        if (selectedItems.length === visible.length) setSelected(new Set());
        else setSelected(new Set(visible.map((x) => x.sessionId)));
      };

      const runRestore = async () => {
        if (busy || selectedItems.length === 0) return;
        setBusyMode('restore');
        setErr(null);
        const res = await apiFetch(API.UNARCHIVE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionIds: selectedItems.map((x) => x.sessionId) }),
        });
        setBusyMode(null);
        if (!res.ok) { setErr(friendlyError(res, tr)); return; }
        if (typeof syncSessionList === 'function') await syncSessionList();
        showNotice(fmt(tr('cleanup.toast.restored'), { count: res.value.restoredCount }), 'info', 3000);
        load();
      };

      const runPurge = async () => {
        if (busy || selectedItems.length === 0) return;
        setBusyMode('purge');
        setErr(null);
        const res = await apiFetch(API.PURGE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionIds: selectedItems.map((x) => x.sessionId) }),
        });
        setBusyMode(null);
        if (!res.ok) { setErr(friendlyError(res, tr)); return; }
        if (typeof syncSessionList === 'function') await syncSessionList(res.value.deleted || []);
        showNotice(fmt(tr('cleanup.toast.done'), { count: res.value.deletedCount }), 'info', 3000);
        load();
      };

      return React.createElement(Modal, {
        open: true,
        className: 'dsh-sk-modal--lg',
        onClose: () => { if (!busy) close(); },
        closeLabel: tr('common.close'),
        title: tr('cleanup.modal.title'),
        footer: React.createElement(
          React.Fragment, null,
          React.createElement(Button, { variant: 'outline', disabled: busy, onClick: close, children: tr('common.close') }),
          tab === 'archived' ? React.createElement(Button, {
            variant: 'primary',
            disabled: busy || selectedItems.length === 0,
            onClick: () => { void runRestore(); },
            children: busyMode === 'restore' ? tr('cleanup.restoring') : tr('cleanup.restore'),
          }) : null,
          React.createElement(Button, {
            variant: 'outline', className: 'dsh-sk-danger',
            disabled: busy || selectedItems.length === 0,
            onClick: () => { void runPurge(); },
            children: busyMode === 'purge' ? tr('cleanup.running') : tr('cleanup.confirm'),
          }),
        ),
        children: React.createElement('div', { className: 'dsh-sk-stack' },
          React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' } },
            React.createElement('div', { className: 'dsh-sk-seg' },
              React.createElement('button', {
                type: 'button',
                className: `dsh-sk-seg-btn${tab === 'archived' ? ' dsh-sk-seg-btn--active' : ''}`,
                onClick: () => { setTab('archived'); setSelected(new Set()); },
              }, `${tr('cleanup.tab.archived')} (${data ? data.archived.length : '-'})`),
              React.createElement('button', {
                type: 'button',
                className: `dsh-sk-seg-btn${tab === 'blank' ? ' dsh-sk-seg-btn--active' : ''}`,
                onClick: () => { setTab('blank'); setSelected(new Set()); },
              }, `${tr('cleanup.tab.blank')} (${data ? data.blank.length : '-'})`),
            ),
            React.createElement('div', { className: 'dsh-sk-seg' },
              [[0, 'cleanup.filter.all'], [7, 'cleanup.filter.7d'], [30, 'cleanup.filter.30d']].map(([days, key]) =>
                React.createElement('button', {
                  key: days, type: 'button',
                  className: `dsh-sk-seg-btn${ageDays === days ? ' dsh-sk-seg-btn--active' : ''}`,
                  onClick: () => setAgeDays(days),
                }, tr(key)),
              ),
            ),
          ),
          React.createElement('input', {
            className: 'dsh-sk-input',
            placeholder: tr('cleanup.search'),
            value: query,
            onChange: (e) => setQuery(e.target.value),
          }),
          !data && !err
            ? React.createElement('div', { className: 'dsh-sk-muted' }, tr('common.loading'))
            : visible.length === 0
              ? React.createElement('div', { className: 'dsh-sk-surface dsh-sk-muted', style: { textAlign: 'center', padding: '20px' } }, tr('cleanup.empty'))
              : React.createElement('div', { className: 'dsh-sk-stack', style: { gap: '8px' } },
                React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                  React.createElement('label', { className: 'dsh-sk-check' },
                    React.createElement('input', { type: 'checkbox', checked: visible.length > 0 && selectedItems.length === visible.length, onChange: toggleAll }),
                    tr('cleanup.selectAll'),
                  ),
                  React.createElement('span', { className: 'dsh-sk-muted' }, fmt(tr('cleanup.summary'), { count: selectedItems.length, size: formatBytes(totalBytes) })),
                ),
                React.createElement('div', { className: 'dsh-sk-list', style: { maxHeight: '260px' } },
                  visible.map((item) => {
                    const isSel = selected.has(item.sessionId);
                    return React.createElement('label', { key: item.sessionId, className: `dsh-sk-row${isSel ? ' dsh-sk-row--selected' : ''}` },
                      React.createElement('input', { type: 'checkbox', checked: isSel, onChange: () => toggleOne(item.sessionId) }),
                      React.createElement('div', { className: 'dsh-sk-row-main' },
                        React.createElement('span', { className: 'dsh-sk-row-title' }, item.title),
                        React.createElement('span', { className: 'dsh-sk-row-sub' }, `${item.workspaceTitle || '-'} · ${formatTime(item.updatedAt)}`),
                      ),
                      React.createElement('span', { className: 'dsh-sk-badge' }, formatBytes(item.sizeBytes)),
                      typeof openSession === 'function' ? React.createElement('button', {
                        type: 'button',
                        className: 'dsh-sk-row-btn',
                        onClick: (e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          openSession(item.sessionId);
                          close();
                        },
                      }, tr('cleanup.open')) : null,
                    );
                  }),
                ),
              ),
          err ? React.createElement('div', { className: 'dsh-sk-err', role: 'alert' }, tr('common.failed') + err) : null,
        ),
      });
    }

    function MergeModal({ modal, close, performMerge, localeSvc, tr }) {
      const [data, setData] = React.useState(null);
      const [query, setQuery] = React.useState('');
      const [showArchived, setShowArchived] = React.useState(false);
      const [selectedIds, setSelectedIds] = React.useState(() => (modal.sessionId ? [modal.sessionId] : []));
      const [targetWsId, setTargetWsId] = React.useState(modal.workspaceId || '');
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
          if (!res.ok) { setErr(friendlyError(res, tr)); return; }
          setData(res.value);
          if (!targetWsId) {
            const initSess = (res.value.sessions || []).find((s) => s.sessionId === modal.sessionId);
            if (initSess?.workspaceId) setTargetWsId(initSess.workspaceId);
            else if ((res.value.workspaces || []).length > 0) setTargetWsId(res.value.workspaces[0].id);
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
      const isCrossWs = distinctCwds.size > 1 || (targetWs?.path && [...distinctCwds].some((c) => c !== targetWs.path));

      const toggleId = (id) => {
        if (selectedSet.has(id)) setSelectedIds(selectedIds.filter((x) => x !== id));
        else setSelectedIds([...selectedIds, id]);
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
          locale: detectLocaleCode(localeSvc),
        }, tr);
        setBusy(false);
        if (res.ok) close();
        else setErr(friendlyError(res, tr));
      };

      return React.createElement(Modal, {
        open: true,
        className: 'dsh-sk-modal--lg',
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
          ? React.createElement('div', { className: 'dsh-sk-muted' }, tr('common.loading'))
          : React.createElement('div', { className: 'dsh-sk-stack' },
            React.createElement('div', { className: 'dsh-sk-field' },
              React.createElement('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
                React.createElement('input', {
                  type: 'text', className: 'dsh-sk-input', style: { flex: 1 },
                  placeholder: tr('merge.modal.search'), value: query,
                  onChange: (e) => setQuery(e.target.value),
                }),
                React.createElement('label', { className: 'dsh-sk-check', style: { flex: 'none' } },
                  React.createElement('input', { type: 'checkbox', checked: showArchived, onChange: (e) => setShowArchived(e.target.checked) }),
                  tr('merge.modal.includeArchived'),
                ),
              ),
              React.createElement('div', { className: 'dsh-sk-muted' }, fmt(tr('merge.modal.selectedCount'), { count: selectedIds.length })),
              React.createElement('div', { className: 'dsh-sk-list', style: { maxHeight: '168px' } },
                filtered.map((s) => {
                  const idx = selectedIds.indexOf(s.sessionId);
                  return React.createElement('div', {
                    key: s.sessionId,
                    className: `dsh-sk-row${idx !== -1 ? ' dsh-sk-row--selected' : ''}`,
                    onClick: () => toggleId(s.sessionId),
                  },
                    idx !== -1
                      ? React.createElement('span', { className: 'dsh-sk-num' }, String(idx + 1))
                      : React.createElement('input', { type: 'checkbox', checked: false, readOnly: true, style: { pointerEvents: 'none' } }),
                    React.createElement('div', { className: 'dsh-sk-row-main' },
                      React.createElement('span', { className: 'dsh-sk-row-title' }, s.title),
                      React.createElement('span', { className: 'dsh-sk-row-sub' }, `${s.workspaceTitle || '-'} · ${s.cwd || s.sessionId}`),
                    ),
                    s.archived ? React.createElement('span', { className: 'dsh-sk-badge' }, tr('merge.badge.archived')) : null,
                  );
                }),
              ),
            ),
            React.createElement('div', { className: 'dsh-sk-field' },
              React.createElement('div', { className: 'dsh-sk-label' }, tr('merge.modal.targetWs')),
              React.createElement('select', {
                className: 'dsh-sk-select', value: targetWsId,
                onChange: (e) => setTargetWsId(e.target.value),
              }, workspaces.map((w) => React.createElement('option', { key: w.id, value: w.id }, `${w.title} (${w.path || w.id})`))),
              isCrossWs ? React.createElement('div', { className: 'dsh-sk-warn' },
                fmt(tr('merge.modal.crossWsWarn'), { count: Math.max(distinctCwds.size, 2) }),
              ) : null,
            ),
            React.createElement('div', { className: 'dsh-sk-grid2' },
              React.createElement('button', {
                type: 'button',
                className: `dsh-sk-card-opt${mode === 'compact' ? ' dsh-sk-card-opt--active' : ''}`,
                onClick: () => setMode('compact'),
              },
                React.createElement('span', { className: 'dsh-sk-card-opt-title' }, tr('merge.modal.modeCompact')),
                React.createElement('span', { className: 'dsh-sk-card-opt-sub' }, tr('merge.modal.modeCompactSub')),
              ),
              React.createElement('button', {
                type: 'button',
                className: `dsh-sk-card-opt${mode === 'detailed' ? ' dsh-sk-card-opt--active' : ''}`,
                onClick: () => setMode('detailed'),
              },
                React.createElement('span', { className: 'dsh-sk-card-opt-title' }, tr('merge.modal.modeDetailed')),
                React.createElement('span', { className: 'dsh-sk-card-opt-sub' }, tr('merge.modal.modeDetailedSub')),
              ),
            ),
            React.createElement('div', { style: { display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' } },
              React.createElement('div', { className: 'dsh-sk-field', style: { flex: 1, minWidth: '180px' } },
                React.createElement('div', { className: 'dsh-sk-label' }, tr('merge.modal.titleLabel')),
                React.createElement('input', {
                  type: 'text', className: 'dsh-sk-input',
                  placeholder: tr('merge.modal.titlePlaceholder'), value: title,
                  onChange: (e) => setTitle(e.target.value),
                }),
              ),
              React.createElement('div', { className: 'dsh-sk-field' },
                React.createElement('div', { className: 'dsh-sk-label' }, tr('merge.modal.delivery')),
                React.createElement('div', { className: 'dsh-sk-seg' },
                  React.createElement('button', {
                    type: 'button',
                    className: `dsh-sk-seg-btn${delivery === 'draft' ? ' dsh-sk-seg-btn--active' : ''}`,
                    onClick: () => setDelivery('draft'),
                  }, tr('merge.modal.deliveryDraft')),
                  React.createElement('button', {
                    type: 'button',
                    className: `dsh-sk-seg-btn${delivery === 'send' ? ' dsh-sk-seg-btn--active' : ''}`,
                    onClick: () => setDelivery('send'),
                  }, tr('merge.modal.deliverySend')),
                ),
              ),
            ),
            React.createElement('div', { className: 'dsh-sk-field' },
              React.createElement('div', { className: 'dsh-sk-label' }, tr('merge.modal.instructionLabel')),
              React.createElement('textarea', {
                className: 'dsh-sk-textarea', style: { minHeight: '58px' },
                placeholder: tr('merge.modal.instructionPlaceholder'), value: instruction,
                onChange: (e) => setInstruction(e.target.value),
              }),
            ),
            err ? React.createElement('div', { className: 'dsh-sk-err', role: 'alert' }, tr('common.failed') + err) : null,
          ),
      });
    }

    function ToolkitModalHost({ useModal, dismissModal, openSession, syncSessionList, performDelete, performMerge, performImport, showNotice, localeSvc, t }) {
      const modal = useModal((v) => v);
      React.useEffect(() => { ensureStyle(); }, []);
      if (!modal || !Modal || !Button) return null;
      const tr = typeof t === 'function' ? t : fallbackTranslate;

      switch (modal.kind) {
        case 'delete':
          return React.createElement(DeleteModal, { modal, close: dismissModal, performDelete, tr });
        case 'export':
          return React.createElement(ExportModal, { modal, close: dismissModal, showNotice, localeSvc, tr });
        case 'import':
          return React.createElement(ImportModal, { modal, close: dismissModal, performImport, localeSvc, tr });
        case 'move':
          return React.createElement(MoveModal, { modal, close: dismissModal, syncSessionList, showNotice, tr });
        case 'info':
          return React.createElement(InfoModal, { modal, close: dismissModal, showNotice, tr });
        case 'cleanup':
          return React.createElement(CleanupModal, { close: dismissModal, openSession, syncSessionList, showNotice, tr });
        case 'merge':
          return React.createElement(MergeModal, { modal, close: dismissModal, performMerge, localeSvc, tr });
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
        const bindTranslate = () => (locale && typeof locale.bind === 'function' ? locale.bind(NS) : fallbackTranslate);

        const configStore = createSnapshotStore({
          features: {
            rewindHere: true,
            recallPrompt: true,
            deleteSession: true,
            purgeArchived: true,
            exportSession: true,
            importSession: true,
            moveSession: true,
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
          noticeTimer = setTimeout(() => { noticeTimer = null; noticeStore.set(null); }, durationMs);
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

        const getService = (key) => (typeof ctx.get === 'function' ? ctx.get(key) : ctx[key]);

        /**
         * Immediately synchronize the sidebar & workspace lists without requiring a DSH restart.
         * Optimistically removes deleted IDs first, then triggers DSH's official `sessions.refresh()`.
         */
        const syncSessionList = async (removedIds = []) => {
          const sessions = getService('sessions');
          if (sessions && Array.isArray(removedIds) && typeof sessions.handleSessionRemoved === 'function') {
            for (const id of removedIds) {
              try { sessions.handleSessionRemoved(id); } catch { /* ignore */ }
            }
          }
          if (sessions && typeof sessions.refresh === 'function') {
            await sessions.refresh().catch(() => {});
          }
          const workspaces = getService('workspaces');
          if (workspaces && typeof workspaces.refresh === 'function') {
            await workspaces.refresh().catch(() => {});
          }
        };

        const prefillSessionDraft = (sessionId, promptText) => {
          if (!sessionId || !promptText) return false;
          const sessions = getService('sessions');
          const conversation = getService('conversation');
          if (!sessions || typeof sessions.binding !== 'function' || !conversation?.input?.requestDraftInitialization) return false;
          const binding = sessions.binding(sessionId);
          if (!binding) return false;
          try {
            return conversation.input.requestDraftInitialization(binding, {
              prompt: promptText,
              whenDraftExists: 'replace',
            }) !== 'blocked';
          } catch {
            return false;
          }
        };

        const disposeSupersededSession = async (prevId, newId, action) => {
          if (!prevId || prevId === newId) return 'kept';
          const uiWorkspace = getService('uiWorkspace');
          if (action === 'archive' && uiWorkspace && typeof uiWorkspace.archiveSession === 'function') {
            try { await uiWorkspace.archiveSession(prevId, { stopActivity: true }); return 'archived'; } catch { return 'kept'; }
          }
          if (action === 'delete') {
            const del = await apiFetch(API.DELETE, {
              method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: prevId }),
            });
            if (del.ok) {
              await syncSessionList([prevId, ...(del.value?.cascadedSubagentIds || [])]);
              return 'deleted';
            }
            return 'kept';
          }
          return 'kept';
        };

        const performDelete = async (sessionId, tr) => {
          try {
            const res = await apiFetch(API.DELETE, {
              method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId }),
            });
            if (!res.ok) return { ok: false, message: friendlyError(res, tr) };
            await syncSessionList([sessionId, ...(res.value?.cascadedSubagentIds || [])]);
            showNotice(tr('delete.toast.success'), 'info', 2600);
            return { ok: true };
          } catch (error) {
            return { ok: false, message: friendlyError({ code: 'session-kit/internal', message: error?.message }, tr) };
          }
        };

        const performRewind = async (sessionId, messageId, tr) => {
          try {
            const res = await apiFetch(API.REWIND, {
              method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId, messageId }),
            });
            if (!res.ok) { showNotice(`${tr('rewind.toast.failed')}${friendlyError(res, tr)}`, 'error', 4500); return; }
            const result = res.value;
            if (result.alreadyAtBoundary) { showNotice(tr('rewind.toast.alreadyLatest'), 'info', 2600); return; }
            const uiWorkspace = getService('uiWorkspace');
            if (uiWorkspace && typeof uiWorkspace.openSession === 'function') uiWorkspace.openSession(result.sessionId);
            const outcome = await disposeSupersededSession(result.previousSessionId, result.sessionId, result.originalAction);
            void syncSessionList();
            showNotice(tr(`rewind.toast.${outcome}`), 'info', 3200);
          } catch (error) {
            showNotice(`${tr('rewind.toast.failed')}${friendlyError({ code: 'session-kit/internal', message: error?.message }, tr)}`, 'error', 4500);
          }
        };

        const performRecall = async (sessionId, messageId, tr) => {
          try {
            const res = await apiFetch(API.RECALL, {
              method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId, messageId }),
            });
            if (!res.ok) { showNotice(`${tr('recall.toast.failed')}${friendlyError(res, tr)}`, 'error', 4500); return; }
            const result = res.value;
            const uiWorkspace = getService('uiWorkspace');
            let filled = false;
            if (result.sessionId && uiWorkspace && typeof uiWorkspace.openSession === 'function') {
              uiWorkspace.openSession(result.sessionId);
              filled = prefillSessionDraft(result.sessionId, result.promptText);
              if (!filled && result.promptText) {
                // Retry once after session view mounts its retained binding.
                await new Promise((resolve) => setTimeout(resolve, 120));
                filled = prefillSessionDraft(result.sessionId, result.promptText);
              }
            } else if (result.isFirstTurn && uiWorkspace && typeof uiWorkspace.startSession === 'function') {
              uiWorkspace.startSession(result.workspaceId || undefined, { prompt: result.promptText, whenDraftExists: 'replace' });
              filled = true;
            }
            await disposeSupersededSession(result.previousSessionId, result.sessionId, result.originalAction);
            void syncSessionList();
            if (!filled && result.promptText) {
              await copyText(result.promptText);
              showNotice(tr('recall.toast.copiedFallback'), 'info', 3500);
            } else {
              showNotice(tr('recall.toast.done'), 'info', 3000);
            }
          } catch (error) {
            showNotice(`${tr('recall.toast.failed')}${friendlyError({ code: 'session-kit/internal', message: error?.message }, tr)}`, 'error', 4500);
          }
        };

        const openCreatedWithDraft = async (result, tr, draftToastKey, sentToastKey) => {
          void syncSessionList();
          const uiWorkspace = getService('uiWorkspace');
          if (uiWorkspace && typeof uiWorkspace.openSession === 'function') {
            uiWorkspace.openSession(result.sessionId);
          }
          if (result.delivery === 'draft' && result.draftPrompt) {
            const filled = prefillSessionDraft(result.sessionId, result.draftPrompt);
            if (!filled) await copyText(result.draftPrompt);
            showNotice(tr(draftToastKey), 'info', 3600);
          } else {
            showNotice(tr(sentToastKey), 'info', 3200);
          }
        };

        const performMerge = async (payload, tr) => {
          try {
            const res = await apiFetch(API.MERGE, {
              method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
            });
            if (!res.ok) return { ok: false, message: friendlyError(res, tr) };
            await openCreatedWithDraft(res.value, tr, 'merge.toast.draft', 'merge.toast.sent');
            return { ok: true };
          } catch (error) {
            return { ok: false, message: friendlyError({ code: 'session-kit/internal', message: error?.message }, tr) };
          }
        };

        const performImport = async (payload, tr) => {
          try {
            const res = await apiFetch(API.IMPORT, {
              method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
            });
            if (!res.ok) return { ok: false, message: friendlyError(res, tr) };
            await openCreatedWithDraft(res.value, tr, 'import.toast.draft', 'import.toast.sent');
            return { ok: true };
          } catch (error) {
            return { ok: false, message: friendlyError({ code: 'session-kit/internal', message: error?.message }, tr) };
          }
        };

        const localeOpt = locale ? NS : undefined;

        // 1. Register crisp icons for native DSH context menus.
        slots.inject('contextMenu.icon', function* () {
          const iconMap = {
            'session-kit.root': IconLayersOutlineRegular || MoveIcon,
            'session-kit.merge': IconBranchOutlineRegular || MoveIcon,
            'session-kit.move': MoveIcon,
            'session-kit.export': IconDeliverDocRegular || ExportIcon,
            'session-kit.import': ImportIcon,
            'session-kit.info': InfoIcon,
            'session-kit.cleanup': CleanupIcon,
            'session-kit.delete': IconTrashOutlineRegular || CleanupIcon,
          };
          for (const [key, Icon] of Object.entries(iconMap)) {
            yield slots.register({ name: 'contextMenu.icon', key }, Icon);
          }
        });

        // 2. Register clean, non-redundant native context menus on `session` & `workspace`.
        const mountContextMenus = (scope) => {
          const contextMenus = typeof scope.get === 'function' ? scope.get('contextMenus') : scope.contextMenus;
          if (!contextMenus || typeof contextMenus.register !== 'function') return;

          const observeSources = () => (locale ? [configStore, locale] : [configStore]);

          // Session submenu: clean cascading group (zero clutter, zero duplicate with native Fork/Copy ID).
          scope.effect(() => contextMenus.register({
            id: 'session-kit.session.tools',
            target: 'session',
            order: 520,
            observe: observeSources,
            resolve: ({ sessionId, displayTitle }) => {
              const f = configStore.getSnapshot()?.features || {};
              const tr = bindTranslate();
              const children = [];

              if (f.mergeSessions !== false) {
                children.push({
                  id: 'merge', label: tr('menu.merge'), icon: { key: 'session-kit.merge' },
                  run: () => { modalStore.set({ kind: 'merge', sessionId, displayTitle }); },
                });
              }
              if (f.moveSession !== false) {
                children.push({
                  id: 'move', label: tr('menu.move'), icon: { key: 'session-kit.move' },
                  run: () => { modalStore.set({ kind: 'move', sessionId, displayTitle }); },
                });
              }
              if (f.exportSession !== false) {
                children.push({
                  id: 'export', label: tr('menu.export'), icon: { key: 'session-kit.export' },
                  separatorBefore: children.length > 0,
                  run: () => { modalStore.set({ kind: 'export', sessionId, displayTitle }); },
                });
              }
              if (f.importSession !== false) {
                children.push({
                  id: 'import', label: tr('menu.import'), icon: { key: 'session-kit.import' },
                  separatorBefore: f.exportSession === false && children.length > 0,
                  run: () => { modalStore.set({ kind: 'import' }); },
                });
              }
              if (f.sessionInfo !== false) {
                children.push({
                  id: 'info', label: tr('menu.info'), icon: { key: 'session-kit.info' },
                  separatorBefore: children.length > 0,
                  run: () => { modalStore.set({ kind: 'info', sessionId, displayTitle }); },
                });
              }
              if (f.purgeArchived !== false) {
                children.push({
                  id: 'cleanup', label: tr('menu.cleanup'), icon: { key: 'session-kit.cleanup' },
                  separatorBefore: f.sessionInfo === false && children.length > 0,
                  run: () => { modalStore.set({ kind: 'cleanup' }); },
                });
              }
              if (f.deleteSession !== false) {
                children.push({
                  id: 'delete', label: tr('menu.delete'), icon: { key: 'session-kit.delete' },
                  danger: true,
                  separatorBefore: children.length > 0,
                  run: () => { modalStore.set({ kind: 'delete', sessionId, displayTitle }); },
                });
              }

              if (children.length === 0) return [];
              return [{
                id: 'session-kit-tools',
                label: tr('menu.root'),
                icon: { key: 'session-kit.root' },
                separatorBefore: true,
                children,
              }];
            },
          }), 'dsh-session-kit: session tools submenu');

          // Workspace submenu: import, merge into workspace, cleanup.
          scope.effect(() => contextMenus.register({
            id: 'session-kit.workspace.tools',
            target: 'workspace',
            order: 260,
            observe: observeSources,
            resolve: ({ workspaceId }) => {
              const f = configStore.getSnapshot()?.features || {};
              const tr = bindTranslate();
              const children = [];
              if (f.importSession !== false) {
                children.push({
                  id: 'ws-import', label: tr('menu.importHere'), icon: { key: 'session-kit.import' },
                  run: () => { modalStore.set({ kind: 'import', workspaceId }); },
                });
              }
              if (f.mergeSessions !== false) {
                children.push({
                  id: 'ws-merge', label: tr('menu.mergeHere'), icon: { key: 'session-kit.merge' },
                  run: () => { modalStore.set({ kind: 'merge', workspaceId }); },
                });
              }
              if (f.purgeArchived !== false) {
                children.push({
                  id: 'ws-cleanup', label: tr('menu.cleanup'), icon: { key: 'session-kit.cleanup' },
                  separatorBefore: children.length > 0,
                  run: () => { modalStore.set({ kind: 'cleanup' }); },
                });
              }
              if (children.length === 0) return [];
              return [{
                id: 'workspace-session-kit',
                label: tr('menu.root'),
                icon: { key: 'session-kit.root' },
                separatorBefore: true,
                children,
              }];
            },
          }), 'dsh-session-kit: workspace tools submenu');
        };

        if (typeof ctx.inject === 'function') {
          ctx.inject(['contextMenus'], mountContextMenus);
        } else if (getService('contextMenus')) {
          mountContextMenus(ctx);
        }

        // 3. Message action-bar controls (assistant reply rewind + user prompt recall).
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

        // 4. Shared modal & toast overlay hosts.
        slots.inject('shell.overlay', function* () {
          yield slots.register({
            name: 'shell.overlay',
            id: 'dsh-session-kit-modal',
            locale: localeOpt,
            inject: () => ({
              hooks: { modal: modalStore },
              dismissModal: () => { modalStore.set(null); },
              openSession: (sessionId) => {
                const uiWorkspace = getService('uiWorkspace');
                if (uiWorkspace && typeof uiWorkspace.openSession === 'function') {
                  uiWorkspace.openSession(sessionId);
                }
              },
              syncSessionList,
              performDelete,
              performMerge,
              performImport,
              showNotice,
              localeSvc: locale,
            }),
          }, ToolkitModalHost);

          yield slots.register({
            name: 'shell.overlay',
            id: 'dsh-session-kit-toast',
            inject: () => ({ hooks: { notice: noticeStore } }),
          }, ToastOverlay);
        });

        if (typeof console !== 'undefined') console.info('[dsh-session-kit] client half active (v0.3.5)');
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
