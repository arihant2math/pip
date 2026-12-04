/**
 * Browser GUI for a pi-live viewer.
 *
 * Serves the Svelte app in `gui/index.html` (built from `web/`) on 127.0.0.1, with the viewer's pi
 * theme mapped onto its colors. Only the viewer side is involved, so hosts don't need to update.
 *
 * The page gets state over Server-Sent Events and sends prompts/steer/abort/control requests back with
 * POST. Every request needs a random per-session token; the server checks the Host header against
 * DNS rebinding and sends a strict CSP.
 */
import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import { createRequire } from "node:module";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ViewModel, ViewState } from "./client.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------------------------
// Assets

/** KaTeX's stylesheet, with fonts served from `/katex-fonts/` instead of being inlined into the page. */
function loadKatex(): { css: string; fonts: string } | undefined {
	try {
		const require = createRequire(path.join(here, "package.json"));
		const dist = path.join(path.dirname(require.resolve("katex/package.json")), "dist");
		const css = fs
			.readFileSync(path.join(dist, "katex.min.css"), "utf8")
			.replace(/src:url\(fonts\/([\w-]+\.woff2)\) format\("woff2"\)[^;}]*/g, 'src:url(/katex-fonts/$1) format("woff2")');
		return { css, fonts: path.join(dist, "fonts") };
	} catch {
		return undefined;
	}
}

/** Candidate pi package dirs: the running pi first, then pi-live's own node_modules copy. */
async function piPackageDirs(): Promise<string[]> {
	const dirs: string[] = [];
	try {
		const pi: any = await import("@earendil-works/pi-coding-agent");
		if (typeof pi.getPackageDir === "function") dirs.push(pi.getPackageDir());
	} catch {}
	try {
		const require = createRequire(path.join(here, "package.json"));
		dirs.push(path.dirname(require.resolve("@earendil-works/pi-coding-agent/package.json")));
	} catch {}
	dirs.push(path.join(here, "node_modules", "@earendil-works", "pi-coding-agent"));
	return [...new Set(dirs)];
}

// ---------------------------------------------------------------------------------------------
// Theme → CSS variables

export interface GuiTheme {
	/** CSS variable → color, in the app's (shadcn) vocabulary. */
	vars: Record<string, string>;
	dark: boolean;
}

function parseRgb(color: string): { r: number; g: number; b: number } | undefined {
	const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
	if (hex) return { r: Number.parseInt(hex[1]!, 16), g: Number.parseInt(hex[2]!, 16), b: Number.parseInt(hex[3]!, 16) };
	const rgb = /^rgb\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(color);
	if (rgb) return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) };
	return undefined;
}

