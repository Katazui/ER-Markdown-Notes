# Markdown Notes

Sample [Even Hub](https://www.npmjs.com/package/@evenrealities/even_hub_sdk) WebView app: **markdown notes** with **G2 glasses HUD** for browse/read and **phone WebView** for create, edit, delete, and list. Data stays on-device in **IndexedDB** (`even-notes` database).

This folder (`opensource/markdown-notes`) is a **standalone copy** you can publish as its own open-source repo or pack for Even Realities. It is maintained as a snapshot alongside the parent monorepo’s `src/notes/`; changes there are **not** auto-synced—copy or port fixes manually.

## Requirements

- Node.js 20+
- [Even App (Beta)](https://www.evenrealities.com/) on the phone for real hardware
- [@evenrealities/evenhub-cli](https://www.npmjs.com/package/@evenrealities/evenhub-cli) for dev QR and packaging (optional devDependency)

## Develop

```bash
npm install
npm run dev
```

Open `http://<your-lan-ip>:5173/` (or `http://localhost:5173/`) in the Even App WebView, or use [@evenrealities/evenhub-simulator](https://www.npmjs.com/package/@evenrealities/evenhub-simulator) for limited local testing.

Generate a QR for the dev server:

```bash
npx evenhub qr --port 5173
```

## Build and pack

```bash
npm run build
```

Output is `dist/` with `index.html` and hashed JS.

1. Copy `app.json.example` to `app.json` and set `id`, `name`, `author`, and ensure `entry` matches your hosted path (typically `index.html` at the root of what you upload).

2. Pack an `.ehpk` for submission (see CLI docs):

```bash
npx evenhub pack app.json ./dist
```

## Push to GitHub (SSH)

Create an **empty** repo on GitHub (no README/license) if you want a clean first push, or resolve conflicts if the remote already has commits.

From this directory:

```bash
chmod +x publish-github.sh
./publish-github.sh
```

That initializes git (if needed), commits tracked files (`node_modules/` and `dist/` are ignored), sets `main`, adds remote `git@github.com:Katazui/ER-Markdown-Notes-.git`, and runs `git push -u origin main`.

If `git commit` fails, set your identity once: `git config user.email "you@example.com"` and `git config user.name "Your Name"` (add `--global` if you want it for all repos).

Manual equivalent:

```bash
git init
git add -A
git commit -m "Initial commit: Markdown Notes (Even Hub)"
git branch -M main
git remote add origin git@github.com:Katazui/ER-Markdown-Notes-.git
git push -u origin main
```

## Features (summary)

- Glasses: note list, optional TOC for multi-heading notes, plain-text reader with scroll/double-tap navigation.
- Phone: full markdown editor, new/delete notes, local persistence.
- Markdown → plain text uses [unified](https://github.com/unifiedjs/unified) + [remark-gfm](https://github.com/remarkjs/remark-gfm).

## License

MIT — see [LICENSE](./LICENSE).

## Links

- [@evenrealities/even_hub_sdk](https://www.npmjs.com/package/@evenrealities/even_hub_sdk)
- [@evenrealities/evenhub-cli](https://www.npmjs.com/package/@evenrealities/evenhub-cli)
- [Even Realities](https://www.evenrealities.com/)
