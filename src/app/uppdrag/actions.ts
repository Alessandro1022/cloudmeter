"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

const ALLOWED = new Set(["approved", "rejected", "flown", "cancelled"]);

export async function decide(formData: FormData) {
  const id = String(formData.get("id"));
  const status = String(formData.get("status"));
  if (!ALLOWED.has(status)) throw new Error("Ogiltig status");
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) throw new Error("Inte inloggad");
  const { error } = await supabase
    .from("missions")
    .update({ status, decided_by: data.user.id, decided_at: new Date().toISOString() })
    .eq("id", id)
    .eq("randomized_control", false);
  if (error) throw new Error(error.message);
  revalidatePath("/uppdrag");
}
