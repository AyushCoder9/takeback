import { DemoClient } from "./demo";
import { ApiError } from "./live";

const PEOPLE = [{ id: "mum", name: "Mum" }];

/** The whole app on sample data, shown while there is no server to sign in to. */
export class PreviewClient extends DemoClient {
  override readonly mode = "preview";
  private people = PEOPLE;

  /** Something to look at: one risky email waiting, and one change that can be undone. */
  fill = () => (this.filled ??= this.work());
  private filled: Promise<void> | undefined;
  private async work() {
    this.pace = 0;
    await this.assist("Write a shopping list");
    await this.assist("Tidy my inbox");
    this.pace = 90;
  }

  /** Stands in for the server. Anything that truly needs one says so. */
  answer = async (method: string, path: string): Promise<unknown> => {
    const call = `${method} ${path}`;
    if (call === "GET /assistants") return [];
    if (call === "GET /people") return { approvers: this.people, approvesFor: [] };
    if (call === "GET /export") return { preview: true, actions: await this.list({ limit: 2_000 }), settings: this.view().settings };
    if (method === "DELETE" && path.startsWith("/people/")) {
      this.people = this.people.filter(({ id }) => path !== `/people/${id}`);
      return {};
    }
    throw new ApiError("preview", "This needs an account, and accounts aren't open yet.", 503);
  };
}
