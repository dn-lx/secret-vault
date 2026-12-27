// Opens the vault in its normal place, adds a made-up password if asked, and prints the names it finds.
// Usage: node tests/storage.mjs (--package <app id> | <path\to\secret-vault.exe>) [--add <name>]
// It uses the real vault of the Windows user, so it only runs on a throwaway machine.
import { start, stop, names, addEntry } from './window.mjs';

if (!process.env.CI) throw new Error('This opens the real vault. Run it only on a throwaway machine.');
const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const packageApp = option('--package');
const add = option('--add');
try {
  await start(packageApp ? { packageApp } : { exe: args[0] });
  if (add) await addEntry({ name: add, secret: 'fake-Storage-123!' });
  console.log((await names()).join('|'));
} finally {
  await stop();
}
