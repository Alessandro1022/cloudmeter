"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setStatus("sending");
    const supabase = createClient();
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
    });
    if (error) {
      setError(error.message);
      setStatus("error");
    } else setStatus("sent");
  }

  return (
    <div className="mx-auto max-w-sm space-y-4 rounded-lg bg-white p-6 ring-1 ring-slate-200">
      <h1 className="text-lg font-semibold">Logga in</h1>
      {status === "sent" ? (
        <p className="text-sm text-slate-700">Kolla din e-post – vi har skickat en inloggningslänk till {email}.</p>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="namn@foretag.se"
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
          <button disabled={status === "sending"} className="w-full rounded-md bg-sky-800 px-3 py-2 text-sm text-white disabled:opacity-50">
            {status === "sending" ? "Skickar…" : "Skicka inloggningslänk"}
          </button>
          {status === "error" && <p className="text-sm text-red-700">{error}</p>}
        </form>
      )}
    </div>
  );
}
