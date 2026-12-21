// ratio · Keycloak login theme
// SPDX-FileCopyrightText: 2026 Losol AS
// SPDX-License-Identifier: MPL-2.0

/**
 * Email-entry page for the passwordless login flow (custom page
 * `login-tessera-otp-start.ftl`, rendered by the tessera-otp authenticator).
 *
 * Default layout (no `tessera.login-methods` on the client): the identity
 * providers (ordered by guiOrder) are the primary choice, and the email
 * one-time-code path is secondary — a text link ("Log in with a one-time code")
 * swaps the providers for the email form, with a link back to them, so the
 * form has the page to itself once the email code is chosen.
 *
 * When the client lists its login methods (see ../loginMethods.ts), only those
 * are offered, all on the same page, and the first one leads: a lead provider
 * gets the filled primary button, a lead `otp` puts the open email form on top
 * with the providers below the divider.
 *
 * On a flow with a passkey step (docs/passkeys.md) the passkey is one more
 * button in that list: first by default, or where the client lists `passkey`.
 * It is a switch to the passkey step ("try another way", see
 * ../authSelections.ts), which then opens the device dialog by itself. The
 * button is filled when it leads the client's list, or, by default, in a
 * browser that has created or used a passkey here before.
 *
 * The form POSTs a single `email` field to `url.loginAction` — that field name
 * is the contract the Java authenticator reads, so it must not change.
 */
import { useState, useRef, useEffect } from "react";
import { kcSanitize } from "keycloakify/lib/kcSanitize";
import type { PageProps } from "keycloakify/login/pages/PageProps";
import { Button } from "@eventuras/ratio-ui/core/Button";
import { Input } from "@eventuras/ratio-ui/forms";
import { Label } from "@eventuras/ratio-ui/forms";
import type { KcContext } from "../KcContext";
import { passkeySelection, SELECTION_FIELD } from "../authSelections";
import { resolveLoginMethods, type Provider } from "../loginMethods";
import {
    clearEmailFormRequest,
    clearPasskeyAutostart,
    emailFormRequested,
    passkeyRemembered,
    requestPasskeyAutostart
} from "../passkeyFlow";
import { PasskeyIcon } from "../PasskeyIcon";
import { ProviderIcon } from "../ProviderIcon";
import type { I18n } from "../i18n";

// Side-effect import: registers the <altcha-widget> custom element (v3). v3 ships
// no JSX typings, so the element is declared in altcha-widget.d.ts. The widget runs
// in self-contained mode from the `challenge` attribute (no challenge server).
import "altcha";
// Register the Norwegian (Bokmål) widget locale. The widget auto-detects the
// language from <html lang>, which Keycloak sets when the realm serves nb.
import "altcha/i18n/nb";

/** A button on the page: the passkey or an identity provider. */
type Choice = { kind: "passkey" } | { kind: "idp"; provider: Provider };

