import {expect,it} from 'vitest';
import {read} from '../combat/fixtures/data';
import {probeAbyss} from '../../scripts/client/abyss-execution';

it('全部深渊预设按正式名册验证对象、触发、叠层及到期',()=>{
  const {results,problems}=probeAbyss(read('rotation'));
  expect(results).toHaveLength(26);
  expect(problems).toEqual([]);
});
