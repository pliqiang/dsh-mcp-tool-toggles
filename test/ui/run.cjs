// 用 Playwright 打开本地 harness（完全自包含：主题 CSS 与 React 已随仓库放在 test/ui/vendor/），验证：
// 1) 胶囊显示；2) 点开一级浮层（紧凑尺寸、方形开关、行高降低）；3) 点右侧箭头弹出贴在旁边的二级弹框；
// 4) 弹框中逐方法开关、服务器关闭时提示与「开启服务器」；5) 高度限制与内部滚动；
// 6) Esc/点外部行为；7) 浅色与深色主题截图。
//
// 运行：
//   npm run test:ui          （或 node test/ui/run.cjs）
// 依赖：Playwright（含 Chromium）。脚本会依次尝试本地 require("playwright")、
//       环境变量 PLAYWRIGHT_MODULE、全局 npm 目录里的 @playwright/cli 内置版本。
//       截图输出到 test/ui/shots/（已在 .gitignore 中忽略）。
const path = require("node:path");
const fs = require("node:fs");

function loadPlaywright() {
	const candidates = [];
	if (process.env.PLAYWRIGHT_MODULE) candidates.push(process.env.PLAYWRIGHT_MODULE);
	candidates.push("playwright");
	try {
		const globalRoot = require("node:child_process").execSync("npm root -g", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
		if (globalRoot) {
			candidates.push(path.join(globalRoot, "@playwright", "cli", "node_modules", "playwright"));
			candidates.push(path.join(globalRoot, "playwright"));
		}
	} catch { /* npm 不在 PATH 时忽略 */ }
	for (const candidate of candidates) {
		try { return require(candidate); } catch { /* 试下一个 */ }
	}
	throw new Error("未找到 Playwright。请先执行 `npm i -D playwright && npx playwright install chromium`，或设置 PLAYWRIGHT_MODULE 指向 playwright 包目录。");
}
const { chromium } = loadPlaywright();

const HERE = __dirname;
const SHOT_DIR = path.join(HERE, "shots");
const HARNESS = "file:///" + path.join(HERE, "harness.html").replace(/\\/g, "/");

/**
 * 启动 Chromium：
 * 1) 显式设置 CHROMIUM_PATH 时用它；
 * 2) 否则先用 Playwright 默认解析到的浏览器；
 * 3) 若默认解析到的版本未安装（本机只装了别的 revision），在 Playwright 浏览器缓存目录里
 *    找已安装的完整 Chromium（chromium-<rev>/chrome-<platform>/chrome.exe 或 headless shell）兜底。
 * 这样换机器只需 `npm i -D playwright && npx playwright install chromium` 即可直接运行。
 */
async function launchBrowser() {
	const explicit = process.env.CHROMIUM_PATH;
	if (explicit) return chromium.launch({ headless: true, executablePath: explicit });
	try {
		return await chromium.launch({ headless: true });
	} catch (defaultError) {
		const fs = require("node:fs");
		const os = require("node:os");
		const roots = [
			process.env.PLAYWRIGHT_BROWSERS_PATH,
			path.join(os.homedir(), "AppData", "Local", "ms-playwright"),
			path.join(os.homedir(), "Library", "Caches", "ms-playwright"),
			path.join(os.homedir(), ".cache", "ms-playwright"),
		].filter(Boolean);
		const candidates = [];
		for (const root of roots) {
			let entries = [];
			try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
			for (const entry of entries) {
				if (!entry.isDirectory() || !/^chromium-\d+$/.test(entry.name)) continue;
				const base = path.join(root, entry.name);
				for (const sub of fs.readdirSync(base, { withFileTypes: true })) {
					if (!sub.isDirectory()) continue;
					for (const name of ["chrome.exe", "chrome", "headless_shell.exe", "headless_shell"]) {
						const exe = path.join(base, sub.name, name);
						if (fs.existsSync(exe)) { candidates.push({ root, exe, revision: Number(entry.name.split("-")[1]) }); break; }
					}
				}
			}
		}
		for (const { root, exe } of candidates.sort((a, b) => b.revision - a.revision)) {
			try {
				process.env.PLAYWRIGHT_BROWSERS_PATH = root;
				return await chromium.launch({ headless: true, executablePath: exe });
			} catch { /* 试下一个已安装的 revision */ }
		}
		throw defaultError;
	}
}

(async () => {
	const browser = await launchBrowser();
	const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
	const errors = [];
	page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
	page.on("pageerror", (err) => errors.push(String(err)));

	await page.goto(HARNESS);
	await page.waitForSelector(".mtt-pill");
	fs.mkdirSync(SHOT_DIR, { recursive: true });

	const results = [];
	const check = (name, cond, extra) => {
		results.push({ name, ok: !!cond, extra: extra || "" });
		console.log((cond ? "PASS" : "FAIL") + " — " + name + (extra ? " | " + extra : ""));
	};

	// 1) pill
	await page.waitForTimeout(120);
	const pillText = await page.locator(".mtt-pill").innerText();
	check("pill shows 'MCP' (no '工具')", pillText.includes("MCP") && !pillText.includes("MCP 工具"), JSON.stringify(pillText));
	check("pill shows no badge when all on", (await page.locator(".mtt-badge").count()) === 0);
	await page.screenshot({ path: path.join(SHOT_DIR, "01-light-pill.png") });

	// 2) open level-1 panel
	await page.locator(".mtt-pill").click();
	await page.waitForSelector(".mtt-panel");
	await page.waitForTimeout(120);
	const rowCount = await page.locator(".mtt-row").count();
	check("panel lists all 6 servers", rowCount === 6, `rows=${rowCount}`);
	const panelBox = await page.locator(".mtt-panel").boundingBox();
	check("panel width is compact 288", panelBox && Math.round(panelBox.width) === 288, JSON.stringify(panelBox));
	const rowBox = await page.locator(".mtt-row").first().boundingBox();
	check("row height reduced (<=34px)", rowBox && rowBox.height <= 34, JSON.stringify(rowBox));
	await page.screenshot({ path: path.join(SHOT_DIR, "02-light-panel.png") });

	// 3) square switch check + switch sits left of the expand icon
	const swBox = await page.locator(".mtt-row .mtt-switch").first().boundingBox();
	const chevronBox = await page.locator(".mtt-row .mtt-row-expand").first().boundingBox();
	const swRadius = await page.locator(".mtt-row .mtt-switch").first().evaluate((el) => getComputedStyle(el).borderRadius);
	const thumbRadius = await page.locator(".mtt-row .mtt-switch-thumb").first().evaluate((el) => getComputedStyle(el).borderRadius);
	check("switch is compact 24x14", swBox && Math.round(swBox.width) === 24 && Math.round(swBox.height) === 14, JSON.stringify(swBox));
	check("switch track and thumb are square-ish", swRadius === "3px" && thumbRadius === "2px", `${swRadius}/${thumbRadius}`);
	check("switch sits left of the expand icon", swBox.x < chevronBox.x && swBox.x + swBox.width <= chevronBox.x + 1, `sw=${JSON.stringify(swBox)} chev=${JSON.stringify(chevronBox)}`);
	check("switch is the right-most control before the expand icon", Math.abs((swBox.x + swBox.width) - chevronBox.x) <= 12, `gap=${chevronBox.x - (swBox.x + swBox.width)}`);

	// 4) server switch off (jbforum)
	const jbRow = page.locator('.mtt-row[data-server="jbforum"]');
	await jbRow.locator(".mtt-switch").click();
	await page.waitForTimeout(80);
	check("server switch off updates row to off", (await jbRow.getAttribute("data-state")) === "off");
	check("server row shows whole-server message", (await jbRow.innerText()).includes("整台服务器已关闭"));
	await page.screenshot({ path: path.join(SHOT_DIR, "03-light-panel-off.png") });

	// 5) expand arrow -> level-2 dialog attached to the side of level-1
	await jbRow.locator(".mtt-row-expand").click();
	await page.waitForSelector(".mtt-dialog");
	await page.waitForTimeout(100);
	const dialog = page.locator(".mtt-dialog");
	const dialogBox = await dialog.boundingBox();
	const panelBox2 = await page.locator(".mtt-panel").boundingBox();
	const gap = dialogBox.x - (panelBox2.x + panelBox2.width);
	check("dialog is attached beside level-1 panel (6px gap)", gap >= 0 && gap <= 12, `gap=${gap}`);
	check("dialog width is compact 260", Math.round(dialogBox.width) === 260, JSON.stringify(dialogBox));
	check("dialog top aligned with panel", Math.abs(dialogBox.y - panelBox2.y) <= 4, `${dialogBox.y} vs ${panelBox2.y}`);
	check("dialog shows server name title", (await dialog.innerText()).includes("MCP 方法 · jbforum"));
	check("dialog shows server-off banner", (await dialog.locator(".mtt-banner").count()) === 1);
	check("dialog method switches disabled while server off", await dialog.locator(".mtt-tool-row .mtt-switch").first().isDisabled());
	check("no full-screen mask overlay anymore", (await page.locator(".mtt-modal-mask").count()) === 0);
	check("matching row marked dialog-open", (await jbRow.getAttribute("data-dialog-open")) === "true");
	await page.screenshot({ path: path.join(SHOT_DIR, "04-light-dialog-server-off.png") });

	// 5b) hover another server while dialog is open -> dialog switches automatically
	const codegraphRow = page.locator('.mtt-row[data-server="codegraph"]');
	await codegraphRow.hover();
	await page.waitForTimeout(60);
	check("hovering another server switches dialog", (await dialog.innerText()).includes("MCP 方法 · codegraph"));
	check("previous row no longer marked dialog-open", (await jbRow.getAttribute("data-dialog-open")) === "false");

	// 5c) dialog stays open while pointer moves OFF the panel (restricted by rule: closing)
	// moving pointer to the dialog itself keeps it open
	const dialogBoxNow = await dialog.boundingBox();
	await page.mouse.move(dialogBoxNow.x + 20, dialogBoxNow.y + 20);
	await page.waitForTimeout(350);
	check("dialog stays open when pointer is inside dialog", (await page.locator(".mtt-dialog").count()) === 1);

	// 5d) moving pointer outside the level-1 list closes the dialog automatically
	await page.mouse.move(40, 40);
	await page.waitForTimeout(400);
	check("moving pointer out of level-1 list auto-closes dialog", (await page.locator(".mtt-dialog").count()) === 0);
	check("level-1 panel stays open after pointer leaves", (await page.locator(".mtt-panel").count()) === 1);

	// reopen dialog on jbforum for the switch-toggle checks
	await jbRow.locator(".mtt-row-expand").click();
	await page.waitForSelector(".mtt-dialog");
	await page.waitForTimeout(80);
	const dialog2 = page.locator(".mtt-dialog");
	await page.mouse.move(dialogBox.x + 20, dialogBox.y + 20);
	await page.waitForTimeout(60);

	// 6) "turn server on" inside dialog
	await dialog2.locator(".mtt-banner .mtt-text-btn").click();
	await page.waitForTimeout(80);
	check("dialog banner disappears after turning server on", (await dialog2.locator(".mtt-banner").count()) === 0);
	check("method switch enabled after server on", !(await dialog2.locator(".mtt-tool-row .mtt-switch").first().isDisabled()));
	const firstTool = dialog2.locator(".mtt-tool-row").first();
	await firstTool.locator(".mtt-switch").click();
	await page.waitForTimeout(80);
	check("method switch off marks row", (await firstTool.getAttribute("data-off")) === "true");
	await page.screenshot({ path: path.join(SHOT_DIR, "05-light-dialog-tool-off.png") });

	// 6b) all-methods master switch flips every method regardless of individual switches
	const allRow = page.locator('.mtt-dialog [data-all-methods="true"]');
	check("dialog has an all-methods switch row", (await allRow.count()) === 1);
	check("all-methods row shows all methods off after one method off", (await allRow.getAttribute("data-off")) === "true");
	// turn all on -> both rows on, all switches checked
	await allRow.locator(".mtt-switch").click();
	await page.waitForTimeout(100);
	check("all-methods on makes all rows on", (await dialog2.locator('.mtt-tool-row[data-off="true"]:not([data-all-methods])').count()) === 0);
	check("all-methods switch reads checked", (await allRow.locator(".mtt-switch").getAttribute("aria-checked")) === "true");
	// turn all off -> both rows off, individual switches unchecked
	await allRow.locator(".mtt-switch").click();
	await page.waitForTimeout(100);
	check("all-methods off turns every method off", (await dialog2.locator('.mtt-tool-row[data-off="true"]:not([data-all-methods])').count()) === 2);
	check("all-methods switch reads unchecked", (await allRow.locator(".mtt-switch").getAttribute("aria-checked")) === "false");
	await page.screenshot({ path: path.join(SHOT_DIR, "09-light-dialog-all-off.png") });
	// back to all on for the remaining checks
	await allRow.locator(".mtt-switch").click();
	await page.waitForTimeout(100);
	check("all-methods back on leaves every method on", (await dialog2.locator('.mtt-tool-row[data-off="true"]:not([data-all-methods])').count()) === 0);
	// turn one method off again so the badge check below still sees 1 disabled item
	await dialog2.locator('.mtt-tool-row:not([data-all-methods]) .mtt-switch').first().click();
	await page.waitForTimeout(80);

	// 7) Esc closes dialog only, panel remains open
	await page.keyboard.press("Escape");
	await page.waitForTimeout(80);
	check("Esc closes dialog", (await page.locator(".mtt-dialog").count()) === 0);
	check("Esc keeps level-1 panel open", (await page.locator(".mtt-panel").count()) === 1);
	check("panel shows badge 1 after tool off", (await page.locator(".mtt-badge").innerText()) === "1");

	// 8) open a server with many tools -> dialog max height + internal scroll
	await page.keyboard.press("Escape");
	await page.waitForTimeout(60);
	await page.locator(".mtt-pill").click();
	await page.waitForSelector(".mtt-panel");
	await page.evaluate(() => {
		const s = window.__harness.servers.find((x) => x.name === "bili");
		for (let i = 0; i < 40; i++) {
			s.tools.push({ name: `mcp__bili__extra_${i}`, method: `extra_${i}`, description: `Extra method ${i}` });
		}
	});
	await page.locator(".mtt-panel .mtt-icon-btn").first().click();
	await page.waitForTimeout(200);
	await page.locator('.mtt-row[data-server="bili"] .mtt-row-expand').click();
	await page.waitForSelector(".mtt-dialog");
	await page.waitForTimeout(120);
	const scrollInfo = await page.locator(".mtt-dialog-body").evaluate((el) => {
		const cs = getComputedStyle(el);
		return { overflowY: cs.overflowY, scrollable: el.scrollHeight > el.clientHeight, clientH: el.clientHeight, scrollH: el.scrollHeight, dialogH: el.closest(".mtt-dialog").getBoundingClientRect().height };
	});
	check("dialog body has overflow-y auto", scrollInfo.overflowY === "auto", JSON.stringify(scrollInfo));
	check("dialog is scrollable with 40+ methods", scrollInfo.scrollable === true, JSON.stringify(scrollInfo));
	check("dialog height capped (<=300px)", scrollInfo.dialogH <= 300, JSON.stringify(scrollInfo));
	await page.screenshot({ path: path.join(SHOT_DIR, "08-light-dialog-scroll.png") });
	await page.keyboard.press("Escape");
	await page.waitForTimeout(60);

	// 9) outside click closes both panel and dialog
	await page.locator(".mtt-row-expand").first().click();
	await page.waitForSelector(".mtt-dialog");
	await page.mouse.click(40, 40);
	await page.waitForTimeout(80);
	check("outside click closes dialog + panel", (await page.locator(".mtt-panel").count()) === 0 && (await page.locator(".mtt-dialog").count()) === 0);

	// 10) dark theme screenshots
	await page.evaluate(() => document.body.setAttribute("data-ds-dark-theme", ""));
	await page.locator(".mtt-pill").click();
	await page.waitForSelector(".mtt-panel");
	await page.waitForTimeout(150);
	await page.screenshot({ path: path.join(SHOT_DIR, "06-dark-panel.png") });
	await page.locator(".mtt-row-expand").first().click();
	await page.waitForSelector(".mtt-dialog");
	await page.waitForTimeout(150);
	await page.screenshot({ path: path.join(SHOT_DIR, "07-dark-dialog.png") });

	const panelBg = await page.locator(".mtt-panel").evaluate((el) => getComputedStyle(el).backgroundColor);
	const dialogBg = await page.locator(".mtt-dialog").evaluate((el) => getComputedStyle(el).backgroundColor);
	check("panel uses menu surface fill", panelBg.includes("rgba(48, 49, 54"), panelBg);
	check("dialog uses same menu surface fill", dialogBg.includes("rgba(48, 49, 54"), dialogBg);

	// 10.5) reopening the panel must not flash a loading state (silent refresh)
	await page.keyboard.press("Escape");
	await page.waitForTimeout(60);
	// drag the previous snapshot into cache for this session so reopen is silent
	await page.reload();
	await page.waitForSelector(".mtt-pill");
	await page.waitForTimeout(200);
	const openWatch = await page.evaluate(() => {
		const pill = document.querySelector(".mtt-pill");
		pill.click();
		// sample synchronously right after the click: a visible loading text would appear in .mtt-status-text
		const status = document.querySelector(".mtt-status-text");
		return status ? status.textContent : "";
	});
	check("opening panel does not show 'refreshing' text", !openWatch.includes("刷新中") && !openWatch.includes("正在读取"), JSON.stringify(openWatch));
	await page.waitForTimeout(200);
	check("panel opened and rows rendered", (await page.locator(".mtt-row").count()) >= 1);

	// 11) session isolation: localStorage cache from another session must not leak into a fresh session
	await page.evaluate(() => localStorage.setItem("dsh.mcp-tool-toggles.cache.v1", JSON.stringify({
		revision: 9, sessionId: "session-A", disabledServers: ["codegraph", "ssh-session"], disabledTools: [], servers: []
	})));
	await page.reload();
	await page.waitForSelector(".mtt-pill");
	await page.waitForTimeout(200);
	// Harness 使用固定 session "harness-session"，与缓存里的 session-A 不同 -> 徽标必须是 0（不得显示 2）
	check("stale cache from another session does not show badge", (await page.locator(".mtt-badge").count()) === 0);
	await page.locator(".mtt-pill").click();
	await page.waitForSelector(".mtt-panel");
	await page.waitForTimeout(120);
	const anyOffAfterReload = await page.locator('.mtt-row[data-state="off"]').count();
	check("stale cache from another session does not mark servers off", anyOffAfterReload === 0, `off=${anyOffAfterReload}`);

	check("no console/page errors", errors.length === 0, errors.join(" | "));

	await browser.close();
	const failed = results.filter((r) => !r.ok);
	console.log("\n" + (failed.length === 0 ? "ALL PASS" : failed.length + " FAILED"));
	process.exitCode = failed.length === 0 ? 0 : 1;
})().catch((error) => { console.error(error); process.exit(1); });
