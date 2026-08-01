# clauder

A thin wrapper around the [Claude Code](https://docs.anthropic.com/en/docs/claude-code) CLI (`claude`) that automatically handles **usage and rate limits** by detecting limit messages in the output and sending a continuation message so the autonomous session keeps going without manual intervention.

---

## How it works

1. `clauder` spawns the `claude` binary and forwards all your CLI arguments to it.
2. It monitors every line of stdout/stderr for known limit patterns (usage limit, rate limit, overloaded, context window full, etc.).
3. When a limit is detected it waits for a configurable delay and then writes a continuation message (default: `continue`) to Claude Code's stdin.
4. The session resumes automatically — no manual interaction needed.

---

## Requirements

- **Node.js ≥ 18**
- The `claude` CLI installed and available in `PATH` (or pointed to via `CLAUDE_BIN`).

---

## Installation

```bash
# From the repo root
npm install -g .
```

Or run directly without installing:

```bash
node src/clauder.js [claude arguments]
```

---

## Usage

```bash
# Run just like you would run claude:
clauder

# Pass any claude arguments:
clauder --model claude-opus-4-5 "implement the feature described in TASK.md"

# Non-interactive / headless:
clauder -p "refactor src/utils.js and add tests"
```

---

## Configuration

| Environment variable    | Default      | Description |
|-------------------------|--------------|-------------|
| `CLAUDE_BIN`            | `claude`     | Path to the `claude` binary. |
| `CLAUDER_CONTINUATION`  | `continue`   | Message written to stdin when a limit is detected. |
| `CLAUDER_EXTRA_WAIT_MS` | `0`          | Extra milliseconds to add on top of the per-limit default wait. |

### Example

```bash
# Use a custom binary location, wait an extra 30 s, and send a custom message:
CLAUDE_BIN=/usr/local/bin/claude \
CLAUDER_EXTRA_WAIT_MS=30000 \
CLAUDER_CONTINUATION="please continue" \
clauder -p "migrate the database schema"
```

---

## Detected limit patterns

| Type      | Example message                          | Default wait |
|-----------|------------------------------------------|--------------|
| `usage`   | `Claude AI usage limit reached`          | 5 s          |
| `rate`    | `rate limit exceeded` / `Too many requests` | 60 s      |
| `overload`| `server is overloaded`                   | 30 s         |
| `context` | `context window limit exceeded`          | 2 s          |

---

## Running tests

```bash
npm test
```
