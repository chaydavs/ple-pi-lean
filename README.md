# ple-pi-lean: a lean, context-efficient Pi harness for PLE

An entry for [Physical-Engineering's Last Exam](https://ple-bench.com). It wraps
the open-source [Pi](https://github.com/badlogic/pi-mono) coding agent
(`@earendil-works/pi-coding-agent`, pinned to `1.1.0`) on the Google-sponsored
`google-cloud/gemini-4-neon` model, and adds one Pi extension, `lean.ts`, that
tunes the agent for long engineering tasks.

## Why "lean"

PLE tasks run for hours and produce many tool calls, and the outputs are large:
spreadsheet dumps, solver logs, document text and drawings. A stock coding agent
keeps every one of those outputs in its context, so later turns grow slow and
expensive, and the model loses track of the instruction. `lean.ts` keeps the
context small without hiding anything the agent can't get back:

1. **An engineering system prompt.** It replaces Pi's coding-assistant preamble,
   tool list, rules and Pi-docs section with one short prompt for a licensed
   engineer:
   - list every deliverable first;
   - compute in Python with explicit units, and cite code clauses;
   - satisfy hard (safety and feasibility) constraints before optimizing the
     objective, which the PLE grader weights accordingly;
   - keep running notes in `/tmp/agent_notes.md`;
   - write deliverables in exactly the requested format.
2. **A cap on tool output.** Every tool result is capped at 24,000 characters.
   The cap keeps the head and the tail, and notes how much was cut and how to
   filter.
3. **Stubs for old results.** Large and image tool results older than the
   newest 8 are replaced by a one-line stub that points the agent to its notes
   file and says to re-run the tool if needed. Stubbing advances in batches of
   6, so the prompt prefix stays stable and cacheable between batches.
4. **A verification pass.** The first time the agent tries to stop, it is asked
   once to re-read the instruction and confirm each deliverable with a tool
   call: that it exists, opens, and holds values consistent with its
   calculations.

The pure logic lives in `lean-core.ts`, with unit tests in `lean-core.test.ts`
(`node --test lean-core.test.ts`).

## How it works

`serve.py` starts the WebSocket server (`taskbridge.run(harness.solve)`). For
each task, `harness.py`:

1. Starts a local `taskbridge.Relay` so Pi can reach the task container over HTTP.
2. Writes per-task Pi configuration files: `models.json`, `settings.json`, and
   `mcp.json`, which points to the task's MCP servers.
3. Runs this command, with the task instruction piped to stdin:

   ```
   pi --print --mode json --no-session -e task-tools.ts -e lean.ts --thinking high
   ```
4. Streams Pi's JSON events back as `log` and `usage` messages, and returns
   Pi's final answer.

`task-tools.ts` overrides Pi's `read`, `write`, `edit` and `bash` tools so they
run inside the task container through the relay.

| File | Purpose |
|---|---|
| `submission.yaml` | Model, install step (`npm ci` plus a Python venv) and serve command |
| `harness.py` | Per-task Pi configuration, subprocess management and event streaming; `LEAN` toggles `lean.ts` |
| `lean.ts` | Context-efficiency extension (prompt, output cap, stubbing, verification) |
| `lean-core.ts`, `lean-core.test.ts` | Pure helpers for `lean.ts` and their tests |
| `task-tools.ts` | Redirects Pi's file and shell tools to the task container |
| `taskbridge.py`, `serve.py` | Serve protocol, relay and entry point |

## Fair play

The harness has no task-specific logic, and it never reads graders, reference
files or its own `artifacts/`. The prompt and context policies are the same for
every task.
