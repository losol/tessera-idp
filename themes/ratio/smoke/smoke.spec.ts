/**
 * Headless smoke test for the login theme. For every custom login pageId it
 * mounts the real <KcPage> (via smoke/entry.tsx served by `vite preview` from a
 * production-mode Vite build), then asserts the page rendered non-blank with zero console errors
 * and zero uncaught page errors. Guards against the "blank white login page"
 * class of runtime-render regressions that a JAR build cannot catch.
 */
import { readFile } from "node:fs/promises";
import { test, expect, type Page } from "@playwright/test";

const PAGE_IDS = [
    "login.ftl",
    "login-tessera-otp-start.ftl",
    "login-tessera-otp-code.ftl",
    "login-update-profile.ftl",
    "error.ftl",
    "webauthn-authenticate.ftl",
    "webauthn-register.ftl",
    "webauthn-error.ftl",
    "select-authenticator.ftl"
];

// `null` = realm default locale; "nb" exercises Keycloak's Norwegian Bokmål
// tag, which keycloakify's built-in default set does not know (it uses "no").
// A missing "nb" registration throws during async translation loading and
// blanks the page, so this is the key regression case to guard.
const LOCALES = [null, "nb"];

for (const pageId of PAGE_IDS) {
    for (const locale of LOCALES) {
        const label = locale === null ? "default locale" : `locale=${locale}`;

        test(`renders ${pageId} (${label}) without errors`, async ({ page }) => {
            const errors: string[] = [];

            page.on("console", msg => {
                if (msg.type() === "error") {
                    errors.push(`console.error: ${msg.text()}`);
                }
            });
            page.on("pageerror", err => {
                errors.push(`pageerror: ${err.message}`);
            });

            const query = new URLSearchParams({ pageId });
            if (locale !== null) {
                query.set("locale", locale);
            }
            await page.goto(`/smoke/index.html?${query.toString()}`);

            // Wait for the React tree (lazy chunks + Suspense) to settle. Use the
            // Template card, which is present on every page (the Tessera OTP page
            // keeps its submit button behind a "use a one-time code" toggle, so
            // #kc-login is not always rendered up front).
            await expect(page.locator(".ratio-login__card")).toBeVisible({ timeout: 10000 });

            // Allow the async translation load (prI18n_currentLanguage) to run;
            // a missing language registration throws here, not on first render.
            await page.waitForTimeout(500);

            const rootText = (await page.locator("#root").innerText()).trim();
            expect(rootText.length, "root should not be blank").toBeGreaterThan(0);

            // The page must be actually visible, not just present in the DOM.
            // Ratio's base CSS sets `html { opacity: 0 }` until a data-theme is
            // applied; without it the page renders but stays invisible (which
            // Playwright's toBeVisible does not catch, as it ignores opacity).
            const htmlOpacity = await page.evaluate(
                () => getComputedStyle(document.documentElement).opacity
            );
            expect(htmlOpacity, `<html> must be visible for ${pageId} (${label})`).toBe("1");

            expect(errors, `unexpected console/page errors for ${pageId} (${label})`).toEqual([]);
        });
    }
}

// Per-client login methods on the Tessera OTP start page, driven by the
// client attribute `tessera.login-methods` (smoke/entry.tsx `?methods=`). The
// mock realm offers Vipps, GitHub, Google and Apple. `lead` is the element
// that must come first and be emphasised; `absent` must not be rendered at all.
const LOGIN_METHOD_CASES: {
    methods: string | null;
    providers: string[];
    lead: string | null;
    emailForm: "open" | "link" | "none";
}[] = [
    // Attribute absent → unchanged default (doktorinord): all providers, no lead.
    { methods: null, providers: ["vipps", "github", "google", "apple"], lead: null, emailForm: "link" },
    { methods: "google,apple,otp", providers: ["google", "apple"], lead: "#social-google", emailForm: "link" },
    { methods: "github", providers: ["github"], lead: "#social-github", emailForm: "none" },
    { methods: "otp", providers: [], lead: "#kc-email-form", emailForm: "open" },
    { methods: "otp,github", providers: ["github"], lead: "#kc-email-form", emailForm: "open" },
    { methods: "github, otp", providers: ["github"], lead: "#social-github", emailForm: "link" },
    { methods: "github,vipps", providers: ["github", "vipps"], lead: "#social-github", emailForm: "none" },
    // Unknown entries are ignored; nothing renderable falls back to the default.
    { methods: "passkey,otp", providers: [], lead: "#kc-email-form", emailForm: "open" },
    { methods: "passkey", providers: ["vipps", "github", "google", "apple"], lead: null, emailForm: "link" }
];

for (const c of LOGIN_METHOD_CASES) {
    test(`login-tessera-otp-start.ftl offers methods=${c.methods ?? "(absent)"}`, async ({ page }) => {
        const query = new URLSearchParams({ pageId: "login-tessera-otp-start.ftl" });
        if (c.methods !== null) query.set("methods", c.methods);
        await page.goto(`/smoke/index.html?${query.toString()}`);
        await expect(page.locator(".ratio-login__card")).toBeVisible({ timeout: 10000 });

        const rendered = await page
            .locator(".ratio-login__social-btn")
            .evaluateAll(els => els.map(el => el.id.replace(/^social-/, "")));
        expect(rendered, "providers, in order").toEqual(c.providers);

        const leads = page.locator(".ratio-login__social-btn--lead");
        await expect(leads).toHaveCount(c.lead?.startsWith("#social-") ? 1 : 0);

        await expect(page.locator("#kc-email-form")).toHaveCount(c.emailForm === "open" ? 1 : 0);
        await expect(page.locator(".ratio-login__textlink")).toHaveCount(c.emailForm === "link" ? 1 : 0);

        // Google, Apple and GitHub carry a brand mark; Vipps (generic OIDC) does not.
        const withIcon = await page
            .locator(".ratio-login__social-btn:has(.ratio-login__social-icon)")
            .evaluateAll(els => els.map(el => el.id.replace(/^social-/, "")));
        expect(withIcon, "providers with an icon").toEqual(c.providers.filter(p => p !== "vipps"));
        // Every button is labelled "Continue with <provider>".
        for (const p of c.providers) {
            await expect(page.locator(`#social-${p}`)).toContainText(/^Continue with /);
        }

        // A leading Google keeps its mark on a white badge (brand guideline).
        if (c.lead === "#social-google") {
            await expect(page.locator("#social-google .ratio-login__social-icon--badge")).toHaveCSS("background-color", "rgb(255, 255, 255)");
        }

        if (c.lead !== null) {
            // The lead comes first in the form wrapper.
            const first = page.locator("#kc-form-wrapper > :first-child");
            await expect(first.locator(c.lead).or(first.and(page.locator(c.lead)))).toHaveCount(1);
        }
    });
}

