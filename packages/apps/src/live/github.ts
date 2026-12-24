import { type Change, type Connector, type Fields, type Json, type Ref, Rejected, type RunResult, type State, type Verdict } from "@takeback/core";
import { list, text } from "../spec";
import { replaceOnce } from "../specs/files";
import { branchId, fileId, github, issueId } from "../specs/github";
import { call, compare, type Fetch } from "./http";

const MARK = /\n*<!-- takeback:([\w-]+) -->/;
const bytes = (content: string) => {
  let out = "";
  const data = new TextEncoder().encode(content);
  // Spreading a large file into one call overflows the stack.
  for (let i = 0; i < data.length; i += 8_192) out += String.fromCharCode(...data.subarray(i, i + 8_192));
  return btoa(out);
};
const decode = (content: string) => new TextDecoder().decode(Uint8Array.from(atob(content.replace(/\s/g, "")), (char) => char.charCodeAt(0)));
const at = (kind: string, id: string): Ref => ({ app: "github", kind, id });
const fields = (json: Json) => json as Fields;
const names = (labels: Json | undefined) => (Array.isArray(labels) ? labels.map((label) => (typeof label === "string" ? label : text((label as Fields).name))) : []);
const splitFile = (id: string) => {
  const found = /^([^@]+)@(.+?):(.+)$/.exec(id);
  if (!found) throw new Rejected("That file can't be found.");
  return { repo: found[1]!, branch: found[2]!, path: found[3]! };
};
const url = (path: string) => path.split("/").map(encodeURIComponent).join("/");

