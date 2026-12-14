import { expect, it } from 'vitest';
import { compilePetWindows } from '../../scripts/client/pet-windows.mjs';
import source from '../../data-wiki/pet-tracks.json';
import compiled from '../../src/data/hit-windows.json';
import { read } from './fixtures/data';

const pets = read('pet-skills'), local = read('hero-damage-local').skills;
const compile = (evidence = source) => compilePetWindows(evidence, pets, local, compiled.wiki);

it('奇波按形态0、同级原生来源和帧序重建，非满级变化也要阻止继续套用', () => {
  expect(compile()).toEqual(compiled.techniques);
  const stale = structuredClone(source);
  stale.skills['50032101'][2][0].ratio++;
  expect(() => compile(stale)).toThrow(/同级元素冲突 50032101\/2/);
  const duplicate = structuredClone(source);
  const frames = duplicate.skills['50013101'][1][0].frames;
  frames[1][3] = frames[0][3];
  expect(() => compile(duplicate)).toThrow(/命中轨道不符 50013101@1/);
  const concurrent = structuredClone(source);
  const claw = concurrent.skills['50021601'][2][0].behaviors;
  claw[1] = claw[0];
  expect(() => compile(concurrent)).toThrow(/同帧行为冲突 50021601@2/);
  const other = structuredClone(source);
  other.skills['50036001'][1][0].frames[0][0] = 1;
  expect(() => compile(other)).toThrow(/动作分组变化 50036001@1/);
});
