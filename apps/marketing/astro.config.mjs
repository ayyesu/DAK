import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://dak.codes",
  server: {
    port: Number(process.env.PORT ?? 4173),
  },
  vite: {
    // Accept the publishable key under any of the usual env var names.
    envPrefix: ["PUBLIC_", "NEXT_PUBLIC_", "VITE_"],
  },
});
