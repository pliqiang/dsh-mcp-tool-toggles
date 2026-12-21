/**
 * dsh-mcp-tool-toggles — 宿主半边。
 *
 * 作用：给浏览器半边的 MCP 总入口提供宿主能力——
 *   1. 枚举所有 MCP 服务器（mcpManager 受管服务器 + 工具注册表里出现的静态/插件
 *      MCP 工具 `mcp__<server>__<method>`）以及每台服务器的全部 MCP 方法；
 *   2. 按会话维护「被关闭的服务器」与「被单独关闭的方法」，持久化到
 *      <DSH_HOME>/storages/dsh-mcp-tool-toggles/state.json（可用 config.stateFile 覆盖）；
 *      另有一份「上次配置」记录在 <DSH_HOME>/storages/dsh-mcp-tool-toggles/last-config.json
 *      （可用 config.lastConfigFile 覆盖），每次修改开关都会同步更新；新建会话继承它，
 *      已有会话（含正在运行的旧会话）仍按自己的会话记录生效，不被后续修改影响；
 *   3. 通过 `agent.ctx.tools.restrict({ deny })` 把被关闭的 MCP 工具从该会话模型工具表
 *      隐藏，并用 `agent.ctx.tools.guard()` 在执行路径上兜底（覆盖按需加载等
 *      restrict 掩码覆盖不到的情况）；
 *   4. 向模型提供 `mcp_list_disabled` / `mcp_request_enable` 两个工具：被关闭的 MCP
 *      服务器/方法只向模型暴露「服务器级说明」（MCP instructions）与方法名，不暴露
 *      方法说明；模型可以申请临时开启，临时开启只生效 3 个对话轮次（按 `turn/end`
 *      计数），到期自动恢复关闭并重新隐藏；
 *   5. 通过 `ctx.webServer.register()` 提供同源 `GET|POST /plugins/dsh-mcp-tool-toggles/state`
 *      路由（默认 auth required，由 connection 的浏览器鉴权围栏把关）。
 *
 * 注意：开关只影响「模型在该会话里能看到/能调用哪些 MCP 方法」，不会停止/重启
 * MCP 服务器进程本身；服务器连接状态仍由 mcpManager 完整展示。
 *
 * 数据形状：
 *   state.json: { "version": 1, "sessions": { "<sessionId>": { "disabledServers": [...], "disabledTools": [...], "updatedAt": 0 } } }
 *   last-config.json: { "version": 1, "disabledServers": [...], "disabledTools": [...], "updatedAt": 0 }
 *
 * @module dsh-mcp-tool-toggles
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

/** 插件诊断名。 */
export const name = "mcp-tool-toggles";

/** 需要宿主服务：工具注册表（枚举 MCP 工具、按 agent 作用域套 restrict/guard）。 */
export const inject = ["tools"];

/** 浏览器半边读写的状态路由（精确匹配）。 */
const STATE_PATH = "/plugins/dsh-mcp-tool-toggles/state";

/** 状态文件格式版本。 */
const STATE_VERSION = 1;

/** 状态文件默认子目录（相对 DSH 主目录）。 */
const STATE_DIR = ["storages", "dsh-mcp-tool-toggles"];

/** POST 体上限：只含 sessionId / tool / server 名字，64 KiB 足够。 */
const MAX_BODY_BYTES = 64 * 1024;

/** 每会话最多记住的服务器 / 方法关闭条数，防御异常输入。 */
const MAX_PER_LIST = 2000;

/** 最多保留的会话状态条数（超出按插入顺序淘汰最旧）。 */
const MAX_SESSIONS = 500;

/** 会话 id 合法字符（与 DSH 其他插件网关同规则，防对象键注入）。 */
const SESSION_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,160}$/;

/** 服务器名（mcpManager 受管名 + 静态 MCP 工具的命名空间段）。 */
const SERVER_NAME_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;

/** MCP 工具公开名：`mcp__<server>__<raw>`（规整后仅含 [A-Za-z0-9_-]）。 */
const MCP_TOOL_NAME_PATTERN = /^mcp__[A-Za-z0-9_-]{1,128}$/;

/** 模型临时开启被关闭 MCP 条目后生效的轮次数量。 */
const TRANSIENT_TURNS = 3;

/** 模型可控的 MCP 辅助工具名。 */
const LIST_DISABLED_TOOL_NAME = "mcp_list_disabled";
const REQUEST_ENABLE_TOOL_NAME = "mcp_request_enable";

/** 模型临时开启说明段的名称与顺序（紧跟 mcp-client 的 MCP_SERVERS 3100）。 */
const DISABLED_PROMPT_SECTION_NAME = "mcp-tool-toggles:disabled";
const DISABLED_PROMPT_SECTION_ORDER = 3101;

/** 解析 DSH 主目录：`$DSH_HOME` > `~/.dsh`（空白环境变量视为未设置）。 */
function resolveDshHome() {
	const configured = (process.env.DSH_HOME ?? "").trim();
	if (configured !== "") return configured;
	return path.join(homedir(), ".dsh");
}

/** 展开 `~` / `~/` / `~\` 前缀（只处理当前用户）。 */
function expandHome(value) {
	if (value === "~") return homedir();
	if (value.startsWith("~/") || value.startsWith("~\\")) return path.join(homedir(), value.slice(2));
	return value;
}

/** 状态文件位置：条目 config 的 `stateFile` 优先，否则落在 DSH 主目录下。 */
export function resolveStateFile(config) {
	const configured = typeof config?.stateFile === "string" ? config.stateFile.trim() : "";
	if (configured !== "") return path.resolve(expandHome(configured));
	return path.join(resolveDshHome(), ...STATE_DIR, "state.json");
}

/** 「上次配置」文件位置：条目 config 的 `lastConfigFile` 优先，否则与 state.json 同目录。 */
export function resolveLastConfigFile(config) {
	const configured = typeof config?.lastConfigFile === "string" ? config.lastConfigFile.trim() : "";
	if (configured !== "") return path.resolve(expandHome(configured));
	return path.join(path.dirname(resolveStateFile(config)), "last-config.json");
}

/** 干净的字符串列表：非空字符串、去重保序、截断到上限。 */
function normalizeStringList(value, pattern) {
	if (!Array.isArray(value)) return [];
	const seen = new Set();
	const out = [];
	for (const item of value) {
		if (typeof item !== "string") continue;
		const text = item.trim();
		if (text === "" || seen.has(text) || (pattern !== undefined && !pattern.test(text))) continue;
		seen.add(text);
		out.push(text);
		if (out.length >= MAX_PER_LIST) break;
	}
	return out;
}

/** 规范化单个会话记录；空记录返回 null。 */
function normalizeSessionRecord(value) {
	const disabledServers = normalizeStringList(value?.disabledServers, SERVER_NAME_PATTERN);
	const disabledTools = normalizeStringList(value?.disabledTools, MCP_TOOL_NAME_PATTERN);
	if (disabledServers.length === 0 && disabledTools.length === 0) return null;
	const updatedAt = Number.isFinite(value?.updatedAt) ? value.updatedAt : 0;
	return { disabledServers, disabledTools, updatedAt };
}