/** `token` can be a function, for GitHub App tokens that expire within the hour. */
export function githubLive(token: string | (() => Promise<string>), fetcher: Fetch = (input, init) => fetch(input, init)): Connector {
  const current = typeof token === "string" ? async () => token : token;
  const api = async (path: string, init: { method?: string; body?: Json; allow?: number[] } = {}) =>
    call(fetcher, `https://api.github.com${path}`, { ...init, headers: { authorization: `Bearer ${await current()}`, accept: "application/vnd.github+json", "user-agent": "takeback", "x-github-api-version": "2022-11-28" } });

  async function getFile(repo: string, branch: string, path: string): Promise<{ sha: string; content: string } | null> {
    const { status, json } = await api(`/repos/${repo}/contents/${url(path)}?ref=${encodeURIComponent(branch)}`, { allow: [404] });
    if (status === 404) return null;
    const file = fields(json);
    if (Array.isArray(json) || file.type !== "file") throw new Rejected("That path is not a file.");
    if (file.encoding !== "base64") throw new Rejected("Files over 1 MB are not supported.");
    return { sha: text(file.sha), content: decode(text(file.content)) };
  }

  async function putFile(repo: string, branch: string, path: string, content: string | null, message: string) {
    const old = await getFile(repo, branch, path);
    if (content === null) {
      if (old) await api(`/repos/${repo}/contents/${url(path)}`, { method: "DELETE", body: { message, sha: old.sha, branch } });
    } else await api(`/repos/${repo}/contents/${url(path)}`, { method: "PUT", body: { message, content: bytes(content), branch, ...(old && { sha: old.sha }) } });
  }

  async function snapshot(ref: Ref): Promise<State> {
    if (ref.kind === "repo") {
      const { status, json } = await api(`/repos/${ref.id}`, { allow: [404] });
      return status === 404 ? null : { private: fields(json).private!, default_branch: fields(json).default_branch! };
    }
    if (ref.kind === "issue") {
      const [repo, number] = ref.id.split("#");
      const { status, json } = await api(`/repos/${repo}/issues/${number}`, { allow: [404, 410] });
      if (status !== 200) return null;
      const issue = fields(json);
      return { title: issue.title!, body: text(issue.body).replace(MARK, ""), state: issue.state!, labels: names(issue.labels) };
    }
    if (ref.kind === "comment") {
      const cut = ref.id.lastIndexOf("/");
      const { status, json } = await api(`/repos/${ref.id.slice(0, cut)}/issues/comments/${ref.id.slice(cut + 1)}`, { allow: [404] });
      return status === 404 ? null : { text: text(fields(json).body).replace(MARK, "") };
    }
    if (ref.kind === "branch") {
      const [repo, ...rest] = ref.id.split("@");
      const { status, json } = await api(`/repos/${repo}/git/ref/heads/${url(rest.join("@"))}`, { allow: [404] });
      return status === 404 || Array.isArray(json) ? null : { name: rest.join("@"), sha: fields(fields(json).object!).sha! };
    }
    const { repo, branch, path } = splitFile(ref.id);
    const file = await getFile(repo, branch, path);
    return file && { path, content: file.content };
  }

  async function apply(tool: string, args: Fields, key: string): Promise<RunResult> {
    const repo = text(args.repo);
    const [branch, path] = [text(args.branch), text(args.path)];
    const signed = (body: string) => `${body}\n\n<!-- takeback:${key} -->`;
    const wrote = (ref: Ref, more: Fields = {}): RunResult => ({ refs: [ref], output: { ok: true, ...more } });
    switch (tool) {
      case "github_list_repos": {
        const { json } = await api("/user/repos?per_page=50&sort=pushed&affiliation=owner,collaborator");
        return { output: (json as Fields[]).map((item) => ({ name: item.full_name!, private: item.private!, default_branch: item.default_branch! })) };
      }
      case "github_list_issues": {
        const { json } = await api(`/repos/${repo}/issues?state=open&per_page=50`);
        const issues = (json as Fields[]).filter((issue) => !issue.pull_request);
        return { output: issues.map((issue) => ({ number: issue.number!, title: issue.title!, labels: names(issue.labels) })), untrusted: [{ source: `the issues in ${repo}`, text: issues.map((issue) => text(issue.title)).join("\n") }] };
      }
      case "github_read_issue": {
        const [issue, comments] = await Promise.all([api(`/repos/${repo}/issues/${text(args.number)}`), api(`/repos/${repo}/issues/${text(args.number)}/comments?per_page=50`)]);
        const said = (comments.json as Fields[]).map((comment) => ({ from: text(fields(comment.user ?? {}).login), text: text(comment.body) }));
        const { title, body, state, labels } = fields(issue.json);
        return { output: { title: title!, body: body ?? "", state: state!, labels: names(labels), comments: said }, untrusted: [{ source: `issue #${text(args.number)}`, text: [text(title), text(body), ...said.map((comment) => comment.text)].join("\n") }] };
      }
      case "github_create_issue": {
        const { json } = await api(`/repos/${repo}/issues`, { method: "POST", body: { title: args.title!, body: signed(text(args.body)), labels: args.labels! } });
        return wrote(at("issue", `${repo}#${text(fields(json).number)}`), { number: fields(json).number!, url: fields(json).html_url! });
      }
      case "github_update_issue": {
        const { repo: _, number, ...change } = args;
        await api(`/repos/${repo}/issues/${text(number)}`, { method: "PATCH", body: change });
        return wrote(at("issue", issueId(args)));
      }
      case "github_comment": {
        const { json } = await api(`/repos/${repo}/issues/${text(args.number)}/comments`, { method: "POST", body: { body: signed(text(args.text)) } });
        return wrote(at("comment", `${repo}/${text(fields(json).id)}`), { url: fields(json).html_url! });
      }
      case "github_list_files": {
        const { json } = await api(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
        return {
          output: (fields(json).tree as Fields[])
            .filter((entry) => entry.type === "blob")
            .map((entry) => entry.path!)
            .slice(0, 2_000),
        };
      }
      case "github_read_file": {
        const file = await getFile(repo, branch, path);
        if (!file) throw new Rejected(`There is no file called ${path}.`);
        return { output: file.content, untrusted: [{ source: `the file ${path}`, text: file.content }] };
      }
      case "github_write_file":
      case "github_edit_file":
      case "github_delete_file": {
        const old = tool === "github_edit_file" ? await getFile(repo, branch, path) : null;
        const content = tool === "github_delete_file" ? null : tool === "github_edit_file" ? replaceOnce(old && { content: old.content }, text(args.find), text(args.replace)) : text(args.content);
        await putFile(repo, branch, path, content, text(args.message));
        return wrote(at("file", fileId(args)));
      }
      case "github_create_branch": {
        const from = await snapshot(at("branch", branchId(repo, text(args.from))));
        if (!from) throw new Rejected(`There is no branch called ${text(args.from)}.`);
        await api(`/repos/${repo}/git/refs`, { method: "POST", body: { ref: `refs/heads/${branch}`, sha: from.sha! } });
        return wrote(at("branch", branchId(repo, branch)));
      }
      case "github_delete_branch":
        await api(`/repos/${repo}/git/refs/heads/${url(branch)}`, { method: "DELETE" });
        return wrote(at("branch", branchId(repo, branch)));
      default:
        throw new Rejected("GitHub can't do that here.");
    }
  }

  async function verify(tool: string, args: Fields, key: string, before: Parameters<Connector["verify"]>[3]): Promise<Verdict> {
    const repo = text(args.repo);
    const mine = (item: Fields) => MARK.exec(text(item.body))?.[1] === key;
    if (tool === "github_create_issue") {
      const { json } = await api(`/repos/${repo}/issues?state=all&sort=created&direction=desc&per_page=30`);
      const issue = (json as Fields[]).find(mine);
      return issue ? { happened: "yes", result: { refs: [at("issue", `${repo}#${text(issue.number)}`)], output: { ok: true, number: issue.number! } } } : { happened: "no" };
    }
    if (tool === "github_comment") {
      const since = new Date(Date.now() - 3_600_000).toISOString();
      const { json } = await api(`/repos/${repo}/issues/${text(args.number)}/comments?per_page=100&since=${since}`);
      const comment = (json as Fields[]).find(mine);
      return comment ? { happened: "yes", result: { refs: [at("comment", `${repo}/${text(comment.id)}`)], output: { ok: true } } } : { happened: "no" };
    }
    const now = await Promise.all(before.map(async ({ ref }) => ({ ref, state: await snapshot(ref) })));
    const { repo: _, number: __, ...change } = args;
    const wanted = tool === "github_update_issue" ? { ...change, ...(args.labels && { labels: list(args.labels) }) } : tool === "github_write_file" ? { content: args.content! } : tool.startsWith("github_delete") ? null : undefined;
    return compare(before, now, wanted as Fields | null | undefined);
  }

  async function revert({ ref, ...change }: Change): ReturnType<Connector["revert"]> {
    const to = change.to;
    if (ref.kind === "issue") {
      const [repo, number] = ref.id.split("#");
      await api(`/repos/${repo}/issues/${number}`, { method: "PATCH", body: to ?? { state: "closed", state_reason: "not_planned" } });
      return { ref, how: to ? "exact" : "compensate" };
    }
    if (ref.kind === "comment") {
      const cut = ref.id.lastIndexOf("/");
      await api(`/repos/${ref.id.slice(0, cut)}/issues/comments/${ref.id.slice(cut + 1)}`, to ? { method: "PATCH", body: { body: to.text! } } : { method: "DELETE", allow: [404] });
      return { ref, how: "compensate" };
    }
    if (ref.kind === "branch") {
      const [repo, ...rest] = ref.id.split("@");
      const name = rest.join("@");
      if (to) await api(`/repos/${repo}/git/refs`, { method: "POST", body: { ref: `refs/heads/${name}`, sha: to.sha! } });
      else await api(`/repos/${repo}/git/refs/heads/${url(name)}`, { method: "DELETE" });
      return { ref, how: "exact" };
    }
    const { repo, branch, path } = splitFile(ref.id);
    await putFile(repo, branch, path, to ? text(to.content) : null, `Takeback: ${to ? "restore" : "remove"} ${path}`);
    return { ref, how: "exact" };
  }

  return { ...github, snapshot, apply, verify, revert };
}

/** Checks a token and returns the account name. */
export async function githubWho(token: string, fetcher: Fetch = (input, init) => fetch(input, init)): Promise<string> {
  const { json } = await call(fetcher, "https://api.github.com/user", { headers: { authorization: `Bearer ${token}`, "user-agent": "takeback" } });
  return text(fields(json).login);
}
