import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';

export const DOSSIER_SCHEMA = 'makefun/dossier/v1';
export const DOSSIER_MAX_BYTES = 4 * 1024 * 1024;
export const DOSSIER_MAX_IMAGES = 8;
export const PLAIN_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
export const TEXT_FILE = /\.(?:html|css|js|json|mjs|svg|md|txt)$/;

export interface DossierCaps {
  text_max_bytes: number;
  screenshots?: { max: number; max_bytes: number };
  dashboard?: { max_files: number; max_bytes: number };
}

export class DossierError extends Error {
  constructor(message: string) { super(message); this.name = 'DossierError'; }
}

const byCodeUnit = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const bytes = (s: string): number => Buffer.byteLength(s, 'utf8');
const hash = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const readCapped = (path: string, cap: number, what: string): Uint8Array => {
  let size: number;
  try { const st = lstatSync(path); if (!st.isFile()) throw new Error(); size = st.size; } catch { throw new DossierError(`buildDossier: ${what} is not a regular file`); }
  if (size > cap) throw new DossierError(`buildDossier: ${what} is ${size} bytes, over the ${cap} a dossier reads`);
  let fd: number;
  try { fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW); } catch { throw new DossierError(`buildDossier: ${what} is not a regular file`); }
  try { const n = fstatSync(fd).size; if (n > cap) throw new DossierError(`buildDossier: ${what} is ${n} bytes, over the ${cap} a dossier reads`); const out = Buffer.alloc(n); let at = 0; while (at < n) { const got = readSync(fd, out, at, n - at, at); if (!got) break; at += got; } return new Uint8Array(out.subarray(0, at)); } finally { closeSync(fd); }
};
const lineCount = (b: Uint8Array): number => b.length === 0 ? 0 : [...b].filter(x => x === 10).length + (b[b.length - 1] === 10 ? 0 : 1);
const fenceFor = (s: string): string => { let n = 0; for (const r of s.match(/`+/g) ?? []) n = Math.max(n, r.length); return '`'.repeat(Math.max(3, n + 1)); };
const canonicalJson = (v: unknown): string => {
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw new TypeError('canonicalJson: non-finite number'); return JSON.stringify(v); }
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (typeof v === 'object') { const o = v as Record<string, unknown>; return `{${Object.keys(o).sort(byCodeUnit).map(k => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`; }
  throw new TypeError(`canonicalJson: a ${typeof v} has no JSON form`);
};

function dashboardFiles(root: string, cap: DossierCaps['dashboard']): { path: string; size: number }[] {
  try { if (!lstatSync(root).isDirectory()) throw new Error(); } catch { throw new DossierError('buildDossier: no dashboard/ directory: the page and its source are what the judge reads'); }
  const out: { path: string; size: number }[] = [], stack = ['']; let total = 0;
  while (stack.length) { const rel = stack.pop()!; for (const e of readdirSync(rel ? join(root, rel) : root, { withFileTypes: true })) { const p = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) { if (e.name.startsWith('.')) throw new DossierError(`buildDossier: dashboard/${p} is a dot-directory`); stack.push(p); } else if (e.isFile()) { if (!PLAIN_NAME.test(e.name)) throw new DossierError(`buildDossier: dashboard/${p}: invalid file name`); const size = lstatSync(join(root, p)).size; out.push({ path: p, size }); total += size; if (cap && (out.length > cap.max_files || total > cap.max_bytes)) throw new DossierError(`buildDossier: dashboard caps exceeded`); } else throw new DossierError(`buildDossier: dashboard/${p} is neither a file nor a directory`); } }
  return out.sort((a, b) => byCodeUnit(a.path, b.path));
}

export function buildDossier(dir: string, caps: DossierCaps): Uint8Array {
  if (!Number.isSafeInteger(caps.text_max_bytes) || caps.text_max_bytes <= 0) throw new DossierError(`buildDossier: caps.text_max_bytes must be a positive integer, not ${String(caps.text_max_bytes)}`);
  const files = dashboardFiles(join(dir, 'dashboard'), caps.dashboard);
  let names: string[];
  try { names = readdirSync(join(dir, 'screenshots'), { withFileTypes: true }).filter(e => e.isFile() && !e.name.startsWith('.')).map(e => e.name).sort(byCodeUnit); } catch { throw new DossierError('buildDossier: no screenshots/ directory: the first screenshot is the cover'); }
  if (!names.length) throw new DossierError('buildDossier: screenshots/ holds no image: the first is the cover');
  const maxImages = caps.screenshots?.max ?? DOSSIER_MAX_IMAGES, maxImageBytes = caps.screenshots?.max_bytes ?? DOSSIER_MAX_BYTES;
  if (names.length > maxImages) throw new DossierError(`buildDossier: screenshots/ holds more than the ${maxImages} files it may`);
  const images = names.map(name => { if (!PLAIN_NAME.test(name)) throw new DossierError(`buildDossier: screenshots/${name}: invalid name`); const b = readCapped(join(dir, 'screenshots', name), maxImageBytes, `screenshots/${name}`); const media_type = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : null; if (!media_type) throw new DossierError(`buildDossier: screenshots/${name} is neither a PNG nor a JPEG`); return { name, media_type, sha256: hash(b), base64: Buffer.from(b).toString('base64') }; });
  const head = ['## Dashboard', '', `Files: ${files.length} (${files.reduce((n, f) => n + f.size, 0)} bytes)`, ...files.map(f => `- ${f.path} (${f.size} bytes)`), '', '## Source', '', ''].join('\n');
  let text = head;
  for (const f of files.filter(f => TEXT_FILE.test(f.path))) { const b = readCapped(join(dir, 'dashboard', f.path), DOSSIER_MAX_BYTES, `dashboard/${f.path}`); const s = new TextDecoder().decode(b), fence = fenceFor(s), ext = f.path.slice(f.path.lastIndexOf('.') + 1), lang = ext === 'mjs' ? 'js' : ext; text += `### ${f.path}\n\n${b.length} bytes, ${lineCount(b)} line${lineCount(b) === 1 ? '' : 's'}\n\n${fence}${lang}\n${s}${s.endsWith('\n') ? '' : '\n'}${fence}\n\n`; }
  const cut = `[Cut at ${caps.text_max_bytes} bytes: 0 files and 0 bytes left out.]\n`; if (bytes(text) + bytes(cut) > caps.text_max_bytes) text = `${head}${cut}`; const doc = { schema: DOSSIER_SCHEMA, cover: 0, text: text.replace(/\n+$/, '\n'), images }; const out = Buffer.from(canonicalJson(doc)); if (out.length > DOSSIER_MAX_BYTES) throw new DossierError(`buildDossier: the dossier is ${out.length} bytes, over the ${DOSSIER_MAX_BYTES} one holds`); return new Uint8Array(out);
}

export { canonicalJson };
