# clauder

Start your Claude.ai **5-hour session window** on demand.

Claude subscriptions meter usage in 5-hour windows. A window opens with your first message and
then runs on a fixed clock, so *when* you send that first message decides when the window — and
every window after it — resets. `clauder` puts that moment under your control: it checks whether a
window is currently open and, if not, sends one short message (`hi` to Haiku by default) to open
one. If a window is already running, it says so and exits without spending anything.

```bash
$ clauder
[2026-08-01 15:42:07] [clauder] usage data live from the usage API
[2026-08-01 15:42:07] [clauder] no 5-hour window is running.
[2026-08-01 15:42:07] [clauder] sending "hi" to haiku via /Users/you/.local/bin/claude
Hello! How can I help you today?

$ clauder
[2026-08-01 15:42:19] [clauder] usage data live from the usage API
[2026-08-01 15:42:19] [clauder] 5-hour window is already running: 3% used, resets at 20:40 (in 4h 57m).
$ echo $?
10
```

Status lines go to stderr and carry a local timestamp, so a scheduled run reads cleanly in a log
file. claude's own reply goes to stdout untouched.

---

## How the window state is detected

The `/usage` panel inside Claude Code gets its numbers from `GET /api/oauth/usage`, and clauder
reads the same endpoint. **That read costs nothing** — no tokens are consumed and, importantly, it
does not open a window.

Claude.ai only reports a `five_hour` limit while a window is actually open: the `/usage` panel
renders its "Current session" row conditionally on that field, and Claude Code's statusline schema
documents it as *"Optional: 5-hour session limit (may be absent)"*. So:

> **no window is running ⟺ `five_hour` is absent, or its `resets_at` has already passed.**

Authentication reuses the OAuth token Claude Code already stored — `CLAUDE_CODE_OAUTH_TOKEN`, then
`~/.claude/.credentials.json`, then the macOS keychain. clauder only ever *reads* it; it never
refreshes or rewrites it, since that would race with a running Claude Code process.

If the live request cannot be made (no token, expired token, no network), clauder falls back to the
snapshot Claude Code caches in `~/.claude.json` under `cachedUsageUtilization` and tells you how old
it is:

```
[2026-08-01 15:42:31] [clauder] usage data from Claude Code's local cache, 4h 52m old (usage request failed with HTTP 401)
```

Treat that answer as a hint rather than a fact — a window may have opened since the cache was
written. Sending an extra `hi` into an already-open window is harmless, so clauder proceeds anyway.

---

## Requirements

- **Node.js ≥ 18** (uses the built-in `fetch`; the project has zero dependencies)
- The `claude` CLI installed and on `PATH` (or pointed to via `CLAUDE_BIN`)
- A Claude.ai subscription — API-key-only accounts have no 5-hour window to manage

---

## Installation

```bash
# From the repo root
npm install -g .
```

Or run it directly:

```bash
node src/clauder.js [options] [prompt...]
```

---

## Usage

```bash
# Open a window if none is running (sends "hi" to Haiku):
clauder

# Just report the state — never sends anything:
clauder --check

# Use your own opening message instead of "hi":
clauder "summarize TASK.md in one sentence"

# Open the window on a different model:
clauder --model sonnet

# Send even though a window is already open:
clauder --force "ping"
```

### Options

| Option              | Description |
|---------------------|-------------|
| `--check`, `--status` | Report the window state and exit. Never sends anything. |
| `--model <alias>`   | Model to send the message to. Default `haiku`. Accepts the usual aliases (`haiku`, `sonnet`, `opus`, `fable`) or a full model name. |
| `--force`           | Send even when a window is already open. |
| `-h`, `--help`      | Show usage. |

Every argument that is not one of the above is joined with spaces into the prompt. With no prompt,
clauder sends `hi`.

### Environment variables

| Variable                  | Default | Description |
|---------------------------|---------|-------------|
| `CLAUDE_BIN`              | auto-detected | Path to the `claude` binary. Otherwise clauder searches `PATH` and common install locations (`~/.claude/local`, `~/.local/bin`, `~/.npm-global/bin`, `/usr/local/bin`, `/opt/homebrew/bin`, `/usr/bin`). |
| `CLAUDER_MODEL`           | `haiku` | Default model, overridden by `--model`. |
| `CLAUDE_CODE_OAUTH_TOKEN` | — | OAuth token to use instead of the credentials file or keychain. Generate one with `claude setup-token`. |

### Exit codes

| Code | Meaning |
|------|---------|
| `0`  | Message sent — or, with `--check`, no window is running. |
| `10` | A 5-hour window is already open; nothing was sent. |
| `1`  | Error: `claude` not found, no usage data available, or no subscription limits on the account. |

---

## Scheduling

The exit codes make clauder easy to drive from cron. To make sure a window is open every weekday at
08:00 — so it resets predictably at 13:00 — and stay quiet when one already is:

```cron
0 8 * * 1-5 /usr/local/bin/clauder >> ~/.clauder.log 2>&1
```

To only warm up when nothing is running, and do something else otherwise:

```bash
if clauder --check; then
  clauder
else
  echo "window already open, leaving it alone"
fi
```

---

## Notes and caveats

- `/api/oauth/usage` is Claude Code's own internal endpoint, not a published API. It can change
  without notice, which is why every failure degrades to the local cache instead of erroring out.
- On macOS, the first keychain read may show a *"security wants to access your keychain"* dialog.
  Allow it once, or sidestep the keychain entirely with
  `export CLAUDE_CODE_OAUTH_TOKEN=$(claude setup-token)`.
- Messages are sent with `--no-session-persistence`, so warm-up pings do not clutter your
  `claude --resume` history.

---

## Running tests

```bash
npm test
```
