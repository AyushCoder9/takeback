# Takeback for files on your computer

Lets an assistant work in one folder, and lets you take any change back. Nothing leaves your computer.

```
pnpm install && pnpm --filter @takeback/local build
claude mcp add my-files -- node "$PWD/packages/local/dist/cli.mjs" serve ~/Documents/notes
```

Then, whenever you like:

```
node packages/local/dist/cli.mjs history ~/Documents/notes
node packages/local/dist/cli.mjs undo ~/Documents/notes <id>
```

- Text files up to 1 MB. Anything it couldn't restore exactly, it refuses to touch.
- It can't leave the folder, follow links out of it, or open `.git`.
- **It protects only changes made through it.** Switch off the assistant's own file tools for that folder.
- Undo details are kept for 30 days in `~/.takeback`, readable only by you.
