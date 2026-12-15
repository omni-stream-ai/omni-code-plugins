# 插件开发规范

本仓库接收能在 Omni Code 中安装和使用的社区插件。本文定义所有插件共同遵守的规则；语音和 Agent 运行时的具体写法见各能力指南。

## 1. 插件由 ID、标签和能力组成

- **ID**：插件的稳定身份，规则见下一节。
- **标签**：用于搜索和分类，由维护者自定义，可以任意增减；标签不影响安装、权限或加载行为。
- **能力**：插件实际提供什么，使用平台定义的固定名称。一个插件可以同时声明多项能力，例如同时提供语音和 Agent 运行时。
- **图标（可选）**：用于插件列表和详情；不提供时使用平台默认图标。

| 能力 | 提供什么 | 交付物 | 配置位置 | 生效位置 |
| --- | --- | --- | --- | --- |
| `speech.batch_asr`、`speech.realtime_asr`、`speech.tts` | 语音识别或合成 | JSON manifest | `capability_configs.speech.*` | 客户端本机 |
| `agent_runtime` | Agent 运行时适配器契约和启动或连接方式 | JSON manifest，可带平台产物 | `capability_configs.agent_runtime` | Bridge 主机 |

插件还可以随包提供技能、文件预览扩展名和会话概览栏目；这些内容与能力可以同时存在，不单独占用能力名称。例如 OpenPencil 是设计类插件，但 `design` 只是标签；它通过随包技能和 `.op` 预览提供设计能力，不需要平台新增“设计插件”类型。标签不是能力，不能用标签代替能力声明。

### 统一的一级格式

所有插件使用同一个一级结构。顶层只放公共字段；能力自己的传输、契约版本和参数放在 `capability_configs` 下，以能力名为键。

```json
{
  "schema_version": 1,
  "id": "acme-agent-voice",
  "name": "Acme Agent Voice",
  "version": "1.0.0",
  "description": "同时提供 Agent 运行时和 TTS。",
  "icon": "https://example.com/acme.png",
  "tags": ["agent", "adapter", "speech"],
  "localized": {
    "zh": { "description": "同时提供 Agent 运行时和 TTS。" }
  },
  "capabilities": ["agent_runtime", "speech.tts"],
  "capability_configs": {
    "agent_runtime": {
      "contract": "omni-agent-adapter/1",
      "command": "acme-agent",
      "args": []
    },
    "speech.tts": {
      "transport": "openai_compatible",
      "base_url": "https://api.example.com/v1",
      "path": "/audio/speech",
      "model": "tts-1"
    }
  },
  "setting_fields": []
}
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `schema_version` | 是 | 格式版本，当前为 `1`。 |
| `id` | 是 | 稳定身份，规则见下一节。 |
| `name` | 是 | 展示名称。 |
| `version` | 是 | 插件版本。 |
| `description` | 否 | Markdown 说明。 |
| `icon` | 否 | 可选图标。 |
| `tags` | 否 | 字符串数组，只用于搜索和分类。 |
| `localized` | 否 | 多语言文案。 |
| `capabilities` | 否 | 能力名数组，可包含多项能力；只提供随包贡献时可以为空或省略。语音和 Agent 运行时指南要求声明对应能力。 |
| `capability_configs` | 否 | 有平台能力时必填，以能力名为键；每项能力只读自己键下的配置。 |
| `contributions` | 否 | 随包技能、预览扩展名和会话概览；见下文。 |
| `setting_fields` | 否 | 通用配置字段声明。 |

`registration_url`、`api_key_label`、`requires_api_key`、`api_key`、`service_commands` 也是顶层公共字段，用于凭据和本地服务，完整说明见语音指南。能力自己的端点、契约版本和传输参数不得放在顶层。

索引条目使用同一组公共字段，不再使用 `type`：

```json
{
  "schema_version": 1,
  "plugins": [
    {
      "id": "acme-agent-voice",
      "name": "Acme Agent Voice",
      "author": "acme",
      "version": "1.0.0",
      "description": "Agent runtime and TTS.",
      "icon": "https://example.com/acme.png",
      "tags": ["agent", "speech"],
      "capabilities": ["agent_runtime", "speech.tts"],
      "manifest_path": "plugins/acme-agent-voice/manifest.json"
    }
  ]
}
```

索引条目在公共字段之外使用 `author` 和 `manifest_path`（或 `manifest_url`）。不要写 `type` 或顶层 `runtime`。

### 随包贡献

技能、预览和概览放在顶层 `contributions`，不占 `capabilities`。只提供这些内容的插件可以把 `capabilities` 留空或省略。

```json
{
  "schema_version": 1,
  "id": "acme-design",
  "name": "Acme Design",
  "version": "1.0.0",
  "description": "预览 OpenPencil 设计文件，并随包提供设计技能。",
  "tags": ["design", "openpencil"],
  "capabilities": [],
  "contributions": {
    "skills": ["skills/design-draft"],
    "preview_extensions": ["op"],
    "preview_entry": "index.html",
    "overview": {
      "title": "Acme Design",
      "order": 150,
      "file_extensions": ["op"]
    }
  }
}
```

包内目录与声明一一对应：

```
plugins/acme-design/
  manifest.json
  skills/design-draft/SKILL.md
  preview/index.html
  preview/preview.js
  preview/preview.css
