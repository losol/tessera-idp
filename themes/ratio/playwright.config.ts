import { defineConfig, devices } from "@playwright/test";

/**
 * Smoke-test config. Builds the minified smoke harness (dist_smoke/, produced
 * by smoke/vite.smoke.config.ts) and serves it via `vite preview`, reproducing
 * the exact bundle behaviour of the deployed theme so the suite catches
 * production-only "blank page" runtime errors that the dev server hides.
 *
 * keycloakify's Template loads two of Keycloak's own scripts (authChecker.js,
 * menu-button-links.js) from the theme's resources path, which the mock points
 * at /keycloakify-dev-resources. The keycloakify build puts a copy of those
 * resources under public/ (gitignored); on a fresh checkout nothing has, so
 * the harness copies them first, or every page logs two 404s and fails the
 * "no console errors" check.
 */
export default defineConfig({
    testDir: "./smoke",
    fullyParallel: true,
    reporter: [["list"]],
    use: {
        baseURL: "http://localhost:4173"
    },
    projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
    webServer: {
        command:
            "npx keycloakify copy-keycloak-resources-to-public && npx vite build --config smoke/vite.smoke.config.ts && npx vite preview --config smoke/vite.smoke.config.ts --port 4173 --strictPort",
        url: "http://localhost:4173/smoke/index.html",
        reuseExistingServer: !process.env.CI,
        timeout: 120000
    }
});
