# Plugin Development Guide

This repository accepts community plugins that can be installed and used in Omni Code. This guide defines the rules shared by every plugin. See the capability guides for the exact manifest format.

## 1. Plugins have an ID, tags, and capabilities

- **ID**: the stable identity of the plugin; see the next section.
- **Tags**: free-form labels for search and grouping. Maintainers may add or remove any tags; tags never affect installation, permissions, or loading.
- **Capabilities**: what the plugin actually provides, using fixed platform-defined names. One plugin may declare several capabilities, such as speech and an Agent runtime at the same time.
- **Icon (optional)**: shown in plugin lists and details. When omitted, the platform uses a default icon.

| Capability | Provides | Deliverable | Config location | Runs on |
| --- | --- | --- | --- | --- |
| `speech.batch_asr`, `speech.realtime_asr`, `speech.tts` | Speech recognition or synthesis | JSON manifest | `capability_configs.speech.*` | The client device |
| `agent_runtime` | Agent runtime adapter contract and launch or connection form | JSON manifest, optionally with platform artifacts | `capability_configs.agent_runtime` | The Bridge host |

A plugin may also ship skills, file preview extensions, and session overview sections. These contributions can coexist with any capability and do not need their own capability name. OpenPencil, for example, is a design plugin, but `design` is only a tag; it provides design support through bundled skills and `.op` previews, so the platform does not need a separate "design plugin" type. Tags are not capabilities and cannot replace a capability declaration.

### One top-level format

Every plugin uses the same top-level structure. The top level holds shared fields only; transport, contract version, and parameters for each capability go under `capability_configs`, keyed by capability name.

```json
{
  "schema_version": 1,
  "id": "acme-agent-voice",
  "name": "Acme Agent Voice",
  "version": "1.0.0",
  "description": "Provides an Agent runtime and TTS.",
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

| Field | Required | Notes |
| --- | --- | --- |
| `schema_version` | yes | Format version; currently `1`. |
| `id` | yes | Stable identity; see the next section. |
| `name` | yes | Display name. |
| `version` | yes | Plugin version. |
| `description` | no | Markdown description. |
| `icon` | no | Optional icon. |
| `tags` | no | String array used only for search and grouping. |
| `localized` | no | Localized copy. |
| `capabilities` | no | Capability names; may contain several. Empty or omitted when the plugin only provides bundled contributions. The speech and Agent runtime guides require their capability. |
| `capability_configs` | no | Required when capabilities are declared. Keyed by capability; each capability reads only its own config. |
| `contributions` | no | Bundled skills, preview extensions, and session overview; see below. |
| `setting_fields` | no | Shared config field declarations. |

`registration_url`, `api_key_label`, `requires_api_key`, `api_key`, and `service_commands` are also shared top-level fields for credentials and local services; the speech guide documents them in full. Capability endpoints, contract versions, and transport parameters must not sit at the top level.

Index entries use the same shared fields and no longer use `type`:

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

Index entries use `author` and `manifest_path` (or `manifest_url`) in addition to the shared fields. Do not write `type` or a top-level `runtime`.

### Bundled contributions

Skills, previews, and overview sections live in a top-level `contributions` object and do not occupy `capabilities`. A plugin that only provides these may leave `capabilities` empty or omit it.

```json
{
  "schema_version": 1,
  "id": "acme-design",
  "name": "Acme Design",
  "version": "1.0.0",
  "description": "Preview OpenPencil design files with a bundled design skill.",
  "tags": ["design", "openpencil"],
  "capabilities": [],
  "contributions": {
    "skills": ["skills/design-draft"],
    "preview_extensions": ["op"],
    "overview": {
      "title": "Acme Design",
      "order": 150,
      "file_extensions": ["op"]
    }
  }
}
```

The package layout matches the declarations:

```
plugins/acme-design/
  manifest.json
  skills/design-draft/SKILL.md
