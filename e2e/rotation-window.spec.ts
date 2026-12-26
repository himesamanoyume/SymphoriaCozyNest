import { expect, test, type Page } from '@playwright/test';
import { readReplay } from './rotation-rows';

async function longReplay(page:Page) {
  await page.addInitScript(()=>{
    const heroId='199008';
    const segments=Array.from({length:125},(_,i)=>({id:`heavy-${i}`,componentKey:'19900801:seg:7',hits:1,groupId:null,
      consume:{},produce:i%5===0?{火:1,风:1,地:1,木:1,水:1,雷:1,光:1}:{} }));
    localStorage.setItem('symphoria.rotationAxis.v1',JSON.stringify({version:1,heroId,segments,groups:[]}));
    localStorage.setItem('symphoria.heroGrades.v1',JSON.stringify({[heroId]:2}));
    const enemy={id:'target',name:'目标',category:'普通',elements:['无'],level:100,defense:100,hp:1e9,maxHp:1e9,
      resistance:0,elementResistance:0,toughness:0,toughnessMax:0,canBreak:false,broken:false,brokenUntil:0,enraged:false};
    localStorage.setItem('symphoria.rotationTarget.v1',JSON.stringify({waves:[{id:'one',name:'一',gapMs:0,enemies:[enemy]}],effects:[]}));
  });
  await page.goto('/rotation');
  const list=page.locator('.rotation-detail-left .axis-result');
  await expect(list.locator('.rotation-detail-row').first()).toBeVisible({timeout:20000});
  const count=Number(await page.locator('.rotation-detail-summary b').nth(2).innerText());
  expect(count).toBeGreaterThan(1000);
  const stats=await list.evaluate(el=>({rows:el.querySelectorAll('.rotation-detail-row').length,nodes:el.querySelectorAll('*').length,
    viewport:el.clientHeight,scrollHeight:el.scrollHeight,readyMs:Math.round(performance.now())}));
  console.log('长轴首屏',count,stats);
  return {count,list,stats};
}

test('排轴千行回放只挂载视口和前后缓冲，保留全量汇总、选中与计算过程',async({page})=>{
  const {count,list,stats}=await longReplay(page);
  expect(stats.rows).toBeLessThanOrEqual(75);
  const total=await page.locator('.rotation-detail-summary b').first().innerText();
  await expect(page.locator('.rotation-detail-left .axis-share-total')).toContainText(total);
  const rows=list.locator('.rotation-detail-row');
  await list.evaluate(el=>{el.scrollTop=el.scrollHeight/2;});
  await expect.poll(async()=>Number(await rows.first().locator('.axis-result-order').innerText())).toBeGreaterThan(300);
  const middle=rows.nth(55);
  await middle.click();
  const selected=await list.locator('.is-selected .axis-result-order').innerText();
  const detail=page.locator('.rotation-row-detail .rotation-detail-meta');
  const time=await detail.innerText();
  await list.locator('.is-selected .axis-result-calc').click();
  await expect(page.locator('.term-tip.is-pinned')).toContainText('期望伤害');
  await page.keyboard.press('Escape');
  const top=await list.evaluate(el=>el.scrollTop);
  await list.evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await expect(rows.last().locator('.axis-result-order')).toHaveText(String(count));
  // 20 行列表本身可高于浏览器窗口，核对的是列表滚动视口的尾部。
  await expect.poll(()=>list.evaluate(el=>Math.abs(el.querySelector('.axis-result-item:last-child')!.getBoundingClientRect().bottom-el.getBoundingClientRect().bottom))).toBeLessThan(5);
  await expect(list.locator('.is-selected')).toHaveCount(0);
  expect(await detail.innerText()).toBe(time);
  await list.evaluate((el,offset)=>{el.scrollTop=offset;},top);
  await expect(list.locator('.is-selected .axis-result-order')).toHaveText(selected);
  await list.evaluate(el=>{el.scrollTop=0;});
  await expect(rows.first().locator('.axis-result-order')).toHaveText('1');
  const replay=await readReplay(page);
  console.log('全轴逐窗读取',replay.rows.length,'峰值行数',replay.peak);
  expect(replay.peak).toBeLessThanOrEqual(125);
  expect(replay.rows.reduce((sum,r)=>sum+r.damage,0)).toBe(Number(total.replace(/\D/g,'')));
  await list.evaluate(el=>{el.scrollTop=0;});
  await expect(rows.first().locator('.axis-result-order')).toHaveText('1');
  await page.getByRole('tab',{name:'每一段'}).click();
  const legend=page.locator('.rotation-detail-left .axis-share-legend');
  await expect(page.locator('.axis-share-total')).toContainText(`${count} 段`);
  expect(await legend.locator('li').count()).toBeLessThan(150);
  await legend.evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await expect(legend.locator('li[aria-posinset]').last()).toContainText(`${count}.`);
  await page.setViewportSize({width:390,height:840});
  await list.scrollIntoViewIfNeeded();
  await list.evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await expect(rows.last().locator('.axis-result-order')).toHaveText(String(count));
  await expect.poll(()=>list.evaluate(el=>{
    const last=el.querySelector('.axis-result-item:last-child')!;
    return Math.abs(last.getBoundingClientRect().bottom-el.getBoundingClientRect().bottom);
  })).toBeLessThan(5);
  expect(await list.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  // 末尾直接重算另一条长轴，不能残留上一次的偏移和行高。
  await page.locator('.rotation-enemy-fields input').nth(1).fill(String(Math.floor(Number(total.replace(/\D/g,''))/2)));
  await expect(page.locator('.rotation-detail-summary')).toContainText('已击杀全部敌人');
  const shorter=Number(await page.locator('.rotation-detail-summary b').nth(2).innerText());
  expect(shorter).toBeGreaterThan(150);
  expect(shorter).toBeLessThan(count);
  await expect(rows.first().locator('.axis-result-order')).toHaveText('1');
  await expect.poll(()=>list.evaluate(el=>el.scrollTop)).toBe(0);
  await expect.poll(()=>legend.evaluate(el=>el.scrollTop)).toBe(0);
  await expect.poll(()=>list.evaluate(el=>{
    const items=Array.from(el.querySelectorAll('.axis-result-item'),node=>node.getBoundingClientRect());
    return items.length>20 && Math.abs(items[0].top-el.getBoundingClientRect().top)<5 &&
      items.every((r,i)=>!i || Math.abs(r.top-items[i-1].bottom-3)<1);
  })).toBe(true);
  await legend.evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await expect(legend.locator('li[aria-posinset]').last()).toContainText(`${shorter}.`);
  await page.locator('.rotation-enemy-fields input').nth(1).fill('1000000000');
  await expect(page.locator('.rotation-detail-summary b').nth(2)).toHaveText(String(count));
  await list.evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await expect(rows.last().locator('.axis-result-order')).toHaveText(String(count));
  await page.locator('.rotation-enemy-fields input').nth(2).fill('2000');
  await expect(page.locator('.rotation-detail-summary b').first()).not.toHaveText(total);
  await expect(rows.first().locator('.axis-result-order')).toHaveText('1');
  await expect.poll(()=>list.evaluate(el=>el.scrollTop)).toBe(0);
  await page.locator('.rotation-enemy-fields input').nth(1).fill('1');
  await expect(rows).toHaveCount(1);
  await expect(rows.first().locator('.axis-result-order')).toHaveText('1');
  await expect(page.locator('.rotation-detail-summary')).toContainText('已击杀全部敌人');
});
