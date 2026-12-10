"use client";

import { useState } from "react";
import CopyInviteButton from "@/components/views/CopyInviteButton";
import { MailLink, PhoneLink } from "@/components/ui/ContactLink";
import LogoManager from "@/components/ui/LogoManager";
import Tag from "@/components/ui/Tag";
import { changedSinceAcceptance, fmtDateTime, isAccepted } from "@/lib/acceptance";
import { awaitsApproval } from "@/lib/benefits";
import { formatAddress } from "@/lib/address";
import {
  COMM_LABELS,
  FOLDER_OPTS,
  POSTER_OPTS,
  VOUCHER_STATUS,
  VOUCHER_TYPES,
  WEBSITE_OPTS,
  label,
  voucherLabel,
  type CommKey,
} from "@/lib/constants";
import { contactName, sponsorContacts, voucherContact } from "@/lib/contacts";
import { dealTotalCost, eur, foodDrinkExtra, invoiceAmount, needsInvoice, refMissing } from "@/lib/money";
import { ledLabel, normFolder, normLed } from "@/lib/normalize";
import { responsibleName } from "@/lib/users";
import { voucherText } from "@/lib/vouchers";
import type {
  Contact,
  Deal,
  Edition,
  Language,
  Sponsor,
  SponsorDecline,
  SponsorLogo,
  TranslateFn,
  User,
  Voucher,
} from "@/types";

/* ---------- Sponsor detail (history) ---------- */

type DealWithEdition = Deal & { edition?: Edition };

