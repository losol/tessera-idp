// ratio · Keycloak login theme
// SPDX-FileCopyrightText: 2026 Losol AS
// SPDX-License-Identifier: MPL-2.0

/**
 * Keycloak's "try another way" list, `auth.authenticationSelections`: the
 * alternatives of the current flow step the user may switch to by POSTing
 * `authenticationExecution=<authExecId>` to the login action.
 *
 * Only steps Keycloak allows at this point are listed. The passkey step
 * (WebAuthn passwordless) and the email code (tessera-otp) both work before
 * the user is identified, so when they are alternatives in the flow, both are
 * listed on every page of it, whichever of them Keycloak shows first
 * (see docs/passkeys.md).
 */
import type { AuthenticationSelection } from "./KcContext";

/** The form field Keycloak reads the chosen alternative from. */
export const SELECTION_FIELD = "authenticationExecution";

// Keycloak's credential metadata for the WebAuthn passwordless step.
const PASSKEY_ICON_CLASS = "kcAuthenticatorWebAuthnPasswordlessClass";
const PASSKEY_DISPLAY_NAME = "webauthn-passwordless-display-name";

// The tessera-otp authenticator has no credential type, so Keycloak lists it
// under its provider id: `<provider id>-display-name`.
const OTP_DISPLAY_NAME = "tessera-otp-display-name";

export function isOtpSelection(selection: AuthenticationSelection): boolean {
    return selection.displayName === OTP_DISPLAY_NAME;
}

export function isPasskeySelection(selection: AuthenticationSelection): boolean {
    return selection.iconCssClass === PASSKEY_ICON_CLASS || selection.displayName === PASSKEY_DISPLAY_NAME;
}

/** The passkey step, when the user may switch to it. */
export function passkeySelection(selections: AuthenticationSelection[] | undefined): AuthenticationSelection | undefined {
    return selections?.find(isPasskeySelection);
}

/** The other steps the user may switch to, in Keycloak's order. */
export function otherSelections(selections: AuthenticationSelection[] | undefined): AuthenticationSelection[] {
    return selections?.filter(s => !isPasskeySelection(s)) ?? [];
}

/**
 * Whether the theme's own pages already offer every alternative, so
 * Keycloak's generic "try another way" link would only repeat them.
 */
export function themeOffersAll(selections: AuthenticationSelection[] | undefined): boolean {
    return selections !== undefined && selections.every(s => isPasskeySelection(s) || isOtpSelection(s));
}
