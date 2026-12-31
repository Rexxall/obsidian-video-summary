// Puts the full license text of every bundled package at the end of main.js, the only code file a user receives.
// The build fails when a bundled package has no license text. Add the missing one as tools/licenses/<name>.txt.
import { existsSync, readdirSync, readFileSync, appendFileSync } from 'node:fs';
import path from 'node:path';

const isLicense = (name) => /^(licen[cs]e|notice|copying)(\.(md|txt))?$/i.test(name);
const textsIn = (dir) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter(isLicense)
        .sort()
        .map((name) => readFileSync(path.join(dir, name), 'utf8').trim())
    : [];

/** The bundled packages, and the code of others that a package carries inside itself. */
export function bundledParts(metafile, root = process.cwd()) {
  const parts = new Map();
  for (const output of Object.values(metafile.outputs)) {
    for (const [file, { bytesInOutput }] of Object.entries(output.inputs)) {
      const match = file.match(/^(.*node_modules\/((?:@[^/]+\/)?[^/]+))\/(.*)$/);
      if (!match || !bytesInOutput) continue;
      const [, packageDir, name, inner] = match;
      const dir = path.join(root, packageDir);
      const { version, license } = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
      parts.set(name, { title: `${name} ${version} (${license})`, texts: textsIn(dir) });
      const folders = path.posix.dirname(inner).split('/');
      for (let i = 1; i <= folders.length; i++) {
        const folder = folders.slice(0, i).join('/');
        if (folder === '.') continue;
        // Some packages publish the license next to their sources only.
        const texts = [
          ...new Set([
            ...textsIn(path.join(dir, folder)),
            ...textsIn(path.join(dir, 'src', folder)),
          ]),
        ];
        if (texts.length || folders[i - 2] === '_vendor') {
          parts.set(`${name}/${folder}`, {
            title: `${folders[i - 1]}, included in ${name}`,
            texts,
          });
        }
      }
    }
  }
  return parts;
}

export function licenseText(metafile, root = process.cwd()) {
  const blocks = [];
  for (const [name, { title, texts }] of [...bundledParts(metafile, root)].sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    const own = path.join(root, 'tools/licenses', `${name.replaceAll('/', '__')}.txt`);
    const found = texts.length ? texts : existsSync(own) ? [readFileSync(own, 'utf8').trim()] : [];
    if (!found.length)
      throw new Error(`No license text for ${name}. Add it as ${path.relative(root, own)}`);
    blocks.push(`${title}\n\n${found.join('\n\n')}`);
  }
  if (!blocks.length) return '';
  return `/*! Third-party licenses\n\n${blocks.join(`\n\n${'-'.repeat(60)}\n\n`).replaceAll('*/', '*\\/')}\n*/\n`;
}

export const thirdPartyLicenses = {
  name: 'third-party-licenses',
  setup(build) {
    build.initialOptions.metafile = true;
    build.onEnd((result) => {
      if (result.errors.length) return;
      appendFileSync(build.initialOptions.outfile, `\n${licenseText(result.metafile)}`);
    });
  },
};
