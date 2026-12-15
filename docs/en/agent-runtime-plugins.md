# Agent Runtime Plugins: Authoring and Publishing Guide

Plugins are published through directory indexes and manifests. Omni Code shows
entries in the Plugin Center, and the connected Bridge installs, starts, or
connects the Agent. The client needs no extra plugin code.

`agent_runtime` is a generic capability: the plugin declares which `contract` it
implements and how to start or connect to it. The manifest has no `protocol`
field and does not pick a protocol by brand. Generic adapters use
`omni-agent-adapter/1`; ACP is implemented natively by the platform and uses
`acp/1`, with no adapter program.

The official adapters for Codex, Claude Code, and OpenCode are published as
ordinary plugins in the official index, using the same manifest and Adapter
Contract. The Bridge has no built-in provider or dedicated path for any Agent
brand. ACP is the exception: it is a generic protocol rather than an Agent
brand, the Bridge implements the `acp/1` client natively, and an ACP entry needs
no adapter installed. `codex`, `claude_code`, `opencode`, and `acp` stay
reserved as official IDs, so existing sessions and configurations keep pointing
at them.

## 1. The Adapter Contract

`capability_configs.agent_runtime` has two parts:

- `contract`: the version of the outbound contract the adapter implements.
  Currently `omni-agent-adapter/1`.
- Launch or connection details: `command` + `args` for a local process,
  `artifacts` for a downloadable program, or `endpoint` for a remote service.

The platform only checks the `contract` version. It does not care which
protocol the adapter speaks internally. The same adapter can use ACP, Codex
app-server, Claude stream-json, the OpenCode HTTP API, or a private protocol;
outbound, it only has to speak the messages in the contract.

### What the contract covers

`omni-agent-adapter/1` is a JSON-RPC 2.0 message set covering lifecycle,
sessions, turns, events, and approvals. ACP uses its own method set; see
"ACP: a platform-native contract" below.

| Direction | Message | Purpose |
| --- | --- | --- |
| platform → adapter | `initialize` | Exchange contract version, adapter version, and supported capabilities |
| platform → adapter | `session/list`, `session/new`, `session/load`, `session/resume` | List, create, load, and resume sessions |
| platform → adapter | `session/read`, `session/import` | Read a native transcript, or create an Omni session reference from `native_id` |
| platform → adapter | `session/fork`, `session/compact`, `session/configure` | Fork a session, compact context, or change model/mode/approval policy mid-session |
| platform → adapter | `models/list`, `commands/list`, `resources/list` | Model catalog, slash commands/prompts, and skills or MCP servers bundled with the runtime |
| platform → adapter | `goal/get`, `goal/set`, `goal/clear` | Read, set, pause/resume/complete, or clear the session goal |
| platform → adapter | `tasks/list`, `task/output`, `task/stop` | List session background tasks, read output tails, and stop one task |
| platform → adapter | `subagents/list` | List subagents in the session and their results |
| platform → adapter | `scheduled_tasks/list`, `scheduled_tasks/update` | List scheduled tasks, or run, pause, resume, edit, or delete one |
| platform → adapter | `turn/start`, `turn/cancel` | Start a turn, or cancel the running turn |
| platform → adapter | `turn/steer` | Add user input while a turn is running |
| platform → adapter | `turn/revert` | Truncate conversation context at a given turn |
| platform → adapter | `turn/ack` | Acknowledge consumed event sequence numbers for flow control |
| platform → adapter | `blob/read` | Read oversized event payloads in chunks |
| platform → adapter | `blob/write` | Upload attachments or large objects in chunks |
| adapter → platform | `turn/event` | Streamed output: text deltas, reasoning deltas, tool calls and progress, diffs, state changes |
| adapter → platform | `approval/request` | Ask for permission to run a command, write files, or access the network |
| platform → adapter | `approval/respond` | Return the chosen option, updated input, or expiry |
| both ways | `health`, `shutdown` | Liveness and shutdown |

Rules:

- `initialize` must return the contract version and capabilities; the platform
  only calls capabilities both sides support.
- `initialize` is bidirectional: the platform also sends its version, the item
  kinds it can render, the event size limit, and its approval UI capabilities;
  if the manifest's `contract` differs from the value returned by `initialize`,
  startup is refused.
- Undeclared capabilities are never called. Unknown messages and unknown events
  must be ignored, not treated as a reason to disconnect.
- `turn/event` carries `session_id`, `turn_id`, and a monotonically increasing
  `seq`; one session runs one turn at a time.
- `turn/start` carries `client_turn_id`; the adapter deduplicates within a
  window so a platform retry cannot produce a second turn.
- `turn/start` returns `turn_id` immediately and pushes events asynchronously;
  it must not wait for the turn to finish. If the session already has a running
  turn, return `busy`.
- `turn/steer` only applies to a running turn; with no running turn it returns
  `unsupported_action` and must not implicitly start a new one.
- `session/compact`, `session/fork`, and `turn/revert` are mutually exclusive
  with a running turn; when they would rewrite context, return `busy` instead of
  running concurrently.
- stdout carries protocol messages only, one JSON message per line. Logs and
  debug output go to stderr.
- Events must cover at least text deltas, reasoning, tool calls, approvals, and
  turn completion; `fork`, `compact`, `conversation_revert`, and similar
  features are declared separately as capabilities.
- Approvals are bidirectional. An adapter without approval support must handle
  authorization itself instead of mixing confirmation prompts into text
  events.

### Initialization and errors

`initialize` is capability negotiation, not a handshake ritual. The platform
sends `platform_version`, `contract`, `renderable_item_kinds`,
`max_event_bytes`, `approval_ui`, `blob`, `flow_control`, and
`reserved_commands`; the adapter returns its version, capabilities, and limits.
Both sides use the intersection and hide unsupported entry points.

Failures use a fixed `error.code`; never rely on human-readable text alone:

