# Contributing

## Setup

```bash
git clone <repo>
cd <repo>
npm test
```

## Trying changes

<How to load the file into the target runtime.>

## Before opening a PR

- `npm test` passes.
- No new network destinations without documenting them in the README privacy table.
- No credentials, tokens or personal data in logs or storage.
- Keep the runtime single-file — no imports, no bundler.
- If behaviour changes, update README tables, CHANGELOG and `version.json`.

## Style

- Two spaces, double quotes, semicolons.
- Comments in English, one line where possible.
- Pure helpers above the code that uses them; no dead code.
