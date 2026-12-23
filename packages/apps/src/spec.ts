import type { Fields, Json, Preview, Ref, ToolSpec } from "@takeback/core";
import { Rejected } from "@takeback/core";
import * as z from "zod";

// The site forbids eval, and zod tests for it unless told not to.
z.config({ jitless: true });

export interface ToolDef {
  title: string;
  description: string;
  readOnly?: boolean;
  schema: z.ZodType;
}

/** Turns `{ name: definition }` into tools an assistant can call. Names carry the app: `mail_send`. */
export function tools(app: string, defs: Record<string, ToolDef>): ToolSpec[] {
  return Object.entries(defs).map(([name, def]) => {
    const { $schema: _, ...input } = z.toJSONSchema(def.schema, { io: "input" }) as Record<string, Json>;
    return {
      name: `${app}_${name}`,
      title: def.title,
      description: def.description,
      readOnly: def.readOnly ?? false,
      input,
      parse(args) {
        const result = def.schema.safeParse(args ?? {});
        if (!result.success) {
          const issue = result.error.issues[0]!;
          throw new Rejected(`${issue.path.join(".") || "Arguments"}: ${issue.message}`);
        }
        return JSON.parse(JSON.stringify(result.data)) as Fields;
      },
    };
  });
}

export const looks = (summary: string): Preview => ({ summary, level: "R0", audience: "you", recovery: "exact", targets: [] });
export const text = (value: Json | undefined) => (typeof value === "string" ? value : value === undefined || value === null ? "" : String(value));
export const list = (value: Json | undefined) => (Array.isArray(value) ? value.map(text) : []);
export const short = (value: string, max = 60) => (value.length > max ? `${value.slice(0, max - 3)}...` : value);
export const missing = (what: string) => new Rejected(`There is no ${what}.`);
export const amount = (minor: number, currency: string) => new Intl.NumberFormat("en", { style: "currency", currency, minimumFractionDigits: minor % 100 ? 2 : 0 }).format(minor / 100);

/** Only the listed fields, and only when they were given. */
export const pick = (args: Fields, names: readonly string[]): Fields => Object.fromEntries(names.filter((name) => args[name] !== undefined).map((name) => [name, args[name]!]));
export const ref = (app: string, kind: string, id: Json | undefined): Ref => ({ app, kind, id: text(id) });
export { z };
