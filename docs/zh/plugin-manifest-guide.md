# 语音能力 Manifest 编写指南

语音能力通过 JSON manifest 描述 Omni Code 如何与 ASR、实时识别或 TTS 服务通信。manifest 本身不包含插件代码；除用户点击的 `service_commands` 外，调用都由客户端按声明发起。

先阅读[插件开发规范](plugin-development-guide.md)，了解 ID、标签、能力、凭据、权限和发布检查的共同要求。本文只说明语音能力的 manifest 格式。

## 快速开始

创建 `manifest.json`：

```json
{
  "schema_version": 1,
  "id": "my-plugin",
  "name": "My Plugin",
  "version": "0.1.0",
  "description": "## 使用流程\n\n1. ...\n2. ...",
  "tags": ["speech", "tts"],
  "localized": {
    "zh": {
      "name": "我的插件",
      "description": "## 使用流程\n\n1. ...\n2. ..."
    }
  },
  "capabilities": ["speech.tts"],
  "capability_configs": {
    "speech.tts": {
      "transport": "openai_compatible",
      "base_url": "https://api.example.com",
      "path": "/v1/audio/speech"
    }
  }
}
```

在 `community-plugins.json` 中注册：

```json
{
  "schema_version": 1,
  "plugins": [
    {
      "id": "my-plugin",
      "name": "My Plugin",
      "author": "you",
      "version": "0.1.0",
      "description": "一句简短描述",
      "tags": ["speech", "tts"],
      "manifest_path": "plugins/my-plugin/manifest.json",
      "localized": {
        "zh": {
          "name": "我的插件",
          "description": "一句简短描述"
        }
      },
      "capabilities": ["speech.tts"]
    }
  ]
}
```

## 发布规则

- `id` 使用小写 ASCII，匹配 `^[a-z0-9][a-z0-9._-]{0,63}$`，最长 64 个字符；更新沿用原 ID。
- 只声明实际实现并测试过的能力；每项能力都必须能独立配置、测试和使用。
- `api_key` 字段只是本地调试用的回退值。发布到公开仓库的 manifest 必须留空或省略；凭据由用户在 Omni Code 中填写。
- `service_commands` 会在用户机器上执行 shell 命令。只有启动本地服务确实需要时才提供，并保证命令可重复执行、不包含秘密、不删除用户数据。
- `base_url`、`websocket_url` 和 `registration_url` 使用 HTTPS／WSS；不要硬编码只有作者可用的中转服务。
- 索引中的 `description` 是一句话摘要；manifest 中的 `description` 是完整 Markdown，写清前置条件、数据去向和限制。
- 发布前用当前客户端安装一次，逐项测试所有声明的能力；不要只检查 JSON 能解析。

## Manifest 字段

### 顶层字段

| 字段 | 类型 | 必填 | 说明 |
|-------|------|----------|-------------|
| `schema_version` | number | 是 | 格式版本，当前为 `1` |
| `id` | string | 是 | 唯一标识符 |
| `name` | string | 是 | 显示名称 |
| `version` | string | 是 | 语义化版本号 |
| `description` | string | 否 | Markdown 描述，展示在 API key 卡片中。建议用 `## 使用流程` 写分步指引，链接可点击 |
| `tags` | array | 否 | 字符串数组，只用于搜索和分类 |
| `icon` | string | 否 | 可选图标。manifest 可用稳定的 HTTPS URL 或包内相对路径；方形、不含文字，深浅背景下都可辨认 |
| `registration_url` | string | 否 | "Get API key" 按钮跳转链接。设为 `""` 则隐藏按钮 |
| `api_key_label` | string | 否 | API Key 输入框的自定义标签。默认 `"API Key"`。如填写 Access Token 可设为 `"Access Token"` |
| `requires_api_key` | bool | 否 | 是否显示 API Key 输入字段。默认 `true`，设为 `false` 则隐藏 |
| `api_key` | string | 否 | 仅用于本地调试的回退密钥。公开 manifest 必须留空或省略。 |
| `service_commands` | object | 否 | 本地服务的启停命令。`{"start": "命令", "stop": "命令"}` 显示为按钮，点击后在用户机器上执行 shell 命令 |
| `localized` | object | 否 | 多语言 UI 文案。key 为 `"zh"`、`"zh-CN"` 这类 locale tag |
| `capabilities` | array | 是 | 能力列表：`["speech.batch_asr"]`、`["speech.tts"]`、`["speech.realtime_asr"]`，可组合 |
| `capability_configs` | object | 是 | 按能力配置传输方式和 API 参数（见下文） |
| `setting_fields` | array | 否 | 自定义配置字段 |

