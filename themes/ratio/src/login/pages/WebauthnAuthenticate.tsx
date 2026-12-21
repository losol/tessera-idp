// ratio · Keycloak login theme
// SPDX-FileCopyrightText: 2026 Losol AS
// SPDX-License-Identifier: MPL-2.0

/**
 * The passkey step (`webauthn-authenticate.ftl`): "use your passkey".
 *
 * The user gets here by picking the passkey on the start page (a switch to
 * this step, see ../authSelections.ts), so the page does one thing. Arriving
 * from that click it opens the device's passkey dialog by itself; the button
 * stays for a second try, and for browsers that only open the dialog on a
 * click. The way to the email code is always shown, so nobody without a
 * passkey is stuck here.
 *
 * The WebAuthn call is Keycloak's own script, loaded from the theme
 * resources; the hidden `webauth` form and its fields are that script's
 * contract and must keep their ids. The page calls the script's parts itself
 * rather than its one-shot entry point, to tell a cancelled dialog (the user
 * stays here and can try again or take the email code) from a signed
 * response (posted to Keycloak).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { PageProps } from "keycloakify/login/pages/PageProps";
import type { KcContext } from "../KcContext";
import type { I18n } from "../i18n";
import { isOtpSelection, otherSelections, SELECTION_FIELD } from "../authSelections";
import {
    clearPasskeyAutostart,
    forgetPasskey,
    passkeyAutostartRequested,
    rememberPasskey,
    requestEmailForm
} from "../passkeyFlow";
import { PasskeyIcon } from "../PasskeyIcon";

const AUTH_BUTTON_ID = "authenticateWebAuthnButton";

/** The parts of Keycloak's `webauthnAuthenticate.js` the page uses. */
type KeycloakWebauthn = {
    authenticateByWebAuthn: (input: Record<string, unknown>) => Promise<void>;
    getAllowCredentials?: () => unknown[];
    doAuthenticate?: (input: Record<string, unknown>) => Promise<unknown> | undefined;
    returnSuccess?: (result: unknown) => void;
};

type State = "idle" | "waiting" | "failed" | "unsupported";

