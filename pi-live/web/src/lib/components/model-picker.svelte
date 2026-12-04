<script lang="ts">
	import ChevronDownIcon from "@lucide/svelte/icons/chevron-down";
	import * as Command from "$lib/components/ui/command/index.js";
	import * as InputGroup from "$lib/components/ui/input-group/index.js";
	import * as Popover from "$lib/components/ui/popover/index.js";

	let {
		current,
		scoped,
		all,
		onSelect,
	}: { current?: string; scoped: string[]; all: string[]; onSelect: (model: string) => void } = $props();

	let open = $state(false);
	let search = $state("");

	const split = (m: string) => {
		const i = m.indexOf("/");
		return { provider: m.slice(0, i), id: m.slice(i + 1) };
	};
	// Scoped models first; the rest are grouped by provider.
	const groups = $derived.by(() => {
		const rest = new Map<string, string[]>();
		for (const m of all) {
			if (scoped.includes(m)) continue;
			const { provider } = split(m);
			rest.set(provider, [...(rest.get(provider) ?? []), m]);
		}
		return [...(scoped.length ? [["Scoped", scoped] as const] : []), ...rest];
	});
</script>

<Popover.Root
	bind:open
	onOpenChange={(o) => {
		if (!o) search = "";
	}}
>
	<Popover.Trigger>
		{#snippet child({ props })}
			<InputGroup.Button {...props} size="sm" variant="ghost" aria-label="Model">
				{current ? split(current).id : "Model"}
				<ChevronDownIcon />
			</InputGroup.Button>
		{/snippet}
	</Popover.Trigger>
	<Popover.Content align="start" side="top" class="w-80 p-0">
		<Command.Root value={current}>
			<Command.Input bind:value={search} placeholder="Search models…" />
			<Command.List class="max-h-80">
				<Command.Empty>No models found.</Command.Empty>
				{#each groups as [heading, models] (heading)}
					<Command.Group {heading}>
						{#each models as m (m)}
							<Command.Item
								value={m}
								data-checked={m === current}
								onSelect={() => {
									open = false;
									if (m !== current) onSelect(m);
								}}
							>
								<span class="flex-1 truncate">{split(m).id}</span>
								{#if heading === "Scoped"}
									<span class="shrink-0 text-xs text-muted-foreground">{split(m).provider}</span>
								{/if}
							</Command.Item>
						{/each}
					</Command.Group>
				{/each}
			</Command.List>
		</Command.Root>
	</Popover.Content>
</Popover.Root>
