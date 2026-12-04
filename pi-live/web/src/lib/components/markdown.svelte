<script lang="ts" module>
	import katex from "katex";
	import { Marked, type Tokens } from "marked";

	const escape = (s: string) =>
		s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

	function safeUrl(value: string): string | null {
		const href = value.trim().replace(/[\x00-\x1f\x7f]/g, "");
		const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(href);
		return scheme && !/^(https?|mailto|tel|ftp)$/i.test(scheme[1]!) ? null : href;
	}

	function math(tex: string, displayMode: boolean) {
		return katex.renderToString(tex, { displayMode, throwOnError: false, strict: "ignore" });
	}

	const blockMath = [/^\$\$([\s\S]+?)\$\$[ \t]*(?:\n+|$)/, /^\\\[([\s\S]+?)\\\][ \t]*(?:\n+|$)/];
	const inlineMath: [RegExp, boolean][] = [
		[/^\$\$((?:\\.|[^\\$])+?)\$\$/, true],
		[/^\\\[([\s\S]+?)\\\]/, true],
		[/^\\\(([\s\S]+?)\\\)/, false],
		// Like pandoc: no space just inside the dollars and no digit right after, so "$5 and $10" stays text.
		[/^\$(?![\s$])((?:\\.|[^\\$])+?)(?<!\s)\$(?!\d)/, false],
	];

	const marked = new Marked({
		breaks: true,
		gfm: true,
		// Raw HTML in model output is shown as text.
		tokenizer: { html: () => undefined, tag: () => undefined },
		renderer: {
			link(token: Tokens.Link) {
				const href = safeUrl(token.href);
				const text = this.parser.parseInline(token.tokens);
				if (href === null) return text;
				return `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
			},
			// Remote images are blocked by the page's CSP.
			image: (token: Tokens.Image) => escape(token.text),
			code: (token: Tokens.Code) => `<pre><code data-lang="${escape(token.lang ?? "")}">${escape(token.text)}</code></pre>`,
		},
		extensions: [
			{
				name: "mathBlock",
				level: "block",
				start: (src: string) => src.match(/^(?:\$\$|\\\[)/m)?.index,
				tokenizer(src: string) {
					for (const re of blockMath) {
						const m = re.exec(src);
						if (m) return { type: "mathBlock", raw: m[0], text: m[1]!.trim() };
					}
				},
				renderer: (token) => math(token.text, true),
			},
			{
				name: "math",
				level: "inline",
				start: (src: string) => src.match(/\$|\\[([]/)?.index,
				tokenizer(src: string) {
					for (const [re, display] of inlineMath) {
						const m = re.exec(src);
						if (m && !m[1]!.includes("\n\n")) return { type: "math", raw: m[0], text: m[1]!.trim(), display };
					}
				},
				renderer: (token) => math(token.text, token.display),
			},
		],
	});

	export function render(text: string): string {
		try {
			return marked.parse(text, { async: false });
		} catch {
			return `<p>${escape(text)}</p>`;
		}
	}
</script>

<script lang="ts">
	import { highlightCode } from "$lib/highlighter.js";
	import { cn } from "$lib/utils.js";

	let { content, class: className }: { content: string; class?: string } = $props();

	const html = $derived(render(content));

	/** Highlights fenced code after each render; blocks stay plain until their language loads. */
	function highlight(node: HTMLElement) {
		void html; // rerun when the content changes
		for (const code of node.querySelectorAll<HTMLElement>("pre > code[data-lang]")) {
			const text = code.textContent ?? "";
			void highlightCode(text, code.dataset.lang!).then((lines) => {
				if (!lines || code.textContent !== text) return;
				code.replaceChildren(
					...lines.flatMap((line, i) => {
						const spans = typeof line === "string" ? [line] : line.map(({ content, style, class: cls }) => {
							const span = document.createElement("span");
							span.textContent = content;
							if (style) span.setAttribute("style", style);
							if (cls) span.className = cls;
							return span;
						});
						return i ? ["\n", ...spans] : spans;
					}),
				);
			});
		}
	}
</script>

<div class={cn("typeset min-w-0 [--typeset-size:0.875rem]", className)} {@attach highlight}>{@html html}</div>