// Choosing the email code gives the form the page to itself: the providers go,
// a link brings them back. A leading email code keeps the providers below it.
test("login-tessera-otp-start.ftl shows the email form alone once chosen", async ({ page }) => {
    await page.goto("/smoke/index.html?pageId=login-tessera-otp-start.ftl");
    await expect(page.locator(".ratio-login__card")).toBeVisible({ timeout: 10000 });
    await expect(page.locator(".ratio-login__social-btn")).toHaveCount(4);

    await page.locator(".ratio-login__textlink").click();
    await expect(page.locator("#kc-email-form")).toHaveCount(1);
    await expect(page.locator("#email")).toBeFocused();
    await expect(page.locator(".ratio-login__social-btn")).toHaveCount(0);
    await expect(page.locator(".ratio-login__divider")).toHaveCount(0);

    await page.locator("#kc-other-ways").click();
    await expect(page.locator("#kc-email-form")).toHaveCount(0);
    await expect(page.locator(".ratio-login__social-btn")).toHaveCount(4);
    await expect(page.locator(".ratio-login__textlink")).toHaveText("Log in with a one-time code");
});

test("login-tessera-otp-start.ftl keeps the providers under a leading email form", async ({ page }) => {
    await page.goto("/smoke/index.html?pageId=login-tessera-otp-start.ftl&methods=otp,github");
    await expect(page.locator("#kc-email-form")).toHaveCount(1);
    await expect(page.locator("#social-github")).toHaveCount(1);
    await expect(page.locator("#kc-other-ways")).toHaveCount(0);
});

// A generic OIDC provider may carry any alias Keycloak accepts, including one
// that collides with an object property; it must render as a plain button.
test("login-tessera-otp-start.ftl renders a provider aliased __proto__", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", err => errors.push(err.message));
    await page.goto("/smoke/index.html?pageId=login-tessera-otp-start.ftl&providers=__proto__,constructor");
    await expect(page.locator(".ratio-login__card")).toBeVisible({ timeout: 10000 });
    await expect(page.locator("#social-__proto__")).toContainText("Continue with __proto__");
    await expect(page.locator("#social-__proto__ .ratio-login__social-icon")).toHaveCount(0);
    await expect(page.locator("#social-constructor .ratio-login__social-icon")).toHaveCount(0);
    expect(errors).toEqual([]);
});

// Discord carries a brand mark too, matched on the alias when the realm's
// provider id is something else.
test("login-tessera-otp-start.ftl gives a Discord provider its mark", async ({ page }) => {
    await page.goto("/smoke/index.html?pageId=login-tessera-otp-start.ftl&providers=discord");
    await expect(page.locator(".ratio-login__card")).toBeVisible({ timeout: 10000 });
    await expect(page.locator("#social-discord")).toContainText("Continue with discord");
    await expect(page.locator("#social-discord .ratio-login__social-icon")).toHaveCount(1);
});

// Error page: the time is always shown; the trace id only when Keycloak set
// one (tracing enabled), and then it is the reference support looks up.
for (const traceId of [null, "4c2aec90375e5ef6c3ecc0a3ac7d87fe"]) {
    test(`error.ftl shows a support reference (traceId ${traceId === null ? "absent" : "present"})`, async ({ page }) => {
        const query = new URLSearchParams({ pageId: "error.ftl" });
        if (traceId !== null) query.set("traceId", traceId);
        await page.goto(`/smoke/index.html?${query.toString()}`);
        await expect(page.locator(".ratio-login__card")).toBeVisible({ timeout: 10000 });

        const reference = page.locator(".ratio-login__error-reference");
        await expect(reference).toContainText(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC/);
        if (traceId === null) {
            await expect(page.locator("#traceId")).toHaveCount(0);
        } else {
            await expect(page.locator("#traceId")).toHaveText(traceId);
        }
    });
}

// Per-client Ratio theme, driven by the client attributes `ratio.theme` and
// `ratio.color-scheme` (smoke/entry.tsx `?theme=` / `?scheme=`). Each case
// checks the attributes written on <html> and that the theme's tokens
// actually reached the page (its surface colour differs from the default).
const THEME_CASES: {
    theme: string | null;
    scheme: string | null;
    dataTheme: string;
    dataColorScheme: string;
}[] = [
    // Absent → the standard light theme, as before.
    { theme: null, scheme: null, dataTheme: "light", dataColorScheme: "light" },
    { theme: null, scheme: "dark", dataTheme: "dark", dataColorScheme: "dark" },
    { theme: "standard", scheme: "light", dataTheme: "light", dataColorScheme: "light" },
    { theme: "bureau", scheme: null, dataTheme: "bureau", dataColorScheme: "light" },
    { theme: "bureau", scheme: "dark", dataTheme: "bureau", dataColorScheme: "dark" },
    { theme: "ink", scheme: "dark", dataTheme: "ink", dataColorScheme: "dark" },
    { theme: " Tabula ", scheme: null, dataTheme: "tabula", dataColorScheme: "light" },
    // Unknown values fall back to the default rather than break the page.
    { theme: "__proto__", scheme: "purple", dataTheme: "light", dataColorScheme: "light" }
];

