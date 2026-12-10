import { button,clock,el,form,label,metric,panel,pick,status,table,timeInput } from './elements.js';
import { params,read,refresher,transaction } from './channel.js';

const box=(name,value,attrs={}) => el('input',{ name,value,...attrs });

function careTable(snapshot) {
  return table('未成年团员与监护关系',['团员','现场陪同成年人','监护版次','告知版本','告知确认人'],
    snapshot.rows.map(row => [row.memberName,row.guardianName ?? '—',row.revision ?? '—',
      row.briefingVersion ? 'v'+row.briefingVersion:'—',row.confirmedBy ?? '—']));
}

function careBlock(snapshot) {
  const info=snapshot.guardianship;
  if (!info?.required) return status('本团没有未成年团员，无需监护确认。');
  return el('div',{},
    info.blocked ? status(info.reason,true):status(info.line),
    info.pendingLine ? status(info.pendingLine,true):null,
    careTable(snapshot));
}

async function careDetail(root,id,signal) {
  const data=await read('gate?'+params({ id }),{ signal });
  if (signal.aborted) return;
  root.replaceChildren(panel(el('h3',{},'有效监护关系 · 第 '+data.sequence+' 版'),
    careBlock(data),
    data.admittedGuardians
      ? panel(el('h3',{},'实际放行时记录'),careBlock({ guardianship:data.admittedGuardians,rows:[] })):null));
}

function gateForm(item,data,mode,send,signal) {
  const people=box('people',item.people,{ type:'number',min:1,max:6,required:true });
  const fields=[label('现场人数',people),label('办理分钟',timeInput(data.minute)),
    label('现场说明',box('note','',{ required:true,maxlength:160 }))];
  if (mode === 'return') fields.push(label('归还情形',pick('reason',[['normal','正常归还'],['early','提前折返']])));
  const submit=mode === 'entry' ? '确认入场':'确认归还';
  const node=form(fields,submit,values => send({
    action:mode === 'entry' ? 'admit':'return',station:mode,id:item.id,
    sequence:data.sequence,minute:Number(values.minute),people:Number(values.people),
    note:values.note,...(mode === 'return' ? { reason:values.reason }:{}),
  }));
  if (mode === 'entry' && (item.closed || item.guardians?.blocked)) {
    node.querySelector('button').disabled=true;
  }
  const care=el('div');
  const openCare=button('查看有效监护关系');
  openCare.addEventListener('click',async() => {
    openCare.disabled=true;
    try {
      await careDetail(care,item.id,signal);
      openCare.hidden=true;
    } catch (error) {
      if (!signal.aborted) care.replaceChildren(status(error.message,true));
    } finally { openCare.disabled=false; }
  });
  return panel(el('h2',{},item.id+' · '+item.contact),
    metric([['预约人数',item.people],['步道',item.title],['最晚放行',clock(item.window.last)],['约定归还',clock(item.window.end)]]),
    item.closed ? status('步道已关闭，归还仍可办理。',true):null,
    item.guardians?.required
      ? el('p',{},'未成年团员 '+item.guardians.minors+' 位'
        +(item.guardians.pending ? ' · 待确认变更 '+item.guardians.pending+' 项':'')
        +(item.guardians.blocked ? ' · 暂不能放行':' · 可核验')):null,
    item.guardians?.blocked ? status(item.guardians.reason,true):null,
    openCare,care,node);
}
export async function gate(root,mode,signal) {
  const feedback=el('div',{ 'aria-live':'polite' });
  const region=el('div');
  const editor=el('div');
  let chosen=null;
  let turn=0;
  const sender=transaction({ signal,feedback,onReceipt:async() => {
    chosen=null;
    await reload();
  }});
  async function reload() {
    const index=++turn;
    const data=await read(mode,{ signal });
    if (signal.aborted || index !== turn) return;
    region.dataset.sequence=data.sequence;
    const items=data.eligible;
    const candidates=items.map(item => {
      const select=button('办理 '+item.id);
      select.addEventListener('click',() => {
        if (sender.unsettled()) return;
        chosen=item.id;
        editor.replaceChildren(gateForm(item,data,mode,sender.run,signal));
      });
      return [item.id,item.contact,item.title,item.people,item.readiness.reason,
        item.guardians?.required ? item.guardians.minors+' 位 · '
          +(item.guardians.blocked ? '监护待处理':'可核验'):'无需陪同',
        mode === 'entry' ? clock(item.window.last):clock(item.admitted),select];
    });
    region.replaceChildren(el('p',{},'现场时钟 '+clock(data.minute)+' · 第 '+data.sequence+' 版'),
      items.length ? table(mode === 'entry' ? '待入场团队':'待归还团队',
        ['预约号','简称','步道','人数','状态','监护',mode === 'entry' ? '最晚入场':'入场时点','办理'],candidates)
        : status('当前没有待办团队。'));
    const current=items.find(item => item.id === chosen);
    editor.replaceChildren(current ? gateForm(current,data,mode,sender.run,signal):null);
  }
  root.replaceChildren(el('h1',{},mode === 'entry' ? '入场核验':'归还核验'),
    feedback,region,editor,refresher('刷新岗位待办',signal,reload,feedback));
  await reload();
}
