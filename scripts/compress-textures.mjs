#!/usr/bin/env node
/**
 * Compresses embedded GLB textures to WebP to cut download size.
 * The three.js GLTFLoader supports EXT_texture_webp natively in modern browsers.
 *
 * Usage:
 *   node scripts/compress-textures.mjs [quality=90] [models...]
 *
 * Requires network/npx for `@gltf-transform/cli` (not a runtime dependency).
 * Blender scripts still produce PNG-textured GLBs as the source of truth;
 * run this pass after rebuilding assets, then verify with:
 *   npm run check:assets -- --strict
 */
import { spawnSync } from 'node:child_process';
import { existsSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
let quality = 90;
if (args[0] && /^\d+$/.test(args[0])) quality = Math.max(1, Math.min(100, Number(args.shift())));
const models = args.length ? args : ['public/models/basement.glb', 'public/models/pups.glb', 'public/models/hands.glb'];

for (const rel of models) {
  const input = resolve(root, rel);
  if (!existsSync(input)) {
    console.error(`✗ ${rel}: not found`);
    process.exitCode = 1;
    continue;
  }
  const tmp = `${input}.webp.tmp.glb`;
  const before = statSync(input).size;
  const res = spawnSync(
    'npx',
    ['--yes', '@gltf-transform/cli', 'webp', input, tmp, '--quality', String(quality)],
    { stdio: 'inherit', cwd: root },
  );
  if (res.status !== 0 || !existsSync(tmp)) {
    console.error(`✗ ${rel}: compression failed`);
    if (existsSync(tmp)) unlinkSync(tmp);
    process.exitCode = 1;
    continue;
  }
  renameSync(tmp, input);
  const after = statSync(input).size;
  console.log(
    `✓ ${rel}: ${(before / 1048576).toFixed(2)} MB → ${(after / 1048576).toFixed(2)} MB (−${Math.round((1 - after / before) * 100)}%)`,
  );
}
