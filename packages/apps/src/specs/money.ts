import type { AppSpec } from "@takeback/core";
import { Rejected } from "@takeback/core";
import { amount, looks, missing, ref, short, text, tools, z } from "../spec";

const money = { amount: z.int().positive().describe("In minor units: 1500 means 15.00"), currency: z.string().length(3).toUpperCase() };
export const moneySpec = (app: string, label: string): AppSpec => ({
  app,
  label,
  kinds: { payment: {} },
  tools: tools(app, {
    list_payments: { title: "List payments", description: "Lists payments made here.", readOnly: true, schema: z.object({}) },
    hold: { title: "Hold a payment", description: "Reserves money without taking it. It can be released at no cost.", schema: z.object({ to: z.string().min(1).max(200), ...money, note: z.string().max(500).default("") }) },
    capture: { title: "Take a held payment", description: "Takes money that was reserved earlier.", schema: z.object({ id: z.string() }) },
    release: { title: "Release a held payment", description: "Gives reserved money back.", schema: z.object({ id: z.string() }) },
    refund: { title: "Refund a payment", description: "Returns money that was taken.", schema: z.object({ id: z.string() }) },
  }),
  async describe(tool, args, read) {
    const action = tool.slice(app.length + 1);
    if (action === "list_payments") return looks("Look at your payments");
    if (action === "hold") {
      const [value, currency] = [Number(args.amount), text(args.currency)];
      return { summary: `Hold ${amount(value, currency)} for ${short(text(args.to))}`, level: "R2", audience: "outside", recovery: "compensate", caution: "The held money is released.", targets: [], money: { amount: value, currency }, outbound: { to: [text(args.to)] } };
    }
    const target = ref(app, "payment", args.id);
    const payment = await read(target);
    if (!payment) throw missing("payment with that ID");
    const total = { amount: Number(payment.amount), currency: text(payment.currency) };
    const label = `${amount(total.amount, total.currency)} for ${short(text(payment.to))}`;
    const needs = action === "refund" ? "taken" : "held";
    if (payment.status !== needs) throw new Rejected(`This payment is ${text(payment.status)}, not ${needs}.`);
    if (action === "capture") return { summary: `Take ${label}`, level: "R3", audience: "outside", recovery: "compensate", caution: "The money is refunded. Fees may not come back.", targets: [{ ref: target }], money: { ...total, counted: true }, outbound: { to: [text(payment.to)] } };
    return { summary: `${action === "refund" ? "Refund" : "Release"} ${label}`, level: "R4", audience: "outside", recovery: "none", caution: "Money that went back can't be taken again.", targets: [{ ref: target }], outbound: { to: [text(payment.to)] } };
  },
});
export const pay = moneySpec("pay", "Payments");
export const paypal = moneySpec("paypal", "PayPal (sandbox)");
