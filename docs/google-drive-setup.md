# Connecting Google Drive

Half an hour of clicking in Google's console, once. After it, the quote
builder and the site visit both get a **Google Drive** button that opens a
real Drive browser — searchable, the same on the laptop as on the phone.

Everything runs in the browser. This app has no server, so there is nowhere to
keep a client secret, and the flow below is the one Google intends for that
case: you sign in, the app holds a read-only token in memory for the hour it
lasts, and it is gone when the tab closes.

Because the only person who ever signs in is you, the project can stay in
**Testing** mode. No Google verification review, no waiting.

---

## 1. Make a project

1. Go to <https://console.cloud.google.com/>.
2. Top left, the project dropdown → **New project**.
3. Name it `Northern Painters` → **Create**. Wait for it to switch to it.

## 2. Turn on the two APIs

**APIs & Services → Library**, then search for and **Enable** each of:

- **Google Drive API**
- **Google Picker API**

Both. The Picker will not open without the second one, and the error it gives
does not say so.

## 3. The consent screen

**APIs & Services → OAuth consent screen**:

1. User type **External** → **Create**.
2. App name `Northern Painters`, support email and developer email: your own.
3. **Save and continue** through Scopes — add nothing here.
4. On **Test users**, click **Add users** and enter your own Google address.
   This is the one step people miss; without it Google refuses to sign you in.
5. **Save and continue** → **Back to dashboard**. Leave it in Testing.

## 4. The OAuth client ID

**APIs & Services → Credentials → Create credentials → OAuth client ID**:

1. Application type **Web application**.
2. Name: `Northern Painters web`.
3. Under **Authorised JavaScript origins**, add every address the app is open
   at — no path, no trailing slash:
   - your Netlify address, e.g. `https://northern-painters.netlify.app`
   - your own domain, if you have one
   - `http://localhost:4173` and `http://localhost:5173`, to test on this
     computer
4. **Authorised redirect URIs**: leave empty. This flow does not redirect.
5. **Create**, and copy the **Client ID**. It looks like
   `1234567890-abc123.apps.googleusercontent.com`.

> The client ID is public by design — it is sent to Google from the browser on
> every sign-in. It is not a password and does not need hiding.

## 5. The API key

**Credentials → Create credentials → API key**, then **Edit** it:

1. **Application restrictions** → **Websites**, and add the same addresses as
   above, each as `https://your-address/*`.
2. **API restrictions** → **Restrict key** → tick **Google Picker API**.
3. **Save**.

The restrictions are what make this key safe to ship in a web app: it only
works from your addresses, and only for the Picker.

## 6. Put both in the app

**Settings → Google Drive**, paste the client ID and the API key, **Save**.

The Drive buttons appear as soon as both are filled in — in the quote
builder's documents row, and on a site visit's photos. The first time you use
one, Google asks you to sign in and to allow read-only access to Drive.

Google will show an **unverified app** warning the first time. That is
expected for a project in Testing used by its own owner: **Advanced** →
**Go to Northern Painters (unsafe)**.

---

## If it does not work

| What you see | What it means |
| --- | --- |
| "Google would not accept this site" | The address you are on is not in **Authorised JavaScript origins**. It has to match exactly — `https`, no trailing slash. A Netlify deploy preview is a different address from the live site. |
| The Picker window never opens | The **Google Picker API** is not enabled, or the API key is restricted to the wrong site. |
| "Error 403: access_denied" at sign-in | Your Google address is not on the **Test users** list. |
| A file will not download | You can see it in Drive but cannot read it — usually a shortcut to somebody else's file. Open it in Drive and check. |

**Sign out of Drive** is in Settings, beside the two fields. The token is only
ever in memory, so closing the tab does the same thing.

## What it can reach

Read-only, and nothing else. The app never writes to Drive, never deletes
anything, and asks for no scope that would let it. A Google Doc, Sheet or
Slide deck is exported to PDF on the way in, since those have no file to
download.
