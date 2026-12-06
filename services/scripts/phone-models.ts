/**
 * Download the free, local speech models for the phone agent into <repo>/.models/ (gitignored).
 *
 *   pnpm --filter @soft-landing/services phone:models            # everything
 *   pnpm --filter @soft-landing/services phone:models whisper-bin  # one piece at a time
 *
 * Pieces (existing files are skipped):
 *   whisper-bin    whisper.cpp prebuilt CPU binaries (whisper-server) from the newest GitHub release
 *                  of ggml-org/whisper.cpp that ships `whisper-bin-x64.zip` (Windows) or
 *                  `whisper-bin-ubuntu-x64.tar.gz` (Linux). Tagged vX.Y.Z releases carry no assets;
 *                  the bNNNN build releases do, so we walk the release list.
 *   whisper-model  ggml-base.en-q5_1.bin (~57 MB) from huggingface.co/ggerganov/whisper.cpp
 *   piper-bin      Piper 2023.11.14-2 from rhasspy/piper (the last release with a native Windows
 *                  binary; its successor OHF-Voice/piper1-gpl publishes Python wheels only)
 *   piper-voice    en_US-lessac-medium .onnx + .onnx.json from huggingface.co/rhasspy/piper-voices
 *                  (piper-voices has no en_IN voice)
 *
 * Prints the env lines and the whisper-server start command at the end.
 */
import { spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MODELS = join(REPO, '.models');
const IS_WIN = process.platform === 'win32';
const EXE = IS_WIN ? '.exe' : '';

const WHISPER_MODEL = 'ggml-base.en-q5_1.bin';
const WHISPER_MODEL_URL = `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${WHISPER_MODEL}`;
const PIPER_TAG = '2023.11.14-2';
const PIPER_ASSET = IS_WIN ? 'piper_windows_amd64.zip' : 'piper_linux_x86_64.tar.gz';
const PIPER_URL = `https://github.com/rhasspy/piper/releases/download/${PIPER_TAG}/${PIPER_ASSET}`;
const VOICE = 'en_US-lessac-medium';
const VOICE_BASE = `https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/${VOICE}`;
const WHISPER_ASSET = IS_WIN ? 'whisper-bin-x64.zip' : 'whisper-bin-ubuntu-x64.tar.gz';

const dirs = {
  whisper: join(MODELS, 'whisper'),
  whisperBin: join(MODELS, 'whisper', 'bin'),
  piper: join(MODELS, 'piper'),
  voices: join(MODELS, 'piper', 'voices'),
};

function mb(bytes: number): string {
  return `${(bytes / 1e6).toFixed(1)} MB`;
}

async function download(url: string, dest: string): Promise<void> {
  if (existsSync(dest) && statSync(dest).size > 0) {
    console.log(`skip  ${dest} (exists, ${mb(statSync(dest).size)})`);
    return;
  }
  mkdirSync(dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  const t0 = Date.now();
  console.log(`get   ${url}`);
  const res = await fetch(url, { headers: { 'User-Agent': 'soft-landing-phone-models' }, redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status} for ${url}`);
  await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), createWriteStream(part));
  renameSync(part, dest);
  console.log(`done  ${dest} (${mb(statSync(dest).size)} in ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}

/** Windows' bundled bsdtar reads zip; a GNU tar earlier on PATH (Git Bash) does not, so call it by path. */
function extract(archive: string, into: string): void {
  mkdirSync(into, { recursive: true });
  const sysTar = IS_WIN ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  const tar = IS_WIN && !existsSync(sysTar) ? 'tar' : sysTar;
  let r = spawnSync(tar, ['-xf', archive, '-C', into], { stdio: 'inherit' });
  if (r.status !== 0 && IS_WIN) {
    r = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${archive}' -DestinationPath '${into}' -Force`],
      { stdio: 'inherit' },
    );
  }
  if (r.status !== 0) throw new Error(`could not extract ${archive}`);
}

function findFile(root: string, name: string): string | null {
  if (!existsSync(root)) return null;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const p = join(root, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === name.toLowerCase()) return p;
    if (entry.isDirectory()) {
      const hit = findFile(p, name);
      if (hit) return hit;
    }
  }
  return null;
}

interface GhAsset {
  name: string;
  browser_download_url: string;
  size: number;
}
interface GhRelease {
  tag_name: string;
  assets: GhAsset[];
}

async function latestWhisperAsset(): Promise<{ tag: string; asset: GhAsset }> {
  const headers: Record<string, string> = { 'User-Agent': 'soft-landing-phone-models', Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch('https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=20', { headers });
  if (!res.ok) throw new Error(`GitHub releases API: HTTP ${res.status} (rate limited? set GITHUB_TOKEN)`);
  const releases = (await res.json()) as GhRelease[];
  for (const r of releases) {
    const asset = r.assets.find((a) => a.name === WHISPER_ASSET);
    if (asset) return { tag: r.tag_name, asset };
  }
  throw new Error(`no ${WHISPER_ASSET} in the last 20 whisper.cpp releases`);
}

async function whisperBin(): Promise<void> {
  const server = findFile(dirs.whisperBin, `whisper-server${EXE}`);
  if (server) {
    console.log(`skip  whisper-server (exists: ${server})`);
    return;
  }
  const { tag, asset } = await latestWhisperAsset();
  console.log(`whisper.cpp release ${tag}: ${asset.name} (${mb(asset.size)})`);
  const archive = join(dirs.whisper, asset.name);
  await download(asset.browser_download_url, archive);
  extract(archive, dirs.whisperBin);
  if (!findFile(dirs.whisperBin, `whisper-server${EXE}`)) throw new Error(`whisper-server${EXE} not found in ${asset.name}`);
  rmSync(archive, { force: true });
}

async function whisperModel(): Promise<void> {
  await download(WHISPER_MODEL_URL, join(dirs.whisper, WHISPER_MODEL));
}

async function piperBin(): Promise<void> {
  const bin = findFile(dirs.piper, `piper${EXE}`);
  if (bin) {
    console.log(`skip  piper (exists: ${bin})`);
    return;
  }
  const archive = join(dirs.piper, PIPER_ASSET);
  await download(PIPER_URL, archive);
  extract(archive, dirs.piper);
  if (!findFile(dirs.piper, `piper${EXE}`)) throw new Error(`piper${EXE} not found in ${PIPER_ASSET}`);
  rmSync(archive, { force: true });
}

async function piperVoice(): Promise<void> {
  await download(`${VOICE_BASE}.onnx.json`, join(dirs.voices, `${VOICE}.onnx.json`));
  await download(`${VOICE_BASE}.onnx`, join(dirs.voices, `${VOICE}.onnx`));
}

const PIECES: Record<string, () => Promise<void>> = {
  'whisper-bin': whisperBin,
  'whisper-model': whisperModel,
  'piper-bin': piperBin,
  'piper-voice': piperVoice,
};

function report(): void {
  const server = findFile(dirs.whisperBin, `whisper-server${EXE}`);
  const model = join(dirs.whisper, WHISPER_MODEL);
  const piper = findFile(dirs.piper, `piper${EXE}`);
  const voice = join(dirs.voices, `${VOICE}.onnx`);
  const missing = [
    !server && 'whisper-bin',
    !existsSync(model) && 'whisper-model',
    !piper && 'piper-bin',
    !existsSync(voice) && 'piper-voice',
  ].filter(Boolean);
  console.log('\n# Add to .env (local, free speech):');
  console.log('WHISPER_SERVER_URL=http://127.0.0.1:8178');
  console.log(`PIPER_BIN=${piper ?? join(dirs.piper, 'piper', `piper${EXE}`)}`);
  console.log(`PIPER_MODEL=${voice}`);
  console.log('\n# Start whisper-server (keep it running):');
  console.log(`"${server ?? join(dirs.whisperBin, 'Release', `whisper-server${EXE}`)}" -m "${model}" --port 8178 --host 127.0.0.1`);
  if (missing.length) console.log(`\n# Still missing: ${missing.join(', ')} (re-run this script)`);
}

async function main(): Promise<void> {
  const wanted = process.argv.slice(2);
  const unknown = wanted.filter((w) => !(w in PIECES));
  if (unknown.length) {
    console.error(`unknown piece(s): ${unknown.join(', ')}. Choose from: ${Object.keys(PIECES).join(', ')}`);
    process.exit(2);
  }
  if (process.arch !== 'x64') console.warn(`warning: prebuilt binaries are x64; this machine is ${process.arch}`);
  mkdirSync(MODELS, { recursive: true });
  for (const name of wanted.length ? wanted : Object.keys(PIECES)) {
    console.log(`\n== ${name}`);
    await PIECES[name]!();
  }
  report();
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
