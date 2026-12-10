import { button,clock,el,link,metric,panel,status,table } from './elements.js';
import { params,read } from './channel.js';

export async function showCase(root,signal) {
  const query=new URLSearchParams(location.search);
  const id=query.get('id');
  const version=query.get('version');
  const fields={ id };
  if (version !== null) fields.version=version;
  const data=await read('record?'+params(fields),{ signal });
  if (signal.aborted) return;
  const evidence=el('div');
  const open=button('展开此号现场原据');
  open.addEventListener('click',async() => {
    open.disabled=true;
    try {
      const { browse }=await import('./journal.js');
      await browse(evidence,data.sequence,signal,id);
      open.hidden=true;
    } catch(error) {
      if (!signal.aborted) evidence.replaceChildren(status(error.message,true));
    } finally { open.disabled=false; }
  });
  const care=data.guardianship?.required ? panel(el('h3',{},'陪同与告知核查'),
    data.guardianship.blocked ? status(data.guardianship.reason,true):status(data.guardianship.line),
    el('p',{},'本团告知 v'+data.briefing.version+' 由 '+(data.briefing.by ?? '—')+' 确认。'),
    data.admittedGuardians ? el('p',{},'实际放行时：'+data.admittedGuardians.line):null,
    table('未成年团员的有效监护关系',['团员','现场陪同成年人','监护版次','告知版本','告知确认人'],
      data.guardianRows.map(row => [row.member.name,row.guardian?.name ?? '—',row.revision ?? '—',
        row.confirmation ? 'v'+row.confirmation.version:'—',row.confirmation?.by ?? '—'])),
    data.changes.length ? table('监护变更记录',['变更','团员','原监护人','接替人','情形','提交','生效/确认'],
      data.changes.map(row => ['#'+row.rev,row.memberName,row.fromName,row.toName ?? '—',
        (row.unavailable ? '原监护人不能陪同':'团队申请')+(row.status === 'pending' ? ' · 待确认':' · '+({
          effective:'已生效',superseded:'被新变更取代',withdrawn:'已撤回',
        }[row.status] ?? row.status)),
        clock(row.minute),row.effective === null || row.effective === undefined ? '—':clock(row.effective)+' · '+(row.confirmedBy ?? '—')])):status('没有监护变更。'),
    data.confirmations.length ? table('接替人的安全告知确认',['团员','接替人','确认人','告知版本','确认时点','监护版次'],
      data.confirmations.map(row => [row.memberName,row.guardianName,row.by,'v'+row.version,clock(row.minute),row.revision])):null):null;
  root.replaceChildren(el('h1',{},data.id+' · '+data.status),panel(el('p',{},data.title+' · '+data.contact),
    metric([['预约人数',data.people],['预约时点',clock(data.reserved)],['实际入场',clock(data.admitted)],
      ['实际归还',clock(data.returned)],['记录版次',data.sequence]]),data.admissionNote && el('p',{},'入场说明：'+data.admissionNote),
    data.returnNote && el('p',{},'归还说明：'+data.returnNote)),
    care,panel(open,evidence),link('返回运营核对','/control'));
}
