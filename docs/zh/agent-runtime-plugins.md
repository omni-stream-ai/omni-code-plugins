# Agent 运行时插件：编写与发布指南

插件由目录索引和 manifest 发布。Omni Code 在「插件中心」展示条目，当前连接的 Bridge 负责安装、启动或连接 Agent。插件不需要在客户端安装额外代码。

`agent_runtime` 是通用能力：插件声明自己实现的 `contract` 和启动或连接方式。manifest 没有 `protocol` 字段，也不按品牌选择协议。通用适配器写 `omni-agent-adapter/1`；ACP 由平台原生实现，写 `acp/1`，不需要附带适配程序。

Codex、Claude Code、OpenCode 的官方适配器以普通插件发布在官方索引中，使用同一份 manifest 和 Adapter Contract。Bridge 不为任何 Agent 品牌内置 provider 或专用通道。ACP 是例外：它是通用协议而不是 Agent 品牌，Bridge 原生实现 `acp/1` 客户端，ACP 条目不需要安装适配器。`codex`、`claude_code`、`opencode`、`acp` 保留为官方 ID，已有会话和配置继续指向它们。

## 1. Adapter Contract

`capability_configs.agent_runtime` 分两部分：

- `contract`：适配器实现的对外契约版本。当前为 `omni-agent-adapter/1`。
- 启动或连接信息：本地进程用 `command` + `args`，可下载程序用 `artifacts`，远端服务用 `endpoint`。

平台只校验 `contract` 版本，不关心适配器内部说什么协议。同一个适配器可以在内部使用 ACP、Codex app-server、Claude stream-json、OpenCode HTTP API 或私有协议；对外只需要说契约里的消息。

### 契约内容

`omni-agent-adapter/1` 是一组 JSON-RPC 2.0 消息，覆盖生命周期、会话、回合、事件和审批。ACP 使用自己的方法集，见「ACP：平台原生契约」。

| 方向 | 消息 | 用途 |
| --- | --- | --- |
| 平台 → 适配器 | `initialize` | 交换契约版本、适配器版本和支持的 capabilities |
| 平台 → 适配器 | `session/list`、`session/new`、`session/load`、`session/resume` | 列出、新建、加载和恢复会话 |
| 平台 → 适配器 | `session/read`、`session/import` | 读取原生会话 transcript，或用 `native_id` 建立 Omni 会话引用 |
| 平台 → 适配器 | `session/fork`、`session/compact`、`session/configure` | 分叉会话、压缩上下文、运行中修改模型/模式/审批策略 |
| 平台 → 适配器 | `models/list`、`commands/list`、`resources/list` | 模型目录、斜杠命令/提示目录，以及随运行时携带的 skills 和 MCP 服务 |
| 平台 → 适配器 | `goal/get`、`goal/set`、`goal/clear` | 读取、设置、暂停/继续/完成或清除会话目标 |
| 平台 → 适配器 | `tasks/list`、`task/output`、`task/stop` | 列出会话后台任务、读取输出尾部、停止指定任务 |
| 平台 → 适配器 | `subagents/list` | 列出会话内的子 Agent 及其结果 |
| 平台 → 适配器 | `scheduled_tasks/list`、`scheduled_tasks/update` | 列出定时任务，或运行、暂停、继续、编辑、删除指定任务 |
| 平台 → 适配器 | `turn/start`、`turn/cancel` | 开始一个回合，或取消正在执行的回合 |
| 平台 → 适配器 | `turn/steer` | 回合执行中追加用户输入 |
| 平台 → 适配器 | `turn/revert` | 将会话上下文截断到指定回合 |
| 平台 → 适配器 | `turn/ack` | 确认已消费的事件序号，用于流控 |
| 平台 → 适配器 | `blob/read` | 分块读取超限事件引用的 blob |
| 平台 → 适配器 | `blob/write` | 分块上传附件或大对象 |
| 适配器 → 平台 | `turn/event` | 流式输出：文本增量、reasoning 增量、工具调用与进度、diff、状态变化 |
| 适配器 → 平台 | `approval/request` | 请求执行命令、写文件或访问网络的授权 |
| 平台 → 适配器 | `approval/respond` | 返回所选决策、修改后的输入或超时 |
| 适配器 → 平台 | `input/request` | 请求用户回答问题或选择选项，例如 Claude 的 `AskUserQuestion`、Pi 的扩展对话框、OpenCode 的 `question` 工具（ACP form elicitation） |
| 双向 | `health`、`shutdown` | 探活和退出 |

规则：

- `initialize` 必须返回契约版本和 capabilities；平台只调用双方都支持的能力。
- `initialize` 是双向的：平台同时发送自己的版本、能渲染的 item 类型、事件大小上限和审批 UI 能力；manifest 里的 `contract` 与 `initialize` 返回值不一致时拒绝启动。
- 未声明的能力不调用。未知消息和未知事件必须忽略，不能因此断开连接。
- `turn/event` 带 `session_id`、`turn_id` 和单调递增的 `seq`；同一会话同一时间只跑一个回合。
- `turn/start` 带 `client_turn_id`；适配器在窗口内去重，平台超时重试不能产生第二个回合。
- `turn/start` 立即返回 `turn_id`，事件异步推送，不能等回合结束才响应；同一会话已有回合时返回 `busy`。
- `turn/steer` 只作用于运行中的回合；没有运行中回合时返回 `unsupported_action`，不能隐式开始新回合。
- `session/compact`、`session/fork` 和 `turn/revert` 与运行中回合互斥；需要改写上下文时返回 `busy`，不能并行执行。
- stdout 只写协议消息，一行一条 JSON。日志和调试输出写 stderr。
- 事件至少覆盖文本增量、reasoning、工具调用、审批和回合结束；`fork`、`compact`、`conversation_revert` 等能力单独声明。
- 审批是双向的。没有审批能力的适配器必须自己处理授权，不能把确认请求混进普通文本事件。

### 初始化与错误

`initialize` 不是握手仪式，而是能力协商。平台发送 `platform_version`、`contract`、`renderable_item_kinds`、`max_event_bytes`、`approval_ui`、`blob`、`flow_control` 和 `reserved_commands`；适配器返回自己的版本、capabilities 和限制。双方取交集，不支持的入口直接不显示。

失败统一用 `error.code`，不要只给人类可读文本：