/** 规范化整份持久化状态。 */
export function normalizeState(value) {
	const sessions = new Map();
	const rawSessions = value !== null && typeof value === "object" && !Array.isArray(value) ? value.sessions : undefined;
	if (rawSessions !== null && typeof rawSessions === "object" && !Array.isArray(rawSessions)) {
		for (const key of Object.keys(rawSessions)) {
			if (!SESSION_ID_PATTERN.test(key)) continue;
			const record = normalizeSessionRecord(rawSessions[key]);
			if (record !== null) sessions.set(key, record);
		}
	}
	return { version: STATE_VERSION, sessions };
}

/** 规范化「上次配置」记录；空记录返回 null。 */
export function normalizeLastConfig(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
	const disabledServers = normalizeStringList(value.disabledServers, SERVER_NAME_PATTERN);
	const disabledTools = normalizeStringList(value.disabledTools, MCP_TOOL_NAME_PATTERN);
	if (disabledServers.length === 0 && disabledTools.length === 0) return null;
	const updatedAt = Number.isFinite(value.updatedAt) ? value.updatedAt : 0;
	return { disabledServers, disabledTools, updatedAt };
}

/** 把内存里的「上次配置」转为可落盘对象。 */
function serializeLastConfig(lastConfig) {
	if (lastConfig === null) return JSON.stringify({ version: STATE_VERSION, disabledServers: [], disabledTools: [], updatedAt: 0 }, null, 2) + "\n";
	return JSON.stringify(
		{
			version: STATE_VERSION,
			disabledServers: [...lastConfig.disabledServers],
			disabledTools: [...lastConfig.disabledTools],
			updatedAt: lastConfig.updatedAt,
		},
		null,
		2,
	) + "\n";
}

/** 读取「上次配置」文件；不存在/损坏按空配置处理。 */
async function readLastConfigFile(file, logger) {
	let raw;
	try {
		raw = await readFile(file, "utf8");
	} catch (error) {
		if (error?.code === "ENOENT") return null;
		logger.warn(`mcp-tool-toggles: 读取 ${file} 失败，按空配置处理：${String(error)}`);
		return null;
	}
	try {
		return normalizeLastConfig(JSON.parse(raw));
	} catch (error) {
		logger.warn(`mcp-tool-toggles: ${file} 不是合法 JSON，按空配置处理：${String(error)}`);
		return null;
	}
}

/** 原子写「上次配置」文件。 */
async function writeLastConfigFile(file, lastConfig) {
	await mkdir(path.dirname(file), { recursive: true });
	const temp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
	await writeFile(temp, serializeLastConfig(lastConfig), "utf8");
	await rename(temp, file);
}

/** 把内存状态转为可落盘的普通对象。 */
function serializeState(state) {
	const sessions = {};
	for (const [key, record] of state.sessions) {
		sessions[key] = {
			disabledServers: [...record.disabledServers],
			disabledTools: [...record.disabledTools],
			updatedAt: record.updatedAt,
		};
	}
	return JSON.stringify({ version: STATE_VERSION, sessions }, null, 2) + "\n";
}

/** 读取状态文件；不存在按空状态处理，损坏数据记 warn 后按空状态处理。 */
async function readStateFile(file, logger) {
	let raw;
	try {
		raw = await readFile(file, "utf8");
	} catch (error) {
		if (error?.code === "ENOENT") return { version: STATE_VERSION, sessions: new Map() };
		logger.warn(`mcp-tool-toggles: 读取 ${file} 失败，按空状态处理：${String(error)}`);
		return { version: STATE_VERSION, sessions: new Map() };
	}
	try {
		return normalizeState(JSON.parse(raw));
	} catch (error) {
		logger.warn(`mcp-tool-toggles: ${file} 不是合法 JSON，按空状态处理：${String(error)}`);
		return { version: STATE_VERSION, sessions: new Map() };
	}
}

/** 原子写状态文件：同目录临时文件 + rename。 */
async function writeStateFile(file, state) {
	await mkdir(path.dirname(file), { recursive: true });
	const temp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
	await writeFile(temp, serializeState(state), "utf8");
	await rename(temp, file);
}

/** 深拷贝内存状态，供写前变更与失败回滚。 */
function cloneState(state) {
	const sessions = new Map();
	for (const [key, record] of state.sessions) {
		sessions.set(key, {
			disabledServers: [...record.disabledServers],
			disabledTools: [...record.disabledTools],
			updatedAt: record.updatedAt,
		});
	}
	return { version: STATE_VERSION, sessions };
}

/** MCP 工具公开名前缀。 */
export function mcpPrefix(serverName) {
	return `mcp__${serverName}__`;
}

/** 从 MCP 工具公开名解析归属服务器：优先匹配已知受管服务器（最长前缀），否则按首段拆分。 */
export function ownerOfTool(toolName, knownServers) {
	if (knownServers !== undefined) {
		let best = "";
		for (const candidate of knownServers) {
			if (typeof candidate !== "string" || candidate === "") continue;
			if (candidate.length > best.length && toolName.startsWith(mcpPrefix(candidate))) best = candidate;
		}
		if (best !== "") return best;
	}
	const rest = toolName.startsWith("mcp__") ? toolName.slice(5) : toolName;
	const index = rest.indexOf("__");
	return index > 0 ? rest.slice(0, index) : rest;
}

/** 从 MCP 工具公开名取展示用的原始方法名（去掉 `mcp__<server>__` 前缀）。 */
export function methodOfTool(toolName, serverName) {
	const prefix = mcpPrefix(serverName);
	return toolName.startsWith(prefix) ? toolName.slice(prefix.length) : toolName;
}

/** 工具描述首行摘要，限制长度，避免把整段 schema 文本塞进快照。 */
function summarizeDescription(description) {
	if (typeof description !== "string") return "";
	const line = description.trim().split(/\r?\n/, 1)[0].replace(/\s+/g, " ").trim();
	return line.length > 240 ? `${line.slice(0, 239)}…` : line;
}

/** 判断工具是否属于某台被关闭的服务器。 */
function isServerDisabledForTool(toolName, disabledServers) {
	for (const server of disabledServers) {
		if (toolName.startsWith(mcpPrefix(server))) return true;
	}
	return false;
}

/**
 * 计算某会话需要从模型工具表 deny 掉的 MCP 公开工具名：
 *   - 被单独关闭的方法（无论当前是否已注册都保留在 deny 里，工具重新出现时立即生效）；
 *   - 属于被关闭服务器的所有当前已注册 MCP 方法（服务器打开期间新注册的方法也会被隐藏）。
 * transient 是模型临时开启记录（Map<sessionId, { servers: Map, tools: Map }>）：
 * 在其中的服务器/方法视为已开启，不进入 deny。
 */
export function computeDeniedToolNames(state, sessionId, registeredMcpToolNames, transient) {
	const view = transientViewOf(transient, sessionId);
	const record = sessionId === undefined ? undefined : state.sessions.get(sessionId);
	const effective = effectiveFromRecord(record, view);
	const out = new Set(effective.disabledTools);
	if (effective.disabledServers.length > 0) {
		for (const toolName of registeredMcpToolNames) {
			if (isTemporarilyAllowed(toolName, view)) continue;
			if (isServerDisabledForTool(toolName, effective.disabledServers)) out.add(toolName);
		}
	}
	for (const toolName of [...out]) {
		if (isTemporarilyAllowed(toolName, view)) out.delete(toolName);
	}
	return [...out].sort();
}

/**
 * 临时开启是否放行某个 MCP 公开工具：
 *   - 整台服务器临时开启：该服务器下所有工具放行；
 *   - 单方法临时开启：该工具放行；若该服务器是按需加载的 on-demand 服务器，
 *     同时放行它的加载器 `mcp__<server>__load_tools`，否则模型无法加载该工具。
 */
