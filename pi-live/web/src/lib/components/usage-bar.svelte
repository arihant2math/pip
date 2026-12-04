<script lang="ts" module>
	/** Same as pi's footer. */
	export function formatTokens(n: number): string {
		if (n < 1000) return String(n);
		if (n < 10_000) return `${(n / 1000).toFixed(1)}k`;
		if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
		if (n < 10_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
		return `${Math.round(n / 1_000_000)}M`;
	}
</script>

<script lang="ts">
	import type { SessionUsage } from "$lib/live.svelte.js";
	import { cn } from "$lib/utils.js";

	let { usage, class: className }: { usage: SessionUsage; class?: string } = $props();

	const stats = $derived.by(() => {
		const u = usage;
		const parts: [label: string, title: string][] = [];
		if (u.input) parts.push([`↑${formatTokens(u.input)}`, "Input tokens"]);
		if (u.output) parts.push([`↓${formatTokens(u.output)}`, "Output tokens"]);
		if (u.cacheRead) parts.push([`R${formatTokens(u.cacheRead)}`, "Cache reads"]);
		if (u.cacheWrite) parts.push([`W${formatTokens(u.cacheWrite)}`, "Cache writes"]);
		if ((u.cacheRead || u.cacheWrite) && u.cacheHit !== undefined) parts.push([`CH${u.cacheHit.toFixed(1)}%`, "Cache hit rate of the latest prompt"]);
		if (u.cost || u.subscription) parts.push([`$${u.cost.toFixed(3)}${u.subscription ? " (sub)" : ""}`, "Cost"]);
		return parts;
	});
	const percent = $derived(usage.context.percent);
</script>

<div class={cn("flex flex-wrap gap-x-2 font-mono text-xs text-muted-foreground tabular-nums", className)}>
	{#each stats as [label, title] (title)}
		<span {title}>{label}</span>
	{/each}
	<span
		title="Context window used{usage.autoCompact ? ', auto-compaction on' : ''}"
		class={percent === null ? "" : percent > 90 ? "text-destructive" : percent > 70 ? "text-warning" : ""}
	>
		{percent === null ? "?" : `${percent.toFixed(1)}%`}/{formatTokens(usage.context.window)}{usage.autoCompact ? " (auto)" : ""}
	</span>
</div>
