/**
 * The public demo site (demo.binventory.arsystems.dev), set at build time.
 * Kept apart from the client-only demo code so server pages can read it.
 */
export const isPitchDemo = process.env.NEXT_PUBLIC_DEMO_SITE === "1";
/** Optional "Get Binventory" link shown in the demo (WhatsApp, form, site…). */
export const demoContactUrl = process.env.NEXT_PUBLIC_DEMO_CONTACT_URL || "";