async function surfaceOf(page: import("@playwright/test").Page) {
    return page.evaluate(() => getComputedStyle(document.body).backgroundColor);
}

for (const c of THEME_CASES) {
    test(`client theme ${c.theme ?? "(absent)"} / scheme ${c.scheme ?? "(absent)"}`, async ({ page }) => {
        const errors: string[] = [];
        page.on("pageerror", err => errors.push(err.message));

        // Reference: the default page's surface colour.
        await page.goto("/smoke/index.html?pageId=login-tessera-otp-start.ftl");
        await expect(page.locator(".ratio-login__card")).toBeVisible({ timeout: 10000 });
        const defaultSurface = await surfaceOf(page);

        const query = new URLSearchParams({ pageId: "login-tessera-otp-start.ftl" });
        if (c.theme !== null) query.set("theme", c.theme);
        if (c.scheme !== null) query.set("scheme", c.scheme);
        await page.goto(`/smoke/index.html?${query.toString()}`);
        await expect(page.locator(".ratio-login__card")).toBeVisible({ timeout: 10000 });

        const html = page.locator("html");
        await expect(html).toHaveAttribute("data-theme", c.dataTheme);
        await expect(html).toHaveAttribute("data-color-scheme", c.dataColorScheme);

        const isDefault = c.dataTheme === "light";
        const surface = await surfaceOf(page);
        if (isDefault) {
            expect(surface, "default theme keeps the default surface").toBe(defaultSurface);
        } else {
            expect(surface, "theme tokens should restyle the page").not.toBe(defaultSurface);
        }

        expect(await html.evaluate(el => getComputedStyle(el).opacity)).toBe("1");
        expect(errors).toEqual([]);
    });
}

// `auto` follows the visitor's system setting.
for (const colorScheme of ["light", "dark"] as const) {
    test(`client scheme auto follows a ${colorScheme} system setting`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await page.goto("/smoke/index.html?pageId=login-tessera-otp-start.ftl&theme=ink&scheme=auto");
        await expect(page.locator(".ratio-login__card")).toBeVisible({ timeout: 10000 });
        await expect(page.locator("html")).toHaveAttribute("data-theme", "ink");
        await expect(page.locator("html")).toHaveAttribute("data-color-scheme", colorScheme);
    });
}

// Square-cornered themes reach the login's own buttons too, not only Ratio's.
test("tabula squares the provider buttons", async ({ page }) => {
    await page.goto("/smoke/index.html?pageId=login-tessera-otp-start.ftl&theme=tabula");
    await expect(page.locator(".ratio-login__card")).toBeVisible({ timeout: 10000 });
    await expect(page.locator(".ratio-login__social-btn").first()).toHaveCSS("border-top-left-radius", "0px");
});

// Per-client texts: `ratio.text.<key>` (smoke/entry.tsx `?text.<key>=`).
test.describe("client texts", () => {
    const start = "/smoke/index.html?pageId=login-tessera-otp-start.ftl";
    const card = (page: import("@playwright/test").Page) => page.locator(".ratio-login__card");

    test("replace a theme text for the client", async ({ page }) => {
        await page.goto(`${start}&text.tesseraOtpEmailTitle=${encodeURIComponent("Logg inn på Min side")}`);
        await expect(page.locator(".ratio-login__title")).toHaveText("Logg inn på Min side");
    });

    test("fill {0} like the theme's own messages", async ({ page }) => {
        await page.goto(`${start}&text.tesseraContinueWith=${encodeURIComponent("Bruk {0}")}`);
        await expect(page.locator("#social-github")).toHaveText("Bruk GitHub");
    });

    test("prefer the text for the current language", async ({ page }) => {
        const query = new URLSearchParams({ pageId: "login-tessera-otp-start.ftl", locale: "nb" });
        query.set("text.tesseraOtpEmailTitle", "Sign in to My page");
        query.set("text.tesseraOtpEmailTitle.nb", "Logg inn på Min side");
        await page.goto(`/smoke/index.html?${query.toString()}`);
        await expect(page.locator(".ratio-login__title")).toHaveText("Logg inn på Min side");
    });

    test("resolve a ${key} reference from realm localization", async ({ page }) => {
        const query = new URLSearchParams({ pageId: "login-tessera-otp-start.ftl" });
        query.set("text.tesseraOtpEmailTitle", "${losvikLoginTitle}");
        query.set("realmText.losvikLoginTitle", "Velkommen til Losvik");
        await page.goto(`/smoke/index.html?${query.toString()}`);
        await expect(page.locator(".ratio-login__title")).toHaveText("Velkommen til Losvik");
    });

    test("fall back to the theme text for an unresolved reference or an empty value", async ({ page }) => {
        const query = new URLSearchParams({ pageId: "login-tessera-otp-start.ftl" });
        query.set("text.tesseraOtpEmailTitle", "${noSuchKey}");
        query.set("text.tesseraOtpUseCode", "  ");
        await page.goto(`/smoke/index.html?${query.toString()}`);
        await expect(page.locator(".ratio-login__title")).toHaveText("Sign in");
        await expect(page.locator(".ratio-login__textlink")).toHaveText("Log in with a one-time code");
    });

    test("render markup in a client text as plain text", async ({ page }) => {
        const errors: string[] = [];
        page.on("pageerror", err => errors.push(err.message));
        await page.goto(`${start}&text.tesseraOtpEmailTitle=${encodeURIComponent('<img src=x onerror="alert(1)">Hi')}`);
        await expect(page.locator(".ratio-login__title")).toHaveText('<img src=x onerror="alert(1)">Hi');
        await expect(card(page).locator("img")).toHaveCount(0);
        expect(errors).toEqual([]);
    });

    test("leave the default page untouched without client texts", async ({ page }) => {
        await page.goto(start);
        await expect(page.locator(".ratio-login__title")).toHaveText("Sign in");
        await expect(page.locator("#social-github")).toHaveText("Continue with GitHub");
    });
});

