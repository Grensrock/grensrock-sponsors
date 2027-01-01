"use client";

import { useRef, useState } from "react";
import Field from "@/components/ui/Field";
import MailPreview from "@/components/ui/MailPreview";
import Modal from "@/components/ui/Modal";
import Tag from "@/components/ui/Tag";
import { removeAttachments, uploadAttachments } from "@/lib/api/mail-attachments";
import { MailBlockedError, sendSponsorMail } from "@/lib/api/sponsors";
import { COMM_LABELS, LANGS, label, type CommKey } from "@/lib/constants";
import { contactName, contactsFor, sponsorContacts } from "@/lib/contacts";
import { MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, fileSize, type StoredAttachment } from "@/lib/email/attachments";
import { insertLink, toggleList, toggleMark, type Edit } from "@/lib/email/marks";
import {
  MAIL_FIELDS,
  MAIL_STARTER,
  blankFields,
  buildSponsorMail,
  fieldsIn,
  mailValues,
  unknownFields,
  type MailField,
} from "@/lib/email/sponsor-mail";
import { validateEmail } from "@/lib/email-validate";
import { isNetworkError } from "@/lib/errors";
import { useMailSender } from "@/lib/use-mail-sender";
import { responsibleName } from "@/lib/users";
import type { Contact, Language, Sponsor, TranslateFn, User } from "@/types";

/* ---------- Writing a mail to the sponsors ticked in the list ----------
   One text for everyone, with fields such as {FIRSTNAME} that are filled
   in per contact person, beside the mail as one of them gets it. Preview
   and sent mail are built by the same function (lib/email/sponsor-mail.ts).

   Attachments are the same for everyone, and are uploaded once, just before
   the first mail (lib/api/mail-attachments.ts).

   The mails go out one by one from here (app/api/sponsors/send-mail).
   Whoever got theirs is remembered, so when some fail, sending again only
   reaches the ones who still have nothing. */

type Recipient = { contact: Contact; sponsor: Sponsor };

const canMail = (c: Contact) => !!validateEmail(c.email)?.valid;
const personName = (c: Contact) => contactName(c) || c.email;

/* How many names a sentence lists before "and 12 more". */
const NAMES_SHOWN = 8;

/* The language most of them read, which is most likely the one to write in. */
const commonLang = (list: Recipient[]): Language => {
  const n = (l: Language) => list.filter((r) => (r.contact.language || "nl") === l).length;
  return (Object.keys(LANGS) as Language[]).reduce((best, l) => (n(l) > n(best) ? l : best));
};

