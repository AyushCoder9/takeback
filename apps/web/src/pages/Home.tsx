import { ArrowRight, List } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { HeroFabric } from "../fabric/Hero";
import quality from "../quality.json";
import { StitchMark } from "../ui/kit";

const Demo = lazy(() => import("../demo/Demo").then((module) => ({ default: module.Demo })));

export const Logo = () => (
  <span className="flex items-center gap-2 font-display text-xl font-extrabold tracking-tight">
    <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden fill="none" strokeLinecap="round">
      <path d="M7 7c1 9 5 14 9 18 4-4 8-9 9-18" stroke="#e2557b" strokeWidth="7" />
    </svg>
    Takeback
  </span>
);

export function TopBar() {
  const links = [
    ["/demo", "Demo"],
    ["/quality", "Quality"],
    ["/help", "Help"],
  ] as const;
  return (
    <header className="relative z-20 mx-auto flex w-full max-w-7xl items-center gap-2 px-5 py-4 text-white md:px-10">
      <Link to="/" className="mr-auto rounded-lg">
        <Logo />
      </Link>
      <nav aria-label="Site" className="hidden items-center gap-1 rounded-2xl bg-spruce px-2 py-1 sm:flex">
        {links.map(([to, label]) => (
          <Link key={to} to={to} className="rounded-xl px-3 py-2 font-semibold text-[#cfe0dc] hover:text-white">
            {label}
          </Link>
        ))}
      </nav>
      <Link to="/app/$" params={{ _splat: "" }} className="press rounded-xl bg-frost px-4 py-2.5 font-semibold text-spruce hover:bg-white">
        Open<span className="max-sm:sr-only"> Takeback</span>
      </Link>
      <details className="relative sm:hidden">
        <summary aria-label="Menu" className="grid size-11 list-none place-items-center rounded-xl">
          <List size={24} weight="bold" />
        </summary>
        <div className="absolute right-0 grid w-44 rounded-2xl bg-sheet p-2 text-ink shadow-xl">
          {links.map(([to, label]) => (
            <Link key={to} to={to} className="rounded-xl px-3 py-3 font-semibold hover:bg-sunk">
              {label}
            </Link>
          ))}
        </div>
      </details>
    </header>
  );
}

