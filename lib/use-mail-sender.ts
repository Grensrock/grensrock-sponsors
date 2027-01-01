"use client";

import { useEffect, useState } from "react";

/** Who a mail the signed-in member sends goes out as (app/api/mail/sender). */
export interface MailSender {
  from: string;
  /** Their own address, or "" when it goes out as sponsors@grensrock.be. */
  email: string;
}

/* Null until it is known, and when it can't be found out: it is only shown,
   never sent along, so a mail can go out without it. */
export function useMailSender(): MailSender | null {
  const [sender, setSender] = useState<MailSender | null>(null);
  useEffect(() => {
    let open = true;
    fetch("/api/mail/sender")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (open && data?.from) setSender({ from: String(data.from), email: String(data.email || "") });
      })
      .catch(() => {});
    return () => {
      open = false;
    };
  }, []);
  return sender;
}
