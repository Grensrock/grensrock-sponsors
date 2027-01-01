import { formatAddress } from "@/lib/address";
import { renderEmailHtml, renderPlainEmailHtml } from "@/lib/email/layout";
import { shieldMarks, stripMarks, unshieldMarks } from "@/lib/email/marks";
import type { Contact, Language, Sponsor } from "@/types";

/* ============================================================
   A mail the team writes to several sponsors at once
   ============================================================
   One text, sent to each contact person on their own, with fields such
   as {FIRSTNAME} filled in per person. The modal's preview
   (components/modals/SponsorMailModal.tsx) and the route that sends
   (app/api/sponsors/send-mail) both build the mail here, so what the
   preview shows for a contact is what that contact gets.
   ============================================================ */

/** What can be filled in, in the order the modal offers it. */
export const MAIL_FIELDS = [
  "FIRSTNAME",
  "LASTNAME",
  "EMAIL",
  "COMPANY",
  "ADDRESS",
  "VATNUMBER",
  "RESPONSIBLE",
  "PORTAL",
] as const;
export type MailField = (typeof MAIL_FIELDS)[number];
export type MailValues = Record<MailField, string>;

export interface SponsorMailDraft {
  subject: string;
  body: string;
  /** The language it is written in, for the words the layout adds around it. */
  language: Language;
  /** Without the Grensrock design, so it reads as a mail someone typed themselves. */
  plain: boolean;
}

/** What the message starts from, so a personal greeting is there from the start. */
export const MAIL_STARTER: Record<Language, string> = {
  nl: "Beste {FIRSTNAME},\n\n\n\nGrensrock",
  fr: "Cher/Chère {FIRSTNAME},\n\n\n\nGrensrock",
  en: "Dear {FIRSTNAME},\n\n\n\nGrensrock",
};

/* Anything between braces is meant as a field, known or not: a typo such as
   {FIRSTNAAM} has to be caught before it goes out to every sponsor as is. */
const FIELD = /\{([^{}\n]*)\}/g;
const toField = (raw: string) => MAIL_FIELDS.find((f) => f === raw.trim().toUpperCase());

export const fieldsIn = (text: string): MailField[] => [
  ...new Set([...text.matchAll(FIELD)].map((m) => toField(m[1])).filter((f): f is MailField => !!f)),
];

/** The fields in this text that don't exist, as they were typed. */
export const unknownFields = (text: string): string[] => [
  ...new Set([...text.matchAll(FIELD)].filter((m) => !toField(m[1])).map((m) => m[0])),
];

export function mailValues(
  contact: Pick<Contact, "firstName" | "lastName" | "email">,
  sponsor: Pick<Sponsor, "companyName" | "vatNumber" | "street" | "houseNumber" | "postalCode" | "city">,
  responsible: string,
  portalUrl: string,
): MailValues {
  /* On one line, whatever was typed into the form: these also go in the subject. */
  const line = (s?: string) => (s || "").replace(/\s+/g, " ").trim();
  return {
    FIRSTNAME: line(contact.firstName),
    LASTNAME: line(contact.lastName),
    EMAIL: line(contact.email),
    COMPANY: line(sponsor.companyName),
    ADDRESS: line(formatAddress(sponsor)),
    VATNUMBER: line(sponsor.vatNumber),
    RESPONSIBLE: line(responsible),
    PORTAL: line(portalUrl),
  };
}

/* A contact without a first name has their whole name in the last name
   (lib/contacts.ts, greetingName), so that greets them instead — unless the
   text names the last name itself, which would then say it twice. */
const forText = (text: string, values: MailValues): MailValues =>
  !values.FIRSTNAME && !fieldsIn(text).includes("LASTNAME") ? { ...values, FIRSTNAME: values.LASTNAME } : values;

/** The fields this text uses that this contact has nothing for. */
export const blankFields = (text: string, values: MailValues): MailField[] => {
  const v = forText(text, values);
  return fieldsIn(text).filter((f) => !v[f]);
};

export function fillFields(text: string, values: MailValues): string {
  const v = forText(text, values);
  const valueOf = (raw: string) => {
    const f = toField(raw);
    return f && v[f];
  };
  return (
    text
      /* Bold around a field with nothing to fill in would leave its stars. */
      .replace(/(\*{1,3}|__)\{([^{}\n]*)\}\1/g, (all, _, raw) => (valueOf(raw) === "" ? `{${raw}}` : all))
      /* A field with nothing to fill in takes its line along when it has one to
         itself, and otherwise a space next to it: a sign-off without
         {RESPONSIBLE} keeps no gap, and "Beste {FIRSTNAME} {LASTNAME}," never
         becomes "Beste Jan ,". */
      .replace(/^[ \t]*\{([^{}\n]*)\}[ \t]*\n/gm, (all, raw) => (valueOf(raw) === "" ? "" : all))
      .replace(/ \{([^{}\n]*)\}|\{([^{}\n]*)\} ?/g, (all, spaced, bare) => (valueOf(spaced ?? bare) === "" ? "" : all))
      .replace(FIELD, (all, raw) => valueOf(raw) ?? all)
  );
}

const PORTAL_BUTTON: Record<Language, string> = {
  nl: "Naar het sponsorportaal",
  fr: "Vers le portail sponsors",
  en: "Go to the sponsor portal",
};

/** The mail as one contact gets it. In the design, {PORTAL} alone on its line
    becomes a button; without it, it stays a link. */
export function buildSponsorMail(draft: SponsorMailDraft, values: MailValues) {
  const subject = fillFields(draft.subject, values).trim();
  /* All but the portal's address, which has to stay a link. */
  const shielded = Object.fromEntries(
    MAIL_FIELDS.map((f) => [f, f === "PORTAL" ? values[f] : shieldMarks(values[f])]),
  ) as MailValues;
  const body = fillFields(draft.body, shielded).trim();
  const html = draft.plain
    ? renderPlainEmailHtml(body, draft.language)
    : renderEmailHtml({
        text: body,
        rich: true,
        lang: draft.language,
        heading: subject,
        buttons: values.PORTAL ? { [values.PORTAL]: PORTAL_BUTTON[draft.language] } : {},
      });
  return { subject, text: unshieldMarks(stripMarks(body)), html: unshieldMarks(html) };
}