| code | 含义 | 平台行为 |
| --- | --- | --- |
| `auth_required` | 需要登录或令牌过期 | 打开登录卡片 |
| `rate_limited` | 被上游限流 | 显示 `retry_after_ms`，不自动狂重试 |
| `context_length` | 上下文超限 | 提示压缩或换会话 |
| `model_unavailable` | 模型不可用或未授权 | 提示换模型或检查套餐 |
| `unsupported_config` | 档位、附件或参数不支持 | 保留原配置，不静默降级 |
| `unsupported_command` | 命令不存在或当前状态不可用 | 不发送该命令，提示原因 |
| `stale_state` | 目标或列表已被其他客户端修改 | 刷新后重试，不覆盖新状态 |
| `unsupported_action` | 当前状态不允许该操作 | 说明原因，保持原状态 |
| `conflict` | 幂等键或对象已被不同请求占用 | 拒绝新请求，保留原对象，说明冲突 |
| `permission_denied` | 用户或策略拒绝 | 显示被拒原因 |
| `tool_failed` | 工具执行失败 | 允许重试该工具或继续对话 |
| `cancelled` | 已取消 | 保留已产生内容 |
| `busy` | 会话已有运行中的回合 | 提示等待、取消或改用 `turn/steer` |
| `unavailable` | 启动命令缺失、端点不可达或服务暂时不可用 | 显示诊断和重试入口，按退避重试，不无限重试 |
| `timeout` | 等待响应、事件或终止事件超时 | 标记中断并保留已产生内容；必要时终止进程 |
| `protocol_error` | 帧不合法、超限或缺少必需字段 | 丢弃该帧并记录；连续出现判定适配器不兼容 |
| `contract_mismatch` | manifest 契约与 `initialize` 返回不一致或版本不支持 | 拒绝启动，说明双方版本，不进入就绪 |
| `resource_exhausted` | 磁盘、内存、进程数、输出缓冲或配额耗尽 | 拒绝操作或终止回合，说明限制，不做部分写入 |
| `not_found` | 会话、任务、审批或 blob 不存在 | 刷新后重试；不凭旧 ID 重建对象 |
| `crashed` | 适配器或子进程退出 | 标记会话需检查，不要假装完成 |
| `internal` | 未分类错误 | 展示诊断 ID 和日志入口 |

`error` 同时带 `retryable` 和 `message`；`message` 只用于日志和诊断，界面文案按 `code` 本地化。未识别的 `code` 按 `internal` 展示，保留原始 code 和诊断 ID，客户端不能因此崩溃。

### 失败分类与恢复

异常不能只靠错误码区分。下面这些情况各自决定是否重试、是否补发终止事件，以及保留哪些内容：

| 场景 | 识别方式 | 处理 |
| --- | --- | --- |
| 命令不存在、无执行权限、架构或动态库不匹配 | 启动即失败 | `unavailable`；显示实际命令和 stderr 尾部，不自动重启 |
| 进程在 `initialize` 前退出或连续崩溃 | 无响应或非零退出 | 有限次退避重启；仍失败按 `crashed` 停止自动重启并保留诊断 |
| `initialize` 超时、契约版本不符或能力字段非法 | 超时或校验失败 | 不进入就绪；返回 `contract_mismatch` 或 `protocol_error`，保留原安装 |
| HTTP 端点不可达、TLS 失败、401／403／429／5xx | 连接或状态码 | 401／403 转 `auth_required`／`permission_denied`；429 按 `Retry-After` 限流；网络和 5xx 按 `unavailable` 有上限退避 |
| stdout 出现非 JSON、单行超限、缺 `id` 或重复响应 | 帧校验 | 丢弃该帧并计数；超过阈值断开本轮并返回 `protocol_error` |
| 事件重复、缺口或 `seq` 倒退 | 序号校验 | 重复丢弃；缺口可重放则补齐，不能重放则标记中断，不猜测缺失内容 |
| 进程存活但长时间无事件、心跳缺失 | 心跳超时 | 先用 `health` 探测；仍无响应则终止进程并补发 `interrupted` |
| `turn/start` 响应丢失后重试 | 同 `client_turn_id` | 返回同一个 `turn_id`；同一 key 不同输入返回 `conflict`，不能开第二个回合 |
| `turn/cancel` 与自然完成竞争、重复取消 | 已有终态 | 幂等返回当前终态，以先到者为准，不把已完成改成取消 |
| 审批无人响应、客户端全部离线或响应迟到 | `expires_at` | 保持 pending 到到期后 `expired`；迟到响应丢弃，绝不自动允许 |
| blob 缺失、摘要不符或分片不完整 | 读取校验 | 标记截断或失败并提供重试，不把错误内容拼进对话 |
| 磁盘满、无写权限、进程／内存／输出超限 | 资源检查 | `resource_exhausted`，保留旧安装或旧版本，不做部分写入 |

所有时间戳用 RFC 3339 UTC。`expires_at`、`retry_after_ms` 和各项超时以平台时钟判断，允许固定宽限；不要求 Bridge 与客户端或适配器时钟一致。

### 事件模型

`turn/event` 只是信封。具体事件按下面的类型发，未知的 `kind` 必须能安全忽略，但 `turn/completed` 是固定事件，不能被扩展掉：

| 事件 | 关键字段 |
| --- | --- |
| `item/started`、`item/updated`、`item/completed` | `item.id`、`item.kind`、`item.parent_id`、`item.status` |
| `item/delta` | `item_id`、`channel`：`text`、`reasoning`、`stdout`、`stderr`、`diff` |
| `diff/updated` | 整回合的统一 diff；`item/delta` 的 `diff` 只表示单文件增量 |
| `turn/completed` | `status`：`completed`、`cancelled`、`failed`、`interrupted`；`failed` 和 `interrupted` 带 `error.code` |
| `turn/heartbeat` | 长工具执行期间保活 |
| `context/compacted` | `replaced_turn_ids`，可选摘要 |
| `commands/updated` | 整表替换的命令列表，带单调递增的 `revision` |
| `goal/updated`、`tasks/updated`、`subagents/updated` | 会话级状态整表快照，带单调递增的 `revision` |
| `scheduled_tasks/updated` | 定时任务整表快照，带单调递增的 `revision` |
| `modes/updated` | 当前权限、计划或协作模式 |
| `usage/updated` | token、费用、配额 |
| `rate_limit` | `retry_after_ms`、`scope` |

`item.kind` 至少覆盖下面「工具、进度与 diff」列出的类型。平台按 `kind` 渲染，不认识的按通用卡片显示，不能丢事件。

`turn/completed` 是唯一终止事件：发出后只能有日志，不能再有 `item/*`、`diff/updated` 或审批事件。取消时先把待审批请求按 `cancelled` 结掉，再发终止事件。适配器失联、进程退出或终止事件超时，由 Bridge 补发 `turn/completed {status:"interrupted"}`，不能让界面停在“思考中”。

同一回合的事件必须晚于 `turn/start` 的响应；响应丢失后到达的事件不能记到上一个回合，平台按 `client_turn_id` 暂存或丢弃并记录诊断。`turn/completed` 之后到达的同回合事件一律丢弃，不能改写已显示结果。

客户端断线不等于取消回合：适配器继续执行到终态，平台在重连后按序号补齐；只有用户取消、策略终止或资源耗尽才结束回合。

### 斜杠命令

`commands` 能力是可选的，允许只支持一部分命令：`commands/list` 返回的每一项都必须能真正执行，不支持的不要列出，平台不会用占位项补全。

平台命令（例如 `fork` 能力对应的 `/fork`）由平台注入，不来自 `commands/list`。适配器不要声明同名命令；同名时以平台命令为准。

