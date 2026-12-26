# dsh-session-kit

> 面向 DeepSeek Harness（DSH）的全功能中英文会话管理工具箱插件集（自动跟随 DSH 语言切换中文 / English）。

[English](#english)

---

## 菜单结构设计（零重复 · 原生二级菜单）

与 DSH 原生右键菜单（置顶、重命名、标记未读、**Fork 分叉**、**复制 Session ID**、归档）完全互补，**不重复任何原生项**，并通过 DSH 官方 `ctx.contextMenus` 原生二级子菜单保持列表极简清爽：

- **会话右键 / 「…」菜单**（仅新增 1 个统一入口）：
  - `会话工具 ▸`（原生级联二级菜单）：合并会话… / 移动到工作区… / 导出会话… / 导入会话… / 会话详情 / 归档与清理中心… / 分割线 + **删除会话（红色危险项）**
- **工作区右键菜单**：
  - `会话工具 ▸`：导入会话到此工作区… / 合并会话到此工作区… / 归档与清理中心…
- **对话消息操作栏**：
  - AI 回复操作栏：**回退到此上下文**
  - 用户消息操作栏：**撤回并编辑**

---

## 内置功能（9 大模块，全部可独立开关）

| 模块 | 入口位置 | 核心能力 |
| :--- | :--- | :--- |
| **回退到此上下文** (`rewindHere`) | AI 回复操作栏 | 原地回退到任意已完成回复的上下文，不留分支分割线，保留标题/置顶，原会话可选归档/删除/保留 |
| **撤回并编辑** (`recallPrompt`) | 用户消息操作栏 | 回退到该条提问之前，并把原提问自动填回输入框方便修改重发（第 1 轮自动新开干净会话并回填） |
| **合并会话（支持跨工作区）** (`mergeSessions`) | 会话 / 工作区 → 会话工具 | 将 2 个及以上会话整合成全新会话：**自动按源会话 `cwd` 将相对路径解析为绝对路径，顶部生成「跨工作区文件映射表」**，支持精简/完整粒度、预填输入框或立即发送、超长自动落盘归档 |
| **导出会话** (`exportSession`) | 会话 → 会话工具 | 导出干净的 Markdown（可选思考过程 / 工具调用折叠块）或结构化 JSON，支持下载或复制 |
| **导入会话** (`importSession`) | 会话 / 工作区 → 会话工具 | 与导出完全对称：支持拖拽/上传 `.json`（无损结构化备份）或 `.md` 对话文档，也可直接粘贴；跨工作区自动标注绝对路径，支持预填输入框或立即发送，超长自动归档至 `~/.dsh/session-kit/imported/` |
| **移动到工作区** (`moveSession`) | 会话 → 会话工具 | 跨工作区移动会话（自动 detach + attach） |
| **会话详情** (`sessionInfo`) | 会话 → 会话工具 | 4 格统计卡片 + 元数据明细（轮次、收发消息、工具数、磁盘占用、来源谱系、日志路径一键复制） |
| **归档与清理中心** (`purgeArchived`) | 会话 / 工作区 → 会话工具 | 跨工作区集中查看已归档 / 空白会话：支持关键词搜索、按时间筛选、单条点击直接打开预览、勾选一键批量恢复（取消归档）或批量永久删除 |
| **永久删除会话** (`deleteSession`) | 会话 → 会话工具（底部红色项） | 停活动 → 清归档/置顶 → 摘工作区 → 清投影缓存 → 删除磁盘日志目录 → 广播移除 |

### 跨工作区合并会话的文件处理说明
当合并的多个源会话来自**不同工作区**（例如前端仓库 + 后端仓库）时：
1. 新会话落在你指定的「目标工作区」中作为主工作目录；
2. 插件会自动扫描每个源会话的工具调用参数与消息中的文件引用，按各自原会话的 `cwd` 统一解析为**绝对路径**；
3. 在合并上下文顶部生成 **「跨工作区文件映射表（Cross-Workspace File Map）」** 并明确标注 `[主工作区]` 与 `[外部工作区]`，提醒模型操作外部仓库文件时始终使用绝对路径，彻底避免相对路径混淆和改错仓库；
4. 若合并上下文超过 48 KB，会自动将完整无损记录保存至 `~/.dsh/session-kit/merged/` 并在提示词中附上该文件的绝对路径供模型按需读取。

---

## 安装与更新

要求 DeepSeek Harness `>= 0.3.0-rc.1`（已在 `0.3.0-rc.5` 实测）与 Node.js `>= 22`。

- **桌面端（Electron）**：在 DeepSeek Harness 客户端 **插件页** 安装 / 更新 `github:carlzhu/dsh-session-kit`。
- **Web profile（CLI）**：
  ```bash
  dsh plugin --profile web add github:carlzhu/dsh-session-kit
  ```

## 配置项

在 `cordis.patch.yml` 中可按需独立开关任意模块：

```yaml
- id: dsh-session-kit
  name: dsh-session-kit
  config:
    features:
      rewindHere: true
      recallPrompt: true
      deleteSession: true
      purgeArchived: true
      exportSession: true
      importSession: true
      moveSession: true
      sessionInfo: true
      mergeSessions: true
    rewind:
      requireConfirm: true
      preserveTitle: true
      originalAction: archive   # archive | delete | keep
```

## 安全与测试

- 所有 14 个接口全部注册在 DSH 官方共享 `/api` 通道（`ctx.connection.fetch`）下，由宿主统一执行 Host/Origin 信任栅栏与登录态鉴权。
- 运行全部测试：`npm test`

---

<a id="english"></a>

## English

**`dsh-session-kit`** is a modular, bilingual (English / Chinese) session management toolkit for DeepSeek Harness (`>= 0.3.0-rc.1`).

It integrates cleanly via DSH's native `ctx.contextMenus` cascading submenus on both **session** and **workspace** menus—with **zero duplication** of DSH's built-in *Fork* or *Copy Session ID* actions—and ships 9 independently toggleable modules:

1. **Rewind to this context** (`rewindHere`) — In-place rewind on any assistant reply via DSH's `origin: 'rewind'` contract.
2. **Recall & edit prompt** (`recallPrompt`) — Recall any user prompt back to before that turn and refill it into the composer.
3. **Merge sessions across workspaces** (`mergeSessions`) — Combine 2+ sessions into a new session with automatic relative-to-absolute path resolution, a top-level **Cross-Workspace File Map**, compact/detailed modes, draft prefill or immediate send, and overflow archive persistence.
4. **Export session** (`exportSession`) — Export Markdown (optional reasoning & tool blocks) or structured JSON via download or clipboard.
5. **Import session** (`importSession`) — Drag-and-drop or paste exported `.json` / `.md` sessions into any workspace (draft prefill or send immediately, cross-workspace absolute-path notice, overflow archival).
6. **Move to workspace** (`moveSession`) — Move sessions cleanly between workspaces.
7. **Session info** (`sessionInfo`) — Stat tiles + metadata inspector (turns, messages, tool calls, lineage, disk usage, and one-click copy).
8. **Archive & Cleanup Center** (`purgeArchived`) — Browse, search, open, batch-restore (unarchive), or batch-delete archived & blank sessions across all workspaces with age filters and disk size display.
9. **Permanent delete** (`deleteSession`) — Cleanly stop, detach, purge cache, and remove on-disk logs.

### License

MIT
