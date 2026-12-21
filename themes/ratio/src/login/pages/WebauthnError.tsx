// ratio · Keycloak login theme
// SPDX-FileCopyrightText: 2026 Losol AS
// SPDX-License-Identifier: MPL-2.0

/**
 * Keycloak turned the passkey down (`webauthn-error.ftl`): the response was
 * rejected, the passkey is unknown to the account, or creating one failed.
 * A dialog the user merely cancelled while signing in never gets here; the
 * passkey page handles that itself.
 *
 * Keycloak's own message for this page is a long English sentence about
 * "the operation", so the page words the situation itself and leaves that
 * message out.
 *
 * Signing in, the way out is the email code when the flow offers it (a
 * switch to that step), with retrying the passkey second. Creating a
 * passkey, there is nothing to switch to: retry leads, and a creation the
 * application asked for can be put off.
 */
import { useEffect } from "react";
import type { PageProps } from "keycloakify/login/pages/PageProps";
import type { KcContext } from "../KcContext";
import type { I18n } from "../i18n";
import { isOtpSelection, otherSelections, SELECTION_FIELD } from "../authSelections";
import { forgetPasskey, requestEmailForm, requestPasskeyAutostart } from "../passkeyFlow";

// The required action's provider id; while signing in, `execution` is the id
// of the flow step instead.
const REGISTER_ACTION_PREFIX = "webauthn-register";

export default function WebauthnError(props: PageProps<Extract<KcContext, { pageId: "webauthn-error.ftl" }>, I18n>) {
    const { kcContext, i18n, doUseDefaultCss, Template, classes } = props;
    const { url, auth, execution, isAppInitiatedAction } = kcContext;
    const { msg, msgStr } = i18n;

    const creating = isAppInitiatedAction === true || (execution ?? "").startsWith(REGISTER_ACTION_PREFIX);

    const others = otherSelections(auth?.authenticationSelections);
    const otpSelection = !creating && others.length === 1 && isOtpSelection(others[0]) ? others[0] : undefined;

    // The passkey this browser was thought to have did not get the user in.
    useEffect(() => {
        if (!creating) forgetPasskey();
    }, [creating]);

    const retry = (
        <form
            action={url.loginAction}
            method="post"
            id="kc-error-credential-form"
            onSubmit={() => {
                // Asked for by a click: the passkey page may open the dialog itself.
                if (!creating) requestPasskeyAutostart();
            }}
        >
            <input type="hidden" name={SELECTION_FIELD} value={execution} />
            <input type="hidden" name="isSetRetry" value="retry" />
            <button
                type="submit"
                id="kc-try-again"
                className={`ratio-login__btn ratio-login__btn--block ${otpSelection ? "ratio-login__btn--secondary" : "ratio-login__btn--primary"}`}
            >
                {msgStr(creating ? "ratioPasskeyCreateAgain" : "ratioPasskeyTryAgain")}
            </button>
        </form>
    );

    return (
        <Template
            kcContext={kcContext}
            i18n={i18n}
            doUseDefaultCss={doUseDefaultCss}
            classes={classes}
            displayMessage={false}
            headerNode={msg(creating ? "ratioPasskeyCreateErrorTitle" : "ratioPasskeyErrorTitle")}
        >
            <div className="ratio-login__passkey">
                <p className="ratio-login__passkey-lead">
                    {msg(creating ? "ratioPasskeyCreateErrorBody" : otpSelection ? "ratioPasskeyErrorBody" : "ratioPasskeyErrorBodyNoCode")}
                </p>
                <div className="ratio-login__buttons">
                    {otpSelection && (
                        <form action={url.loginAction} method="post" id="kc-switch-to-otp-form" onSubmit={() => requestEmailForm()}>
                            <input type="hidden" name={SELECTION_FIELD} value={otpSelection.authExecId} />
                            <button type="submit" id="kc-switch-to-otp" className="ratio-login__btn ratio-login__btn--primary ratio-login__btn--block">
                                {msgStr("ratioPasskeyEmailCode")}
                            </button>
                        </form>
                    )}
                    {retry}
                    {isAppInitiatedAction && (
                        <form action={url.loginAction} method="post" id="kc-webauthn-settings-form">
                            <button
                                type="submit"
                                id="cancelWebAuthnAIA"
                                name="cancel-aia"
                                value="true"
                                className="ratio-login__btn ratio-login__btn--secondary ratio-login__btn--block"
                            >
                                {msgStr("ratioPasskeyNotNow")}
                            </button>
                        </form>
                    )}
                </div>
                {creating && isAppInitiatedAction && <p className="ratio-login__hint">{msg("ratioPasskeyLater")}</p>}
            </div>
        </Template>
    );
}
