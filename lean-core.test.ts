// Unit tests for lean-core.ts. Run: node --test lean-core.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { capText, stubBoundary, stubOldResults } from "./lean-core.ts";

const result = (id: number, text: string, toolName = "bash") => ({
	role: "toolResult",
	toolCallId: `c${id}`,
	toolName,
	content: [{ type: "text", text }],
	isError: false,
	timestamp: id,
});
const user = { role: "user", content: [{ type: "text", text: "task" }] };

test("capText leaves short text alone", () => {
	assert.equal(capText("abc", 100), "abc");
});

test("capText keeps head and tail and says how much was cut", () => {
	const text = "H".repeat(500) + "M".repeat(1000) + "T".repeat(500);
	const out = capText(text, 1000);
	assert.ok(out.startsWith("H".repeat(500)));
	assert.ok(out.endsWith("T".repeat(400)));
	assert.match(out, /1000 characters cut/);
	assert.ok(out.length < 1200);
});

test("stubBoundary moves only in whole steps so the prompt prefix stays cacheable", () => {
	assert.equal(stubBoundary(5, 6, 4), 0);
	assert.equal(stubBoundary(9, 6, 4), 0);
	assert.equal(stubBoundary(10, 6, 4), 4);
	assert.equal(stubBoundary(13, 6, 4), 4);
	assert.equal(stubBoundary(14, 6, 4), 8);
});

test("stubOldResults stubs large old results and keeps recent ones", () => {
	const big = "x".repeat(5000);
	const messages = [user, ...Array.from({ length: 10 }, (_, i) => result(i, big))];
	const out = stubOldResults(messages, { keepRecent: 6, step: 4, minChars: 1000 });
	const texts = out.slice(1).map((m: any) => m.content[0].text);
	for (const t of texts.slice(0, 4)) assert.match(t, /omitted to save context/);
	for (const t of texts.slice(4)) assert.equal(t, big);
});

test("stubOldResults keeps small old results and does not mutate input", () => {
	const messages = [user, ...Array.from({ length: 10 }, (_, i) => result(i, i === 0 ? "short" : "y".repeat(5000)))];
	const before = JSON.stringify(messages);
	const out = stubOldResults(messages, { keepRecent: 6, step: 4, minChars: 1000 });
	assert.equal((out[1] as any).content[0].text, "short");
	assert.equal(JSON.stringify(messages), before);
});

test("stubOldResults drops old images", () => {
	const img = { ...result(0, ""), content: [{ type: "image", data: "AAAA", mimeType: "image/png" }] };
	const messages = [user, img, ...Array.from({ length: 9 }, (_, i) => result(i + 1, "z".repeat(5000)))];
	const out = stubOldResults(messages, { keepRecent: 6, step: 4, minChars: 1000 });
	assert.equal((out[1] as any).content[0].type, "text");
	assert.match((out[1] as any).content[0].text, /image/);
});

import { CHECKPOINTS, MAX_NUDGES, checkpointPrompt, dueCheckpoint, lastAssistantText, settleAction } from "./lean-core.ts";

test("lastAssistantText reads the newest assistant text and ignores tool calls", () => {
	const msgs = [
		{ role: "assistant", content: [{ type: "text", text: "old" }] },
		user,
		{ role: "assistant", content: [{ type: "toolCall", name: "bash" }] },
	];
	assert.equal(lastAssistantText(msgs), "");
	assert.equal(lastAssistantText([...msgs, { role: "assistant", content: [{ type: "text", text: " done " }] }]), "done");
	assert.equal(lastAssistantText([user]), "");
});

test("settleAction nudges empty or failed replies, verifies once, then settles", () => {
	assert.equal(settleAction({ text: "", outcome: "completed", verified: false, nudges: 0 }), "nudge");
	assert.equal(settleAction({ text: "x", outcome: "error", verified: true, nudges: 0 }), "nudge");
	assert.equal(settleAction({ text: "", outcome: "completed", verified: false, nudges: MAX_NUDGES }), "settle");
	assert.equal(settleAction({ text: "x", outcome: "completed", verified: false, nudges: 0 }), "verify");
	assert.equal(settleAction({ text: "x", outcome: "completed", verified: true, nudges: 0 }), "settle");
	assert.equal(settleAction({ text: "", outcome: "aborted", verified: false, nudges: 0 }), "settle");
});

test("dueCheckpoint fires each checkpoint once and skips to the newest one passed", () => {
	assert.equal(dueCheckpoint(0.1, 0), -1);
	assert.equal(dueCheckpoint(0.4, 0), 0);
	assert.equal(dueCheckpoint(0.4, 1), -1);
	assert.equal(dueCheckpoint(0.85, 1), CHECKPOINTS.length - 1);
	assert.match(checkpointPrompt(0.6, 120), /60% .* 120 minutes/);
});
