import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function getArg(name: string, fallback: string): string {
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && index + 1 < process.argv.length) return process.argv[index + 1]!;
  const equalsArg = process.argv.find((arg) => arg.startsWith(`--${name}=`));
  return equalsArg === undefined ? fallback : equalsArg.slice(name.length + 3);
}

const inputPath = getArg('input', '/input');
const inputFile = inputPath.endsWith('.json') ? inputPath : join(inputPath, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`No snapshot found at ${inputFile}. Use --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}

const outputDir = getArg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`Model produced an invalid board: ${issue}\n`);
  process.exit(1);
}

mkdirSync(outputDir, { recursive: true });
writeFileSync(join(outputDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outputDir, 'data.js'), dataScript(radar));

function copyDirectoryFiles(source: string, destination: string): string[] {
  if (!existsSync(source)) return [];
  mkdirSync(destination, { recursive: true });
  const copiedFiles: string[] = [];
  for (const file of readdirSync(source)) {
    if (file.startsWith('.')) continue;
    const filePath = join(source, file);
    if (!statSync(filePath).isFile()) continue;
    copyFileSync(filePath, join(destination, file));
    copiedFiles.push(file);
  }
  return copiedFiles;
}

copyDirectoryFiles(join(here, 'dashboard'), join(outputDir, 'dashboard'));
const screenshots = copyDirectoryFiles(join(here, 'screenshots'), join(outputDir, 'screenshots'));
if (screenshots.length < 3) {
  process.stderr.write(`Insufficient screenshots: ${screenshots.length} provided. Submit 3: board, detail, and filtered views.\n`);
  process.exit(1);
}
for (const screenshot of screenshots) {
  if (!IMAGE_NAME.test(screenshot)) {
    process.stderr.write(`Invalid screenshot name: ${screenshot}. Use letters, digits, and . _ - (1-128 chars).\n`);
    process.exit(1);
  }
}

writeFileSync(join(outputDir, 'dossier.json'), buildDossier(outputDir, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

process.stdout.write(
  `Processed ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on watchlist, scored ${board.length} rows (${radar.early_size} early, ${radar.live_size} live)\n` +
  `Output: ${join(outputDir, 'board.json')}, ${join(outputDir, 'data.js')}, ${join(outputDir, 'dashboard')} (3 files), ${join(outputDir, 'screenshots')} (${screenshots.length} images), ${join(outputDir, 'dossier.json')}\n`
);
