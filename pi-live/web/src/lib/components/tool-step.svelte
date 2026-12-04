<script lang="ts">
	import FilePenIcon from "@lucide/svelte/icons/file-pen";
	import FileTextIcon from "@lucide/svelte/icons/file-text";
	import FolderTreeIcon from "@lucide/svelte/icons/folder-tree";
	import TerminalIcon from "@lucide/svelte/icons/terminal";
	import WrenchIcon from "@lucide/svelte/icons/wrench";
	import * as CodeBlock from "$lib/components/ui/code-block/index.js";
	import * as Trace from "$lib/components/ui/trace/index.js";
	import { useHighlightedCode } from "$lib/hooks/use-highlighted-code.svelte.js";
	import { languageFromPath, shortenPath, type ToolState } from "$lib/transcript.js";
	import type { ToolCall } from "$lib/live.svelte.js";

	let { call, state, output }: { call: ToolCall; state: ToolState; output: string } = $props();

	const verbs: Record<string, [running: string, done: string, failed: string]> = {
		bash: ["Running", "Ran", "Failed to run"],
		read: ["Reading", "Read", "Failed to read"],
		edit: ["Editing", "Edited", "Failed to edit"],
		write: ["Writing", "Wrote", "Failed to write"],
		ls: ["Listing", "Listed", "Failed to list"],
		grep: ["Searching", "Searched", "Failed to search"],
		find: ["Finding", "Found", "Failed to find"],
	};

	const icon = $derived(
		call.name === "bash" ? TerminalIcon
		: call.name === "read" ? FileTextIcon
		: call.name === "edit" || call.name === "write" ? FilePenIcon
		: call.name === "ls" || call.name === "find" ? FolderTreeIcon
		: WrenchIcon
	);
	const isPath = $derived(["read", "edit", "write", "ls"].includes(call.name));
	const subject = $derived(isPath ? shortenPath(call.args) : call.args);
	const title = $derived.by(() => {
		const [running, done, failed] = verbs[call.name] ?? [call.name, call.name, `${call.name} failed`];
		return state === "running" ? running : state === "done" ? done : failed;
	});
	const language = $derived(call.name === "read" ? languageFromPath(call.args) : call.name === "bash" ? "ansi" : "");
	const lines = useHighlightedCode(() => output, () => language);
</script>

{#snippet line()}
	<Trace.Line status={state === "running" ? "running" : state === "done" ? undefined : "error"}>
		<Trace.Icon>
			{@const Icon = icon}
			<Icon />
		</Trace.Icon>
		<Trace.Title>{title}</Trace.Title>
		{#if subject}
			<Trace.Description class="min-w-0 truncate font-mono text-xs">{subject}</Trace.Description>
		{/if}
	</Trace.Line>
{/snippet}

{#if output}
	<Trace.Collapsible>
		<Trace.CollapsibleTrigger>{@render line()}</Trace.CollapsibleTrigger>
		<Trace.CollapsibleContent>
			<CodeBlock.Root size="sm" variant={state === "error" ? "destructive" : "default"}>
				<CodeBlock.Content wrap class="max-h-72">
					{#each lines.current as l, i (i)}
						<CodeBlock.Line code={l} />
					{/each}
				</CodeBlock.Content>
			</CodeBlock.Root>
		</Trace.CollapsibleContent>
	</Trace.Collapsible>
{:else}
	{@render line()}
{/if}