function isTemporarilyAllowed(toolName, view) {
	if (view === undefined || view === null) return false;
	const tools = view.tools instanceof Set ? view.tools : new Set();
	const servers = view.servers instanceof Set ? view.servers : new Set();
	if (tools.has(toolName)) return true;
	const server = ownerOfTool(toolName, [...servers]);
	if (servers.has(server)) return true;
	if (toolName === `${mcpPrefix(server)}load_tools`) {
		for (const tool of tools) {
			if (tool.startsWith(mcpPrefix(server))) return true;
		}
	}
	return false;
}

/**
 * 应用临时开启（模型申请、限时 3 轮）之后，某会话实际仍然关闭的服务器/方法。
 * 返回的服务器/方法列表用于 restrict/guard 与模型可见性判断。
 */
export function computeEffectiveDisabled(state, sessionId, transient) {
	const record = sessionId === undefined ? undefined : state.sessions.get(sessionId);
	return effectiveFromRecord(record, transientViewOf(transient, sessionId));
}

/** 把内部 Map 形式或 Set 视图形式的临时开启记录统一成 { servers:Set, tools:Set }。 */
function transientViewOf(transient, sessionId) {
	if (transient === undefined || transient === null) return { servers: new Set(), tools: new Set() };
	if (transient instanceof Map) {
		const entry = transient.get(sessionId);
		const serverMap = entry?.servers;
		const toolMap = entry?.tools;
		return {
			servers: new Set(serverMap instanceof Map ? serverMap.keys() : []),
			tools: new Set(toolMap instanceof Map ? toolMap.keys() : []),
		};
	}
	return {
		servers: transient.servers instanceof Set ? transient.servers : new Set(),
		tools: transient.tools instanceof Set ? transient.tools : new Set(),
	};
}

/** 按 record + 临时开启视图（Set 形式）计算实际仍关闭的服务器/方法。 */
function effectiveFromRecord(record, view) {
	const temporaryServers = view?.servers instanceof Set ? view.servers : new Set();
	const temporaryTools = view?.tools instanceof Set ? view.tools : new Set();
	const temporaryServerList = [...temporaryServers];
	const disabledServers = (record?.disabledServers ?? []).filter((name) => !temporaryServers.has(name));
	const disabledTools = (record?.disabledTools ?? []).filter((name) =>
		!temporaryTools.has(name)
		&& !(temporaryServerList.length > 0 && isServerDisabledForTool(name, temporaryServerList)),
	);
	return { disabledServers, disabledTools };
}

/** 从 mcp-client 注册的 `mcp:<server>` 提示段里取出服务器级说明（去掉标题行）。 */
function serverInstructionsFromSection(text) {
	if (typeof text !== "string") return "";
	const trimmed = text.trim();
	if (trimmed === "") return "";
	const lines = trimmed.split(/\r?\n/);
	if (lines[0].startsWith("### MCP server:")) return lines.slice(1).join("\n").trim();
	return trimmed;
}

/** 取 on-demand 目录段的服务器名（`mcp:<server>:tools` -> `<server>`）。 */
function catalogServerOf(name) {
	if (typeof name !== "string" || !name.startsWith("mcp:") || !name.endsWith(":tools")) return undefined;
	const server = name.slice(4, -6);
	return server === "" ? undefined : server;
}

/** 对装配快照做会话级过滤：隐藏被关闭服务器/方法的 on-demand 方法说明，保留服务器级说明。 */
export function filterPromptSections(sections, record, transient) {
	if (!Array.isArray(sections)) return sections;
	const effective = effectiveFromRecord(record, transient);
	const view = {
		servers: transient?.servers instanceof Set ? transient.servers : new Set(),
		tools: transient?.tools instanceof Set ? transient.tools : new Set(),
	};
	for (const section of sections) {
		if (section === null || typeof section !== "object") continue;
		const server = catalogServerOf(section.name);
		if (server === undefined) continue;
		if (view.servers.has(server)) continue;
		if (effective.disabledServers.includes(server)) {
			// 整台服务器关闭：只保留被单独临时开启的方法（若有），其余目录行一律隐藏。
			const prefix = mcpPrefix(server);
			const enabledMethods = new Set();
			for (const tool of view.tools) {
				if (tool.startsWith(prefix)) enabledMethods.add(tool.slice(prefix.length));
			}
			if (enabledMethods.size === 0 || typeof section.text !== "string") {
				section.text = "";
			} else {
				section.text = keepCatalogLines(section.text, (name) => enabledMethods.has(name));
			}
			continue;
		}
		const disabledMethods = new Set();
		const prefix = mcpPrefix(server);
		for (const tool of effective.disabledTools) {
			if (tool.startsWith(prefix)) disabledMethods.add(tool.slice(prefix.length));
		}
		if (disabledMethods.size > 0 && typeof section.text === "string") {
			section.text = keepCatalogLines(section.text, (name) => !disabledMethods.has(name));
		}
	}
	return sections;
}

/** 按谓词保留 on-demand 目录中的方法行（`- <name>` / `- <name>: 说明`），非方法行原样保留。 */
function keepCatalogLines(text, keep) {
	const lines = text.split(/\r?\n/);
	const out = [];
	let keptMethod = false;
	let dropped = false;
	for (const line of lines) {
		const match = /^- ([^:\s]+)(?::|\s|$)/.exec(line);
		if (match === null) {
			out.push(line);
			continue;
		}
		if (keep(match[1])) {
			out.push(line);
			keptMethod = true;
		} else {
			dropped = true;
		}
	}
	if (dropped && !keptMethod) return "";
	return out.join("\n");
}

/** 取受管服务器名列表。 */
function knownServerNames(ctx) {
	return listManagedServers(ctx).map((view) => view.name);
}

/** 读取所有已注册工具（未限制的全局视图）；根注册表未就绪时返回空列表。 */
function listRegisteredTools(ctx) {
	try {
		const tools = ctx.tools.getAll();
		return Array.isArray(tools) ? tools : [];
	} catch {
		return [];
	}
}

/** 读取 mcpManager 的受管服务器列表；服务缺席/异常时返回空数组。 */
function listManagedServers(ctx) {
	let manager;
	try {
		manager = typeof ctx.get === "function" ? ctx.get("mcpManager") : undefined;
	} catch {
		manager = undefined;
	}
	if (manager === undefined || typeof manager.list !== "function") return [];
	try {
		const list = manager.list();
		if (!Array.isArray(list)) return [];
		return list.filter((view) => view !== null && typeof view === "object" && typeof view.name === "string");
	} catch {
		return [];
	}
}

/** 读取当前存活的 Agent 列表；agents 服务缺席/异常时返回空数组。 */
function listAgents(ctx) {
	let agents;
	try {
		agents = typeof ctx.get === "function" ? ctx.get("agents") : undefined;
	} catch {
		agents = undefined;
	}
	if (agents === undefined || typeof agents.list !== "function") return [];
	try {
		const list = agents.list();
		return Array.isArray(list) ? list : [];
	} catch {
		return [];
	}
}

/** 取 Agent 对应的会话 id。 */
function sessionIdOf(agent) {
	if (agent === undefined || agent === null) return undefined;
	const id = agent.id ?? agent.session?.id ?? agent.session?.header?.id;
	return typeof id === "string" && id !== "" ? id : undefined;
}

