# dsh-session-kit

> 面向 DeepSeek Harness（DSH）的中英文会话管理工具箱插件集（自动跟随 DSH 语言切换中文 / English）。

[English](#english)

---

## 内置功能

### 1. 回退到此上下文（Rewind to this context）
- 在每条已完成 AI 回复下方的操作栏（紧挨「复制」与「在新对话中分支」）新增回退按钮；
- 点击后行内展开 `确认回退 / 取消`（无需弹窗打断，5 秒自动收起）；
- 基于 DSH 官方 `origin: 'rewind'` 契约与 `sessionController.resolveAgent` 激活：
  - 保留截至该条回复的完整对话，清除其后的所有轮次与模型上下文；
  - 界面不显示「继承历史」分支分割线；
  - 保留原会话标题与置顶状态；
  - 原会话默认自动归档（可随时在已归档列表找回），也可在配置中设为 `delete` 直接永久删除或 `keep` 保留；
  - 天然兼容 `dsh-agy-link` 等有状态模型适配器。

### 2. 永久删除会话（Delete session）
- 在左侧栏每个会话的「…」菜单中新增红色 **「删除会话 / Delete session」** 菜单项（位于「归档会话」正下方），带中英文二次确认弹窗；
- 按安全顺序执行完整清理：
  1. 停止运行中的会话活动并等待落盘；
  2. 清除归档与置顶标记；
  3. 从所属工作区摘除会话记账；
  4. 清理投影缓存（`session_projcache`）；
  5. 递归删除磁盘上的会话日志目录（含 `.jsonl.zstd` 与锁文件）；
  6. 广播 `api-session/removed`，界面立即移除该行。

### 3. 安全与国际化
- **中英文全量国际化**：接入 DSH `ctx.locale`，所有菜单、按钮、弹窗、错误提示与插件元数据自动跟随 DSH 语言设置切换中文 / 英文。
- **官方鉴权通道**：所有 API 均注册在 DSH 共享 `/api` 通道（`ctx.connection.fetch`）下，由宿主统一校验 Host/Origin 与登录态，无未鉴权路由。

---

## 安装方式

要求 DeepSeek Harness `>= 0.3.0-rc.1`（已在 `0.3.0-rc.5` 实测）与 Node.js `>= 22`。

- **桌面端（Electron）**：打开 DeepSeek Harness 客户端 -> **插件** -> 安装 `github:carlzhu/dsh-session-kit` 并启用。
- **Web profile（CLI）**：
  ```bash
  dsh plugin --profile web add github:carlzhu/dsh-session-kit
  ```

> **提示**：如果你此前已单独安装过 `dsh-rewind-here` 或 `dsh-delete-sessions`，启用本插件集后请卸载旧插件，避免操作栏或右键菜单中出现重复按钮。

## 配置项

可在 `cordis.patch.yml` 中按需独立开关或调整各模块行为：

```yaml
- id: dsh-session-kit
  name: dsh-session-kit
  config:
    features:
      rewindHere: true          # 是否启用「回退到此上下文」
      deleteSession: true       # 是否启用「永久删除会话」
    rewind:
      requireConfirm: true      # 点击回退是否需要行内二次确认
      preserveTitle: true       # 回退后是否保留原会话标题
      originalAction: archive   # 原会话处理：archive（归档，默认）| delete（永久删除）| keep（保留）
```

## 测试

```bash
npm test
```

---

<a id="english"></a>

## English

**`dsh-session-kit`** is a modular, bilingual (English / Chinese) session management toolkit for DeepSeek Harness (`>= 0.3.0-rc.1`).

### Included Features
1. **Rewind to this context**: Adds an in-place rewind button beside the native *Branch into a new conversation* button on every finalized assistant reply. Uses DSH's official `origin: 'rewind'` fork contract + `sessionController.resolveAgent` activation, preserves title & pin state, switches smoothly in-window, and archives (or optionally deletes/keeps) the superseded session.
2. **Delete session**: Adds a bilingual *Delete session* action to every session's sidebar menu with a confirmation modal. Cleanly stops active work, removes archive/pin state, detaches from workspaces, purges projection cache, deletes the on-disk log directory, and emits `api-session/removed`.

All HTTP endpoints are registered exclusively on DSH's authenticated `/api` channel (`ctx.connection.fetch`), enforcing DSH's Host/Origin trust fence and owner authentication.

### License

MIT
