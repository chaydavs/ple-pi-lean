/**
 * Context-efficiency extension for Pi on PLE tasks.
 *
 * 1. Replaces Pi's coding-assistant preamble, tool list, rules and Pi-docs section
 *    with one engineering prompt (the harness's addendum and the cwd still follow).
 * 2. Caps every tool result at MAX_RESULT_CHARS, keeping head and tail.
 * 3. Before each model call, stubs large or image tool results older than the
 *    newest few, in batches so the cached prompt prefix stays stable between batches.
 * 4. When the agent first tries to stop, asks it once to verify every deliverable.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { SYSTEM_PROMPT, VERIFY_PROMPT, capText, stubOldResults } from "./lean-core.ts";

// tslint:disable-next-line:no-default-export
export default function registerLean(pi: ExtensionAPI) {
	let verified = false;

	pi.on("before_agent_start", (event) => {
		event.systemPromptOptions.customPrompt = SYSTEM_PROMPT;
	});

	pi.on("tool_result", (event) => {
		const content = event.content.map((block) => (block.type === "text" ? { ...block, text: capText(block.text) } : block));
		const changed = content.some((block, i) => block.type === "text" && block.text !== (event.content[i] as { text: string }).text);
		return changed ? { content, structuredContent: event.structuredContent } : undefined;
	});

	pi.on("context", (event) => ({ messages: stubOldResults(event.messages) }));

	pi.on("agent_before_settle", (event) => {
		if (verified || event.outcome !== "completed") return undefined;
		verified = true;
		return {
			entries: [{ type: "custom_message", customType: "verify", content: VERIFY_PROMPT, display: false }],
			continue: true,
		};
	});
}
