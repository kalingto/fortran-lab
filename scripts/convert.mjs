// Convert a Fortran file to Python/NumPy from the command line.
//   npm run -s convert -- presets/threebody.f90 > threebody.py
//   npm run -s convert -- presets/oscillator77.f          (.f/.for = fixed form)
// Warnings go to stderr; the Python goes to stdout.
import { readFileSync } from 'node:fs';
import { convertFortran, ConvertError } from '../server/src/converters/fortran/index.js';

const [file, flag] = process.argv.slice(2);
if (!file) {
  console.error('usage: npm run -s convert -- <file.f90|file.f> [--fixed|--free]');
  process.exit(2);
}
const form = flag === '--fixed' ? 'fixed' : flag === '--free' ? 'free' : /\.(f|for)$/i.test(file) ? 'fixed' : 'free';
try {
  const { python, warnings } = convertFortran(readFileSync(file, 'utf8'), form);
  for (const w of warnings) console.error(`warning: ${w}`);
  process.stdout.write(python);
} catch (e) {
  if (!(e instanceof ConvertError)) throw e;
  console.error(`${file}: ${e.message}${e.construct ? ` [${e.construct}]` : ''}`);
  process.exit(1);
}
