#!/usr/bin/env node
/**
 * Validates GLB assets in public/models against docs/CONTRACTS.md.
 * Usage: node scripts/check-assets.mjs [--strict]
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const strict = process.argv.includes('--strict') || process.env.STRICT_ASSETS === '1';

function readGlb(relPath) {
  const path = resolve(root, relPath);
  if (!existsSync(path)) return { exists: false, path };
  const buf = readFileSync(path);
  if (buf.toString('utf8', 0, 4) !== 'glTF') {
    return { exists: true, error: 'not a GLB (bad magic)' };
  }
  const version = buf.readUInt32LE(4);
  const totalLength = buf.readUInt32LE(8);
  let offset = 12;
  let json = null;
  let binLength = 0;
  while (offset < buf.length) {
    const chunkLength = buf.readUInt32LE(offset);
    const chunkType = buf.readUInt32LE(offset + 4);
    const data = buf.subarray(offset + 8, offset + 8 + chunkLength);
    if (chunkType === 0x4e4f534a) json = JSON.parse(data.toString('utf8').replace(/\0+$/, ''));
    if (chunkType === 0x004e4942) binLength = chunkLength;
    offset += 8 + chunkLength;
  }
  if (!json) return { exists: true, error: 'missing JSON chunk' };
  const nodes = (json.nodes ?? []).map((n) => n.name).filter(Boolean);
  const animations = (json.animations ?? []).map((a) => a.name);
  const meshes = json.meshes ?? [];
  const accessors = json.accessors ?? [];
  let triangles = 0;
  for (const mesh of meshes) {
    for (const prim of mesh.primitives ?? []) {
      const count = prim.indices != null ? accessors[prim.indices]?.count ?? 0 : accessors[prim.attributes?.POSITION]?.count ?? 0;
      triangles += Math.floor(count / 3);
    }
  }
  const skins = (json.skins ?? []).length;
  return {
    exists: true,
    path,
    bytes: statSync(path).size,
    binLength,
    version,
    totalLength,
    nodes,
    nodeSet: new Set(nodes),
    animations,
    meshes: meshes.length,
    triangles,
    skins,
    materials: (json.materials ?? []).length,
    images: (json.images ?? []).length,
    textures: (json.textures ?? []).length,
  };
}

const problems = [];

function requireNodes(asset, label, names) {
  for (const name of names) {
    const ok = asset.nodeSet.has(name) || [...asset.nodeSet].some((n) => n.startsWith(name));
    if (!ok) problems.push(`${label}: missing node «${name}»`);
  }
}

const pups = readGlb('public/models/pups.glb');
if (!pups.exists) {
  if (strict) problems.push('public/models/pups.glb: missing');
  else console.log('· pups.glb: not built yet (skipped)');
} else if (pups.error) {
  problems.push(`pups.glb: ${pups.error}`);
} else {
  const bones = [
    'root', 'pelvis', 'spine_01', 'spine_02', 'chest', 'neck', 'head',
    'clavicle.L', 'upper_arm.L', 'forearm.L', 'hand.L',
    'clavicle.R', 'upper_arm.R', 'forearm.R', 'hand.R',
    'thigh.L', 'shin.L', 'foot.L', 'toe.L',
    'thigh.R', 'shin.R', 'foot.R', 'toe.R',
  ];
  requireNodes(pups, 'pups.glb', bones);
  for (const clip of ['idle', 'blink', 'giggle', 'cry', 'sleep', 'surprise']) {
    if (!pups.animations.includes(clip)) problems.push(`pups.glb: missing animation «${clip}»`);
  }
  if (pups.skins < 1) problems.push('pups.glb: no skin (armature) exported');
  if (pups.bytes > 15 * 1024 * 1024) problems.push(`pups.glb: too large (${(pups.bytes / 1048576).toFixed(1)} MB > 15 MB)`);
  if (pups.triangles > 120000) problems.push(`pups.glb: too many triangles (${pups.triangles})`);
  console.log(`· pups.glb: ${(pups.bytes / 1048576).toFixed(2)} MB, ${pups.triangles} tris, ${pups.meshes} meshes, ${pups.skins} skin(s), clips: ${pups.animations.join(', ')}`);
}

const basement = readGlb('public/models/basement.glb');
if (!basement.exists) {
  if (strict) problems.push('public/models/basement.glb: missing');
  else console.log('· basement.glb: not built yet (skipped)');
} else if (basement.error) {
  problems.push(`basement.glb: ${basement.error}`);
} else {
  requireNodes(basement, 'basement.glb', [
    'Floor', 'Ceiling', 'Wall_Back', 'Wall_Front', 'Wall_Left', 'Wall_Right',
    'Table_Top', 'Cradle', 'Door', 'Lamp_Bulb', 'Lamp_Cord',
  ]);
  if (basement.bytes > 30 * 1024 * 1024) problems.push(`basement.glb: too large (${(basement.bytes / 1048576).toFixed(1)} MB > 30 MB)`);
  if (basement.triangles > 300000) problems.push(`basement.glb: too many triangles (${basement.triangles})`);
  console.log(`· basement.glb: ${(basement.bytes / 1048576).toFixed(2)} MB, ${basement.triangles} tris, ${basement.meshes} meshes, ${basement.materials} materials, ${basement.images} images`);
}

const hands = readGlb('public/models/hands.glb');
if (!hands.exists) {
  if (strict) problems.push('public/models/hands.glb: missing');
  else console.log('· hands.glb: not built yet (skipped)');
} else if (hands.error) {
  problems.push(`hands.glb: ${hands.error}`);
} else {
  const handBones = [];
  for (const side of ['R', 'L']) {
    for (const base of ['forearm', 'hand']) handBones.push(`${base}_${side}`);
    for (const finger of ['thumb', 'index', 'middle', 'ring', 'pinky']) {
      for (const joint of ['01', '02', '03']) handBones.push(`${finger}_${joint}_${side}`);
    }
  }
  requireNodes(hands, 'hands.glb', handBones);
  requireNodes(hands, 'hands.glb', ['Hand_R_Rig', 'Hand_L_Rig', 'Hand_R_Mesh', 'Hand_L_Mesh']);
  if (hands.skins < 2) problems.push(`hands.glb: expected 2 skins (L and R), got ${hands.skins}`);
  if (hands.bytes > 8 * 1024 * 1024) problems.push(`hands.glb: too large (${(hands.bytes / 1048576).toFixed(1)} MB > 8 MB)`);
  if (hands.triangles > 60000) problems.push(`hands.glb: too many triangles (${hands.triangles})`);
  if (hands.images < 4) problems.push(`hands.glb: expected baked skin/fabric textures, got ${hands.images} images`);
  console.log(`· hands.glb: ${(hands.bytes / 1048576).toFixed(2)} MB, ${hands.triangles} tris, ${hands.meshes} meshes, ${hands.skins} skins, ${hands.materials} materials, ${hands.images} images`);
}

if (problems.length) {
  console.error('\nAsset problems:');
  for (const p of problems) console.error('  ✗ ' + p);
  process.exit(1);
}
console.log('\nAsset check passed' + (strict ? ' (strict)' : ''));
