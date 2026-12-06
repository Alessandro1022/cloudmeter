"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const supabase = createClient();
    const { data, error } =
      mode === "login"
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({ email, password });
    setBusy(false);
    if (error) return setError(error.message);
    if (!data.session) {
      return setError("Kontot skapades men kräver e-postbekräftelse. Stäng av \"Confirm email\" i Supabase och logga in.");
    }
    router.push("/");
    router.refresh();
  }

  return (
    <div className="mx-auto max-w-sm space-y-4 rounded-lg bg-white p-6 ring-1 ring-slate-200">
      <h1 className="text-lg font-semibold">{mode === "login" ? "Logga in" : "Skapa konto"}</h1>
      <form onSubmit={submit} className="space-y-3">
        <input
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="namn@foretag.se"
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
        />
        <input
          type="password"
          required
          minLength={6}
          autoComplete={mode === "login" ? "current-password" : "new-password"}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Lösenord (minst 6 tecken)"
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
        />
        <button disabled={busy} className="w-full rounded-md bg-sky-800 px-3 py-2 text-sm text-white disabled:opacity-50">
          {busy ? "Vänta…" : mode === "login" ? "Logga in" : "Skapa konto"}
        </button>
        {error && <p className="text-sm text-red-700">{error}</p>}
      </form>
      <button
        onClick={() => {
          setMode(mode === "login" ? "signup" : "login");
          setError("");
        }}
        className="text-sm text-sky-800"
      >
        {mode === "login" ? "Inget konto? Skapa ett" : "Har du konto? Logga in"}
      </button>
    </div>
  );
}
