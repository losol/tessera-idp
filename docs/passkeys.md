# Passkeys

A passkey lets a returning user sign in with the fingerprint, face or PIN of
their device, without waiting for a code by email. It is Keycloak's WebAuthn
passwordless login; the Ratio theme gives it pages that match the rest of the
login, and the email code stays as the way in for everyone else and as the
fallback when a passkey is lost.

Nothing in this repository has to be enabled for it: the theme renders the
pages whenever a realm's flow uses the step. This page is the contract for
the realm setup, which belongs in eventuras-infra.

## How the flow has to look

The passkey step and the email code are **alternatives in the same
sub-flow**:

```text
browser (copy of the realm's browser flow)
├─ Cookie                                   ALTERNATIVE
├─ Identity Provider Redirector             ALTERNATIVE
└─ forms                                    ALTERNATIVE  (sub-flow)
   ├─ Tessera OTP                           ALTERNATIVE
   └─ WebAuthn Passwordless Authenticator   ALTERNATIVE
```

Keycloak opens such a flow on the email-code start page, whichever of the
two comes first, and tells every page of the flow which other steps the user
may switch to ("try another way"). Both steps work before the user is
identified, so both are on that list from the start.

The theme uses the list to put a **Sign in with passkey** button on the start
page, next to the realm's identity providers and the email code. The button
switches to the passkey step, whose page opens the device's passkey dialog
right away: one click from the start page to the dialog. Because the theme's
pages offer both steps themselves, Keycloak's generic *Try another way* link
and its chooser page are left out; they come back by themselves if the flow
gets a step the theme has no button for.

A realm without the passkey step keeps Tessera OTP alone, and nothing changes
for it.

## Realm setup

1. **WebAuthn Passwordless Policy** (Authentication → Policies):

   | Setting | Value | Why |
   | --- | --- | --- |
   | Relying party entity name | the realm's display name | shown by the device when creating the passkey |
   | Relying party ID | the Tessera host, e.g. `id.example.org` | passkeys are bound to it; changing it invalidates every passkey |
   | Require discoverable credential | **Yes** | the user picks the passkey before being identified, so the device must find the passkey by itself |
   | User verification requirement | **required** | fingerprint, face or PIN, not just possession |
   | Authenticator attachment | not specified | platform passkeys and security keys alike |
   | Signature algorithms | ES256, RS256 | |

2. **Browser flow**: as above, bound to the realm (or to the clients that
   should have passkeys, as a client flow override).

3. **Required action** *Webauthn Register Passwordless*: enabled, **not**
   default. Creating a passkey is offered, never forced (next section).

4. Nothing on the theme. `tessera.login-methods` (per client, see
   [themes/ratio/README.md](../themes/ratio/README.md)) takes `passkey` as
   an entry to order or emphasise it. Without the attribute the passkey
   button comes first, the providers follow, and the email code is the link
   below them.

## Offering a passkey

Keycloak has no "optional" required action, so the offer comes from the
application, at a moment of its choosing (after the first sign-in, after
something the user did that needed signing in), with Keycloak's
application-initiated action:

```text
https://<tessera-host>/realms/<realm>/protocol/openid-connect/auth
    ?client_id=…&redirect_uri=…&response_type=code&scope=openid
    &kc_action=webauthn-register-passwordless
```

The user is sent to the "Sign in faster next time?" page with *Create
passkey* and *Not now*, and comes back to the app either way. Users can also
create or remove passkeys under *Signing in* in the account console. Setting
the required action on a user from the admin console forces it at the next
sign-in, without *Not now*; keep that for cases that call for it.

## What the user sees

| Page | When |
| --- | --- |
| Start page with *Sign in with passkey* | the flow has the passkey step. The button is first in the list; it is the filled one where the client lists `passkey` first, or in a browser that has created or used a passkey here before |
| *Use your passkey*, with the device's own dialog on top | after the button. The page opens the dialog by itself; its own button is for a second try, and for a browser that only opens the dialog on a click |
| The same page with *That did not work with the passkey* | the dialog was cancelled or timed out, or the device has no passkey for this site: *Try the passkey again*, or *Get a code by email*, which opens the email form directly |
| *That did not work with the passkey* (own page) | Keycloak turned the passkey down, for instance one that was removed from the account: *Get a code by email* first, *Try the passkey again* second |
| *Sign in faster next time?* | creating a passkey, with *Not now* when the app asked for it |
| *The passkey was not created* | the device could not create it: *Try again*, and *Not now* when the app asked for it |
| *How do you want to sign in?* | Keycloak's chooser, only on a flow with a step the theme has no button for |

The WebAuthn calls are Keycloak's own scripts, loaded from the theme
resources. Keycloak's script asks for a name for the new passkey with a
browser `prompt()`; the theme answers it with the default label (`Passkey`,
or `Passnøkkel` on an nb realm), so the user sees the device's dialog only.

The theme keeps three small flags in the browser to carry a choice from one
page to the next: "start the passkey now" and "open the email form" for the
length of the tab, and "this browser has a passkey" until a passkey try
fails. None holds anything about the user, and the flow works without them
(private mode, blocked site data), with one more click.

## Limits

- **The passkey is bound to the Tessera host**, not the application's. That
  is right, since the sign-in happens there, and it works from a mobile app
  through the system browser. Moving Tessera to another host invalidates
  every passkey.
- **The email code remains.** A passkey makes signing in faster and
  phishing-resistant for that user, but the account is still reachable with
  a code to its email address.
- **Autofill (conditional UI)**, where the browser suggests the passkey in
  the email field with no button at all, is Keycloak's `passkeys` feature.
  It is a later step, once that feature is stable in the Keycloak version
  this image runs.
- **Opening the dialog without a click** is up to the browser. Where a
  browser refuses, the user is left on *Use your passkey* with its button,
  one click more and no error.
- Verified in the theme's smoke suite (`themes/ratio`, `npm run test:smoke`)
  against page mocks, and by hand against a local Keycloak 26.8 with
  Chromium's virtual authenticator: a first-time user without a passkey,
  creating one, signing in with it, a passkey removed from the account, and
  a creation the device refused. A run on real devices, Safari on iOS and
  Android in particular, is still needed before enabling it on a realm.