// Client texts on the pages keycloakify renders. Its profile form labels the
// standard fields with `${firstName}`-style references (advancedMsg), so
// `ratio.text.firstName` must reach them like any other text.
test.describe("client texts on keycloakify's pages", () => {
    const url = (pageId: string, params: Record<string, string>) => {
        const query = new URLSearchParams({ pageId });
        for (const [name, value] of Object.entries(params)) query.set(name, value);
        return `/smoke/index.html?${query.toString()}`;
    };
    const profile = (params: Record<string, string>) => url("login-update-profile.ftl", params);
    const label = (page: Page, field: string) => page.locator(`label[for="${field}"]`);
    const injected = (page: Page) => page.evaluate(() => (window as { __ratioInjected?: number }).__ratioInjected);

    test("replace a standard profile field label", async ({ page }) => {
        await page.goto(profile({ "text.firstName": "Fornavn" }));
        await expect(label(page, "firstName")).toHaveText("Fornavn");
        await expect(label(page, "lastName")).toHaveText("Last name");
    });

    test("prefer the field label for the current language", async ({ page }) => {
        await page.goto(profile({ locale: "nb", "text.firstName": "Given name", "text.firstName.nb": "Ditt fornavn" }));
        await expect(label(page, "firstName")).toHaveText("Ditt fornavn");
        // The theme's own Norwegian text is left alone.
        await expect(label(page, "lastName")).toHaveText("Etternavn");
    });

    test("resolve a ${key} field label from realm localization, or fall back", async ({ page }) => {
        await page.goto(
            profile({
                "text.firstName": "${losvikGivenName}",
                "realmText.losvikGivenName": "Fornavn",
                "text.lastName": "${noSuchKey}",
                "text.email": "  "
            })
        );
        await expect(label(page, "firstName")).toHaveText("Fornavn");
        await expect(label(page, "lastName")).toHaveText("Last name");
        await expect(label(page, "email")).toHaveText("Email");
    });

    // Keycloak's "Minimal length is {1}." gets the length as its first
    // argument; a client text numbers its placeholders the same way.
    for (const [text, expected] of [
        ["Minst {1} tegn.", "Minst 3 tegn."],
        ["${losvikTooShort}", "Brukernavnet må ha minst 3 tegn."]
    ]) {
        test(`fill a field error's arguments (${text})`, async ({ page }) => {
            await page.goto(
                profile({
                    "text.error-invalid-length-too-short": text,
                    "realmText.losvikTooShort": "Brukernavnet må ha minst {1} tegn."
                })
            );
            await page.locator("#username").fill("ab");
            await page.locator("#username").blur();
            await expect(page.locator("#input-error-username")).toHaveText(expected);
        });
    }

    test("render markup in a field label as plain text", async ({ page }) => {
        const markup = '<b id="injected">Fornavn</b><img src="data:," onerror="window.__ratioInjected = 1">';
        await page.goto(profile({ "text.firstName": markup }));
        await expect(label(page, "firstName")).toHaveText(markup);
        await expect(page.locator("#injected, #kc-content img")).toHaveCount(0);
        expect(await injected(page)).toBeUndefined();
    });

    // advancedMsgStr: the panel layout names the client, which may be a
    // `${key}` reference.
    test("name the client from a client text", async ({ page }) => {
        await page.goto(
            url("login-tessera-otp-start.ftl", {
                "attr.ratio.layout": "panel",
                clientName: "${losvikService}",
                clientUrl: "https://example.org/",
                "text.losvikService": "<i>Min side</i>"
            })
        );
        await expect(page.locator(".ratio-login__context-name")).toHaveText("<i>Min side</i>");
        await expect(page.locator(".ratio-login__context a")).toHaveText("Back to <i>Min side</i>");
        await expect(page.locator(".ratio-login__context i")).toHaveCount(0);
    });

    // The info and consent pages build HTML from advancedMsgStr (the required
    // actions, the client name in the title). A client text must not end up
    // there as markup.
    test("keep client texts out of the info page's required actions", async ({ page }) => {
        await page.goto(
            url("info.ftl", {
                requiredActions: "UPDATE_PASSWORD",
                "text.requiredAction.UPDATE_PASSWORD": "<i>Nytt passord</i>"
            })
        );
        await expect(page.locator("#kc-info-message .instruction")).toContainText("Update Password");
        await expect(page.locator("#kc-info-message i")).toHaveCount(0);
    });

    test("keep client texts out of the consent page's title", async ({ page }) => {
        await page.goto(
            url("login-oauth-grant.ftl", { clientName: "${losvikService}", "text.losvikService": "<i>Min side</i>" })
        );
        await expect(page.locator(".ratio-login__title")).toContainText("Grant Access to");
        await expect(page.locator(".ratio-login__title i")).toHaveCount(0);
    });
});

