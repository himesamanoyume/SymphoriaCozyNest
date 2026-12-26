// node scripts/client/stage-combat.mjs <导出目录> <游戏版本> [导出批次]
// 仅在项目 tmp/ 内重编译并对照，不覆盖 public/ 或 src/。可用 audit:data -- --against=... 复核差异。
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { clientVersion, pickVersion } from './pick-version.mjs';
import { readBatch, inspectBatch, diffBatch } from './combat-data.mjs';
import { ruleSources, ruleLock, ruleChanges } from './rule-sources.mjs';
import { checkSkillCosts, skillCostRows } from './skill-costs.mjs';

const [input, game, wanted] = process.argv.slice(2);
if (!input || !game) throw Error('请指定导出目录、客户端游戏版本和可选的导出批次');
const dir = resolve(input), version = pickVersion(dir, wanted);
const env = { ...process.env, SYMPHORIA_CLIENT_VERSION: clientVersion(version, game) };
const tmp = resolve('tmp');
mkdirSync(tmp, { recursive: true });
const stage = mkdtempSync(join(tmp, 'combat-batch-'));
console.log(`临时批次：${stage}`);
for (const folder of ['public/data', 'src/data', 'data-wiki']) mkdirSync(join(stage, folder), { recursive: true });
for (const name of ['meta', 'hero-damage', 'hero-skills', 'loadout', 'pet-builds', 'pet-skills', 'soulessence', 'enemies']) {
  const path = `public/data/${name}.json`;
  copyFileSync(path, join(stage, path));
}
copyFileSync('src/data/pet-bond.json', join(stage, 'src/data/pet-bond.json'));
copyFileSync('src/data/combat-rules.json', join(stage, 'src/data/combat-rules.json'));
// 四件套仍由原有规则包提供；新版词条校验不再重写该包。
copyFileSync('src/data/effect-values.json', join(stage, 'src/data/effect-values.json'));
for (const name of ['hero-damage', 'form-tracks', 'pet-tracks']) {
  const path = `data-wiki/${name}.json`;
  copyFileSync(path, join(stage, path));
}
function run(script, ...args) {
  execFileSync(process.execPath, [resolve('scripts/client', `${script}.mjs`), ...args], { cwd: stage, env, windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'] });
}
run('build-hero-damage-local', dir, 'public/data/hero-damage-local.json', version);
run('build-hero-skill-tree', dir, 'public/data/hero-skill-tree.json', 'public/data/hero-damage-local.json', version);
run('build-hero-element-config', dir, version);
run('build-enemy-break', dir, 'public/data/enemy-break.json', version);
run('compile-hero-formulas', dir, game, version);
run('compile-effect-values', '--check');
run('compile-hit-windows');
const next = readBatch(stage);
const { manifest, errors } = inspectBatch(next);
const changes = diffBatch(readBatch(), next);
const rules = ruleChanges(JSON.parse(readFileSync('scripts/client/rules.lock.json', 'utf8')), ruleLock(ruleSources(next)));
const costs = checkSkillCosts(next['hero-skills'], skillCostRows(dir, version));
errors.push(...costs.errors);
writeFileSync(join(stage, 'review.json'), JSON.stringify({ manifest, errors, changes, rules, costs }, null, 2), 'utf8');
console.log(`主动技能（含星临者双外观）：星鸣 ${costs.counts.echo}、星决 ${costs.counts.ultimate}、星携 ${costs.counts.carry} 档；星携冷却口径不同 ${costs.carryDifferences.length} 档，单列待核`);
console.log(`需复核规则 ${rules.length} 档；候选指纹 ${manifest.batch}`);
for (const rule of rules.slice(0, 20)) console.log(rule.key, rule.kind);
console.log(`批次 ${version} · 游戏 ${game} · 交叉校验错误 ${errors.length} · 变更 ${changes.length} 项`);
for (const error of errors.slice(0, 20)) console.error(error);
for (const change of changes.slice(0, 20)) console.log(change.path, change.kind);
if (errors.length) process.exitCode = 1;
