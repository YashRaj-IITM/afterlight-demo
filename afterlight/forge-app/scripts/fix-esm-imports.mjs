// Test build only: Node's ESM loader needs explicit extensions on relative imports. Forge's
// bundler resolves extensionless imports itself, so the sources keep the existing style.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
const dir = new URL('../build-test/', import.meta.url);
for (const f of readdirSync(dir).filter((x) => x.endsWith('.js'))) {
  const p = new URL(f, dir);
  const src = readFileSync(p, 'utf8');
  writeFileSync(p, src.replace(/(from\s+['"])(\.\.?\/[^'"]+?)(['"])/g, (m, a, path, b) => (/\.(m?js|json)$/.test(path) ? m : `${a}${path}.js${b}`)));
}
