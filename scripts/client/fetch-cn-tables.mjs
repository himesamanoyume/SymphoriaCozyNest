// 固定独立的国服客户端配置快照，按 Git blob ID 校验后才交给生成器。只写项目 tmp/。
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const commit = '152cf1699217f6d2df41fafd1f2a122d3da62e54';
const folder = 'tmp/cn-35614636';
const names = ['skill_level','skill','hero','hero_favorability_info','hero_favorability_gift','hero_favorability_exp','hero_grade','battle_info','battle_tag','profession',
  'pet','pet_rank','char_kibo','mount','mount_speed','pet_talent_upgrade','pet_starsoul','pet_dna','pet_dnapool','pet_egg','pet_dnadrop','pet_dna_type','pet_race',
  'pet_home_size','pet_feature','pet_favorability','pet_learningenum','pet_rare','pet_color','pet_talent','skillsub_attrup',
  'template_hero','template_petlevel','template_levelpressure','template_value','accessory_set','element_type','common_annotation',
  'battle_behaviortree','battlefield_item','battle_info_default',
  'enemy','enemy_pack','scene_mode','template_difficulty','world_difficulty_obj_level','world_difficulty','game','unit_property',
  'skillsub_ele_value','skillsub_logic','element_formula','abbys_buff','abbys_buff_group','buff_info','buff_displaycontent'];
const fetch = async url => (await promisify(execFile)('curl.exe', ['-fsSL','--proxy','http://127.0.0.1:7890','--retry','2',
  '--connect-timeout','12','--max-time','100','--compressed', url], { encoding:'buffer', maxBuffer: 32 * 1024 ** 2, windowsHide:true })).stdout;
const index = process.argv[2] ? readFileSync(process.argv[2]) : await fetch(`https://api.github.com/repos/X-Zero-L/AzurPromiliaData/git/trees/${commit}?recursive=1`);
const tree = JSON.parse(index);
if (tree.sha !== commit) throw Error('资源仓库版本不符');
const pending = ['version.json', ...names.map(name => `tables/${name}.json`)];
mkdirSync(join(folder, 'tables'), {recursive:true});
await Promise.all(Array.from({length:5}, async () => {
  while (pending.length) {
    const path = pending.shift(), dest = join(folder,path);
    const blob = tree.tree.find(item => item.path === `CN/${path}`);
    if (!blob) throw Error(`未找到 ${path}`);
    const bytes = existsSync(dest) ? readFileSync(dest) : await fetch(`https://raw.githubusercontent.com/X-Zero-L/AzurPromiliaData/${commit}/CN/${path}`);
    const sha = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
    if (blob.sha !== sha || bytes.length !== blob.size) throw Error(`文件校验失败 ${path}`);
    if (!existsSync(dest)) writeFileSync(dest,bytes,{flag:'wx'});
  }
}));
console.log(`已核验 ${names.length} 个国服客户端表与版本信息 ${commit}`);
