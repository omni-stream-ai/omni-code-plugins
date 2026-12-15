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
| Doubao Batch ASR | `speech.batch_asr` | Volcengine video caption / batch speech recognition |
| Doubao TTS | `speech.tts` | Volcengine streaming text-to-speech synthesis |
| Doubao Realtime ASR | `speech.realtime_asr` | Volcengine real-time streaming speech recognition |
| Codex | `agent_runtime` | OpenAI Codex through the Omni Code Adapter Contract |
| Claude Code | `agent_runtime` | Anthropic Claude Code through the Omni Code Adapter Contract |
| OpenCode | `agent_runtime` | OpenCode through the Omni Code Adapter Contract |
| ACP | `agent_runtime` | Connect ACP-compatible agents through the native ACP client |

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
