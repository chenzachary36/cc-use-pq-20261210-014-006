import { button,el,label,pick,status } from './elements.js';
import { params,read } from './channel.js';

const box=(name,value,attrs={}) => el('input',{ name,value,...attrs });

const responsibility='接替人负责该未成年团员在步道上的全程陪同，返场时确认其已安全离队；'
  +'遇关闭、天气或现场提示时，依工作人员指引带其折返。';

function successorChoices(data,row) {
  return data.adults
    .filter(adult => adult.id !== row.guardian?.id && adult.id !== row.member.id)
    .map(adult => [adult.id,adult.name+'（'+adult.age+' 岁）']);
}

function confirmation(data,row,{ id,proof,send,sequence }) {
  const confirmed=box('confirmed','yes',{ type:'checkbox' });
  const accepted=box('accepted','yes',{ type:'checkbox' });
  const go=button('记录'+row.pending.toName+'的确认');
  go.addEventListener('click',() => {
    if (!confirmed.checked || !accepted.checked) {
      details.append(status('接替人需要确认陪同责任并重新确认安全告知。',true));
      return;
    }
    send({
      action:'confirm',id,proof,member:row.member.id,rev:row.pending.rev,
      version:data.current,confirmed:true,accepted:true,minute:sequence.minute,sequence:sequence.sequence,
    });
  });
  const details=el('div',{},
    el('h4',{},'接替人需要重新阅读确认的内容'),
    el('p',{},data.briefing),
    el('p',{},responsibility),
    label('接替人已确认陪同责任',accepted),
    label('接替人已重新确认安全告知 v'+data.current,confirmed),
    el('p',{ class:'muted' },'记录后本次变更生效；原监护人的确认仍保留在原据中。'),
    go);
  return el('div',{ class:'care-card' },
    el('p',{},row.member.name+' 的监护变更待 '+row.pending.toName+' 确认后生效。'),
    details);
}

function proposal(data,row,{ id,proof,send,sequence }) {
  const choices=successorChoices(data,row);
  const area=el('div');
  if (!choices.length) return status('团队内没有其他成年团员可以接替。',true);
  const successor=pick('to',[['','请选择接替人'],...choices]);
  const away=box('unavailable','yes',{ type:'checkbox' });
  const refused=status('原监护人 '+row.guardian?.name+' 不能继续陪同；接替人确认前，本团暂不能放行。',true);
  refused.hidden=true;
  away.addEventListener('change',() => { refused.hidden=!away.checked; });
  const go=button('提交监护变更');
  go.addEventListener('click',() => {
    if (!successor.value && !away.checked) {
      area.replaceChildren(status('请选择接替人，或注明原监护人不能陪同。',true));
      return;
    }
    send({
      action:'change',id,proof,member:row.member.id,
      ...(successor.value ? { to:successor.value }:{}),
      ...(away.checked ? { unavailable:true }:{}),
      ...(row.pending ? { rev:row.pending.rev }:{}),
      minute:sequence.minute,sequence:sequence.sequence,
    });
  });
  return el('div',{ class:'care-card' },
    label('接替的成年团员',successor),
    label('原监护人 '+row.guardian?.name+' 已明确不能陪同',away),
    refused,
    el('p',{ class:'muted' },'提交后由接替人重新阅读安全告知并确认责任，确认前变更不生效。'),
    go,area);
}

function rowLine(data,row) {
  if (!row.guardian) return el('p',{ class:'notice' },row.member.name+'：尚未指定陪同成年人。');
  return el('div',{},
    el('p',{},row.member.name+'（'+row.member.age+' 岁） · 陪同 '+row.guardian.name
      +' · 告知 v'+row.confirmation.version+' 由 '+row.confirmation.by+' 确认'),
    row.confirmation.version !== data.current
      ? el('p',{ class:'notice' },'告知已更新至 v'+data.current+'，需重新阅读确认。'):null,
    row.pending
      ? el('p',{ class:'notice' },'变更：'+row.pending.fromName+' → '
        +(row.pending.toName ?? '未指定接替人')+'，尚未生效'
        +(row.pending.unavailable ? '；原监护人已明确不能陪同。':'。')):null);
}

function rowActions(data,row,context) {
  const controls=[];
  if (row.pending) {
    controls.push(confirmation(data,row,context));
    if (row.pending.toName) {
      const withdraw=button('撤回这次变更');
      withdraw.addEventListener('click',() => context.send({
        action:'withdraw',id:context.id,proof:context.proof,member:row.member.id,rev:row.pending.rev,
        minute:context.sequence.minute,sequence:context.sequence.sequence,
      }));
      controls.push(withdraw);
    }
  }
  if (!row.pending) {
    const open=button('变更陪同成年人');
    const holder=el('div');
    open.addEventListener('click',() => {
      holder.replaceChildren(proposal(data,row,context));
      open.disabled=true;
    });
    controls.push(open,holder);
  }
  return controls;
}

export async function carePanel(root,{ id,proof,send,signal,sequence }) {
  const query=sequence.briefingVersion === undefined ? { id }:{ id,version:sequence.briefingVersion };
  const data=await read('guardians?'+params(query),{ signal,headers:{ 'X-Visit-Proof':proof } });
  if (signal.aborted) return;
  if (data.outdated) {
    root.replaceChildren(status('安全告知已更新，请刷新后重新阅读。',true));
    return;
  }
  const context={ id,proof,send,sequence };
  const rows=data.rows.map(row => el('section',{ class:'care-card' },
    rowLine(data,row),
    el('div',{ class:'row' },...rowActions(data,row,context))));
  root.replaceChildren(el('h3',{},data.title+' · 陪同与安全告知 v'+data.current),
    el('p',{},data.briefing),
    el('p',{ class:'muted' },'本团告知由 '+(data.confirmedBy ?? '—')+' 确认；变更后由接替人重新确认。'),
    ...rows,
    el('p',{ class:'muted' },'办理分钟 '+sequence.minute+' · 第 '+sequence.sequence+' 版'));
}
