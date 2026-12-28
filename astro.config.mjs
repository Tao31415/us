import sitemap from '@astrojs/sitemap';
import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://tao31415.github.io',
  base: '/us/',
  output: 'static',
  build: {
    format: 'directory',
  },
  integrations: [sitemap()],
});
