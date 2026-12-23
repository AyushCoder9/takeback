import type { AppSpec } from "@takeback/core";
import { amount, list, looks, text, tools, z } from "../spec";

/** Only a pretend app: no food service lets others place orders today. */
export const food: AppSpec = {
  app: "food",
  label: "Food",
  kinds: { order: {} },
  tools: tools("food", {
    menu: { title: "See menus", description: "Lists restaurants and dishes.", readOnly: true, schema: z.object({}) },
    order: { title: "Order food", description: "Places a food order.", schema: z.object({ from: z.string(), items: z.array(z.string()).min(1), amount: z.int().positive(), currency: z.string().length(3) }) },
  }),
  async describe(tool, args) {
    if (tool === "food_menu") return looks("Look at menus");
    const money = { amount: Number(args.amount), currency: text(args.currency) };
    return { summary: `Order ${list(args.items).join(", ")} from ${text(args.from)} for ${amount(money.amount, money.currency)}`, level: "R4", audience: "outside", recovery: "none", caution: "Once the kitchen starts, it can't be cancelled.", targets: [], money, outbound: { to: [text(args.from)] } };
  },
};
