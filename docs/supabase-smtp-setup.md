# Sending your own auth emails

Supabase's built-in mail is for development. It sends from a shared address
nobody recognises, and it is rate limited to a few messages an hour across the
whole project — so asking for two sign-in links in a row means the second one
never arrives, with no error anywhere to say why. A lot of it also goes
straight to spam.

This replaces it with your own Gmail. Fifteen minutes, no domain needed, and
the emails arrive from `northern.paintersps@gmail.com`, which is an address
you will recognise at 7am on a site with no signal.

Only auth emails go through this: sign-in links, password resets, email
change confirmations. Quotes and invoices are not emailed by the app.

---

## 1. Turn on 2-Step Verification

Google only issues App Passwords to accounts that have it. If 2-Step is
already on, skip to the next step.

1. <https://myaccount.google.com/security>
2. **How you sign in to Google** → **2-Step Verification** → turn it on and
   follow the prompts.

## 2. Make an App Password

An App Password is a 16-character password for one application. It does not
give access to your Gmail inbox, it does not work for signing in to Google,
and you can revoke it on its own without changing your real password.

1. <https://myaccount.google.com/apppasswords>
   (If the page says it is unavailable, 2-Step Verification is not on yet.)
2. App name: `Supabase` → **Create**.
3. Google shows 16 characters in four groups. **Copy it now** — it is never
   shown again.

> Paste it straight into Supabase in the next step. It is a credential: it
> does not belong in a chat, a note, or a file.

## 3. Point Supabase at it

Supabase dashboard → your project → **Project Settings** → **Authentication**
→ scroll to **SMTP Settings** → turn on **Enable Custom SMTP**:

| Field | Value |
| --- | --- |
| Sender email | `northern.paintersps@gmail.com` |
| Sender name | `Northern Painters` |
| Host | `smtp.gmail.com` |
| Port | `587` |
| Username | `northern.paintersps@gmail.com` |
| Password | the 16-character App Password, spaces removed |

**Save**.

Port 587 is the one to use. Gmail also answers on 465, but that expects the
connection to be encrypted from the first byte, and Supabase's client expects
to upgrade it with STARTTLS — which is what 587 does.

## 4. Raise the rate limit

The low limit belongs to the built-in mail and stays until it is changed.

**Authentication** → **Rate Limits** → **Rate limit for sending emails**.
Set it to `30` an hour. Gmail itself allows about 500 a day, and the only
person receiving these is you, so 30 is generous and still a sane ceiling if
something ever starts looping.

## 5. Test it

1. Sign out of the app on the phone.
2. **Email me a sign-in link**.
3. It should arrive within a few seconds, from Northern Painters, and open
   the app signed in.

Do the same with **Forgot your password?** — same path, and it is the one you
will want working on a day when it matters.

---

## If it does not work

| What you see | What it means |
| --- | --- |
| "Invalid login" / 535 in the Supabase logs | The App Password is wrong, or it was pasted with its spaces in. Remove the spaces. A real Gmail password will never work here. |
| Nothing arrives, no error | Check spam once. Then **Authentication → Logs** in Supabase, which records every send attempt and its failure. |
| It worked, then stopped | The hourly limit from step 4 is still at its default. |
| "Username and Password not accepted" | 2-Step Verification was turned off again, which revokes every App Password with it. |

## If you ever lose the App Password

Nothing breaks until you need to change it. Revoke it at
<https://myaccount.google.com/apppasswords>, make a new one, and paste that
into Supabase. The old one stops working the moment it is revoked.

## Later, if you want emails from your own domain

Sending as `quotes@northernpainters.com.au` needs a domain and a provider that
will sign for it — Resend or Postmark, both free at this volume. Same SMTP
fields in Supabase, different host and credentials, plus a couple of DNS
records. Worth doing if the app ever emails clients; not worth it while the
only recipient is you.
