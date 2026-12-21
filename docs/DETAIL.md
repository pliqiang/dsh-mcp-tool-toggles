# MCP tool toggles — details

Adds an **MCP** pill to the DeepSeek Harness (DSH) composer toolbar. Opening it shows every MCP server; each row has a server switch and an expand button that opens a secondary dialog beside it, where you can toggle each method of that server individually or flip **all methods** at once. Toggles apply **per session** and persist on the Host; new sessions can inherit the last configuration.

## Screenshots

![MCP pill opening a panel that lists MCP servers with switches; the expand button opens a secondary dialog attached beside the panel with per-method switches](preview.svg)

![Composer MCP panel with the attached secondary dialog in the DSH light theme](images/preview-panel-light.png)

![Secondary MCP methods dialog in the DSH dark theme](images/preview-dialog-dark.png)

![Long method lists scroll inside the height-capped secondary dialog](images/preview-dialog-scroll.png)

![The all-methods master switch at the top of the dialog flips every method on or off at once](images/preview-dialog-all-off.png)

> Screenshots come from the self-contained harness in `test/ui/` (mock data, no real session content).

## 1. The switches

### Level-1 popover (servers)

- "MCP" pill in the composer tool row (`conversation.input.left`, right of the "+" button); a count badge appears when something is turned off.
- One row per server: connection dot (from `mcpManager`), server name, method count / off count; on the right a square switch and an expand chevron, **switch left of the chevron**.
- The server switch controls the whole server: when off, every method of that server is hidden and denied for the current session. Individual switches control single methods.
- Footer/top actions: refresh and "restore all". Hovering another server while the dialog is open switches the dialog to it; moving the pointer out of the list (without entering the dialog) closes the dialog after ~220ms while the popover stays open.
- Reopening the popover refreshes silently without a loading flash.

### Level-2 dialog (methods)

- Attached beside the popover: right side first, flips to the left when space runs out, top-aligned; no full-screen mask; ~260px wide, capped at 300px high with internal scrolling.
- Top row is the **"All methods" master switch**: one request sets every method of that server uniformly on or off, regardless of the current individual distribution.
- Below it: the method list (raw method name + description + individual square switch).
- When the server switch is off, a "server is off" banner with a one-click "turn server on" button appears and individual switches are shown off and disabled.
- Esc / outside click closes; focus loops inside the dialog.

### Theme

- All colors come from DSH theme tokens and switch automatically between light and dark. The theme CSS used by the harness is vendored under `test/ui/vendor/theme/` (MIT).

## 2. State and persistence

| Item | Location / rule |
|---|---|
| State file | `<DSH_HOME>/storages/dsh-mcp-tool-toggles/state.json` (override with `config.stateFile`); stores `disabledServers` and `disabledTools` per `sessionId`. |
| Last configuration | `last-config.json` next to the state file (override with `config.lastConfigFile`); written on every toggle change. |
| Inheritance | Only **new** sessions (`agent/created` with `source === 'startup'`) inherit the last configuration. Existing or resumed sessions (`source === 'resume'`) do not, and changes in other sessions never affect them. |
| Session isolation | The browser cache is validated against `sessionId`; switching sessions clears the previous off list before fetching the new session's snapshot. |
| HTTP route | Same-origin `GET|POST /plugins/dsh-mcp-tool-toggles/state`. |

### How it takes effect

- The Host uses `agent.ctx.tools.restrict({ deny })` to hide turned-off MCP tools from that session's model tool list and `agent.ctx.tools.guard()` to reject calls on the execution path; it reconciles on `tools/change`, so newly registered methods are covered by a whole-server off state too.
- Without a session (home screen) the popover can list servers but cannot change switches.
- MCP servers themselves are never stopped or restarted; connection state stays owned by the official `mcpManager`.

## 3. Model tools: inspect and request temporary access

While something is off, the model cannot see the descriptions of the turned-off methods, but it does know which servers/methods are off and their server-level instructions. It can ask to enable them temporarily.

| Model tool | Purpose | Parameters |
|---|---|---|
| `mcp_list_disabled` | Lists the turned-off MCP servers and method names for this session, plus each server's server-level instructions. **Never includes the description of a turned-off method.** | none (empty object) |
| `mcp_request_enable` | Requests temporary access to a turned-off server (whole server) or specific methods. | `{ "server": "bili" }` or `{ "tools": ["mcp__bili__status"] }`; both may be combined |

### What the model sees while something is off

