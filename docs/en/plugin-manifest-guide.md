# Speech Capability Manifest Guide

The speech capability is described by a JSON manifest that tells Omni Code how to talk to an ASR, realtime recognition, or TTS service. The manifest contains no plugin code; except for user-triggered `service_commands`, the client makes every call according to the declared rules.

Read the [Plugin Development Guide](plugin-development-guide.md) first for the shared rules on IDs, tags, capabilities, credentials, permissions, and release checks. This page covers only the speech manifest format.

## Quick Start

Create a `manifest.json`:

```json
{
  "schema_version": 1,
  "id": "my-plugin",
  "name": "My Plugin",
  "version": "0.1.0",
  "description": "## Usage\n\n1. ...\n2. ...",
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

## Publishing rules

- Use a lowercase ASCII `id` matching `^[a-z0-9][a-z0-9._-]{0,63}$`, at most 64 characters. Updates keep the same ID.
- Declare only capabilities you actually implement and test. Each capability must be independently configurable, testable, and usable.
- `api_key` is a local-debug fallback only. A manifest published to a public repository must leave it empty or omit it; users enter credentials in Omni Code.
- `service_commands` run shell commands on the user's machine. Provide them only when a local service truly requires it, make them idempotent, never include secrets, and never delete user data.
- Use HTTPS/WSS for `base_url`, `websocket_url`, and `registration_url`. Do not hard-code a relay that only the author can use.
- The index `description` is a one-line summary. The manifest `description` is full Markdown and should cover prerequisites, data destination, and limitations.
- Install with the current client and test every declared capability before publishing. A parseable JSON file is not enough.

Register it in `community-plugins.json`:

```json
{
  "schema_version": 1,
  "plugins": [
    {
      "id": "my-plugin",
      "name": "My Plugin",
      "author": "you",
      "version": "0.1.0",
      "description": "Brief one-line description",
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

## Manifest Fields

### Top-level

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `schema_version` | number | yes | Format version; currently `1` |
| `id` | string | yes | Unique plugin identifier |
| `name` | string | yes | Display name |
| `version` | string | yes | Semantic version |
| `description` | string | no | Markdown description shown in the API key card. Use `## Usage` for a step-by-step guide. Links are clickable. |
| `tags` | array | no | String array used only for search and grouping |
| `icon` | string | no | Optional icon. A manifest may use a stable HTTPS URL or a package-relative path; square, no text, legible on light and dark backgrounds |
| `registration_url` | string | no | URL for "Get API key" button. Set to `""` to hide. |
| `api_key_label` | string | no | Custom label for the API key field. Default: `"API Key"`. Example: `"Access Token"` |
| `requires_api_key` | bool | no | Show the API key field. Default: `true`. Set to `false` to hide |
| `api_key` | string | no | Local-debug fallback key only. Published manifests must leave it empty or omit it. |
| `service_commands` | object | no | Start/stop commands for local services. `{"start": "cmd", "stop": "cmd"}` shows buttons that run shell commands on the user's machine |
| `localized` | object | no | Locale-specific UI strings. Keys are locale tags such as `"zh"` or `"zh-CN"` |
| `capabilities` | array | yes | `["speech.batch_asr"]`, `["speech.tts"]`, `["speech.realtime_asr"]`, or combinations |
| `capability_configs` | object | yes | Per-capability transport and API configuration (see below) |
| `setting_fields` | array | no | Custom configuration fields |

### `capability_configs`

Override settings for a specific capability. Keyed by capability name.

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

| Field | Type | Description |
|-------|------|-------------|
| `transport` | string | Third-party plugins use `openai_compatible` or `realtime_websocket`; `bridge_openai_compatible` is internal to the platform. When omitted, a `websocket_url` selects `realtime_websocket`; otherwise a `base_url` selects `openai_compatible`. Set it explicitly in new plugins. |
| `base_url` | string | API base URL (without path) |
| `path` | string | Endpoint path. Supports `${model}`, `${language}` variables |
| `poll_path` | string | Polling endpoint path. Supports `${task_id}` variable. If set, result is polled after submit |
| `model` | string | Model identifier or resource ID |
| `voice` | string | Default voice ID, overridable by a `setting_fields` entry with key `voice` |
| `auth_header` | string | Custom auth header name (e.g. `"X-Api-Key"`, `"Authorization"`) |
| `auth_scheme` | string | Auth value prefix. Default: `"Bearer"` with a trailing space. Examples: `"Bearer;"`, `""` (no prefix) |
| `request_content_type` | string | `"multipart/form-data"` (default), `"application/json"`, or `"audio/wav"` for binary upload |
| `request_field_map` | object | For multipart: rename form fields. `{"file": "audio"}` sends the file as field `audio` |
| `request_body` | object | For JSON: body template with variables. Supports `${text}`, `${speaker}`, `${audio_data_uri}`, `${audio_format}` |
| `extra_headers` | object | Additional HTTP headers. Supports `${resource_id}`, `${uuid}` variables |
| `response_text_path` | string | Dot-separated path to transcription text. `"text"`, `"result.text"`, `"utterances.0.text"` |
| `response_audio_url_path` | string | Path to an audio URL in a TTS response, such as `"output.audio.url"`. Omit when the response returns audio bytes directly |

## Transport Types

Prefer per-capability entries in `capability_configs`. The top-level `transport`, `base_url`, `realtime_asr_path`, `batch_asr_path`, `tts_path`, and `realtime_websocket_url` fields are shared fallbacks, used only when a capability has no `capability_configs` entry. New plugins should not rely on the fallback, because it couples capabilities together.

### `openai_compatible` — HTTP

Supports three request modes:

**Multipart form-data** (default):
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
Sends file + model as multipart form, reads `text` from JSON response.

**JSON body** (for APIs expecting JSON):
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
Supports `${text}` and `${speaker}` variables in body. Response contains base64 `data` field.

**Binary upload** (for APIs accepting raw audio bytes):
```json
{
  "transport": "openai_compatible",
  "request_content_type": "audio/wav",
  "path": "/api/v1/vc/submit?appid=${model}&language=${language}",
  "poll_path": "/api/v1/vc/query?appid=${model}&id=${task_id}",
  "response_text_path": "utterances.0.text"
}
```
Sends raw audio bytes as body. When `poll_path` is set, submits first then polls with GET until complete.

### `realtime_websocket` — WebSocket

```json
{
  "transport": "realtime_websocket",
  "websocket_url": "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async",
  "auth_header": "X-Api-Key",
  "event_map": { "protocol": "volcengine_sauc" }
}
```

Uses a persistent WebSocket connection for streaming.

## `setting_fields`

Custom configuration fields shown in the plugin's settings card.

```json
"setting_fields": [
  {
    "key": "model",
    "label": "Model",
    "help": "Select the model version.",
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
        "localized": { "zh": { "label": "语音合成 2.0" } }
      },
      { "value": "seed-icl-2.0", "label": "ICL 2.0" }
    ],
    "capabilities": ["speech.tts"]
  },
  {
    "key": "resource_id",
    "label": "Speaker",
    "help": "Timbre ID from the console.",
    "placeholder": "zh_female_tianmei",
    "capabilities": ["speech.tts"]
  }
]
```

| Field | Type | Description |
|-------|------|-------------|
| `key` | string | Field key: `model`, `batch_asr_model`, `tts_model`, `voice`, `base_url`, `path`, `websocket_url`, `resource_id`, `workspace_id`, `auth_header`, `auth_scheme` |
| `label` | string | Display label |
| `help` | string | Help text |
| `required` | bool | Whether the field is required |
| `placeholder` | string | Placeholder text |
| `options` | array | Dropdown options with `value`, `label`, `help` |
| `capabilities` | array | Which capabilities this field applies to |
| `localized` | object | Locale-specific `label`, `help`, and `placeholder` values |

## Localization

Manifest objects, repository entries, setting fields, and setting options can include `localized`:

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

If you provide only one language, omit `localized` and put the default copy in the top-level fields; any language is acceptable, and English or Chinese is not required. With several languages, missing keys fall back to the default copy.

Omni Code first matches the full locale tag, such as `zh-CN`, then the language code, such as `zh`, and finally falls back to the default field value.

## Variable Substitution

These variables can be used in `path`, `poll_path`, `extra_headers`, `request_body`:

| Variable | Resolves to | Usage |
|----------|-------------|-------|
| `${resource_id}` | `config.model` (user-selected model/resource) | Headers, path |
| `${uuid}` | Auto-generated UUID v4 | Headers |
| `${text}` | TTS input text | JSON body |
| `${speaker}` | User-configured speaker/timbre | JSON body |
| `${audio_data_uri}` | Base64 data URI of audio file | JSON body |
| `${audio_format}` | File extension (wav, mp3) | JSON body |
| `${model}` | `config.model` | Path query params |
| `${language}` | User-configured language (from `resource_id` field) | Path query params |
| `${task_id}` | Task ID from submit response (only in `poll_path`) | Poll path |

## Auth Configuration

Three auth modes:

**Standard Bearer** (default):
```json
{ "auth_header": "Authorization", "auth_scheme": "Bearer" }
// Produces: Authorization: Bearer {api_key}
```

**Custom header, no prefix**:
```json
{ "auth_header": "X-Api-Key", "auth_scheme": "" }
// Produces: X-Api-Key: {api_key}
```

**Custom scheme with separator**:
```json
{ "auth_header": "Authorization", "auth_scheme": "Bearer;" }
// Produces: Authorization: Bearer; {api_key}
```

## Index File (community-plugins.json)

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
      "description": "Brief one-line summary for the selector",
      "tags": ["speech", "tts"],
      "manifest_path": "plugins/my-plugin/manifest.json",
      "localized": {
        "zh": {
          "name": "我的插件",
          "description": "插件选择器摘要"
        }
      },
      "capabilities": ["speech.tts"]
    }
  ]
}
```

The index `description` is shown as a one-line summary in the plugin selector. The manifest `description` (markdown) is shown in the API key card.

## Unknown fields and compatibility

- Unknown top-level fields are ignored at runtime; adding an optional field does not make an older client reject the whole manifest.
- A `setting_fields` `key` must come from the fixed set above. An unknown key makes the client reject the entire manifest.
- An unknown `transport` falls back to `metadata_only`: the plugin looks installed but cannot make calls. Validate with the current client before publishing.
- Adding capabilities or settings is backward-compatible. Removing, renaming, or changing the meaning of an existing key breaks user configuration and requires a migration note.

## Example Plugin Reference

| Pattern | Plugin | Transport | Content Type | Key Features |
|---------|--------|-----------|-------------|--------------|
| Multipart REST | OpenAI ASR | `openai_compatible` | `multipart/form-data` | File upload, Bearer auth |
| JSON REST | Doubao TTS | `openai_compatible` | `application/json` | Body template, base64 response |
| Binary upload + poll | Doubao Batch ASR | `openai_compatible` | `audio/wav` | Raw bytes, GET polling, array path |
| WebSocket streaming | Doubao Realtime ASR | `realtime_websocket` | — | Persistent WS, SAUC protocol |

## Speech capability release checklist

- [ ] The current client installs the manifest, and `id`, `name`, and `version` match the index.
- [ ] Every declared capability completes a real recognition or synthesis, not just "settings saved".
- [ ] `api_key` is empty; no credentials, private URLs, or author account details are committed.
- [ ] `service_commands` are truly necessary, idempotent, contain no secrets, and are explained in the description.
- [ ] Endpoints use HTTPS/WSS, and the description states where audio or text is sent.
- [ ] The index `manifest_path` or `manifest_url` is reachable, and its `description` is a one-line summary.
- [ ] At least one language is complete for names, descriptions, field labels, and options; any additional languages are complete too.
- [ ] If an icon is provided, its URL or path works and the image is square with no text.
