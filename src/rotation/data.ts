import { DataVersionError, fetchJSON } from '../data/client';
import { combatResourceReady } from '../data/combatLoading';
import { combatVersion } from '../data/combatRules';
import { rotationHash, sharedHash } from './version';
import type { RotationData } from './types';

let request: Promise<RotationData> | undefined;
export function loadRotationData(): Promise<RotationData> {
  return (request ??= fetchJSON<RotationData>(`/data/rotation.json?v=${rotationHash.slice(0, 16)}`).then(async data => {
    if (!data.petTechniques || !data.joint || data.source?.exportVersion !== combatVersion || data.source.sharedHash !== sharedHash) throw new DataVersionError('rotation');
    if (globalThis.crypto?.subtle) {
      const bytes = new TextEncoder().encode(JSON.stringify(data));
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      if (Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('') !== rotationHash) throw new DataVersionError('rotation');
    }
    combatResourceReady('rotation');
    return data;
  }));
}
