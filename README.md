# Omni Code Plugins

Community plugin repository for [Omni Code](https://github.com/omni-stream-ai/omni-code). A plugin can provide speech, an Agent runtime, bundled skills, file previews, or several of these at once.

## Adding a Plugin

1. Read the [Plugin Development Guide (EN)](docs/en/plugin-development-guide.md) / [插件开发规范 (中文)](docs/zh/plugin-development-guide.md).
2. Decide what your plugin provides and follow the matching capability guide:
   - Speech capability: [EN](docs/en/plugin-manifest-guide.md) / [中文](docs/zh/plugin-manifest-guide.md)
   - Agent runtime capability: [EN](docs/en/agent-runtime-plugins.md) / [中文](docs/zh/agent-runtime-plugins.md)
   - Skills, previews, or overview sections: follow the shared guide. A design plugin such as OpenPencil uses the same format; `design` is a tag, not a type.
3. Tags are free-form and only affect search. Capabilities define what the plugin actually provides; a plugin that only ships skills or previews may leave `capabilities` empty. Plugins distributed through this index need an entry in [`community-plugins.json`](community-plugins.json).
4. Open a PR with the manifest or documentation changes.

For Agent runtimes — official and community integrations, including Codex, Claude Code, OpenCode, and ACP — see the [Agent runtime plugin guide](docs/en/agent-runtime-plugins.md) or [Agent 运行时插件指南](docs/zh/agent-runtime-plugins.md).

## Available Plugins

| Plugin | Capabilities | Description |
|--------|-------------|-------------|
| Codex | `agent_runtime` | OpenAI Codex through the Omni Code Adapter Contract |
| Claude Code | `agent_runtime` | Anthropic Claude Code through the Omni Code Adapter Contract |
| OpenCode | `agent_runtime` | OpenCode through the Omni Code Adapter Contract |
| ACP | `agent_runtime` | Connect ACP-compatible agents through the native ACP client |
| Qwen Speech（千问语音） | `speech.realtime_asr`, `speech.batch_asr`, `speech.tts` | Live recognition, transcription and reply playback using Alibaba Cloud Model Studio |
| Doubao Speech（豆包语音） | `speech.realtime_asr`, `speech.batch_asr`, `speech.tts` | Live recognition, transcription and reply playback using Volcengine |
| OpenPencil | Design skills and `.op` previews | Preview project design files with the Bridge-bundled plugin |

The Agent runtime entries require Bridge 0.8.0-beta.4 or newer with the Agent
runtime plugin API. Codex, Claude Code, and OpenCode use the adapter executables
bundled with compatible Bridge releases. The ACP entry uses a compatible CLI
configured on the Bridge host.

The speech entries use the same IDs and settings as the client’s Qwen Speech and
unified Doubao Speech plugins. Use a client build with support for the provider
and enter your credentials in the client.

The [OpenPencil package](plugins/openpencil/README.md) includes the preview
assets and design skills. Install it from **Plugins → Design → OpenPencil**
with a Bridge that includes the package.

## Repository Structure

```
community-plugins.json    # Plugin index
plugins/                  # Plugin manifest files
  {plugin-id}/
    manifest.json
docs/                     # Plugin development guides
  en/
    plugin-development-guide.md
    plugin-manifest-guide.md
    agent-runtime-plugins.md
  zh/
    plugin-development-guide.md
    plugin-manifest-guide.md
    agent-runtime-plugins.md
```
