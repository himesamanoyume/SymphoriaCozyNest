import { dataUrl, fetchJSON } from '../data/client';
import type { RotationData } from './types';

let request: Promise<RotationData> | undefined;
export function loadRotationData(): Promise<RotationData> {
  return (request ??= fetchJSON<RotationData>(dataUrl('rotation')));
}