// Recovery-code setup (login-recovery-authn-code-config.ftl). Print writes a
// sheet with three texts and the codes into a new window as HTML; Download
// saves the same as a text file. A client text must print as typed (never
// parsed as markup, never run) and download unchanged.
test.describe("recovery codes", () => {
    const pageId = "login-recovery-authn-code-config.ftl";
    const header = "text.recovery-codes-download-file-header";
    const markup =
        '<b id="injected">Keep</b><img src="data:," onerror="parent.__ratioInjected = 1"><script>parent.__ratioInjected = 1</script>';
    const stockDescription =
        "Recovery codes are single-use passcodes that allow you to sign in to your account if you do not have access to your authenticator.";

    const open = async (page: Page, params: Record<string, string>) => {
        const query = new URLSearchParams({ pageId, ...params });
        await page.goto(`/smoke/index.html?${query.toString()}`);
        await expect(page.locator("#kc-recovery-codes-list li")).toHaveCount(3, { timeout: 10000 });
    };

    // window.open hands back a same-origin frame that stays open, so the sheet
    // is parsed, and anything in it runs, as in the real print window.
    const print = async (page: Page) => {
        await page.evaluate(() => {
            window.open = () => {
                const frame = document.createElement("iframe");
                frame.name = "print-sheet";
                document.body.append(frame);
                const sheet = frame.contentWindow!;
                sheet.print = () => {};
                sheet.close = () => {};
                return sheet;
            };
        });
        // Print may be wired up only once the page's translations are in.
        await expect
            .poll(async () => {
                await page.locator("#printRecoveryCodes").click();
                return page.locator('iframe[name="print-sheet"]').count();
            })
            .toBe(1);
        return page.frameLocator('iframe[name="print-sheet"]');
    };

    test("print markup in a client text as text, never run it", async ({ page }) => {
        await open(page, { [header]: markup });
        const sheet = await print(page);
        await expect(sheet.locator("p").first()).toHaveText(markup);
        await expect(sheet.locator("b, img, script")).toHaveCount(0);
        await expect(sheet.locator("div")).toContainText("code-123");
        expect(await page.evaluate(() => (window as { __ratioInjected?: number }).__ratioInjected)).toBeUndefined();
    });

    test("print ordinary texts as written", async ({ page }) => {
        const text = `Ta vare på kodene – «Tom & Jerry's» "trygge" sted`;
        await open(page, { [header]: text });
        const sheet = await print(page);
        const paragraphs = sheet.locator("p");
        await expect(paragraphs).toHaveCount(3);
        await expect(paragraphs.nth(0)).toHaveText(text);
        await expect(paragraphs.nth(1)).toHaveText(stockDescription);
        await expect(paragraphs.nth(2)).toHaveText(/^These codes were generated on \S/);
    });

    test("print the stock texts in the page's language", async ({ page }) => {
        await open(page, { locale: "de" });
        const sheet = await print(page);
        await expect(sheet.locator("p").first()).toHaveText(
            "Bewahren Sie diese Wiederherstellungscodes an einem sicheren Ort auf."
        );
    });

    test("download a client text unchanged", async ({ page }) => {
        await open(page, { [header]: markup });
        const download = page.waitForEvent("download");
        await page.locator("#downloadRecoveryCodes").click();
        const file = await (await download).path();
        const content = await readFile(file, "utf8");
        expect(content.startsWith(`${markup}\n\n1: code-123-\r\n`), content).toBe(true);
        expect(content).toContain(`\n${stockDescription}\n\nThese codes were generated on `);
        expect(await page.evaluate(() => (window as { __ratioInjected?: number }).__ratioInjected)).toBeUndefined();
    });
});

// Per-client layout: `ratio.layout` (smoke/entry.tsx `?attr.ratio.layout=`).
const LAYOUTS = ["card", "split", "column", "panel"];
const LAYOUT_PAGES = ["login-tessera-otp-start.ftl", "login-tessera-otp-code.ftl", "login-update-profile.ftl", "error.ftl"];
const VIEWPORTS = [
    { name: "desktop", width: 1280, height: 800 },
    { name: "phone", width: 390, height: 844 }
];

for (const layout of LAYOUTS) {
    for (const pageId of LAYOUT_PAGES) {
        for (const viewport of VIEWPORTS) {
            test(`layout ${layout} renders ${pageId} on ${viewport.name}`, async ({ page }) => {
                const errors: string[] = [];
                page.on("pageerror", err => errors.push(err.message));
                await page.setViewportSize({ width: viewport.width, height: viewport.height });

                const query = new URLSearchParams({ pageId, clientName: "Eventuras" });
                query.set("attr.ratio.layout", layout);
                await page.goto(`/smoke/index.html?${query.toString()}`);
                await expect(page.locator(".ratio-login__card")).toBeVisible({ timeout: 10000 });
                await expect(page.locator(`.ratio-login__page--${layout}`)).toHaveCount(1);
                await expect(page.locator(".ratio-login__title")).toBeVisible();

                // One page title (h1) per page, whatever the layout.
                await expect(page.locator("h1")).toHaveCount(1);

                // Nothing pushes the page sideways on a phone.
                const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
                expect(overflow, "horizontal overflow").toBeLessThanOrEqual(0);

                expect(errors).toEqual([]);
            });
        }
    }
}

for (const layout of [null, "__proto__", ""]) {
    test(`layout ${layout === null ? "(absent)" : JSON.stringify(layout)} falls back to split`, async ({ page }) => {
        const query = new URLSearchParams({ pageId: "login-tessera-otp-start.ftl" });
        if (layout !== null) query.set("attr.ratio.layout", layout);
        await page.goto(`/smoke/index.html?${query.toString()}`);
        await expect(page.locator(".ratio-login__page--split")).toHaveCount(1);
    });
}

// Every theme keeps Ratio's own fonts; bureau and tabula's Fira Sans and
// Space Mono are neither used nor shipped.
for (const theme of ["standard", "bureau", "ink", "tabula"]) {
    test(`theme ${theme} uses the Ratio fonts`, async ({ page }) => {
        const fontRequests: string[] = [];
        page.on("request", request => {
            if (request.resourceType() === "font") fontRequests.push(request.url());
        });
        await page.goto(`/smoke/index.html?pageId=login-tessera-otp-start.ftl&theme=${theme}`);
        await expect(page.locator(".ratio-login__card")).toBeVisible({ timeout: 10000 });
        await expect(page.locator("body")).toHaveCSS("font-family", /^"Source Sans 3"/);
        await expect(page.locator(".ratio-login__headline")).toHaveCSS("font-family", /^"Source Serif 4"/);
        expect(fontRequests.filter(url => /fira|spacemono/i.test(url))).toEqual([]);
    });
}

