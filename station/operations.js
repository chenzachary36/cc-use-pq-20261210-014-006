import { createHash } from 'node:crypto';
import { routes } from '../trail/catalog.js';
import { checkEntry,checkReserve,nextStatus } from '../trail/availability.js';
import { integer,lookup,token,verify,words } from '../trail/guards.js';
import { buildGuardianship,guestSummary,guardianshipState,memberAt } from '../trail/guardians.js';

export const digest=value => createHash('sha256').update(value).digest('hex');
export const empty=() => ({ groups:{},closures:{},sequence:0,minute:420,next:1,events:[] });

export function owned(state,id,proof) {
  const group=lookup(state.groups,id,'预约');
  verify(typeof proof === 'string' && digest(proof) === group.proof,'proof','预约凭证不匹配',403);
  return group;
}

function reserve(state,raw) {
  checkReserve(state,raw);
  const route=routes[raw.route];
  const care=buildGuardianship(raw,route,raw.minute);
  const id='T'+String(state.next++).padStart(4,'0');
  const group={
    id,proof:digest(token(raw.proof)),route:raw.route,slot:raw.slot,people:raw.people,
    youngest:raw.youngest,contact:words(raw.contact,'团队简称',40),
    phase:'held',reserved:raw.minute,admitted:null,returned:null,cancelled:null,
    admissionNote:null,returnNote:null,returnReason:null,
    members:care.members,guardians:care.guardians,briefing:care.briefing,
    guardianChanges:[],confirmations:[],guardianRevision:0,
  };
  state.groups[id]=group;
  return group;
}
function cancel(state,raw) {
  const group=owned(state,raw.id,raw.proof);
  verify(nextStatus(group,raw.minute) === 'held','phase','预约已不能取消',409);
  group.phase='cancelled';
  group.cancelled=raw.minute;
  return group;
}
function admit(state,raw) {
  const group=lookup(state.groups,raw.id,'预约');
  verify(group.phase === 'held','phase','预约已办理或取消',409);
  verify(raw.station === 'entry','station','请由入场岗位确认',403);
  verify(raw.people === group.people,'count','现场人数与预约不一致',409);
  checkEntry(state,group,raw.minute);
  const route=routes[group.route];
  const care=guardianshipState(group,route);
  verify(!care.blocked,'guardian',care.reason ?? '监护关系待确认',409,{ guardianship:guestSummary(group,route) });
  group.phase='inside';
  group.admitted=raw.minute;
  group.admissionNote=words(raw.note,'现场核验说明');
  return group;
}
function memberOf(group,value) {
  const member=memberAt(value,group.members ?? []);
  verify(member,'member','没有此团员',404);
  return member;
}
function effectiveGuardian(group,member) {
  const assignment=group.guardians?.[member.id];
  verify(assignment,'guardian','该团员没有有效的陪同成年人');
  const guardian=(group.members ?? []).find(row => row.id === assignment.guardian);
  verify(guardian && guardian.adult,'guardian','陪同人不是适格成年人');
  return { assignment,guardian };
}
function guardiansOf(group) {
  group.guardianChanges ??=[];
  group.confirmations ??=[];
  group.guardianRevision ??=0;
  return group.guardianChanges;
}
function changeGuardian(state,raw) {
  const group=owned(state,raw.id,raw.proof);
  verify(nextStatus(group,raw.minute) === 'held','phase','只能在放行前办理监护变更',409);
  guardiansOf(group);
  const member=memberOf(group,raw.member);
  verify(!member.adult,'member','成年团员不需要陪同确认');
  const { guardian:current }=effectiveGuardian(group,member);
  const successor=raw.to === undefined ? null:memberAt(raw.to,group.members ?? []);
  if (raw.to !== undefined) {
    verify(successor,'guardian','请选择团队内的成年团员接替',422);
    verify(successor.adult,'guardian','接替人必须是成年团员');
    verify(successor.id !== member.id,'guardian','未成年团员不能由自己陪同');
    verify(successor.id !== current.id,'guardian','接替人与原监护人相同');
  }
  verify(successor || raw.unavailable === true,'guardian','请指定接替人或说明原监护人不能陪同');
  const pending=guardiansOf(group).find(row => row.member === member.id && row.status === 'pending');
  if (pending) verify(raw.rev === pending.rev,'stale-change','监护变更已更新，请刷新后再办理',409,{ rev:pending.rev });
  if (pending) pending.status='superseded';
  // A per-team revision counter keeps every proposal auditable after later edits.
  const rev=++group.guardianRevision;
  group.guardianChanges.push({
    rev,member:member.id,memberName:member.name,from:current.id,fromName:current.name,
    to:successor?.id ?? null,toName:successor?.name ?? null,unavailable:raw.unavailable === true,
    by:group.contact,minute:raw.minute,status:'pending',effective:null,
  });
  return group;
}
function confirmGuardian(state,raw) {
  const group=owned(state,raw.id,raw.proof);
  verify(nextStatus(group,raw.minute) === 'held','phase','只能在放行前确认监护变更',409);
  const member=memberOf(group,raw.member);
  const change=guardiansOf(group).find(row => row.member === member.id && row.status === 'pending');
  verify(change,'change','没有待确认的监护变更',409);
  verify(raw.rev === change.rev,'stale-change','监护变更已更新，请刷新后再确认',409,{ rev:change.rev });
  const route=routes[group.route];
  verify(change.to && change.toName,'change','这次变更没有接替人，无法生效',409);
  const successor=memberOf(group,change.to);
  verify(successor.adult,'guardian','接替人不是适格成年人');
  verify(raw.confirmed === true,'briefing','接替人需要重新阅读安全告知');
  verify(raw.accepted === true,'responsibility','接替人需要确认自己的陪同责任');
  verify(raw.version === route.briefingVersion,'briefing','请阅读当前版本的安全告知');
  group.guardians ??={};
  const revision=(group.guardians[member.id]?.revision ?? 0)+1;
  group.guardians[member.id]={
    guardian:successor.id,revision,since:raw.minute,
    confirmation:{ by:successor.name,version:route.briefingVersion,minute:raw.minute,revision },
  };
  change.status='effective';
  change.effective=raw.minute;
  change.confirmedBy=successor.name;
  group.confirmations.push({
    member:member.id,memberName:member.name,guardian:successor.id,guardianName:successor.name,
    by:successor.name,version:route.briefingVersion,minute:raw.minute,revision,action:'change',
  });
  return group;
}
function withdrawGuardian(state,raw) {
  const group=owned(state,raw.id,raw.proof);
  verify(nextStatus(group,raw.minute) === 'held','phase','只能在放行前撤回监护变更',409);
  const member=memberOf(group,raw.member);
  const change=guardiansOf(group).find(row => row.member === member.id && row.status === 'pending');
  verify(change,'change','没有待确认的监护变更',409);
  verify(raw.rev === change.rev,'stale-change','监护变更已更新，请刷新后再撤回',409,{ rev:change.rev });
  change.status='withdrawn';
  change.withdrawn=raw.minute;
  return group;
}
function returnGroup(state,raw) {
  const group=lookup(state.groups,raw.id,'预约');
  verify(group.phase === 'inside','phase','尚未入场或已经归还',409);
  verify(raw.station === 'return','station','请由归还岗位确认',403);
  verify(raw.people === group.people,'count','须确认全部人员归还',409);
  verify(['normal','early'].includes(raw.reason),'reason','请选择归还情形');
  group.phase='returned';
  group.returned=raw.minute;
  group.returnReason=raw.reason;
  group.returnNote=words(raw.note,'归还现场说明');
  return group;
}
function alert(state,raw) {
  lookup(routes,raw.route,'步道');
  verify(raw.station === 'control','station','仅运营岗可调整开放状态',403);
  verify(typeof raw.closed === 'boolean','closure','请选择开放状态');
  const previous=state.closures[raw.route]?.closed ?? false;
  verify(previous !== raw.closed,'phase','步道已是这个状态',409);
  state.closures[raw.route]={ closed:raw.closed,minute:raw.minute,reason:words(raw.note,'开放说明') };
  return { route:raw.route,id:null,phase:raw.closed ? 'closed':'open',people:0 };
}
function tick(state,raw) {
  verify(raw.station === 'control','station','仅运营岗可推进演练时钟',403);
  return { route:null,id:null,phase:'clock',people:0 };
}
const handlers={ reserve,cancel,admit,return:returnGroup,alert,tick,change:changeGuardian,confirm:confirmGuardian,withdraw:withdrawGuardian };