```

- Each entry in `skills` is a directory containing `SKILL.md`; installation writes it to the Bridge account's shared skill directory and never downloads or runs plugin code on the client.
- `preview_extensions` lists read-only preview extensions without a leading dot. Preview does not replace an editor.
- `preview_extensions` matches the extension of a path independently of the `overview` list: a file that is not in the session overview can still open in the plugin's read-only preview from a reply link or file entry.
- `overview` declares only the session-info section, default order, and matching extensions. `order` is 0–999; lower numbers appear first.

The Bridge currently installs only contribution packages shipped with the Bridge; external index installation is not open yet. The fields above are the publishing target agreed in this repository; do not claim they work until the client supports them.

Index entries use the same `contributions` object and may also omit `capabilities` when the plugin only provides bundled contributions.

### In-preview comments

A preview plugin may provide a comment entry inside its read-only preview; the platform does not impose a shared comment UI. The plugin owns the entry point, the comment thread, and the context submitted to the session:

- File path, page/board, node, text range and selected text, image region rectangle, canvas design coordinates, and a screenshot or thumbnail when applicable.
- A blank location must include the file path, page, and `x`/`y` design coordinates; nearest node, board, and viewport are optional. "Here" alone is never enough.
- Typing `@` in the comment box opens an Agent picker. The platform supplies the available Agents and their states; the comment UI renders the list, supports keyboard and touch selection, and inserts a structured mention with `agent_id`. Unavailable Agents are disabled, and an empty list links to login or the plugin center; never submit `@` as plain text.
- Only a comment with an Agent mention submits a user turn; plain `@agent` text does not. A comment names exactly one Agent. Choosing another Agent routes the reply through that Agent without changing the original session binding.
- Submission is idempotent by `comment_id`; invalid files or anchors report the reason and allow reselection instead of fabricating context. A failed screenshot may still submit text and coordinates.

## 2. Identity and version

- Use a lowercase ASCII `id` matching `^[a-z0-9][a-z0-9._-]{0,63}$`, at most 64 characters. Prefer `vendor-service` or `vendor.service`.
- `id` is the identity. Changing the display name, source, or version must not change it. Updates keep the same ID; a new ID is a different plugin.
- Do not reuse official reserved IDs such as `openai-compatible-speech`, `qwen-speech`, `doubao-speech`, `codex`, `claude_code`, `opencode`, or `acp`.
- `name` is a localizable display name. `version` should be semantic; the client only checks whether version strings differ, not which is newer.
- If a release changes behavior incompatibly, document the migration path first. Never silently change existing sessions, user configuration, or bindings.

## 3. Capabilities

- Declare only capabilities you actually implement and test. Speech capabilities use the fixed names `speech.batch_asr`, `speech.realtime_asr`, and `speech.tts`.
- A plugin may declare several capabilities and may also ship skills, previews, or overview sections. Each capability must be independently configurable, testable, and switchable. Do not claim ASR just because you provide TTS.
- An Agent runtime entry declares one adapter and one connection form. Keep protocol differences inside the adapter; do not put them in the manifest or split them into several entries.
- `codex`, `claude_code`, and `opencode` have no built-in path, and their publishing, install, upgrade, and validation flow is the same as any community plugin; `acp` is a generic protocol implemented natively by the platform, uses the same manifest, and needs no adapter installed.
- Skills, previews, and overview sections declare only the extensions and sections actually provided. Preview is read-only, does not replace an editor, and never runs plugin code on the client.
- Do not promise automatic fallback, automatic switching, or "smart routing" that does not exist. When a service fails, let the user choose an alternative explicitly.

## 4. Configuration and credentials

- Manifests and indexes store non-secret settings only: endpoints, models, voices, paths, project scope, and display copy.
- API keys, tokens, and secrets must not appear in manifests, indexes, repositories, examples, URLs, or launch commands. The speech capability's `api_key` field is for local debugging only; published manifests must leave it empty or omit it.
- Credentials belong in the runtime credential store. The UI only shows whether a credential is saved, never the value. Logs and errors must be redacted.
- A speech plugin's `service_commands` run shell commands on the user's machine. Provide them only when a local service truly requires it, make them idempotent, never include secrets, never delete user data, and explain what they do in the description.

## 5. Network and data

- State in `description` which data (audio, text, session content) is sent where, and whether a third-party account is required.
- Use HTTPS for external endpoints and WSS for WebSockets. Never send credentials or audio in plaintext.
- Do not forward user data to unrelated third parties, and do not add silent telemetry, analytics, or proxies.
- Respect the user-configured `base_url` and endpoints. Do not hard-code a relay that only the author can use.
- Requests need timeouts and readable failures. Retries must not cause duplicate billing or duplicate submissions.

## 6. Permissions and isolation

- The speech capability is declarative: normal calls only describe HTTP/WebSocket requests in a manifest. `service_commands` run on the user's machine after an explicit click and are not plugin code downloaded to the client.
- Skills, previews, and overview sections do not download or execute plugin code on the client. Installation only writes bundled skills into the Bridge account's shared skill directory. Preview is read-only, and disabling a plugin does not delete installed skills.
- Agent runtimes run with the Bridge host's or the Agent's permissions. Installing, enabling, or testing one does not grant session operation approvals.
- An Agent adapter can read the local Agent's credentials, project files, and the user's home directory. Its description must state which directories, commands, and networks it needs.
- When one plugin provides several capabilities, each capability should run in its own process and be enabled independently; updating speech or previews must not swap out the Agent version in use, and one capability crashing must not take down another.
- No plugin may claim it is "read-only", "isolated", "sandboxed", or "has no network access" unless the implementation and platform actually guarantee it.

## 7. Compatibility and upgrades

- Prefer additive changes: new fields, capabilities, or settings. Do not remove or rename existing keys.
- Contract versions evolve by compatibility: adding optional messages or fields is a minor bump; removing fields, changing semantics, or changing required fields is a major bump; an older Bridge must refuse an unknown major version instead of guessing.
- The client ignores unknown fields, but an unknown speech `setting_fields.key` makes the whole manifest fail to parse. Install with the current client before publishing.
- Keep deprecated fields readable and point to the migration in the description and diagnostics. Never silently remove user configuration.
- Updates preserve enabled state, project scope, credentials, and existing session bindings. A failed update keeps the last working version.
- An update that ships skill files may overwrite skill files the user edited; say so in the description. Never overwrite a same-name folder in the shared skill directory that the plugin does not manage.
- Do not depend on undocumented fields or internal behavior. Open an issue or PR before relying on a new field.

## 8. Failure and support

- Distinguish installed, enabled, configured, ready, and successfully used. A saved setting or a passing test is not a successful real turn.
- Errors should name the object, target, cause, and next step. Do not collapse network, auth, and configuration failures into "unavailable".
- Keep the last working configuration when a service fails. Do not silently switch providers or replay write operations.
- Logs and exported diagnostics must not contain secrets, tokens, or complete private files. Keep only what is needed to diagnose the problem.

## 9. Copy, icons, and localization

- Provide at least one language; any language is acceptable, and English or Chinese is not required. If you provide several, every user-visible name, description, help text, placeholder, and option must be complete in each; missing translations fall back to the default language.
- The index `description` is a one-line summary. The manifest `description` is full Markdown and should cover prerequisites, steps, data destination, and limitations.
- Avoid hype, rankings, or unverifiable marketing claims. Do not list a platform as supported before testing it.
- Links in the description must work and must match the current version.
- The icon is optional. Use a square image with no text that stays legible on light and dark backgrounds; a manifest may use a stable HTTPS URL or a package-relative path, while an index entry uses an HTTPS URL. Never use an expiring or authenticated URL.

## 10. Pre-release checklist

- [ ] ID, name, and version follow the rules; updates reuse the original ID.
- [ ] The current client parses the manifest or index, with no unknown required field or wrong type.
- [ ] No keys, tokens, private URLs, or author account details are committed.
- [ ] Only implemented and tested capabilities are declared.
- [ ] A clean target completes install, configure, test, and one real use.
- [ ] Failure paths show readable errors; the old configuration and version still work.
- [ ] Update, disable, and uninstall do not delete user sessions, project files, or external services.
- [ ] At least one language is complete for names, descriptions, field labels, and options; any additional languages are complete too.
- [ ] If an icon is provided, its URL or path works and the image is square with no text.
- [ ] Logs and diagnostics are redacted.
- [ ] Complete the extra checks in the capability guide.

## 11. Capability guides

- [Speech capability manifest guide](plugin-manifest-guide.md)
- [Agent runtime plugin guide](agent-runtime-plugins.md)