```json
{
  "revision": 3,
  "commands": [
    {
      "name": "review",
      "description": "审查当前改动",
      "argument_hint": "[path]",
      "source": "prompt",
      "available": "idle",
      "accepts_arguments": true
    }
  ]
}
```

| 字段 | 约束 |
| --- | --- |
| `revision` | 单调递增。`commands/updated` 必须整表替换，不能只发增量；旧 revision 丢弃。 |
| `name` | 不含 `/`，匹配 `^[a-z0-9][a-z0-9._-]{0,63}$`，同一列表内唯一。界面展示为 `/name`。 |
| `description` | 必填，单行；直接显示在命令面板。 |
| `argument_hint` | 可选，例如 `[path]`；只用于输入提示，不参与解析。 |
| `source` | 可选：`agent`、`prompt`、`plugin`；只用于分组。 |
| `available` | 可选：`always`、`idle`、`turn`；默认 `idle`，表示没有运行中回合时可用。 |
| `accepts_arguments` | 可选，默认 `true`；为 `false` 时界面不附带参数。 |

调用命令时，`turn/start` 带 `command: {"name": "review", "arguments": "src/"}`；`arguments` 是原样字符串，平台不解析。提示类命令由适配器展开成提示，再交给底层 Agent。命令不存在或不可执行时返回 `unsupported_command`，不要把命令当普通文本发出去。

平台内置命令不经过适配器；`initialize` 下发的 `reserved_commands` 是保留名称，适配器不得占用。同名时平台隐藏插件项并记录诊断，不静默覆盖。

### 工具、进度与 diff

工具调用统一成 item，不按 Agent 品牌分表。每条工具调用一个 item；开始、更新和结束使用同一个 `item.id`。

共享字段：`id`、`kind`、`status`（`pending`、`running`、`completed`、`failed`、`cancelled`）、`title`、`parent_id`、`started_at`、`completed_at`、`extensions`。

| kind | 必备内容 |
| --- | --- |
| `command` | `command`、`cwd`、`exit_code`；stdout／stderr 走 `item/delta` 的 `stdout`／`stderr` 通道 |
| `file_change` | `changes[]`，每项含 `path`、`change_kind`（`add`、`update`、`delete`、`rename`）、`old_path`、`diff`、`additions`、`deletions`、`binary`、`applied` |
| `mcp_tool` | `server`、`tool`、`input`、`output` |
| `web_search` | `query`、`results[]` |
| `plan` | `steps[]`，每项含 `text`、`status` |
| `subagent` | `agent`、`task`、`status`，用 `parent_id` 挂到父调用 |
| `message`、`reasoning` | 文本增量；reasoning 可带档位 |

规则：

- 原生工具名放进 `extensions.native_name`，`title` 用人类可读文案。平台按 `kind` 分组，不要求不同 Agent 的同名工具合并。
- `status` 只能前进，不能从完成退回运行中；进度用 `item/updated`，不要为每次进度新建 item。
- 允许不流式：只发 `item/completed`、不发 `item/delta` 也算支持；平台不能假设一定有增量。
- 工具输出超过事件上限时写 blob，事件里放 `blob_id`、`sha256`、`size`、`media_type`；界面显示截断提示和展开入口。
- 未知 `kind` 按通用卡片显示 `title`、`status` 和 `output`，不能丢事件。

**diff。** `file_change.changes[].diff` 是该文件的统一 diff（`--- a/...`、`+++ b/...`）。`item/delta` 的 `diff` 只传新增的 hunk，作为流式预览；`item/completed` 必须给该文件完整的统一 diff，平台以完成态为准。整回合可用 `diff/updated` 发快照，带单调递增的 `revision`，最后一条在 `turn/completed` 前生效；没有 `diff/updated` 时，平台用 `file_change` 汇总。

`applied` 记录是否已写入工作区：`applied`、`not_applied`、`partial`，失败带 `apply_error`。重命名要带 `old_path`；删除只给被删路径；二进制文件置 `binary: true`，不给文本 diff，界面显示文件元信息。只有文件列表、没有 diff 时，界面显示变更清单，不伪造 diff。

文件回退仍由 Bridge 按回合快照完成；适配器只报告 diff 和应用状态，不负责撤销。