```

- `skills` 的每一项是包含 `SKILL.md` 的目录；安装时写入 Bridge 账号的共享技能目录，不向客户端下载或执行插件代码。
- `preview_extensions` 只声明只读预览的扩展名，不带前导点；预览不替代编辑器。声明了预览就必须随包提供 `preview/` 目录和入口页。
- `preview_entry`（可选，默认 `index.html`）指定 `preview/` 目录内的入口文件；入口页及其相对引用的脚本、样式、字体、Wasm 等资产由 Bridge 随插件包发布并服务。
- `preview_extensions` 按路径扩展名匹配，与 `overview` 列表相互独立：文件不在会话概览里，也可以从回复链接或文件入口打开该插件的只读预览。
- `overview` 只声明会话信息中的栏目、默认顺序和匹配的扩展名；`order` 取 0–999，数字越小越靠前。

当前 Bridge 只安装随 Bridge 发布的贡献包，外部索引安装尚未开放；上面的字段是本仓库约定的发布目标，外部索引可用前不要对外宣称可通过索引安装。随 Bridge 内置发布的贡献包已支持技能、预览和概览。

索引条目也使用同一个 `contributions` 对象；只提供随包贡献时同样可以省略 `capabilities`。

### 预览前端契约

预览入口页被只读嵌入在会话文件预览容器中（Web 为 iframe，原生为 WebView），宿主以 `omni-<pluginId>-*` 前缀的
`postMessage` 与前端通信，`<pluginId>` 即插件的 `id`：

- 前端加载完成后向宿主发送 `omni-<pluginId>-ready`；
- 宿主随后发送 `omni-<pluginId>-document`，`document` 为会话文件的文本内容；文件更新时宿主会再次发送；
- 宿主在主题切换时发送 `omni-<pluginId>-theme`，取值为 `light` 或 `dark`。

入口页 URL 携带查询参数：`theme`、`lang`（`zh` / `en` 等）、`parent_origin`（宿主页面源，用于校验消息来源）。
前端应只处理 `event.source === window.parent` 且来源与 `parent_origin`（未提供时回退到同源）一致的消息。
预览是只读的：不要在预览页发起对项目的写入；无法渲染文档时显示错误并允许宿主保留刷新、下载和返回操作。

### 预览内评论

预览插件可以在只读预览里提供评论入口，平台不强制统一评论 UI。插件负责触发入口、评论线程，以及采集提交给会话的上下文：

- 文件路径、页面／画板、节点、文本范围和选中文字、图片区域矩形、画布设计坐标，以及适用的截图或缩略图。
- 空位置必须带文件路径、页面和 `x`／`y` 设计坐标；可选最近节点、画板和视口，不能只写“这里”。
- 评论框输入 `@` 时显示 Agent 浮窗；平台提供可用 Agent 列表和状态，评论 UI 负责渲染、键盘和触控选择，并把结果写成带 `agent_id` 的结构化 mention。不可用 Agent 置灰，空列表给出登录或插件中心入口，不能把 `@` 当普通文本提交。
- 只有带 Agent mention 的评论才提交为用户回合，普通文本 `@agent` 不触发。一条评论只指定一个 Agent；选择其他 Agent 时由该 Agent 回复，不改变原会话绑定。
- 提交按 `comment_id` 幂等；文件或锚点失效时报告原因并允许重选，不能伪造上下文。截图失败仍可提交文字和坐标。

## 2. 身份与版本

- `id` 使用小写 ASCII：`^[a-z0-9][a-z0-9._-]{0,63}$`，最长 64 个字符。推荐 `vendor-service` 或 `vendor.service`。
- `id` 是身份，名称、来源和版本变化都不改 ID。更新必须沿用原 ID；换 ID 视为另一个插件。
- 不要占用官方保留 ID，例如 `openai-compatible-speech`、`qwen-speech`、`doubao-speech`、`codex`、`claude_code`、`opencode`、`acp`。
- `name` 是展示名称，可以本地化；`version` 使用语义化版本，客户端只比较版本字符串是否不同，不比较大小。
- 同一个 ID 发布不兼容行为时，必须先在说明中给出迁移路径；不要静默改变已有会话、用户配置或绑定关系。

## 3. 能力声明

- 只声明实际实现并验证过的能力。语音能力使用固定名称：`speech.batch_asr`、`speech.realtime_asr`、`speech.tts`。
- 一个插件可以声明多项能力，也可以同时提供技能、预览或概览；每项能力都必须能独立配置、测试和启停，不能因为提供了 TTS 就顺带声明 ASR。
- 一个 Agent 运行时条目只声明一个适配器和一种连接方式；协议差异留在适配器内部，不要写进 manifest，也不要拆成多个条目。
- `codex`、`claude_code`、`opencode` 没有内置通道，发布、安装、升级和校验流程与社区插件相同；`acp` 是平台原生实现的通用协议，使用同一份 manifest，但不需要安装适配器。
- 技能、预览和概览只声明实际提供的扩展名和栏目；预览是只读的，不替代编辑器，也不在客户端执行插件代码。
- 不宣称不存在的自动回退、自动切换或“智能路由”。服务不可用时，让用户明确选择替代方案。

## 4. 配置与凭据

- manifest 和索引只保存非秘密配置：端点、模型、音色、路径、项目范围、展示文案。
- API Key、令牌和密钥不得写入 manifest、索引、仓库、示例、URL 或启动命令。语音能力的 `api_key` 字段仅为本地调试保留，发布时必须为空或省略。
- 凭据只保存在运行时的凭据存储中；界面只显示是否已保存，不回显原值；日志和错误信息必须脱敏。
- 语音能力的 `service_commands` 会在用户机器上执行 shell 命令。只有确实需要启动本地服务时才提供，并保证命令可重复执行、不包含秘密、不删除用户数据；能在说明中写清楚命令做什么。

## 5. 网络与数据

- 在 `description` 中说明会把哪些数据（音频、文本、会话内容）发送到哪里，以及是否需要第三方账号。
- 外部端点使用 HTTPS；不要明文传输凭据或音频。WebSocket 使用 WSS。
- 不要把用户数据转发到与声明无关的第三方，也不要静默加入遥测、统计或代理。
- 尊重用户配置的 `base_url` 和端点；不要硬编码只有作者可用的中转服务。
- 请求要有超时和可读的失败原因；重试不得造成重复计费或重复提交。

## 6. 权限与隔离

- 语音能力是声明式的：普通调用只通过 manifest 描述 HTTP／WebSocket；`service_commands` 由用户点击后在用户机器上执行，不是随插件下载的代码。
- 安装只把随附技能和预览资产写入 Bridge 账号的共享技能目录。预览入口页作为插件前端在客户端沙箱中只读运行：Web 使用受限 iframe，原生 WebView 阻断导航、弹窗与权限请求；预览是只读的，停用不会删除已安装技能，也不要宣称预览外还有任何执行能力。
- Agent 运行时以 Bridge 主机或对应 Agent 的权限运行；安装、启用或测试不等于授予会话操作审批。
- Agent 适配器能读本机 Agent 的认证文件、项目文件和用户目录。说明中必须写明需要访问的目录、命令和网络。
- 一个插件同时提供多项能力时，每项能力应独立进程、独立启停；更新语音或预览不能连带换掉正在使用的 Agent 版本，一项能力崩溃也不能拖垮另一项。
- 任何插件都不要宣称“只读”“已隔离”“已沙箱化”或“不会访问网络”，除非实现和平台确实保证。

## 7. 兼容与升级

- 新版本只做增量变更：新增字段、能力或配置项；不要删除或重命名已有键。
- 契约版本按兼容性演进：新增可选消息或字段只升次版本，删除字段、改变语义或改变必填项必须升主版本；旧 Bridge 遇到不认识的主版本要拒绝启动，不能猜测。
- 客户端会忽略未知字段，但未知的语音 `setting_fields.key` 会导致 manifest 解析失败；发布前必须用当前客户端安装验证。
- 废弃字段保留可读，在说明和诊断中提示迁移；不要静默删除用户配置。
- 更新保留用户的启用状态、项目范围、凭据和已有会话绑定；更新失败时保留原可用版本。
- 包含技能文件的插件更新可能覆盖用户手动修改过的技能文件，说明中必须提示；不得覆盖共享技能目录中不由插件管理的同名文件夹。
- 不要依赖未写入文档的字段或内部行为；需要新字段时先提 issue 或 PR 说明。

## 8. 失败与支持

- 区分“已安装”“已启用”“已配置”“已就绪”“真实使用成功”。保存成功、测试通过都不等于真实回合成功。
- 错误要说明对象、目标、原因和下一步；不要把网络失败、鉴权失败和配置错误混成一句“不可用”。
- 服务失败时保留上一份可用配置，不静默切换供应商，也不自动重放写操作。
- 日志和导出的诊断信息不得包含密钥、令牌或完整私有文件；只保留定位问题所需的最小信息。

## 9. 文案、图标与本地化

- 至少提供一种语言即可，语言不限，不要求必须是英文或中文。提供多种语言时，每种语言的用户可见名称、说明、帮助、占位符和选项都要完整；缺失的翻译回退到默认语言。
- 索引中的 `description` 是一句话摘要；manifest 中的 `description` 是完整 Markdown，写清前置条件、使用步骤、数据去向和限制。
- 不使用夸大、排名或无法验证的营销话术；不把未测试的平台写成“支持”。
- 说明中给出的链接必须可访问，并与当前版本行为一致。
- 图标可选。使用方形图片，不含文字，深浅背景下都可辨认；manifest 可用稳定的 HTTPS URL 或包内相对路径，索引条目使用 HTTPS URL。不要引用会过期或需要鉴权的地址。

## 10. 发布前检查

- [ ] ID、名称和版本符合规则；更新沿用原 ID。
- [ ] manifest／索引能被当前客户端解析；没有未知的必填字段或错误类型。
- [ ] 没有密钥、令牌、私有地址或作者账号信息进入仓库。
- [ ] 只声明实际支持并测试过的能力。
- [ ] 在一台干净的目标环境完成安装、配置、测试和一次真实使用。
- [ ] 失败路径有可读错误；失败后原配置和原版本仍可用。
- [ ] 更新、停用和卸载不会删除用户会话、项目文件或外部服务。
- [ ] 至少一种语言的名称、说明、字段标签和选项完整；提供的其他语言也完整。
- [ ] 有图标时，地址可访问，图片为方形且不含文字。
- [ ] 日志和诊断已脱敏。
- [ ] 按能力指南完成对应的额外检查。

## 11. 能力指南

- [语音能力 Manifest 编写指南](plugin-manifest-guide.md)
- [Agent 运行时插件编写与发布指南](agent-runtime-plugins.md)
