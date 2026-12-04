<script lang="ts">
	import ArrowUpIcon from "@lucide/svelte/icons/arrow-up";
	import ChevronDownIcon from "@lucide/svelte/icons/chevron-down";
	import CircleCheckIcon from "@lucide/svelte/icons/circle-check";
	import HandIcon from "@lucide/svelte/icons/hand";
	import LoaderCircleIcon from "@lucide/svelte/icons/loader-circle";
	import NavigationIcon from "@lucide/svelte/icons/navigation";
	import SquareIcon from "@lucide/svelte/icons/square";
	import Markdown from "$lib/components/markdown.svelte";
	import ToolStep from "$lib/components/tool-step.svelte";
	import * as Bubble from "$lib/components/ui/bubble/index.js";
	import { Button } from "$lib/components/ui/button/index.js";
	import * as DropdownMenu from "$lib/components/ui/dropdown-menu/index.js";
	import * as InputGroup from "$lib/components/ui/input-group/index.js";
	import * as MessageScroller from "$lib/components/ui/message-scroller/index.js";
	import * as Message from "$lib/components/ui/message/index.js";
	import * as Trace from "$lib/components/ui/trace/index.js";
	import { Live } from "$lib/live.svelte.js";
	import { buildTurns, groupParts, shortenPath, withLive } from "$lib/transcript.js";

	const live = new Live();
	live.connect();

	const label = live.config.local ? "pi" : "pi-live";
	const finished = $derived(buildTurns(live.items));
	const turns = $derived(withLive(finished, live.status));
	const s = $derived(live.status);
	const session = $derived(s?.session);
	const title = $derived(session?.name || (session?.cwd ? shortenPath(session.cwd) : "remote session"));

	$effect(() => {
		document.title = `${label}: ${title}${s?.busy ? " (working)" : ""}`;
	});

	// The reader's choice for each reasoning row. Until they click, it follows `running`.
	let reasoningOpen = $state<Record<string, boolean>>({});

	let draft = $state("");
	const canSend = $derived(draft.trim().length > 0 && !!s?.control);

	async function submit(kind: "prompt" | "steer") {
		const text = draft.trim();
		if (!text) return;
		if (await live.send(s?.busy ? kind : "prompt", text)) draft = "";
	}

	const scoped = $derived(session?.models?.scoped ?? []);
	const allModels = $derived(session?.models?.all ?? []);
	const thinkingLevels = $derived(session?.thinkingLevels ?? (session?.thinking ? [session.thinking] : []));
	const modelName = (m: string) => m.slice(m.indexOf("/") + 1);

	const activity = $derived(
		!s ? "connecting"
		: s.conn !== "live" ? (s.detail ? `${s.conn} (${s.detail})` : s.conn)
		: s.waitingForHost ? (live.config.local ? "waiting for you in the terminal" : "waiting for the host")
		: s.busy ? "working"
		: "idle"
	);
</script>

