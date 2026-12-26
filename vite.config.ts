import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    // Vite injects styles inline while developing; production keeps the strict policy in index.html.
    { name: 'dev-csp', apply: 'serve', transformIndexHtml: (html) => html.replace("style-src 'self'", "style-src 'self' 'unsafe-inline'") },
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Pocket Vault', short_name: 'Pocket Vault', description: 'A local-first encrypted personal vault.',
        theme_color: '#0c4a3b', background_color: '#0c4a3b', display: 'standalone',
        icons: [{ src: 'vault.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'], navigateFallbackDenylist: [/^\/api\//] },
    }),
  ],
})
