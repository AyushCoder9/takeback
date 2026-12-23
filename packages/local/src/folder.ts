import { constants, promises as fs, type Stats } from "node:fs";
import path from "node:path";
import { files, replaceOnce, text } from "@takeback/apps";
import { type Connector, type Ref, Rejected, type State } from "@takeback/core";

const BIGGEST = 1_000_000;
const SKIP = new Set(["node_modules", ".git", ".takeback"]);
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR";

/** Files in one folder on this computer. Nothing outside it can be read or changed. */
export async function folder(given: string): Promise<Connector> {
  const root = await fs.realpath(given);

  /** Follows links before checking, so a link can't lead out of the folder. */
  async function inside(name: string): Promise<string> {
    const wanted = path.resolve(root, name);
    let real = wanted;
    for (;;) {
      try {
        real = path.join(await fs.realpath(real), path.relative(real, wanted));
        break;
      } catch (error) {
        if (!missing(error)) throw error;
        // A link to a file that doesn't exist yet would be created wherever it points.
        if (
          await fs.lstat(real).then(
            (stat) => stat.isSymbolicLink(),
            () => false,
          )
        )
          throw new Rejected("That path is a broken link.");
        real = path.dirname(real);
      }
    }
    if (real !== root && !real.startsWith(root + path.sep)) throw new Rejected("That path is outside the folder.");
    if (
      path
        .relative(root, real)
        .split(path.sep)
        .some((part) => part === ".git" || part === ".takeback")
    )
      throw new Rejected("That folder is off limits.");
    return real;
  }

  async function read(name: string): Promise<{ content: string; mode: number } | null> {
    const file = await inside(name);
    let stat: Stats;
    try {
      stat = await fs.stat(file);
    } catch (error) {
      if (missing(error)) return null;
      throw error;
    }
    if (!stat.isFile()) throw new Rejected(`${name} is not a file.`);
    if (stat.size > BIGGEST) throw new Rejected(`${name} is over 1 MB, which is too big to undo safely.`);
    const bytes = await fs.readFile(file);
    const content = bytes.toString("utf8");
    if (!Buffer.from(content, "utf8").equals(bytes)) throw new Rejected(`${name} is not a text file.`);
    return { content, mode: stat.mode & 0o777 };
  }

  /** Writes beside the file, then swaps it in, so a crash never leaves half a file. */
  async function write(name: string, content: string, mode?: number) {
    const file = await inside(name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const draft = `${file}.takeback-${process.pid}`;
    try {
      await fs.writeFile(draft, content, { flag: constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, mode: mode ?? 0o644 });
      if (mode !== undefined) await fs.chmod(draft, mode);
      await fs.rename(draft, file);
    } catch (error) {
      await fs.rm(draft, { force: true });
      throw error;
    }
  }

  const snapshot = async ({ id }: Ref): Promise<State> => {
    const file = await read(id);
    return file && { path: id, content: file.content, mode: file.mode };
  };
  const at = (id: string): Ref => ({ app: "files", kind: "file", id });

  return {
    ...files,
    snapshot,
    async apply(tool, args) {
      const name = text(args.path);
      if (tool === "files_list") {
        const found: string[] = [];
        const walk = async (dir: string) => {
          for (const entry of await fs.readdir(path.join(root, dir), { withFileTypes: true })) {
            if (SKIP.has(entry.name) || found.length >= 2_000) continue;
            const child = path.join(dir, entry.name);
            if (entry.isDirectory()) await walk(child);
            else if (entry.isFile()) found.push(child);
          }
        };
        await walk(path.relative(root, await inside(text(args.folder) || ".")));
        return { output: found.sort() };
      }
      const file = await read(name);
      if (tool === "files_write") {
        await write(name, text(args.content), file?.mode);
        return { refs: [at(name)], output: { ok: true } };
      }
      if (!file) throw new Rejected(`There is no file called ${name}.`);
      if (tool === "files_read") return { output: file.content, untrusted: [{ source: `the file ${name}`, text: file.content }] };
      if (tool === "files_edit") await write(name, replaceOnce({ content: file.content }, text(args.find), text(args.replace)), file.mode);
      if (tool === "files_delete") await fs.rm(await inside(name));
      if (tool === "files_move") {
        const to = text(args.to);
        const target = await inside(to);
        await fs.mkdir(path.dirname(target), { recursive: true });
        // Linking fails if something is already there. Renaming would silently replace it.
        await fs.link(await inside(name), target).catch((error: NodeJS.ErrnoException) => {
          throw error.code === "EEXIST" ? new Rejected(`${to} already exists.`) : error;
        });
        await fs.rm(await inside(name));
        return { refs: [at(name), at(to)], output: { ok: true } };
      }
      return { refs: [at(name)], output: { ok: true } };
    },
    async verify(tool, args, _key, before) {
      const now = await Promise.all(before.map(({ ref }) => snapshot(ref)));
      const same = before.every(({ state }, i) => text(state?.content) === text(now[i]?.content) && !state === !now[i]);
      if (same && !(tool === "files_write" && now[0]?.content === args.content)) return { happened: "no" };
      return { happened: "yes", result: { refs: before.map(({ ref }) => ref), output: { ok: true } } };
    },
    async revert({ ref, to }) {
      if (to) await write(ref.id, text(to.content), typeof to.mode === "number" ? to.mode : undefined);
      else await fs.rm(await inside(ref.id));
      return { ref, how: "exact" };
    },
  };
}
