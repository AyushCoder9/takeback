import { type Connector, type Fields, type Json, type Ref, Rejected, type RunResult, type State } from "@takeback/core";
import { text } from "../spec";
import { paypal } from "../specs/money";
import { type Fetch, call } from "./http";

/** Fixed on purpose: this connector can never reach real money. */
const HOST = "https://api-m.sandbox.paypal.com";
/** PayPal's published sandbox card. It only works in the sandbox. */
const TEST_CARD = { number: "4032039317984658", expiry: "2030-12", security_code: "111", name: "Sandbox Buyer" };
const NO_DECIMALS = ["JPY", "HUF", "TWD"];
const toValue = (minor: number, currency: string) => (NO_DECIMALS.includes(currency) ? String(Math.round(minor / 100)) : (minor / 100).toFixed(2));

export function paypalSandbox(clientId: string, secret: string, fetcher: Fetch = (input, init) => fetch(input, init)): Connector {
  let session: { token: string; until: number } | null = null;
  async function token(): Promise<string> {
    if (session && session.until > Date.now()) return session.token;
    const response = await fetcher(`${HOST}/v1/oauth2/token`, { method: "POST", body: "grant_type=client_credentials", headers: { authorization: `Basic ${btoa(`${clientId}:${secret}`)}`, "content-type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(20_000) });
    if (response.status === 401) throw new Rejected("PayPal did not accept those sandbox keys.");
    if (!response.ok) throw new Error("PayPal could not be reached.");
    const json = (await response.json()) as Fields;
    session = { token: text(json.access_token), until: Date.now() + (Number(json.expires_in) - 60) * 1_000 };
    return session.token;
  }
  // PayPal returns the first answer again when it sees the same request ID, so repeats are harmless.
  const api = async (path: string, init: { method?: string; body?: Json; key?: string; allow?: number[] } = {}) =>
    (await call(fetcher, `${HOST}${path}`, { ...init, headers: { authorization: `Bearer ${await token()}`, "content-type": "application/json", prefer: "return=representation", ...(init.key && { "paypal-request-id": init.key }) } })).json as Fields;

  const at = (id: Json | undefined): Ref => ({ app: "paypal", kind: "payment", id: text(id) });
  async function read(id: string) {
    const order = await api(`/v2/checkout/orders/${encodeURIComponent(id)}`, { allow: [404] });
    const unit = (order.purchase_units as Fields[] | undefined)?.[0];
    if (!unit) return null;
    const payments = (unit.payments ?? {}) as Record<string, Fields[] | undefined>;
    const [hold, capture] = [payments.authorizations?.[0], payments.captures?.[0]];
    const refunded = !!payments.refunds?.length || capture?.status === "REFUNDED";
    const status = refunded ? "refunded" : capture ? "taken" : hold?.status === "VOIDED" ? "released" : "held";
    const { value, currency_code } = unit.amount as Fields;
    return { hold: text(hold?.id), capture: text(capture?.id), state: { status, to: text(unit.description), amount: Math.round(Number(value) * 100), currency: text(currency_code) } satisfies State };
  }
  const need = async (id: string) => {
    const found = await read(id);
    if (!found) throw new Rejected("There is no payment with that ID.");
    return found;
  };
  async function move(id: string, action: "capture" | "release" | "refund", key: string) {
    const payment = await need(id);
    if (action === "capture") await api(`/v2/payments/authorizations/${payment.hold}/capture`, { method: "POST", body: { final_capture: true }, key });
    else if (action === "release") await api(`/v2/payments/authorizations/${payment.hold}/void`, { method: "POST", body: {}, key });
    else await api(`/v2/payments/captures/${payment.capture}/refund`, { method: "POST", body: {}, key });
  }

  const connector: Connector = {
    ...paypal,
    snapshot: async (ref) => (await read(ref.id))?.state ?? null,
    async apply(tool, args, key): Promise<RunResult> {
      if (tool === "paypal_list_payments") return { output: "PayPal has no list of payments. Use the payment ID from when it was held." };
      if (tool === "paypal_hold") {
        const currency = text(args.currency);
        const order = await api("/v2/checkout/orders", { method: "POST", key, body: { intent: "AUTHORIZE", purchase_units: [{ description: text(args.to).slice(0, 127), custom_id: key, amount: { currency_code: currency, value: toValue(Number(args.amount), currency) } }], payment_source: { card: TEST_CARD } } });
        if (order.status !== "COMPLETED") await api(`/v2/checkout/orders/${text(order.id)}/authorize`, { method: "POST", body: {}, key: `${key}-authorize` });
        return { refs: [at(order.id)], output: { ok: true, id: order.id! } };
      }
      await move(text(args.id), tool.slice("paypal_".length) as "capture", key);
      return { refs: [at(args.id)], output: { ok: true } };
    },
    async verify(tool, args, key, before) {
      // Asking again with the same request ID returns the original payment instead of making another.
      if (tool === "paypal_hold") return { happened: "yes", result: await connector.apply(tool, args, key) };
      const now = await connector.snapshot(before[0]!.ref);
      return now?.status === before[0]!.state?.status ? { happened: "no" } : { happened: "yes", result: { refs: [before[0]!.ref], output: { ok: true } } };
    },
    async revert({ ref }, key) {
      const { state } = await need(ref.id);
      if (state.status === "held") await move(ref.id, "release", key);
      if (state.status === "taken") await move(ref.id, "refund", key);
      return { ref, how: "compensate" };
    },
  };
  return connector;
}

export async function paypalWho(clientId: string, secret: string, fetcher: Fetch = (input, init) => fetch(input, init)): Promise<string> {
  const response = await fetcher(`${HOST}/v1/oauth2/token`, { method: "POST", body: "grant_type=client_credentials", headers: { authorization: `Basic ${btoa(`${clientId}:${secret}`)}`, "content-type": "application/x-www-form-urlencoded" } });
  if (!response.ok) throw new Rejected("PayPal did not accept those sandbox keys.");
  return "Sandbox";
}