function luminance(color: string): number | undefined {
	const c = parseRgb(color);
	if (!c) return undefined;
	const lin = (v: number) => {
		const s = v / 255;
		return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

/** pi's internal theme module (not part of the public API), for named themes outside the TUI. */
async function loadThemeModule(): Promise<any | undefined> {
	for (const pkg of await piPackageDirs()) {
		const file = path.join(pkg, "dist", "modes", "interactive", "theme", "theme.js");
		if (!fs.existsSync(file)) continue;
		try {
			return await import(pathToFileURL(file).href);
		} catch {}
	}
	return undefined;
}

/**
 * Builds GUI colors. Pass the TUI's live `Theme` when available (inside pi), otherwise a theme name
 * (standalone CLI; defaults to "dark").
 */
export async function resolveGuiTheme(opts: { theme?: { name?: string; colors?: Record<string, unknown> }; name?: string } = {}): Promise<GuiTheme> {
	let colors: Record<string, string> | undefined;
	let exp: { pageBg?: string; cardBg?: string } = {};
	const name = opts.theme?.name ?? opts.name ?? "dark";
	const themeMod = await loadThemeModule();

	const live = opts.theme?.colors;
	if (live && typeof live === "object") {
		try {
			const tui: any = await import("@earendil-works/pi-tui");
			colors = Object.fromEntries(Object.entries(live).map(([k, v]) => [k, tui.colorToHex(v)]));
		} catch {}
	}
	if (!colors && themeMod?.getResolvedThemeColors) {
		try {
			colors = themeMod.getResolvedThemeColors(name);
		} catch {
			try {
				colors = themeMod.getResolvedThemeColors("dark");
			} catch {}
		}
	}
	try {
		exp = themeMod?.getThemeExportColors?.(name) ?? {};
	} catch {}
	return themeVars(colors ?? {}, exp);
}

/** Maps pi theme tokens onto the app's variables; anything missing keeps the app's defaults. */
function themeVars(c: Record<string, string>, exp: { pageBg?: string; cardBg?: string }): GuiTheme {
	const bg = exp.pageBg ?? c.userMessageBg;
	const lum = bg ? luminance(bg) : undefined;
	const dark = lum === undefined || lum < 0.4;
	const fade = (color: string | undefined, pct: number) => color && `color-mix(in oklab, ${color} ${pct}%, transparent)`;
	const vars: Record<string, string | undefined> = {
		background: bg,
		foreground: c.text,
		card: exp.cardBg,
		"card-foreground": c.text,
		popover: exp.cardBg,
		"popover-foreground": c.text,
		primary: c.accent,
		"primary-foreground": bg,
		secondary: c.selectedBg,
		"secondary-foreground": c.text,
		muted: c.toolPendingBg,
		"muted-foreground": c.muted,
		accent: c.selectedBg,
		"accent-foreground": c.text,
		destructive: c.error,
		border: fade(c.borderMuted, 35),
		input: fade(c.borderMuted, 50),
		ring: c.accent,
		warning: c.warning,
		// The TUI colors the editor border by thinking level; the app does the same for the send button.
		...Object.fromEntries(
			["off", "minimal", "low", "medium", "high", "xhigh", "max"].map((l) => [`thinking-${l}`, c[`thinking${l[0]!.toUpperCase()}${l.slice(1)}`]]),
		),
	};
	const safe = Object.entries(vars).filter((e): e is [string, string] => typeof e[1] === "string" && !/[;{}<]/.test(e[1]));
	return { vars: Object.fromEntries(safe), dark };
}

// ---------------------------------------------------------------------------------------------
// Page

function buildPage(theme: GuiTheme, token: string, local: boolean, katexCss: string): string {
	const app = fs.readFileSync(path.join(here, "gui", "index.html"), "utf8");
	const vars = Object.entries(theme.vars)
		.map(([k, v]) => `--${k}: ${v};`)
		.join(" ");
	const config = JSON.stringify({ token, local }).replace(/</g, "\\u003c");
	const inject = `<style>:root, .dark { ${vars} }\n${katexCss.replace(/<\//g, "<\\/")}</style>
<script id="pi-live-config" type="application/json">${config}</script>`;
	return app
		.replace("<html", `<html${theme.dark ? ' class="dark"' : ""}`)
		.replace("<title>pi</title>", `<title>${local ? "pi" : "pi-live"}</title>`)
		.replace("</head>", () => `${inject}\n</head>`);
}

// ---------------------------------------------------------------------------------------------
// Server

interface SseClient {
	res: http.ServerResponse;
	sentSyncs: number;
	sentLen: number;
	sentOmitted: number;
	timer?: NodeJS.Timeout;
}

const FLUSH_MS = 40;
const MAX_BODY = 256 * 1024;

export class WatchGui {
	readonly token = crypto.randomBytes(18).toString("base64url");
	private server?: http.Server;
	private port = 0;
	private readonly clients = new Set<SseClient>();
	private unsubscribe?: () => void;
	private heartbeat?: NodeJS.Timeout;
	private page?: string;
	private katexFonts?: string;
	private readonly viewer: ViewModel;
	private readonly theme: GuiTheme;
	private readonly local: boolean;

	/** `local`: the viewer is this pi session itself (`/gui`), not a remote share. */
	constructor(viewer: ViewModel, theme: GuiTheme, opts: { local?: boolean } = {}) {
		this.viewer = viewer;
		this.theme = theme;
		this.local = !!opts.local;
	}

	get url(): string {
		return `http://127.0.0.1:${this.port}/?t=${this.token}`;
	}

	get running(): boolean {
		return !!this.server;
	}

	/** Starts the local server; resolves to the page URL. */
	async start(): Promise<string> {
		if (this.server) return this.url;
		const katex = loadKatex();
		this.page = buildPage(this.theme, this.token, this.local, katex?.css ?? "");
		this.katexFonts = katex?.fonts;
		const server = http.createServer((req, res) => this.handle(req, res));
		await new Promise<void>((resolve, reject) => {
			server.once("error", reject);
			server.listen(0, "127.0.0.1", () => resolve());
		});
		server.unref();
		this.server = server;
		this.port = (server.address() as { port: number }).port;
		this.unsubscribe = this.viewer.subscribe(
			() => this.scheduleAll(),
			(level, text) => this.broadcast("notice", { level, text }),
		);
		this.heartbeat = setInterval(() => {
			for (const c of this.clients) c.res.write(": ping\n\n");
		}, 15_000);
		this.heartbeat.unref();
		return this.url;
	}

	close() {
		this.unsubscribe?.();
		this.unsubscribe = undefined;
		clearInterval(this.heartbeat);
		for (const c of this.clients) {
			clearTimeout(c.timer);
			this.flush(c);
			c.res.end();
		}
		this.clients.clear();
		this.server?.close();
		this.server?.closeAllConnections?.();
		this.server = undefined;
	}

	private handle(req: http.IncomingMessage, res: http.ServerResponse) {
		const host = req.headers.host ?? "";
		if (host !== `127.0.0.1:${this.port}` && host !== `localhost:${this.port}`) return this.reply(res, 403, "bad host");
		const url = new URL(req.url ?? "/", `http://${host}`);
		const queryOk = url.searchParams.get("t") === this.token;

		if (req.method === "GET" && url.pathname === "/") {
			if (!queryOk) return this.reply(res, 403, "missing or wrong token");
			res.writeHead(200, {
				"content-type": "text/html; charset=utf-8",
				"cache-control": "no-store",
				"referrer-policy": "no-referrer",
				"x-content-type-options": "nosniff",
				"content-security-policy":
					"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
			});
			return res.end(this.page);
		}
		// Public files from the katex package; CSS can't add the token to font URLs.
		const font = /^\/katex-fonts\/(KaTeX_[\w-]+\.woff2)$/.exec(url.pathname);
		if (req.method === "GET" && font && this.katexFonts) {
			fs.readFile(path.join(this.katexFonts, font[1]!), (err, data) => {
				if (err) return this.reply(res, 404, "not found");
				res.writeHead(200, { "content-type": "font/woff2", "cache-control": "max-age=86400" });
				res.end(data);
			});
			return;
		}
		if (req.method === "GET" && url.pathname === "/events") {
			if (!queryOk) return this.reply(res, 403, "missing or wrong token");
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
			res.write("retry: 2000\n\n");
			const client: SseClient = { res, sentSyncs: -1, sentLen: 0, sentOmitted: 0 };
			this.clients.add(client);
			req.on("close", () => {
				clearTimeout(client.timer);
				this.clients.delete(client);
			});
			this.flush(client);
			return;
		}
		if (req.method === "POST" && url.pathname === "/api/send") {
			// A custom header forces a CORS preflight, which this server never approves.
			if (req.headers["x-pi-live-token"] !== this.token) return this.reply(res, 403, "missing or wrong token");
			let body = "";
			let tooBig = false;
			req.setEncoding("utf8");
			req.on("data", (chunk: string) => {
				body += chunk;
				if (body.length > MAX_BODY) {
					tooBig = true;
					req.destroy();
				}
			});
			req.on("end", () => {
				if (tooBig) return;
				let msg: any;
				try {
					msg = JSON.parse(body);
				} catch {
					return this.reply(res, 400, "bad json");
				}
				return this.json(res, this.command(msg));
			});
			return;
		}
		this.reply(res, 404, "not found");
	}

	private command(msg: any): { ok: boolean; error?: string } {
		const v = this.viewer;
		const text = typeof msg?.text === "string" ? msg.text.trim() : "";
		switch (msg?.t) {
			case "control_request":
				if (v.state.control) return { ok: true };
				return v.requestControl() ? { ok: true } : { ok: false, error: "not connected" };
			case "abort":
				return v.send({ t: "abort" }) ? { ok: true } : { ok: false, error: "not connected" };
			case "set_model":
			case "set_thinking":
				if (!text) return { ok: false, error: "nothing selected" };
				if (!v.state.control) return { ok: false, error: "you don't have control yet" };
				return v.send(msg.t === "set_model" ? { t: "set_model", model: text } : { t: "set_thinking", level: text })
					? { ok: true }
					: { ok: false, error: "not connected" };
			case "prompt":
			case "steer":
				if (!text) return { ok: false, error: "empty message" };
				if (!v.state.control) return { ok: false, error: "you don't have control yet" };
				return v.send({ t: msg.t, text }) ? { ok: true } : { ok: false, error: "not connected" };
			default:
				return { ok: false, error: "unknown command" };
		}
	}

	private reply(res: http.ServerResponse, status: number, text: string) {
		res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
		res.end(text);
	}

	private json(res: http.ServerResponse, body: unknown) {
		res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
		res.end(JSON.stringify(body));
	}

	private broadcast(event: string, data: unknown) {
		const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
		for (const c of this.clients) c.res.write(payload);
	}

	private scheduleAll() {
		for (const c of this.clients) {
			c.timer ??= setTimeout(() => {
				c.timer = undefined;
				this.flush(c);
			}, FLUSH_MS);
		}
	}

	/** Sends the state, with only the transcript items the client doesn't have yet. */
	private flush(c: SseClient) {
		const s: ViewState = this.viewer.state;
		const full = c.sentSyncs !== s.syncs || c.sentOmitted !== s.omitted || s.items.length < c.sentLen;
		const payload: Record<string, unknown> = {
			conn: s.conn,
			detail: s.detail,
			session: s.session,
			omitted: s.omitted,
			busy: s.busy,
			waitingForHost: s.waitingForHost,
			control: s.control,
			controlPending: s.controlPending,
			viewers: s.viewers,
			streaming: s.streaming,
			running: [...s.running.entries()].map(([id, r]) => ({ id, name: r.name, args: r.args })),
		};
		if (full) {
			payload.full = true;
			payload.items = s.items;
		} else if (s.items.length > c.sentLen) {
			payload.from = c.sentLen;
			payload.items = s.items.slice(c.sentLen);
		}
		c.sentSyncs = s.syncs;
		c.sentLen = s.items.length;
		c.sentOmitted = s.omitted;
		c.res.write(`event: state\ndata: ${JSON.stringify(payload)}\n\n`);
	}
}

/** Opens a URL in the default browser (best effort). */
export function openBrowser(url: string) {
	if (process.env.PI_LIVE_NO_OPEN) return;
	const [cmd, args] =
		process.platform === "darwin"
			? ["open", [url]]
			: process.platform === "win32"
				? ["cmd", ["/c", "start", "", url.replace(/&/g, "^&")]]
				: ["xdg-open", [url]];
	try {
		const p = spawn(cmd, args as string[], { stdio: "ignore", detached: true });
		p.on("error", () => {});
		p.unref();
	} catch {}
}
