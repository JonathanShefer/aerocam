// Public site for GitHub Pages: the intro page at the root and the app under app/.
// Only media we may share goes in: Unsplash photos, the user's own three-view sheet and the clip generated
// from it. Reference media from the web (Instagram stills, the tunnel photo) stays local; the intro's final
// photo is swapped for the Unsplash one here.
import { execSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE_BASE = '/aerocam-site/';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'site-dist');
const intro = join(root, 'design/intro');

execSync(`npx tsc --noEmit && npx vite build --base=${SITE_BASE}app/ --outDir site-dist/app --emptyOutDir`, { cwd: root, stdio: 'inherit' });

mkdirSync(join(out, 'img'), { recursive: true });
const media = [
  ['img/photo1.jpg', 'img/photo1.jpg'],
  ['img/photo2.jpg', 'img/photo2.jpg'],
  ['img/photo4.jpg', 'img/photo4.jpg'],
  ['img/mask2.png', 'img/mask2.png'],
  ['img/ref/view1.png', 'img/view1.png'],
  ['img/ref/view3.png', 'img/view3.png'],
  ['img/ref/view3-mask.png', 'img/view3-mask.png'],
  ['img/ref/orbit.mp4', 'img/orbit.mp4'],
];
for (const [from, to] of media) copyFileSync(join(intro, from), join(out, to));

let html = readFileSync(join(intro, 'index.html'), 'utf8')
  .replaceAll('img/ref/tunnel.png', 'img/photo4.jpg')
  .replaceAll('img/ref/', 'img/')
  .replaceAll('href="/?start=', 'href="app/?start=')
  .replaceAll('href="/marker-a4.html"', 'href="app/marker-a4.html"');
html = html.replace(/<!-- AeroCam landing page[\s\S]*?-->/, '<!-- AeroCam landing page (public build, scripts/build-site.mjs). The app lives in app/. -->');
const leftover = html.match(/img\/ref|tunnel\.png|clip2|tunnel-aero|studio\.png|closeup\.png|outside\.png/);
if (leftover) throw new Error(`build-site: reference media still linked: ${leftover[0]}`);
writeFileSync(join(out, 'index.html'), html);
writeFileSync(join(out, '.nojekyll'), '');
console.log(`build-site: ${out}`);