| Code | Meaning | Platform behavior |
| --- | --- | --- |
| `auth_required` | Login needed or token expired | Open the login card |
| `rate_limited` | Upstream rate limit | Show `retry_after_ms`, do not hammer retries |
| `context_length` | Context window exceeded | Suggest compaction or a new session |
| `model_unavailable` | Model unavailable or not entitled | Suggest another model or plan check |
| `unsupported_config` | Effort, attachment, or option unsupported | Keep the old configuration, no silent downgrade |
| `unsupported_command` | Command missing or unavailable in this state | Do not send it; show the reason |
| `stale_state` | The goal or list changed on another client | Refresh, then retry; never overwrite newer state |
| `unsupported_action` | The current state does not allow this action | Explain why and keep the existing state |
| `conflict` | An idempotency key or object is already claimed by a different request | Reject the new request, keep the existing object, explain the conflict |
| `permission_denied` | User or policy denied | Show the denial reason |
| `tool_failed` | Tool execution failed | Allow retrying the tool or continuing |
| `cancelled` | Cancelled | Keep content already produced |
| `busy` | The session already has a running turn | Offer wait, cancel, or `turn/steer` |
| `unavailable` | Launch command missing, endpoint unreachable, or service temporarily unavailable | Show diagnostics and a retry entry; back off, never retry forever |
| `timeout` | Waiting for a response, event, or terminal event timed out | Mark interrupted and keep produced content; terminate the process if needed |
| `protocol_error` | Frame invalid, oversized, or missing required fields | Drop the frame and record it; repeated occurrences mean an incompatible adapter |
| `contract_mismatch` | Manifest contract differs from `initialize`, or the version is unsupported | Refuse to start, show both versions, do not mark ready |
| `resource_exhausted` | Disk, memory, process count, output buffer, or quota exhausted | Reject the operation or end the turn, explain the limit, never partially write |
| `not_found` | Session, task, approval, or blob does not exist | Refresh and retry; never recreate an object from a stale ID |
| `crashed` | Adapter or child exited | Mark the session for inspection, never fake completion |
| `internal` | Unclassified | Show a diagnostic ID and log entry point |

`error` also carries `retryable` and `message`; `message` is for logs and
diagnostics, while UI copy is localized from `code`. An unrecognized `code` is
shown as `internal` with the original code and diagnostic ID preserved; the
client must not crash.

### Failure classes and recovery

Error codes alone do not decide what happens. Each situation below determines
whether to retry, whether to synthesize a terminal event, and what to keep:

| Situation | Detection | Handling |
| --- | --- | --- |
| Command missing, not executable, or wrong architecture/dynamic libraries | Fails at launch | `unavailable`; show the actual command and stderr tail, no automatic restart |
| Process exits before `initialize`, or crashes repeatedly | No response or non-zero exit | Bounded backoff restart; then `crashed`, stop automatic restarts, keep diagnostics |
| `initialize` timeout, contract mismatch, or invalid capability fields | Timeout or validation failure | Do not mark ready; return `contract_mismatch` or `protocol_error`, keep the old install |
| HTTP endpoint unreachable, TLS failure, or 401/403/429/5xx | Connection or status code | 401/403 become `auth_required`/`permission_denied`; 429 honors `Retry-After`; network and 5xx back off as `unavailable` with a cap |
| Non-JSON stdout, oversized line, missing `id`, or duplicate response | Frame validation | Drop and count the frame; past the threshold, end the turn with `protocol_error` |
| Duplicate events, a gap, or `seq` regression | Sequence validation | Drop duplicates; replay when possible, otherwise mark interrupted; never guess missing content |
| Process alive but silent, heartbeats missing | Heartbeat timeout | Probe with `health`; if still unresponsive, terminate and synthesize `interrupted` |
| Retry after a lost `turn/start` response | Same `client_turn_id` | Return the same `turn_id`; the same key with different input returns `conflict`, never start a second turn |
| `turn/cancel` races natural completion, or is repeated | A terminal state already exists | Return the current terminal state idempotently; the first terminal state wins, never turn completed into cancelled |
| No one answers an approval, all clients are offline, or a response arrives late | `expires_at` | Stay pending until expiry, then `expired`; drop late responses, never auto-allow |
| Blob missing, digest mismatch, or incomplete chunks | Read validation | Mark truncated or failed and offer retry; never splice bad content into the conversation |
| Disk full, no write permission, or a process/memory/output limit | Resource check | `resource_exhausted`; keep the old install or version, never partially write |

All timestamps use RFC 3339 UTC. Base `expires_at`, `retry_after_ms`, and
timeouts on the platform clock with a fixed grace period; do not require the
Bridge, client, and adapter clocks to agree.

### Event model

`turn/event` is only an envelope. Events use the types below; an unknown `kind`
must be ignored safely, but `turn/completed` is fixed and must not be extended
away:

| Event | Key fields |
| --- | --- |
| `item/started`, `item/updated`, `item/completed` | `item.id`, `item.kind`, `item.parent_id`, `item.status` |
| `item/delta` | `item_id`, `channel`: `text`, `reasoning`, `stdout`, `stderr`, `diff` |
| `diff/updated` | The whole-turn unified diff; the `diff` channel in `item/delta` covers one file only |
| `turn/completed` | `status`: `completed`, `cancelled`, `failed`, `interrupted`; `failed` and `interrupted` carry `error.code` |
| `turn/heartbeat` | Liveness during long-running tools |
| `context/compacted` | `replaced_turn_ids`, optional summary |
| `commands/updated` | A whole-list replacement of commands with a monotonic `revision` |
| `goal/updated`, `tasks/updated`, `subagents/updated` | Whole-list session-state snapshots with a monotonic `revision` |
| `scheduled_tasks/updated` | Whole-list scheduled-task snapshots with a monotonic `revision` |
| `modes/updated` | Current permission, plan, or collaboration mode |
| `usage/updated` | Tokens, cost, quota |
| `rate_limit` | `retry_after_ms`, `scope` |

`item.kind` covers at least the types listed under "Tools, progress, and diffs"
below. The platform renders by `kind`; unknown kinds get a generic card and must
not be dropped.

`turn/completed` is the only terminal event: after it, only logs may follow—no
`item/*`, `diff/updated`, or approval events. On cancellation, resolve pending
approval requests as `cancelled` first, then emit the terminal event. When the
adapter disconnects, its process exits, or the terminal event times out, the
Bridge synthesizes `turn/completed {status:"interrupted"}`; the UI must never
stay in "thinking" indefinitely.

Events for a turn must follow the `turn/start` response. Events that arrive
after a lost response must not be attributed to the previous turn; the platform
buffers or drops them by `client_turn_id` and records a diagnostic. Events for
the same turn that arrive after `turn/completed` are dropped and must not rewrite
the displayed result.

A client disconnect is not a cancellation: the adapter keeps running to a
terminal state, and the platform catches up by sequence after reconnect. Only an
explicit user cancel, a policy stop, or resource exhaustion ends the turn.

### Slash commands

The `commands` capability is optional, and partial support is allowed: every
entry returned by `commands/list` must actually run. Do not list commands you
cannot execute; the platform will not fill in placeholders.

