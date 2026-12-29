import { DataVersionError, dataUrl, fetchJSON } from '../data/client';
import { combatResourceReady } from '../data/combatLoading';
import { combatVersion } from '../data/combatRules';
import { sharedHash } from './version';
import type { RotationData } from './types';

let request: Promise<RotationData> | undefined;
export function loadRotationData(): Promise<RotationData> {
  return (request ??= fetchJSON<RotationData>(dataUrl('rotation')).then(data => {
    if (!data.petTechniques || !data.joint || !data.dynamicToughness || data.source?.exportVersion !== combatVersion || data.source.sharedHash !== sharedHash) throw new DataVersionError('rotation');
    combatResourceReady('rotation');
    return data;
  }));
}
