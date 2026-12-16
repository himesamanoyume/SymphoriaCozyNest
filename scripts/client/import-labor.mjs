// node scripts/client/import-labor.mjs <CN/tables/home_labor_efficiency.json>
// 国服资源 3292500，X-Zero-L/AzurPromiliaData@9af959edb3。仅提取毕业牛马使用的资质效果，单位为万分比。
import { readFileSync, writeFileSync } from 'node:fs';

const { name, rows } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
if (name !== 'home_labor_efficiency' || rows.length !== 100) throw Error('工种效率表不匹配');
const fields = ['TimeReduct', 'AccessoryTimeReduct', 'GatherTimeReduct', 'WaterTimeReduct', 'SeedRecycle', 'SeedHarvest', 'EggTimeReduct'];
const lines = fields.map(field => {
  const values = rows.map((row, i) => {
    const value = row[field];
    if (row.id !== i + 1 || !Number.isInteger(value) || value < 0 || value > 10000) throw Error(`工种资质 ${i + 1}：${field} 无效`);
    return value;
  });
  return `  "${field}": ${JSON.stringify(values)}`;
});
writeFileSync('src/data/labor-efficiency.json', `{\n${lines.join(',\n')}\n}\n`, 'utf8');
