/**
 * dsh-session-kit — Browser half for DeepSeek Harness Web / Desktop UI.
 *
 * Bilingual (ZH / EN) session management toolkit following DSH's `ctx.locale`:
 * 1. `conversation.chat.assistant-actions` (`rewind-here`):
 *    In-place rewind button right beside "Branch into a new conversation".
 * 2. `sidebar.workspaces.session.menu.item` (`delete-session`, order 410) +
 *    `shell.overlay` confirmation Modal:
 *    Permanent session deletion with bilingual confirmation dialog.
 * 3. `shell.overlay` toast channel shared by all toolkit actions.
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
    } = primitives;
    const { createSnapshotStore } = require('@deepseek-ai/dsh-client-store');

    const CONFIG_URL = 'api/dsh-session-kit/config';
    const REWIND_URL = 'api/dsh-session-kit/rewind';
    const DELETE_URL = 'api/dsh-session-kit/delete';
    const STYLE_ID = 'dsh-session-kit-style';
    const NS = 'dsh-session-kit';

    const zh = {
      'rewind.label': '回退到此上下文',
      'rewind.confirm': '确认回退',
      'rewind.cancel': '取消',
      'rewind.running': '正在回退…',
      'rewind.toast.archived': '已回退到此回复上下文（原会话已自动归档）',
      'rewind.toast.deleted': '已回退到此回复上下文（原会话已永久删除）',
      'rewind.toast.kept': '已回退到此回复上下文',
      'rewind.toast.alreadyLatest': '当前已处于此回复上下文，无需回退',
      'rewind.toast.failed': '回退失败：',

      'delete.menu': '删除会话',
      'delete.modal.title': '删除会话',
      'delete.modal.close': '关闭',
      'delete.modal.desc': '将永久删除该会话及其全部本地数据（会话日志、投影缓存与工作区记账），此操作不可恢复。',
      'delete.modal.session': '会话：',
      'delete.modal.id': '会话 ID：',
      'delete.modal.cancel': '取消',
      'delete.modal.confirm': '确定删除',
      'delete.modal.deleting': '删除中…',
      'delete.modal.failed': '删除失败：',
      'delete.toast.success': '会话已永久删除',
    };

    const en = {
      'rewind.label': 'Rewind to this context',
      'rewind.confirm': 'Confirm rewind',
      'rewind.cancel': 'Cancel',
      'rewind.running': 'Rewinding…',
      'rewind.toast.archived': 'Rewound to this reply context (original session archived)',
      'rewind.toast.deleted': 'Rewound to this reply context (original session deleted)',
      'rewind.toast.kept': 'Rewound to this reply context',
      'rewind.toast.alreadyLatest': 'Already at this reply context',
      'rewind.toast.failed': 'Rewind failed: ',

      'delete.menu': 'Delete session',
      'delete.modal.title': 'Delete session',
      'delete.modal.close': 'Close',
      'delete.modal.desc': 'This permanently deletes the session and all local data (session log, projection cache, and workspace entry). This action cannot be undone.',
      'delete.modal.session': 'Session: ',
      'delete.modal.id': 'Session ID: ',
      'delete.modal.cancel': 'Cancel',
      'delete.modal.confirm': 'Delete permanently',
      'delete.modal.deleting': 'Deleting…',
      'delete.modal.failed': 'Delete failed: ',
      'delete.toast.success': 'Session permanently deleted',
    };

    function fallbackTranslate(key) {
      const lang = typeof navigator !== 'undefined' ? (navigator.language || '') : '';
      const dict = lang.toLowerCase().startsWith('zh') ? zh : en;
      return dict[key] || en[key] || key;
    }

    function ensureStyle() {
      if (typeof document === 'undefined') return;
      if (document.getElementById(STYLE_ID)) return;
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = [
        '.dsh-sk-btn {',
        '  display: inline-flex;',
        '  align-items: center;',
        '  justify-content: center;',
        '  width: calc(28px + var(--dsh-content-font-delta, 0px));',
        '  height: calc(28px + var(--dsh-content-font-delta, 0px));',
        '  padding: 6px;',
        '  border: none;',
        '  border-radius: var(--dsw-radius-sm, 6px);',
        '  background: transparent;',
        '  color: var(--dsw-alias-label-tertiary, #6b7280);',
        '  cursor: pointer;',
        '}',
        '@media (hover: hover) {',
        '  .dsh-sk-btn:hover:not(:disabled) {',
        '    background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));',
        '    color: var(--dsw-alias-label-secondary, #374151);',
        '  }',
        '}',
        '.dsh-sk-btn:disabled {',
        '  opacity: 0.45;',
        '  cursor: default;',
        '}',
        '.dsh-sk-btn svg {',
        '  flex: none;',
        '  width: calc(16px + var(--dsh-content-font-delta, 0px));',
        '  height: calc(16px + var(--dsh-content-font-delta, 0px));',
        '}',
        '.dsh-sk-confirm {',
        '  display: inline-flex;',
        '  align-items: center;',
        '  gap: 4px;',
        '  height: calc(26px + var(--dsh-content-font-delta, 0px));',
        '}',
        '.dsh-sk-chip {',
        '  display: inline-flex;',
        '  align-items: center;',
        '  height: 22px;',
        '  padding: 0 8px;',
        '  border-radius: var(--dsw-radius-sm, 6px);',
        '  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.3));',
        '  background: var(--dsw-alias-bg-layer-1, transparent);',
        '  color: var(--dsw-alias-label-secondary, inherit);',
        '  font-size: 12px;',
        '  line-height: 1;',
        '  cursor: pointer;',
        '  white-space: nowrap;',
        '}',
        '.dsh-sk-chip--primary {',
        '  border-color: var(--dsw-alias-state-warn-primary, #d97706);',
        '  color: var(--dsw-alias-state-warn-primary, #d97706);',
        '  font-weight: 500;',
        '}',
        '.dsh-sk-chip--primary:hover:not(:disabled) {',
        '  background: var(--dsw-alias-state-warn-primary, #d97706);',
        '  color: #fff;',
        '}',
        '.dsh-sk-chip:hover:not(:disabled):not(.dsh-sk-chip--primary) {',
        '  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));',
        '}',
        '.dsh-sk-chip:disabled {',
        '  opacity: 0.5;',
        '  cursor: default;',
        '}',
        '.dsh-sk-danger:not(:disabled) {',
        '  color: var(--dsw-alias-state-error-primary, #dc2626);',
        '  border-color: var(--dsw-alias-state-error-primary, #dc2626);',
        '}',
        '.dsh-sk-danger:not(:disabled):hover {',
        '  background: var(--dsw-alias-state-error-primary, #dc2626);',
        '  color: var(--dsw-alias-label-on-primary, #fff);',
        '}',
        '.dsh-sk-meta {',
        '  margin-top: 10px;',
        '  font-size: 12px;',
        '  line-height: 18px;',
        '  color: var(--dsw-alias-label-tertiary, #6b7280);',
        '  word-break: break-all;',
        '}',
        '.dsh-sk-toast {',
        '  position: fixed;',
        '  left: 50%;',
        '  bottom: 24px;',
        '  transform: translateX(-50%);',
        '  z-index: 9999;',
        '  padding: 8px 14px;',
        '  border-radius: 8px;',
        '  font-size: 13px;',
        '  line-height: 1.4;',
        '  color: var(--dsw-alias-label-primary, #111827);',
        '  background: var(--dsw-alias-bg-layer-2, #ffffff);',
        '  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.12));',
        '  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.14);',
        '  pointer-events: none;',
        '  max-width: min(460px, 90vw);',
        '}',
        '.dsh-sk-toast[data-tone="error"] {',
        '  border-color: var(--dsw-alias-state-error-primary, #dc2626);',
        '  color: var(--dsw-alias-state-error-primary, #dc2626);',
        '}',
      ].join('\n');
      document.head.appendChild(style);
    }

    function RewindIcon() {
      return React.createElement(
        'svg',
        { viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        React.createElement('path', {
          d: 'M4.5 5.25H9.25C11.4591 5.25 13.25 7.04086 13.25 9.25C13.25 11.4591 11.4591 13.25 9.25 13.25H5.75',
          stroke: 'currentColor',
          strokeWidth: '1.4',
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
        React.createElement('path', {
          d: 'M6.75 2.75L4 5.25L6.75 7.75',
          stroke: 'currentColor',
          strokeWidth: '1.4',
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      );
    }

    function ToastOverlay({ useNotice }) {
      const notice = useNotice((value) => value);
      React.useEffect(() => { ensureStyle(); }, []);
      if (!notice) return null;
      return React.createElement(
        'div',
        {
          className: 'dsh-sk-toast',
          role: 'status',
          'aria-live': 'polite',
          'data-tone': notice.tone || 'info',
        },
        notice.text,
      );
    }

    function RewindHereAction({
      sessionId,
      messageId,
      useAccess,
      t,
      performRewind,
      useConfig,
    }) {
      const forkAllowed = typeof useAccess === 'function' ? useAccess('session/fork') : true;
      const cfg = useConfig((value) => value);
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
      }, [sessionId, messageId]);

      if (!forkAllowed || !sessionId || !messageId) return null;
      if (cfg && cfg.features && cfg.features.rewindHere === false) return null;

      const translate = typeof t === 'function' ? t : fallbackTranslate;

      const run = async () => {
        if (busy) return;
        setBusy(true);
        try {
          await performRewind(sessionId, messageId, translate);
        } finally {
          setBusy(false);
          setConfirming(false);
        }
      };

      const onInitialClick = () => {
        if (busy) return;
        if (cfg && cfg.rewind && cfg.rewind.requireConfirm === false) {
          void run();
        } else {
          setConfirming(true);
        }
      };

      if (confirming || busy) {
        return React.createElement(
          'span',
          { className: 'dsh-sk-confirm', 'data-action-ongoing': '' },
          React.createElement(
            'button',
            {
              type: 'button',
              className: 'dsh-sk-chip dsh-sk-chip--primary',
              disabled: busy,
              onClick: run,
            },
            busy ? translate('rewind.running') : translate('rewind.confirm'),
          ),
          !busy && React.createElement(
            'button',
            {
              type: 'button',
              className: 'dsh-sk-chip',
              onClick: () => { setConfirming(false); },
            },
            translate('rewind.cancel'),
          ),
        );
      }

      const label = translate('rewind.label');
      const button = React.createElement(
        'button',
        {
          type: 'button',
          className: 'dsh-sk-btn',
          'aria-label': label,
          title: Tooltip ? undefined : label,
          onClick: onInitialClick,
        },
        React.createElement(RewindIcon),
      );

      return Tooltip ? React.createElement(Tooltip, { label, side: 'bottom' }, button) : button;
    }

    function DeleteSessionMenuItem({
      sessionId,
      displayTitle,
      useMenuOpenState,
      useConfig,
      deleteRequest,
      t,
    }) {
      const cfg = useConfig((value) => value);
      const [, setMenuOpen] = typeof useMenuOpenState === 'function' ? useMenuOpenState() : [null, () => {}];

      if (cfg && cfg.features && cfg.features.deleteSession === false) return null;
      if (!MenuItemButton) return null;

      const translate = typeof t === 'function' ? t : fallbackTranslate;

      const onSelect = () => {
        setMenuOpen(false);
        deleteRequest.set({ sessionId, displayTitle: displayTitle ?? null });
      };

      return React.createElement(MenuItemButton, {
        icon: IconTrashOutlineRegular ? React.createElement(IconTrashOutlineRegular, { size: 14 }) : null,
        danger: true,
        onSelect,
        children: translate('delete.menu'),
      });
    }

    function DeleteSessionDialog({
      useDeleteRequest,
      dismissDeleteRequest,
      performDelete,
      t,
    }) {
      const request = useDeleteRequest((value) => value);
      const [deleting, setDeleting] = React.useState(false);
      const [error, setError] = React.useState(null);

      React.useEffect(() => { ensureStyle(); }, []);

      const sessionId = request === null ? null : request.sessionId;
      React.useEffect(() => {
        setDeleting(false);
        setError(null);
      }, [sessionId]);

      if (!request || !Modal || !Button) return null;

      const translate = typeof t === 'function' ? t : fallbackTranslate;
      const title = request.displayTitle && String(request.displayTitle).trim() !== ''
        ? String(request.displayTitle)
        : request.sessionId;

      const close = () => {
        if (deleting) return;
        dismissDeleteRequest();
      };

      const confirm = async () => {
        if (deleting) return;
        setDeleting(true);
        setError(null);
        const result = await performDelete(request.sessionId, translate);
        if (result.ok) {
          dismissDeleteRequest();
        } else {
          setError(result.message);
          setDeleting(false);
        }
      };

      return React.createElement(Modal, {
        open: true,
        onClose: close,
        closeLabel: translate('delete.modal.close'),
        title: translate('delete.modal.title'),
        footer: React.createElement(
          React.Fragment,
          null,
          React.createElement(Button, {
            variant: 'outline',
            disabled: deleting,
            onClick: close,
            children: translate('delete.modal.cancel'),
          }),
          React.createElement(Button, {
            variant: 'outline',
            className: 'dsh-sk-danger',
            disabled: deleting,
            onClick: () => { void confirm(); },
            children: deleting ? translate('delete.modal.deleting') : translate('delete.modal.confirm'),
          }),
        ),
        children: [
          React.createElement('div', { key: 'desc' }, translate('delete.modal.desc')),
          React.createElement('div', { key: 'title', className: 'dsh-sk-meta' }, translate('delete.modal.session') + title),
          React.createElement('div', { key: 'id', className: 'dsh-sk-meta' }, translate('delete.modal.id') + request.sessionId),
          error === null ? null : React.createElement(
            'div',
            {
              key: 'err',
              className: 'dsh-sk-meta',
              style: { color: 'var(--dsw-alias-state-error-primary, #dc2626)' },
              role: 'alert',
            },
            translate('delete.modal.failed') + error,
          ),
        ],
      });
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
          features: { rewindHere: true, deleteSession: true },
          rewind: { requireConfirm: true, preserveTitle: true, originalAction: 'archive' },
        });
        const deleteRequestStore = createSnapshotStore(null);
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
          globalThis.fetch(CONFIG_URL, { method: 'GET', credentials: 'same-origin' })
            .then((res) => (res.ok ? res.json() : null))
            .then((body) => {
              if (body && body.ok && body.value) configStore.set(body.value);
            })
            .catch(() => {});
        }

        const postDelete = async (sessionId) => {
          const response = await globalThis.fetch(DELETE_URL, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId }),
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
        };

        const performDelete = async (sessionId, translate) => {
          try {
            const res = await postDelete(sessionId);
            if (!res.ok) return res;
            showNotice(translate('delete.toast.success'), 'info', 2600);
            return { ok: true };
          } catch (error) {
            return {
              ok: false,
              message: error instanceof Error ? error.message : String(error),
            };
          }
        };

        const performRewind = async (sessionId, messageId, translate) => {
          try {
            const response = await globalThis.fetch(REWIND_URL, {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sessionId, messageId }),
            });

            let payload = null;
            try {
              payload = await response.json();
            } catch {
              payload = null;
            }

            if (!response.ok || !payload || !payload.ok) {
              const reason = payload?.error?.message || `HTTP ${response.status}`;
              showNotice(`${translate('rewind.toast.failed')}${reason}`, 'error', 4500);
              return;
            }

            const result = payload.value;
            if (result.alreadyAtBoundary) {
              showNotice(translate('rewind.toast.alreadyLatest'), 'info', 2600);
              return;
            }

            const uiWorkspace = (ctx.get ? ctx.get('uiWorkspace') : undefined) || ctx.uiWorkspace;
            // Switch active view FIRST so archiving/deleting the superseded
            // session never clears the open chat canvas.
            if (uiWorkspace && typeof uiWorkspace.openSession === 'function') {
              uiWorkspace.openSession(result.sessionId);
            }

            let toastKey = 'rewind.toast.kept';
            const prevId = result.previousSessionId;
            if (prevId && prevId !== result.sessionId) {
              if (result.originalAction === 'archive' && uiWorkspace && typeof uiWorkspace.archiveSession === 'function') {
                try {
                  await uiWorkspace.archiveSession(prevId, { stopActivity: true });
                  toastKey = 'rewind.toast.archived';
                } catch {
                  toastKey = 'rewind.toast.kept';
                }
              } else if (result.originalAction === 'delete') {
                try {
                  const del = await postDelete(prevId);
                  if (del.ok) toastKey = 'rewind.toast.deleted';
                } catch {
                  toastKey = 'rewind.toast.kept';
                }
              }
            }

            showNotice(translate(toastKey), 'info', 3200);
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            showNotice(`${translate('rewind.toast.failed')}${msg}`, 'error', 4500);
          }
        };

        const localeOpt = locale ? NS : undefined;

        slots.inject('conversation.chat.assistant-actions', function* () {
          yield slots.register({
            name: 'conversation.chat.assistant-actions',
            id: 'rewind-here',
            order: 80,
            locale: localeOpt,
            inject: () => ({
              hooks: { config: configStore },
              performRewind,
            }),
          }, RewindHereAction);
        });

        slots.inject('sidebar.workspaces.session.menu.item', function* () {
          yield slots.register({
            name: 'sidebar.workspaces.session.menu.item',
            id: 'delete-session',
            order: 410,
            locale: localeOpt,
            inject: () => ({
              hooks: { config: configStore },
              deleteRequest: deleteRequestStore,
            }),
          }, DeleteSessionMenuItem);
        });

        slots.inject('shell.overlay', function* () {
          yield slots.register({
            name: 'shell.overlay',
            id: 'dsh-session-kit-delete-dialog',
            locale: localeOpt,
            inject: () => ({
              hooks: { deleteRequest: deleteRequestStore },
              dismissDeleteRequest: () => { deleteRequestStore.set(null); },
              performDelete,
            }),
          }, DeleteSessionDialog);

          yield slots.register({
            name: 'shell.overlay',
            id: 'dsh-session-kit-toast',
            inject: () => ({
              hooks: { notice: noticeStore },
            }),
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