/** 构造给浏览器半边的快照：服务器清单 + 每台服务器的方法 + 当前会话的关闭列表。 */
function buildSnapshot(ctx, state, sessionId) {
	const registered = listRegisteredTools(ctx);
	const mcpTools = [];
	for (const tool of registered) {
		if (tool === null || typeof tool !== "object" || typeof tool.name !== "string") continue;
		if (!tool.name.startsWith("mcp__")) continue;
		mcpTools.push({ name: tool.name, description: summarizeDescription(tool.description) });
	}
	const managed = listManagedServers(ctx);
	const knownNames = managed.map((view) => view.name);
	const buckets = new Map();
	for (const view of managed) {
		buckets.set(view.name, {
			name: view.name,
			managed: true,
			status: view.status ?? null,
			tools: [],
		});
	}
	for (const tool of mcpTools) {
		const owner = ownerOfTool(tool.name, knownNames);
		let bucket = buckets.get(owner);
		if (bucket === undefined) {
			bucket = { name: owner, managed: false, status: null, tools: [] };
			buckets.set(owner, bucket);
		}
		bucket.tools.push({
			name: tool.name,
			method: methodOfTool(tool.name, owner),
			description: tool.description,
		});
	}
	const servers = [];
	for (const bucket of buckets.values()) {
		bucket.tools.sort((a, b) => (a.method < b.method ? -1 : a.method > b.method ? 1 : a.name < b.name ? -1 : 1));
		servers.push(bucket);
	}
	const record = sessionId === undefined ? undefined : state.sessions.get(sessionId);
	return {
		version: STATE_VERSION,
		revision: state.revision ?? 0,
		sessionId: sessionId ?? null,
		disabledServers: record === undefined ? [] : [...record.disabledServers],
		disabledTools: record === undefined ? [] : [...record.disabledTools],
		servers,
	};
}

/** 发送 JSON 响应（no-store）。 */
function sendJson(res, status, payload) {
	res.statusCode = status;
	res.setHeader("content-type", "application/json; charset=utf-8");
	res.setHeader("cache-control", "no-store");
	res.end(JSON.stringify(payload));
}

/** 405 + Allow。 */
function sendMethodNotAllowed(res, allow) {
	res.statusCode = 405;
	res.setHeader("allow", allow);
	res.end();
}

/** 读取有上限的请求体；超限时排空并返回 null。 */
async function readBoundedBody(req) {
	const chunks = [];
	let size = 0;
	for await (const chunk of req) {
		size += chunk.byteLength;
		if (size > MAX_BODY_BYTES) {
			req.resume();
			return null;
		}
		chunks.push(chunk);
	}
	return Buffer.concat(chunks, size).toString("utf8");
}

/**
 * 宿主半边入口。
 * @param {import("@deepseek-ai/cordis").Context} ctx - 宿主 Cordis Context。
 * @param {{ stateFile?: string } | undefined} config - 条目配置。
 */
