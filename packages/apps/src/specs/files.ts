import type { AppSpec, State } from "@takeback/core";
import { Rejected } from "@takeback/core";
import { looks, missing, ref, short, text, tools, z } from "../spec";

const path = z
  .string()
  .min(1)
  .max(1_000)
  .refine((value) => !value.startsWith("/") && !value.split(/[\\/]/).includes(".."), "Use a path inside the folder, without '..'.");

/** Replaces one exact piece of text. It must appear once, or the edit is refused. */
export function replaceOnce(file: State, find: string, replace: string): string {
  const content = text(file?.content);
  const at = content.indexOf(find);
  if (at < 0) throw new Rejected("That text is not in the file.");
  if (content.indexOf(find, at + 1) >= 0) throw new Rejected("That text appears more than once. Give more of the lines around it.");
  return content.slice(0, at) + replace + content.slice(at + find.length);
}

export const files: AppSpec = {
  app: "files",
  label: "Files",
  kinds: { file: { text: ["content"] } },
  tools: tools("files", {
    list: { title: "List files", description: "Lists files in the folder.", readOnly: true, schema: z.object({ folder: z.string().optional() }) },
    read: { title: "Read a file", description: "Reads one text file.", readOnly: true, schema: z.object({ path }) },
    write: { title: "Write a file", description: "Creates a file or replaces everything in it.", schema: z.object({ path, content: z.string().max(1_000_000) }) },
    edit: { title: "Edit a file", description: "Replaces one exact piece of text. It must appear only once.", schema: z.object({ path, find: z.string().min(1), replace: z.string() }) },
    move: { title: "Move a file", description: "Moves or renames a file. Refuses to overwrite.", schema: z.object({ path, to: path }) },
    delete: { title: "Delete a file", description: "Deletes one file.", schema: z.object({ path }) },
  }),
  async describe(tool, args, read) {
    if (tool === "files_list") return looks("List your files");
    const at = text(args.path);
    if (tool === "files_read") return looks(`Read ${at}`);
    const target = ref("files", "file", at);
    const file = await read(target);
    if (!file && tool !== "files_write") throw missing(`file called ${at}`);
    const base = { level: "R1", audience: "you", recovery: "exact" } as const;
    if (tool === "files_move") {
      const to = ref("files", "file", args.to);
      if (await read(to)) throw new Rejected(`${to.id} already exists.`);
      return { ...base, summary: `Move ${short(at)} to ${short(to.id)}`, targets: [{ ref: target }, { ref: to }], places: [at, to.id] };
    }
    if (tool === "files_delete") return { ...base, summary: `Delete ${short(at)}`, targets: [{ ref: target }], places: [at] };
    const content = tool === "files_edit" ? replaceOnce(file, text(args.find), text(args.replace)) : text(args.content);
    return { ...base, summary: `${tool === "files_edit" ? "Edit" : file ? "Rewrite" : "Create"} ${short(at)}`, targets: [{ ref: target, asserts: { content } }], places: [at] };
  },
};