/** Loads its content only when it is about to be seen. */
function WhenNear({ children, height }: { children: React.ReactNode; height: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const watch = new IntersectionObserver(([entry]) => entry?.isIntersecting && setNear(true), { rootMargin: "600px" });
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  return (
    <div ref={box} style={near ? undefined : { minHeight: height }}>
      {near && children}
    </div>
  );
}

const APPS: [string, string, string][] = [
  ["GitHub", "Real", "Files come back with a new commit. Labels, titles and branches come back exactly. A new issue is closed, not deleted."],
  ["Slack", "Real", "Messages can be deleted, but people may already have read them. So they wait first."],
  ["PayPal", "Sandbox", "Held money is released. Taken money is refunded. No real money can move."],
  ["Calendar, mail, files, food", "Practice", "Pretend apps you can break. A real Google connection is not available yet."],
];
const STEPS = [
  { status: "done", app: "calendar", title: "Safe things go straight through", text: "If it can be put back exactly and nobody else will notice, it just happens." },
  { status: "held", app: "chat", title: "Anything others will see waits", text: "Emails, posts and invitations sit on a short timer. Stop one, and it never leaves." },
  { status: "blocked", app: "pay", title: "Your limits always win", text: "Budgets, protected folders and people you never want contacted. No clever wording gets past them." },
  { status: "undone", app: "files", title: "The rest can be taken back", text: "One thing at a time, any time in the next 30 days. Then it checks the app to make sure." },
] as const;

export function Home() {
  const undo = quality.results.find((result) => result.id === "undo-matches")!;
  return (
    <div className="bg-spruce text-white">
      <div className="relative overflow-hidden">
        <div className="absolute inset-y-0 right-0 hidden w-[56%] md:block" />
        <div className="relative z-10">
          <TopBar />
        </div>
        <section className="mx-auto grid max-w-[100rem] md:min-h-[calc(100svh-5rem)] md:grid-cols-[minmax(0,44fr)_minmax(0,56fr)]">
          <div className="flex flex-col justify-center gap-6 px-5 pt-6 pb-10 md:py-16 md:pr-14 md:pl-[max(2.5rem,calc((100vw-80rem)/2+2.5rem))]">
            <h1 className="text-[clamp(2.75rem,5.4vw,5rem)] leading-[0.98] font-extrabold tracking-[-0.035em]">Take back one thing. Keep everything else.</h1>
            <p className="max-w-[32rem] text-xl text-[#d5e4e1]">Your AI works in your calendar, files and messages. Takeback shows what it is about to do, stops what it shouldn't, and undoes what it did.</p>
            <div className="flex flex-wrap gap-3">
              <a href="#try" className="press inline-flex min-h-13 items-center gap-2 rounded-xl bg-frost px-6 text-lg font-semibold text-spruce hover:bg-white">
                Try it now
                <ArrowRight size={20} weight="bold" />
              </a>
              <Link to="/app/$" params={{ _splat: "" }} className="press inline-flex min-h-13 items-center rounded-xl border-2 border-[#4f827a] px-6 text-lg font-semibold hover:border-frost">
                Open Takeback
              </Link>
            </div>
            <p className="text-[#cfe0dc]">Free. No sign-up needed to look around.</p>
          </div>
          <div className="relative min-h-[31rem] md:-mt-20">
            <HeroFabric />
          </div>
        </section>
      </div>

      <section id="try" className="scroll-mt-4 bg-spruce-deep px-4 py-16 md:px-8 md:py-24">
        <div className="mx-auto max-w-[90rem]">
          <h2 className="max-w-3xl text-4xl font-extrabold md:text-5xl">Let an AI loose on a pretend life</h2>
          <p className="mt-3 mb-8 max-w-2xl text-lg text-[#d5e4e1]">This is the real product with pretend apps. Break things, then put them back.</p>
          <WhenNear height="54rem">
            <Suspense fallback={<p className="py-20 text-[#cfe0dc]">Loading the demo...</p>}>
              <Demo />
            </Suspense>
          </WhenNear>
        </div>
      </section>

      <div className="bg-ground text-ink">
        <section className="mx-auto max-w-6xl px-5 py-20 md:px-10 md:py-28">
          <h2 className="max-w-2xl text-4xl font-extrabold md:text-5xl">It only interrupts when it matters</h2>
          <ol className="mt-12 grid gap-y-10 md:grid-cols-2 md:gap-x-16">
            {STEPS.map((step) => (
              <li key={step.title} className="grid grid-cols-[4rem_1fr] gap-4">
                <StitchMark status={step.status} app={step.app} size={60} />
                <div>
                  <h3 className="text-2xl font-bold">{step.title}</h3>
                  <p className="mt-1 max-w-md text-lg text-soft">{step.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="mx-auto grid max-w-6xl gap-10 px-5 pb-20 md:grid-cols-[2fr_3fr] md:gap-16 md:px-10 md:pb-28">
          <div>
            <h2 className="text-4xl font-extrabold">What "undo" means depends on the app</h2>
            <p className="mt-4 text-lg text-soft">Some things come back exactly. Some come back as a copy. A sent email never comes back, so we say so before it goes.</p>
          </div>
          <dl className="divide-y-2 divide-line border-y-2 border-line">
            {APPS.map(([name, state, text]) => (
              <div key={name} className="grid gap-x-6 gap-y-1 py-5 sm:grid-cols-[11rem_1fr]">
                <dt className="text-xl font-bold">
                  {name}
                  <span className="block text-base font-normal text-soft">{state}</span>
                </dt>
                <dd className="text-lg">{text}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="bg-[#cfe4f3] text-[#12222c]">
          <div className="mx-auto grid max-w-6xl items-center gap-8 px-5 py-16 md:grid-cols-2 md:px-10 md:py-24">
            <h2 className="text-4xl font-extrabold md:text-5xl">Checked against {undo.cases.toLocaleString("en")} made-up histories</h2>
            <div className="text-lg">
              <p>For each one, we take an action back, then replay the whole story as if it had never happened. The two must match exactly, with every edit you made still in place.</p>
              <p className="mt-4">
                {undo.passed === undo.cases ? "All of them did." : `${undo.passed.toLocaleString("en")} did.`}{" "}
                <Link to="/quality" className="font-semibold underline">
                  See every result, including what doesn't work
                </Link>
              </p>
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-5 py-20 md:px-10 md:py-28">
          <h2 className="max-w-3xl text-4xl font-extrabold md:text-5xl">It protects what passes through it, and nothing else</h2>
          <p className="mt-4 max-w-2xl text-lg text-soft">If your assistant also has its own direct connection to the same app, it can go around Takeback. Setup shows you how to check for that and switch it off.</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link to="/app/$" params={{ _splat: "" }} className="press inline-flex min-h-13 items-center gap-2 rounded-xl bg-act px-6 text-lg font-semibold text-on-act">
              Open Takeback
              <ArrowRight size={20} weight="bold" />
            </Link>
            <Link to="/help" className="press inline-flex min-h-13 items-center rounded-xl border-2 border-line px-6 text-lg font-semibold hover:border-soft">
              Connect Claude
            </Link>
          </div>
        </section>
      </div>
      <Footer />
    </div>
  );
}

export const Footer = () => (
  <footer className="bg-spruce text-white">
    <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-5 py-10 md:px-10">
      <span className="mr-auto">
        <Logo />
      </span>
      {(
        [
          ["/demo", "Demo"],
          ["/help", "Help"],
          ["/quality", "Quality"],
          ["/status", "Status"],
          ["/changes", "Changes"],
          ["/privacy", "Privacy"],
          ["/terms", "Terms"],
        ] as const
      ).map(([to, label]) => (
        <Link key={to} to={to} className="py-2 text-[#cfe0dc] hover:text-white">
          {label}
        </Link>
      ))}
    </div>
  </footer>
);
