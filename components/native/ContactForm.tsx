"use client";

import { useState } from "react";

// The contact form posts to the site's own Worker, which stores the message
// in D1 and answers; the status line says whether it was stored.
export default function ContactForm() {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setStatus("Sending…");
    try {
      const res = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: String(data.get("name") ?? ""),
          email: String(data.get("email") ?? ""),
          message: String(data.get("message") ?? ""),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { stored?: boolean; ok?: boolean; error?: string };
    if (res.ok && (body.stored || body.ok)) {
        setStatus("Your message was stored. The owner reads it and replies by email.");
        form.reset();
      } else {
        setStatus(
          body.error === "rate_limited"
            ? "Too many messages from this address just now. Try again later."
            : "The message could not be stored. Please try again."
        );
      }
    } catch {
      setStatus("The message could not be sent. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="contact-form" onSubmit={submit} data-shipsite-contact>
      <label className="field">
        <span className="field-label">Your name</span>
        <input type="text" name="name" autoComplete="name" placeholder="Your name (optional)" />
      </label>
      <label className="field">
        <span className="field-label">Your email (for the reply)</span>
        <input type="email" name="email" required autoComplete="email" placeholder="you@example.com" />
      </label>
      <label className="field">
        <span className="field-label">Message</span>
        <textarea name="message" required rows={7} placeholder="What you entered, what happened, what you expected." />
      </label>
      <button type="submit" className="ss-primary" disabled={busy} aria-busy={busy}>
        Send message
      </button>
      <p data-shipsite-status role="status" aria-live="polite">
        {status}
      </p>
    </form>
  );
}
