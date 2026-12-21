/**
 * dsh-mcp-tool-toggles — 浏览器半边。
 *
 * 两处槽位：
 *   1. `conversation.input.left`：输入框左下工具行（「+」按钮右侧）的 MCP 胶囊入口。
 *   2. `shell.overlay`：浮层宿主（root 级，跨会话面板常驻）。包含：
 *        - 一级浮层（菜单面风格，贴在胶囊上下方）：每台 MCP 服务器一行，左侧服务器总开关，
 *          中间服务器名 + 连接状态 + 方法数，右侧展开按钮（箭头）打开二级弹框；
 *        - 二级弹框（DSH Modal 风格：遮罩 + 居中卡片）：逐项列出该服务器的 MCP 方法，
 *          每个方法独立开关；服务器关闭时给出提示并可直接在弹框内重新开启服务器。
 *
 * 风格对齐 DSH 官方组件：
 *   - 浮层：菜单 surface（`--dsw-menu-surface-fill` + `--dsw-menu-backdrop-filter` +
 *     `--dsw-elevation-prominent` + `--dsw-radius-lg`）；
 *   - 弹框：Modal 规格（`--dsw-alias-bg-mask-1`、`--dsw-alias-bg-layer-2`、
 *     `--dsw-radius-panel`、`--dsw-elevation-prominent`、16px/24px 标题、28×28 关闭按钮）；
 *   - 开关：官方 Switch 规格（36×20、拇指 16、`--dsw-alias-brand-primary` /
 *     `--dsw-alias-border-l3` / `--dsw-alias-switch-thumb`、`--dsw-focus-ring-*`）；
 *   - 所有颜色走主题 token，浅色/深色自动切换，无硬编码色值。
 *
 * 状态归属：宿主半边（GET|POST /plugins/dsh-mcp-tool-toggles/state）是唯一权威，
 * 按会话（sessionId）分别记录 disabledServers / disabledTools；浏览器只缓存最近一次
 * 快照做首帧显示，每次变更先乐观更新、再 POST 宿主，失败回滚并提示。
 *
 * 纯手写 lazy-CJS bundle 协议（window.__ModuleLoader__.load），零构建、零运行时依赖。
 *
 * @module dsh-mcp-tool-toggles
 */