export default function SponsorDetail({
  sponsor,
  deals,
  editions,
  users = [],
  vouchers = [],
  canEdit = true,
  canDelete,
  t = (k) => k,
  lang = "nl",
  onBack,
  onEdit,
  onDelete,
  onAddDeal,
  declines = [],
  onDecline,
  onWithdrawDecline,
  onEditDeal,
  onDeleteDeal,
  onEditContact,
  onShowAcceptance,
  onAcceptForSponsor,
  onApproveBenefits,
  onActivateContact,
  onPreviewPortal,
  logos = [],
  onLogosChange,
  onEmail,
  onDownloadForm,
}: {
  sponsor: Sponsor;
  deals: Deal[];
  editions: Edition[];
  users?: User[];
  vouchers?: Voucher[];
  /** False for someone on the user role who isn't this sponsor's responsible:
      everything stays readable, nothing that changes the sponsor is offered.
      Logos are the exception — they stay open to the whole team. */
  canEdit?: boolean;
  canDelete?: boolean;
  t?: TranslateFn;
  lang?: Language;
  onBack: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onAddDeal: () => void;
  declines?: SponsorDecline[];
  /** Record that this sponsor won't sponsor an edition. */
  onDecline?: () => void;
  onWithdrawDecline?: (id: string) => void;
  onEditDeal: (d: Deal) => void;
  onDeleteDeal: (id: string) => void;
  onEditContact: (c: Contact | null) => void;
  onShowAcceptance: (d: Deal) => void;
  /** Admins only: record an acceptance the sponsor gave outside the portal. */
  onAcceptForSponsor?: (d: Deal) => void;
  /** Admin only: approve benefits that differ from the formula (0026). */
  onApproveBenefits?: (d: Deal) => void;
  onActivateContact: (c: Contact) => void;
  /** Open this sponsor's portal as one of their contacts sees it, read-only. */
  onPreviewPortal?: (contact?: Contact | null) => void;
  onEmail: (d: Deal) => void;
  /** The PDF form for this sponsor to fill in. Only reads, so open to the whole team, like logos. */
  onDownloadForm?: () => void;
  logos?: SponsorLogo[];
  onLogosChange?: (logos: SponsorLogo[]) => void;
}) {
  const [sub, setSub] = useState("info");
  const history: DealWithEdition[] = deals
    .filter((d) => d.sponsorId === sponsor.id)
    .map((d) => ({ ...d, edition: editions.find((e) => e.id === d.editionId) }))
    .sort((a, b) => (b.edition?.startDate || "").localeCompare(a.edition?.startDate || ""));
  const declined = declines
    .filter((x) => x.sponsorId === sponsor.id)
    .map((x) => ({ ...x, edition: editions.find((e) => e.id === x.editionId) }))
    .sort((a, b) => (b.edition?.startDate || "").localeCompare(a.edition?.startDate || ""));
  const totalCost = history.reduce((s, d) => s + dealTotalCost(d), 0);
  const myVouchers = vouchers.filter((v) => v.sponsorId === sponsor.id);
  const contacts = sponsorContacts(sponsor);

  const TABS: Array<[string, string]> = [
    ["info", t("sd.info")],
    ["logos", `${t("sd.logos")} (${logos.length})`],
    ["contacts", `${t("sd.contacts")} (${contacts.length})`],
    ["sponsoring", `${t("sd.sponsoring")} (${history.length})`],
    ["vouchers", `${t("sd.vouchers")} (${myVouchers.filter((v) => v.status !== "cancelled").length})`],
  ];

  return (
    <div>
      <button className="gr-back" onClick={onBack}>
        {t("sp.back")}
      </button>
      <div className="gr-detail-head">
        <div>
          <h2 className="gr-h2">{sponsor.companyName}</h2>
          <p className="gr-muted">
            {sponsor.entityType === "legal" ? t("c.legal") : t("c.person")}
            {sponsor.vatNumber && <> · {t("c.vat")} {sponsor.vatNumber}</>}
            {responsibleName(sponsor, users) && <> · {t("sd.managedby")} {responsibleName(sponsor, users)}</>}
          </p>
          {sponsor.ceased && (
            <>
              <Tag tone="grey">{t("sd.ceasedtag")}</Tag>
              {sponsor.ceasedNote && <span className="gr-muted"> {sponsor.ceasedNote}</span>}{" "}
            </>
          )}
          {sponsor.refRequired && <Tag tone="amber">{t("sd.reftag")}</Tag>}
          {/* responsibleId, not responsibleName: a legacy free-text responsible
              is a name only, not an account that may change anything. */}
          {!canEdit && (
            <p className="gr-muted">
              {sponsor.responsibleId
                ? t("sd.readonly", { name: responsibleName(sponsor, users) })
                : t("sd.readonlynone")}
            </p>
          )}
        </div>
        <div className="gr-detail-btns">
          {onDownloadForm && (
            <button className="gr-btn-ghost" onClick={onDownloadForm}>
              {t("pf.button")}
            </button>
          )}
          {canEdit && (
            <button className="gr-btn-ghost" onClick={onEdit}>
              {t("common.edit")}
            </button>
          )}
          {canDelete && (
            <button className="gr-btn-ghost gr-danger" onClick={onDelete}>
              {t("common.delete")}
            </button>
          )}
          {canEdit && onDecline && (
            <button className="gr-btn-ghost" onClick={onDecline}>
              {t("dc.button")}
            </button>
          )}
          {canEdit && (
            <button className="gr-btn" onClick={onAddDeal}>
              {t("sd.addagr")}
            </button>
          )}
        </div>
      </div>

      <nav className="gr-subnav">
        {TABS.map(([k, l]) => (
          <button key={k} className={sub === k ? "on" : ""} onClick={() => setSub(k)}>
            {l}
          </button>
        ))}
      </nav>

      {/* ---- Information ---- */}
      {sub === "info" && (
        <div className="gr-grid2" style={{ gap: "0 20px", alignItems: "start" }}>
          <div>
            <h4 className="gr-subhead" style={{ borderTop: "none", paddingTop: 0 }}>
              {t("sd.companydetails")}
            </h4>
            <div className="gr-portalbox">
              <dl className="gr-dl">
                <dt>{t("c.company")}</dt>
                <dd>{sponsor.companyName}</dd>
                <dt>{t("sd.ceased")}</dt>
                <dd>
                  {sponsor.ceased
                    ? [t("sd.ceasedtag"), sponsor.ceasedNote].filter(Boolean).join(" · ")
                    : t("sd.active")}
                </dd>
                <dt>{t("c.type")}</dt>
                <dd>{sponsor.entityType === "legal" ? t("c.legal") : t("c.person")}</dd>
                <dt>{t("c.vatnr")}</dt>
                <dd>{sponsor.vatNumber || (sponsor.noVatNumber ? t("sd.novat") : "—")}</dd>
                <dt>{t("c.address")}</dt>
                <dd>{formatAddress(sponsor) || "—"}</dd>
                <dt>{t("c.responsible")}</dt>
                <dd>{responsibleName(sponsor, users) || t("sf.noresp")}</dd>
                <dt>{t("vc.receiver")}</dt>
                <dd>
                  {(() => {
                    const c = voucherContact(sponsor);
                    return c ? `${contactName(c) || "?"} · ${c.email}` : "—";
                  })()}
                </dd>
                <dt>{t("inv.reference")}</dt>
                <dd>{t(sponsor.refRequired ? "sd.refrequired" : "sd.refnotrequired")}</dd>
              </dl>
            </div>
          </div>
        </div>
      )}

      {/* ---- Logos ---- */}
      {sub === "logos" && (
        <LogoManager sponsorId={sponsor.id} logos={logos} onChange={(next) => onLogosChange?.(next)} lang={lang} />
      )}

      {/* ---- Contact persons ---- */}
      {sub === "contacts" && (
        <>
          <div className="gr-toolbar">
            <span className="gr-muted">
              {contacts.length} {t("sd.contactcount")}
            </span>
            {onPreviewPortal && (
              <button className="gr-btn-ghost" onClick={() => onPreviewPortal(null)}>
                {t("pv.portal")}
              </button>
            )}
            {canEdit && (
              <button className="gr-btn" onClick={() => onEditContact(null)}>
                {t("sd.addcontact")}
              </button>
            )}
          </div>
          {contacts.length === 0 ? (
            <p className="gr-empty">{t("sd.nocontacts")}</p>
          ) : (
            <div className="gr-tablewrap">
              <table className={"gr-table" + (canEdit ? " gr-clickable" : "")}>
                <thead>
                  <tr>
                    <th>{t("c.name")}</th>
                    <th>{t("c.email")}</th>
                    <th>{t("c.phone")}</th>
                    <th>{t("c.language")}</th>
                    <th>{t("c.portal")}</th>
                    <th>{t("c.receives")}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {contacts.map((c, i) => (
                    <tr
                      key={c.id || i}
                      title={canEdit ? t("tt.editcontact") : undefined}
                      onClick={() => canEdit && onEditContact(c)}
                    >
                      <td>
                        <strong>{contactName(c) || <span className="gr-muted">{t("c.noname")}</span>}</strong>
                      </td>
                      <td>
                        <MailLink email={c.email} />
                      </td>
                      <td>
                        <PhoneLink phone={c.phone} />
                      </td>
                      <td>{(c.language || "nl").toUpperCase()}</td>
                      <td onClick={(e) => e.stopPropagation()}>
                        {c.portalAccess ? (
                          <Tag tone="green">{t("c.active")}</Tag>
                        ) : !c.email ? (
                          <span className="gr-muted">{t("c.noemail")}</span>
                        ) : canEdit ? (
                          <button className="gr-mini" onClick={() => onActivateContact(c)}>
                            {t("c.activate")}
                          </button>
                        ) : (
                          <Tag>{t("c.inactive")}</Tag>
                        )}
                      </td>
                      <td>
                        <div className="gr-commtags">
                          {(Object.keys(COMM_LABELS) as CommKey[])
                            .filter((k) => c.prefs?.[k])
                            .map((k) => (
                              <Tag key={k}>{label(COMM_LABELS, k, lang)}</Tag>
                            ))}
                        </div>
                      </td>
                      <td className="gr-rowbtns" onClick={(e) => e.stopPropagation()}>
                        {onPreviewPortal && (
                          <button
                            className="gr-mini"
                            title={t("pv.portalhint")}
                            onClick={() => onPreviewPortal(c)}
                          >
                            {t("pv.portalshort")}
                          </button>
                        )}
                        {/* The invitation points at the portal, which only lets in contacts with access. */}
                        {c.email && c.portalAccess && (
                          <CopyInviteButton
                            sponsor={sponsor}
                            contact={c}
                            responsible={responsibleName(sponsor, users)}
                            t={t}
                          />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* ---- Sponsoring ---- */}
      {sub === "sponsoring" && (
        <>
          <div className="gr-statrow">
            <div className="gr-stat">
              <span>{history.length}</span>
              {t("sd.editionssponsored")}
            </div>
            <div className="gr-stat">
              <span>{eur(totalCost)}</span>
              {t("sd.totalcontributed")}
            </div>
          </div>
          {declined.length > 0 && (
            <div className="gr-tablewrap">
              <table className="gr-table gr-compact">
                <tbody>
                  {declined.map((x) => (
                    <tr key={x.id}>
                      <td style={{ whiteSpace: "nowrap" }}>
                        {x.edition ? x.edition.name : "?"} <Tag tone="grey">{t("dc.declined")}</Tag>
                      </td>
                      <td>
                        {x.reason || <span className="gr-muted">—</span>}
                        <div className="gr-muted" style={{ fontSize: 11 }}>
                          {t("dc.by", { name: x.recordedBy || "?", date: fmtDateTime(x.declinedAt) })}
                        </div>
                      </td>
                      <td className="gr-rowbtns">
                        {canEdit && onWithdrawDecline && (
                          <button className="gr-mini" onClick={() => onWithdrawDecline(x.id)}>
                            {t("dc.withdraw")}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {history.length === 0 ? (
            declined.length === 0 && <p className="gr-empty">{t("sd.noagreements")}</p>
          ) : (
            <div className="gr-tablewrap">
              <table className={"gr-table" + (canEdit ? " gr-clickable" : "")}>
                <thead>
                  <tr>
                    <th>{t("c.edition")}</th>
                    <th>{t("c.formula")}</th>
                    <th className="gr-r">{t("c.cost")}</th>
                    <th className="gr-r">{t("th.vipfsg")}</th>
                    <th className="gr-r">{t("th.drinks")}</th>
                    <th className="gr-r">{t("th.fooddrink")}</th>
                    <th>{t("th.folder")}</th>
                    <th>{t("th.website")}</th>
                    <th>{t("th.poster")}</th>
                    <th>{t("th.led")}</th>
                    <th className="gr-r">{t("th.covers")}</th>
                    <th>{t("c.accepted")}</th>
                    <th>{t("th.invoice")}</th>
                    <th>{t("sd.email")}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((d) => (
                    <tr
                      key={d.id}
                      title={canEdit ? t("sd.clicktoedit") : undefined}
                      onClick={() => canEdit && onEditDeal(d)}
                    >
                      <td>
                        {d.edition ? d.edition.name : "?"}{" "}
                        {d.edition && !d.edition.active && <Tag>{t("th.archived")}</Tag>}
                        {d.requestedAt && !d.confirmedAt && (
                          <>
                            {" "}
                            <Tag tone="amber">{t("sd.reqbysponsor")}</Tag>
                          </>
                        )}
                      </td>
                      <td>
                        {d.formulaName || <span className="gr-muted">{t("th.custom")}</span>}
                        {awaitsApproval(d) ? (
                          <>
                            {" "}
                            <Tag tone="amber">{t("ba.waiting")}</Tag>
                            {onApproveBenefits && (
                              <button
                                className="gr-mini"
                                style={{ marginLeft: 6 }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onApproveBenefits(d);
                                }}
                              >
                                {t("ba.approve")}
                              </button>
                            )}
                          </>
                        ) : (
                          d.benefitsApprovedAt && (
                            <>
                              {" "}
                              <Tag>{t("ba.approved")}</Tag>
                            </>
                          )
                        )}
                      </td>
                      <td className="gr-r">
                        <strong>{eur(dealTotalCost(d))}</strong>
                        {d.settlement === "inkind" && (
                          <div className="gr-muted" style={{ fontSize: 11 }}>
                            {t("sd.inkind")}
                          </div>
                        )}
                        {d.settlement === "mixed" && (
                          <div className="gr-muted" style={{ fontSize: 11 }}>
                            {eur(invoiceAmount(d))} {t("sd.billed")}
                          </div>
                        )}
                        {foodDrinkExtra(d) > 0 && (
                          <div style={{ fontSize: 11, color: "var(--orange-deep)" }}>
                            incl. {eur(foodDrinkExtra(d))} {t("sd.extrafd")}
                          </div>
                        )}
                      </td>
                      <td className="gr-r">
                        {d.vipFriday || 0} / {d.vipSaturday || 0} / {d.vipGuests || 0}
                      </td>
                      <td className="gr-r">
                        {Number(d.drinkValue) > 0 ? eur(d.drinkValue) : "—"}
                        {voucherText(d.drinkVouchers) && (
                          <div className="gr-muted" style={{ fontSize: 11, whiteSpace: "nowrap" }}>
                            {voucherText(d.drinkVouchers)}
                          </div>
                        )}
                      </td>
                      <td className="gr-r">
                        {Number(d.foodDrinkValue) > 0 ? (
                          <>
                            {eur(d.foodDrinkValue)}
                            {voucherText(d.foodDrinkVouchers) && (
                              <div className="gr-muted" style={{ fontSize: 11, whiteSpace: "nowrap" }}>
                                {voucherText(d.foodDrinkVouchers)}
                              </div>
                            )}
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>{normFolder(d.folderMention) !== "none" ? label(FOLDER_OPTS, normFolder(d.folderMention), lang) : "—"}</td>
                      <td>{d.websiteMention !== "none" ? label(WEBSITE_OPTS, d.websiteMention, lang) : "—"}</td>
                      <td>{d.posterMention && d.posterMention !== "none" ? label(POSTER_OPTS, d.posterMention, lang) : "—"}</td>
                      <td>{normLed(d.ledboarding).length > 0 ? ledLabel(d.ledboarding, lang) : "—"}</td>
                      <td className="gr-r">
                        {Number(d.fenceCovers) > 0 ? Number(d.fenceCovers) : "—"}
                      </td>
                      <td>
                        {isAccepted(d) ? (
                          <button
                            className="gr-mini"
                            title={t("tt.showaccepted")}
                            onClick={(e) => {
                              e.stopPropagation();
                              onShowAcceptance(d);
                            }}
                          >
                            {changedSinceAcceptance(d) ? (
                              <span style={{ color: "var(--red)" }}>{t("sd.changed")}</span>
                            ) : (
                              <span style={{ color: "var(--green)" }}>{t("sd.accepted")}</span>
                            )}
                          </button>
                        ) : (
                          <>
                            <Tag tone="amber">{t("sd.notyet")}</Tag>
                            {onAcceptForSponsor && !awaitsApproval(d) && (
                              <button
                                className="gr-mini"
                                style={{ marginLeft: 6 }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onAcceptForSponsor(d);
                                }}
                              >
                                {t("sd.acceptforsponsor")}
                              </button>
                            )}
                          </>
                        )}
                      </td>
                      <td>
                        {!needsInvoice(d) ? (
                          <Tag tone="grey">{t("sd.inkind")}</Tag>
                        ) : refMissing(d, sponsor) ? (
                          <Tag tone="amber">{t("sd.refmissing")}</Tag>
                        ) : d.invoiceCreated ? (
                          <Tag tone="green">{d.invoiceNumber || t("sd.created")}</Tag>
                        ) : (
                          <Tag tone="amber">{t("sd.pending")}</Tag>
                        )}
                      </td>
                      <td>
                        {awaitsApproval(d) && d.pendingMail ? (
                          <Tag tone="amber">{t("ba.held")}</Tag>
                        ) : d.emailSentAt ? (
                          <Tag tone="green">{t("sd.sent")}</Tag>
                        ) : (
                          <Tag>{t("sd.notsent")}</Tag>
                        )}
                      </td>
                      <td className="gr-rowbtns">
                        {canEdit && (
                          <button
                            className="gr-mini"
                            onClick={(e) => {
                              e.stopPropagation();
                              onEmail(d);
                            }}
                            title={d.emailSentAt ? t("tt.resend") : undefined}
                          >
                            {d.emailSentAt ? t("sd.resend") : t("sd.email")}
                          </button>
                        )}
                        {canDelete && (
                          <button
                            className="gr-mini gr-danger"
                            title={t("tt.deldeal")}
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteDeal(d.id);
                            }}
                          >
                            ✕
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* ---- Vouchers ---- */}
      {sub === "vouchers" &&
        (myVouchers.length === 0 ? (
          <p className="gr-empty">{t("sd.novouchers")}</p>
        ) : (
          <div className="gr-tablewrap">
            <table className="gr-table gr-compact">
              <thead>
                <tr>
                  <th>{t("c.edition")}</th>
                  <th>{t("c.type")}</th>
                  <th className="gr-r">{t("c.value")}</th>
                  <th>{t("c.status")}</th>
                  <th>{t("vo.code")}</th>
                  <th>{t("c.assignedto")}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {myVouchers.map((v) => {
                  const ed = editions.find((e) => e.id === v.editionId);
                  const st = VOUCHER_STATUS[v.status] || VOUCHER_STATUS.pending;
                  return (
                    <tr key={v.id} className={v.status === "cancelled" ? "gr-cancelled" : undefined}>
                      <td>{ed ? ed.name : "—"}</td>
                      <td>{voucherLabel(VOUCHER_TYPES[v.type], lang, v.type)}</td>
                      <td className="gr-r">{v.value > 0 ? eur(v.value) : "—"}</td>
                      <td>
                        <Tag tone={st.tone}>{voucherLabel(st, lang, v.status)}</Tag>
                      </td>
                      <td>{v.code || <span className="gr-muted">—</span>}</td>
                      <td>
                        {v.recipientName || v.recipientEmail ? (
                          <>
                            {v.recipientName}
                            <div className="gr-muted" style={{ fontSize: 11 }}>
                              {v.recipientEmail}
                            </div>
                          </>
                        ) : (
                          <span className="gr-muted">sponsor</span>
                        )}
                      </td>
                      <td className="gr-rowbtns">
                        {v.url && (
                          <a className="gr-mini gr-btn-link" href={v.url} target="_blank" rel="noreferrer">
                            {t("c.view")}
                          </a>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
    </div>
  );
}
