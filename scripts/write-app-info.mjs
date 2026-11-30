// Generate src/appInfo.js before each deploy. The dashboard footer shows
// which installation serves the page (development vs production + version),
// so two installations on one site can never again be mistaken for one
// (Gate 4 round 2, C1).
//
// Usage: node scripts/write-app-info.mjs <development|production>
// The version is read from package.json — bump it to the Forge version
// about to be deployed, then run this script for the target environment
// (and re-run it before deploying the other environment). Never hand-edit
// src/appInfo.js; it is generated and committed as deployed.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const env = process.argv[2];
if (env !== 'development' && env !== 'production') {
  console.error('Usage: node scripts/write-app-info.mjs <development|production>');
  process.exit(1);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const content = `// GENERATED — do not hand-edit. Run \`node scripts/write-app-info.mjs <development|production>\` before each deploy.\n// Version is read from package.json (bump it to the Forge version about to be deployed); environment is the deploy target.\nexport const APP_VERSION = ${JSON.stringify(pkg.version)};\nexport const APP_ENVIRONMENT = ${JSON.stringify(env)};\n`;
writeFileSync(path.join(root, 'src', 'appInfo.js'), content);
console.log(`appInfo: ${env} v${pkg.version}`);
