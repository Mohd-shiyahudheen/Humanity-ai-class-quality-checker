# AI interaction history

The challenge asks for the prompts and conversations used with AI assistants, with personal information, credentials and unrelated material removed.

## What to add here

1. **Claude Code session** (research, planning, all code): run `/export` in the Claude Code session and save the file here as `claude-code-session.md`.
2. **Other AI chats** used for research or debugging (ChatGPT, Claude.ai, Gemini, Copilot…): export each and save it here with a short name, for example `chatgpt-research.md`.
3. **The models inside the app** are part of the product, not assistant history. Their prompts are in the source code: `api/src/ai/rubric.ts`, `api/src/ai/roles.ts`, `api/src/ai/vision.ts`.

## Before committing, remove

- Your name, email, phone number and any account IDs.
- API keys, access codes and tokens (search for `gsk_`, `APP_ACCESS_CODE`, `Bearer`).
- Any file name, transcript text, quote or description from a real recording.
- Conversations unrelated to this challenge.

Then run `npm run check` at the repository root. It fails if a secret pattern is found.
