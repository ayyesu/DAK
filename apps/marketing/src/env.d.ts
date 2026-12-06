/// <reference types="astro/client" />

// Only prefixed variables reach import.meta.env in the browser. The canonical
// CLERK_PUBLISHABLE_KEY has no public prefix and is read from process.env at
// build time in layouts/Layout.astro; these prefixed names stay accepted as
// compatibility fallbacks. Never add non-public secrets here.
interface ImportMetaEnv {
  readonly PUBLIC_CLERK_PUBLISHABLE_KEY?: string;
  readonly NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?: string;
  readonly VITE_CLERK_PUBLISHABLE_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