### `capability_configs`

按能力覆盖配置，key 为能力名。

```json
"capability_configs": {
  "speech.batch_asr": {
    "transport": "openai_compatible",
    "base_url": "https://api.example.com",
    "path": "/v1/transcriptions",
    "model": "whisper-1",
    "auth_header": "X-Api-Key",
    "auth_scheme": "Bearer",
    "request_content_type": "multipart/form-data",
    "request_field_map": { "file": "audio", "model": "model_name" },
    "request_body": { "text": "${text}", "voice": "${speaker}" },
    "extra_headers": { "X-Resource-Id": "${resource_id}" },
    "response_text_path": "text"
  }
}
```

| 字段 | 类型 | 说明 |
|-------|------|-------------|
| `transport` | string | 第三方插件使用 `openai_compatible` 或 `realtime_websocket`；`bridge_openai_compatible` 由平台内部使用。省略时，有 `websocket_url` 按 `realtime_websocket`，否则有 `base_url` 按 `openai_compatible`；新插件建议显式写。 |
| `base_url` | string | API 基础 URL（不含路径） |
| `path` | string | 请求路径。支持 `${model}`、`${language}` 变量 |
| `poll_path` | string | 轮询路径。支持 `${task_id}` 变量。设置后会先提交再轮询 |
| `model` | string | 模型标识符或资源 ID |
| `voice` | string | 默认音色 ID。也可由 `setting_fields` 的 `voice` 字段覆盖 |
| `auth_header` | string | 自定义鉴权 Header 名（如 `"X-Api-Key"`、`"Authorization"`） |
| `auth_scheme` | string | 鉴权值前缀。默认 `"Bearer"` 后跟空格。例如：`"Bearer;"`、`""`（无前缀） |
| `request_content_type` | string | 请求格式：`"multipart/form-data"`（默认）、`"application/json"`、`"audio/wav"`（二进制上传） |
| `request_field_map` | object | multipart 格式时重命名字段。`{"file": "audio"}` 把文件字段名改为 `audio` |
| `request_body` | object | JSON 格式时的 body 模板。支持 `${text}`、`${speaker}`、`${audio_data_uri}`、`${audio_format}` 变量 |
| `extra_headers` | object | 额外的 HTTP Header。支持 `${resource_id}`、`${uuid}` 变量。`${resource_id}` 来自模型选择，`${uuid}` 自动生成 |
| `response_text_path` | string | 响应中文本字段的路径，用点号分隔。"text"、"result.text"、"utterances.0.text" |
| `response_audio_url_path` | string | TTS 响应中音频 URL 的路径，例如 `"output.audio.url"`。响应直接返回音频字节时不要设置 |

## 传输模式

推荐在 `capability_configs` 中按能力分别声明。顶层的 `transport`、`base_url`、`realtime_asr_path`、`batch_asr_path`、`tts_path`、`realtime_websocket_url` 等字段是共享回退：某项能力没有自己的 `capability_configs` 条目时才会使用。新插件不要依赖回退，避免多能力之间互相影响。

### `openai_compatible` — HTTP

支持三种请求方式：

**Multipart 表单**（默认，适用于 OpenAI 兼容的 ASR）：
```json
{
  "transport": "openai_compatible",
  "base_url": "https://api.openai.com/v1",
  "path": "/audio/transcriptions",
  "request_content_type": "multipart/form-data",
  "request_field_map": { "file": "file", "model": "model" },
  "response_text_path": "text"
}
```
以 multipart 形式发送文件和模型名，从 JSON 响应中读取 `text` 字段。

