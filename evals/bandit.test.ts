import { writeFileSync } from "node:fs";
import path from "node:path";
import { hasLearned } from "@takeback/core";
import { expect, it } from "vitest";

/**
 * Offline test from the plan: does a contextual bandit interrupt less than the simple rule
 * ("13 approvals in a row, and one refusal starts again"), at the same safety?
 *
 * Simulated people, because there is no real usage yet. Each person has 30 kinds of action. Most
 * are always approved, some nearly always, some are a coin toss and a few are always refused.
 * When something is allowed without asking and the person would have said no, they undo it.
 * That counts as a refusal, and as one unwanted action.
 */

const PEOPLE = 300;
const ACTIONS = 2_000;
const KINDS = 30;
const SURE = 0.8;
const Z = 1.645;

/** Same numbers every run. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

type Policy = { name: string; allow(kind: number, memory: Memory): boolean; learn(kind: number, yes: boolean, memory: Memory): void };
interface Memory {
  streak: number[];
  yes: number[];
  no: number[];
}

/** The rule in the product: allow once the 95% lower bound of approvals is at least 80%. */
const counting: Policy = {
  name: "Simple rule (in the product)",
  allow: (kind, memory) => hasLearned({ yes: memory.streak[kind]!, no: 0 }),
  learn(kind, yes, memory) {
    memory.streak[kind] = yes ? memory.streak[kind]! + 1 : 0;
  },
};

/** Beta-Bernoulli per kind, with a prior pooled from the person's other kinds. `bar` is how sure it must be. */
const bandit = (bar: number): Policy => ({
  name: `Contextual bandit, ${Math.round(bar * 100)}% sure`,
  allow(kind, memory) {
    const allYes = memory.yes.reduce((a, b) => a + b, 0);
    const all = allYes + memory.no.reduce((a, b) => a + b, 0);
    const pooled = all ? allYes / all : 0.5;
    const yes = memory.yes[kind]! + 2 * pooled;
    const n = memory.yes[kind]! + memory.no[kind]! + 2;
    // Wilson lower bound at 95%, on counts that include the pooled prior.
    const p = yes / n;
    const low = (p + (Z * Z) / (2 * n) - Z * Math.sqrt((p * (1 - p)) / n + (Z * Z) / (4 * n * n))) / (1 + (Z * Z) / n);
    return low >= bar;
  },
  learn(kind, yes, memory) {
    if (yes) memory.yes[kind]!++;
    else memory.no[kind]!++;
  },
});

const always: Policy = { name: "Always ask", allow: () => false, learn: () => undefined };

function simulate(policy: Policy) {
  let asked = 0;
  let unwanted = 0;
  let total = 0;
  for (let person = 0; person < PEOPLE; person++) {
    const next = random(1_000 + person);
    const approval = Array.from({ length: KINDS }, () => {
      const roll = next();
      return roll < 0.5 ? 1 : roll < 0.75 ? 0.95 : roll < 0.9 ? 0.6 : 0;
    });
    // Some kinds come up far more often than others.
    const weight = Array.from({ length: KINDS }, (_, kind) => 1 / (kind + 1));
    const sum = weight.reduce((a, b) => a + b, 0);
    const memory: Memory = { streak: Array(KINDS).fill(0), yes: Array(KINDS).fill(0), no: Array(KINDS).fill(0) };
    for (let step = 0; step < ACTIONS; step++) {
      let pick = next() * sum;
      let kind = 0;
      while (pick > weight[kind]!) pick -= weight[kind++]!;
      const yes = next() < approval[kind]!;
      total++;
      if (policy.allow(kind, memory)) {
        if (!yes) unwanted++;
      } else asked++;
      policy.learn(kind, yes, memory);
    }
  }
  return { policy: policy.name, interruptionsPer100: +((asked / total) * 100).toFixed(1), unwantedPer1000: +((unwanted / total) * 1000).toFixed(2) };
}

it("compares the simple rule with a contextual bandit, offline", () => {
  const results = [always, counting, ...[SURE, 0.85, 0.9, 0.93, 0.95, 0.97].map(bandit)].map(simulate);
  const simple = results[1]!;
  // The fair test: the bandit at its least interrupting setting that is at least as safe as the rule.
  const safeEnough = results.slice(2).filter((result) => result.unwantedPer1000 <= simple.unwantedPer1000);
  const best = safeEnough.sort((a, b) => a.interruptionsPer100 - b.interruptionsPer100)[0] ?? null;
  const replaces = !!best && best.interruptionsPer100 < simple.interruptionsPer100;
  writeFileSync(path.join(import.meta.dirname, "bandit.json"), `${JSON.stringify({ people: PEOPLE, actionsEach: ACTIONS, results, bestAtSameSafety: best, replaces }, null, 2)}\n`);
  console.table(results);
  expect(results[0]!.unwantedPer1000).toBe(0);
});
