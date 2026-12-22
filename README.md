# dsh-mcp-tool-toggles

在 DeepSeek Harness（DSH）输入框工具行增加一个 MCP 总入口：点开后是全部 MCP 服务器清单，每台服务器右侧有服务器开关与展开按钮；点开后在其旁侧打开一个**二级弹框**，逐个开关（或一次性全部开关）该服务器下的 MCP 方法。

## 功能

- **输入框入口**：`conversation.input.left` 工具行（「+」按钮右侧）新增「MCP」胶囊；有被关闭项时显示数量徽标。
- **一级浮层**（`shell.overlay` 全局浮层，DSH 菜单面风格，点外部 / Esc 关闭，自动贴合输入框上方或下方；紧凑尺寸约 288px 宽、单行约 33px 高）：
  - 每台 MCP 服务器一行：服务器名、连接状态点（来自 `mcpManager`）、方法数 / 已关闭数在最左；**方形服务器开关**与**展开箭头**并排靠右（开关在箭头左侧，控制整台服务器，关 = 该服务器全部方法对本会话隐藏且禁止调用）。
  - 悬停行为：二级弹框打开时，鼠标移到其他服务器行会自动切换二级弹框到该服务器；鼠标移出一级列表（且未进入二级弹框）约 220ms 后二级弹框自动关闭，一级浮层保持打开。
  - 顶部：刷新按钮、恢复全部开启。
- **二级弹框**（与一级浮层同款 DSH 菜单面，**贴在旁边**：优先右侧、空间不足翻到左侧，顶边与一级对齐；无遮罩；限宽约 260px、限高 300px，方法多时**内部上下滚动**；Esc / 点外部收起，焦点在弹框内循环）：
  - 顶部是**「全部方法」总开关**：一次请求把该服务器下所有方法统一设为开或关（不受下面单个方法开关当前分布影响，例如只有部分方法关闭时点它可以全部打开、全开时点它可以全部关闭）。
  - 下面是该服务器的 MCP 方法列表（原始方法名 + 描述 + 独立方形开关）。
  - 服务器总开关关闭时显示提示条「服务器已关闭」+ 一键「开启服务器」。
- **按会话生效并持久化**：状态按 `sessionId` 记录在宿主状态文件 `<DSH_HOME>/storages/dsh-mcp-tool-toggles/state.json`（可用条目配置 `stateFile` 覆盖），跨浏览器刷新保留；同源路由 `GET|POST /plugins/dsh-mcp-tool-toggles/state`。会话之间互不影响：浏览器缓存带 `sessionId` 校验，切换会话时会先清空上一会话的关闭列表再按新会话重新拉取，绝不把别的会话的关闭状态/徽标带过来。
- **「上次配置」文件**：每次修改开关都会同步写入 `<DSH_HOME>/storages/dsh-mcp-tool-toggles/last-config.json`（可用条目配置 `lastConfigFile` 覆盖）。**仅新建的会话**（`agent/created` 时 `source === 'startup'`）会继承这份配置作为自己的初始开关状态；**已有会话（包括正在运行的旧会话、恢复的旧会话 `source === 'resume'`）不会继承**，仍只按自己的会话记录生效，后续修改别的会话开关也不会反过来影响它。
- **真实生效方式**：宿主通过 `agent.ctx.tools.restrict({ deny })` 把关闭的 MCP 工具从该会话的模型工具表中隐藏，并用 `agent.ctx.tools.guard()` 在执行路径上兜底拒绝（覆盖按需加载等 restrict 覆盖不到的情况）；`tools/change` 时自动重新收敛（服务器新注册的方法也会被整台关闭覆盖）。
- **模型工具（临时开启，3 轮）**：宿主额外注册两个模型可调用的工具：
  - `mcp_list_disabled`：列出当前会话被关闭的 MCP 服务器与方法和服务器级说明（MCP server instructions）。**关闭期间只向模型暴露服务器级说明和方法名，不暴露各方法的说明**；`toolLoading: on-demand` 的 `mcp:<server>:tools` 方法目录也会在系统提示装配时按会话关闭状态过滤（被关闭的方法行直接隐藏）。
  - `mcp_request_enable`：模型可以申请临时开启某台被关闭的 MCP 服务器（`{ "server": "bili" }`，该服务器下全部方法可用）或具体方法（`{ "tools": ["mcp__bili__status"] }`）。临时开启**只生效 3 个对话轮次**（从申请时起，每经过一次 `turn/end` 减 1，3 次后自动恢复为关闭并重新隐藏/拒绝；重复申请会重置为 3 轮）；临时状态仅保存在宿主内存中，**不写入** `state.json` / `last-config.json`，只对发起申请的会话生效；用户手动重置或修改对应开关时会清除对应临时记录。
  - 另有动态系统提示段 `mcp-tool-toggles:disabled`（order 3101，紧跟 MCP 服务器说明），向模型列出当前会话被关闭的服务器级说明与方法名。
- **范围说明**：只影响模型在该会话里能看到 / 能调用的 MCP 方法，不会停止或重启 MCP 服务器进程本身；MCP 服务器连接状态仍由官方 `mcpManager` 管理。

## 安装

**从 npm 安装（推荐）**：本包已声明 `dsh.bundle.patch` / `dsh.client`，发布后可在 DSH 里直接按包名安装，无需克隆源码：

```powershell
dsh plugin --profile desktop add dsh-mcp-tool-toggles
```