Platform commands (for example `/fork` when the runtime declares the `fork`
capability) are injected by the platform and do not come from `commands/list`.
Do not declare a command with the same name; the platform command wins.

```json
{
  "revision": 3,
  "commands": [
    {
      "name": "review",
      "description": "Review the current changes",
      "argument_hint": "[path]",
      "source": "prompt",
      "available": "idle",
      "accepts_arguments": true
    }
  ]
}
```

| Field | Constraint |
| --- | --- |
| `revision` | Monotonically increasing. `commands/updated` replaces the whole list, never a delta; discard older revisions. |
| `name` | No leading `/`; matches `^[a-z0-9][a-z0-9._-]{0,63}$`; unique within the list. The UI shows it as `/name`. |
| `description` | Required, single line; shown directly in the command menu. |
| `argument_hint` | Optional, such as `[path]`; input hint only, never parsed. |
| `source` | Optional: `agent`, `prompt`, or `plugin`; grouping only. |
| `available` | Optional: `always`, `idle`, or `turn`; defaults to `idle`, meaning available when no turn is running. |
| `accepts_arguments` | Optional, defaults to `true`; when `false`, the UI does not attach arguments. |

To invoke a command, `turn/start` carries
`command: {"name": "review", "arguments": "src/"}`. `arguments` is an opaque
string; the platform never parses it. Prompt commands are expanded by the
adapter before reaching the underlying Agent. If a command does not exist or
cannot run, return `unsupported_command`; never send the command as ordinary
text.

Platform commands do not go through the adapter. `reserved_commands` in
`initialize` lists the reserved names; an adapter must not use them. On a
collision the platform hides the plugin entry and records a diagnostic instead
of overriding silently.

### Tools, progress, and diffs

Each tool call becomes one item, regardless of Agent brand. Start, updates, and
completion share the same `item.id`.

Shared fields: `id`, `kind`, `status` (`pending`, `running`, `completed`,
`failed`, `cancelled`), `title`, `parent_id`, `started_at`, `completed_at`, and
`extensions`.

| kind | Required content |
| --- | --- |
| `command` | `command`, `cwd`, `exit_code`; stdout/stderr use the `stdout`/`stderr` channels of `item/delta` |
| `file_change` | `changes[]`, each with `path`, `change_kind` (`add`, `update`, `delete`, `rename`), `old_path`, `diff`, `additions`, `deletions`, `binary`, `applied` |
| `mcp_tool` | `server`, `tool`, `input`, `output` |
| `web_search` | `query`, `results[]` |
| `plan` | `steps[]`, each with `text`, `status` |
| `subagent` | `agent`, `task`, `status`, attached to its parent through `parent_id` |
| `message`, `reasoning` | Text deltas; reasoning may carry an effort level |

Rules:

- Put the native tool name in `extensions.native_name` and use a human-readable
  `title`. The platform groups by `kind`; it does not merge same-named tools
  across Agents.
- `status` only moves forward; never return from completed to running. Report
  progress with `item/updated` instead of creating a new item per update.
- Streaming is optional: sending only `item/completed` with no `item/delta` is
  valid support. The platform must not assume deltas exist.
- When tool output exceeds the event limit, store it as a blob and put
  `blob_id`, `sha256`, `size`, and `media_type` in the event; the UI shows a
  truncation notice and an expand action.
- An unknown `kind` renders as a generic card with `title`, `status`, and
  `output`; never drop the event.

**Diffs.** `file_change.changes[].diff` is that file's unified diff
(`--- a/...`, `+++ b/...`). A `diff` channel in `item/delta` carries only newly
added hunks as a streaming preview; `item/completed` must carry the file's
complete unified diff, and the platform treats the completed value as
authoritative. A turn may also send `diff/updated` with a monotonically
increasing `revision`; the last snapshot before `turn/completed` wins. Without
`diff/updated`, the platform aggregates `file_change` items.

`applied` records whether the change reached the workspace: `applied`,
`not_applied`, or `partial`, with `apply_error` on failure. Renames carry
`old_path`; deletions carry only the deleted path; binary files set
`binary: true` and omit the text diff, so the UI shows file metadata. With only
a file list and no diff, show the changed-file list rather than inventing a
diff.

File revert remains the Bridge's job, using per-turn snapshots; the adapter
reports diffs and application state only and does not perform the undo.

