import { BACKEND_LABEL, type ComputeBackend } from '../logic/computeBackend';

interface Props {
  /** 本次计算实际使用的算力后端；尚未探测时为 null。 */
  backend: ComputeBackend | null;
  /** 正在检测后端时显示「检测中」。 */
  pending?: boolean;
}

/** 求解结果里的计算方案标记：明确本次计算使用的算力方案（WebGPU / WebGL2 / CPU）。 */
export default function ComputeScheme({ backend, pending = false }: Props) {
  if (!backend && !pending) return null;
  const label = backend ? BACKEND_LABEL[backend] : '检测中';
  return <span className="solve-scheme" data-backend={backend ?? 'pending'}>计算方案：<b>{label}</b></span>;
}
