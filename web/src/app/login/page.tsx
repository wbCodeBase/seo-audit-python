import type { Metadata } from "next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

const POINTS = [
  { title: "See what ChatGPT and Claude say", text: "Daily answers to your buyers' questions, with every brand and source." },
  { title: "Know who AI recommends", text: "Your share of voice against each competitor, per engine." },
  { title: "Get a clear to-do list", text: "The sites to get featured on and the pages to write, ranked by impact." },
];

export default async function LoginPage(props: PageProps<"/login">) {
  const sp = await props.searchParams;
  const next = typeof sp.next === "string" ? sp.next : "/";

  return (
    <main className="grid flex-1 lg:grid-cols-2">
      <section className="relative hidden overflow-hidden bg-linear-to-br from-accent to-series-3 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -right-24 -top-24 size-96 rounded-full bg-white/10 blur-2xl" aria-hidden />
        <div className="absolute -bottom-32 -left-16 size-96 rounded-full bg-black/10 blur-2xl" aria-hidden />
        <div className="relative flex items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-lg bg-white/20 text-sm font-bold backdrop-blur">AI</span>
          <span className="text-lg font-semibold">AI Visibility</span>
        </div>
        <div className="relative max-w-md space-y-8">
          <h2 className="text-3xl font-semibold leading-tight tracking-tight">Be the brand AI recommends.</h2>
          <ul className="space-y-5">
            {POINTS.map((p) => (
              <li key={p.title} className="flex gap-3">
                <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-white/20 text-xs">✓</span>
                <span>
                  <span className="block font-medium">{p.title}</span>
                  <span className="block text-sm text-white/80">{p.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-white/70">Tracking ChatGPT and Claude</p>
      </section>

      <section className="flex items-center justify-center px-4 py-16">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-2.5 lg:hidden">
            <span className="grid size-9 place-items-center rounded-lg bg-linear-to-br from-accent to-series-3 text-sm font-bold text-white">AI</span>
            <span className="text-lg font-semibold">AI Visibility</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">Welcome back</h1>
          <p className="mb-8 mt-1.5 text-sm text-ink-2">Sign in to see how AI apps talk about your brand.</p>
          <LoginForm next={next} />
          <p className="mt-8 text-xs text-muted">Accounts are created by your account manager.</p>
        </div>
      </section>
    </main>
  );
}