export default function SponsorMailModal({
  sponsors,
  notMine,
  users,
  ask,
  onClose,
  uiLang = "nl",
  t,
}: {
  /** Ticked in the list, and whoever is writing may email them. */
  sponsors: Sponsor[];
  /** Ticked as well, but someone else's to write to (0024). */
  notMine: Sponsor[];
  users: User[];
  ask: (message: string, onConfirm: () => void, opts: { title: string; confirmLabel: string; danger: boolean }) => void;
  onClose: () => void;
  uiLang?: Language;
  t: TranslateFn;
}) {
  const all: Recipient[] = sponsors.flatMap((s) =>
    sponsorContacts(s)
      .filter(canMail)
      .map((contact) => ({ contact, sponsor: s })),
  );
  const noEmail = sponsors.filter((s) => !sponsorContacts(s).some(canMail));

  /* Who a kind of communication is for. A company that no longer exists is
     never picked for you: it is easily ticked along with "select all". */
  const idsFor = (kind: CommKey) =>
    sponsors
      .filter((s) => !s.ceased)
      .flatMap((s) => contactsFor(s, kind).filter(canMail))
      .map((c) => c.id);

  const [picked, setPicked] = useState<string[]>(() => idsFor("info"));
  const [sent, setSent] = useState<string[]>([]);
  const recipients = all.filter((r) => picked.includes(r.contact.id) && !sent.includes(r.contact.id));

  const [lang, setLang] = useState<Language>(() => commonLang(recipients));
  /* Without the design it reads as a mail someone typed themselves. */
  const [plain, setPlain] = useState(false);
  const [subject, setSubject] = useState("");
  /* null while nothing was written yet: the greeting then follows the language. */
  const [written, setWritten] = useState<string | null>(null);
  const body = written ?? MAIL_STARTER[lang];

  /* Kept here until the sending starts, and only then uploaded. */
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const filesSize = files.reduce((n, f) => n + f.size, 0);
  const tooMuch = files.length > MAX_ATTACHMENTS || filesSize > MAX_ATTACHMENT_BYTES;
  const addFiles = (list: File[]) =>
    setFiles((had) => [
      ...had,
      /* The same file picked twice. */
      ...list.filter((f) => !had.some((h) => h.name === f.name && h.size === f.size && h.lastModified === f.lastModified)),
    ]);

  const [previewId, setPreviewId] = useState("");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failed, setFailed] = useState<{ name: string; error: string }[]>([]);
  const [stopped, setStopped] = useState("");
  const [finished, setFinished] = useState(false);

  /* The modal only ever opens on a click, so there is always a window here. */
  const [origin] = useState(() => window.location.origin);
  const sender = useMailSender();
  const valuesFor = (r: Recipient) => mailValues(r.contact, r.sponsor, responsibleName(r.sponsor, users), origin);

  const names = (list: string[]) =>
    list.slice(0, NAMES_SHOWN).join(", ") +
    (list.length > NAMES_SHOWN ? ` ${t("pf.andmore", { n: list.length - NAMES_SHOWN })}` : "");
  const who = (r: Recipient) => `${personName(r.contact)} (${r.sponsor.companyName})`;

  /* ----- putting a field in the text ----- */
  const subjectRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  /** Where the cursor last was; null before either was clicked. */
  const lastIn = useRef<"subject" | "body" | null>(null);

  const insertField = (f: MailField) => {
    const inSubject = lastIn.current === "subject";
    const el = inSubject ? subjectRef.current : bodyRef.current;
    if (!el) return;
    const text = inSubject ? subject : body;
    /* Nobody clicked in the message yet: below the greeting, where it starts. */
    const untouched = lastIn.current === null ? text.indexOf("\n\n") + 2 : null;
    const from = untouched ?? el.selectionStart ?? text.length;
    const to = untouched ?? el.selectionEnd ?? text.length;
    const next = `${text.slice(0, from)}{${f}}${text.slice(to)}`;
    if (inSubject) setSubject(next);
    else setWritten(next);
    const caret = from + f.length + 2;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  };

  /* ----- formatting the message ----- */
  const [link, setLink] = useState<{ at: Edit; words: string; url: string } | null>(null);

  const selection = (): Edit => {
    const el = bodyRef.current;
    if (lastIn.current !== null && el) return { text: body, from: el.selectionStart, to: el.selectionEnd };
    const at = body.indexOf("\n\n") + 2;
    return { text: body, from: at, to: at };
  };
  /* Typed in by the browser where it can, so that Ctrl+Z takes it back. */
  const apply = (next: Edit) => {
    const el = bodyRef.current;
    if (!el) return;
    let a = 0;
    while (a < body.length && a < next.text.length && body[a] === next.text[a]) a++;
    let z = 0;
    while (z < Math.min(body.length, next.text.length) - a && body.at(-1 - z) === next.text.at(-1 - z)) z++;
    const typed = next.text.slice(a, next.text.length - z);
    lastIn.current = "body";
    el.focus();
    el.setSelectionRange(a, body.length - z);
    if (!document.execCommand(typed ? "insertText" : "delete", false, typed)) setWritten(next.text);
    requestAnimationFrame(() => el.setSelectionRange(next.from, next.to));
  };
  const format: Record<string, (e: Edit) => Edit> = {
    b: (e) => toggleMark(e, "**"),
    i: (e) => toggleMark(e, "*"),
    u: (e) => toggleMark(e, "__"),
    ul: (e) => toggleList(e, "bullet"),
    ol: (e) => toggleList(e, "number"),
  };
  const startLink = () => {
    const at = selection();
    setLink({ at, words: at.text.slice(at.from, at.to).trim(), url: "" });
  };
  const linkReady = !!link && /^\S+$/.test(link.url.trim());
  const addLink = () => {
    if (!link || !linkReady) return;
    /* Where it was asked for, unless the message was changed since. */
    apply(insertLink(link.at.text === body ? link.at : selection(), link.words, link.url.trim()));
    setLink(null);
  };

  /* ----- what to look at before sending ----- */
  const unknown = unknownFields(`${subject}\n${body}`);
  const blanks = recipients
    .map((r) => {
      const v = valuesFor(r);
      return { r, fields: [...new Set([...blankFields(subject, v), ...blankFields(body, v)])] };
    })
    .filter((x) => x.fields.length > 0);
  const noPortal = [...fieldsIn(subject), ...fieldsIn(body)].includes("PORTAL")
    ? recipients.filter((r) => !r.contact.portalAccess)
    : [];
  const otherLang = recipients.filter((r) => (r.contact.language || "nl") !== lang);
  const ready =
    recipients.length > 0 &&
    !!subject.trim() &&
    !!body.trim() &&
    body.trim() !== MAIL_STARTER[lang].trim() &&
    unknown.length === 0 &&
    !tooMuch;

  const shown = recipients.find((r) => r.contact.id === previewId) || recipients[0] || all[0];
  const draft = { subject, body, language: lang, plain };
  const mail = shown && buildSponsorMail(draft, valuesFor(shown));

  const send = async () => {
    setFailed([]);
    setStopped("");
    let missed = false;
    setProgress({ done: 0, total: recipients.length });
    setUploading(files.length > 0);
    let attachments: StoredAttachment[];
    try {
      attachments = await uploadAttachments(files);
    } catch (e) {
      setStopped(t("sm.uploadfailed", { error: String((e as Error)?.message || e) }));
      setProgress(null);
      return;
    } finally {
      setUploading(false);
    }
    for (const [i, r] of recipients.entries()) {
      setProgress({ done: i, total: recipients.length });
      try {
        await sendSponsorMail(r.contact.id, draft, attachments);
        setSent((s) => [...s, r.contact.id]);
      } catch (e) {
        missed = true;
        const error = String((e as Error)?.message || e);
        /* The rest would run into the same thing, one after the other. */
        if (isNetworkError(e)) {
          setStopped(t("sm.unsure", { name: who(r) }));
          break;
        }
        if (e instanceof MailBlockedError) {
          setStopped(error);
          break;
        }
        setFailed((f) => [...f, { name: who(r), error }]);
      }
    }
    await removeAttachments(attachments);
    setProgress(null);
    if (!missed) setFinished(true);
  };

  const confirmSend = () =>
    ask(
      recipients.length === 1
        ? t("sm.askone", { name: who(recipients[0]) })
        : t("sm.askmany", { n: recipients.length, m: new Set(recipients.map((r) => r.sponsor.id)).size }),
      send,
      { title: t("sm.button"), confirmLabel: t("em.send"), danger: false },
    );

  const title =
    sponsors.length === 1 ? t("sm.titleone", { name: sponsors[0].companyName }) : t("sm.title", { n: sponsors.length });

  if (finished) {
    return (
      <Modal title={title} onClose={onClose} lang={uiLang}>
        <p className="gr-blockbanner" style={{ background: "#E7F4EC", color: "var(--green)" }}>
          {t("em.sentto", { to: names(all.filter((r) => sent.includes(r.contact.id)).map(who)) })}
        </p>
        <div className="gr-actions">
          <button className="gr-btn" onClick={onClose}>
            {t("common.done")}
          </button>
        </div>
      </Modal>
    );
  }

  return (
    /* Not to be closed while sending: the rest would go out, or not, unseen. */
    <Modal
      title={title}
      onClose={progress ? () => {} : onClose}
      wide="extra"
      lang={uiLang}
      confirmOutsideClick={!progress}
    >
      {notMine.length > 0 && (
        <p className="gr-muted">{t("sm.notmine", { list: names(notMine.map((s) => s.companyName)) })}</p>
      )}
      {noEmail.length > 0 && (
        <p className="gr-muted">{t("sm.noemail", { list: names(noEmail.map((s) => s.companyName)) })}</p>
      )}

      {all.length > 0 && (
        <fieldset className="gr-mailcompose" disabled={!!progress}>
          <div>
            <Field label={t("em.recipients")} group>
              <div className="gr-fieldrow" style={{ marginBottom: 6 }}>
                {(["info", "invoice"] as CommKey[]).map((k) => (
                  <button key={k} type="button" className="gr-mini" onClick={() => setPicked(idsFor(k))}>
                    {label(COMM_LABELS, k, uiLang)}
                  </button>
                ))}
                <button type="button" className="gr-mini" onClick={() => setPicked(all.map((r) => r.contact.id))}>
                  {t("sm.everyone")}
                </button>
                <button type="button" className="gr-mini" onClick={() => setPicked([])}>
                  {t("sm.noone")}
                </button>
              </div>
              <div className="gr-recipients">
                {all.map((r) => {
                  const { contact: c, sponsor: s } = r;
                  const got = sent.includes(c.id);
                  const on = got || picked.includes(c.id);
                  return (
                    <label key={c.id} className={"gr-check gr-check-sm gr-check-recipient" + (on ? " on" : "")}>
                      <input
                        type="checkbox"
                        checked={on}
                        disabled={got}
                        onChange={(e) =>
                          setPicked((p) => (e.target.checked ? [...p, c.id] : p.filter((x) => x !== c.id)))
                        }
                      />
                      <span className="gr-check-who">
                        {personName(c)} · {s.companyName} ({(c.language || "nl").toUpperCase()})
                      </span>
                      {got && <Tag tone="green">{t("sm.senttag")}</Tag>}
                      {s.ceased && <Tag>{t("sd.ceasedtag")}</Tag>}
                    </label>
                  );
                })}
              </div>
            </Field>
            {recipients.length === 0 ? (
              <p className="gr-muted" style={{ color: "var(--red)" }}>
                {t("em.pickone")}
              </p>
            ) : (
              <p className="gr-muted" style={{ marginBottom: 12 }}>
                {t("sm.count", { n: recipients.length, total: all.length })}
              </p>
            )}

            <div className="gr-grid2">
              <Field label={t("sm.language")}>
                <select value={lang} onChange={(e) => setLang(e.target.value as Language)}>
                  {(Object.keys(LANGS) as Language[]).map((l) => (
                    <option key={l} value={l}>
                      {LANGS[l]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("sm.look")}>
                <select value={plain ? "plain" : "design"} onChange={(e) => setPlain(e.target.value === "plain")}>
                  <option value="design">{t("sm.design")}</option>
                  <option value="plain">{t("sm.plain")}</option>
                </select>
              </Field>
            </div>
            {otherLang.length > 0 && (
              <div className="gr-fieldrow" style={{ margin: "-4px 0 12px" }}>
                <span className="gr-muted">{t("sm.otherlang", { n: otherLang.length, lang: LANGS[lang] })}</span>
                {otherLang.length < recipients.length && (
                  <button
                    type="button"
                    className="gr-mini"
                    onClick={() => {
                      const drop = otherLang.map((r) => r.contact.id);
                      setPicked((p) => p.filter((id) => !drop.includes(id)));
                    }}
                  >
                    {t("sm.onlylang", { lang: LANGS[lang] })}
                  </button>
                )}
              </div>
            )}

            <Field label={t("em.subject")}>
              <input
                ref={subjectRef}
                value={subject}
                maxLength={300}
                onFocus={() => (lastIn.current = "subject")}
                onChange={(e) => setSubject(e.target.value)}
              />
            </Field>
            <Field label={t("sm.fields")} group>
              <div className="gr-fieldrow">
                {MAIL_FIELDS.map((f) => (
                  <button
                    key={f}
                    type="button"
                    className="gr-mini"
                    title={t(`sm.field.${f}`)}
                    onClick={() => insertField(f)}
                  >
                    {`{${f}}`}
                  </button>
                ))}
              </div>
            </Field>
            <Field label={t("em.body")} group>
              <div className="gr-fieldrow" style={{ marginBottom: 6 }}>
                {Object.entries(format).map(([k, f]) => (
                  <button
                    key={k}
                    type="button"
                    className={`gr-mini gr-format-${k}`}
                    title={t(`sm.format.${k}`)}
                    aria-label={t(`sm.format.${k}`)}
                    onClick={() => apply(f(selection()))}
                  >
                    {t(`sm.formatkey.${k}`)}
                  </button>
                ))}
                <button type="button" className="gr-mini" aria-expanded={!!link} onClick={startLink}>
                  {t("sm.link")}
                </button>
              </div>
              {link && (
                <div
                  className="gr-linkrow"
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    addLink();
                  }}
                >
                  <input
                    aria-label={t("sm.linkwords")}
                    placeholder={t("sm.linkwords")}
                    value={link.words}
                    onChange={(e) => setLink({ ...link, words: e.target.value })}
                  />
                  <input
                    autoFocus
                    aria-label={t("sm.linkurl")}
                    placeholder={t("sm.linkurl")}
                    value={link.url}
                    onChange={(e) => setLink({ ...link, url: e.target.value })}
                  />
                  <button type="button" className="gr-mini" disabled={!linkReady} onClick={addLink}>
                    {t("sm.linkadd")}
                  </button>
                  <button type="button" className="gr-mini" onClick={() => setLink(null)}>
                    {t("common.cancel")}
                  </button>
                </div>
              )}
              <textarea
                aria-label={t("em.body")}
                ref={bodyRef}
                className="gr-emailedit"
                rows={14}
                value={body}
                onFocus={() => (lastIn.current = "body")}
                onChange={(e) => setWritten(e.target.value)}
                onKeyDown={(e) => {
                  const k = e.key.toLowerCase();
                  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || !["b", "i", "u"].includes(k)) return;
                  e.preventDefault();
                  apply(format[k](selection()));
                }}
              />
            </Field>
            <Field label={t("sm.attachments")} group>
              {files.map((f, i) => (
                <div key={`${f.name}-${f.size}-${f.lastModified}`} className="gr-attachment">
                  <span>{f.name}</span>
                  <span className="gr-muted">{fileSize(f.size)}</span>
                  <button
                    type="button"
                    className="gr-mini"
                    aria-label={t("sm.removefile", { name: f.name })}
                    title={t("sm.removefile", { name: f.name })}
                    onClick={() => setFiles((had) => had.filter((_, x) => x !== i))}
                  >
                    ✕
                  </button>
                </div>
              ))}
              <input
                ref={fileRef}
                type="file"
                multiple
                hidden
                aria-label={t("sm.addfile")}
                onChange={(e) => {
                  addFiles([...(e.target.files || [])]);
                  e.target.value = ""; // so a removed file can be picked again
                }}
              />
              <button type="button" className="gr-mini" onClick={() => fileRef.current?.click()}>
                {t("sm.addfile")}
              </button>
            </Field>
            <p className="gr-muted" style={tooMuch ? { color: "var(--red)" } : undefined}>
              {t(tooMuch ? "sm.filestoomuch" : "sm.fileshint", {
                n: MAX_ATTACHMENTS,
                max: fileSize(MAX_ATTACHMENT_BYTES),
                size: fileSize(filesSize),
              })}
            </p>
            <p className="gr-muted">{t("sm.fieldshint")} {t("sm.formathint")} {t(plain ? "sm.plainhint" : "sm.designhint")}</p>
          </div>

          <div>
            <Field label={t("sm.previewfor")}>
              <select value={shown.contact.id} onChange={(e) => setPreviewId(e.target.value)}>
                {(recipients.length > 0 ? recipients : [shown]).map((r) => (
                  <option key={r.contact.id} value={r.contact.id}>
                    {who(r)}
                  </option>
                ))}
              </select>
            </Field>
            <p className="gr-muted" style={{ marginBottom: 8 }}>
              {sender && (
                <>
                  {t("em.from", { from: sender.from })}
                  <br />
                </>
              )}
              {t("sm.to", { to: shown.contact.email })}
              <br />
              {t("em.subject")}: {mail.subject || t("sm.nosubject")}
              {files.length > 0 && (
                <>
                  <br />
                  {t("sm.attachments")}: {files.map((f) => f.name).join(", ")}
                </>
              )}
            </p>
            {/* Keyed, so switching loads a fresh frame: only the body is swapped
                while typing, and the design's styles sit in the head. */}
            <MailPreview key={plain ? "plain" : "design"} html={mail.html} title={t("sm.previewfor")} plain={plain} />
          </div>
        </fieldset>
      )}

      {unknown.length > 0 && <p className="gr-blockbanner">{t("sm.unknown", { list: unknown.join(", ") })}</p>}
      {blanks.length > 0 && (
        <p className="gr-blockbanner" style={{ background: "#FBEBDD", color: "var(--orange-deep)" }}>
          {t("sm.blank", {
            list: names(blanks.map((b) => `${who(b.r)}: ${b.fields.map((f) => `{${f}}`).join(" ")}`)),
          })}
        </p>
      )}
      {noPortal.length > 0 && (
        <p className="gr-blockbanner" style={{ background: "#FBEBDD", color: "var(--orange-deep)" }}>
          {t("sm.noportal", { list: names(noPortal.map(who)) })}
        </p>
      )}
      {(failed.length > 0 || stopped) && (
        <div className="gr-blockbanner">
          {stopped && <p style={{ margin: "0 0 4px" }}>{stopped}</p>}
          {failed.map((f) => (
            <p key={f.name} style={{ margin: "0 0 4px" }}>
              {f.name}: {f.error}
            </p>
          ))}
          {!progress && <p style={{ margin: 0 }}>{t("sm.again", { n: sent.length })}</p>}
        </div>
      )}

      <div className="gr-actions">
        {progress && (
          <span className="gr-muted" style={{ alignSelf: "center" }}>
            {t("sm.keepopen")}
          </span>
        )}
        <button className="gr-btn-ghost" onClick={onClose} disabled={!!progress}>
          {t("common.cancel")}
        </button>
        <button className="gr-btn" onClick={confirmSend} disabled={!ready || !!progress}>
          {uploading ? t("sm.uploading") : progress ? t("sm.sending", progress) : t("sm.send", { n: recipients.length })}
        </button>
      </div>
    </Modal>
  );
}