How the client turns these items into cards, expands them, and truncates them
is defined by the product spec
[SR-01 Session content and tool cards](https://github.com/omni-stream-ai/omni-code/blob/main/docs/product-spec/session-items.md#sr-01-渲染回合内容与工具调用).
This guide defines data and commands only; visual rules are not part of the
contract.

### Approvals

Approvals are not booleans. Codex offers `accept`, `acceptForSession`, and
`cancel` (`omni-code-bridge/src/adapter.rs:5403`), and Claude and OpenCode have
their own scopes and edit-before-approve flows. The contract must preserve them:

| Message | Fields |
| --- | --- |
| `approval/request` | `approval_id`, `turn_id`, `kind` (`command`, `file_change`, `network`, `tool`, `client_operation`), `proposal`, `options[]`, `expires_at` |
| `approval/respond` | `approval_id`, `decision_id`, optional `updated_input`, `reason` |

Each entry in `options[]` carries `id`, `label`, `scope` (`once`, `session`,
`always`), and `risk`. The platform renders them as given and does not invent
"allow once" or "always allow"; the adapter maps the choice back to the native
decision. On timeout the platform replies `expired`, late responses are
dropped, and repeated responses for one `approval_id` must be idempotent.

Approval happens in exactly one place: the adapter maps native approvals into
the contract, and the Bridge does not gate the same action a second time. ACP
client-side operations such as `fs/write_text_file` and `terminal/create` use
the same approval path.

Approval responses are bound to `session_id` and `turn_id`; responses from
unauthorized clients or expired turns are dropped, and the first valid response
wins. Cancelling a turn resolves every pending approval as `cancelled` instead
of leaving it in the UI waiting for a click.

### Sessions, history, and configuration

| Message | Purpose |
| --- | --- |
| `session/list` | Accepts `cursor`, `limit`, and `source` (`omni`, `native`, `all`); returns `session_id`, `native_id`, title, `cwd`, and update time |
| `session/read` | Read a session transcript page by page, for imported local sessions |
| `session/import` | Create an Omni session reference from `native_id` and `cwd`, to attach sessions the user created in a CLI |
| `session/load` | Restore by ID; return `resumable: false` with a reason instead of pretending success |
| `session/resume` | Continue an existing session with the next turn; may be unavailable after an Agent restart or version change |
| `session/fork` | Fork from a session or a specific `at_turn_id`; a missing position returns `not_found`, and only an implementation without positional forking falls back to the end and says so |
| `session/compact` | Compact context on request, optionally with instructions; emits `context/compacted` when done |
| `session/configure` | Switch model, reasoning effort, mode, and approval policy at the session level |

`session/new` carries the full configuration once: `cwd`, `model`,
`reasoning_effort`, `approval_policy`, `sandbox`, `mcp_servers`, `skills_dir`,
and an environment whitelist. `turn/start` only overrides per-turn values such
as model, effort, and attachments. Unsupported models or effort levels return
`unsupported_config`; never degrade silently.

#### Sandbox, network, and approval

`sandbox` must be `workspace-write` (the default), never
`danger-full-access`: even with fully automatic approval, `workspace-write`
keeps the filesystem boundary and only permits writes under `cwd` and the
writable roots.

Do not inject `CODEX_SANDBOX_NETWORK_DISABLED=1` when launching an Agent from
the host. That variable marks a managed sandbox that disabled every socket at
the seccomp layer, including loopback (even `127.0.0.1` is unreachable), and
configuration cannot restore it; work that depends on local sockets (such as
`op` design-check, Xvfb, or PNG export) fails outright.

To allow network inside the sandbox, configure on the host
`~/.codex/config.toml`:

	[sandbox_workspace_write]
	network_access = true

Keep the CLI approval policy at `on-request`. Bridge's `auto` and `smart`, as
well as an external `never`, all map to `on-request`; for unattended runs let
Bridge auto-approve instead: `Auto` accepts directly, `Smart` uses the
acceptance scope, command allowlist, or an AI review. A plugin must never start
a session with approval set to `never`, and must not trade approval for
`danger-full-access`.

When `session/fork` cannot find the requested `at_turn_id`, return `not_found`.
Forking from the end is only for implementations that do not support positional
forking, and the result must say so; never conflate the two.

Both `turn/start` and `turn/steer` take an item array: `text`, `image`, and
`file`; attachments carry `blob_id`, `media_type`, and `name`. Plain text uses
the same structure, so attachments do not need a separate field set.

`session_id` is generated by Omni and stays stable forever; `native_id` is the
Agent's opaque ID. Uniqueness is `(plugin_id, native_id)`; never assume IDs from
different Agents cannot collide. After an update or reinstall, reuse `native_id`
when possible; if it no longer matches, keep the old session read-only instead
of inventing a new ID.

If the `cwd` was deleted or moved, `session/load` returns `resumable: false`
with the reason and the original path; it must not switch directories and
pretend to resume. If another Omni session already references the same
`(plugin_id, native_id)`, return the existing session or `conflict`; never
create two bindings for one native session.

History has two sources, and the roles must be explicit: the Agent's native
store is authoritative for model context, while the Bridge database is
authoritative for the UI transcript. Every message carries `turn_id` and
`item_id`; resume reconciles by ID and never replays native history as new
messages. Compaction emits `context/compacted`, and the platform collapses the
replaced range.

`revert` is two different operations: conversation revert is `turn/revert`,
where the adapter truncates context at a given turn; file revert is performed by
the Bridge from per-turn snapshots, with the adapter only reporting diffs.
Before reverting files, verify the current file hashes match the end-of-turn
snapshot and refuse or ask the user to resolve conflicts otherwise. Relying on
Agent `file_change` events alone is not enough, because shell edits never appear
there. Validate every target file before writing; if a write fails midway,
restore the pre-revert snapshot instead of leaving a half-written file. Report
locked files, missing write permission, or paths that resolve outside the
project one by one; never skip them silently.

When a plugin is disabled or uninstalled, `session/list` and `session/read` may
be unavailable. The Bridge caches transcripts it has already seen and marks
native history as unavailable instead of deleting sessions or showing them as
empty; uninstalling must not delete the Agent's own data directory.

### Goals, background tasks, and subagents

All three are session-scoped state, not turn events. They are declared as the
`goal`, `background_tasks`, and `subagents` capabilities. An undeclared entry
point stays hidden; a declared but empty list collapses the entry. Never merge
the two into "unavailable".

| Message | Purpose |
| --- | --- |
| `goal/get` | Returns `objective`, `status`, `revision`, and optional `usage`; returns `null` when no goal exists |
| `goal/set` | Sets the objective or changes status through `objective`, `status` (`active`, `paused`, `complete`), and `expected_revision`; conflicts return `stale_state` |
| `goal/clear` | Clears the goal and carries `expected_revision` |
| `tasks/list` | Returns `revision` and `tasks[]`: `id`, `kind` (`terminal`, `process`, `job`), `title`, `command`, `cwd`, `status`, `started_at`, `can_stop` |
| `task/output` | Reads a task's output tail by `task_id`: `cursor`, `output`, `truncated`, `next_cursor`; full history is not required |
| `task/stop` | Stops the specified task and returns its final status; it affects that task only |
| `subagents/list` | Returns `revision` and `subagents[]`: `id`, `name`, `role`, `status`, `result`, `parent_item_id` |

`goal.status` is `active`, `paused`, `blocked`, `complete`, or `usage_limited`;
`blocked` and `usage_limited` are read-only and must not be reset by a restart.
`tasks[].status` is `running`, `completed`, `failed`, or `stopped`.
`subagents[].status` is `running`, `completed`, `failed`, or `cancelled`.

Rules:

- Session-scoped objects do not disappear on `turn/completed`. A background
  task may outlive several turns and ends only when the user stops it, the
  process exits, or the session closes.
- A background task is not a foreground `command` item: foreground commands
  belong to a turn, background tasks belong to the session. Cross-reference
  them through `extensions` when needed, but never reuse the same ID.
- Goal edits use `expected_revision` for optimistic concurrency. Only an idle
  session may edit; a running turn returns `busy`. When two clients race, the
  later writer gets `stale_state` and must refresh before retrying.
- A `subagent` item shows one call; `subagents/list` is the session-level
  inventory. Align the two by `id`.
- Lists may return only active entries or paginate; the platform must not
  assume it receives all history at once.
- Only an output tail is guaranteed. When `truncated: true`, say "showing the
  most recent part" instead of presenting it as complete output.
- `tasks/updated` signals state changes only and carries no full output; read
  output incrementally through `task/output` and its `cursor` instead of
  stuffing large logs into events.
- When the platform cannot infer a state, treat it as read-only and do not
  offer stop or edit actions.

### Scheduled tasks

Scheduled tasks belong to the plugin and the Bridge host, not to a single
session. They are declared as the optional `scheduled_tasks` capability. The
Agent's native scheduler or the adapter owns the tasks; the Bridge only
discovers them, displays them, and forwards actions listed in `actions`.

| Message | Purpose |
| --- | --- |
| `scheduled_tasks/list` | Returns `revision`, `incomplete`, and `tasks[]`; an empty list is valid and must not be reported as an error |
| `scheduled_tasks/update` | Runs `run`, `pause`, `resume`, `edit`, or `delete` for a `task_id`; carries `expected_revision` and returns `stale_state` on conflict |

| Field | Constraint |
| --- | --- |
| `id` | Unique and stable within the plugin; optional `native_id` locates the task in the Agent's own UI |
| `name` | Display name, single line |
| `schedule` | Native expression such as cron or RRULE; the platform shows it verbatim and does not parse it |
| `timezone` | Optional IANA name; defaults to the Bridge host time zone |
| `project_id`, `cwd` | Optional; the project or directory the task runs in |
| `prompt` | Optional; a summary of what the task sends when it fires |
| `status` | `active`, `paused`, `running`, `completed`, `failed`, or `unknown` |
| `next_run_at`, `last_run_at` | Optional RFC 3339 timestamps |
| `last_session_id` | Optional Omni session for the latest run, only when the adapter can link one |
| `actions` | Subset of `run`, `pause`, `resume`, `edit`, and `delete` supported for this task; an empty array means read-only |

Rules:

- Read-only is valid: with `actions: []`, show the task and point users to the
  Agent's own UI; do not render buttons that cannot work.
- Lists may be partial or paginated. `incomplete: true` must say that some tasks
  may be missing; a read failure must never look like "no tasks".
- `scheduled_tasks/update` only forwards an action; the adapter maps it to the
  native scheduler. Return `unsupported_action` or the applicable error on
  failure instead of pretending success.
- Re-running an active task returns `busy`; `delete` or a schedule-changing
  `edit` must stop it first or ask the user to confirm, never leave it running
  after it disappears from the list.
- Whether a run produces a visible Omni session is the adapter's decision. Fill
  `last_session_id` only when a session can be linked; otherwise update status
  only and never fabricate a session.
- Tasks and their state persist on the Agent or host side; a Bridge restart must
  not lose them, and uninstalling a plugin must not delete the Agent's own task
  definitions.

Built-in runtimes currently implement it like this:

| Runtime | Source | `actions` |
| --- | --- | --- |
| Claude Code | `<project>/.claude/scheduled_tasks.json` | `edit`, `delete` |
| Codex | `$CODEX_HOME/automations/<dir>/automation.toml`; `codex app-server` has no scheduled-task RPC itself | `edit`, `pause`/`resume` |
| OpenCode, Pi | no native scheduler, so they use the Bridge fallback below | — |
| Bridge fallback | `~/.omni-code/scheduled_tasks.json` (override with `OMNI_CODE_HOME`); five-field cron | `run`, `edit`, `pause`/`resume`, `delete` |

Running a Codex automation on demand and deleting it stay in the Codex app;
ACP has no scheduled tasks.

For runtimes without a native scheduler the Bridge supplies its own fallback,
modeled on Claude Code's `CronCreate`/`CronList`/`CronDelete`: tasks are stored
with the Bridge in `~/.omni-code/scheduled_tasks.json`, never in the user's
project, and when one fires the Bridge starts a new session for the task's
`project_id` with its `runtime` and sends the stored prompt, recording
`last_session_id`, `last_error`, and `next_run_at`. One-shot tasks become
`completed` after firing; recurring tasks compute the next slot.

The Bridge exposes this capability through two endpoints: `GET /v2/scheduled-tasks`
returns tasks per source with `actions` (an empty array when the runtime does
not declare `scheduled_tasks`, so clients fall back to pointing at the Agent's
own UI) and returns the `codex`, `claude`, and `bridge` sources;
`POST /v2/scheduled-tasks/{codex|claude|bridge}` forwards `task_id`, `action`,
and optional `project_id`, `name`, `schedule`, `prompt`, and
`expected_revision` to `scheduled_tasks/update` (the `bridge` source is handled
inside the Bridge), mapping adapter error codes to 400, 404, 409, or 504. The
`bridge` source also accepts `create` with `project_id`, `runtime`, `schedule`
(a five-field cron expression), `prompt`, and optional `recurring` (defaults to
`true`).

Sessions can create these tasks too. Codex sessions receive an
`mcp_servers.omni-schedule` `-c` override and OpenCode sessions receive the
server in `session/new`'s `mcpServers`; both launch the same Bridge executable
with `mcp-scheduled`. The Bridge pins the project and runtime in the
environment, so a model can only pass `schedule`, `prompt`, and `recurring` and
cannot schedule work for another project. The tools are `schedule_create`,
`schedule_list`, `schedule_update`, `schedule_delete`, `schedule_pause`,
`schedule_resume`, and `schedule_run`; `schedule_run` only sets `next_run_at` to
now and lets the 30-second tick start the session. Claude Code keeps its native
scheduler and is not given these tools; Pi and ACP have no injection point and
can only create tasks from the management panel. Creation is limited to 30
tasks per project, 8000-character prompts, and a ten-minute minimum interval.

### Flow control and payload size

- Keep a single event at or below 256 KiB. For tool output, diffs, and file
  contents above that, write a blob and put only `blob_id`, `sha256`, `size`,
  and `media_type` in the event; the platform reads it in chunks with
  `blob/read`. The adapter owns the blob until at least the end of the turn; if
  a read fails, the platform shows a truncation notice instead of silently
  dropping content.
- The reverse direction needs `blob/write`: the platform uploads user
  attachments in chunks with `sha256` and total size, and the adapter returns a
  `blob_id` for the attachment list in `turn/start`. Never pass only a local
  path, because a remote HTTP adapter cannot read the Bridge host's files.
- Adapters may coalesce text deltas within a short window (negotiated in
  `initialize` or a Bridge default); the platform must not assume one event per
  token.
- The platform periodically sends `turn/ack {seq}`; when unacknowledged events
  exceed the window, the adapter pauses reading child output so a slow client
  cannot stall the Agent.
- Flow control is optional: the adapter declares `flow_control` in
  `initialize`; without it, the platform reads at a fixed rate and caps the
  per-turn buffer.
- Client-facing SSE throttling, text coalescing, slow-consumer disconnects, and
  replay belong to the Bridge. Adapters must not emit at the UI refresh rate or
  drop semantic events because a client is slow.
- Adapters only slow the upstream path: coalesce deltas, honor the `turn/ack`
  window, and pause or reduce output when the Bridge reads slowly. HTTP SSE
  carries a stable `id` per event and supports `Last-Event-ID`; keep
  unacknowledged events for the retention window, and when it is exceeded close
  the stream and let the Bridge mark a gap instead of silently skipping.
- SSE comment heartbeats only keep the connection alive and do not advance
  `seq`; `turn/heartbeat` means the turn is still alive. Neither replaces
  `turn/completed`.
- Batch intervals, body limits, retention windows, and reconnect backoff come
  from `initialize` negotiation or Bridge defaults, never hard-coded in the
  manifest.
- Truncation must be explicit; never drop a middle segment silently.
- `extensions`, stderr, and tool arguments may contain secrets; redact before
  persisting, forwarding to clients, or writing logs. Clients treat unknown
  extensions as plain text and never render them as HTML.

### Process and environment

- Start adapters with the login-shell environment, or inject the PATH found by
  `environment_probe`; otherwise `claude` and `codex` under nvm, mise, or pyenv
  will not resolve.
- On Windows, resolve PATHEXT and `.cmd` shims, and kill the whole process tree
  with a Job Object on cancel.
- Adapters must keep draining stderr, with a ring buffer and redaction; a full
  stderr pipe blocks the child process.
- After `turn/cancel`, the adapter stops scheduling, kills child processes,
  drains output, and emits `turn/completed {status:"cancelled"}` before the
  timeout; if it misses the timeout, the Bridge kills the process and
  synthesizes the terminal event.
- The adapter exits when stdin closes; the Bridge cleans up stale process
  records on startup. Repeated crashes restart with backoff; auth failures do
  not retry.
- Emit `turn/heartbeat` during long silences; repeated missed heartbeats mean
  unresponsive, not "still thinking".
- The adapter declares `process_scope` (`shared` or `per_session`) and
  `max_concurrent_turns`. A `shared` process crash affects every session it
  hosts, so the Bridge marks each one and attempts resume; `per_session` gives
  better isolation at higher startup cost.
- During a plugin update, do not swap the binary under a running turn; new
  sessions use the new version, and old sessions are reclaimed after they
  finish. A failed update keeps the old version, and rollback must guarantee the
  old version can open sessions written by the new one.
- Disabling a plugin blocks new turns but does not cancel a running turn; the
  user may cancel explicitly. Uninstall requires confirmation and removes
  adapter files only after the turn finishes or is cancelled; never swap or
  delete them while a turn is running.
- Set an idle shutdown, memory and child-process limits, and a maximum single
  tool output; otherwise one runaway Agent can take down the Bridge host.

### Capability declarations

The capabilities returned by `initialize` decide which features the platform
shows. Beyond the core capability, the features official Agents need are also
declared as capabilities; the platform renders by capability, not by brand:

| Capability | Provides |
| --- | --- |
| `diff` | Structured file changes and whole-turn diffs; per-file diffs alone are acceptable |
| `reasoning` | Reasoning deltas and reasoning effort levels |
| `model_catalog` | Model list, default model, and available effort levels |
| `fork` | Fork an existing session |
| `compact` | Context compaction |
| `conversation_revert` | Truncate conversation context at a given turn |
| `commands` | Slash commands, prompt catalog, and updates; a subset of commands is acceptable |
| `goal` | Read, set, pause/resume/complete, and clear a session goal |
| `background_tasks` | Session background task list, output tails, and stop |
| `subagents` | Session-level subagent inventory and results |
| `scheduled_tasks` | Scheduled-task list and optional actions |
| `steer` | Add user input while a turn runs |
| `modes` | Permission, plan, or collaboration mode switching |
| `usage` | Tokens, quota, and cost |
| `auth` | Login state, login entry point, and expiry handling |
| `approval_policy` | Approval options, remembered choices, and timeout policy |
| `attachments` | Image and file input |
| `mcp`, `skills` | MCP server and bundled skill configuration |
| `resources` | Bundled skills and MCP server inventory reported through `resources/list` |

`resources/list` returns `{ "revision", "skills": [...], "mcp": [...] }`. Each skill has `name`, `description`, and `path`; each MCP entry has `name` and `config`. Both may include `source`, `source_name`, and `enabled`. The Bridge only aggregates the inventory and labels its source; it does not scan any Agent's plugin installation directory. A missing `source` defaults to `plugin`.

File revert is deliberately not an adapter capability: the Bridge performs it
from per-turn snapshots and diffs, without requiring the Agent to support
rollback. That keeps file undo safe even for Agents that only run a shell.

`auth` requires platform involvement; the adapter does not draw its own UI. The
adapter owns the login state machine, polling, and credential storage; the
platform renders a generic login card. Contract messages:

| Message | Purpose |
| --- | --- |
| `auth/status` | Return `unauthenticated`, `pending`, `authenticated`, or `expired`, plus an account label, expiry, and any active `login_id` |
| `auth/start` | Begin login and return `login_id` plus `kind`: `browser` (open a URL), `device_code` (URL + user code + polling interval), `code_paste` (paste an authorization code), or `api_key` (reuse the settings form) |
| `auth/event` | Adapter pushes `pending`, `authorized`, `failed`, or `expired` for a `login_id` |
| `auth/required` | Notify the platform that a token expired mid-turn, with `turn_id` |
| `auth/cancel`, `auth/logout` | Cancel login by `login_id`, or sign out the current account |

The platform opens the browser, shows and copies the user code, displays waiting
and failure states, and offers retry; the adapter never opens windows or starts a
GUI. The adapter runs on the Bridge host while the user may be on another
machine: a `browser` flow with a localhost callback only works on the same
machine, so a remote Bridge should prefer `device_code` or have the platform
forward the callback.

The adapter stores its own credentials; the platform stores only login state.
API keys the user enters directly under **Configure** are still stored by the
Bridge and injected through environment variables. Both can coexist.

When a token expires mid-turn, the adapter refreshes it first; if refresh fails
it emits `auth/required` and the turn ends as `failed` with
`error.code="auth_required"`, keeping content already produced. With multiple
clients, the Bridge shows the login card on one client, preferring the one that
started the turn, and broadcasts state to the others; repeated responses for one
`login_id` must be idempotent.

Undeclared capabilities have no entry point and receive no requests. New
capabilities extend the contract version; adapters must not invent UI events the
platform does not understand.

### Transport

- stdio: a process started from `command` or `artifacts`, with one JSON message
  per line. This is the primary form.
- HTTP: a service at `endpoint`, suited to remote services that cannot run a
  process on the Bridge host. Three entry points are defined:
  - `POST {endpoint}/rpc` sends a JSON-RPC request and returns its result.
  - `GET {endpoint}/events?session_id=...` subscribes to events; each SSE
    message carries an increasing `id`, and reconnects use `Last-Event-ID`.
  - Approvals, cancellation, and `turn/ack` still use `/rpc`.
  - Events are ordered per session; auth uses Bearer; body limits, heartbeat
    intervals, and reconnect backoff belong in the contract, not in
    implementation conventions.

Both transports carry the same message bodies, so an adapter does not need a
second model for HTTP.

### ACP: a platform-native contract

ACP is not an Agent brand; it is a generic editor-to-agent protocol. The Bridge
implements the `acp/1` client directly, so an ACP entry needs no adapter program
and adds no process:

```json
"capability_configs": {
  "agent_runtime": {
    "contract": "acp/1",
    "command": "opencode",
    "args": ["acp"]
  }
}
```

`command`, `args`, `artifacts`, and `endpoint` mean the same as for the generic
contract. ACP has no separate auth messages; login is handled by the underlying
Agent, and the platform only shows connection state.

ACP Agents also call back into the client for `fs/read_text_file`,
`fs/write_text_file`, `terminal/create|output|wait_for_exit|kill|release`, and
`secretStorage/*`. The Bridge, as the ACP client, must implement them; file
writes and terminal creation follow the approval policy. `acp/1` is the
manifest-level contract identifier; the actual version is negotiated through
ACP `initialize`'s `protocolVersion`, and an incompatible pair must refuse to
start.

Reads need scoping too: `fs/read_text_file` defaults to the project directory,
and out-of-tree reads require user confirmation instead of passing because they
are "read-only". `secretStorage/*` is namespaced per plugin so one ACP Agent
cannot read another plugin's secrets. The platform sends ACP
`session/set_model` when the model changes; mode changes and
`available_commands_update` map to `modes/updated` and `commands/updated`.

ACP's feature boundary comes from the protocol: it has sessions, prompts,
streaming updates, and permission requests, but no fork, reasoning deltas,
diffs, approval timeouts, or goal, background-task, subagent, and scheduled-task
inventory. Those entry points stay hidden. When full capabilities are needed,
write an `omni-agent-adapter/1` adapter instead.

Not every ACP Agent supports `session/load` or session listing; the adapter
must say so in its capabilities, and the platform hides unavailable entry
points instead of assuming ACP always has a full session model.

### What the contract is not

It is not ACP. ACP covers only the editor-to-agent session and prompt layer; it
has no fork, reasoning deltas, diffs, or approval timeouts. Using ACP as the
only contract would force Codex and Claude Code to degrade. It is not the Codex
app-server either: copying those method names amounts to requiring every other
Agent to become Codex first.

Keep the contract thin: lifecycle, sessions, turns, event envelopes, approvals.
Protocol-specific content goes into the event's `extensions` field and is
passed through unchanged when the platform does not understand it. That way the
adapter performs one semantic mapping, instead of translating the native
protocol into a unified model for the platform to translate back.

### Does this add a forwarding hop?

Codex, Claude Code, OpenCode, and community Agents all go through an adapter, so
there is exactly one local message forward. ACP connects through the Bridge's
native client and adds no process. Beyond that there is no special "official
direct" path and no brand-specific second implementation. The forward only does
framing and lifecycle management; it does not change event semantics. The real
protocol conversion happens inside the adapter, exactly once.

The added cost is local JSON reading and writing, on the order of microseconds
to milliseconds, not a bottleneck. The real cost is version drift: when Codex
app-server adds fields or Claude stream-json changes an event, the adapter has
to follow. Version negotiation in `initialize` and tolerance for unknown events
contain that, rather than an all-encompassing protocol that never changes.

### Example: a local adapter

```json
{
  "schema_version": 1,
  "id": "example-agent",
  "name": "Example Agent",
  "version": "1.0.0",
  "description": "Connect Example Agent through the Adapter Contract",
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

The adapter reports its capabilities in `initialize`; the platform uses them to
decide whether to show fork, compact, conversation revert, commands, modes, and
similar entry points.

### Example: wrapping a native protocol

An Agent backed by Codex app-server, Claude stream-json, or a private protocol
publishes the same shape and only changes its launch arguments:

```json
"capability_configs": {
  "agent_runtime": {
    "contract": "omni-agent-adapter/1",
    "command": "my-agent-adapter",
    "args": ["--backend", "stream-json"]
  }
}
```

There is no `protocol` in the manifest. Which protocol the adapter uses
internally, and how it starts the underlying Agent, is an implementation
detail.

## 2. Writing the manifest

The `manifest.json` below registers an `example-agent-adapter` command already
present on the Bridge host. To switch to a downloadable program or a remote
service, change only the launch or connection fields; `contract` stays the same.

```json
{
  "schema_version": 1,
  "id": "example-agent",
  "name": "Example Agent",
  "version": "1.0.0",
  "description": "Connect Example Agent through the Adapter Contract",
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

| Field | Constraint |
| --- | --- |
| `schema_version` | Required; currently `1`. |
| `id` | Required; matches `^[a-z0-9][a-z0-9._-]{0,63}$`, at most 64 characters. `codex`, `claude_code`, `opencode`, and `acp` are reserved IDs. |
| `name` | Required, non-empty; at most 200 bytes. Prefer declaring display localization in the directory entry. |
| `version` | Required, non-empty; at most 64 bytes. Semantic versions are recommended; the Plugin Center prompts for an update when the version string differs, without comparing order. |
| `description` | Optional; describe the integration and prerequisites. |
| `tags` | Optional string array; used only for search and grouping. |
| `capabilities` | Required; must include `agent_runtime`. |
| `capability_configs` | Required; put `contract` and the launch or connection settings under `agent_runtime`, never at the top level. |

Shared fields such as `icon`, `localized`, `contributions`, and
`setting_fields` are described in the
[plugin development guide](plugin-development-guide.md).

Every plugin uses the same top-level structure. Do not write `type`, a
top-level `runtime`, or a `protocol` (or any protocol name) in the manifest; the
adapter capability lives in `capability_configs.agent_runtime.contract`.

When launching an existing program, `command` is a command name or absolute
path the Bridge service can find on its PATH; `args` is a string array, not a
shell command line. Do not write client-side paths, tokens, or other
credentials.

Fields of `capability_configs.agent_runtime`:

| Key | Constraint |
| --- | --- |
| `contract` | Required; generic adapters use `omni-agent-adapter/1`, ACP uses `acp/1`. |
| `command` | One of `command`, `artifacts`, or `endpoint`. A command name or absolute path on the Bridge host. |
| `args` | String array, not a shell command line; optional. |
| `artifacts` | One of `command`, `artifacts`, or `endpoint`; keyed by Bridge host platform, each value a directly executable file. |
| `endpoint` | One of `command`, `artifacts`, or `endpoint`; an HTTP(S) service address implementing the same contract. |

### Publishing a downloadable program

The shape below uses `artifacts`. Addresses and digests are placeholders and
must be replaced before release. `artifacts` replaces `command`; the two cannot
be combined. Each artifact is a directly executable file, not an archive or an
installer bundle.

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

Artifact keys use Bridge host platforms such as `linux-x86_64`,
`linux-aarch64`, `macos-aarch64`, and `windows-x86_64`. Declare only platforms
you actually publish and test. Each file needs a stable HTTPS address and a
64-character hexadecimal SHA-256 string; it must be non-empty and no larger
than 128 MiB. Upload the file first, then compute the digest from the final
download and publish the manifest. If a download fails or the digest does not
match, the Bridge keeps the existing installation record.

### Registering an HTTP service

Set `capability_configs.agent_runtime` to
`{"contract": "omni-agent-adapter/1", "endpoint": "https://example.com/agent"}`.
The endpoint is an HTTP(S) URL without a username or password; use HTTPS in
deployment. Use the three entry points above: requests and approvals go to
`POST /rpc`, and events come from `GET /events`. The connection test sends a
probe turn, but it does not prove conversation or resumption against the target
project.

After installing an Agent entry, set the default model and access token under
**Configure**. The Bridge passes the token to a stdio adapter through an
environment variable and uses `Authorization: Bearer` over HTTP; the adapter
forwards it as the underlying Agent requires. Plugins that need no token can
leave it unset. Never write tokens into the index, manifest, URL, or arguments.

## 3. Adding the entry to an index

Assume the index and `plugins/` live in the same directory; the installer
resolves the `manifest_path` below relative to the index. You can also use
`manifest_url` to point at a full URL. The index version is used for client
discovery and update prompts and must match the published manifest; the client
rejects an install whose manifest ID differs from the directory entry.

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

Index entries and manifests share the same public fields; there is no `type`,
and `capabilities` declares what the plugin provides. You can submit directory
entries to this repository or publish your own index and add it as a plugin
source in Omni Code. For updates, keep the ID and bump the version; existing
sessions still reference that ID. Before publishing a version incompatible
with saved sessions, state the impact; do not publish a replacement Agent
under the same ID without a migration path.

The official adapters for Codex, Claude Code, and OpenCode use the same release
process as community plugins and get no exemption from validation. Because the
Bridge no longer bundles a fallback, these entries must also meet three extra
requirements: the index keeps old versions and artifacts so clients can install
and roll back a specific version; index entries can declare a supported Bridge
version range (the current index format has no such field yet; add it when
implementing); and installed adapters still start when the index is unreachable.
Artifacts keep the `sha256` check, and the index can add signatures when
stronger guarantees are needed. ACP is different: it ships with the Bridge, its
version follows the Bridge, and it does not depend on the index.

The trust boundary also needs work:

- An adapter is native executable code and can read Agent credentials, project
  files, and the user's home directory. Sign the index (for example Ed25519)
  and prefer the official source; a third-party index publishing a reserved ID
  must be rejected, not silently allowed to shadow it.
- Entries should declare permission scopes such as project files, home
  directory, network, and process spawning; installation shows high-risk scopes
  and requires confirmation. The field does not exist yet, but the design needs
  room for it.
- macOS artifacts must be code-signed and notarized, and Windows artifacts
  signed, or Gatekeeper and SmartScreen block the downloaded executable.
- Ship a default index URL in the client and cache the catalog, with mirrors and
  local bundle import; otherwise fresh installs, offline use, and air-gapped
  deployments have no Agent at all.
- Rollback includes session compatibility: sessions written by a newer version
  must open read-only in the older one or be rejected clearly, never silently
  corrupted.

## 4. Verifying against real turns before release

1. Install on a Bridge for the target platform and check the version, enabled
   state, contract version, and host command. The official Codex, Claude Code,
   and OpenCode entries follow the same install, enable, and upgrade path and
   get no exemption from validation because their ID is reserved; ACP uses the
   client bundled with the Bridge and is validated with the Bridge version.
   Verify the download path once on a host where the command is definitely not
   installed, rather than reusing the development machine's CLI.
2. For a local adapter, fill in the model or credentials under **Configure**
   and click **Test connection**; the probe starts a separate adapter process
   and sends a test prompt. Use dedicated test configuration, not project
   approvals or production data. Test real turns separately for an HTTP
   service. A passing probe does not mean a real turn will succeed.
3. Create a session, pick the plugin by name, send a message, and check the
   reply. Stop the local Agent process, send a second message, and confirm that
   plugins with resume support recover the context. When resumption fails,
   distinguish a new Agent context from Omni Code losing history.
4. Disable the plugin and confirm the original session remains but cannot send
   new turns; re-enable the same ID and confirm retry works. Update under the
   same ID and verify existing sessions still point at it and the new program
   can read old references.
5. Confirm the release material contains no secrets. A download digest only
   proves the artifact matches its declaration; the adapter runs with the
   Bridge host's permissions, so installers still need to trust the source.
6. Run the official conformance suite: a mock adapter covers initialize,
   events, approvals, cancellation, reconnect, blob reads, non-JSON frames,
   duplicate sequence numbers, missing terminal events, and disk write failures;
   a `doctor` command checks PATH, permissions, index, and contract version.
   Entries that fail conformance do not enter the official index.

For user-facing states and acceptance, see
[product spec AG-07](https://github.com/omni-stream-ai/omni-code/blob/main/docs/product-spec/agent-runtime-plugins.md).
For interfaces and process management, see the
[Bridge technical design](https://github.com/omni-stream-ai/omni-code-bridge/blob/main/docs/agent-runtime-plugins.md).
