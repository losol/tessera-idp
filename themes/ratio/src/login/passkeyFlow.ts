// ratio · Keycloak login theme
// SPDX-FileCopyrightText: 2026 Losol AS
// SPDX-License-Identifier: MPL-2.0

/**
 * Small pieces of browser state that carry the user's choice across the page
 * loads of the passkey flow (docs/passkeys.md). Keycloak renders each step as
 * its own page, so the theme has no other way to know what was clicked on the
 * previous one.
 *
 * - "start the passkey now" (session): set when the user picks the passkey on
 *   the start page, so the passkey page opens the device dialog by itself
 *   instead of asking for the same click again.
 * - "open the email form" (session): set when the user picks the email code
 *   on a passkey page, so the start page opens the form instead of the list.
 * - "this browser has a passkey" (local): set when a passkey was created or
 *   used here, so the start page can make the passkey the filled button.
 *   Only a hint: no secret, and the page works the same when it is missing.
 *
 * Storage may be unavailable (private mode, blocked site data); every access
 * is guarded and the flow then simply asks for the extra click.
 */

const AUTOSTART_KEY = "ratio.passkey.autostart";
const EMAIL_FORM_KEY = "ratio.otp.open";
const KNOWN_KEY = "ratio.passkey.known";

function storage(kind: "session" | "local"): Storage | undefined {
    try {
        return kind === "session" ? window.sessionStorage : window.localStorage;
    } catch {
        return undefined;
    }
}

function set(kind: "session" | "local", key: string): void {
    try {
        storage(kind)?.setItem(key, "1");
    } catch {
        // Full or blocked storage: the flow works without the flag.
    }
}

function has(kind: "session" | "local", key: string): boolean {
    try {
        return storage(kind)?.getItem(key) === "1";
    } catch {
        return false;
    }
}

function clear(kind: "session" | "local", key: string): void {
    try {
        storage(kind)?.removeItem(key);
    } catch {
        // Nothing to clear.
    }
}

/** The user picked the passkey: the passkey page should start it right away. */
export const requestPasskeyAutostart = () => set("session", AUTOSTART_KEY);
export const passkeyAutostartRequested = () => has("session", AUTOSTART_KEY);
export const clearPasskeyAutostart = () => clear("session", AUTOSTART_KEY);

/** The user picked the email code: the start page should open the form. */
export const requestEmailForm = () => set("session", EMAIL_FORM_KEY);
export const emailFormRequested = () => has("session", EMAIL_FORM_KEY);
export const clearEmailFormRequest = () => clear("session", EMAIL_FORM_KEY);

/** A passkey was created or used in this browser. */
export const rememberPasskey = () => set("local", KNOWN_KEY);
export const passkeyRemembered = () => has("local", KNOWN_KEY);
export const forgetPasskey = () => clear("local", KNOWN_KEY);