**JSON body**（适用于火山引擎 TTS 等 JSON 接口）：
```json
{
  "transport": "openai_compatible",
  "request_content_type": "application/json",
  "request_body": {
    "req_params": {
      "text": "${text}",
      "speaker": "${speaker}",
      "audio_params": { "format": "mp3", "sample_rate": 16000 }
    }
  }
}
```
body 中支持 `${text}` 和 `${speaker}` 变量。响应中的 `data` 字段包含 base64 编码的音频。

**二进制上传**（适用于火山引擎视频字幕等接口）：
```json
{
  "transport": "openai_compatible",
  "request_content_type": "audio/wav",
  "path": "/api/v1/vc/submit?appid=${model}&language=${language}",
  "poll_path": "/api/v1/vc/query?appid=${model}&id=${task_id}",
  "response_text_path": "utterances.0.text"
}
```
直接发送音频二进制数据作为 body。设置 `poll_path` 后会先提交任务，再用 GET 轮询直到完成。

### `realtime_websocket` — WebSocket 实时流

```json
{
  "transport": "realtime_websocket",
  "websocket_url": "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async",
  "auth_header": "X-Api-Key",
  "event_map": { "protocol": "volcengine_sauc" }
}
```

建立持久 WebSocket 连接，用于低延迟流式处理。

## `setting_fields`

在插件配置卡片中显示的自定义表单字段。

```json
"setting_fields": [
  {
    "key": "model",
    "label": "Model",
    "help": "选择模型版本。",
    "required": true,
    "placeholder": "ep-xxx",
    "localized": {
      "zh": {
        "label": "模型",
        "help": "选择模型版本。"
      }
    },
    "options": [
      {
        "value": "seed-tts-2.0",
        "label": "TTS 2.0",
        "localized": { "zh": { "label": "豆包语音合成 2.0" } }
      },
      { "value": "seed-icl-2.0", "label": "豆包声音复刻 2.0" }
    ],
    "capabilities": ["speech.tts"]
  },
  {
    "key": "resource_id",
    "label": "Speaker",
    "help": "从控制台音色库获取的音色 ID。",
    "placeholder": "zh_female_tianmei",
    "capabilities": ["speech.tts"]
  }
]
```

| 字段 | 类型 | 说明 |
|-------|------|-------------|
| `key` | string | 字段 key：`model`、`batch_asr_model`、`tts_model`、`voice`、`base_url`、`path`、`websocket_url`、`resource_id`、`workspace_id`、`auth_header`、`auth_scheme` |
| `label` | string | 显示标签 |
| `help` | string | 帮助文字 |
| `required` | bool | 是否必填 |
| `placeholder` | string | 占位文字 |
| `options` | array | 下拉选项，每项包含 `value`、`label`、`help` |
| `capabilities` | array | 该字段适用于哪些能力 |
| `localized` | object | 本字段的多语言 `label`、`help`、`placeholder` |

## 多语言

manifest、索引条目、配置字段、下拉选项都可以添加 `localized`：

```json
"localized": {
  "zh": {
    "name": "我的插件",
    "description": "中文说明",
    "label": "模型",
    "help": "选择模型版本。",
    "placeholder": "ep-xxx",
    "api_key_label": "Access Token"
  }
}
```

只提供一种语言时，可以不写 `localized`，直接把默认文案写在顶层字段；语言不限，不要求英文或中文。提供多种语言时，`localized` 中缺失的键回退到默认文案。

Omni Code 会先匹配完整 locale tag（如 `zh-CN`），再匹配语言代码（如 `zh`），找不到时回退到默认字段值。

## 变量替换

以下变量可用于 `path`、`poll_path`、`extra_headers`、`request_body`：