{#snippet reasoningRow(id: string, text: string, running: boolean)}
	{#snippet line()}
		<Trace.Line status={running ? "running" : undefined}>
			<Trace.Icon>
				{#if running}
					<LoaderCircleIcon class="animate-spin" />
				{:else}
					<CircleCheckIcon />
				{/if}
			</Trace.Icon>
			<Trace.Title>{running ? "Thinking" : "Thought"}</Trace.Title>
		</Trace.Line>
	{/snippet}
	{#if !text.trim()}
		{@render line()}
	{:else}
		<Trace.Collapsible open={reasoningOpen[id] ?? running} onOpenChange={(open) => (reasoningOpen[id] = open)}>
			<Trace.CollapsibleTrigger>{@render line()}</Trace.CollapsibleTrigger>
			<Trace.CollapsibleContent>
				<Markdown content={text} class="text-muted-foreground" />
			</Trace.CollapsibleContent>
		</Trace.Collapsible>
	{/if}
{/snippet}

{#snippet modelItems(models: string[])}
	<DropdownMenu.RadioGroup value={session?.model ?? ""} onValueChange={(v) => v && live.send("set_model", v)}>
		{#each models as m (m)}
			<DropdownMenu.RadioItem value={m} closeOnSelect>
				<span class="truncate">{modelName(m)}</span>
				<span class="ml-auto pr-2 text-xs text-muted-foreground">{m.slice(0, m.indexOf("/"))}</span>
			</DropdownMenu.RadioItem>
		{/each}
	</DropdownMenu.RadioGroup>
{/snippet}

<div class="flex h-dvh flex-col">
	<header class="flex items-center gap-3 border-b px-6 py-3">
		<div class="min-w-0 flex-1">
			<div class="truncate font-medium">{label}: {title}</div>
			<div class="truncate text-xs text-muted-foreground">
				{activity}
				{#if s?.viewers && (live.config.local || s.viewers > 1)}· {s.viewers} watching{/if}
				{#if live.notice}
					· <span class={live.notice.level === "error" ? "text-destructive" : ""}>{live.notice.text}</span>
				{/if}
			</div>
		</div>
		{#if s && !s.control}
			<Button size="sm" variant="outline" disabled={s.controlPending || s.conn !== "live"} onclick={() => live.send("control_request")}>
				<HandIcon />
				{s.controlPending ? "Waiting for host…" : "Request control"}
			</Button>
		{/if}
	</header>

	<div class="min-h-0 flex-1">
		<MessageScroller.Provider autoScroll>
			<MessageScroller.Root>
				<MessageScroller.Viewport>
					<MessageScroller.Content aria-busy={s?.busy} class="mx-auto w-full max-w-3xl gap-6 px-6 py-6">
						{#if s?.omitted}
							<div class="text-center text-xs text-muted-foreground">… {s.omitted} earlier messages not shown</div>
						{/if}
						{#each turns as turn (turn.id)}
							{#if turn.role === "user"}
								<MessageScroller.Item messageId={turn.id} scrollAnchor>
									<Message.Root align="end">
										<Message.Content>
											<Bubble.Root align="end" variant="muted">
												<Bubble.Content><Markdown content={turn.text} /></Bubble.Content>
											</Bubble.Root>
										</Message.Content>
									</Message.Root>
								</MessageScroller.Item>
							{:else if turn.role === "info"}
								<MessageScroller.Item messageId={turn.id}>
									<Markdown content={turn.text} class="text-center text-xs text-muted-foreground" />
								</MessageScroller.Item>
							{:else}
								<MessageScroller.Item messageId={turn.id}>
									<Message.Root>
										<Message.Content class="gap-3">
											{#each groupParts(turn.parts) as group, g (g)}
												{#if group.kind === "steps"}
													<Trace.Root>
														{#each group.parts as part, i (i)}
															{#if part.type === "reasoning"}
																{@render reasoningRow(`${turn.id}-${g}-${i}`, part.text, part.running)}
															{:else if part.type === "tool"}
																<ToolStep call={part.call} state={part.state} output={part.output} />
															{/if}
														{/each}
													</Trace.Root>
												{:else if group.part.type === "text"}
													<Markdown content={group.part.text} />
												{:else if group.part.type === "error"}
													<p class="text-sm text-destructive">{group.part.text}</p>
												{/if}
											{/each}
										</Message.Content>
									</Message.Root>
								</MessageScroller.Item>
							{/if}
						{/each}
					</MessageScroller.Content>
				</MessageScroller.Viewport>
				<MessageScroller.Button />
			</MessageScroller.Root>
		</MessageScroller.Provider>
	</div>

	{#if s?.control}
		<div class="mx-auto w-full max-w-3xl px-6 pb-6">
			<form
				onsubmit={(e) => {
					e.preventDefault();
					void submit("prompt");
				}}
			>
				<InputGroup.Root>
					<InputGroup.Textarea
						bind:value={draft}
						placeholder={s.busy ? "Queue a follow-up, or steer with Alt+Enter" : "Message"}
						aria-label="Message"
						class="max-h-60 min-h-14"
						onkeydown={(e) => {
							if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
								e.preventDefault();
								void submit(e.altKey ? "steer" : "prompt");
							}
						}}
					/>
					<InputGroup.Addon align="block-end" class="pt-1">
						{#if session?.model || allModels.length}
							<DropdownMenu.Root>
								<DropdownMenu.Trigger>
									{#snippet child({ props })}
										<InputGroup.Button {...props} size="sm" variant="ghost" aria-label="Model">
											{session?.model ? modelName(session.model) : "Model"}
											<ChevronDownIcon />
										</InputGroup.Button>
									{/snippet}
								</DropdownMenu.Trigger>
								<DropdownMenu.Content align="start" side="top" class="max-h-96 w-72">
									{#if scoped.length}
										{@render modelItems(scoped)}
										{#if allModels.length > scoped.length}
											<DropdownMenu.Separator />
											<DropdownMenu.Sub>
												<DropdownMenu.SubTrigger>All models</DropdownMenu.SubTrigger>
												<DropdownMenu.SubContent class="max-h-96 w-72">
													{@render modelItems(allModels)}
												</DropdownMenu.SubContent>
											</DropdownMenu.Sub>
										{/if}
									{:else}
										{@render modelItems(allModels)}
									{/if}
								</DropdownMenu.Content>
							</DropdownMenu.Root>
						{/if}
						{#if session?.thinking}
							<DropdownMenu.Root>
								<DropdownMenu.Trigger>
									{#snippet child({ props })}
										<InputGroup.Button {...props} size="sm" variant="ghost" aria-label="Thinking level">
											<span class="text-muted-foreground">Thinking</span>
											{session.thinking}
											<ChevronDownIcon />
										</InputGroup.Button>
									{/snippet}
								</DropdownMenu.Trigger>
								<DropdownMenu.Content align="start" side="top" class="w-36">
									<DropdownMenu.RadioGroup value={session.thinking} onValueChange={(v) => v && live.send("set_thinking", v)}>
										{#each thinkingLevels as level (level)}
											<DropdownMenu.RadioItem value={level} closeOnSelect>{level}</DropdownMenu.RadioItem>
										{/each}
									</DropdownMenu.RadioGroup>
								</DropdownMenu.Content>
							</DropdownMenu.Root>
						{/if}
						<div class="ml-auto flex gap-1">
							{#if s.busy && canSend}
								<InputGroup.Button size="sm" variant="outline" onclick={() => submit("steer")} title="Steer the running turn (Alt+Enter)">
									<NavigationIcon />
									Steer
								</InputGroup.Button>
							{/if}
							{#if s.busy && !canSend}
								<InputGroup.Button size="icon-sm" variant="default" onclick={() => live.send("abort")} aria-label="Stop">
									<SquareIcon class="fill-current" />
								</InputGroup.Button>
							{:else}
								<InputGroup.Button type="submit" size="icon-sm" variant="default" disabled={!canSend} aria-label="Send">
									<ArrowUpIcon />
								</InputGroup.Button>
							{/if}
						</div>
					</InputGroup.Addon>
				</InputGroup.Root>
			</form>
		</div>
	{/if}
</div>
