import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { isConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "CloudMeter",
  description: "Moln, vind, regn och seedbarhet över Afrikas horn",
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  let email: string | null = null;
  if (isConfigured) {
    const supabase = await createClient();
    const { data } = await supabase.auth.getUser();
    email = data.user?.email ?? null;
  }
  return (
    <html lang="sv">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        <header className="border-b border-slate-200 bg-white">
          <nav className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 text-sm">
            <Link href="/" className="text-base font-semibold text-sky-900">☁ CloudMeter</Link>
            <Link href="/" className="text-slate-600 hover:text-slate-900">Karta</Link>
            <Link href="/utvardering" className="text-slate-600 hover:text-slate-900">Utvärdering</Link>
            <Link href="/uppdrag" className="text-slate-600 hover:text-slate-900">Uppdrag</Link>
            <span className="ml-auto text-slate-500">
              {email ? email : <Link href="/login" className="text-sky-800">Logga in</Link>}
            </span>
          </nav>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-5">
          {isConfigured ? children : <SetupNotice />}
        </main>
      </body>
    </html>
  );
}

function SetupNotice() {
  return (
    <div className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200">
      Supabase är inte kopplat ännu. Lägg till <code>NEXT_PUBLIC_SUPABASE_URL</code> och{" "}
      <code>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code> i Vercel (se README).
    </div>
  );
}
