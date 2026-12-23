import type { AppSpec, Audience, Fields, Preview } from "@takeback/core";
import { Rejected } from "@takeback/core";
import { list, looks, missing, pick, ref, short, text, tools, z } from "../spec";
import { replaceOnce } from "./files";

const repo = z.string().regex(/^[\w.-]+\/[\w.-]+$/, "Use the form owner/name.");
const number = z.int().positive();
const branch = z.string().min(1).max(200);
const path = z.string().min(1).max(500);
const labels = z.array(z.string()).max(50);

export const issueId = (args: Fields) => `${text(args.repo)}#${text(args.number)}`;
export const branchId = (repoName: string, name: string) => `${repoName}@${name}`;
export const fileId = (args: Fields) => `${text(args.repo)}@${text(args.branch)}:${text(args.path)}`;

export const github: AppSpec = {
  app: "github",
  label: "GitHub",
  kinds: { issue: { sets: ["labels"], text: ["body"] }, comment: {}, file: { text: ["content"] }, branch: {}, repo: {} },
  tools: tools("github", {
    list_repos: { title: "List repositories", description: "Lists repositories you can change.", readOnly: true, schema: z.object({}) },
    list_issues: { title: "List issues", description: "Lists open issues in a repository.", readOnly: true, schema: z.object({ repo }) },
    read_issue: { title: "Read an issue", description: "Reads one issue and its comments.", readOnly: true, schema: z.object({ repo, number }) },
    create_issue: { title: "Create an issue", description: "Opens a new issue.", schema: z.object({ repo, title: z.string().min(1).max(256), body: z.string().default(""), labels: labels.default([]) }) },
    update_issue: {
      title: "Change an issue",
      description: "Changes the title, text, state or labels of an issue. Labels replace the current ones.",
      schema: z.object({ repo, number, title: z.string().min(1).max(256).optional(), body: z.string().optional(), state: z.enum(["open", "closed"]).optional(), labels: labels.optional() }),
    },
    comment: { title: "Comment on an issue", description: "Adds a comment to an issue or pull request.", schema: z.object({ repo, number, text: z.string().min(1) }) },
    list_files: { title: "List files", description: "Lists files on a branch.", readOnly: true, schema: z.object({ repo, branch }) },
    read_file: { title: "Read a file", description: "Reads one text file from a branch.", readOnly: true, schema: z.object({ repo, branch, path }) },
    write_file: { title: "Write a file", description: "Commits a new or replaced file to a branch.", schema: z.object({ repo, branch, path, content: z.string(), message: z.string().min(1) }) },
    edit_file: { title: "Edit a file", description: "Commits a change to one exact piece of text, which must appear only once.", schema: z.object({ repo, branch, path, find: z.string().min(1), replace: z.string(), message: z.string().min(1) }) },
    delete_file: { title: "Delete a file", description: "Commits the removal of a file from a branch.", schema: z.object({ repo, branch, path, message: z.string().min(1) }) },
    create_branch: { title: "Create a branch", description: "Creates a branch from another one.", schema: z.object({ repo, branch, from: branch }) },
    delete_branch: { title: "Delete a branch", description: "Deletes a branch.", schema: z.object({ repo, branch }) },
  }),
  async describe(tool, args, read): Promise<Preview> {
    const name = text(args.repo);
    const reads: Record<string, string> = {
      github_list_repos: "Look at your repositories",
      github_list_issues: `Look at issues in ${name}`,
      github_read_issue: `Read issue #${text(args.number)} in ${name}`,
      github_list_files: `List files in ${name}`,
      github_read_file: `Read ${text(args.path)} in ${name}`,
    };
    if (reads[tool]) return looks(reads[tool]);
    const home = await read(ref("github", "repo", name));
    if (!home) throw missing(`repository called ${name}`);
    const audience: Audience = home.private ? "team" : "outside";
    const places = [name];
    if (tool === "github_create_issue") return { summary: `Open issue "${short(text(args.title))}" in ${name}`, level: "R2", audience, recovery: "compensate", caution: "GitHub can't delete issues here, so it is closed instead.", targets: [], places };
    if (tool === "github_comment") return { summary: `Comment on #${text(args.number)} in ${name}: "${short(text(args.text))}"`, level: "R3", audience, recovery: "compensate", caution: "The comment is deleted, but people may have read it.", targets: [], places, outbound: { to: [name], content: text(args.text) } };
    if (tool === "github_update_issue") {
      const target = ref("github", "issue", issueId(args));
      const issue = await read(target);
      if (!issue) throw missing(`issue #${text(args.number)}`);
      const asserts = pick(args, ["title", "body", "state", "labels"]);
      const state = args.state && args.state !== issue.state ? (args.state === "closed" ? "Close" : "Reopen") : "Change";
      return { summary: `${state} #${text(args.number)} "${short(text(issue.title))}"`, level: "R1", audience: "team", recovery: "exact", targets: [{ ref: target, asserts }], places: [...places, ...list(args.labels)] };
    }
    const onBranch = text(args.branch);
    const branchRef = ref("github", "branch", branchId(name, onBranch));
    const existing = await read(branchRef);
    if (tool === "github_create_branch") {
      if (existing) throw new Rejected(`The branch ${onBranch} already exists.`);
      return { summary: `Create branch ${onBranch} in ${name}`, level: "R1", audience: "team", recovery: "exact", targets: [{ ref: branchRef }], places };
    }
    if (!existing) throw missing(`branch called ${onBranch}`);
    if (tool === "github_delete_branch") {
      if (home.default_branch === onBranch) throw new Rejected("The main branch can't be deleted.");
      return { summary: `Delete branch ${onBranch} in ${name}`, level: "R2", audience: "team", recovery: "exact", targets: [{ ref: branchRef }], places: [...places, onBranch] };
    }
    const target = ref("github", "file", fileId(args));
    const file = await read(target);
    const at = text(args.path);
    if (!file && tool !== "github_write_file") throw missing(`file called ${at}`);
    const isMain = home.default_branch === onBranch;
    const base: Omit<Preview, "summary" | "targets"> = {
      level: isMain ? "R2" : "R1",
      audience: "team",
      recovery: "exact",
      caution: "The change is put back with a new commit. History keeps both.",
      places: [...places, at, `${name}/${at}`],
    };
    if (tool === "github_delete_file") return { ...base, summary: `Delete ${at} on ${onBranch}`, targets: [{ ref: target }] };
    const content = tool === "github_edit_file" ? replaceOnce(file, text(args.find), text(args.replace)) : text(args.content);
    return { ...base, summary: `${file ? "Change" : "Add"} ${at} on ${onBranch}`, targets: [{ ref: target, asserts: { content } }] };
  },
};
