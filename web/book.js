import { button,clock,el,metric,panel,status } from './elements.js';
import { params,read,refresher,transaction } from './channel.js';

const credentialKey='trail-ticket';
function credential() {
  try {
    const value=JSON.parse(sessionStorage.getItem(credentialKey) ?? 'null');
    return value && typeof value.id === 'string' && typeof value.proof === 'string' ? value : null;
  } catch { return null; }
}
function listCards(routes,select) {
  const windowLabel=slot => clock(slot.start)+' 至 '+clock(slot.last)+' 放行 · '+slot.remaining+' 位可约';
  return el('div',{ class:'grid' },routes.map(route => {
    const choose=button('选择'+route.title);
    choose.addEventListener('click',() => select(route.id));
    choose.disabled=route.closed || route.slots.every(slot => !slot.available || !slot.remaining);
    return el('section',{ class:'group-card' },el('h2',{},route.title),
      el('p',{ class:route.closed ? 'notice':'tag' },route.closed ? '当前关闭':'当前开放'),
      el('p',{},'团队最低年龄 '+route.age+' 岁 · 现场容量 '+route.limit),
      ...route.slots.map(slot => el('p',{ class:'muted' },windowLabel(slot))),choose);
  }));
}
function guardianControls(data,identity,send,signal) {
  if (!data.guardianship?.required) return null;
  const area=el('div',{ class:'care' });
  const sequence={ sequence:data.sequence,minute:data.minute };
  const open=button(data.guardianship.pending ? '办理监护变更':'查阅陪同与告知');
  open.addEventListener('click',async() => {
    open.disabled=true;
    try {
      const { carePanel }=await import('./care.js');
      await carePanel(area,{ id:identity.id,proof:identity.proof,signal,send,sequence });
    } catch (error) {
      if (!signal.aborted) area.replaceChildren(status(error.message,true));
    } finally { open.disabled=false; }
  });
  const summary=el('div',{},
    el('p',{},data.guardianship.line),
    data.guardianship.blocked ? el('p',{ class:'notice' },data.guardianship.reason):null,
    data.guardianship.pendingLine ? el('p',{ class:'notice' },data.guardianship.pendingLine):null);
  return el('div',{},summary,el('div',{ class:'row' },open),area);
}
function ticket(data,identity,send,clear,signal) {
  const controls=[];
  if (data.phase === 'held') {
    const cancel=button('取消预约');
    cancel.addEventListener('click',() => send({
      action:'cancel',id:data.id,proof:identity.proof,minute:data.minute,sequence:data.sequence,
    }));
    controls.push(cancel);
  }
  if (['cancelled','expired','returned'].includes(data.phase)) {
    const another=button('开始新预约');
    another.addEventListener('click',clear);
    controls.push(another);
  }
  const open=button('查阅步道告知');
  const notice=el('div');
  open.addEventListener('click',async() => {
    open.disabled=true;
    try {
      const { showNotice }=await import('./notice.js');
      await showNotice(notice,data.route,signal);
      open.hidden=true;
    } catch (error) {
      if (!signal.aborted) notice.replaceChildren(status(error.message,true));
    } finally { open.disabled=false; }
  });
  return panel(el('h2',{},data.status),el('p',{},data.contact+' · '+data.id+' · '+data.title),
    metric([['人数',data.people],['最晚放行',clock(data.window.last)],['约定归还',clock(data.window.end)],
      ['实际入场',clock(data.admitted)],['实际归还',clock(data.returned)]]),
    data.closed ? el('p',{ class:'notice' },'步道暂缓开放。'+data.notice) : null,
    guardianControls(data,identity,send,signal),
    el('div',{ class:'row' },controls,open),notice);
}
export async function book(root,signal) {
  let identity=credential();
  let selected=null;
  let request=0;
  const feedback=el('div',{ 'aria-live':'polite' });
  const display=el('div');
  const selection=el('div');
  const sender=transaction({ signal,feedback,onReceipt:async(receipt,body) => {
    if (body.action === 'reserve') {
      identity={ id:receipt.id,proof:body.proof };
      sessionStorage.setItem(credentialKey,JSON.stringify(identity));
    }
    await refresh();
  }});
  async function refresh() {
    const turn=++request;
    if (identity) {
      const data=await read('visitor?'+params({ id:identity.id }),{ signal,headers:{ 'X-Visit-Proof':identity.proof } });
      if (signal.aborted || turn !== request) return;
      display.dataset.sequence=data.sequence;
      display.replaceChildren(ticket(data,identity,sender.run,clear,signal));
      selection.replaceChildren();
    } else {
      const data=await read('home',{ signal });
      if (signal.aborted || turn !== request) return;
      async function show(id) {
        if (sender.unsettled()) return;
        selected=id;
        const turn=request;
        try {
          // The reservation form loads only after a route is chosen.
          const { reservePanel }=await import('./reserve.js');
          if (signal.aborted || turn !== request || selected !== id) return;
          selection.replaceChildren(reservePanel(data,data.routes.find(route => route.id === id),sender.run,signal));
        } catch (error) {
          if (!signal.aborted) feedback.replaceChildren(status(error.message,true));
        }
      }
      display.dataset.sequence=data.sequence;
      display.replaceChildren(listCards(data.routes,show));
      const usable=data.routes.find(route => route.id === selected && !route.closed);
      selection.replaceChildren();
      if (usable) await show(usable.id);
    }
  }
  async function clear() {
    if (sender.unsettled()) return;
    identity=null;
    selected=null;
    sessionStorage.removeItem(credentialKey);
    try { await refresh(); } catch (error) { feedback.replaceChildren(status(error.message,true)); }
  }
  root.replaceChildren(el('h1',{},'归途步道服务台'),
    el('p',{ class:'muted' },'虚构步道，提供名额预约和安全归还演练。'),feedback,display,selection,
    refresher('刷新预约状态',signal,refresh,feedback));
  await refresh();
}
