// Allinea desktop/package.json al file VERSION nella radice di Armony.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const version = readFileSync(join(here, '..', 'VERSION'), 'utf8').trim();
const pkgPath = join(here, 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
if (pkg.version !== version) {
  pkg.version = version;
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
  console.log(`desktop/package.json aggiornato a ${version}`);
} else {
  console.log(`desktop/package.json già a ${version}`);
}