window.__ModuleLoader__.load({
	id: "dsh-mcp-tool-toggles",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		var React = require("react");
		var h = React.createElement;
		var Fragment = React.Fragment;
		var useState = React.useState;
		var useEffect = React.useEffect;
		var useLayoutEffect = React.useLayoutEffect;
		var useRef = React.useRef;
		var useCallback = React.useCallback;
		var useSyncExternalStore = React.useSyncExternalStore;

		var NS = "mcp-tool-toggles";
		var PLUGIN_ID = "dsh-mcp-tool-toggles";
		var STATE_PATH = "/plugins/dsh-mcp-tool-toggles/state";
		var STYLE_ID = PLUGIN_ID + "/styles";
		var SLOT_ENTRY_ID = "mcp-tool-toggles-pill";
		var OVERLAY_ENTRY_ID = "mcp-tool-toggles-overlay";
		var CACHE_KEY = "dsh.mcp-tool-toggles.cache.v1";
		var PANEL_WIDTH = 288;
		var DIALOG_WIDTH = 260;
		var VIEWPORT_MARGIN = 12;
		var PANEL_MAX_HEIGHT = 320;
		var DIALOG_MAX_HEIGHT = 300;

		/* ------------------------------------------------------------ 文案 */

		var zh = {
			"pill.label": "MCP",
			"pill.title": "MCP 工具开关",
			"pill.on": "已开启",
			"pill.offCount": "{n} 项已关闭",
			"panel.title": "MCP 工具",
			"panel.subtitle": "按会话生效 · 不停止服务器",
			"panel.refresh": "刷新",
			"panel.refreshing": "刷新中…",
			"panel.reset": "恢复全部开启",
			"panel.resetTitle": "把本会话所有 MCP 服务器与方法恢复为开启",
			"panel.close": "关闭",
			"panel.loading": "正在读取 MCP 服务器…",
			"panel.loadFailed": "读取 MCP 状态失败：{reason}",
			"panel.retry": "重试",
			"panel.empty": "当前没有发现 MCP 服务器。",
			"panel.emptyHint": "在 设置 → 连接器 或 profile 补丁里添加 MCP 服务器后会出现在这里。",
			"panel.sessionMissing": "未找到会话：开关只对已打开的会话生效。",
			"server.switch": "开关 MCP 服务器 {name}",
			"server.expand": "打开 {name} 的 MCP 方法弹框",
			"server.tools": "{n} 个方法",
			"server.disabledCount": "{n} 个已关闭",
			"server.allDisabled": "整台服务器已关闭",
			"dialog.title": "MCP 方法 · {name}",
			"dialog.close": "关闭",
			"dialog.loading": "读取中…",
			"dialog.serverOff": "服务器已关闭",
			"dialog.enableServer": "开启服务器",
			"dialog.noTools": "该服务器尚未注册工具（可能未连接或正在启动）。",
			"dialog.toolsLabel": "MCP 方法列表",
			"dialog.allMethods": "全部方法",
			"dialog.allMethodsSub": "{n} 个方法",
			"tool.switch": "开关 MCP 方法 {name}",
			"tool.blockedByServer": "服务器已关闭，打开服务器总开关后才会生效",
			"status.connected": "已连接",
			"status.connecting": "连接中",
			"status.reconnecting": "重连中",
			"status.failed": "连接失败",
			"status.disabled": "已停用",
			"status.closed": "已断开",
			"status.waiting-credentials": "等待凭据",
			"status.waiting-authorization": "等待授权",
			"status.unknown": "状态未知",
			"error.saveFailed": "保存失败：{reason}",
			"error.badResponse": "宿主返回异常",
			"saved": "已保存"
		};

		var en = {
			"pill.label": "MCP",
			"pill.title": "MCP tool toggles",
			"pill.on": "All on",
			"pill.offCount": "{n} off",
			"panel.title": "MCP tools",
			"panel.subtitle": "Per session · servers keep running",
			"panel.refresh": "Refresh",
			"panel.refreshing": "Refreshing…",
			"panel.reset": "Turn all on",
			"panel.resetTitle": "Turn every MCP server and method back on for this session",
			"panel.close": "Close",
			"panel.loading": "Reading MCP servers…",
			"panel.loadFailed": "Could not read MCP state: {reason}",
			"panel.retry": "Retry",
			"panel.empty": "No MCP servers found.",
			"panel.emptyHint": "Add MCP servers in Settings → Connectors or the profile patch and they will appear here.",
			"panel.sessionMissing": "No session found: toggles only apply to an open session.",
			"server.switch": "Toggle MCP server {name}",
			"server.expand": "Open the MCP methods dialog of {name}",
			"server.tools": "{n} methods",
			"server.disabledCount": "{n} off",
			"server.allDisabled": "Whole server off",
			"dialog.title": "MCP methods · {name}",
			"dialog.close": "Close",
			"dialog.loading": "Loading…",
			"dialog.serverOff": "Server is off",
			"dialog.enableServer": "Turn server on",
			"dialog.noTools": "This server has not registered any tools yet (it may be disconnected or starting).",
			"dialog.toolsLabel": "MCP method list",
			"dialog.allMethods": "All methods",
			"dialog.allMethodsSub": "{n} methods",
			"tool.switch": "Toggle MCP method {name}",
			"tool.blockedByServer": "The server is off; turn the server switch on first",
			"status.connected": "Connected",
			"status.connecting": "Connecting",
			"status.reconnecting": "Reconnecting",
			"status.failed": "Failed",
			"status.disabled": "Disabled",
			"status.closed": "Closed",
			"status.waiting-credentials": "Waiting for credentials",
			"status.waiting-authorization": "Waiting for authorization",
			"status.unknown": "Unknown",
			"error.saveFailed": "Save failed: {reason}",
			"error.badResponse": "unexpected host response",
			"saved": "Saved"
		};

		/* ------------------------------------------------------------ 样式 */

		var CSS = [
			/* 输入框工具行胶囊：与官方工具行按钮（dsh-zh 搜索开关等）一致 */
			".mtt-pill {",
			"  display: inline-flex; align-items: center; gap: 4px; height: 28px;",
			"  padding: 0 8px; border: none; border-radius: var(--dsw-radius-sm);",
			"  outline: none; background: transparent; font-family: inherit;",
			"  font-size: 13px; line-height: 20px; font-weight: 500; cursor: pointer;",
			"  transition: background-color 120ms ease, color 120ms ease;",
			"  white-space: nowrap; flex: 0 0 auto; color: var(--dsw-alias-label-primary);",
			"}",
			".mtt-pill:hover, .mtt-pill[data-open='true'] { background: var(--dsw-alias-interactive-bg-hover); }",
			".mtt-pill:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }",
			".mtt-pill[data-dim='true'] { color: var(--dsw-alias-label-secondary); }",
			".mtt-pill svg { width: 15px; height: 15px; flex: 0 0 auto; display: block; }",
			".mtt-badge {",
			"  display: inline-flex; align-items: center; justify-content: center;",
			"  min-width: 16px; height: 17px; padding: 0 5px; box-sizing: border-box;",
			"  border-radius: 999px; corner-shape: round;",
			"  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent);",
			"  color: var(--dsw-alias-state-warn-primary);",
			"  font-size: 11px; line-height: 17px; font-weight: 500;",
			"}",

			/* 一级浮层：对齐 DSH Menu 卡片（半透明表面 + 背景模糊 + prominent elevation），紧凑尺寸 */
			".mtt-panel {",
			"  position: fixed; z-index: 1110; box-sizing: border-box; width: " + PANEL_WIDTH + "px;",
			"  max-width: calc(100vw - 24px); max-height: min(70vh, " + PANEL_MAX_HEIGHT + "px);",
			"  display: flex; flex-direction: column; padding: 3px;",
			"  border: 0; border-radius: var(--dsw-radius-lg);",
			"  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);",
			"  background: var(--dsw-menu-surface-fill, var(--dsw-alias-bg-layer-2));",
			"  -webkit-backdrop-filter: var(--dsw-menu-backdrop-filter, blur(40px) saturate(150%));",
			"  backdrop-filter: var(--dsw-menu-backdrop-filter, blur(40px) saturate(150%));",
			"  box-shadow: var(--dsw-elevation-prominent);",
			"  color: var(--dsw-alias-label-primary); font-family: var(--dsw-font-family, inherit);",
			"  font-size: 12px; line-height: 18px; outline: none; overflow: hidden;",
			"  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);",
			"  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);",
			"}",
			".mtt-panel-head {",
			"  flex: none; display: flex; align-items: flex-start; justify-content: space-between; gap: 6px;",
			"  padding: 7px 7px 3px 8px;",
			"}",
			".mtt-panel-title { font-size: 13px; line-height: 18px; font-weight: 500; color: var(--dsw-alias-label-primary); }",
			".mtt-panel-sub { margin-top: 1px; font-size: 11px; line-height: 15px; color: var(--dsw-alias-label-secondary); }",
			".mtt-panel-actions { flex: none; display: flex; align-items: center; gap: 0; }",
			".mtt-icon-btn {",
			"  display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; flex: none;",
			"  padding: 0; border: none; border-radius: var(--dsw-radius-sm); background: transparent;",
			"  color: var(--dsw-alias-label-secondary); cursor: pointer; outline: none;",
			"}",
			".mtt-icon-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }",
			".mtt-icon-btn:active:not(:disabled) { background: var(--dsw-alias-interactive-bg-active); }",
			".mtt-icon-btn:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }",
			".mtt-icon-btn:disabled { opacity: 0.4; cursor: default; }",
			".mtt-icon-btn svg { width: 14px; height: 14px; display: block; }",
			".mtt-panel-toolbar {",
			"  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 6px;",
			"  padding: 0 8px 2px;",
			"}",
			".mtt-text-btn {",
			"  display: inline-flex; align-items: center; justify-content: center; height: 24px; padding: 0 8px;",
			"  border: none; border-radius: var(--dsw-radius-sm); background: transparent;",
			"  color: var(--dsw-alias-label-primary); font-family: inherit; font-size: 11px; line-height: 16px;",
			"  cursor: pointer; outline: none; white-space: nowrap;",
			"}",
			".mtt-text-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }",
			".mtt-text-btn:active:not(:disabled) { background: var(--dsw-alias-interactive-bg-active); }",
			".mtt-text-btn:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }",
			".mtt-text-btn:disabled { opacity: 0.4; cursor: default; }",
			".mtt-panel-toolbar .mtt-text-btn { margin-left: -5px; }",
			".mtt-status-text { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }",
			".mtt-status-text[data-error='true'] { color: var(--dsw-alias-state-error-primary); }",
			".mtt-panel-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 0 0 1px; }",
			".mtt-empty { padding: 12px 10px 14px; text-align: center; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }",
			".mtt-empty-hint { margin-top: 3px; font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-tertiary); }",
			".mtt-row {",
			"  display: flex; align-items: center; gap: 7px; box-sizing: border-box;",
			"  padding: 2px 2px 2px 6px; border-radius: var(--dsw-radius-md);",
			"  transition: background-color 100ms ease;",
			"}",
			".mtt-row:hover, .mtt-row[data-dialog-open='true'] { background: var(--dsw-alias-interactive-bg-hover); }",
			".mtt-row-text { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 0; }",
			".mtt-row-name { font-size: 12px; line-height: 16px; font-weight: 500; color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
			".mtt-row[data-state='off'] .mtt-row-name { color: var(--dsw-alias-label-secondary); }",
			".mtt-row-meta { display: flex; align-items: center; gap: 4px; font-size: 10px; line-height: 13px; color: var(--dsw-alias-label-secondary); white-space: nowrap; overflow: hidden; }",
			".mtt-status { display: inline-flex; align-items: center; gap: 3px; flex: 0 0 auto; }",
			".mtt-dot { width: 5px; height: 5px; border-radius: 50%; corner-shape: round; background: var(--dsw-alias-state-idle-primary); flex: 0 0 auto; }",
			".mtt-status[data-state='connected'] .mtt-dot { background: var(--dsw-alias-state-success-primary); }",
			".mtt-status[data-state='connecting'] .mtt-dot, .mtt-status[data-state='reconnecting'] .mtt-dot { background: var(--dsw-alias-state-warn-primary); }",
			".mtt-status[data-state='failed'] .mtt-dot, .mtt-status[data-state='waiting-credentials'] .mtt-dot, .mtt-status[data-state='waiting-authorization'] .mtt-dot { background: var(--dsw-alias-state-error-primary); }",
			".mtt-row-expand {",
			"  flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center;",
			"  width: 22px; height: 22px; padding: 0; border: none; border-radius: var(--dsw-radius-sm);",
			"  background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; outline: none;",
			"}",
			".mtt-row-expand:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }",
			".mtt-row-expand:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }",
			".mtt-row-expand svg { width: 13px; height: 13px; display: block; }",

			/* 开关：方形轨道 + 方形滑块，紧凑尺寸（24×14） */
			".mtt-switch {",
			"  box-sizing: border-box; position: relative; flex: 0 0 auto; width: 24px; height: 14px; padding: 2px;",
			"  border: 0; border-radius: 3px;",
			"  background: var(--dsw-alias-border-l3); cursor: pointer;",
			"}",
			".mtt-switch[aria-checked='true'] { background: var(--dsw-alias-state-business-primary); }",
			".mtt-switch:disabled { cursor: default; opacity: 0.5; }",
			".mtt-switch:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }",
			".mtt-switch-thumb {",
			"  display: block; width: 10px; height: 10px; border-radius: 2px;",
			"  background: var(--dsw-alias-label-primary-foreground); transition: transform 120ms ease;",
			"}",
			".mtt-switch[aria-checked='false'] .mtt-switch-thumb { background: var(--dsw-alias-switch-thumb); }",
			".mtt-switch[aria-checked='true'] .mtt-switch-thumb { transform: translateX(10px); }",

			/* 二级弹框：与一级浮层同款菜单表面，贴在一级弹框旁，限宽限高、内部滚动 */
			".mtt-dialog {",
			"  position: fixed; z-index: 1210; box-sizing: border-box; width: " + DIALOG_WIDTH + "px;",
			"  max-width: calc(100vw - 24px); max-height: min(60vh, " + DIALOG_MAX_HEIGHT + "px);",
			"  display: flex; flex-direction: column; padding: 3px;",
			"  border: 0; border-radius: var(--dsw-radius-lg);",
			"  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);",
			"  background: var(--dsw-menu-surface-fill, var(--dsw-alias-bg-layer-2));",
			"  -webkit-backdrop-filter: var(--dsw-menu-backdrop-filter, blur(40px) saturate(150%));",
			"  backdrop-filter: var(--dsw-menu-backdrop-filter, blur(40px) saturate(150%));",
			"  box-shadow: var(--dsw-elevation-prominent);",
			"  color: var(--dsw-alias-label-primary); font-family: var(--dsw-font-family, inherit);",
			"  font-size: 12px; line-height: 18px; outline: none; overflow: hidden;",
			"  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);",
			"  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);",
			"}",
			".mtt-dialog:focus { outline: none; }",
			".mtt-dialog-head {",
			"  flex: none; display: flex; align-items: flex-start; justify-content: space-between; gap: 6px;",
			"  padding: 7px 7px 3px 8px;",
			"}",
			".mtt-dialog-head-text { min-width: 0; }",
			".mtt-dialog-title { margin: 0; font-size: 13px; line-height: 18px; font-weight: 500; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }",
			".mtt-dialog-sub { margin-top: 1px; font-size: 11px; line-height: 15px; color: var(--dsw-alias-label-secondary); }",
			".mtt-banner {",
			"  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 6px;",
			"  margin: 0 8px 4px; padding: 4px 5px 4px 8px; border-radius: var(--dsw-radius-sm);",
			"  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent);",
			"  color: var(--dsw-alias-state-warn-primary); font-size: 11px; line-height: 16px;",
			"}",
			".mtt-banner > span { flex: 1 1 auto; min-width: 0; }",
			".mtt-banner .mtt-text-btn { flex: 0 0 auto; height: 22px; padding: 0 6px; color: inherit; }",
			".mtt-dialog-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 0 3px 2px; }",
			".mtt-tool-row {",
			"  display: flex; align-items: center; gap: 8px; box-sizing: border-box;",
			"  padding: 4px 4px 4px 6px; border-radius: var(--dsw-radius-md);",
			"}",
			".mtt-tool-row:hover { background: var(--dsw-alias-interactive-bg-hover); }",
			".mtt-all-row {",
			"  flex: none; margin: 0 3px 2px; padding: 4px 4px 4px 6px;",
			"  border-bottom: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md) var(--dsw-radius-md) 0 0;",
			"}",
			".mtt-all-row .mtt-tool-name { font-weight: 500; }",
			".mtt-tool-text { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 0; }",
			".mtt-tool-name { font-size: 12px; line-height: 17px; font-weight: 500; color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
			".mtt-tool-row[data-off='true'] .mtt-tool-name { color: var(--dsw-alias-label-secondary); text-decoration: line-through; }",
			".mtt-tool-row[data-blocked='true'] .mtt-tool-name { color: var(--dsw-alias-label-secondary); }",
			".mtt-tool-desc { font-size: 11px; line-height: 15px; color: var(--dsw-alias-label-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
			"@media (prefers-reduced-motion: reduce) { .mtt-switch-thumb { transition: none; } }"
		].join("\n");

		/* ------------------------------------------------------------ 纯函数 */

		function interpolate(text, params) {
			if (params === undefined || params === null) return text;
			return String(text).replace(/\{(\w+)\}/g, function (match, key) {
				return params[key] !== undefined ? String(params[key]) : match;
			});
		}

		function prefersChinese(locale) {
			try {
				if (locale === undefined) return true;
				var snap = typeof locale.getSnapshot === "function" ? locale.getSnapshot() : undefined;
				var id = snap && snap.active ? String(snap.active) : "";
				return id.toLowerCase().indexOf("zh") === 0;
			} catch (e) {
				return true;
			}
		}

		function createTranslator(ctx) {
			var locale = typeof ctx.get === "function" ? ctx.get("locale") : undefined;
			var bound = null;
			if (locale !== undefined && typeof locale.bind === "function") {
				try {
					bound = locale.bind(NS);
				} catch (e) {
					bound = null;
				}
			}
			return function t(key, params) {
				if (typeof bound === "function") {
					try {
						var value = bound(key, params);
						if (typeof value === "string" && value !== "" && value !== key) return value;
					} catch (e) {
						// 落到自带字典
					}
				}
				var zhLike = prefersChinese(locale);
				var primary = zhLike ? zh : en;
				var secondary = zhLike ? en : zh;
				var text = primary[key] !== undefined ? primary[key] : secondary[key];
				if (text === undefined) return key;
				return interpolate(text, params);
			};
		}

		var localeIsChinese = function () {
			return true;
		};

		var tGlobal = function (key, params) {
			var dict = localeIsChinese() ? zh : en;
			var text = dict[key] !== undefined ? dict[key] : (en[key] !== undefined ? en[key] : key);
			return interpolate(text, params);
		};

		function emptySnapshot() {
			return { revision: 0, sessionId: null, disabledServers: [], disabledTools: [], servers: [] };
		}

		function normalizeSnapshot(value) {
			var base = emptySnapshot();
			if (value === null || typeof value !== "object" || Array.isArray(value)) return base;
			base.revision = Number.isFinite(value.revision) ? value.revision : 0;
			base.sessionId = typeof value.sessionId === "string" ? value.sessionId : null;
			base.disabledServers = Array.isArray(value.disabledServers) ? value.disabledServers.filter(function (x) { return typeof x === "string"; }) : [];
			base.disabledTools = Array.isArray(value.disabledTools) ? value.disabledTools.filter(function (x) { return typeof x === "string"; }) : [];
			base.servers = Array.isArray(value.servers)
				? value.servers.filter(function (s) { return s !== null && typeof s === "object" && typeof s.name === "string"; }).map(function (s) {
					var tools = Array.isArray(s.tools)
						? s.tools.filter(function (t) { return t !== null && typeof t === "object" && typeof t.name === "string"; }).map(function (t) {
							return {
								name: t.name,
								method: typeof t.method === "string" ? t.method : t.name,
								description: typeof t.description === "string" ? t.description : ""
							};
						})
						: [];
					return {
						name: s.name,
						managed: s.managed === true,
						status: s.status !== null && typeof s.status === "object" ? s.status : null,
						tools: tools
					};
				})
				: [];
			return base;
		}

		function serverDisabled(snapshot, name) {
			return snapshot.disabledServers.indexOf(name) !== -1;
		}

		/** 某会话被关闭的条目总数（服务器 + 方法，服务器下的方法不重复计）。 */
		function offCount(snapshot) {
			var total = snapshot.disabledServers.length;
			for (var i = 0; i < snapshot.disabledTools.length; i++) {
				var toolName = snapshot.disabledTools[i];
				var covered = false;
				for (var j = 0; j < snapshot.disabledServers.length; j++) {
					if (toolName.indexOf("mcp__" + snapshot.disabledServers[j] + "__") === 0) {
						covered = true;
						break;
					}
				}
				if (!covered) total += 1;
			}
			return total;
		}

		function statusKey(status) {
			if (status === null || status === undefined || typeof status !== "object") return "unknown";
			return typeof status.state === "string" ? status.state : "unknown";
		}

		function localOffCount(snapshot, serverName) {
			var prefix = "mcp__" + serverName + "__";
			var count = 0;
			for (var i = 0; i < snapshot.disabledTools.length; i++) {
				if (snapshot.disabledTools[i].indexOf(prefix) === 0) count += 1;
			}
			return count;
		}

		/* ------------------------------------------------------------ 存储 */

		function readCache(sessionId) {
			try {
				var raw = localStorage.getItem(CACHE_KEY);
				if (raw === null) return null;
				var parsed = normalizeSnapshot(JSON.parse(raw));
				// 缓存只对写入它的那个会话有效，绝不把别的会话的关闭状态带过来。
				if (typeof sessionId !== "string" || sessionId === "" || parsed.sessionId !== sessionId) return null;
				return parsed;
			} catch (e) {
				return null;
			}
		}

		function writeCache(snapshot) {
			try {
				localStorage.setItem(CACHE_KEY, JSON.stringify(snapshot));
			} catch (e) {
				// localStorage 不可用时忽略
			}
		}

		/**
		 * 全局 store：快照 + 一级浮层 + 二级弹框状态，供 pill 与 overlay 两个槽位共享。
		 */
		function createStore() {
			var state = {
				// 快照按会话隔离：初始不带任何缓存；setCurrentSession() 才用该会话自己的缓存/宿主响应。
				snapshot: emptySnapshot(),
				open: false,
				anchor: null,
				sessionId: null,
				loading: false,
				error: null,
				pending: {},
				notice: null,
				dialogServer: null
			};
			var listeners = new Set();
			var requestSeq = 0;

			function emit() {
				listeners.forEach(function (fn) {
					try {
						fn();
					} catch (e) {
						// 忽略订阅者异常
					}
				});
			}

			function setState(patch) {
				state = Object.assign({}, state, patch);
				emit();
			}

			function subscribe(fn) {
				listeners.add(fn);
				return function () {
					listeners.delete(fn);
				};
			}

			function getSnapshot() {
				return state;
			}

			function load(sessionId, options) {
				var sid = typeof sessionId === "string" && sessionId !== "" ? sessionId : null;
				var seq = ++requestSeq;
				// 静默刷新（同一会话已有数据时）：保留当前快照，不闪「刷新中」，也不清空关闭状态。
				// 只有真正切换会话（或还没有任何数据）时才清空上一会话的关闭列表。
				var silent = options !== undefined && options !== null && options.silent === true && state.sessionId === sid && state.snapshot.sessionId === sid && state.snapshot.servers.length > 0;
				if (silent) {
					setState({ error: null, loading: false });
				} else {
					setState({
						loading: true,
						error: null,
						sessionId: sid,
						snapshot: Object.assign({}, state.snapshot, {
							revision: 0,
							sessionId: sid,
							disabledServers: [],
							disabledTools: []
						})
					});
				}
				var url = STATE_PATH + (sid === null ? "" : "?sessionId=" + encodeURIComponent(sid));
				return fetch(url, { method: "GET", credentials: "same-origin", cache: "no-store" })
					.then(function (response) {
						if (!response.ok) throw new Error("HTTP " + response.status);
						return response.json();
					})
					.then(function (payload) {
						if (seq !== requestSeq) return;
						if (payload === null || payload.ok !== true) throw new Error(tGlobal("error.badResponse"));
						var snap = normalizeSnapshot(payload);
						writeCache(snap);
						setState({ snapshot: snap, loading: false, error: null });
					})
					.catch(function (error) {
						if (seq !== requestSeq) return;
						setState({ loading: false, error: error && error.message ? error.message : String(error) });
					});
			}

			var noticeTimer = null;
			function flashNotice(kind, text) {
				if (noticeTimer !== null) clearTimeout(noticeTimer);
				setState({ notice: { kind: kind, text: text } });
				noticeTimer = setTimeout(function () {
					noticeTimer = null;
					if (state.notice !== null) setState({ notice: null });
				}, kind === "error" ? 4000 : 1600);
			}

			/** 乐观更新 + POST 宿主；失败回滚。 */
			function mutate(body, optimistic) {
				var sid = body.sessionId;
				if (typeof sid !== "string" || sid === "") return Promise.resolve(false);
				var prev = state.snapshot;
				var next = optimistic(prev);
				writeCache(next);
				setState({ snapshot: next, pending: Object.assign({}, state.pending, { [keyOf(body)]: true }) });
				return fetch(STATE_PATH, {
					method: "POST",
					credentials: "same-origin",
					cache: "no-store",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(body)
				})
					.then(function (response) {
						return response.json().catch(function () { return null; }).then(function (payload) {
							if (!response.ok || payload === null || payload.ok !== true) {
								var reason = payload && payload.error && payload.error.message ? payload.error.message : "HTTP " + response.status;
								throw new Error(reason);
							}
							return payload;
						});
					})
					.then(function (payload) {
						var snap = normalizeSnapshot(payload);
						writeCache(snap);
						var pending = Object.assign({}, state.pending);
						delete pending[keyOf(body)];
						setState({ snapshot: snap, pending: pending, error: null });
						flashNotice("ok", tGlobal("saved"));
						return true;
					})
					.catch(function (error) {
						var pending = Object.assign({}, state.pending);
						delete pending[keyOf(body)];
						setState({ snapshot: prev, pending: pending });
						writeCache(prev);
						flashNotice("error", tGlobal("error.saveFailed", { reason: error && error.message ? error.message : String(error) }));
						return false;
					});
			}

			function keyOf(body) {
				if (body.op === "setServer") return "server:" + body.server;
				if (body.op === "setServerTools") return "server-tools:" + body.server;
				if (body.op === "setTool") return "tool:" + body.tool;
				return "reset";
			}

			function setServer(sessionId, server, enabled) {
				return mutate({ op: "setServer", sessionId: sessionId, server: server, enabled: enabled }, function (prev) {
					var list = prev.disabledServers.slice();
					var index = list.indexOf(server);
					if (enabled) {
						if (index !== -1) list.splice(index, 1);
					} else if (index === -1) {
						list.push(server);
					}
					return Object.assign({}, prev, { disabledServers: list });
				});
			}

			function setTool(sessionId, tool, enabled) {
				return mutate({ op: "setTool", sessionId: sessionId, tool: tool, enabled: enabled }, function (prev) {
					var list = prev.disabledTools.slice();
					var index = list.indexOf(tool);
					if (enabled) {
						if (index !== -1) list.splice(index, 1);
					} else if (index === -1) {
						list.push(tool);
					}
					return Object.assign({}, prev, { disabledTools: list });
				});
			}

			/** 一台服务器的全部方法一次性设为开/关（不受下面单个开关当前状态影响）。 */
			function setServerTools(sessionId, server, tools, enabled) {
				if (!Array.isArray(tools)) return Promise.resolve(false);
				return mutate({ op: "setServerTools", sessionId: sessionId, server: server, tools: tools.slice(), enabled: enabled }, function (prev) {
					var prefix = "mcp__" + server + "__";
					var list = prev.disabledTools.filter(function (name) { return name.indexOf(prefix) !== 0; });
					if (!enabled) {
						for (var i = 0; i < tools.length; i++) {
							if (typeof tools[i] === "string" && tools[i].indexOf(prefix) === 0 && list.indexOf(tools[i]) === -1) list.push(tools[i]);
						}
					}
					return Object.assign({}, prev, { disabledTools: list });
				});
			}

			function reset(sessionId) {
				return mutate({ op: "reset", sessionId: sessionId }, function (prev) {
					return Object.assign({}, prev, { disabledServers: [], disabledTools: [] });
				});
			}

			function open(anchor, sessionId) {
				setState({ open: true, anchor: anchor || null, sessionId: sessionId || state.sessionId, dialogServer: null });
				// 打开面板时静默刷新：保留已有快照，不闪「刷新中…」。
				void load(sessionId || state.sessionId, { silent: true });
			}

			function close() {
				if (!state.open) return;
				setState({ open: false, anchor: null, dialogServer: null });
			}

			function toggle(anchor, sessionId) {
				if (state.open) close();
				else open(anchor, sessionId);
			}

			function openDialog(serverName) {
				if (!state.open) return;
				setState({ dialogServer: serverName });
			}

			function closeDialog() {
				if (state.dialogServer === null) return;
				setState({ dialogServer: null });
			}

			/**
			 * 记录/清除当前会话（由 pill 组件上报）；会话切换时关闭浮层与弹框，
			 * 丢弃上一个会话的关闭状态并用本会话缓存/宿主数据重建快照。
			 */
			function setCurrentSession(sessionId) {
				var sid = typeof sessionId === "string" && sessionId !== "" ? sessionId : null;
				if (state.sessionId === sid) return;
				if (sid === null) {
					setState({ sessionId: null, open: false, anchor: null, dialogServer: null, snapshot: emptySnapshot() });
					return;
				}
				// 先用本会话自己的缓存兜底（缓存带 sessionId 校验），没有则空快照，随后拉宿主。
				var cached = readCache(sid);
				setState({
					sessionId: sid,
					open: false,
					anchor: null,
					dialogServer: null,
					snapshot: cached !== null ? cached : Object.assign(emptySnapshot(), { sessionId: sid })
				});
				// 有本会话缓存时静默刷新，避免每次切换会话/挂载都闪一下「读取中」。
				void load(sid, { silent: cached !== null });
			}

			return {
				subscribe: subscribe,
				getSnapshot: getSnapshot,
				load: load,
				open: open,
				close: close,
				toggle: toggle,
				openDialog: openDialog,
				closeDialog: closeDialog,
				setServer: setServer,
				setServerTools: setServerTools,
				setTool: setTool,
				reset: reset,
				setCurrentSession: setCurrentSession
			};
		}

		/* ------------------------------------------------------------ 图标 */

		function IconMcp() {
			return h("svg", {
				viewBox: "0 0 16 16", "aria-hidden": "true", focusable: "false"
			},
				h("rect", {
					x: 2, y: 2.5, width: 12, height: 11, rx: 2.5,
					fill: "none", stroke: "currentColor", strokeWidth: 1.4
				}),
				h("path", {
					d: "M5 5.5h2.4M5 8h2.4M5 10.5h2.4",
					fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round"
				}),
				h("circle", { cx: 11, cy: 6.2, r: 1.15, fill: "currentColor" }),
				h("circle", { cx: 11, cy: 9.8, r: 1.15, fill: "currentColor" })
			);
		}

		function IconRefresh() {
			return h("svg", { viewBox: "0 0 16 16", "aria-hidden": "true", focusable: "false" },
				h("path", {
					d: "M13 8a5 5 0 1 1-1.46-3.54M13 2.8v2.4h-2.4",
					fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round", strokeLinejoin: "round"
				})
			);
		}

		function IconClose() {
			return h("svg", { viewBox: "0 0 16 16", "aria-hidden": "true", focusable: "false" },
				h("path", { d: "M4 4l8 8M12 4l-8 8", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round" })
			);
		}

		function IconChevronRight() {
			return h("svg", { viewBox: "0 0 16 16", "aria-hidden": "true", focusable: "false" },
				h("path", { d: "M6 3.5l4.5 4.5L6 12.5", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" })
			);
		}

		/* ------------------------------------------------------------ 控件 */

		/**
		 * 官方 Switch 同款：role="switch" + aria-checked，36×20，外观完全由 CSS token 驱动。
		 */
		function Switch(props) {
			return h("button", {
				type: "button",
				role: "switch",
				"aria-checked": props.checked ? "true" : "false",
				"aria-label": props.label,
				title: props.title,
				disabled: props.disabled === true,
				className: "mtt-switch",
				onClick: function (event) {
					event.stopPropagation();
					if (typeof props.onChange === "function") props.onChange(!props.checked);
				}
			}, h("span", { className: "mtt-switch-thumb" }));
		}

		/**
		 * 输入框工具行入口胶囊。
		 */
		function McpPill(props) {
			var open = props.open;
			var snapshot = props.snapshot;
			var sessionId = props.sessionId;
			var t = props.t;
			var buttonRef = useRef(null);
			var count = offCount(snapshot);
			var dim = count > 0;
			var aligned = sessionId === undefined || sessionId === null || snapshot.sessionId === sessionId;

			useEffect(function () {
				props.store.setCurrentSession(sessionId);
			}, [props.store, sessionId]);

			var onClick = useCallback(function () {
				props.store.toggle(buttonRef.current, sessionId);
			}, [props.store, sessionId]);

			var title = t("pill.title") + (count > 0 ? " · " + t("pill.offCount", { n: count }) : " · " + t("pill.on"));
			return h("button", {
				ref: buttonRef,
				type: "button",
				className: "mtt-pill",
				"aria-label": title,
				"aria-haspopup": "dialog",
				"aria-expanded": open ? "true" : "false",
				title: title,
				"data-open": open ? "true" : "false",
				"data-dim": dim ? "true" : "false",
				onClick: onClick
			},
				h(IconMcp, null),
				h("span", null, t("pill.label")),
				aligned && count > 0 ? h("span", { className: "mtt-badge", "aria-hidden": "true" }, String(count)) : null
			);
		}

		/**
		 * 一级浮层：MCP 服务器清单。点击右侧箭头打开二级弹框（MethodsDialog）。
		 */
		function McpPanel(props) {
			var snapshot = props.snapshot;
			var sessionId = props.sessionId;
			var loading = props.loading;
			var error = props.error;
			var notice = props.notice;
			var pending = props.pending;
			var t = props.t;
			var store = props.store;
			var anchor = props.anchor;
			var dialogServer = props.dialogServer;

			var panelRef = props.panelRef;
			var posState = useState({ top: 0, left: 0, maxHeight: PANEL_MAX_HEIGHT, placement: "top" });
			var pos = posState[0];
			var setPos = posState[1];

			var reposition = useCallback(function () {
				var el = panelRef.current;
				var a = anchor;
				if (el === null || a === undefined || a === null) return;
				var vw = window.innerWidth;
				var vh = window.innerHeight;
				var rect = typeof a.getBoundingClientRect === "function" ? a.getBoundingClientRect() : null;
				if (rect === null) return;
				var width = Math.min(PANEL_WIDTH, vw - 2 * VIEWPORT_MARGIN);
				var left = Math.min(Math.max(VIEWPORT_MARGIN, rect.left), Math.max(VIEWPORT_MARGIN, vw - width - VIEWPORT_MARGIN));
				var height = el.offsetHeight || 240;
				var spaceAbove = rect.top - VIEWPORT_MARGIN - 6;
				var spaceBelow = vh - rect.bottom - VIEWPORT_MARGIN - 6;
				var desiredMax = Math.min(PANEL_MAX_HEIGHT, Math.max(140, vh * 0.7));
				var placement = spaceAbove >= Math.min(height, desiredMax) ? "top" : (spaceBelow >= Math.min(height, desiredMax) ? "bottom" : (spaceAbove >= spaceBelow ? "top" : "bottom"));
				var maxHeight = Math.max(96, Math.min(desiredMax, placement === "top" ? spaceAbove : spaceBelow));
				var usableHeight = Math.min(height, maxHeight);
				var top = placement === "top" ? Math.max(VIEWPORT_MARGIN, rect.top - 6 - usableHeight) : Math.min(rect.bottom + 6, vh - VIEWPORT_MARGIN - usableHeight);
				setPos({ top: Math.round(top), left: Math.round(left), maxHeight: Math.round(maxHeight), placement: placement });
			}, [anchor, panelRef]);

			useLayoutEffect(function () {
				if (!props.open) return undefined;
				reposition();
				var el = panelRef.current;
				var ro = null;
				if (typeof ResizeObserver !== "undefined" && el !== null) {
					ro = new ResizeObserver(function () { reposition(); });
					ro.observe(el);
				}
				var onScroll = function (event) {
					if (panelRef.current !== null && event && event.target instanceof Node && panelRef.current.contains(event.target)) return;
					reposition();
				};
				window.addEventListener("resize", onScroll);
				document.addEventListener("scroll", onScroll, true);
				return function () {
					if (ro !== null) ro.disconnect();
					window.removeEventListener("resize", onScroll);
					document.removeEventListener("scroll", onScroll, true);
				};
			}, [props.open, reposition]);

			// 点击外部关闭（面板、锚点按钮、二级弹框之外）。
			useEffect(function () {
				if (!props.open) return undefined;
				var onPointerDown = function (event) {
					var target = event.target;
					if (!(target instanceof Node)) return;
					if (panelRef.current !== null && panelRef.current.contains(target)) return;
					var a = anchor;
					if (a instanceof Node && a.contains(target)) return;
					if (target instanceof Element && target.closest("[data-mtt-dialog]") !== null) return;
					store.close();
				};
				document.addEventListener("pointerdown", onPointerDown, true);
				return function () {
					document.removeEventListener("pointerdown", onPointerDown, true);
				};
			}, [props.open, anchor, store, panelRef]);

			// Esc：优先关闭二级弹框，其次关闭一级浮层并归还焦点。
			useEffect(function () {
				if (!props.open) return undefined;
				var onKeyDown = function (event) {
					if (event.key !== "Escape") return;
					event.preventDefault();
					event.stopPropagation();
					if (dialogServer !== null) {
						store.closeDialog();
					} else {
						store.close();
						try {
							if (anchor !== null && anchor !== undefined && typeof anchor.focus === "function") anchor.focus();
						} catch (e) {
							// 忽略失焦
						}
					}
				};
				document.addEventListener("keydown", onKeyDown, true);
				return function () {
					document.removeEventListener("keydown", onKeyDown, true);
				};
			}, [props.open, dialogServer, anchor, store]);

			// 打开时把焦点移入浮层，避免影响输入框。
			useEffect(function () {
				if (!props.open || dialogServer !== null) return;
				var el = panelRef.current;
				if (el !== null && typeof el.focus === "function") {
					try { el.focus({ preventScroll: true }); } catch (e) { /* 忽略 */ }
				}
			}, [props.open, dialogServer]);

			// 二级弹框打开后：鼠标离开一级列表（且未进入二级弹框）自动关闭二级弹框。
			useEffect(function () {
				if (!props.open || dialogServer === null) return undefined;
				var hoverTimer = null;
				var clearHover = function () {
					if (hoverTimer !== null) {
						clearTimeout(hoverTimer);
						hoverTimer = null;
					}
				};
				var scheduleClose = function () {
					clearHover();
					hoverTimer = setTimeout(function () {
						hoverTimer = null;
						store.closeDialog();
					}, 220);
				};
				var onMove = function (event) {
					var target = event.target;
					if (!(target instanceof Node)) return;
					var panelEl = panelRef.current;
					var dialogEl = document.querySelector("[data-mtt-dialog]");
					if (panelEl !== null && panelEl.contains(target)) { clearHover(); return; }
					if (dialogEl !== null && dialogEl.contains(target)) { clearHover(); return; }
					// 指针还在锚点胶囊上时也不关，方便停留/再次点击。
					var a = anchor;
					if (a instanceof Node && a.contains(target)) { clearHover(); return; }
					if (hoverTimer === null) scheduleClose();
				};
				document.addEventListener("pointermove", onMove, true);
				return function () {
					clearHover();
					document.removeEventListener("pointermove", onMove, true);
				};
			}, [props.open, dialogServer, anchor, store, panelRef]);

			if (!props.open) return null;

			var hasSession = typeof sessionId === "string" && sessionId !== "";
			var totalServers = snapshot.servers.length;
			var anyOff = offCount(snapshot) > 0;
			var busyKey = function (key) { return pending[key] === true; };

			var body;
			if (error !== null && totalServers === 0) {
				body = h("div", { className: "mtt-empty", role: "alert" },
					h("div", null, t("panel.loadFailed", { reason: error })),
					h("div", { className: "mtt-empty-hint" },
						h("button", { type: "button", className: "mtt-text-btn", onClick: function () { void store.load(sessionId); } }, t("panel.retry"))
					)
				);
			} else if (loading && totalServers === 0) {
				body = h("div", { className: "mtt-empty", role: "status" }, t("panel.loading"));
			} else if (totalServers === 0) {
				body = h("div", { className: "mtt-empty" },
					h("div", null, t("panel.empty")),
					h("div", { className: "mtt-empty-hint" }, t("panel.emptyHint"))
				);
			} else {
				body = snapshot.servers.map(function (server) {
					var off = serverDisabled(snapshot, server.name);
					var stateKey = statusKey(server.status);
					var statusText = t("status." + stateKey) !== "status." + stateKey ? t("status." + stateKey) : t("status.unknown");
					var localOff = localOffCount(snapshot, server.name);
					var dialogOpen = dialogServer === server.name;
					return h("div", {
						key: server.name,
						className: "mtt-row",
						"data-server": server.name,
						"data-state": off ? "off" : "on",
						"data-dialog-open": dialogOpen ? "true" : "false",
						onMouseEnter: function () {
							// 二级弹框已打开时，悬停到别的服务器自动切换过去；未打开时不响应悬停。
							if (dialogServer !== null && dialogServer !== server.name) store.openDialog(server.name);
						}
					},
						h("div", { className: "mtt-row-text" },
							h("div", { className: "mtt-row-name", title: server.name }, server.name),
							h("div", { className: "mtt-row-meta" },
								server.managed ? h("span", { className: "mtt-status", "data-state": stateKey },
									h("span", { className: "mtt-dot", "aria-hidden": "true" }),
									h("span", null, statusText)
								) : null,
								h("span", null, t("server.tools", { n: server.tools.length })),
								off ? h("span", null, "· " + t("server.allDisabled"))
									: (localOff > 0 ? h("span", null, "· " + t("server.disabledCount", { n: localOff })) : null)
							)
						),
						h(Switch, {
							checked: !off,
							label: t("server.switch", { name: server.name }),
							title: off ? t("server.allDisabled") : t("server.switch", { name: server.name }),
							disabled: busyKey("server:" + server.name) || !hasSession,
							onChange: function (next) {
								if (!hasSession) return;
								void store.setServer(sessionId, server.name, next);
							}
						}),
						h("button", {
							type: "button",
							className: "mtt-row-expand",
							"aria-haspopup": "dialog",
							"aria-expanded": dialogOpen ? "true" : "false",
							"aria-label": t("server.expand", { name: server.name }),
							title: t("server.expand", { name: server.name }),
							onClick: function () { store.openDialog(server.name); }
						}, h(IconChevronRight, null))
					);
				});
			}

			return h("div", {
				ref: panelRef,
				className: "mtt-panel",
				role: "dialog",
				"aria-modal": "false",
				"aria-label": t("panel.title"),
				"data-mtt-panel": "",
				tabIndex: -1,
				"data-placement": pos.placement,
				style: { top: pos.top + "px", left: pos.left + "px", maxHeight: pos.maxHeight + "px" }
			},
				h("div", { className: "mtt-panel-head" },
					h("div", null,
						h("div", { className: "mtt-panel-title" }, t("panel.title")),
						h("div", { className: "mtt-panel-sub" }, t("panel.subtitle"))
					),
					h("div", { className: "mtt-panel-actions" },
						h("button", {
							type: "button",
							className: "mtt-icon-btn",
							title: t("panel.refresh"),
							"aria-label": t("panel.refresh"),
							disabled: loading || !hasSession,
							onClick: function () { void store.load(sessionId, { silent: true }); }
						}, h(IconRefresh, null)),
						h("button", {
							type: "button",
							className: "mtt-icon-btn",
							title: t("panel.close"),
							"aria-label": t("panel.close"),
							onClick: function () { store.close(); }
						}, h(IconClose, null))
					)
				),
				h("div", { className: "mtt-panel-toolbar" },
					h("button", {
						type: "button",
						className: "mtt-text-btn",
						title: t("panel.resetTitle"),
						disabled: !anyOff || !hasSession,
						onClick: function () { if (hasSession) void store.reset(sessionId); }
					}, t("panel.reset")),
					h("span", {
						className: "mtt-status-text",
						"data-error": notice !== null && notice.kind === "error" ? "true" : "false",
						role: "status",
						"aria-live": "polite"
					}, notice !== null ? notice.text : "")
				),
				!hasSession && totalServers > 0 ? h("div", { className: "mtt-empty", style: { padding: "4px 12px 8px", textAlign: "left", fontSize: 12 } }, t("panel.sessionMissing")) : null,
				h("div", { className: "mtt-panel-body" }, body)
			);
		}

		/**
		 * 二级弹框：某个 MCP 服务器的逐方法开关。与一级浮层同款菜单表面，
		 * 贴在它旁边（优先右侧，空间不足翻到左侧；上下与一级对齐并限制高度、内部滚动）。
		 * 无遮罩：点击外部会连同二级一起收起，Esc 先关二级。
		 */
		function MethodsDialog(props) {
			var snapshot = props.snapshot;
			var sessionId = props.sessionId;
			var server = props.server;
			var pending = props.pending;
			var t = props.t;
			var store = props.store;
			var anchor = props.anchor;
			var panelRef = props.panelRef;
			if (server === undefined || server === null) return null;

			var hasSession = typeof sessionId === "string" && sessionId !== "";
			var off = serverDisabled(snapshot, server.name);
			var stateKey = statusKey(server.status);
			var statusText = t("status." + stateKey) !== "status." + stateKey ? t("status." + stateKey) : t("status.unknown");
			var busyKey = function (key) { return pending[key] === true; };

			var dialogRef = useRef(null);
			var previousFocusRef = useRef(null);
			var posState = useState({ top: 0, left: 0, maxHeight: DIALOG_MAX_HEIGHT, placement: "right" });
			var pos = posState[0];
			var setPos = posState[1];

			var reposition = useCallback(function () {
				var el = dialogRef.current;
				var a = anchor;
				if (el === null || a === undefined || a === null) return;
				var vw = window.innerWidth;
				var vh = window.innerHeight;
				var rect = typeof a.getBoundingClientRect === "function" ? a.getBoundingClientRect() : null;
				if (rect === null) return;
				var width = Math.min(DIALOG_WIDTH, vw - 2 * VIEWPORT_MARGIN);
				var gap = 6;
				var panelRect = panelRef.current !== null ? panelRef.current.getBoundingClientRect() : null;
				var ref = panelRect !== null && panelRect.width > 0 ? panelRect : rect;
				var spaceRight = vw - ref.right - VIEWPORT_MARGIN - gap;
				var spaceLeft = ref.left - VIEWPORT_MARGIN - gap;
				var placement = spaceRight >= width || spaceRight >= spaceLeft ? "right" : "left";
				var left = placement === "right"
					? ref.right + gap
					: ref.left - gap - width;
				left = Math.min(Math.max(VIEWPORT_MARGIN, left), Math.max(VIEWPORT_MARGIN, vw - width - VIEWPORT_MARGIN));
				var height = el.offsetHeight || 240;
				var desiredMax = Math.min(DIALOG_MAX_HEIGHT, Math.max(120, vh - 2 * VIEWPORT_MARGIN));
				// 顶边尽量与一级弹框齐平，再夹在视口内。
				var preferredTop = panelRect !== null && panelRect.height > 0 ? panelRect.top : rect.top;
				var top = Math.min(Math.max(VIEWPORT_MARGIN, preferredTop), Math.max(VIEWPORT_MARGIN, vh - VIEWPORT_MARGIN - Math.min(height, desiredMax)));
				var maxHeight = Math.max(96, Math.min(desiredMax, vh - top - VIEWPORT_MARGIN));
				setPos({ top: Math.round(top), left: Math.round(left), maxHeight: Math.round(maxHeight), placement: placement });
			}, [anchor, panelRef]);

			useLayoutEffect(function () {
				reposition();
				var el = dialogRef.current;
				var ro = null;
				if (typeof ResizeObserver !== "undefined" && el !== null) {
					ro = new ResizeObserver(function () { reposition(); });
					ro.observe(el);
				}
				var onScroll = function (event) {
					if (el !== null && event && event.target instanceof Node && el.contains(event.target)) return;
					reposition();
				};
				window.addEventListener("resize", onScroll);
				document.addEventListener("scroll", onScroll, true);
				return function () {
					if (ro !== null) ro.disconnect();
					window.removeEventListener("resize", onScroll);
					document.removeEventListener("scroll", onScroll, true);
				};
			}, [reposition]);

			useEffect(function () {
				var dialog = dialogRef.current;
				if (dialog === null) return undefined;
				previousFocusRef.current = document.activeElement;
				var focusable = "button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex=\"-1\"])";
				var first = dialog.querySelector(focusable);
				try { (first || dialog).focus({ preventScroll: true }); } catch (e) { /* 忽略 */ }
				return function () {
					var prev = previousFocusRef.current;
					previousFocusRef.current = null;
					try {
						if (prev !== null && prev !== undefined && prev.isConnected && typeof prev.focus === "function") prev.focus({ preventScroll: true });
					} catch (e) { /* 忽略 */ }
				};
			}, []);

			var onDialogKeyDown = function (event) {
				if (event.key !== "Tab") return;
				var dialog = dialogRef.current;
				if (dialog === null) return;
				var focusable = "button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex=\"-1\"])";
				var items = Array.prototype.slice.call(dialog.querySelectorAll(focusable)).filter(function (el) {
					return el.getClientRects().length > 0;
				});
				if (items.length === 0) {
					event.preventDefault();
					dialog.focus();
					return;
				}
				var firstEl = items[0];
				var lastEl = items[items.length - 1];
				var active = document.activeElement;
				if (event.shiftKey) {
					if (active === firstEl || active === dialog || !dialog.contains(active)) {
						event.preventDefault();
						lastEl.focus();
					}
				} else if (active === lastEl || !dialog.contains(active)) {
					event.preventDefault();
					firstEl.focus();
				}
			};

			// “全部方法”总开关：只看该服务器是否全部关闭，不受下面单个开关当前分布影响。
			var allMethodsOn = !off && server.tools.length > 0 && server.tools.every(function (tool) {
				return snapshot.disabledTools.indexOf(tool.name) === -1;
			});
			var allMethodsBusy = busyKey("server-tools:" + server.name);
			var allToolsNames = server.tools.map(function (tool) { return tool.name; });

			var rows;
			if (server.tools.length === 0) {
				rows = h("div", { className: "mtt-empty" }, t("dialog.noTools"));
			} else {
				rows = server.tools.map(function (tool) {
					var toolOff = snapshot.disabledTools.indexOf(tool.name) !== -1;
					var checked = !off && !toolOff;
					return h("div", {
						key: tool.name,
						className: "mtt-tool-row",
						"data-tool": tool.name,
						"data-off": toolOff ? "true" : "false",
						"data-blocked": off ? "true" : "false"
					},
						h("div", { className: "mtt-tool-text" },
							h("div", { className: "mtt-tool-name", title: tool.name }, tool.method),
							tool.description !== "" ? h("div", { className: "mtt-tool-desc", title: tool.description }, tool.description) : null
						),
						h(Switch, {
							checked: checked,
							label: t("tool.switch", { name: tool.method }),
							title: off ? t("tool.blockedByServer") : t("tool.switch", { name: tool.method }),
							disabled: off || !hasSession || busyKey("tool:" + tool.name),
							onChange: function (next) {
								if (!hasSession || off) return;
								void store.setTool(sessionId, tool.name, next);
							}
						})
					);
				});
			}

			var allRow = server.tools.length === 0 ? null : h("div", {
				className: "mtt-tool-row mtt-all-row",
				"data-all-methods": "true",
				"data-off": allMethodsOn ? "false" : "true"
			},
				h("div", { className: "mtt-tool-text" },
					h("div", { className: "mtt-tool-name" }, t("dialog.allMethods")),
					h("div", { className: "mtt-tool-desc" }, t("dialog.allMethodsSub", { n: server.tools.length }))
				),
				h(Switch, {
					checked: allMethodsOn,
					label: t("dialog.allMethods"),
					title: off ? t("tool.blockedByServer") : t("dialog.allMethods"),
					disabled: off || !hasSession || allMethodsBusy,
					onChange: function (next) {
						if (!hasSession || off) return;
						void store.setServerTools(sessionId, server.name, allToolsNames, next);
					}
				})
			);

			return h("div", {
				ref: dialogRef,
				className: "mtt-dialog",
				"data-mtt-dialog": "",
				"data-placement": pos.placement,
				role: "dialog",
				"aria-modal": "false",
				"aria-label": t("dialog.title", { name: server.name }),
				tabIndex: -1,
				onKeyDown: onDialogKeyDown,
				style: { top: pos.top + "px", left: pos.left + "px", maxHeight: pos.maxHeight + "px" }
			},
				h("div", { className: "mtt-dialog-head" },
					h("div", { className: "mtt-dialog-head-text" },
						h("h2", { className: "mtt-dialog-title" }, t("dialog.title", { name: server.name })),
						h("div", { className: "mtt-dialog-sub" },
							server.managed ? statusText + " · " : "",
							t("server.tools", { n: server.tools.length })
						)
					),
					h("button", {
						type: "button",
						className: "mtt-icon-btn",
						title: t("dialog.close"),
						"aria-label": t("dialog.close"),
						onClick: function () { store.closeDialog(); }
					}, h(IconClose, null))
				),
				off ? h("div", { className: "mtt-banner", role: "status" },
					h("span", null, t("dialog.serverOff")),
					h("button", {
						type: "button",
						className: "mtt-text-btn",
						disabled: !hasSession || busyKey("server:" + server.name),
						onClick: function () {
							if (!hasSession) return;
							void store.setServer(sessionId, server.name, true);
						}
					}, t("dialog.enableServer"))
				) : null,
				allRow,
				h("div", { className: "mtt-dialog-body", role: "group", "aria-label": t("dialog.toolsLabel") }, rows)
			);
		}

		/* ------------------------------------------------------------ 组件工厂 */

		function apply(ctx) {
			if (ctx === undefined || ctx.slots === undefined) return;

			var locale = typeof ctx.get === "function" ? ctx.get("locale") : undefined;
			var t = createTranslator(ctx);
			var translate = createTranslator(ctx);
			var tRef = { current: translate };
			var syncLocale = function () {
				var zhNow = prefersChinese(locale);
				localeIsChinese = function () { return zhNow; };
				tRef.current = createTranslator(ctx);
			};
			syncLocale();
			tGlobal = function (key, params) { return tRef.current(key, params); };
			ctx.effect(function () {
				if (locale === undefined || typeof locale.subscribe !== "function") return function () {};
				return locale.subscribe(function () { syncLocale(); });
			}, "mcp-tool-toggles: locale binding");

			if (locale !== undefined && typeof locale.register === "function") {
				ctx.effect(function () {
					try {
						return locale.register(NS, { zh: zh, en: en });
					} catch (e) {
						try { console.warn("[mcp-tool-toggles] 注册字典失败，改用自带兜底：", e); } catch (e2) { /* 忽略 */ }
						return function () {};
					}
				}, "mcp-tool-toggles: dictionaries");
			}

			ctx.effect(function () {
				if (typeof document === "undefined") return function () {};
				var existing = document.querySelector("style[data-plugin-css=" + JSON.stringify(STYLE_ID) + "]");
				if (existing !== null) return function () {};
				var tag = document.createElement("style");
				tag.dataset.plugin = PLUGIN_ID;
				tag.dataset.pluginCss = STYLE_ID;
				tag.textContent = CSS;
				document.head.appendChild(tag);
				return function () { tag.remove(); };
			}, "mcp-tool-toggles: styles");

			var store = createStore();

			function useStore() {
				return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
			}

			function PillEntry(props) {
				var state = useStore();
				return h(McpPill, {
					store: store,
					snapshot: state.snapshot,
					open: state.open,
					sessionId: props.sessionId,
					t: tRef.current
				});
			}

			ctx.slots.inject("conversation.input.left", function () {
				return ctx.slots.register({
					name: "conversation.input.left",
					id: SLOT_ENTRY_ID,
					order: 55,
					label: function () { return t("pill.label"); },
					locale: NS
				}, PillEntry);
			});

			function OverlayEntry() {
				var state = useStore();
				var panelRef = useRef(null);
				var dialogServer = null;
				if (state.dialogServer !== null) {
					for (var i = 0; i < state.snapshot.servers.length; i++) {
						if (state.snapshot.servers[i].name === state.dialogServer) {
							dialogServer = state.snapshot.servers[i];
							break;
						}
					}
				}
				return h(Fragment, null,
					h(McpPanel, {
						store: store,
						open: state.open,
						anchor: state.anchor,
						panelRef: panelRef,
						snapshot: state.snapshot,
						sessionId: state.sessionId,
						loading: state.loading,
						error: state.error,
						pending: state.pending,
						notice: state.notice,
						dialogServer: state.dialogServer,
						t: tRef.current
					}),
					state.dialogServer !== null && dialogServer !== null
						? h(MethodsDialog, {
							store: store,
							anchor: state.anchor,
							panelRef: panelRef,
							snapshot: state.snapshot,
							sessionId: state.sessionId,
							server: dialogServer,
							pending: state.pending,
							t: tRef.current
						})
						: null
				);
			}

			ctx.slots.inject("shell.overlay", function () {
				return ctx.slots.register({
					name: "shell.overlay",
					id: OVERLAY_ENTRY_ID,
					order: 60
				}, OverlayEntry);
			});

			ctx.on("connection/reset", function () {
				var snap = store.getSnapshot();
				if (snap.open && typeof snap.sessionId === "string") void store.load(snap.sessionId, { silent: true });
			});
		}

		exports.apply = apply;
		exports.inject = ["slots", "locale"];
		exports.__internal = {
			STATE_PATH: STATE_PATH,
			normalizeSnapshot: normalizeSnapshot,
			readCache: readCache,
			emptySnapshot: emptySnapshot,
			serverDisabled: serverDisabled,
			offCount: offCount,
			statusKey: statusKey
		};
		return module.exports;
	}
});
