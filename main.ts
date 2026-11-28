import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

// This entrypoint converts one sealed snapshot into the ranked board and its local dashboard bundle.
// Keeping the assembly here explicit makes the emitted files easy to audit and reproduce.
const ROOT = dirname(fileURLToPath(import.meta.url));
const SCREENSHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const DOSSIER_TEXT_LIMIT = 65_536;
const DOSSIER_SCREENSHOTS = { max: 4, max_bytes: 524_288 };
const DOSSIER_DASHBOARD = { max_files: 400, max_bytes: 4_194_304 };

type CopyResult = string[];

function option(name: string, fallback: string): string {
  const flag = `--${name}`;
  const position = process.argv.indexOf(flag);
  if (position !== -1 && position + 1 < process.argv.length) return process.argv[position + 1]!;
  const attached = process.argv.find((value) => value.startsWith(`${flag}=`));
  return attached === undefined ? fallback : attached.slice(flag.length + 1);
}

function snapshotLocation(argument: string): string {
  return argument.endsWith('.json') ? argument : join(argument, 'snapshot.json');
}

// Copy only direct regular files so the output layout matches the dossier's flat asset contract.
function copyFlatFiles(sourceDir: string, targetDir: string): CopyResult {
  if (!existsSync(sourceDir)) return [];
  mkdirSync(targetDir, { recursive: true });
  const names: string[] = [];
  for (const name of readdirSync(sourceDir)) {
    if (name.startsWith('.')) continue;
    const source = join(sourceDir, name);
    if (!statSync(source).isFile()) continue;
    copyFileSync(source, join(targetDir, name));
    names.push(name);
  }
  return names.sort();
}

function fail(message: string, code: 1 | 2): never {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

const input = snapshotLocation(option('input', '/input'));
if (!existsSync(input)) {
  fail(`Snapshot file not found: ${input}. Supply --input with a JSON file or directory.`, 2);
}

const destination = option('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snapshot = parseSnapshot(readFileSync(input, 'utf8'));
const result = buildRadar(snapshot);
const boardProblem = boardIssue(result.board, snapshot);
if (boardProblem !== null) {
  fail(`Board validation failed: ${boardProblem}`, 1);
}

mkdirSync(destination, { recursive: true });
writeFileSync(join(destination, 'board.json'), `${JSON.stringify({ rows: result.board })}\n`);
writeFileSync(join(destination, 'data.js'), dataScript(result.radar));

const dashboardFiles = copyFlatFiles(join(ROOT, 'dashboard'), join(destination, 'dashboard'));
const screenshotFiles = copyFlatFiles(join(ROOT, 'screenshots'), join(destination, 'screenshots'));
if (screenshotFiles.length < 3) {
  fail(`Need at least 3 screenshots; found ${screenshotFiles.length}.`, 1);
}
for (const name of screenshotFiles) {
  if (!SCREENSHOT_NAME.test(name)) {
    fail(`Screenshot name is invalid: ${name}.`, 1);
  }
}

const dossier = buildDossier(destination, {
  text_max_bytes: DOSSIER_TEXT_LIMIT,
  screenshots: DOSSIER_SCREENSHOTS,
  dashboard: DOSSIER_DASHBOARD,
});
writeFileSync(join(destination, 'dossier.json'), dossier);

process.stdout.write(
  `Snapshot scored: ${result.board.length} ranked rows from ${snapshot.protocols.length} protocols; ` +
    `copied ${screenshotFiles.length} screenshots and ${dashboardFiles.length} dashboard files.\n`,
);
process.stdout.write(`Wrote the complete artifact set to ${destination}.\n`);
