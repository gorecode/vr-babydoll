import { Bone, Group, Vector3 } from 'three';
import { expect, test } from 'vitest';
import { HandRig } from './Hands';

function fixture() {
  const scene = new Group();
  scene.name = 'Hand_R_Rig';
  const forearm = new Bone();
  forearm.name = 'forearm_R';
  forearm.position.z = -0.24;
  forearm.rotation.x = Math.PI / 2;
  scene.add(forearm);
  const palm = new Bone();
  palm.name = 'hand_R';
  palm.position.y = 0.234;
  forearm.add(palm);
  for (const finger of ['thumb', 'index', 'middle', 'ring', 'pinky']) {
    let parent = palm;
    for (let i = 1; i <= 3; i++) {
      const joint = new Bone();
      joint.name = finger + '_0' + i + '_R';
      joint.position.y = 0.03;
      parent.add(joint);
      parent = joint;
    }
  }
  const rig = new HandRig('R');
  expect(rig.attachAsset({ scene })).toBe(true);
  return rig;
}

test('extending the sleeve preserves the finger target at any wrist orientation', () => {
  const rig = fixture();
  rig.root.position.set(1, 1, -2);
  rig.root.rotation.set(0.3, 0.6, -0.8);
  const tip = rig.root.getObjectByName('index_03_R')!;
  const forearm = rig.root.getObjectByName('forearm_R')!;
  const before = tip.getWorldPosition(new Vector3());
  for (const elbow of [new Vector3(1, 0, -1), new Vector3(2, 0, 0)]) {
    rig.reachFrom(elbow);
    expect(forearm.getWorldPosition(new Vector3()).distanceTo(elbow)).toBeLessThan(1e-6);
    expect(tip.getWorldPosition(new Vector3()).distanceTo(before)).toBeLessThan(1e-6);
  }
});

test('tracked fingers bend independently, falling back to grip curl on missing poses', () => {
  const rig = fixture();
  const tip = new Group();
  const base = new Group();
  const knuckle = new Group();
  knuckle.position.z = -0.08;
  tip.position.z = -0.16;
  const joints = {
    'index-finger-metacarpal': base,
    'index-finger-phalanx-proximal': knuckle,
    'index-finger-tip': tip,
  };
  const bend = () => rig.root.getObjectByName('index_02_R')!.rotation.x;
  rig.setCurl(0.8);
  rig.update(1, joints);
  expect(Math.abs(bend())).toBeLessThan(0.05);
  expect(rig.root.getObjectByName('middle_02_R')!.rotation.x).toBeGreaterThan(0.7);
  tip.position.set(0, -0.04, -0.05);
  rig.update(1, joints);
  expect(bend()).toBeGreaterThan(1);
  tip.visible = false;
  rig.update(1, joints);
  expect(bend()).toBeCloseTo(0.88, 1);
});
