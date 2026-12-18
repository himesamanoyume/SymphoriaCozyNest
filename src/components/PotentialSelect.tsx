import { AXIS_GRADE_LETTERS } from '../logic/petBuild';
import Combobox from './Combobox';

const options = AXIS_GRADE_LETTERS.map((label, index) => ({
  label, value: String(index + 1), labelClassName: `potential-grade grade-${label}`,
}));

interface Props {
  label: string;
  value: string;
  onChange: (value: string) => void;
  clearable?: boolean;
}

/** 预设和笔记仍以原来的档位存储；只有笔记允许留空。 */
export default function PotentialSelect({ label, value, onChange, clearable }: Props) {
  return <Combobox compact className="potential-select" ariaLabel={label} options={options}
    value={value ? String(Number(value)) : ''} onChange={onChange}
    emptyLabel={clearable ? '未选择' : undefined} placeholder="待核对" />;
}