客户端怎样把这些 item 画成卡片、怎样展开和截断，见产品规格 [SR-01 会话内容与工具卡片](https://github.com/omni-stream-ai/omni-code/blob/main/docs/product-spec/session-items.md#sr-01-渲染回合内容与工具调用)。本文只定义数据和命令；视觉规则不在契约里。

### 审批

审批不是布尔值。Codex 会给出 `accept`、`acceptForSession`、`cancel`（`omni-code-bridge/src/adapter.rs:5403`），Claude 和 OpenCode 也各有作用域和改后批准。契约必须原样表达：

| 消息 | 字段 |
| --- | --- |
| `approval/request` | `approval_id`、`turn_id`、`kind`（`command`、`file_change`、`network`、`tool`、`client_operation`）、`proposal`、`options[]`、`expires_at` |
| `approval/respond` | `approval_id`、`decision_id`、可选 `updated_input`、`reason` |

`options[]` 每项带 `id`、`label`、`scope`（`once`、`session`、`always`）和 `risk`。平台原样展示，不自己发明“允许一次/总是允许”；适配器负责把选择映射回原生决策。超时由平台回 `expired`，迟到的响应丢弃，同一 `approval_id` 的重复响应必须幂等。

审批只在一个地方发生：适配器把 Agent 原生审批映射成契约，Bridge 不再对同一个动作二次拦截。ACP 的 `fs/write_text_file`、`terminal/create` 这类客户端侧操作，也走同一套审批。

审批响应要校验 `session_id` 和 `turn_id` 归属，未授权客户端或过期回合的响应直接丢弃，首个有效响应生效。取消回合时，所有待审批请求以 `cancelled` 结束，不能留在 UI 里等人点。

### 用户提问

Agent 需要用户补充信息时，向平台发 `input/request`，平台按会话交互协议弹出提问卡片，再用 `input/respond` 把答案送回同一个请求。它和审批是两条通道，不能把提问伪装成审批，也不能在答案里隐式授权工具执行。

| 消息 | 字段 |
| --- | --- |
| `input/request` | `request_id`、`questions[]`（`id`、`header`、`question`、`options[]`、`multiple`、`isOther`）、`is_blocking`、可选 `auto_resolution_ms`、`thread_id`／`turn_id`／`item_id` |
| `input/respond` | `request_id`、`answers`（按问题 ID 给答案数组），或 `cancelled: true` |

请求必须带平台分配或适配器生成的稳定 `request_id`，同一回合内唯一；`is_blocking: false` 只做通知，不等待答案。客户端取消、回合取消或请求超时后，迟到答案丢弃，适配器要把原生请求按取消结束，不能继续阻塞。`item/tool/requestUserInput`、MCP elicitation 这类原生能力都在适配器内映射成本消息，Bridge 不解析 Agent 原生提问协议。

### 会话、历史与配置

| 消息 | 用途 |
| --- | --- |
| `session/list` | 支持 `cursor`、`limit`、`source`（`omni`、`native`、`all`）；返回 `session_id`、`native_id`、标题、`cwd`、更新时间 |
| `session/read` | 按页读取某个会话的 transcript，供导入的本地会话展示 |
| `session/import` | 用 `native_id` 和 `cwd` 建立 Omni 会话引用，用于接入用户在 CLI 里创建的会话 |
| `session/load` | 按 ID 恢复会话；返回 `resumable: false` 和原因，不假装成功 |
| `session/resume` | 在已有会话上继续下一回合；Agent 重启或版本变化后可能不可用 |
| `session/fork` | 从会话或指定 `at_turn_id` 分叉；位置不存在返回 `not_found`，实现不支持定位时才从末尾分叉并说明 |
| `session/compact` | 主动压缩上下文，可带指令；完成后发 `context/compacted` |
| `session/configure` | 会话级切换模型、推理档位、模式和审批策略 |

会话配置在 `session/new` 一次给全：`cwd`、`model`、`reasoning_effort`、`approval_policy`、`sandbox`、`provider`、`skills`、`mcp`，以及按 Agent 需要补充的 `mcp_config`（Claude）、`config_overrides`（Codex）和 `extensions`（Pi）。`provider.format` 取 `openai-compatible`、`anthropic-messages`、`codex` 或 `acp`。`turn/start` 只做单回合覆盖，例如模型、档位和附件。不支持的模型或档位返回 `unsupported_config`，不要静默降级。审批和提问由适配器主动发 `approval/request`、`input/request`，不要自带 UI。

#### 沙箱、网络与审批

`sandbox` 必须使用 `workspace-write`（缺省值），不要用 `danger-full-access`：即使审批全自动，`workspace-write` 仍保留文件系统边界，只允许写 `cwd` 和可写根目录。

不要在宿主启动 Agent 时注入 `CODEX_SANDBOX_NETWORK_DISABLED=1`。该变量表示托管沙箱已在 seccomp 层禁用全部 socket（包括 loopback），连 `127.0.0.1` 都无法连接，且配置无法恢复；依赖本地 socket 的工作（如 `op` 设计稿校验、Xvfb、PNG 导出）会直接失败。

沙箱内需要网络时，在宿主 `~/.codex/config.toml` 配置：

	[sandbox_workspace_write]
	network_access = true

审批保持 CLI 的 `on-request`（Bridge 的 `auto`/`smart` 以及外来的 `never` 都映射到 `on-request`）；需要无人值守时由 Bridge 自动批准，`Auto` 模式直接放行，`Smart` 模式走验收范围、命令白名单或 AI 复核。插件不得把审批设为 `never`，也不要用 `danger-full-access` 换取免审批。

`session/fork` 找不到指定 `at_turn_id` 时返回 `not_found`；只有实现不支持定位时才是从末尾分叉，并在结果里说明。两者不能混。

`turn/start` 和 `turn/steer` 的输入都是 item 数组：`text`、`image`、`file`；附件带 `blob_id`、`media_type`、`name`。纯文本也走同一结构，不要为附件另开一套字段。

`session_id` 由 Omni 生成并永久稳定，`native_id` 是 Agent 自己的不透明 ID；唯一性按 `(plugin_id, native_id)` 判断，不能假设不同 Agent 的 ID 不冲突。插件更新或重装后优先复用 `native_id`；对不上时保留旧会话为只读，不要伪造新 ID 续接。

`session/load` 在 `cwd` 被删除或移动时返回 `resumable: false`、原因和原路径，不能自动换目录后假装恢复。同一 `(plugin_id, native_id)` 已被其他 Omni 会话引用时，返回原会话或 `conflict`，不能创建两个绑定。

历史有两个来源，必须定主从：Agent 原生存储是模型上下文的真源，Bridge 数据库是界面 transcript 的真源。每条消息带 `turn_id` 和 `item_id`；resume 时按 ID 对齐，不把原生历史重新当新消息播一遍。compact 发 `context/compacted`，平台据此折叠区间。

`revert` 要拆成两件事：会话回退是 `turn/revert`，由适配器把上下文截断到指定 turn；文件回退由 Bridge 按回合快照执行，适配器只负责报告 diff。文件回退前必须校验当前文件哈希与回合结束时一致，不一致就拒绝或要求先处理冲突；只靠 Agent 的 fileChange 事件不够，shell 改的文件不在里面。回退先校验全部目标文件再写入；中途失败要恢复到回退前快照，不能留下半个文件。文件被占用、无写权限或路径解析到项目外时逐个报告，不能跳过不说。

插件停用或卸载后，`session/list` 和 `session/read` 可能不可用。Bridge 要缓存已经见过的 transcript，把原生历史标记为不可用，而不是把会话删掉或显示为空；卸载不能删除 Agent 自己的数据目录。

### Goal、后台任务与子 Agent

三者都是会话级状态，不是回合事件。能力分别声明为 `goal`、`background_tasks`、`subagents`；未声明的入口不显示，声明了但列表为空时收起入口，两者不能混成“不可用”。

| 消息 | 用途 |
| --- | --- |
| `goal/get` | 返回 `objective`、`status`、`revision` 和可选 `usage`；没有目标时返回 `null` |
| `goal/set` | 设置目标或改状态：`objective`、`status`（`active`、`paused`、`complete`）、`expected_revision`；冲突返回 `stale_state` |
| `goal/clear` | 清除目标，带 `expected_revision` |
| `tasks/list` | 返回 `revision` 和 `tasks[]`：`id`、`kind`（`terminal`、`process`、`job`）、`title`、`command`、`cwd`、`status`、`started_at`、`can_stop` |
| `task/output` | 按 `task_id` 读输出尾部：`cursor`、`output`、`truncated`、`next_cursor`；不要求保留全量 |
| `task/stop` | 停止指定任务并返回最终状态；只作用于该任务 |
| `subagents/list` | 返回 `revision` 和 `subagents[]`：`id`、`name`、`role`、`status`、`result`、`parent_item_id` |

`goal.status` 取 `active`、`paused`、`blocked`、`complete`、`usage_limited`；`blocked` 和 `usage_limited` 只读，不能靠重启恢复。`tasks[].status` 取 `running`、`completed`、`failed`、`stopped`。`subagents[].status` 取 `running`、`completed`、`failed`、`cancelled`。

规则：

- 会话级对象不随 `turn/completed` 清空。后台任务可以跨回合存活，只有用户停止、进程退出或会话关闭才结束。
- 后台任务不是前台 `command` item：前台命令属于某个回合，后台任务属于会话。需要关联时在 `extensions` 里互相引用，但不要复用同一个 ID。
- Goal 编辑用 `expected_revision` 做乐观并发；只有空闲会话可改，运行中返回 `busy`。两台设备同时修改时，后到的一方收到 `stale_state`，刷新后才能重试。
- `subagent` item 负责显示单次调用；`subagents/list` 负责会话级清单。两者用同一个 `id` 对齐。
- 列表可以只返回活动项或分页；平台不能假设一次拿到全部历史。
- 输出只保留尾部，`truncated: true` 时必须显示“只显示最近一部分”，不能当完整输出。
- `tasks/updated` 只表示状态变化，不携带全量输出；输出用 `task/output` 的 `cursor` 增量读取，避免把大段日志塞进事件。
- 平台收到推断不出的状态时按只读处理，不提供停止或编辑入口。

### 定时任务

定时任务属于插件和 Bridge 主机，不属于单个会话；能力声明为 `scheduled_tasks`，可选。任务由 Agent 的原生调度器或适配器维护，Bridge 只发现、展示并按 `actions` 转发操作。

| 消息 | 用途 |
| --- | --- |
| `scheduled_tasks/list` | 返回 `revision`、`incomplete` 和 `tasks[]`；没有任务返回空数组，不能返回错误 |
| `scheduled_tasks/update` | 按 `task_id` 执行 `run`、`pause`、`resume`、`edit`、`delete`；带 `expected_revision`，冲突返回 `stale_state` |

| 字段 | 约束 |
| --- | --- |
| `id` | 插件内唯一、稳定；`native_id` 可选，用于回到 Agent 自己的界面定位 |
| `name` | 展示名，单行 |
| `schedule` | 原生表达式，例如 cron 或 RRULE；平台原样展示，不解析 |
| `timezone` | 可选，IANA 名称；缺省按 Bridge 主机时区 |
| `project_id`、`cwd` | 可选；任务在哪个项目或目录运行 |
| `prompt` | 可选；触发时发送内容的摘要 |
| `status` | `active`、`paused`、`running`、`completed`、`failed`、`unknown` |
| `next_run_at`、`last_run_at` | 可选，RFC 3339 |
| `last_session_id` | 可选；最近一次运行对应的 Omni 会话，能关联时才给 |
| `actions` | 该任务支持的 `run`、`pause`、`resume`、`edit`、`delete` 子集；空数组表示只读 |

规则：

- 允许只读：`actions: []` 时平台只展示任务，并提示去 Agent 自己的界面管理，不显示不可用的按钮。
- 允许只返回部分任务或分页；`incomplete: true` 要标明可能有任务未列出，不能把读取失败当成“没有任务”。
- `scheduled_tasks/update` 只做转发；适配器负责映射到原生调度器。执行失败返回 `unsupported_action` 或对应错误，不假装成功。
- 运行中的任务重入 `run` 返回 `busy`；`delete` 或改变调度的 `edit` 必须先停止或由用户确认，不能让任务继续运行却从列表消失。
- 定时任务运行产生的会话是否出现在 Omni 由适配器决定；能关联时填 `last_session_id`，不能关联时只更新状态，不伪造会话。
- 任务和状态持久化在 Agent 或主机侧；Bridge 重启不丢任务，卸载插件不删除 Agent 自己的任务定义。

Bridge 内置运行时当前的实现：

| 运行时 | 数据来源 | `actions` |
| --- | --- | --- |
| Claude Code | `<项目>/.claude/scheduled_tasks.json` | `edit`、`delete` |
| Codex | `$CODEX_HOME/automations/<目录>/automation.toml`；`codex app-server` 本身没有定时任务 RPC | `edit`、`pause`/`resume` |
| OpenCode、Pi | 没有原生调度器，改用下面的 Bridge 兜底调度 | — |
| Bridge 兜底调度 | `~/.omni-code/scheduled_tasks.json`（`OMNI_CODE_HOME` 可覆盖）；五段 cron | `run`、`edit`、`pause`/`resume`、`delete` |

立即运行 Codex automation 和删除它需要回到 Codex 应用；ACP 没有定时任务。

对没有原生调度器的运行时，Bridge 自己补一个兜底调度器，语义参考 Claude Code 的 `CronCreate`/`CronList`/`CronDelete`：任务随 Bridge 保存在 `~/.omni-code/scheduled_tasks.json`，不写进用户项目；到点后按任务的 `project_id` 和 `runtime` 新建会话并发送提示词，记录 `last_session_id`、`last_error` 和 `next_run_at`。一次性任务触发后转为 `completed`，周期任务重算下一次时间。

Bridge 把这项能力暴露为两个接口：`GET /v2/scheduled-tasks` 按来源返回任务并带上 `actions`（运行时没有声明 `scheduled_tasks` 时为空数组，客户端回退到原生管理提示），返回 `codex`、`claude`、`bridge` 三个来源；`POST /v2/scheduled-tasks/{codex|claude|bridge}` 把 `task_id`、`action` 以及可选的 `project_id`、`name`、`schedule`、`prompt`、`expected_revision` 转发给 `scheduled_tasks/update`（`bridge` 来源在 Bridge 内部执行），并按适配器错误码返回 400、404、409 或 504。`bridge` 来源额外支持 `create`，参数为 `project_id`、`runtime`、`schedule`（五段 cron）、`prompt` 和可选的 `recurring`（默认 `true`）。

会话里也能直接建任务：Codex 会话拿到 `mcp_servers.omni-schedule` 的 `-c` 覆盖，OpenCode 会话拿到 `session/new` 的 `mcpServers`，两者都用 `mcp-scheduled` 启动同一个 Bridge 可执行文件。项目和运行时由 Bridge 通过环境变量固定，模型只能传 `schedule`、`prompt` 和 `recurring`，无法给别的项目排任务。工具为 `schedule_create`、`schedule_list`、`schedule_update`、`schedule_delete`、`schedule_pause`、`schedule_resume`、`schedule_run`；`schedule_run` 只把 `next_run_at` 置为当前时间，由 Bridge 每 30 秒的 tick 真正启动会话。Claude Code 用自己的原生调度器，不注入这套工具；Pi 和 ACP 没有注入点，只能在管理面板里建任务。创建时限单项目 30 个任务、提示词 8000 字符、最快 10 分钟一次。

### 流控与体积

- 单条事件建议不超过 256 KiB。工具输出、diff、文件内容超限时写 blob，事件里只放 `blob_id`、`sha256`、`size`、`media_type`，平台用 `blob/read` 分块取。blob 由适配器保存，至少保留到回合结束；读取失败时平台显示截断提示，不静默丢内容。
- 反方向也要有 `blob/write`：用户附件由平台分块上传，带 `sha256` 和总大小，适配器返回 `blob_id` 后放进 `turn/start` 的附件列表。不能只传本地路径，远端 HTTP 适配器读不到 Bridge 主机的文件。
- 适配器可以在短窗口内合并文本 delta（窗口由 `initialize` 协商或 Bridge 默认值决定）；平台不能假设每个 token 一条事件。
- 平台定期发 `turn/ack {seq}`；未确认事件超过窗口时，适配器暂停读取子进程输出，避免慢客户端把 Agent 拖死。
- 流控是可选能力：适配器在 `initialize` 里声明 `flow_control`；不支持时平台按固定速率读取，并限制单回合缓冲。
- 客户端 SSE 的节流、文本合并、慢消费者断开和回放由 Bridge 负责；适配器不要按 UI 刷新率发送，也不能因为客户端慢就丢弃语义事件。
- 适配器只做上游减速：合并 delta、遵守 `turn/ack` 窗口，Bridge 读取慢时暂停或降低发送速率。HTTP SSE 每条带稳定 `id`，支持 `Last-Event-ID`；保留窗口内的未确认事件，超出时关闭流并让 Bridge 标记缺口，不能静默跳过。
- SSE 注释心跳只保活连接，不推进 `seq`；`turn/heartbeat` 表示回合仍在执行。两者都不能代替 `turn/completed`。
- 批处理间隔、请求体上限、保留窗口和重连退避由 `initialize` 协商或 Bridge 默认值决定，不写死在 manifest。
- 截断必须显式标记，不能悄悄丢中间段。
- `extensions`、stderr 和工具参数都可能带密钥，落库、转发客户端和写日志前必须脱敏；客户端也要把未知扩展当普通文本，不渲染 HTML。

### 进程与环境

- Bridge 用登录 shell 的环境启动适配器，或注入 `environment_probe` 探到的 PATH；否则 nvm、mise、pyenv 下的 `claude`、`codex` 会找不到。
- Windows 要解析 PATHEXT 和 `.cmd` shim，取消时用 Job Object 杀整棵进程树。
- 适配器必须持续读 stderr，做环形缓冲和脱敏；stderr 写满会阻塞子进程。
- `turn/cancel` 后适配器要停止调度、杀掉子进程、排空输出，并在超时内发 `turn/completed {status:"cancelled"}`；超时由 Bridge 杀进程并补发终止事件。
- 适配器在 stdin 关闭时退出；Bridge 启动时清理上次遗留的进程记录。连续崩溃按退避重启，认证失败不重试。
- 长时间无事件时发 `turn/heartbeat`；连续丢失心跳判为无响应，不要一直显示“思考中”。
- 适配器要声明 `process_scope`（`shared` 或 `per_session`）和 `max_concurrent_turns`。`shared` 进程崩溃会影响它托管的所有会话，Bridge 要逐个标记并尝试 resume；`per_session` 隔离更好但启动成本更高。
- 插件更新时，有运行中回合的进程不换二进制；新会话用新版本，旧会话结束后再回收。更新失败保留旧版本，回滚不只换 manifest，还要保证旧版本能打开新版本写过的会话。
- 停用只阻止新回合，不取消正在运行的回合；用户可显式取消。卸载需确认，并在回合结束或取消后移除适配器文件；不能在有运行中回合时换二进制或删文件。
- 给适配器设置空闲退出时间、内存/子进程上限和最大单次工具输出；否则一个失控 Agent 可以把 Bridge 主机拖死。

### 能力声明

`initialize` 返回的 capabilities 决定平台显示哪些功能。核心能力之外，官方 Agent 需要的功能同样用能力声明，平台按能力渲染，不按品牌写分支：

| capability | 提供什么 |
| --- | --- |
| `diff` | 结构化文件变更和整回合 diff；可以只提供单文件 diff |
| `reasoning` | reasoning 增量和推理档位 |
| `model_catalog` | 模型列表、默认模型和可用档位 |
| `fork` | 从已有会话分叉 |
| `compact` | 上下文压缩 |
| `conversation_revert` | 把会话上下文截断到指定回合 |
| `commands` | 斜杠命令、提示目录及更新；可以只列部分命令 |
| `goal` | 会话目标读取、设置、暂停/继续/完成和清除 |
| `background_tasks` | 会话级后台任务列表、输出尾部和停止 |
| `subagents` | 会话级子 Agent 清单和结果 |
| `scheduled_tasks` | 定时任务的列表和可选操作 |
| `steer` | 回合执行中追加用户输入 |
| `modes` | 权限、计划或协作模式切换 |
| `usage` | token、配额和费用 |
| `auth` | 登录状态、登录入口和过期处理 |
| `approval_policy` | 审批选项、记住选择和超时策略 |
| `attachments` | 图片和文件输入 |
| `mcp`、`skills` | MCP 服务和随包技能配置 |
| `resources` | 通过 `resources/list` 上报随包 skills 与 MCP 服务目录 |

`resources/list` 返回 `{ "revision", "skills": [...], "mcp": [...] }`。每个 skill 带 `name`、`description`、`path`，每个 MCP 项带 `name`、`config`；两者都可带 `source`、`source_name` 和 `enabled`。Bridge 只聚合目录并标记来源，不扫描任何 Agent 的插件安装目录；`source` 缺省按 `plugin` 处理。

文件回退不列为适配器能力：它由 Bridge 按回合快照和 diff 完成，不要求 Agent 支持回滚。这样即使 Agent 只会跑 shell，也能安全撤销本回合的文件变更。

`auth` 需要平台参与，不是适配器自己弹界面。适配器负责登录状态机、轮询和凭据存储；平台负责渲染通用的登录卡片。契约里的消息：

| 消息 | 用途 |
| --- | --- |
| `auth/status` | 返回 `unauthenticated`、`pending`、`authenticated` 或 `expired`，以及账号标签、过期时间和进行中的 `login_id` |
| `auth/start` | 开始登录，返回 `login_id` 和 `kind`：`browser`（打开 URL）、`device_code`（URL + 用户码 + 轮询间隔）、`code_paste`（粘贴授权码）或 `api_key`（复用配置表单） |
| `auth/event` | 适配器按 `login_id` 推送 `pending`、`authorized`、`failed`、`expired` |
| `auth/required` | 回合中令牌过期时通知平台，并带上 `turn_id` |
| `auth/cancel`、`auth/logout` | 按 `login_id` 取消登录，或退出当前账号 |

平台负责打开浏览器、展示和复制用户码、显示等待与失败、发起重试；适配器不弹窗、不启动 GUI。适配器运行在 Bridge 主机上，用户可能在另一台机器：`browser` 的 localhost 回调只适合同机，远程 Bridge 优先用 `device_code`，或由平台转发回调。

凭据由适配器自己保存，平台只保存登录状态。用户在「配置」里直接填写的 API Key 仍由 Bridge 保存并通过环境变量注入，两者可以同时存在。

令牌在回合中过期时，适配器先尝试刷新；刷新失败就发 `auth/required`，回合以 `failed` 和 `error.code="auth_required"` 结束，已经产生的内容保留。多客户端场景下，Bridge 只让一个客户端展示登录卡片，优先发起回合的客户端，状态广播给其他客户端；同一 `login_id` 的重复响应必须幂等。

没有声明的能力，平台不显示对应入口，也不发送对应请求。新增能力先扩契约版本，不要让适配器私自发平台不认识的界面事件。

### 传输

- stdio：`command` 或 `artifacts` 启动的进程，一行一条 JSON 消息。这是主要方式。
- HTTP：`endpoint` 指向的服务，适合无法在 Bridge 主机运行进程的远端服务。约定三个入口：
  - `POST {endpoint}/rpc` 发送 JSON-RPC 请求并接收对应结果。
  - `GET {endpoint}/events?session_id=...` 订阅事件流；每条 SSE 带递增 `id`，断线用 `Last-Event-ID` 续传。
  - 审批、取消和 `turn/ack` 仍走 `/rpc`。
  - 同一会话的事件保证有序；鉴权用 Bearer；请求体上限、心跳间隔和重连退避写在契约里，不靠实现约定。

两种传输使用相同的消息体，适配器不需要为 HTTP 另写一套模型。

### ACP：平台原生契约

ACP 不是 Agent 品牌，而是一套通用的 editor ↔ agent 协议。Bridge 直接实现 `acp/1` 客户端，所以 ACP 条目不需要适配器程序，也没有额外进程：

```json
"capability_configs": {
  "agent_runtime": {
    "contract": "acp/1",
    "command": "opencode",
    "args": ["acp"]
  }
}
```

`command`、`args`、`artifacts`、`endpoint` 的含义与通用契约相同。ACP 没有单独的认证消息，登录由底层 Agent 自己处理；平台只显示连接状态。

ACP Agent 还会回调客户端执行 `fs/read_text_file`、`fs/write_text_file`、`terminal/create|output|wait_for_exit|kill|release` 和 `secretStorage/*`。Bridge 作为 ACP 客户端必须实现这些方法；写文件、起终端按审批策略走。`acp/1` 是 manifest 里的契约标识，实际版本在 ACP `initialize` 的 `protocolVersion` 里协商，不兼容时拒绝启动。

读文件同样要限制范围：默认只允许项目目录，越界读取需要用户确认，不能因为“只是读”就放行。`secretStorage/*` 按插件命名空间隔离，不能让一个 ACP Agent 读到另一个插件的秘密。平台切换模型时向 ACP 发 `session/set_model`；模式切换和 `available_commands_update` 分别映射到 `modes/updated` 和 `commands/updated`。

ACP 的能力边界由协议决定：有会话、提示、流式更新和权限请求，没有 fork、reasoning delta、diff、审批超时，也没有 Goal、后台任务、子 Agent 清单和定时任务。这些入口不会显示。需要完整能力时，仍然写 `omni-agent-adapter/1` 适配器。

不是所有 ACP Agent 都支持 `session/load` 或会话列表；适配器要在 capabilities 里说明，平台隐藏不可用的入口，不要假设 ACP 一定有完整会话模型。

### 这个契约不是什么

它不是 ACP。ACP 只覆盖 editor 与 agent 之间的会话和提示，没有 fork、reasoning delta、diff、审批超时；把 ACP 当唯一契约，接 Codex 或 Claude Code 必然降级。它也不是 Codex app-server：照抄那套方法名，等于要求其他 Agent 先变成 Codex。

契约保持薄：生命周期、会话、回合、事件信封、审批。原生协议里的扩展内容放进事件的 `extensions`，平台不认识就原样透传。这样适配器只做一次语义映射，而不是把原生协议翻译成统一模型、平台再翻译回来。

### 是否需要多一层转发

Codex、Claude Code、OpenCode 和社区 Agent 都通过适配器接入，因此只有一次本地消息转发。ACP 由 Bridge 原生客户端直连，没有额外进程。除此之外没有“官方直连”的特殊路径，也没有品牌专用的第二套实现。这次转发只做帧封装和生命周期管理，不改变事件语义；真正的协议转换发生在适配器内部，且只发生一次。

多出来的开销是本地 JSON 读写，微秒到毫秒级，不是瓶颈。真正的成本是版本漂移：Codex app-server 加字段、Claude stream-json 改事件，适配器要跟着改。这靠在 `initialize` 里协商版本、忽略未知事件来兜底，而不是靠一个永远不变的大协议。

### 示例：本地适配器

```json
{
  "schema_version": 1,
  "id": "example-agent",
  "name": "Example Agent",
  "version": "1.0.0",
  "description": "通过 Adapter Contract 连接 Example Agent",
  "tags": ["agent", "adapter"],
  "capabilities": ["agent_runtime"],
  "capability_configs": {
    "agent_runtime": {
      "contract": "omni-agent-adapter/1",
      "command": "example-agent-adapter",
      "args": ["--agent", "example-agent"]
    }
  }
}
```

适配器在 `initialize` 里报告自己支持的能力；平台据此决定是否显示分叉、压缩、会话回退、命令和模式等入口。

### 示例：包装原生协议

内部走 Codex app-server、Claude stream-json 或私有协议的 Agent，都按同一个形状发布，只换启动参数：

```json
"capability_configs": {
  "agent_runtime": {
    "contract": "omni-agent-adapter/1",
    "command": "my-agent-adapter",
    "args": ["--backend", "stream-json"]
  }
}
```

manifest 里没有 `protocol`。适配器内部选什么协议、怎么启动底层 Agent，是插件自己的实现细节。

## 2. 写 manifest

下面的 `manifest.json` 登记 Bridge 主机上已有的 `example-agent-adapter` 命令。换成可下载程序或远端服务时，只改启动或连接字段，`contract` 不变。

```json
{
  "schema_version": 1,
  "id": "example-agent",
  "name": "Example Agent",
  "version": "1.0.0",
  "description": "通过 Adapter Contract 连接 Example Agent",
  "tags": ["agent", "adapter"],
  "capabilities": ["agent_runtime"],
  "capability_configs": {
    "agent_runtime": {
      "contract": "omni-agent-adapter/1",
      "command": "example-agent-adapter",
      "args": ["--agent", "example-agent"]
    }
  }
}
```

| 字段 | 约束 |
| --- | --- |
| `schema_version` | 必填，当前为 `1`。 |
| `id` | 必填，匹配 `^[a-z0-9][a-z0-9._-]{0,63}$`，最长 64 个字符。`codex`、`claude_code`、`opencode`、`acp` 是官方保留 ID。 |
| `name` | 必填，非空；最长 200 字节。展示本地化优先在目录条目中声明。 |
| `version` | 必填，非空；最长 64 字节。推荐语义化版本；插件中心按版本字符串是否不同提示更新，不比较大小。 |
| `description` | 可选，描述接入用途与前置依赖。 |
| `tags` | 可选，字符串数组；只用于搜索和分类。 |
| `capabilities` | 必填，必须包含 `agent_runtime`。 |
| `capability_configs` | 必填；`agent_runtime` 键下放 `contract` 和启动或连接配置，不能放顶层。 |

`icon`、`localized`、`contributions`、`setting_fields` 等公共字段见[插件开发规范](plugin-development-guide.md)。

所有插件使用统一的一级格式，不要写 `type`、顶层 `runtime`，也不要在 manifest 里写 `protocol` 或具体协议名；适配能力放在 `capability_configs.agent_runtime.contract`。

启动已有程序时，`command` 写 Bridge 服务的 PATH 能找到的命令名或绝对路径；`args` 为字符串数组，不是 shell 命令行。不要写客户端上的路径、令牌或其他凭据。

`capability_configs.agent_runtime` 的字段：

| 键 | 约束 |
| --- | --- |
| `contract` | 必填；通用适配器写 `omni-agent-adapter/1`，ACP 写 `acp/1`。 |
| `command` | 与 `artifacts`、`endpoint` 三选一。Bridge 主机上的命令名或绝对路径。 |
| `args` | 字符串数组，不是 shell 命令行；可省略。 |
| `artifacts` | 与 `command`、`endpoint` 三选一；按 Bridge 主机平台分键，每个值是直接执行的文件。 |
| `endpoint` | 与 `command`、`artifacts` 三选一；实现同一契约的 HTTP(S) 服务地址。 |

### 发布可下载的程序

下面是使用 `artifacts` 时 `capability_configs.agent_runtime` 的形状。示例地址和摘要是占位值，发布前必须替换。`artifacts` 替代 `command`，二者不能并存；每个产物是**直接执行的文件**，不是压缩包或安装脚本包。

```json
"capability_configs": {
  "agent_runtime": {
    "contract": "omni-agent-adapter/1",
    "args": [],
    "artifacts": {
      "linux-x86_64": {
        "url": "https://example.com/releases/1.0.0/example-agent-adapter-linux-x86_64",
        "sha256": "0000000000000000000000000000000000000000000000000000000000000000"
      }
    }
  }
}
```

产物键使用 Bridge 主机平台，如 `linux-x86_64`、`linux-aarch64`、`macos-aarch64`、`windows-x86_64`。只声明实际发布并验证过的平台。每个文件需要稳定的 HTTPS 地址、64 位十六进制 SHA-256 字符串，文件必须非空且不超过 128 MiB。先上传文件，再用最终下载内容计算摘要并发布 manifest。下载失败或摘要不匹配时，Bridge 不替换现有安装记录。

### 登记 HTTP 服务

把 `capability_configs.agent_runtime` 设为 `{"contract":"omni-agent-adapter/1","endpoint":"https://example.com/agent"}`。端点使用不带用户名、密码的 HTTP(S) URL；部署时使用 HTTPS。按上面的三个入口使用：请求和审批走 `POST /rpc`，事件走 `GET /events`。连接测试会发出探测回合，但不代表目标项目的对话和续接通过。

安装 Agent 条目后，在「配置」中设置默认模型和访问令牌。Bridge 通过环境变量把令牌交给 stdio 适配器，HTTP 使用 `Authorization: Bearer`；适配器再按底层 Agent 的要求转发。不需要令牌的插件可以不配置。不要把令牌写进索引、manifest、URL 或参数。

## 3. 把条目加入索引

假设索引和 `plugins/` 位于同一目录，安装器会相对索引解析下面的 `manifest_path`。也可改用 `manifest_url` 指向完整 URL。索引版本用于客户端发现和提示更新，必须与发布的 manifest 一致；客户端会拒绝 manifest ID 与目录条目不一致的安装。

```json
{
  "schema_version": 1,
  "plugins": [
    {
      "id": "example-agent",
      "name": "Example Agent",
      "author": "example",
      "version": "1.0.0",
      "description": "Connect Example Agent through the Adapter Contract",
      "tags": ["agent", "adapter"],
      "localized": {
        "zh": {
          "description": "通过 Adapter Contract 连接 Example Agent"
        }
      },
      "capabilities": ["agent_runtime"],
      "manifest_path": "plugins/example-agent/manifest.json"
    }
  ]
}
```

索引条目和 manifest 使用同一组公共字段；不再写 `type`，能力由 `capabilities` 声明。可向本仓库提交目录条目，也可发布自己的索引，在 Omni Code 添加对应插件源。升级时沿用原 ID 并增加版本，已有会话仍引用该 ID。发布与旧会话存档不兼容的版本前，须说明影响；不要用相同 ID 发布无迁移能力的替代 Agent。

Codex、Claude Code、OpenCode 的官方适配器与社区插件走同一套发布流程，不享受跳过校验的特权。因为 Bridge 不再内置兜底，这些条目还要额外满足三点：索引保留旧版本和旧产物，客户端能安装指定版本并回退；索引条目能声明支持的 Bridge 版本范围（当前索引格式还没有这个字段，落地时补上）；索引不可达时，已安装的适配器仍能正常启动。产物继续按 `sha256` 校验，需要更高保证时在索引中提供签名。ACP 不同：它随 Bridge 发布，版本跟随 Bridge，不依赖索引。

信任边界还要补齐：

- 适配器是本机可执行代码，能读 Agent 的认证文件、项目文件和用户目录。索引要签名（如 Ed25519），官方源优先；第三方索引发布保留 ID 时直接拒绝，不能只靠字符串覆盖。
- 条目要声明权限范围，例如项目文件、用户目录、网络、启动进程；安装时展示高风险权限，用户确认后才启用。字段还没有落地，但设计上要留位置。
- macOS 产物要 codesign 并 notarize，Windows 要签名，否则 Gatekeeper 和 SmartScreen 会直接拦下载的可执行文件。
- 客户端内置默认索引地址并缓存目录，支持镜像和本地 bundle 导入；否则首次安装、离线和企业内网会一个 Agent 都没有。
- 回滚要包含会话兼容：新版本写过的会话，旧版本要么能只读打开，要么明确拒绝，不能静默损坏。

## 4. 发布前按实际回合验收

1. 在目标平台的 Bridge 上安装，核对版本、启用状态、契约版本和宿主机命令。Codex、Claude Code、OpenCode 的官方条目也走同一条安装、启用和升级路径，不因 ID 保留而跳过校验；ACP 由 Bridge 自带客户端，随 Bridge 版本校验。用明确未安装的主机验证一次下载路径，而不是只复用开发机上的 CLI。
2. 本地适配器可在「配置」里填模型或凭据，再点「测试连接」；探测会启动独立适配器进程并发送测试提示。使用专用测试配置，不依赖项目会话的审批或生产数据。HTTP 服务另测真实回合。探测通过不等于真实回合成功。
3. 新建会话按名称选择插件，发送一条消息并核对回复；关闭本地 Agent 进程后发送第二条，确认在支持续接的插件上能恢复上下文。不能续接时，区分 Agent 开了新上下文和 Omni Code 丢失历史。
4. 停用插件后确认原会话还在，但不能发送新回合；启用同一 ID 后确认可重试。用同 ID 更新验证旧会话仍指向它，且新程序能读取旧引用。
5. 确认发布资料没有秘密。下载摘要只能验证产物与声明一致；适配器以 Bridge 的主机权限运行，安装者仍需信任来源。
6. 用官方 conformance 套件跑一遍：mock adapter 覆盖 initialize、事件、审批、取消、断线重连、blob 读取、非 JSON 帧、重复序号、无终止事件和磁盘写入失败；`doctor` 检查 PATH、权限、索引和契约版本。一致性测试不过的条目不要进官方索引。

用户侧状态与验收见[产品规格 AG-07](https://github.com/omni-stream-ai/omni-code/blob/main/docs/product-spec/agent-runtime-plugins.md)，接口与进程管理见 [Bridge 技术设计](https://github.com/omni-stream-ai/omni-code-bridge/blob/main/docs/agent-runtime-plugins.md)。