test("split shows the brand texts, replaceable per client", async ({ page }) => {
    const query = new URLSearchParams({ pageId: "login-tessera-otp-start.ftl" });
    query.set("attr.ratio.layout", "split");
    query.set("text.ratioBrandHeadline", "Én innlogging til kommunen.");
    query.set("text.ratioBrandLead", "Søknader og meldinger på ett sted.");
    await page.goto(`/smoke/index.html?${query.toString()}`);
    const panel = page.locator(".ratio-login__brand-panel");
    await expect(panel.locator(".ratio-login__headline")).toHaveText("Én innlogging til kommunen.");
    await expect(panel.locator(".ratio-login__lead")).toHaveText("Søknader og meldinger på ett sted.");
    // Empty by default: no eyebrow or note until a client sets them.
    await expect(panel.locator(".ratio-login__eyebrow")).toHaveCount(0);
    await expect(panel.locator(".ratio-login__note")).toHaveCount(0);
});

test("panel names the service and links back to it", async ({ page }) => {
    await page.goto("/smoke/index.html?pageId=login-tessera-otp-start.ftl&attr.ratio.layout=panel&clientName=Eventuras&clientUrl=https://example.org/");
    const context = page.locator(".ratio-login__context");
    await expect(context.locator(".ratio-login__context-name")).toHaveText("Eventuras");
    await expect(context.locator("a")).toHaveAttribute("href", "https://example.org/");
    await expect(context.locator("a")).toHaveText("Back to Eventuras");
});

test("panel leaves out a back link that is not http(s)", async ({ page }) => {
    await page.goto("/smoke/index.html?pageId=login-tessera-otp-start.ftl&attr.ratio.layout=panel&clientName=Eventuras&clientUrl=javascript:alert(1)");
    await expect(page.locator(".ratio-login__context a")).toHaveCount(0);
});

test("footer links appear only for http(s) URLs", async ({ page }) => {
    const query = new URLSearchParams({ pageId: "login-tessera-otp-start.ftl" });
    query.set("attr.ratio.help-url", "https://example.org/help");
    query.set("attr.ratio.privacy-url", "javascript:alert(1)");
    await page.goto(`/smoke/index.html?${query.toString()}`);
    const links = page.locator(".ratio-login__links a");
    await expect(links).toHaveCount(1);
    await expect(links).toHaveText("Help");
    await expect(links).toHaveAttribute("href", "https://example.org/help");
});

test("the page links the Tessera favicon", async ({ page, request }) => {
    await page.goto("/smoke/index.html?pageId=login-tessera-otp-start.ftl");
    await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toHaveAttribute("href", "/favicon.svg");
    for (const path of ["/favicon.svg", "/favicon-32x32.png", "/apple-touch-icon.png"]) {
        expect((await request.get(path)).status(), path).toBe(200);
    }
});