export async function apply(ctx, config) {
	const file = resolveStateFile(config);
	const lastConfigFile = resolveLastConfigFile(config);
	const logger = {
		warn: (message) => {
			try {
				if (typeof ctx.logger?.warn === "function") {
					ctx.logger.warn(message);
					return;
				}
			} catch {
				// 宿主 logger 不可用时退回 console
			}
			console.warn(`[mcp-tool-toggles] ${message}`);
		},
	};

	/** 内存状态（与磁盘同步）。 */
	let state = await readStateFile(file, logger);
	state.revision = 1;
	/** 「上次配置」：每次修改开关都同步更新；只给新会话继承，旧会话不受影响。 */
	let lastConfig = await readLastConfigFile(lastConfigFile, logger);
	let disposed = false;

	/** 存活 Agent 的 per-agent 控制记录：agent -> { agent, restrictDispose, appliedKey, guardDispose }。 */
	const attached = new Map();

	/**
	 * 运行时临时开启记录（不落盘）：sessionId -> { servers: Map<server, {at, turns}>, tools: Map<toolName, {at, turns}> }。
	 * 每次申请把对应条目的 turns 重置为 TRANSIENT_TURNS；每经过一次 turn/end 减 1，归零移除并重新收敛。
	 */
	const transient = new Map();

	/** 会话临时开启视图：把 Map 形式的记录投影成 computeEffectiveDisabled/filterPromptSections 期望的 Set 形式。 */
	function transientView(sessionId) {
		const entry = sessionId === undefined ? undefined : transient.get(sessionId);
		if (entry === undefined) return undefined;
		return { servers: new Set(entry.servers.keys()), tools: new Set(entry.tools.keys()) };
	}

	/** 取/建会话临时开启记录。 */
	function transientEntry(sessionId) {
		let entry = transient.get(sessionId);
		if (entry === undefined) {
			entry = { servers: new Map(), tools: new Map() };
			transient.set(sessionId, entry);
		}
		return entry;
	}

	/** 清除某会话的全部临时开启，返回是否有变化。 */
	function clearTransient(sessionId) {
		return transient.delete(sessionId);
	}

	/**
	 * 用户手动操作开关时，清除对应条目的临时开启（手动操作优先），返回是否有变化。
	 * 这样用户在模型临时开启期间再次手动关/开，不会留下矛盾的临时记录。
	 */
	function applyTransientManualCleanup(operation) {
		const entry = transient.get(operation.sessionId);
		if (entry === undefined) return false;
		if (operation.op === "reset") return clearTransient(operation.sessionId);
		let changed = false;
		const servers = new Set();
		const tools = new Set();
		if (operation.op === "setServer") servers.add(operation.server);
		else if (operation.op === "setTool") tools.add(operation.tool);
		else if (operation.op === "setServerTools") for (const tool of operation.tools) tools.add(tool);
		for (const server of servers) {
			if (entry.servers.delete(server)) changed = true;
			for (const tool of [...entry.tools.keys()]) {
				if (tool.startsWith(mcpPrefix(server)) && entry.tools.delete(tool)) changed = true;
			}
		}
		for (const tool of tools) {
			if (entry.tools.delete(tool)) changed = true;
			const server = ownerOfTool(tool, knownServerNames(ctx));
			if (entry.servers.delete(server)) changed = true;
		}
		if (entry.servers.size === 0 && entry.tools.size === 0) transient.delete(operation.sessionId);
		return changed;
	}

	/** 服务器说明缓存：/server/ -> 最近一次装配看到的说明文本（来自 mcp:<server> 段）。 */
	const serverInstructions = new Map();

	/** on-demand 目录方法名缓存：server -> Set<rawName>（不含方法说明，用于关闭时仍能列出方法名）。 */
	const serverCatalogMethods = new Map();

	/** 构造拒绝守卫的返回对象。 */
	function denialFor(toolName) {
		const reason = `MCP tool "${toolName}" is turned off for this session by the user's MCP tool toggles. Do not retry; tell the user to enable it in the composer's MCP menu if they want it, or call ${REQUEST_ENABLE_TOOL_NAME} to request temporary access for ${TRANSIENT_TURNS} turns.`;
		return { reason, info: { name: toolName, code: "MCP_TOOL_DISABLED" } };
	}

	/** 执行路径兜底守卫：restrict 覆盖不到的 MCP 工具（如按需加载）也按同一份会话状态拒绝。 */
	function guardExecution(exec) {
		if (exec === null || typeof exec !== "object" || typeof exec.name !== "string" || !exec.name.startsWith("mcp__")) return undefined;
		const sessionId = sessionIdOf(exec.agent);
		const record = sessionId === undefined ? undefined : state.sessions.get(sessionId);
		if (record === undefined) return undefined;
		const view = transientView(sessionId);
		if (isTemporarilyAllowed(exec.name, view)) return undefined;
		const effective = computeEffectiveDisabled(state, sessionId, transient);
		if (effective.disabledTools.includes(exec.name)) return denialFor(exec.name);
		if (effective.disabledServers.length > 0 && isServerDisabledForTool(exec.name, effective.disabledServers)) return denialFor(exec.name);
		return undefined;
	}

	/** 取当前所有已注册 MCP 工具公开名。 */
	function registeredMcpToolNames() {
		const out = [];
		for (const tool of listRegisteredTools(ctx)) {
			if (tool !== null && typeof tool === "object" && typeof tool.name === "string" && tool.name.startsWith("mcp__")) out.push(tool.name);
		}
		return out;
	}

	/** 把一个 Agent 的 restrict 掩码收敛到当前会话状态（变更才重建）。 */
	function applyRestriction(entry) {
		if (disposed) return;
		const agent = entry.agent;
		const sessionId = sessionIdOf(agent);
		const desired = computeDeniedToolNames(state, sessionId, registeredMcpToolNames(), transient);
		const key = desired.join("\u0000");
		if (key === entry.appliedKey) return;
		if (entry.restrictDispose !== null) {
			try {
				entry.restrictDispose();
			} catch {
				// 旧掩码已被作用域释放时忽略
			}
			entry.restrictDispose = null;
		}
		entry.appliedKey = key;
		if (desired.length === 0) return;
		try {
			const scopedTools = agent.ctx?.tools;
			if (scopedTools === undefined || typeof scopedTools.restrict !== "function") return;
			entry.restrictDispose = scopedTools.restrict({ deny: desired });
		} catch (error) {
			entry.appliedKey = "";
			logger.warn(`mcp-tool-toggles: 为会话 ${String(sessionId)} 应用 MCP 工具限制失败：${String(error)}`);
		}
	}

	/** 为一个存活 Agent 安装守卫与限制（幂等）。 */
	function attachAgent(agent) {
		if (disposed || agent === undefined || agent === null || attached.has(agent)) return;
		const entry = { agent, restrictDispose: null, appliedKey: "", guardDispose: null };
		attached.set(agent, entry);
		try {
			const scopedTools = agent.ctx?.tools;
			if (scopedTools !== undefined && typeof scopedTools.guard === "function") {
				entry.guardDispose = scopedTools.guard(guardExecution);
			}
		} catch (error) {
			logger.warn(`mcp-tool-toggles: 安装 MCP 工具执行守卫失败：${String(error)}`);
		}
		applyRestriction(entry);
	}

	/** 全量收敛：枚举所有存活 Agent 并重算掩码。 */
	function reconcileAll() {
		if (disposed) return;
		for (const agent of listAgents(ctx)) attachAgent(agent);
		for (const entry of [...attached.values()]) applyRestriction(entry);
	}

	/** 把 reconcile 合并到一次微任务，避免每次 tools/change 同步重入。 */
	let reconcileScheduled = false;
	function scheduleReconcile() {
		if (disposed || reconcileScheduled) return;
		reconcileScheduled = true;
		queueMicrotask(() => {
			reconcileScheduled = false;
			reconcileAll();
		});
	}

	/** 串行化「读改写」，并持久化到状态文件；失败回滚内存状态。 */
	let tail = Promise.resolve();
	function mutate(sessionId, change) {
		const run = tail.then(async () => {
			const draft = cloneState(state);
			const changed = change(draft);
			if (!changed) return state;
			// 超过会话上限时按插入顺序淘汰最旧记录。
			while (draft.sessions.size > MAX_SESSIONS) {
				const oldest = draft.sessions.keys().next().value;
				draft.sessions.delete(oldest);
			}
			await writeStateFile(file, draft);
			draft.revision = state.revision + 1;
			state = draft;
			// 记录「上次配置」：供之后新建的会话继承；已有会话仍按各自记录生效。
			const source = draft.sessions.get(sessionId);
			const nextLast = source === undefined
				? null
				: { disabledServers: [...source.disabledServers], disabledTools: [...source.disabledTools], updatedAt: source.updatedAt };
			await writeLastConfigFile(lastConfigFile, nextLast);
			lastConfig = nextLast;
			reconcileAll();
			return state;
		});
		tail = run.catch(() => undefined);
		return run;
	}

	/** 取/建会话记录。 */
	function ensureSessionRecord(draft, sessionId) {
		let record = draft.sessions.get(sessionId);
		if (record === undefined) {
			record = { disabledServers: [], disabledTools: [], updatedAt: 0 };
			draft.sessions.set(sessionId, record);
		}
		return record;
	}

	/** 会话记录为空时删掉，保持状态文件精简。 */
	function pruneSessionRecord(draft, sessionId) {
		const record = draft.sessions.get(sessionId);
		if (record !== undefined && record.disabledServers.length === 0 && record.disabledTools.length === 0) {
			draft.sessions.delete(sessionId);
		}
	}

	/** 对一条 POST 操作应用变更；返回是否发生变化。 */
	function applyOperation(draft, operation) {
		const now = Date.now();
		if (operation.op === "setServer") {
			const existing = draft.sessions.get(operation.sessionId);
			const before = existing === undefined ? [] : existing.disabledServers;
			const wasEnabled = !before.includes(operation.server);
			if (wasEnabled === operation.enabled) {
				// 状态目标一致时仍把空记录清掉，保持状态文件精简。
				pruneSessionRecord(draft, operation.sessionId);
				return false;
			}
			const record = ensureSessionRecord(draft, operation.sessionId);
			const set = new Set(record.disabledServers);
			if (operation.enabled) set.delete(operation.server);
			else set.add(operation.server);
			record.disabledServers = [...set];
			record.updatedAt = now;
			pruneSessionRecord(draft, operation.sessionId);
			return true;
		}
		if (operation.op === "setTool") {
			const existing = draft.sessions.get(operation.sessionId);
			const before = existing === undefined ? [] : existing.disabledTools;
			const wasEnabled = !before.includes(operation.tool);
			if (wasEnabled === operation.enabled) {
				pruneSessionRecord(draft, operation.sessionId);
				return false;
			}
			const record = ensureSessionRecord(draft, operation.sessionId);
			const set = new Set(record.disabledTools);
			if (operation.enabled) set.delete(operation.tool);
			else set.add(operation.tool);
			record.disabledTools = [...set];
			record.updatedAt = now;
			pruneSessionRecord(draft, operation.sessionId);
			return true;
		}
		if (operation.op === "setServerTools") {
			// 把某台服务器下的「全部方法」一次性设为开/关（不受下面单个开关当前状态影响）。
			const prefix = mcpPrefix(operation.server);
			const all = operation.tools;
			const record = ensureSessionRecord(draft, operation.sessionId);
			const set = new Set(record.disabledTools);
			let changed = false;
			for (const toolName of all) {
				if (!toolName.startsWith(prefix)) continue;
				if (operation.enabled) {
					if (set.delete(toolName)) changed = true;
				} else if (!set.has(toolName)) {
					set.add(toolName);
					changed = true;
				}
			}
			if (!changed) {
				pruneSessionRecord(draft, operation.sessionId);
				return false;
			}
			record.disabledTools = [...set];
			record.updatedAt = now;
			pruneSessionRecord(draft, operation.sessionId);
			return true;
		}
		if (operation.op === "reset") {
			const record = draft.sessions.get(operation.sessionId);
			if (record === undefined) return false;
			if (record.disabledServers.length === 0 && record.disabledTools.length === 0) {
				draft.sessions.delete(operation.sessionId);
				return false;
			}
			draft.sessions.delete(operation.sessionId);
			return true;
		}
		return false;
	}

	/** 解析 POST 体为受校验的操作。 */
	function parseOperation(body) {
		if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
		const sessionId = body.sessionId;
		if (typeof sessionId !== "string" || !SESSION_ID_PATTERN.test(sessionId)) return null;
		if (body.op === "setServer") {
			if (typeof body.server !== "string" || !SERVER_NAME_PATTERN.test(body.server)) return null;
			if (typeof body.enabled !== "boolean") return null;
			return { op: "setServer", sessionId, server: body.server, enabled: body.enabled };
		}
		if (body.op === "setTool") {
			if (typeof body.tool !== "string" || !MCP_TOOL_NAME_PATTERN.test(body.tool)) return null;
			if (typeof body.enabled !== "boolean") return null;
			return { op: "setTool", sessionId, tool: body.tool, enabled: body.enabled };
		}
		if (body.op === "setServerTools") {
			if (typeof body.server !== "string" || !SERVER_NAME_PATTERN.test(body.server)) return null;
			if (!Array.isArray(body.tools) || body.tools.length > MAX_PER_LIST) return null;
			const tools = [];
			for (const tool of body.tools) {
				if (typeof tool !== "string" || !MCP_TOOL_NAME_PATTERN.test(tool)) return null;
				tools.push(tool);
			}
			if (typeof body.enabled !== "boolean") return null;
			return { op: "setServerTools", sessionId, server: body.server, tools, enabled: body.enabled };
		}
		if (body.op === "reset") return { op: "reset", sessionId };
		return null;
	}

	/** HTTP 处理：GET 读快照，POST 改开关。 */
	async function handler(req, res) {
		try {
			const url = new URL(req.url ?? STATE_PATH, "http://dsh.internal");
			if (req.method === "GET") {
				const sessionId = url.searchParams.get("sessionId") ?? undefined;
				const valid = sessionId !== undefined && SESSION_ID_PATTERN.test(sessionId) ? sessionId : undefined;
				sendJson(res, 200, { ok: true, ...buildSnapshot(ctx, state, valid) });
				return;
			}
			if (req.method !== "POST") {
				sendMethodNotAllowed(res, "GET, POST");
				return;
			}
			const contentType = String(req.headers["content-type"] ?? "").split(";", 1)[0].trim().toLowerCase();
			if (contentType !== "application/json") {
				sendJson(res, 415, { ok: false, error: { code: "unsupported-media-type", message: "content-type must be application/json" } });
				return;
			}
			const text = await readBoundedBody(req);
			if (text === null) {
				sendJson(res, 413, { ok: false, error: { code: "payload-too-large", message: "request body too large" } });
				return;
			}
			let body;
			try {
				body = JSON.parse(text);
			} catch {
				sendJson(res, 400, { ok: false, error: { code: "invalid-json", message: "invalid JSON" } });
				return;
			}
			const operation = parseOperation(body);
			if (operation === null) {
				sendJson(res, 400, { ok: false, error: { code: "bad-request", message: "expected {sessionId, op:setServer|setTool, ...}" } });
				return;
			}
			const next = await mutate(operation.sessionId, (draft) => applyOperation(draft, operation));
			if (applyTransientManualCleanup(operation)) reconcileAll();
			sendJson(res, 200, { ok: true, ...buildSnapshot(ctx, next, operation.sessionId) });
		} catch (error) {
			logger.warn(`mcp-tool-toggles: 处理 ${STATE_PATH} 失败：${String(error)}`);
			if (!res.headersSent) sendJson(res, 500, { ok: false, error: { code: "internal", message: "failed to update MCP tool toggles" } });
			else res.end();
		}
	}

	/**
	 * 新建会话继承「上次配置」：只写进该会话自己的记录（随后按它收敛 restrict/guard），
	 * 之后其他会话再改开关不会反过来影响它；已有会话已有自己的记录，不覆盖。
	 * 只在 agent/created 的 source === 'startup'（真正的新会话）时触发，
	 * resume（旧会话恢复）绝不注入。
	 */
	async function inheritLastConfigForNewSession(sessionId) {
		if (lastConfig === null || typeof sessionId !== "string" || sessionId === "") return;
		if (state.sessions.has(sessionId)) return;
		await mutate(sessionId, (draft) => {
			if (draft.sessions.has(sessionId)) return false;
			draft.sessions.set(sessionId, {
				disabledServers: [...lastConfig.disabledServers],
				disabledTools: [...lastConfig.disabledTools],
				updatedAt: Date.now(),
			});
			return true;
		});
	}

	// 监听 Agent 生命周期与工具变更。
	ctx.on("agent/created", (payload) => {
		const agent = payload?.agent;
		const source = payload?.source;
		try {
			attachAgent(agent);
		} catch (error) {
			logger.warn(`mcp-tool-toggles: agent/created 处理失败：${String(error)}`);
		}
		if (source === "startup" && agent !== undefined && agent !== null) {
			const sessionId = sessionIdOf(agent);
			if (typeof sessionId === "string") {
				void inheritLastConfigForNewSession(sessionId).catch((error) => {
					logger.warn(`mcp-tool-toggles: 新会话 ${sessionId} 继承上次配置失败：${String(error)}`);
				});
			}
		}
	});
	ctx.on("agent/disposed", ({ agent }) => {
		attached.delete(agent);
		const sessionId = sessionIdOf(agent);
		if (sessionId !== undefined) clearTransient(sessionId);
	});
	ctx.on("tools/change", () => {
		scheduleReconcile();
	});

	/**
	 * 系统提示装配：捕获服务器级说明并隐藏被关闭的 on-demand 方法目录。
	 * 必须在瀑布内部修改（DSH 0.2.3+ 返回后的改写不进请求）；不改动服务器级 `mcp:<server>` 段本身。
	 */
	ctx.on("system-prompt/assemble", async (assembly, context, next) => {
		try {
			const sections = assembly?.sections;
			if (Array.isArray(sections)) {
				for (const section of sections) {
					if (section === null || typeof section !== "object" || typeof section.name !== "string") continue;
					if (section.name.startsWith("mcp:") && !section.name.endsWith(":tools") && typeof section.text === "string") {
						const serverName = section.name.slice(4);
						const text = section.text.trim();
						// mcp-client 在说明被替换/退役时给出的通知不是服务器说明，不能当说明缓存。
						if (/^The earlier instructions supplied by MCP server .+ no longer apply\.$/.test(text)) {
							serverInstructions.delete(serverName);
						} else {
							serverInstructions.set(serverName, serverInstructionsFromSection(section.text));
						}
					}
					const catalogServer = catalogServerOf(section.name);
					if (catalogServer !== undefined && typeof section.text === "string") {
						const names = new Set();
						for (const line of section.text.split(/\r?\n/)) {
							const match = /^- ([^:\s]+)(?::|\s|$)/.exec(line);
							if (match !== null) names.add(match[1]);
						}
						if (names.size > 0) serverCatalogMethods.set(catalogServer, names);
					}
				}
				// 当前装配里补全被关闭条目说明（服务器说明来自同一份装配的 mcp:<server> 段）。
				for (const section of sections) {
					if (section !== null && typeof section === "object" && section.name === DISABLED_PROMPT_SECTION_NAME) {
						section.text = disabledPromptText(context);
					}
				}
				const sessionId = sessionIdOf(context?.agent) ?? (typeof context?.session?.id === "string" ? context.session.id : undefined);
				const record = sessionId === undefined ? undefined : state.sessions.get(sessionId);
				filterPromptSections(sections, record, sessionId === undefined ? undefined : transientView(sessionId));
			}
		} catch (error) {
			logger.warn(`mcp-tool-toggles: 过滤系统提示失败：${String(error)}`);
		}
		return next();
	});

	/** 轮次结束：临时开启倒计时减 1，归零清理并重新收敛。 */
	ctx.on("session/event", (session, event) => {
		if (event === null || typeof event !== "object" || event.type !== "turn/end") return;
		const sessionId = typeof session?.id === "string" ? session.id : undefined;
		if (sessionId === undefined) return;
		const entry = transient.get(sessionId);
		if (entry === undefined) return;
		let changed = false;
		for (const map of [entry.servers, entry.tools]) {
			for (const [key, value] of [...map.entries()]) {
				value.turns -= 1;
				if (value.turns <= 0) {
					map.delete(key);
					changed = true;
				}
			}
		}
		if (entry.servers.size === 0 && entry.tools.size === 0) transient.delete(sessionId);
		if (changed) reconcileAll();
	});

	/** 构建被关闭条目的模型可见信息：只含服务器级说明与方法名，绝不含方法说明。 */
	function disabledReport(sessionId) {
		const record = sessionId === undefined ? undefined : state.sessions.get(sessionId);
		const effective = computeEffectiveDisabled(state, sessionId, transient);
		const managedNames = listManagedServers(ctx).map((viewItem) => viewItem.name);
		const registered = registeredMcpToolNames();
		const servers = [];
		const serverSet = new Set(effective.disabledServers);
		for (const serverName of effective.disabledServers) {
			const byMethod = new Map();
			for (const name of registered) {
				if (!name.startsWith(mcpPrefix(serverName))) continue;
				if (isTemporarilyAllowed(name, transientView(sessionId))) continue;
				const method = methodOfTool(name, serverName);
				if (!byMethod.has(method)) byMethod.set(method, { name, method });
			}
			// on-demand 服务器未加载的方法不在全局工具表里：从目录缓存补方法名（仅名字，不含说明）。
			for (const rawName of serverCatalogMethods.get(serverName) ?? []) {
				if (byMethod.has(rawName)) continue;
				const publicName = `${mcpPrefix(serverName)}${rawName.replace(/[^A-Za-z0-9_-]/g, "_")}`;
				if (isTemporarilyAllowed(publicName, transientView(sessionId))) continue;
				byMethod.set(rawName, { name: publicName, method: rawName });
			}
			const tools = [...byMethod.values()].sort((a, b) => (a.method < b.method ? -1 : a.method > b.method ? 1 : 0));
			servers.push({
				server: serverName,
				instructions: serverInstructions.get(serverName) ?? "",
				tools,
			});
		}
		const tools = effective.disabledTools
			.filter((name) => !serverSet.has(ownerOfTool(name, managedNames)))
			.filter((name) => !isTemporarilyAllowed(name, transientView(sessionId)))
			.map((name) => ({ name, server: ownerOfTool(name, managedNames), method: methodOfTool(name, ownerOfTool(name, managedNames)) }))
			.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
		return {
			disabledServers: effective.disabledServers,
			disabledTools: effective.disabledTools,
			servers,
			tools,
		};
	}

	/** 把被关闭条目渲染成给模型看的文本（服务器级说明 + 方法名）。 */
	function renderDisabledReport(report) {
		if (report.servers.length === 0 && report.tools.length === 0) {
			return `No MCP servers or tools are currently turned off for this session.`;
		}
		const lines = [];
		for (const server of report.servers) {
			lines.push(`MCP server "${server.server}" is turned off for this session.`);
			lines.push(server.instructions !== ""
				? `Server instructions (only server-level description is available while off):\n${server.instructions}`
				: `This MCP server provided no server-level instructions.`);
			lines.push(server.tools.length > 0
				? `Methods on this server (names only): ${server.tools.map((item) => item.method).join(", ")}`
				: `Methods on this server (names only): (none registered in this session)`);
			lines.push("");
		}
		if (report.tools.length > 0) {
			lines.push(`MCP methods turned off individually (names only): ${report.tools.map((item) => item.name).join(", ")}`);
		}
		lines.push(`Call ${REQUEST_ENABLE_TOOL_NAME} with {"server":"<name>"} or {"tools":["mcp__<server>__<method>"]} to temporarily enable them for ${TRANSIENT_TURNS} turns.`);
		return lines.join("\n").trim();
	}

	/** 注册两个模型可控工具（tools.register 缺席时跳过）。 */
	function registerModelTools() {
		if (typeof ctx.tools?.register !== "function") return;
		try {
			ctx.tools.register({
				name: LIST_DISABLED_TOOL_NAME,
				description: `List the MCP servers and tools that the user has turned off for this session. Only server-level instructions and method names are shown while an item is off (individual method descriptions are hidden). Use ${REQUEST_ENABLE_TOOL_NAME} to temporarily enable an item for ${TRANSIENT_TURNS} turns.`,
				parameters: {
					type: "object",
					properties: {},
					additionalProperties: false,
				},
				output: {
					schema: {
						type: "object",
						additionalProperties: false,
						properties: {
							disabledServers: { type: "array", items: { type: "string" } },
							disabledTools: { type: "array", items: { type: "string" } },
							servers: {
								type: "array",
								items: {
									type: "object",
									additionalProperties: false,
									properties: {
										server: { type: "string" },
										instructions: { type: "string" },
										tools: {
											type: "array",
											items: {
												type: "object",
												additionalProperties: false,
												properties: {
													name: { type: "string" },
													method: { type: "string" },
												},
												required: ["name", "method"],
											},
										},
									},
									required: ["server", "instructions", "tools"],
								},
							},
							tools: {
								type: "array",
								items: {
									type: "object",
									additionalProperties: false,
									properties: {
										name: { type: "string" },
										server: { type: "string" },
										method: { type: "string" },
									},
									required: ["name", "server", "method"],
								},
							},
							text: { type: "string" },
						},
						required: ["disabledServers", "disabledTools", "servers", "tools", "text"],
					},
					render(_args, value) {
						return [{ type: "text", text: typeof value?.text === "string" ? value.text : JSON.stringify(value) }];
					},
				},
				isConcurrencySafe: () => true,
				async execute(_args, exec) {
					const sessionId = sessionIdOf(exec?.agent);
					const report = disabledReport(sessionId);
					const text = renderDisabledReport(report);
					return {
						disabledServers: report.disabledServers,
						disabledTools: report.disabledTools,
						servers: report.servers,
						tools: report.tools,
						text,
					};
				},
			});
		} catch (error) {
			logger.warn(`mcp-tool-toggles: 注册 ${LIST_DISABLED_TOOL_NAME} 失败：${String(error)}`);
		}
		try {
			ctx.tools.register({
				name: REQUEST_ENABLE_TOOL_NAME,
				description: `Temporarily enable an MCP server or MCP method that the user turned off for this session. Access lasts for ${TRANSIENT_TURNS} turns (the current turn counts as one; it expires after ${TRANSIENT_TURNS} turn endings) and then the item returns to off. The temporary state is in-memory only and is not saved.`,
				parameters: {
					type: "object",
					properties: {
						server: { type: "string", description: `MCP server name to temporarily enable for all its methods.` },
						tools: { type: "array", items: { type: "string" }, description: `MCP tool public names (mcp__<server>__<method>) to temporarily enable.` },
					},
					additionalProperties: false,
				},
				output: {
					schema: {
						type: "object",
						additionalProperties: false,
						properties: {
							ok: { type: "boolean" },
							servers: { type: "array", items: { type: "string" } },
							tools: { type: "array", items: { type: "string" } },
							remainingTurns: { type: "integer" },
							message: { type: "string" },
						},
						required: ["ok", "servers", "tools", "remainingTurns", "message"],
					},
					render(_args, value) {
						return [{ type: "text", text: typeof value?.message === "string" ? value.message : JSON.stringify(value) }];
					},
				},
				isConcurrencySafe: () => false,
				async execute(args, exec) {
					const sessionId = sessionIdOf(exec?.agent);
					if (sessionId === undefined) {
						return { ok: false, servers: [], tools: [], remainingTurns: 0, message: `No active session; cannot request temporary MCP access.` };
					}
					const record = state.sessions.get(sessionId);
					const requestedServers = [];
					const requestedTools = [];
					if (typeof args?.server === "string" && SERVER_NAME_PATTERN.test(args.server)) requestedServers.push(args.server);
					if (Array.isArray(args?.tools)) {
						for (const tool of args.tools) {
							if (typeof tool === "string" && MCP_TOOL_NAME_PATTERN.test(tool)) requestedTools.push(tool);
						}
					}
					const effectiveBefore = computeEffectiveDisabled(state, sessionId, transient);
					const activeServers = [];
					const activeTools = [];
					const existing = transient.get(sessionId);
					for (const server of requestedServers) {
						const offByServer = record?.disabledServers.includes(server) ?? false;
						const offByTool = record?.disabledTools.some((name) => name.startsWith(mcpPrefix(server))) ?? false;
						const alreadyActive = existing?.servers.has(server) ?? false;
						if (offByServer || offByTool || alreadyActive) activeServers.push(server);
					}
					for (const tool of requestedTools) {
						if (record === undefined) continue;
						const server = ownerOfTool(tool, knownServerNames(ctx));
						const offByTool = record.disabledTools.includes(tool);
						const offByServer = record.disabledServers.includes(server);
						const alreadyActive = (existing?.tools.has(tool) ?? false) || (existing?.servers.has(server) ?? false);
						if ((offByTool || offByServer) && !(existing?.servers.has(server) ?? false)) activeTools.push(tool);
						else if (alreadyActive) activeTools.push(tool);
					}
					if (activeServers.length === 0 && activeTools.length === 0) {
						return {
							ok: false,
							servers: [],
							tools: [],
							remainingTurns: 0,
							message: `Nothing to enable: the requested MCP server/tool is unknown, not turned off, or already active. Use ${LIST_DISABLED_TOOL_NAME} to see what is off.`,
						};
					}
					const entry = transientEntry(sessionId);
					for (const server of activeServers) {
						entry.servers.set(server, { at: Date.now(), turns: TRANSIENT_TURNS });
						// 整台服务器临时开启后，其下单独方法的临时记录合并到服务器条目。
						for (const tool of [...entry.tools.keys()]) {
							if (tool.startsWith(mcpPrefix(server))) entry.tools.delete(tool);
						}
					}
					for (const tool of activeTools) entry.tools.set(tool, { at: Date.now(), turns: TRANSIENT_TURNS });
					reconcileAll();
					return {
						ok: true,
						servers: activeServers,
						tools: activeTools,
						remainingTurns: TRANSIENT_TURNS,
						message: `Temporarily enabled for ${TRANSIENT_TURNS} turns: ${[...activeServers.map((s) => `server ${s}`), ...activeTools].join(", ")}. Access expires automatically after ${TRANSIENT_TURNS} turn endings.`,
					};
				},
			});
		} catch (error) {
			logger.warn(`mcp-tool-toggles: 注册 ${REQUEST_ENABLE_TOOL_NAME} 失败：${String(error)}`);
		}
	}

	/** 把当前会话关闭状态渲染为动态系统提示段（只用于模型，不进入 UI）。 */
	function disabledPromptText(context) {
		const sessionId = sessionIdOf(context?.agent) ?? (typeof context?.session?.id === "string" ? context.session.id : undefined);
		if (sessionId === undefined) return "";
		const report = disabledReport(sessionId);
		if (report.servers.length === 0 && report.tools.length === 0) return "";
		return [
			"## Disabled MCP servers and tools (session-level)",
			"Some MCP servers or tools are turned off for this session. While off, only each server's server-level instructions and method names are available; individual method descriptions are hidden.",
			renderDisabledReport(report),
		].join("\n\n");
	}

	// 注册动态系统提示段（独立于 tools.register，确保模型能看到被关闭 MCP 的服务器级说明）。
	ctx.inject(["systemPrompt"], (inner) => {
		try {
			inner.systemPrompt.section({
				name: DISABLED_PROMPT_SECTION_NAME,
				order: typeof inner.systemPrompt.getSectionOrder === "function"
					? inner.systemPrompt.getSectionOrder("MCP_SERVERS") + 1
					: DISABLED_PROMPT_SECTION_ORDER,
				interpolate: false,
				text: (context) => disabledPromptText(context),
			});
		} catch (error) {
			logger.warn(`mcp-tool-toggles: 注册系统提示段失败：${String(error)}`);
		}
	});

	// 注册模型可控工具。
	registerModelTools();

	// 插件卸载：撤掉所有限制/守卫。
	ctx.effect(() => () => {
		disposed = true;
		for (const entry of attached.values()) {
			try {
				entry.restrictDispose?.();
			} catch {
				// 作用域已释放时忽略
			}
			try {
				entry.guardDispose?.();
			} catch {
				// 作用域已释放时忽略
			}
		}
		attached.clear();
		transient.clear();
		serverInstructions.clear();
		serverCatalogMethods.clear();
	}, "mcp-tool-toggles: cleanup");

	// 对现有 Agent 立即收敛。
	reconcileAll();

	// 注册同源 HTTP 状态路由（webServer 晚就绪时由 inject 自动重挂）。
	ctx.inject(["webServer"], (webCtx) => {
		webCtx.effect(
			() => webCtx.webServer.register({ kind: "exact", path: STATE_PATH, handler }),
			`mcp-tool-toggles: ${STATE_PATH}`,
		);
	});
}

/** 离线验证用的内部钩子（纯函数与常量）。 */
export const __internal = {
	STATE_PATH,
	STATE_VERSION,
	MAX_SESSIONS,
	TRANSIENT_TURNS,
	LIST_DISABLED_TOOL_NAME,
	REQUEST_ENABLE_TOOL_NAME,
	DISABLED_PROMPT_SECTION_NAME,
	normalizeState,
	normalizeLastConfig,
	resolveStateFile,
	resolveLastConfigFile,
	ownerOfTool,
	methodOfTool,
	computeDeniedToolNames,
	computeEffectiveDisabled,
	filterPromptSections,
	serverInstructionsFromSection,
	serializeState,
};