1. Turned-off servers/methods are absent from the request's tool list (a whole-server off hides every `mcp__<server>__*`); the execution path denies them as well.
2. A dynamic prompt section `mcp-tool-toggles:disabled` (order 3101, right after MCP server instructions) lists the session's turned-off servers with server-level instructions and method names; individually disabled methods are listed by name only. With nothing off the section is empty.
3. A prompt filter runs on every `system-prompt/assemble` using the session's state (and transient view) to filter `mcp:<server>:tools` catalogs: lines of turned-off methods are removed, a whole-server off empties the catalog (keeping only lines of methods temporarily enabled one by one); the `mcp:<server>` server-instructions section is always kept. On-demand (`toolLoading: on-demand`) servers therefore never leak disabled method descriptions through the system prompt either.
4. When everything is on, behavior is unchanged: the model knows all methods and descriptions as before.

### Temporary enable rules

- Valid for **3 conversation turns**: every successful `mcp_request_enable` sets the entry to 3; each real host `turn/end` decrements it by 1 and at zero the entry is removed and the plugin reconciles again (hidden and denied once more, prompt restored). Several tool calls inside one turn belong to that turn and do not spend extra turns.
- Requesting again resets the counter to 3.
- Enabling a whole server temporarily restores all its methods; enabling a single method allows only that method (and keeps only its line in an on-demand catalog).
- Transient state lives only in Host memory (`Map<sessionId, ...>`), is **never written** to `state.json` / `last-config.json`, applies only to the requesting session, and is cleared on plugin reload or host restart.
- Manual changes to the corresponding switch, "restore all" or reset clear matching transient entries; `agent/disposed` clears the session's entries.
- For items that are not off, do not exist, or invalid arguments, `mcp_request_enable` returns `ok: false` with a message and changes nothing.

### Tool output shapes

- `mcp_list_disabled`: `{ disabledServers: string[], disabledTools: string[], servers: [{ server, instructions, tools: [{ name, method }] }], tools: [{ name, server, method }], text: string }`.
- `mcp_request_enable`: `{ ok: boolean, servers: string[], tools: string[], remainingTurns: integer, message: string }`.
- Both declare an object `output.schema` and `render` returns `[{ type: "text", text }]` so models without structured output support can read the text directly.

## 4. Configuration

| Field | Default | Description |
|---|---|---|
| `stateFile` | `<DSH_HOME>/storages/dsh-mcp-tool-toggles/state.json` | Per-session off records; supports `~`/`~/` prefixes and the `DSH_HOME` environment variable. |
| `lastConfigFile` | `last-config.json` next to `stateFile` | Last toggle configuration; inherited only by new sessions. |

## 5. Development and verification

- `index.js`: host half (ESM, `apply` + `inject = ['tools']`), no runtime dependencies. The two model tools are registered as plain literal objects via `ctx.tools.register()`; no DSH internal package is imported.
- `client.js`: browser half (`window.__ModuleLoader__.load`, hand-written lazy-CJS, no build step).
- Offline tests: `npm test` → `node test/offline.test.mjs`, 33 checks. Covers pure functions (`computeDeniedToolNames`, `computeEffectiveDisabled`, `filterPromptSections`), the HTTP route, restrict/guard semantics, persistence, cache session isolation, last-config inheritance, `setServerTools` batch flipping, disposal cleanup, 3-turn expiry, re-request reset, prompt filtering and no disk writes.
- UI harness: `test/ui/` is self-contained (`vendor/theme/` = DSH theme CSS, `vendor/react/` = React 18 production UMD, both MIT with LICENSE files). `npm run test:ui` opens `harness.html` with Playwright and runs 48 assertions against `client.js` (pill label, compact level-1 panel, square switch left of the chevron, attached dialog, hover switching and auto-close, "All methods" master switch, height cap with scrolling, Esc/outside click, silent refresh, light/dark tokens, cache isolation, no console errors). If Playwright is missing run `npm i -D playwright && npx playwright install chromium`; `PLAYWRIGHT_MODULE` and `CHROMIUM_PATH` can point at existing local installs. Screenshots go to `test/ui/shots/` (gitignored).

## 6. Known limits

- Only sessions that are open (have a `sessionId`) can change switches.
- MCP servers with `disabled: true` (profile row disabled) are never loaded by the Host and do not appear; `mcpManager` entries with `enabled: false` are listed without tools.
- For on-demand servers, tools already loaded into the Host table are not physically retracted mid-session; catalog descriptions are hidden by prompt filtering and calls are denied by the guard.
- Temporary model access is runtime-only and never alters on-disk manual records.
- The model tools require a DSH version that provides `ctx.tools.register()`; when a server has no registered methods the disabled listing shows a placeholder and never invents method descriptions.
