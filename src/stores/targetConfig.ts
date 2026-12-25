import { createPersistentStore } from './persist';
import type { BattleState } from '../logic/conditions';
import type { TargetProfile } from '../logic/damage';
import type { RotationCustomEffect, RotationWave } from '../rotation/types';

export interface SavedBuildTarget {
  enemyId: string;
  enemyLevel: number;
  target: TargetProfile;
  battleStates: BattleState;
}

export interface SavedRotationTarget {
  waves: RotationWave[];
  effects: RotationCustomEffect[];
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** 毕业搭配的目标敌人与战斗状态，独立于配队求解结果保存。 */
export const buildTargetStore = createPersistentStore<SavedBuildTarget | null>({
  key: 'symphoria.buildTarget.v1',
  version: 1,
  fallback: () => null,
  validate: (value): value is SavedBuildTarget | null => value === null ||
    (record(value) && typeof value.enemyId === 'string' && Number.isFinite(value.enemyLevel) &&
      record(value.target) && record(value.battleStates)),
});

/** 排轴模拟的目标敌人波次与自定义环境效果，独立于排轴求解结果保存。 */
export const rotationTargetStore = createPersistentStore<SavedRotationTarget | null>({
  key: 'symphoria.rotationTarget.v1',
  version: 1,
  fallback: () => null,
  validate: (value): value is SavedRotationTarget | null => value === null ||
    (record(value) && Array.isArray(value.waves) && Array.isArray(value.effects)),
});