或在 `plugin_manager` 里使用 `{ "action": "install_bundle", "target": "dsh-mcp-tool-toggles" }`。

**从源码 / 本地目录安装**：克隆或下载本仓库（本插件是仓库根目录的一个完整 bundle，无需构建、无需安装运行时依赖），然后在 DSH 插件页 **Plugins → Add plugin** 选择插件目录，或使用 `plugin_manager` 安装（把 `target` 换成本机克隆路径）：
先克隆或下载本仓库（本插件是仓库根目录的一个完整 bundle，无需构建、无需安装运行时依赖），然后在 DSH 插件页 **Plugins → Add plugin** 选择插件目录，或使用 `plugin_manager` 安装（把 `target` 换成本机克隆路径）：

```json
{ "action": "install_bundle", "target": "D:\\path\\to\\dsh-mcp-tool-toggles" }
```

启用后（若宿主未热更新，在插件页禁用再启用一次，或重启 DSH）打开任意会话，输入框左下工具行出现 MCP 胶囊。`cordis.patch.yml` 中的 `config.stateFile` / `config.lastConfigFile` 可改状态文件与「上次配置」文件位置。

环境要求：DSH `^0.3.0-rc.4`（依赖宿主 `tools`、`systemPrompt`、`mcpManager`、`webServer` 服务与 `system-prompt/assemble`、`session/event` 事件），状态文件默认位于 `<DSH_HOME>`（Windows 为 `%USERPROFILE%\.dsh`）。

**发布者：发布到 npm**（维护者在本机已登录 npm 后执行）：

```powershell
npm login --registry=https://registry.npmjs.org
npm test
npm publish --registry=https://registry.npmjs.org
```

`package.json` 的 `publishConfig` 已固定为 `https://registry.npmjs.org/` 与 `access: public`，`files` 只打包运行所需文件、文档与测试（`npm pack --dry-run` 可预览，约 30 个文件 / 318 kB）；版本号遵循 semver，每次发布前先升级 `version`。

## 配置

| 字段 | 默认 | 说明 |
|---|---|---|
| `stateFile` | `<DSH_HOME>/storages/dsh-mcp-tool-toggles/state.json` | 按会话关闭记录的持久化文件；支持 `~`/`~/` 前缀与环境变量 `DSH_HOME`。 |
| `lastConfigFile` | 与 `stateFile` 同目录的 `last-config.json` | 最后一次修改的 MCP 开关配置；仅新建会话继承，旧会话不受影响。 |

## 开发与验证

- `index.js`：宿主半边（ESM，`apply` + `inject = ['tools']`）。
- `client.js`：浏览器半边（`window.__ModuleLoader__.load` 手写 lazy-CJS，无构建依赖）。
- 离线测试：`npm test`（即 `node test/offline.test.mjs`，33 项、零依赖：纯函数、HTTP 路由、restrict/guard 语义、持久化、缓存会话隔离、上次配置继承、批量方法切换、卸载清理、临时开启 3 轮过期、系统提示过滤）。
- 视觉与交互验证：`test/ui/` 是自包含的本地 harness，加载随仓库提供的 DSH 主题 token CSS（`test/ui/vendor/theme/`，MIT）与插件 `client.js`，不连接真实 DSH 实例、不读写真实状态。先准备 Playwright：`npm i -D playwright && npx playwright install chromium`（或已有全局 `@playwright/cli` 可直接用）；再运行 `npm run test:ui`（即 `node test/ui/run.cjs`），48 项断言全部通过（一级浮层、贴边二级弹框、开关在箭头左侧、方形开关、紧凑尺寸、MCP 胶囊文案、全部方法总开关、悬停切换与移出自动关闭、方法多时限高滚动、开关联动、Esc/点外部、浅/深色 token、跨会话缓存不串状态）。运行后截图输出到 `test/ui/shots/`（已忽略）；仓库内 `docs/images/` 只保留界面预览图。

## 已知限制

- 仅对已打开的会话（有 `sessionId`）生效；首页无会话时浮层可看服务器清单但不能改开关。
- 处于 `disabled: true`（profile 行禁用）的 MCP 服务器在宿主根本未加载，不会出现在清单里；`mcpManager` 的 `enabled: false` 条目会列出但无工具。
- 服务器被总开关关闭时，其下各方法开关在二级弹框中显示为关并禁用；可通过弹框内「开启服务器」恢复。
- 「上次配置」只对之后**新建**的会话生效；修改后不会追溯影响任何已有会话。
- 通过按需加载（`toolLoading: on-demand`）的服务器：系统提示里的 `mcp:<server>:tools` 方法目录在每次装配时按当前会话状态过滤（被关闭的方法行直接隐藏；整台关闭时临时开启单个方法只保留那一行）；若某个 on-demand 工具在会话中途被宿主加载进已加载工具表、restrict 未覆盖到，则由 guard 在执行路径上拒绝；宿主已加载列表不会被子开关回退。
- 模型临时开启只影响运行时，插件重载或宿主重启后清空；不会改变磁盘上的手动开关记录。
- 模型工具是否出现在请求里取决于宿主：需要 DSH 版本提供 `ctx.tools.register()`；若服务器未注册任何 MCP 方法（或只通过 on-demand 尚未暴露），关闭列表里的方法名可能只有占位提示，不会凭空补出方法说明。
- 3 轮倒计时按宿主真实的 `turn/end` 事件计数；同一条用户消息内多次工具调用属于同一轮。插件重载期间不保留临时开启。
