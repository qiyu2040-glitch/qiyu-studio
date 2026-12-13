import { readFileSync } from 'node:fs';
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));
try {
  for (const name of Object.keys(manifest.dependencies)) await import(name);
  const { default: sharp } = await import('sharp');
  await sharp({ create: { width: 1, height: 1, channels: 3, background: 'black' } }).png().toBuffer();
} catch (error) {
  console.warn('[Studio] ' + error.message.trim().split('\n')[0]);
  process.exitCode = 1;
}
