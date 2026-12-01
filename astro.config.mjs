import { defineConfig } from 'astro/config'
import sitemap from '@astrojs/sitemap'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  site: 'https://www.ryanamarit.com',
  trailingSlash: 'always',
  integrations: [sitemap({ filter: (page) => !page.includes('/thank-you/') })],
  vite: {
    plugins: [tailwindcss()],
    // Stamped into every page and the client bundle; the router uses it to spot a newer deploy.
    define: { __BUILD_ID__: JSON.stringify(Date.now().toString(36)) },
  },
})
