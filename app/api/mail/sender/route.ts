import { NextResponse } from "next/server";
import { senderOf } from "@/lib/email/gmail";
import { fromAddress } from "@/lib/email/send";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/* ============================================================
   GET /api/mail/sender  →  { from, email }
   ============================================================
   Who a mail goes out as when the signed-in team member sends it, for the
   "Van" line in the two windows a mail is written in. Only the server
   knows: it depends on what is set up there (lib/email/gmail.ts).

   `email` is their own address, or "" when the mail goes out as
   sponsors@grensrock.be instead. The sending routes work it out again for
   themselves; nothing is taken back from the browser.
   ============================================================ */

export async function GET() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const { data: profile } = await supabase
    .from("profiles")
    .select("approved, first_name, last_name")
    .eq("id", user.id)
    .maybeSingle();
  if (!profile?.approved) return NextResponse.json({ error: "Your account doesn't have access yet." }, { status: 403 });

  const sender = senderOf(user, profile);
  return NextResponse.json({
    from: sender ? [sender.name, `<${sender.email}>`].filter(Boolean).join(" ") : fromAddress(),
    email: sender?.email || "",
  });
}
