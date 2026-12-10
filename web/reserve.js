import { button,clock,el,form,label,panel,pick,status,timeInput } from './elements.js';

const box=(name,value,attrs={}) => el('input',{ name,value,...attrs });

const adultAge=18;
const windowLabel=slot => clock(slot.start)+' 至 '+clock(slot.last)+' 放行 · '+slot.remaining+' 位可约';

// The roster stays collapsed; it only opens when a team actually includes minors.
function memberFields(people) {
  const node=el('div');
  const hint=el('div');
  const confirmedBy=box('confirmedBy','',{ maxlength:40,placeholder:'成年团员姓名' });
  let current=0;
  const row=(index) => el('div',{ class:'grid member' },
    label('第 '+(index+1)+' 位姓名',box('name','',{ maxlength:40 })),
    label('第 '+(index+1)+' 位年龄',box('age',index ? 20:18,{ type:'number',min:0,max:120 })),
    label('第 '+(index+1)+' 位陪同成年人',box('guardian','',{ maxlength:40 })));
  function collect() {
    const members=[...node.querySelectorAll('.member')].map(row => {
      const [name,age,guardian]=[...row.querySelectorAll('input')];
      return { name:name.value.trim(),age:Number(age.value),guardian:guardian.value.trim() || undefined };
    });
    if (!members.some(row => row.age < adultAge)) return undefined;
    return members;
  }
  const sync=() => {
    const count=Math.min(6,Math.max(0,Number(people.value) || 0));
    while (current < count) node.append(row(current++));
    while (current > count) { node.lastElementChild.remove(); current--; }
  };
  people.addEventListener('change',sync);
  const toggle=button('有未成年团员 · 逐位登记');
  const body=el('div',{ hidden:true },node);
  toggle.addEventListener('click',() => {
    if (body.hidden) sync();
    body.hidden=!body.hidden;
    toggle.textContent=body.hidden ? '有未成年团员 · 逐位登记':'收起团员名单';
  });
  return { node:el('div',{},hint,toggle,body),hint,confirmedBy,collect };
}
export function reservePanel(data,route,send,signal) {
  const slots=route.slots.filter(row => row.available && row.remaining);
  if (!slots.length) return status('这个时段已不能预约，请选择另一个。',true);
  const current=pick('slot',slots.map(row => [row.id,windowLabel(row)]));
  const people=box('people',1,{ type:'number',min:1,max:Math.min(6,slots[0].remaining),required:true });
  const youngest=box('youngest',route.age,{ type:'number',min:0,max:120,required:true });
  const alert=el('p',{ class:'info' },'');
  const remaining=() => {
    const slot=slots.find(row => row.id === current.value);
    const limit=Math.min(6,slot.remaining);
    people.max=limit;
    if (Number(people.value) > limit) people.value=limit;
    alert.textContent='本时段余位 '+slot.remaining+' 人，最晚 '+clock(slot.last)+' 放行。';
  };
  current.addEventListener('change',remaining);
  remaining();
  const rules=button('查阅完整安全告知');
  const detail=el('div');
  rules.addEventListener('click',async () => {
    rules.disabled=true;
    try {
      const { showNotice }=await import('./notice.js');
      await showNotice(detail,route.id,signal);
      rules.hidden=true;
    } catch (error) {
      if (!signal.aborted) detail.replaceChildren(status(error.message,true));
    } finally { rules.disabled=false; }
  });
  const roster=memberFields(people);
  const confirm=box('confirmed','yes',{ type:'checkbox',required:true });
  return panel(el('h2',{},'预约 '+route.title),el('p',{},route.briefing),rules,detail,alert,
    form([label('时段',current),el('div',{ class:'grid' },label('团队人数',people),
      label('最小年龄',youngest),
      label('现场分钟',timeInput(data.minute))),label('团队简称',box('contact','',{ maxlength:40,required:true })),
      roster.node,label('告知确认人',roster.confirmedBy),label('已确认安全告知',confirm)],'确认预约',fields => {
      let members;
      try { members=roster.collect(); }
      catch (error) { roster.hint.replaceChildren(status(error.message,true)); return; }
      const youngest=members ? Math.min(...members.map(row => row.age)):Number(fields.youngest);
      send({
        action:'reserve',route:route.id,slot:fields.slot,people:Number(fields.people),youngest,
        contact:fields.contact,confirmed:fields.confirmed === 'yes',minute:Number(fields.minute),
        members,confirmedBy:fields.confirmedBy,
        sequence:data.sequence,proof:crypto.randomUUID(),
      });
    }));
}
