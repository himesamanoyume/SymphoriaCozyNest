import type {RotationSegment} from '../../src/rotation/types';

// 先用两名队友的真实星决、星鸣和奇波特技备印，再执行本人派生，避免注入虚构库存。
// 这里的编号是本批次搜索候选的索引。变更动作分组后须重新核对，不在运行时使用。
const routes:Record<string,string[]>={
  '101007':['102001','199008','500023'], '101008':['102001','199008','500023'],
  '101010':['102001','199008','500313'], '103002':['108003','101003','500023'],
  '107001':['102001','107002','500023'], '107002':['102001','199008','500023'],
  '107003':['108002','107002','500023'], '108001':['102001','101003','500023'],
  '108002':['107003','101014','500023'], '108005':['101003','101007','500023'],
  '109001':['108003','102001','500023'], '109002':['102001','199008','500023'],
  '111001':['108003','102001','500023'], '112001':['108003','104001','500023'],
  '112002':['101007','199008','500023'], '199001':['102001','199008','500023'],
  '199003':['101007','199008','500023'], '199008':['102001','107002','500023'],
};
export function suppliers(id:string) {return routes[id]??['102001','199008','500023'];}

export function prefixFor(id:string,grade:number,a:RotationSegment,actions:RotationSegment[]) {
  const key=a.id.split(':').slice(1,3).join(':').slice(6);
  const byId=(suffix:string)=>actions.find(p=>p.id===`0:${id}${suffix}`)!;
  const basic=byId('01:0'),echo=byId('12:0'),ult=byId('13:0');
  const ally=(actor:number,kind:string)=>actions.find(p=>p.actor===actor&&p.kind===kind&&!p.requirePayment)!;
  const supply=a.requirePayment ? [ally(1,'星决技'),ally(2,'星决技')] : [];
  if(a.requirePayment && ['107001','107003','101010'].includes(id)) supply.push(ally(2,'特技'));
  if(a.requirePayment && id==='108002') supply.push(ally(1,'星鸣技'),ally(2,'星鸣技'));
  const previous:RotationSegment[]=[];
  switch(id) {
    case '101007':case '112002':case '199001':
      if(key==='01:2'||key==='01:3') previous.push(basic);
      if(key==='01:3') previous.push(byId('01:2'));
      if(key==='12:1') previous.push(echo);
      break;
    case '101008':
      // 两种聚气起手均覆盖第四段，实队分档交替验证。
      previous.push(a.component.balanceStage===4 && grade%2?ult:echo);
      for(let n=1;n<(a.component.balanceStage??1);n++) previous.push(actions.find(x=>x.component.balanceStage===n)!);
      break;
    case '101010':
      if(['01:1','01:3','01:5'].includes(key)) previous.push(ult);
      if(key==='01:4') previous.push(echo);
      break;
    case '103002':
      if(a.component.rubyStage) {
        const fromSeven=grade>=1&&a.component.rubyStage>=7;
        if(grade>=1&&!fromSeven) previous.push(...Array<RotationSegment>(a.component.rubyStage).fill(byId('01:13')));
        else previous.push(byId('01:13'),byId('12:0:paid:火1'));
        for(let n=fromSeven?7:1;n<a.component.rubyStage;n++) previous.push(byId(`01:${n}`));
      }
      break;
    case '104001': if(a.id.endsWith(':third')) previous.push(grade===6?ult:grade>=2?byId('01:2'):echo); break;
    case '107001': if(key==='01:2') previous.push(basic,basic,byId('01:2')); break;
    case '107002': previous.push(ult); break;
    case '107003':
      if(a.requirePayment) previous.push(echo);
      if(key==='01:2') previous.push(echo);
      if(key==='01:3') previous.push(basic);
      break;
    case '108001':case '109002':
      if(a.id.endsWith(':fifth'))previous.push(echo,byId('01:3'));
      else if(key==='01:2'||key==='01:3') previous.push(echo);
      break;
    case '108005': previous.push(ult); break;
    case '109001':
      if(key==='21:1') previous.push(ally(1,'普攻'));
      if(key==='12:1'||key==='01:0') previous.push(echo);
      if(key==='01:0') previous.push(byId('12:1'));
      break;
    case '111001':
      if(key.startsWith('01:')) {
        previous.push(basic);
        for(let n=1;n<Number(key.slice(3));n++) previous.push(byId(`01:${n}`));
      }
      break;
    case '112001': if(key.startsWith('01:')) previous.push(['01:2','01:3'].includes(key)?echo:ult); break;
    case '199008':previous.push(ult,echo);break;
  }
  const result=[...supply,...previous];
  if(result.some(x=>!x)) throw Error(`缺少实队前置 ${a.id}`);
  return result;
}
