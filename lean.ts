/**
 * Context-efficiency extension for Pi on PLE tasks.
 *
 * 1. Replaces Pi's coding-assistant preamble, tool list, rules and Pi-docs section
 *    with one engineering prompt (the harness's addendum and the cwd still follow).
 * 2. Caps every tool result at MAX_RESULT_CHARS, keeping head and tail.
 * 3. Before each model call, stubs large or image tool results older than the
 *    newest few, in batches so the cached prompt prefix stays stable between batches.
 * 4. When the agent first tries to stop, asks it once to verify every deliverable.
 * 5. If a reply comes back empty or failed (Gemini sometimes ends a stream with no
 *    content), nudges the agent to continue instead of letting Pi exit mid-task.
 * 6. At fixed fractions of the time budget (PLE_START_MS..PLE_DEADLINE_MS from the
 *    harness), reminds the agent to put complete deliverables on disk.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
	CONTINUE_PROMPT,
	SYSTEM_PROMPT,
	VERIFY_PROMPT,
	capText,
	checkpointPrompt,
	dueCheckpoint,
	lastAssistantText,
	settleAction,
	stubOldResults,
} from "./lean-core.ts";

const START_MS = Number(process.env.PLE_START_MS) || Date.now();
const DEADLINE_MS = Number(process.env.PLE_DEADLINE_MS) || 0;

const note = (customType: string, content: string) => ({
	entries: [{ type: "custom_message" as const, customType, content, display: false }],
	continue: true,
});

// tslint:disable-next-line:no-default-export
export default function registerLean(pi: ExtensionAPI) {
	let verified = false;
	let nudges = 0;
	let checkpointsFired = 0;

	pi.on("before_agent_start", (event) => {
		event.systemPromptOptions.customPrompt = SYSTEM_PROMPT;
	});

	pi.on("tool_result", (event) => {
		const content = event.content.map((block) => (block.type === "text" ? { ...block, text: capText(block.text) } : block));
		const changed = content.some((block, i) => block.type === "text" && block.text !== (event.content[i] as { text: string }).text);
		return changed ? { content, structuredContent: event.structuredContent } : undefined;
	});

	pi.on("context", (event) => ({ messages: stubOldResults(event.messages) }));

	pi.on("turn_end", () => {
		if (!DEADLINE_MS || DEADLINE_MS <= START_MS) return undefined;
		const now = Date.now();
		const due = dueCheckpoint((now - START_MS) / (DEADLINE_MS - START_MS), checkpointsFired);
		if (due < 0) return undefined;
		checkpointsFired = due + 1;
		const fraction = (now - START_MS) / (DEADLINE_MS - START_MS);
		return { entries: note("checkpoint", checkpointPrompt(fraction, Math.max(0, Math.round((DEADLINE_MS - now) / 60000)))).entries };
	});

	pi.on("agent_before_settle", (event) => {
		const text = lastAssistantText(event.context.contextMessages as { role: string; content?: unknown }[]);
		const action = settleAction({ text, outcome: event.outcome, verified, nudges });
		if (action === "nudge") {
			nudges += 1;
			return note("continue", CONTINUE_PROMPT);
		}
		if (action === "verify") {
			verified = true;
			return note("verify", VERIFY_PROMPT);
		}
		return undefined;
	});
}
