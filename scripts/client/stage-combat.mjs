// node scripts/client/stage-combat.mjs <导出目录> <游戏版本> [导出批次]
// 仅在项目 tmp/ 内重编译并对照，不覆盖 public/ 或 src/。可用 audit:data -- --against=... 复核差异。
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { clientVersion, pickVersion } from './pick-version.mjs';
import { combatSource } from './combat-source.mjs';
import { readBatch, inspectBatch, diffBatch } from './combat-data.mjs';
import { ruleSources, ruleLock, ruleChanges } from './rule-sources.mjs';
import { checkSkillCosts, skillCostRows } from './skill-costs.mjs';
import { extensionReview } from './roster.mjs';
import {readMechanismLock,formatMechanismLock} from './mechanism-lock.mjs';

const [input, game, wanted] = process.argv.slice(2);
if (!input || !game) throw Error('请指定导出目录、客户端游戏版本和可选的导出批次');
const dir = resolve(input), version = pickVersion(dir, wanted);
if (version !== combatSource.version || game!==combatSource.game) throw Error(`需要已核验的 ${combatSource.game} / ${combatSource.version} 批次`);
const env = { ...process.env, SYMPHORIA_CLIENT_VERSION: clientVersion(version, game),
  SYMPHORIA_CN_DIR: resolve(process.env.SYMPHORIA_CN_DIR ?? `tmp/cn-${combatSource.cn}`) };
const tmp = resolve('tmp');
mkdirSync(tmp, { recursive: true });
const stage = mkdtempSync(join(tmp, 'combat-batch-'));
console.log(`临时批次：${stage}`);
for (const folder of ['public/data', 'src/data', 'src/rotation']) mkdirSync(join(stage, folder), { recursive: true });
copyFileSync('src/data/combat-manifest.json', join(stage,'src/data/combat-manifest.json'));
function run(script, ...args) {
  execFileSync(process.execPath, [resolve('scripts/client', `${script}.mjs`), ...args], { cwd: stage, env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
}
try {
  run('build-rotation-data', dir);
  run('compile-effect-values', '--check');
} catch(error) {
  writeFileSync(join(stage,'review.json'),JSON.stringify({version,game,errors:[error.stderr?.toString()||error.message],incomplete:true},null,2),'utf8');
  throw error;
}
const next = readBatch(stage);
const { manifest, errors } = inspectBatch(next);
const before=readBatch();
const changes = diffBatch(before, next);
const rules = ruleChanges(JSON.parse(readFileSync('scripts/client/rules.lock.json', 'utf8')), ruleLock(ruleSources(next)));
const costs = checkSkillCosts(next['hero-skills'], skillCostRows(dir, version));
errors.push(...costs.errors);
const oldTracks=JSON.parse(readFileSync('scripts/client/mechanisms.lock.json','utf8'));
const newTracks=readMechanismLock(dir,next);
writeFileSync(join(stage,'mechanisms.lock.json'),formatMechanismLock(newTracks),'utf8');
const extension=extensionReview(before,next,rules,oldTracks.entries,newTracks.entries);
console.log(`原始轨道 ${Object.keys(newTracks.entries).length} 个技能，变化 ${extension.mechanisms.length} 个`);
writeFileSync(join(stage, 'review.json'), JSON.stringify({ manifest, errors, changes, rules, costs,extension }, null, 2), 'utf8');
console.log(`新增角色 ${extension.heroes.length}，新增奇波 ${extension.pets.length}，规则需审阅 ${extension.review.length} 档，关联目录变化 ${Object.keys(extension.catalogs).length} 类`);
console.log(`主动技能（含星临者双外观）：星鸣 ${costs.counts.echo}、星决 ${costs.counts.ultimate}、星携 ${costs.counts.carry} 档；星携冷却口径不同 ${costs.carryDifferences.length} 档，单列待核`);
console.log(`需复核规则 ${rules.length} 档；候选指纹 ${manifest.batch}`);
for (const rule of rules.slice(0, 20)) console.log(rule.key, rule.kind);
console.log(`批次 ${version} · 游戏 ${game} · 交叉校验错误 ${errors.length} · 变更 ${changes.length} 项`);
for (const error of errors.slice(0, 20)) console.error(error);
for (const change of changes.slice(0, 20)) console.log(change.path, change.kind);
if (errors.length || (process.argv.includes('--strict') && (changes.length || rules.length || extension.mechanisms.length || oldTracks.digest!==newTracks.digest))) process.exitCode = 1;