// Passkeys (docs/passkeys.md). With `?passkey` the mock flow has the passkey
// step ("exec-passkey") and the email code ("exec-otp") as alternatives.
test.describe("passkeys", () => {
    const startPage = "/smoke/index.html?pageId=login-tessera-otp-start.ftl&passkey";
    const passkeyPage = "/smoke/index.html?pageId=webauthn-authenticate.ftl";
    const card = (page: Page) => page.locator(".ratio-login__card");
    const listed = (page: Page) => page.locator(".ratio-login__social-list .ratio-login__social-btn");

    // Stands in for the device: counts the calls and answers as told.
    const fakeDevice = (page: Page, outcome: "refuse" | "sign") =>
        page.addInitScript(outcome => {
            const w = window as unknown as { passkeyCalls: number };
            w.passkeyCalls = 0;
            const bytes = (text: string) => new TextEncoder().encode(text).buffer;
            navigator.credentials.get = async () => {
                w.passkeyCalls++;
                if (outcome === "refuse") throw new DOMException("The operation was not allowed.", "NotAllowedError");
                return {
                    id: "credential-1",
                    response: { clientDataJSON: bytes("c"), authenticatorData: bytes("a"), signature: bytes("s"), userHandle: bytes("u") }
                } as unknown as Credential;
            };
        }, outcome);
    const calls = (page: Page) => page.evaluate(() => (window as unknown as { passkeyCalls: number }).passkeyCalls);
    // Forms post to Keycloak; here the post is stopped so the page stays put.
    const holdPosts = (page: Page) =>
        page.evaluate(() => document.addEventListener("submit", event => event.preventDefault(), true));

    test("the start page offers the passkey first, as a switch to the passkey step", async ({ page }) => {
        await page.goto(startPage);
        await expect(card(page)).toBeVisible({ timeout: 10000 });
        await expect(listed(page)).toHaveCount(5);
        await expect(listed(page).first()).toHaveId("kc-passkey");
        await expect(listed(page).first()).toContainText("Sign in with passkey");
        // Not filled: nothing says this browser has a passkey.
        await expect(listed(page).first()).not.toHaveClass(/--lead/);
        await expect(page.locator(".ratio-login__hint")).toHaveCount(0);
        await expect(page.locator('#kc-passkey-form input[name="authenticationExecution"]')).toHaveValue("exec-passkey");
        await expect(page.locator("#social-google")).toContainText("Continue with Google");
        await expect(page.getByRole("button", { name: "Log in with a one-time code" })).toBeVisible();
        // The page offers both steps itself; Keycloak's generic link would only repeat them.
        await expect(page.locator("#try-another-way")).toHaveCount(0);
    });

    test("without a passkey step in the flow the start page has no passkey button", async ({ page }) => {
        await page.goto("/smoke/index.html?pageId=login-tessera-otp-start.ftl&methods=passkey,github");
        await expect(card(page)).toBeVisible({ timeout: 10000 });
        await expect(page.locator("#kc-passkey")).toHaveCount(0);
        await expect(listed(page)).toHaveCount(1);
    });

    test("picking the passkey tells the passkey page to start at once", async ({ page }) => {
        await page.goto(startPage);
        await expect(card(page)).toBeVisible({ timeout: 10000 });
        await holdPosts(page);
        await page.locator("#kc-passkey").click();
        expect(await page.evaluate(() => sessionStorage.getItem("ratio.passkey.autostart"))).toBe("1");
    });

    test("a browser that has used a passkey gets the passkey as the filled button", async ({ page }) => {
        await page.addInitScript(() => localStorage.setItem("ratio.passkey.known", "1"));
        await page.goto(startPage);
        await expect(card(page)).toBeVisible({ timeout: 10000 });
        await expect(page.locator("#kc-passkey")).toHaveClass(/--lead/);
        await expect(page.locator(".ratio-login__hint")).toHaveText("Fingerprint, face or PIN on your device.");
        await expect(page.locator(".ratio-login__social-btn--lead")).toHaveCount(1);
    });

    test("tessera.login-methods orders the passkey like any method", async ({ page }) => {
        await page.goto(`${startPage}&methods=google,passkey,otp`);
        await expect(card(page)).toBeVisible({ timeout: 10000 });
        await expect(listed(page)).toHaveCount(2);
        await expect(listed(page).nth(0)).toHaveId("social-google");
        await expect(listed(page).nth(0)).toHaveClass(/--lead/);
        await expect(listed(page).nth(1)).toHaveId("kc-passkey");
        await expect(listed(page).nth(1)).not.toHaveClass(/--lead/);
    });

    test("a client can put the passkey first, or under a leading email form", async ({ page }) => {
        await page.goto(`${startPage}&methods=passkey,otp`);
        await expect(card(page)).toBeVisible({ timeout: 10000 });
        await expect(page.locator("#kc-passkey")).toHaveClass(/--lead/);
        await expect(listed(page)).toHaveCount(1);

        await page.goto(`${startPage}&methods=otp,passkey`);
        await expect(page.locator("#email")).toBeVisible({ timeout: 10000 });
        await expect(page.locator(".ratio-login__alternatives #kc-passkey")).not.toHaveClass(/--lead/);
    });

    test("the email code asked for on a passkey page opens the email form", async ({ page }) => {
        await page.addInitScript(() => sessionStorage.setItem("ratio.otp.open", "1"));
        await page.goto(startPage);
        await expect(page.locator("#email")).toBeVisible({ timeout: 10000 });
        await expect(page.locator("#kc-passkey")).toHaveCount(0);
        // Spent: the next visit starts from the list again.
        expect(await page.evaluate(() => sessionStorage.getItem("ratio.otp.open"))).toBeNull();
        await page.locator("#kc-other-ways").click();
        await expect(page.locator("#kc-passkey")).toBeVisible();
    });

    test("the passkey page does one thing, with the email code as the way out", async ({ page }) => {
        await fakeDevice(page, "refuse");
        await page.goto(passkeyPage);
        await expect(card(page)).toBeVisible({ timeout: 10000 });
        await expect(page.locator(".ratio-login__title")).toHaveText("Use your passkey");
        await expect(page.locator("#authenticateWebAuthnButton")).toHaveText("Sign in with passkey");
        await expect(page.locator("#authenticateWebAuthnButton")).toHaveClass(/--primary/);
        await expect(page.locator("#kc-switch-to-otp")).toHaveText("Get a code by email");
        await expect(page.locator('#kc-switch-to-otp-form input[name="authenticationExecution"]')).toHaveValue("exec-otp");
        await expect(page.locator(".ratio-login__social-btn")).toHaveCount(0);
        await expect(page.locator("#try-another-way")).toHaveCount(0);
        // Keycloak's script contract: the hidden form and its fields.
        for (const id of ["webauth", "clientDataJSON", "authenticatorData", "signature", "credentialId", "userHandle", "error"]) {
            await expect(page.locator(`#${id}`)).toHaveCount(1);
        }
        // Opened directly, the page waits for the click.
        expect(await calls(page)).toBe(0);

        // The email code is remembered as chosen, for the start page.
        await holdPosts(page);
        await page.locator("#kc-switch-to-otp").click();
        expect(await page.evaluate(() => sessionStorage.getItem("ratio.otp.open"))).toBe("1");
    });

    test("coming from the start page, the device dialog opens by itself, once", async ({ page }) => {
        await fakeDevice(page, "refuse");
        await page.addInitScript(() => {
            if (window.name !== "seen") sessionStorage.setItem("ratio.passkey.autostart", "1");
            window.name = "seen";
        });
        await page.goto(passkeyPage);
        await expect(card(page)).toBeVisible({ timeout: 10000 });
        await expect.poll(() => calls(page)).toBe(1);
        // A dialog the page opened itself and that came to nothing is not an error to the user.
        await expect(page.locator("#authenticateWebAuthnButton")).toHaveText("Sign in with passkey");
        await expect(page.locator("#kc-passkey-failed")).toHaveCount(0);
        expect(await page.evaluate(() => sessionStorage.getItem("ratio.passkey.autostart"))).toBeNull();

        // A reload is not a new choice.
        await page.reload();
        await expect(card(page)).toBeVisible({ timeout: 10000 });
        await page.waitForTimeout(500);
        expect(await calls(page)).toBe(0);
    });

    test("a passkey try that fails after a click says so and stays on the page", async ({ page }) => {
        await fakeDevice(page, "refuse");
        await page.addInitScript(() => localStorage.setItem("ratio.passkey.known", "1"));
        await page.goto(passkeyPage);
        await expect(card(page)).toBeVisible({ timeout: 10000 });
        await page.locator("#authenticateWebAuthnButton").click();
        await expect(page.locator("#kc-passkey-failed")).toHaveText("That did not work with the passkey. Try again, or get a code by email.");
        await expect(page.locator("#authenticateWebAuthnButton")).toHaveText("Try the passkey again");
        await expect(page.locator("#authenticateWebAuthnButton")).toBeEnabled();
        // Nothing was posted to Keycloak, and the browser is no longer assumed to have a passkey.
        await expect(page.locator("#error")).toHaveValue("");
        expect(await page.evaluate(() => localStorage.getItem("ratio.passkey.known"))).toBeNull();
        await page.locator("#authenticateWebAuthnButton").click();
        await expect.poll(() => calls(page)).toBe(2);
    });

    test("a signed passkey response is posted to Keycloak and the browser remembered", async ({ page }) => {
        await fakeDevice(page, "sign");
        await page.goto(passkeyPage);
        await expect(card(page)).toBeVisible({ timeout: 10000 });
        await holdPosts(page);
        await page.locator("#authenticateWebAuthnButton").click();
        await expect(page.locator("#credentialId")).toHaveValue("credential-1");
        await expect(page.locator("#signature")).not.toHaveValue("");
        await expect(page.locator("#error")).toHaveValue("");
        expect(await page.evaluate(() => localStorage.getItem("ratio.passkey.known"))).toBe("1");
    });

    test("without an alternative step there is nothing to switch to", async ({ page }) => {
        await page.goto(`${passkeyPage}&noSelections`);
        await expect(card(page)).toBeVisible({ timeout: 10000 });
        await expect(page.locator("#authenticateWebAuthnButton")).toHaveCount(1);
        await expect(page.locator("#kc-switch-to-otp")).toHaveCount(0);
    });

    test("a step the theme has no button for keeps Keycloak's link, in the page's language", async ({ page }) => {
        await page.goto("/smoke/index.html?pageId=login-tessera-otp-start.ftl&passkey=extra&locale=nb");
        await expect(card(page)).toBeVisible({ timeout: 10000 });
        await expect(page.locator("#try-another-way")).toHaveText("Prøv en annen måte");
    });

    test("a passkey Keycloak turned down leads to the email code, in the theme's own words", async ({ page }) => {
        await page.addInitScript(() => localStorage.setItem("ratio.passkey.known", "1"));
        await page.goto("/smoke/index.html?pageId=webauthn-error.ftl");
        await expect(card(page)).toBeVisible({ timeout: 10000 });
        await expect(page.locator(".ratio-login__title")).toHaveText("That did not work with the passkey");
        await expect(page.locator("#kc-switch-to-otp")).toHaveClass(/--primary/);
        await expect(page.locator('#kc-switch-to-otp-form input[name="authenticationExecution"]')).toHaveValue("exec-otp");
        await expect(page.locator('#kc-error-credential-form input[name="isSetRetry"]')).toHaveValue("retry");
        await expect(page.locator("#kc-try-again")).toHaveClass(/--secondary/);
        await expect(page.locator("#cancelWebAuthnAIA")).toHaveCount(0);
        await expect(page.locator("#try-another-way")).toHaveCount(0);
        expect(await page.evaluate(() => localStorage.getItem("ratio.passkey.known"))).toBeNull();
    });

    test("a passkey that could not be created can be retried or put off", async ({ page }) => {
        await page.goto("/smoke/index.html?pageId=webauthn-error.ftl&creating");
        await expect(card(page)).toBeVisible({ timeout: 10000 });
        await expect(page.locator(".ratio-login__title")).toHaveText("The passkey was not created");
        await expect(page.locator("#kc-switch-to-otp")).toHaveCount(0);
        await expect(page.locator("#kc-try-again")).toHaveText("Try again");
        await expect(page.locator("#kc-try-again")).toHaveClass(/--primary/);
        await expect(page.locator('#cancelWebAuthnAIA[name="cancel-aia"]')).toHaveText("Not now");
    });

    test("creating a passkey can be declined when the app asked for it", async ({ page }) => {
        await page.goto("/smoke/index.html?pageId=webauthn-register.ftl");
        await expect(card(page)).toBeVisible({ timeout: 10000 });
        await expect(page.locator("#authenticateWebAuthnButton")).toHaveText("Create passkey");
        await expect(page.locator('#cancelWebAuthnAIA[name="cancel-aia"]')).toHaveText("Not now");
        await expect(page.locator(".ratio-login__points li")).toHaveCount(3);
        for (const id of ["register", "clientDataJSON", "attestationObject", "publicKeyCredentialId", "authenticatorLabel", "transports", "authenticatorAttachment", "error"]) {
            await expect(page.locator(`#${id}`)).toHaveCount(1);
        }
        // The create button lives outside the form: Keycloak's script submits it.
        await expect(page.locator("#register #authenticateWebAuthnButton")).toHaveCount(0);
    });

    test("the chooser uses the theme's labels for the passkey and the email code", async ({ page }) => {
        await page.goto("/smoke/index.html?pageId=select-authenticator.ftl&passkey");
        await expect(card(page)).toBeVisible({ timeout: 10000 });
        const options = page.locator('#kc-select-credential-form button[name="authenticationExecution"]');
        await expect(options).toHaveText(["Sign in with passkey", "Log in with a one-time code"]);
    });

    test("the passkey pages speak Norwegian on an nb realm, tab title included", async ({ page }) => {
        await page.goto(`${passkeyPage}&locale=nb`);
        await expect(card(page)).toBeVisible({ timeout: 10000 });
        await expect(page.locator(".ratio-login__title")).toHaveText("Bruk passnøkkelen din");
        await expect(page.locator("#authenticateWebAuthnButton")).toHaveText("Logg inn med passnøkkel");
        await expect(page.locator("#kc-switch-to-otp")).toHaveText("Få kode på e-post");
        await expect(page).toHaveTitle(/^Logg inn/);

        await page.goto(`${startPage}&locale=nb`);
        await expect(page.locator("#kc-passkey")).toContainText("Logg inn med passnøkkel", { timeout: 10000 });
    });
});
