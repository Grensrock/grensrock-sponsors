"use client";

import { useEffect, useRef, useState } from "react";

/* ---------- a mail as the sponsor sees it ----------
   In a frame, so the mail's own styles neither leak into the app nor pick
   up the app's. Sandboxed without scripts — there are none — and grown to
   the mail's height rather than scrolling inside a modal that scrolls. The
   frame has to share the page's origin for its height to be readable; with
   no scripts allowed in it, that gives the mail nothing. Its links open
   nothing: in an agreement's preview the accept link is the bare one,
   without a token.

   The frame loads once. After that only the mail's body is swapped, since
   the mail changes with every letter typed beside it and a new srcDoc would
   blank the frame and fetch its fonts again each time. */
export default function MailPreview({ html, title, plain }: { html: string; title: string; plain?: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const loaded = useRef(false);
  const [first] = useState(html);

  /* The height the page takes up, not its scrollHeight: that is never less than
     the frame's own, so the frame would only ever grow. Taken from <html>, which
     unlike <body> counts the margin around a mail without the design. */
  const fit = () => {
    const el = frame.current;
    const page = el?.contentDocument?.documentElement;
    if (el && page) el.style.height = `${Math.ceil(page.getBoundingClientRect().height) + 2}px`;
  };
  const show = () => {
    const doc = frame.current?.contentDocument;
    if (!loaded.current || !doc) return;
    doc.body.replaceWith(doc.importNode(new DOMParser().parseFromString(html, "text/html").body, true));
    fit();
  };
  useEffect(show, [html]);

  return (
    <iframe
      ref={frame}
      className={"gr-mailpreview" + (plain ? " gr-mailpreview-plain" : "")}
      title={title}
      srcDoc={first}
      sandbox="allow-same-origin"
      onLoad={() => {
        loaded.current = true;
        show();
        /* The web fonts arrive after the first layout and change line breaks. */
        frame.current?.contentDocument?.fonts?.ready.then(fit);
      }}
    />
  );
}
