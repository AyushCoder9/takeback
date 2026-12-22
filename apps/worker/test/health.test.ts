import { describe, expect, it } from "vitest";
import worker from "../src/index";

const get = (path: string) => worker.fetch(new Request(`https://takeback.test${path}`));

describe("api", () => {
  it("reports health", async () => {
    const res = get("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, service: "takeback" });
  });

  it("returns a plain error for unknown routes", () => {
    expect(get("/api/nope").status).toBe(404);
  });
});
