// Connection to the gui.ts server: state over SSE (/events), commands as POST /api/send.
// Mirrors the payload written by `WatchGui.flush`.

export type Item =
	| { k: "user"; text: string }
	| { k: "assistant"; text: string; thinking?: string; calls?: ToolCall[]; error?: string }
	| { k: "tool"; id?: string; name: string; text: string; isError: boolean }
	| { k: "info"; text: string };

export interface ToolCall {
	id: string;
	name: string;
	args: string;
}

export interface SessionInfo {
	name?: string;
	cwd: string;
	model?: string;
	thinking?: string;
	thinkingLevels?: string[];
	models?: { scoped: string[]; all: string[] };
	usage?: SessionUsage;
}

export interface SessionUsage {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cost: number;
	cacheHit?: number;
	subscription: boolean;
	context: { percent: number | null; window: number };
	autoCompact: boolean;
}

export interface LiveStatus {
	conn: "connecting" | "live" | "reconnecting" | "closed";
	detail?: string;
	session?: SessionInfo;
	omitted: number;
	busy: boolean;
	waitingForHost: boolean;
	control: boolean;
	controlPending: boolean;
	viewers: number;
	streaming: { text: string; thinking: string };
	running: ToolCall[];
}

export type Command = "prompt" | "steer" | "abort" | "control_request" | "set_model" | "set_thinking";

interface Config {
	token: string;
	local: boolean;
}

function readConfig(): Config {
	const el = document.getElementById("pi-live-config");
	if (el?.textContent) return JSON.parse(el.textContent);
	// `vite dev`, proxied to a running GUI server: the token comes from the URL.
	return { token: new URLSearchParams(location.search).get("t") ?? "", local: true };
}

export class Live {
	readonly config = readConfig();
	/** The transcript; replaced (not mutated) so derived views only rerun when it changes. */
	items = $state.raw<Item[]>([]);
	status = $state.raw<LiveStatus | undefined>();
	notice = $state.raw<{ level: string; text: string } | undefined>();

	connect() {
		const events = new EventSource(`/events?t=${encodeURIComponent(this.config.token)}`);
		events.addEventListener("state", (e) => this.apply(JSON.parse(e.data)));
		events.addEventListener("notice", (e) => (this.notice = JSON.parse(e.data)));
		events.addEventListener("error", () => {
			if (events.readyState === EventSource.CLOSED || this.status) {
				this.notice = {
					level: "error",
					text: this.config.local ? "lost connection to pi (did it exit, or was /gui stop run?)" : "lost connection to the local viewer",
				};
			}
		});
		events.addEventListener("open", () => {
			if (this.notice?.text.startsWith("lost connection")) this.notice = undefined;
		});
	}

	private apply(msg: LiveStatus & { full?: boolean; from?: number; items?: Item[] }) {
		const { full, from, items, ...status } = msg;
		if (full) this.items = items ?? [];
		else if (items) this.items = [...this.items.slice(0, from), ...items];
		this.status = status;
	}

	async send(t: Command, text?: string): Promise<boolean> {
		try {
			const res = await fetch("/api/send", {
				method: "POST",
				headers: { "content-type": "application/json", "x-pi-live-token": this.config.token },
				body: JSON.stringify({ t, text }),
			});
			const body = res.ok ? await res.json() : { ok: false, error: await res.text() };
			if (!body.ok) this.notice = { level: "warning", text: body.error || "failed" };
			return body.ok;
		} catch (err) {
			this.notice = { level: "error", text: `viewer is not reachable (${(err as Error).message ?? err})` };
			return false;
		}
	}
}