export default function WebauthnAuthenticate(
    props: PageProps<Extract<KcContext, { pageId: "webauthn-authenticate.ftl" }>, I18n>
) {
    const { kcContext, i18n, doUseDefaultCss, Template, classes } = props;
    const { url, auth, authenticators, isUserIdentified, challenge, userVerification, rpId, createTimeout } = kcContext;
    const { msg, msgStr } = i18n;

    const [state, setState] = useState<State>("idle");
    const running = useRef(false);

    const authenticate = useCallback(
        async (startedByPage: boolean) => {
            if (running.current) return;
            if (!window.PublicKeyCredential) {
                setState("unsupported");
                return;
            }
            running.current = true;
            setState("waiting");
            try {
                const script: KeycloakWebauthn = await import(
                    /* @vite-ignore */ new URL(`${url.resourcesPath}/js/webauthnAuthenticate.js`, document.baseURI).href
                );
                const input = {
                    isUserIdentified: String(isUserIdentified) === "true",
                    challenge,
                    userVerification,
                    rpId,
                    // A number in Keycloak's own page; 0 means no timeout.
                    createTimeout: Number(createTimeout) || 0,
                    errmsg: msgStr("webauthn-unsupported-browser-text")
                };
                if (script.doAuthenticate === undefined || script.returnSuccess === undefined) {
                    // An older script without the parts: its entry point posts
                    // the outcome, good or bad, to Keycloak.
                    await script.authenticateByWebAuthn(input);
                    return;
                }
                const allowCredentials = input.isUserIdentified ? (script.getAllowCredentials?.() ?? []) : [];
                const result = await script.doAuthenticate({ ...input, allowCredentials });
                if (!result) throw new Error("No passkey response");
                rememberPasskey();
                // Fills the hidden form and submits it; the page is left.
                script.returnSuccess(result);
            } catch (error) {
                // Cancelled, timed out, or no passkey on this device. A dialog
                // the page opened itself may also have been refused by the
                // browser for lack of a click, so that case stays quiet: the
                // button is right there.
                console.info("Passkey sign-in did not complete:", error);
                forgetPasskey();
                running.current = false;
                setState(startedByPage ? "idle" : "failed");
            }
        },
        [url.resourcesPath, isUserIdentified, challenge, userVerification, rpId, createTimeout, msgStr]
    );

    // A try that failed disabled the button for a while, which drops the
    // keyboard focus; put it back where the next step is.
    useEffect(() => {
        if (state === "failed") document.getElementById(AUTH_BUTTON_ID)?.focus();
    }, [state]);

    // Picked on the start page: go straight to the device dialog, once.
    useEffect(() => {
        if (!passkeyAutostartRequested()) return;
        clearPasskeyAutostart();
        void authenticate(true);
    }, []);

    // Switching to the email code: one other step posts straight to it, more
    // than one goes through Keycloak's chooser.
    const others = otherSelections(auth?.authenticationSelections);
    const single = others.length === 1 ? others[0] : undefined;
    const toEmailCode = single !== undefined && isOtpSelection(single);

    return (
        <Template
            kcContext={kcContext}
            i18n={i18n}
            doUseDefaultCss={doUseDefaultCss}
            classes={classes}
            headerNode={msg("ratioPasskeyUseTitle")}
        >
            {/* Keycloak's script fills these and submits the form. */}
            <form id="webauth" action={url.loginAction} method="post">
                <input type="hidden" id="clientDataJSON" name="clientDataJSON" />
                <input type="hidden" id="authenticatorData" name="authenticatorData" />
                <input type="hidden" id="signature" name="signature" />
                <input type="hidden" id="credentialId" name="credentialId" />
                <input type="hidden" id="userHandle" name="userHandle" />
                <input type="hidden" id="error" name="error" />
            </form>
            {/* With an identified user, the script limits the call to their keys. */}
            {authenticators && (
                <form id="authn_select">
                    {authenticators.authenticators.map(authenticator => (
                        <input key={authenticator.credentialId} type="hidden" name="authn_use_chk" value={authenticator.credentialId} />
                    ))}
                </form>
            )}

            <div id="kc-form-webauthn" className="ratio-login__passkey">
                <div className="ratio-login__passkey-mark">
                    <PasskeyIcon size={26} className="" />
                </div>
                <p className="ratio-login__passkey-lead">{msg("ratioPasskeyUseLead")}</p>

                {state === "failed" && (
                    <div id="kc-passkey-failed" className="ratio-login__alert ratio-login__alert--warning" role="alert">
                        {msg(toEmailCode ? "ratioPasskeyFailed" : "ratioPasskeyFailedNoCode")}
                    </div>
                )}
                {state === "unsupported" && (
                    <div id="kc-passkey-unsupported" className="ratio-login__alert ratio-login__alert--warning" role="alert">
                        {msg("webauthn-unsupported-browser-text")}
                    </div>
                )}

                <div className="ratio-login__buttons">
                    <button
                        type="button"
                        id={AUTH_BUTTON_ID}
                        autoFocus
                        disabled={state === "waiting" || state === "unsupported"}
                        aria-busy={state === "waiting"}
                        className="ratio-login__btn ratio-login__btn--primary ratio-login__btn--block"
                        onClick={() => void authenticate(false)}
                    >
                        {msgStr(
                            state === "waiting" ? "ratioPasskeyWaiting" : state === "failed" ? "ratioPasskeyTryAgain" : "ratioPasskeyLogin"
                        )}
                    </button>
                    {single !== undefined && (
                        <form
                            id="kc-switch-to-otp-form"
                            action={url.loginAction}
                            method="post"
                            onSubmit={() => {
                                if (toEmailCode) requestEmailForm();
                            }}
                        >
                            <input type="hidden" name={SELECTION_FIELD} value={single.authExecId} />
                            <button type="submit" id="kc-switch-to-otp" className="ratio-login__btn ratio-login__btn--secondary ratio-login__btn--block">
                                {msgStr(toEmailCode ? "ratioPasskeyEmailCode" : "ratioPasskeyOtherWay")}
                            </button>
                        </form>
                    )}
                    {others.length > 1 && (
                        <form id="kc-switch-to-otp-form" action={url.loginAction} method="post">
                            <input type="hidden" name="tryAnotherWay" value="on" />
                            <button type="submit" id="kc-switch-to-otp" className="ratio-login__btn ratio-login__btn--secondary ratio-login__btn--block">
                                {msgStr("ratioPasskeyOtherWay")}
                            </button>
                        </form>
                    )}
                </div>
            </div>
        </Template>
    );
}
