import { readdirSync, readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/** The starter game is index.html; every page in examples/ is built as well. */
const examples = readdirSync('examples').filter((name) => name.endsWith('.html'));

/**
 * What search engines and chats want to know about a page that is online: its address and a picture.
 * Only when SITE_URL is set, for example SITE_URL=https://example.com/game/ npm run build
 */
function pageCard(site: string): Plugin {
  return {
    name: 'page-card',
    apply: 'build',
    generateBundle() {
      const source = readFileSync('docs/images/social-preview.jpg');
      this.emitFile({ type: 'asset', fileName: 'preview.jpg', source });
    },
    transformIndexHtml(html, { path }) {
      const url = new URL(path.replace(/^\//, '').replace(/^index\.html$/, ''), site).href;
      const title = html.match(/<title>([^<]*)/)?.[1] ?? '';
      const text = html.match(/name="description"\s+content="([^"]*)"/)?.[1] ?? '';
      const card = { type: 'website', url, title, description: text, image: new URL('preview.jpg', site).href };
      return [
        { tag: 'link', attrs: { rel: 'canonical', href: url } },
        { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
        ...Object.entries(card).map(([name, content]) => ({
          tag: 'meta',
          attrs: { property: `og:${name}`, content },
        })),
      ];
    },
  };
}

const site = process.env.SITE_URL;

export default defineConfig({
  // relative addresses: the build also works in a folder of a web server
  base: './',
  server: { port: 5230 },
  plugins: site ? [pageCard(site)] : [],
  build: {
    target: 'es2023',
    chunkSizeWarningLimit: 1500,
    rollupOptions: { input: ['index.html', ...examples.map((name) => `examples/${name}`)] },
  },
});
