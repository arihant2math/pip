// Groups pi-live transcript items into chat turns made of AI Elements-style parts.

import type { Item, LiveStatus, ToolCall } from "./live.svelte.js";

export type ToolState = "running" | "done" | "error" | "interrupted";

export type Part =
	| { type: "reasoning"; text: string; running: boolean }
	| { type: "text"; text: string }
	| { type: "tool"; call: ToolCall; state: ToolState; output: string }
	| { type: "error"; text: string };

export type Turn =
	| { id: string; role: "user"; text: string }
	| { id: string; role: "agent"; parts: Part[] }
	| { id: string; role: "info"; text: string };

/** The finished transcript. Only depends on `items`, so it isn't rebuilt on every streamed token. */
export function buildTurns(items: Item[]): Turn[] {
	const results = new Map<string, Extract<Item, { k: "tool" }>>();
	const called = new Set<string>();
	for (const item of items) {
		if (item.k === "tool" && item.id) results.set(item.id, item);
		if (item.k === "assistant") for (const c of item.calls ?? []) called.add(c.id);
	}

	const turns: Turn[] = [];
	let agent: Extract<Turn, { role: "agent" }> | undefined;
	const agentTurn = (i: number) => {
		if (!agent) turns.push((agent = { id: `a${i}`, role: "agent", parts: [] }));
		return agent;
	};

	items.forEach((item, i) => {
		switch (item.k) {
			case "user":
				agent = undefined;
				turns.push({ id: `u${i}`, role: "user", text: item.text });
				break;
			case "info":
				agent = undefined;
				turns.push({ id: `i${i}`, role: "info", text: item.text });
				break;
			case "assistant": {
				const parts = agentTurn(i).parts;
				if (item.thinking?.trim()) parts.push({ type: "reasoning", text: item.thinking, running: false });
				if (item.text.trim()) parts.push({ type: "text", text: item.text });
				for (const call of item.calls ?? []) {
					const r = results.get(call.id);
					parts.push({ type: "tool", call, state: r ? (r.isError ? "error" : "done") : "running", output: r?.text.trim() ?? "" });
				}
				if (item.error) parts.push({ type: "error", text: item.error === "aborted" ? "Aborted" : item.error });
				break;
			}
			case "tool":
				// Results are shown with their call; this is one without a call (e.g. the host's `!command`).
				if (item.id && called.has(item.id)) break;
				agentTurn(i).parts.push(looseResult(item));
				break;
		}
	});
	return turns;
}

function looseResult(item: Extract<Item, { k: "tool" }>): Part {
	const state = item.isError ? "error" : "done";
	if (item.text.startsWith("$ ")) {
		const nl = item.text.indexOf("\n");
		const cmd = nl < 0 ? item.text.slice(2) : item.text.slice(2, nl);
		const output = nl < 0 ? "" : item.text.slice(nl + 1).trim();
		return { type: "tool", call: { id: "", name: "bash", args: cmd }, state, output };
	}
	return { type: "tool", call: { id: "", name: item.name, args: "" }, state, output: item.text.trim() };
}

/**
 * Adds in-flight output (streaming thinking/text, tools without an assistant item yet) and settles
 * tools that never finished.
 */
export function withLive(turns: Turn[], status: LiveStatus | undefined): Turn[] {
	if (!status) return turns;
	const running = new Set(status.running.map((r) => r.id));
	const settle = (p: Part): Part =>
		p.type === "tool" && p.state === "running" && !running.has(p.call.id) && !status.busy ? { ...p, state: "interrupted" } : p;

	const live: Part[] = [];
	if (status.streaming.thinking.trim()) live.push({ type: "reasoning", text: status.streaming.thinking, running: !status.streaming.text.trim() });
	if (status.streaming.text.trim()) live.push({ type: "text", text: status.streaming.text });
	const shown = new Set(turns.flatMap((t) => (t.role === "agent" ? t.parts.flatMap((p) => (p.type === "tool" ? [p.call.id] : [])) : [])));
	for (const r of status.running) if (!shown.has(r.id)) live.push({ type: "tool", call: r, state: "running", output: "" });
	if (status.busy && !live.length && turns.at(-1)?.role !== "agent") live.push({ type: "reasoning", text: "", running: true });

	const out = turns.map((t) => (t.role === "agent" && t.parts.some((p) => p.type === "tool" && p.state === "running") ? { ...t, parts: t.parts.map(settle) } : t));
	if (!live.length) return out;
	const last = out.at(-1);
	if (last?.role === "agent") out[out.length - 1] = { ...last, parts: [...last.parts, ...live] };
	else out.push({ id: "live", role: "agent", parts: live });
	return out;
}

/** Splits parts into runs of steps (shown in one Trace) and the text between them. */
export function groupParts(parts: Part[]): ({ kind: "steps"; parts: Part[] } | { kind: "part"; part: Part })[] {
	const out: ({ kind: "steps"; parts: Part[] } | { kind: "part"; part: Part })[] = [];
	for (const part of parts) {
		const step = part.type === "reasoning" || part.type === "tool";
		const prev = out.at(-1);
		if (step && prev?.kind === "steps") prev.parts.push(part);
		else if (step) out.push({ kind: "steps", parts: [part] });
		else out.push({ kind: "part", part });
	}
	return out;
}

export function shortenPath(p: string): string {
	return p.replace(/^\/(?:Users|home)\/[^/]+/, "~");
}

export function languageFromPath(p: string): string {
	return p.split(".").pop()?.toLowerCase() ?? "";
}
