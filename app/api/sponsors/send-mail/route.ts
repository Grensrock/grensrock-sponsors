import { NextResponse, type NextRequest } from "next/server";
import { LANGS } from "@/lib/constants";
import { MailLimitError, senderOf } from "@/lib/email/gmail";
import { MailNotConfiguredError, mailConfigured, sendMail } from "@/lib/email/send";
import { buildSponsorMail, mailValues, unknownFields, type SponsorMailDraft } from "@/lib/email/sponsor-mail";
import { validateEmail } from "@/lib/email-validate";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { Language } from "@/types";

/* ============================================================
   POST /api/sponsors/send-mail  { contactId, subject, body, language, plain }
   ============================================================
   Sends one contact person their copy of a mail the team wrote to the
   sponsors ticked in the list, with the fields filled in from their own
   rows (lib/email/sponsor-mail.ts). It goes out as whoever is signed in
   (lib/email/gmail.ts).

   One contact per request: the modal goes through them one by one, so a
   mail that fails is reported against that person, the others still go
   out, and a long list never runs into the time a request may take.

   Only the contact's id crosses the wire beside the text — the address
   and every filled-in value are read here, so this cannot be pointed at
   an arbitrary recipient.
   ============================================================ */

export const runtime = "nodejs"; // nodemailer opens a TCP connection; not available on edge

/* The same bounds as an agreement mail (app/api/deals/send-agreement). */
const MAX_SUBJECT = 300;
const MAX_BODY = 50_000;

interface Payload {
  contactId?: string;
  subject?: string;
  body?: string;
  language?: string;
  plain?: boolean;
}

export async function POST(request: NextRequest) {
  let payload: Payload;
  try {
    payload = (await request.json()) as Payload;
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const contactId = String(payload.contactId || "").trim();
  const draft: SponsorMailDraft = {
    subject: String(payload.subject || "").trim(),
    body: String(payload.body || ""),
    language: (payload.language && Object.hasOwn(LANGS, payload.language) ? payload.language : "nl") as Language,
    plain: payload.plain === true,
  };

  if (!contactId) return NextResponse.json({ error: "A contact id is required." }, { status: 400 });
  if (!draft.subject) return NextResponse.json({ error: "The email needs a subject." }, { status: 400 });
  if (!draft.body.trim()) return NextResponse.json({ error: "The email has no message." }, { status: 400 });
  if (draft.subject.length > MAX_SUBJECT || draft.body.length > MAX_BODY) {
    return NextResponse.json({ error: "That message is too long to send." }, { status: 413 });
  }
  const unknown = unknownFields(`${draft.subject}\n${draft.body}`);
  if (unknown.length > 0) {
    return NextResponse.json({ error: `Unknown field: ${unknown.join(", ")}` }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const { data: contact } = await supabase
    .from("contacts")
    .select("first_name, last_name, email, sponsor_id")
    .eq("id", contactId)
    .maybeSingle();
  if (!contact) return NextResponse.json({ error: "No such contact." }, { status: 404 });

  /* Writing to a sponsor on Grensrock's behalf follows the same rule as
     changing one (0024): its responsible, or an admin. This also turns away a
     portal session, which can read its own company's contacts. */
  const { data: allowed } = await supabase.rpc("can_manage_sponsor", { p_sponsor_id: contact.sponsor_id });
  if (!allowed) {
    return NextResponse.json(
      { error: "Only the team member responsible for this sponsor, or an admin, can email them." },
      { status: 403 },
    );
  }

  const to = validateEmail(contact.email);
  if (!to?.valid) return NextResponse.json({ error: "This contact has no usable email address." }, { status: 409 });

  const { data: profile } = await supabase
    .from("profiles")
    .select("first_name, last_name")
    .eq("id", user.id)
    .maybeSingle();
  const sender = senderOf(user, profile);
  if (!sender && !mailConfigured()) {
    return NextResponse.json(
      { error: "Sending email isn't configured on the server (GOOGLE_SMTP_USER / GOOGLE_SMTP_PASSWORD)." },
      { status: 503 },
    );
  }

  const { data: sponsor } = await supabase
    .from("sponsors")
    .select("company_name, street, house_number, postal_code, city, vat_number, responsible_id")
    .eq("id", contact.sponsor_id)
    .maybeSingle();
  if (!sponsor) return NextResponse.json({ error: "No such sponsor." }, { status: 404 });
  const { data: responsible } = sponsor.responsible_id
    ? await supabase.from("profiles").select("first_name, last_name").eq("id", sponsor.responsible_id).maybeSingle()
    : { data: null };

  const { subject, text, html } = buildSponsorMail(
    draft,
    mailValues(
      { firstName: contact.first_name, lastName: contact.last_name, email: contact.email },
      {
        companyName: sponsor.company_name,
        vatNumber: sponsor.vat_number,
        street: sponsor.street,
        houseNumber: sponsor.house_number,
        postalCode: sponsor.postal_code,
        city: sponsor.city,
      },
      [responsible?.first_name, responsible?.last_name].filter(Boolean).join(" "),
      request.nextUrl.origin,
    ),
  );
  /* Everything in it was a field this contact has nothing for. */
  if (!subject || !text) {
    return NextResponse.json({ error: "Nothing is left of the subject or the message for this contact." }, { status: 409 });
  }

  try {
    await sendMail({ to: to.formatted, subject, text, html }, sender);
  } catch (ex) {
    /* 503: the next contact's would fail as well, so the modal stops there. */
    const blocked = ex instanceof MailNotConfiguredError || ex instanceof MailLimitError;
    return NextResponse.json(
      { error: ex instanceof Error ? ex.message : "Could not send the email." },
      { status: blocked ? 503 : 502 },
    );
  }
  return NextResponse.json({ sent: true });
}