export function transition(before,raw) {
  verify(raw.sequence === before.sequence,'stale','现场状态已更新，请刷新',409,{ sequence:before.sequence });
  integer(raw.minute,before.minute,1440,'演练分钟');
  const handler=lookup(handlers,raw.action,'办理动作');
  const state=structuredClone(before);
  const item=handler(state,raw);
  state.minute=raw.minute;
  const sequence=++state.sequence;
  const note=raw.action === 'alert' ? state.closures[item.route].reason
    : raw.action === 'admit' ? item.admissionNote
      : raw.action === 'return' ? item.returnNote
        : raw.action === 'change' ? item.guardianChanges.at(-1).memberName+' 的陪同由 '
          +(item.guardianChanges.at(-1).fromName ?? '—')+' 变更为 '
          +(item.guardianChanges.at(-1).toName ?? '待指定')
          +(item.guardianChanges.at(-1).unavailable ? '（原监护人不能陪同）':'')
          : raw.action === 'confirm' ? item.confirmations.at(-1).memberName+' 的陪同由 '
            +item.confirmations.at(-1).guardianName+' 确认安全告知 v'+item.confirmations.at(-1).version
            : raw.action === 'withdraw' ? item.guardianChanges.at(-1).memberName+' 的监护变更已撤回'
              : null;
  const event={ sequence,action:raw.action,id:item.id,route:item.route ?? null,slot:item.slot ?? null,
    phase:item.phase ?? null,people:item.people ?? 0,minute:raw.minute,station:raw.station ?? 'visitor',
    note };
  if (raw.action === 'admit') event.guardianship=guestSummary(item,routes[item.route]);
  state.events.push(event);
  const receipt={ sequence,id:item.id,phase:item.phase,minute:raw.minute };
  if (item.route && routes[item.route]) receipt.guardianship=guestSummary(item,routes[item.route]);
  return { state,receipt };
}
