import { JWT } from "google-auth-library";
import type { User } from "@supabase/supabase-js";
import nodemailer from "nodemailer";
import type Mail from "nodemailer/lib/mailer";
import { TEAM_DOMAIN } from "@/lib/constants";
import { normalisePrivateKey } from "@/lib/integrations/drive";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/* ============================================================
   Sending as the team member who is signed in — SERVER ONLY
   ============================================================
   A mail someone writes in the app goes out from their own address: it
   sits in their Sent folder, and the answer lands in their inbox. SMTP
   (lib/email/send.ts) cannot do that, as it only sends as the one account
   it signs in to. So this goes through the Gmail API, with a service
   account the Workspace admin allowed to act for the domain's users
   (domain-wide delegation) for one thing: gmail.send. It cannot read
   anyone's mail.

   That does let it send as ANYONE at grensrock.be, and Google does not ask
   whether they agreed. Who it sends as is therefore decided here alone,
   from the address Google itself confirmed when they signed in. Not from
   their profiles row: a member can edit their own (0003_rls.sql), so its
   email proves nothing.

   Optional. Without the two variables everything keeps going out as
   sponsors@grensrock.be.
   ============================================================ */

/** Nothing can go out until someone changes the set-up. */
export class MailNotConfiguredError extends Error {}
/** Google takes no more mail from this person for now. */
export class MailLimitError extends Error {}

const SCOPE = "https://www.googleapis.com/auth/gmail.send";
/* The upload address takes the message as it is, up to 35 MB. The plain one wants
   it encoded inside JSON, which is not meant for a mail with files. */
const SEND_URL = "https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media";

export interface Sender {
  name: string;
  email: string;
}

export const personalMailConfigured = () =>
  !!(process.env.GOOGLE_MAIL_CLIENT_EMAIL && process.env.GOOGLE_MAIL_PRIVATE_KEY);

/* ---------- who it is sent as ---------- */

const fullName = (p?: { first_name?: string | null; last_name?: string | null } | null) =>
  [p?.first_name, p?.last_name].filter(Boolean).join(" ");

/**
 * The signed-in member as a sender, or null when the mail has to go out as
 * sponsors@grensrock.be: personal sending isn't set up, or they have no
 * @grensrock.be Google sign-in (a local test account, say).
 */
export function senderOf(
  user: User,
  profile?: { first_name?: string | null; last_name?: string | null } | null,
): Sender | null {
  if (!personalMailConfigured()) return null;
  const email = (user.identities || [])
    .filter((i) => i.provider === "google" && i.identity_data?.email_verified !== false)
    .map((i) => String(i.identity_data?.email || "").trim().toLowerCase())
    .find((e) => e.endsWith(`@${TEAM_DOMAIN}`));
  return email ? { name: fullName(profile), email } : null;
}

/** The same for a member who isn't the one signed in now: whoever prepared a
    held mail (0031). Null once they no longer have access. */
export async function senderById(id?: string): Promise<Sender | null> {
  if (!id || !personalMailConfigured()) return null;
  const admin = createSupabaseAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("first_name, last_name, approved")
    .eq("id", id)
    .maybeSingle();
  if (!profile?.approved) return null;
  const { data } = await admin.auth.admin.getUserById(id);
  return data.user ? senderOf(data.user, profile) : null;
}

/* ---------- handing it to Google ---------- */

/* One client per person, each keeping its own access token while it is valid. */
const clients = new Map<string, JWT>();

function clientFor(email: string): JWT {
  let client = clients.get(email);
  if (!client) {
    client = new JWT({
      email: process.env.GOOGLE_MAIL_CLIENT_EMAIL,
      key: normalisePrivateKey(process.env.GOOGLE_MAIL_PRIVATE_KEY || ""),
      scopes: [SCOPE],
      subject: email,
    });
    clients.set(email, client);
  }
  return client;
}

async function accessToken(email: string): Promise<string> {
  try {
    const { token } = await clientFor(email).getAccessToken();
    if (token) return token;
    throw new Error("no access token");
  } catch (ex) {
    const message = ex instanceof Error ? ex.message : String(ex);
    /* OpenSSL's own words name neither the variable nor the cause. */
    if (/DECODER|unsupported|asn1|PEM/i.test(message)) {
      throw new MailNotConfiguredError(
        `GOOGLE_MAIL_PRIVATE_KEY could not be read as a key (${message}). It must be the private_key value from the ` +
          "service account JSON.",
      );
    }
    /* Google answered, and said no: the set-up, or this person's account. */
    const status = Number((ex as { status?: unknown }).status);
    if (status >= 400 && status < 500) {
      throw new MailNotConfiguredError(
        `Google doesn't let the app send as ${email} (${message}). A Workspace super admin can check this under ` +
          "domain-wide delegation in the Admin console.",
      );
    }
    throw new Error(`Could not sign in to Google to send as ${email}: ${message}`);
  }
}

/** Sends a composed message as `sender`. Throws when Google did not take it. */
export async function sendAsMember(sender: Sender, mail: Mail.Options) {
  const token = await accessToken(sender.email);

  /* The API wants the finished message; nodemailer writes it without sending. */
  const composer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "windows" });
  const { message } = await composer.sendMail({ ...mail, from: { name: sender.name, address: sender.email } });

  const res = await fetch(SEND_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "message/rfc822" },
    body: new Uint8Array(message as Buffer),
  });
  if (res.ok) return;

  const body = (await res.json().catch(() => null)) as {
    error?: { message?: string; errors?: { reason?: string }[] };
  } | null;
  const reason = body?.error?.errors?.[0]?.reason || "";
  const said = body?.error?.message?.replace(/\.$/, "") || `status ${res.status}`;
  /* Google uses both statuses for its limits. */
  if (res.status === 429 || (res.status === 403 && /limit|quota/i.test(reason))) {
    throw new MailLimitError(`Google takes no more mail from ${sender.email} for now (${said}). Try again in a minute.`);
  }
  if (res.status === 401 || res.status === 403) {
    throw new MailNotConfiguredError(`Google refused to send as ${sender.email} (${said}).`);
  }
  throw new Error(said);
}
