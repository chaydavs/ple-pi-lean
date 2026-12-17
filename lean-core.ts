/**
 * Pure helpers for lean.ts: prompt text, tool-output caps, and old-result stubbing.
 * Kept free of Pi imports so they run under `node --test`.
 */

/** Largest tool output (characters) the model sees in one result; about 6k tokens. */
export const MAX_RESULT_CHARS = 24_000;

export interface StubOptions {
	/** Newest tool results always kept whole. */
	keepRecent: number;
	/** Stubbing advances in batches of this many results, so the cached prompt prefix changes rarely. */
	step: number;
	/** Older text results at or below this size are kept: stubbing them saves little. */
	minChars: number;
}

export const STUB_OPTIONS: StubOptions = { keepRecent: 8, step: 6, minChars: 1500 };

export const SYSTEM_PROMPT = `You are a senior licensed engineer (structural, civil, electrical and mechanical) completing a real project task autonomously. Nobody will answer questions: decide, state assumptions, and finish.

Tools act on the task's Linux container (no internet):
- read: read a file (use offset/limit for long files)
- bash: run shell commands, Python and CLI tools; use it to search (grep, find, ls) and to compute
- edit: exact text replacement in a file
- write: create or overwrite a file
- Task tools (documents, spreadsheets, email, CAD) are reached through the MCP / codemode tools when listed.

How to work:
1. Read the whole instruction first. List every deliverable: exact path, file name, format and required content. Inspect the files it points to before designing anything.
2. Every number you report must come from code you actually ran: write a Python script, run it, and copy values from its output into the deliverable (never type a computed value from memory or mental arithmetic). Carry units explicitly, check orders of magnitude, and cite the governing code clause or source file for each design value.
3. Respect hard constraints (safety, capacity, code limits, feasibility) first; then optimise the stated objective (cost, size, etc.). An unsafe design scores poorly however cheap it is.
4. Keep a running notes file at /tmp/agent_notes.md: key inputs, assumptions, computed results with units, decisions, and remaining deliverables. Older tool output is trimmed from your context to save space, so record what you will need again there and re-read it rather than re-deriving.
5. Keep tool output small: filter with grep/head/awk, print summaries, and read long files in parts.
6. Write deliverables exactly where and in the format the instruction asks (file type, sheet/column names, sections). Write a complete first draft of every deliverable early, then refine it: work that is on disk is graded even if you run out of time. Never leave a required deliverable missing; a reasonable, clearly-documented answer beats none.
7. Before finishing, re-open each deliverable and check it against the instruction.

Your final message is read by the reviewer: finish with a substantive summary that states each deliverable's path, the key results with units, the governing assumptions and code references, and any limitations.`;

export const VERIFY_PROMPT = `Before you finish: re-read the original instruction and list every required deliverable (path, format, required contents). For each one, confirm with a tool call that the file exists at the exact required path, parses in its format (open spreadsheets and documents programmatically), and contains what is required, with correct units and values matching your script outputs. Check that no hard constraint (safety, capacity, code limit) is violated. Fix anything missing or wrong now. Then reply with the final summary: each deliverable's path, key results with units, assumptions, code references and limitations.`;

/** Returns `text` cut to about `max` characters, keeping the head and tail. */
export function capText(text: string, max: number = MAX_RESULT_CHARS): string {
	if (text.length <= max) return text;
	const head = Math.floor(max * 0.6);
	const tail = max - head;
	const cut = text.length - head - tail;
	return `${text.slice(0, head)}\n\n[... ${cut} characters cut to save context; filter the output (grep/head/tail) or read the file in parts ...]\n\n${text.slice(text.length - tail)}`;
}

/** Number of oldest tool results to stub, given `count` results so far. Moves in whole `step`s. */
export function stubBoundary(count: number, keepRecent: number, step: number): number {
	const eligible = Math.max(0, count - keepRecent);
	return Math.floor(eligible / step) * step;
}

// biome-ignore lint/suspicious/noExplicitAny: Pi's AgentMessage union is wide; only toolResult fields are read.
type Message = any;

function textLength(message: Message): number {
	return (message.content ?? []).reduce(
		(n: number, block: Message) => n + (block.type === "text" ? block.text.length : 0),
		0,
	);
}

function hasImage(message: Message): boolean {
	return (message.content ?? []).some((block: Message) => block.type === "image");
}

function stub(message: Message): Message {
	const what = hasImage(message) ? "an image" : `${textLength(message)} characters`;
	const text = `[earlier ${message.toolName} output (${what}) omitted to save context; key facts should be in /tmp/agent_notes.md; re-run the tool if you need it again]`;
	return { ...message, content: [{ type: "text", text }] };
}

/** Returns a copy of `messages` with large or image tool results older than the boundary replaced by stubs. */
export function stubOldResults(messages: Message[], options: StubOptions = STUB_OPTIONS): Message[] {
	const count = messages.filter((m) => m.role === "toolResult").length;
	const boundary = stubBoundary(count, options.keepRecent, options.step);
	if (boundary === 0) return messages;
	let seen = 0;
	return messages.map((message) => {
		if (message.role !== "toolResult") return message;
		const old = seen < boundary;
		seen += 1;
		if (!old) return message;
		return hasImage(message) || textLength(message) > options.minChars ? stub(message) : message;
	});
}
