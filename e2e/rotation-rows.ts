import type { Page } from '@playwright/test';

/** 通过实际滚动逐窗读取，按显示序号去重。漏行、跳号或窗口空白都必须报错。 */
export async function readReplay(page: Page) {
  const count=Number(await page.locator('.rotation-detail-summary b').nth(2).innerText());
  return page.locator('.rotation-detail-left .axis-result').evaluate(async (list,count)=>{
    const nextFrame=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
    const result=new Map<number,{text:string;name:string;damage:number;marks:string}>();
    let peak=0,stalled=0;
    list.scrollTop=0;
    while(result.size<count){
      await nextFrame();
      await nextFrame();
      const items=Array.from(list.querySelectorAll<HTMLElement>('.rotation-detail-row'));
      peak=Math.max(peak,items.length);
      const before=result.size;
      for(const row of items){
        const text=(selector:string)=>row.querySelector(selector)?.textContent?.trim()??'';
        const index=Number(text('.axis-result-order'));
        if(!index||index>count) throw Error(`非法回放序号 ${index}`);
        if(!result.has(index)) result.set(index,{text:row.textContent??'',name:text('.axis-result-name'),
          damage:Number(text('.axis-result-damage').replace(/\D/g,'')||0),marks:text('.axis-result-marks')});
      }
      if(result.size===count) break;
      stalled=result.size===before?stalled+1:0;
      if(!items.length||stalled>8) throw Error(`回放只读到 ${result.size}/${count}`);
      const viewport=list.getBoundingClientRect();
      const last=items.at(-1)!.getBoundingClientRect();
      if(last.bottom<viewport.top || items[0].getBoundingClientRect().top>viewport.bottom) throw Error('滚动窗口空白');
      list.scrollTop+=Math.max(list.clientHeight/2,last.top-viewport.top-list.clientHeight/2);
    }
    return {peak,rows:Array.from({length:count},(_,i)=>result.get(i+1)!)};
  },count);
}