export default function LoginTesseraOtpStart(
    props: PageProps<Extract<KcContext, { pageId: "login-tessera-otp-start.ftl" }>, I18n>
) {
    const { kcContext, i18n, doUseDefaultCss, Template, classes } = props;

    const { social, client, url, messagesPerField, altchaChallenge, auth } = kcContext;

    const { msg, msgStr } = i18n;

    const hasError = messagesPerField.existsError("email");

    // The passkey step, when the flow has one the user may switch to.
    const passkey = passkeySelection(auth?.authenticationSelections);
    // Whether a passkey was created or used in this browser before. Read once.
    const [passkeyKnown] = useState(passkeyRemembered);

    // null → default page (passkey if offered, every realm provider, email
    // code behind the link).
    const methods = resolveLoginMethods(client.attributes, social?.providers, passkey !== undefined);
    const lead = methods?.[0];
    const leadIsOtp = lead?.kind === "otp";
    const offersOtp = methods === null || methods.some(m => m.kind === "otp");
    // The buttons: everything but the email code, in order.
    const choices: Choice[] =
        methods === null
            ? [
                  ...(passkey !== undefined ? [{ kind: "passkey" as const }] : []),
                  ...(social?.providers ?? []).map(provider => ({ kind: "idp" as const, provider }))
              ]
            : methods.flatMap(m => (m.kind === "otp" ? [] : [m]));
    // The filled button: the client's first method, or by default the passkey
    // for someone who has one here.
    const leadChoice: Choice | undefined =
        methods === null ? (passkeyKnown ? choices.find(c => c.kind === "passkey") : undefined) : lead?.kind === "otp" ? undefined : lead;
    const hasChoices = choices.length !== 0;

    // The email path is secondary unless it leads; reveal it on demand. Open it
    // straight away when it leads, when there is nothing else to offer, when a
    // submitted email errored, or when the user asked for the email code on a
    // passkey page.
    const [showEmailForm, setShowEmailForm] = useState(
        () => leadIsOtp || !hasChoices || hasError || (offersOtp && emailFormRequested())
    );
    // One-shot flags from the passkey pages: both are spent once this page is up.
    useEffect(() => {
        clearEmailFormRequest();
        clearPasskeyAutostart();
    }, []);
    const [isSubmitDisabled, setIsSubmitDisabled] = useState(false);

    // ALTCHA (when enabled): the widget reads the pre-generated challenge from
    // its `challenge` attribute and runs the proof-of-work. v3 has no `auto`
    // HTML attribute, so trigger verify() programmatically to solve on load
    // (invisible — no checkbox click). The checkbox stays as a manual fallback.
    const altchaRef = useRef<HTMLElement | null>(null);
    useEffect(() => {
        // The widget is inside the (initially hidden) email form, so depend on
        // showEmailForm too — the effect must re-run once the form is revealed
        // and the element is actually mounted, otherwise it never auto-solves.
        if (!altchaChallenge || !showEmailForm) return;
        // v3 needs the challenge as a parsed object: a JSON string set via the
        // React property isn't auto-parsed, so verify() can't solve it. Parse
        // once up front — a malformed challenge is unsolvable, so bail.
        let parsedChallenge: unknown;
        try {
            parsedChallenge = JSON.parse(altchaChallenge);
        } catch {
            return;
        }
        const el = altchaRef.current as
            | (HTMLElement & {
                  verify?: () => void;
                  configure?: (opts: { challenge: unknown }) => void;
                  getState?: () => string;
              })
            | null;
        if (!el) return;
        let cancelled = false;
        let configured = false;
        let tries = 0;
        let timer: number | undefined;
        const tick = () => {
            if (cancelled || el.getState?.() === "verified") return;
            // Feed the parsed challenge through configure(), then verify() runs
            // the proof-of-work — no checkbox click needed.
            if (!configured && typeof el.configure === "function") {
                el.configure({ challenge: parsedChallenge });
                configured = true;
            }
            el.verify?.();
            // Retry briefly in case the element hadn't finished upgrading on the
            // first tick. Keep the single latest timer id so cleanup cancels it.
            if (++tries < 8) timer = window.setTimeout(tick, 400);
        };
        timer = window.setTimeout(tick, 150);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [altchaChallenge, showEmailForm]);

    const buttonClass = (choice: Choice) =>
        choice === leadChoice ? "ratio-login__social-btn ratio-login__social-btn--lead" : "ratio-login__social-btn";

    const choiceList = hasChoices && (
        <div id="kc-social-providers" className="ratio-login__social">
            <ul className="ratio-login__social-list">
                {choices.map(choice =>
                    choice.kind === "passkey" ? (
                        <li key="passkey">
                            {/* Switching step is a POST; the flag tells the passkey page to start at once. */}
                            <form
                                id="kc-passkey-form"
                                action={url.loginAction}
                                method="post"
                                className="ratio-login__switch"
                                onSubmit={() => requestPasskeyAutostart()}
                            >
                                <input type="hidden" name={SELECTION_FIELD} value={passkey?.authExecId} />
                                <button type="submit" id="kc-passkey" className={buttonClass(choice)}>
                                    <PasskeyIcon />
                                    <span>{msgStr("ratioPasskeyLogin")}</span>
                                </button>
                            </form>
                            {choice === leadChoice && <p className="ratio-login__hint">{msg("ratioPasskeyHint")}</p>}
                        </li>
                    ) : (
                        <li key={`idp-${choice.provider.alias}`}>
                            <a id={`social-${choice.provider.alias}`} href={choice.provider.loginUrl} className={buttonClass(choice)}>
                                <ProviderIcon providerId={choice.provider.providerId} alias={choice.provider.alias} />
                                <span>{msgStr("tesseraContinueWith", choice.provider.displayName)}</span>
                            </a>
                        </li>
                    )
                )}
            </ul>
        </div>
    );

    const emailForm = (
        <form
            id="kc-email-form"
            className="ratio-login__form"
            onSubmit={() => {
                setIsSubmitDisabled(true);
                return true;
            }}
            action={url.loginAction}
            method="post"
        >
            <div className="ratio-login__field">
                <Label htmlFor="email">{msg("tesseraOtpEmailInstruction")}</Label>
                <Input
                    className="ratio-login__input"
                    id="email"
                    name="email"
                    type="email"
                    autoFocus
                    autoComplete="email"
                    inputMode="email"
                    aria-invalid={hasError}
                    aria-describedby={hasError ? "email-error" : undefined}
                />
                {hasError && (
                    <span
                        id="email-error"
                        className="ratio-login__field-error"
                        aria-live="polite"
                        dangerouslySetInnerHTML={{
                            __html: kcSanitize(messagesPerField.getFirstError("email"))
                        }}
                    />
                )}
            </div>

            {/* ALTCHA captcha — only when the authenticator supplied a
                challenge (i.e. an HMAC key is configured). Its hidden `altcha`
                field is submitted with `email`. Absent → no widget, so the
                no-captcha case + smoke still render. */}
            {altchaChallenge && (
                <div className="ratio-login__altcha">
                    <altcha-widget ref={altchaRef} challenge={altchaChallenge} name="altcha" />
                </div>
            )}

            <Button disabled={isSubmitDisabled} variant="primary" block name="login" id="kc-login" type="submit">
                {msgStr("doSubmit")}
            </Button>
        </form>
    );

    return (
        <Template
            kcContext={kcContext}
            i18n={i18n}
            doUseDefaultCss={doUseDefaultCss}
            classes={classes}
            // The field error is shown inline under the email input; when this
            // client hides the email form, let the Template show it instead.
            displayMessage={!hasError || !offersOtp}
            headerNode={msg("tesseraOtpEmailTitle")}
        >
            <div id="kc-form">
                <div id="kc-form-wrapper">
                    {leadIsOtp ? (
                        <>
                            {emailForm}
                            {hasChoices && (
                                <div className="ratio-login__alternatives">
                                    <div className="ratio-login__divider">{msg("tesseraOtpOr")}</div>
                                    {choiceList}
                                </div>
                            )}
                        </>
                    ) : showEmailForm ? (
                        // The email code, chosen: the form alone, and a way
                        // back to the other methods when there are any.
                        <>
                            {emailForm}
                            {hasChoices && (
                                <div className="ratio-login__otp">
                                    <button
                                        type="button"
                                        id="kc-other-ways"
                                        className="ratio-login__textlink"
                                        onClick={() => setShowEmailForm(false)}
                                    >
                                        {msgStr("tesseraOtpOtherWays")}
                                    </button>
                                </div>
                            )}
                        </>
                    ) : (
                        <>
                            {choiceList}
                            {offersOtp && (
                                <div className="ratio-login__otp">
                                    {hasChoices && (
                                        <div className="ratio-login__divider">{msg("tesseraOtpOr")}</div>
                                    )}
                                    <button
                                        type="button"
                                        className="ratio-login__textlink"
                                        onClick={() => setShowEmailForm(true)}
                                    >
                                        {msgStr("tesseraOtpUseCode")}
                                    </button>
                                </div>
                            )}
                        </>
                    )}
                </div>
            </div>
        </Template>
    );
}