| 变量 | 解析为 | 使用场景 |
|----------|-------------|-------|
| `${resource_id}` | `config.model`（用户选择的模型） | Header、路径 |
| `${uuid}` | 自动生成的 UUID v4 | Header |
| `${text}` | TTS 输入文本 | JSON body |
| `${speaker}` | 用户配置的音色 ID | JSON body |
| `${audio_data_uri}` | 音频文件的 base64 data URI | JSON body |
| `${audio_format}` | 文件扩展名（wav、mp3） | JSON body |
| `${model}` | `config.model` | 路径查询参数 |
| `${language}` | 用户配置的语种（来自 `resource_id` 字段） | 路径查询参数 |
| `${task_id}` | 提交后返回的任务 ID（仅用于 `poll_path`） | 轮询路径 |

## 鉴权配置

三种鉴权模式：

**标准 Bearer**（默认）：
```json
{ "auth_header": "Authorization", "auth_scheme": "Bearer" }
// 生成: Authorization: Bearer {api_key}
```

**自定义 Header，无前缀**：
```json
{ "auth_header": "X-Api-Key", "auth_scheme": "" }
// 生成: X-Api-Key: {api_key}
```

**自定义方案带分隔符**：
```json
{ "auth_header": "Authorization", "auth_scheme": "Bearer;" }
// 生成: Authorization: Bearer; {api_key}
```

## 索引文件 (community-plugins.json)

```json
{
  "schema_version": 1,
  "plugins": [
    {
      "id": "my-plugin",
      "name": "My Plugin",
      "author": "you",
      "version": "0.1.0",
      "registration_url": "https://console.example.com",
      "description": "插件选择器中显示的一句话摘要",
      "tags": ["speech", "tts"],
      "manifest_path": "plugins/my-plugin/manifest.json",
      "localized": {
        "zh": {
          "name": "我的插件",
          "description": "插件选择器中显示的一句话摘要"
        }
      },
      "capabilities": ["speech.tts"]
    }
  ]
}
```

索引中的 `description` 是**一句话摘要**，显示在插件选择器中。manifest 的 `description` 是**完整的 Markdown**，显示在 API key 配置卡片中。

## 未知字段与兼容

- 未知的顶层字段会被忽略，运行时不使用；新增可选字段不会让旧客户端拒绝整个 manifest。
- `setting_fields` 的 `key` 必须属于上面列出的固定集合。出现未知 key 时，客户端会拒绝解析整个 manifest。
- 未知的 `transport` 会回退为 `metadata_only`，插件看起来已安装但不能发起调用；发布前必须用当前客户端验证。
- 新增能力或配置项可以向后兼容；删除、重命名或改变已有键的含义会破坏已有用户配置，必须提供迁移说明。

## 现有插件对照

| 模式 | 插件 | 传输 | 内容类型 | 关键特性 |
|---------|--------|-----------|-------------|--------------|
| Multipart REST | OpenAI ASR | `openai_compatible` | `multipart/form-data` | 文件上传、Bearer 鉴权 |
| JSON REST | 豆包 TTS | `openai_compatible` | `application/json` | body 模板、base64 响应 |
| 二进制上传 + 轮询 | 豆包 Batch ASR | `openai_compatible` | `audio/wav` | 原始字节、GET 轮询、数组路径 |
| WebSocket 流式 | 豆包 Realtime ASR | `realtime_websocket` | — | 持久 WS、SAUC 协议 |

## 语音能力发布检查

- [ ] manifest 能被当前客户端安装，`id`、`name`、`version` 与索引一致。
- [ ] 所有声明的能力都完成一次真实识别或合成，不只测试“配置已保存”。
- [ ] `api_key` 为空；仓库和示例中没有凭据、私有地址或作者账号信息。
- [ ] `service_commands` 确实必要、可重复执行、不包含秘密，并在说明中写清用途。
- [ ] 端点使用 HTTPS／WSS；说明中写明音频或文本会发往哪里。
- [ ] 索引中的 `manifest_path` 或 `manifest_url` 可访问，`description` 是一句话摘要。
- [ ] 至少一种语言的名称、说明、字段标签和选项完整；提供的其他语言也完整。
- [ ] 有图标时，地址可访问，图片为方形且不含文字。
