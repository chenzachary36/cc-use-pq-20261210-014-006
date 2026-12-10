import { adultAge } from './catalog.js';
import { integer,verify,words } from './guards.js';

// A member value may be an id (M1), a name, or a zero-based position in the roster.
export function memberAt(value,members) {
  if (Number.isSafeInteger(value) && value >= 0 && value < members.length) return members[value];
  if (typeof value !== 'string') return null;
  return members.find(member => member.id === value || member.name === value) ?? null;
}

function readMembers(raw,route) {
  const rows=raw.members;
  verify(Array.isArray(rows),'members','请逐位登记团员');
  verify(rows.length === raw.people,'members','团员名单与预约人数不一致');
  const names=new Set();
  return rows.map((row,index) => {
    verify(row && typeof row === 'object' && !Array.isArray(row),'members','团员登记内容不完整');
    const name=words(row.name,'团员姓名',40);
    verify(!names.has(name),'members','团员姓名不能重复');
    names.add(name);
    const age=integer(row.age,0,120,'团员年龄');
    verify(age >= route.age,'age','团员不满足本演练步道年龄要求');
    return { id:'M'+(index+1),name,age,adult:age >= adultAge };
  });
}

export function buildGuardianship(raw,route,minute) {
  if (raw.members === undefined) {
    // A team whose youngest member is already an adult carries no guardianship.
    verify(raw.youngest >= adultAge,'guardian','有未成年团员时请登记团员名单并指定陪同成年人');
    return {
      members:[],guardians:{},
      briefing:{ version:route.briefingVersion,by:words(raw.confirmedBy ?? raw.contact,'告知确认人',40),minute },
    };
  }
  const members=readMembers(raw,route);
  verify(raw.youngest === Math.min(...members.map(row => row.age)),'members','最低年龄与团员名单不一致');
  const minors=members.filter(row => !row.adult);
  if (minors.length) verify(members.some(row => row.adult),'guardian','团队需要至少一位成年团员负责陪同');
  const confirmedBy=memberAt(raw.confirmedBy,members);
  const by=confirmedBy ? confirmedBy.name:words(raw.confirmedBy ?? raw.contact,'告知确认人',40);
  const guardians={};
  for (const minor of minors) {
    const row=raw.members.find(item => item?.name === minor.name);
    const guardian=memberAt(row?.guardian,members);
    verify(guardian,'guardian','请为团员 '+minor.name+' 指定陪同成年人');
    verify(guardian.adult,'guardian','陪同人必须是成年团员');
    verify(guardian.id !== minor.id,'guardian','未成年团员不能由自己陪同');
    guardians[minor.id]={
      guardian:guardian.id,revision:0,since:minute,
      confirmation:{ by,version:route.briefingVersion,minute,revision:0 },
    };
  }
  return { members,guardians,briefing:{ version:route.briefingVersion,by,minute } };
}

const messages={
  pending:'原监护人已明确不能陪同，监护变更尚未生效',
  guardian:'有未成年团员缺少适格成年人的陪同确认',
  briefing:'安全告知已更新，需重新阅读确认',
  missing:'尚有未成年团员未指定陪同成年人',
};
const priority=['pending','guardian','briefing','missing'];

export function guardianshipState(group,route) {
  const members=group.members ?? [];
  const assignments=group.guardians ?? {};
  const changes=group.guardianChanges ?? [];
  const pending=changes.filter(row => row.status === 'pending');
  // A booking made before rosters were kept cannot show who accompanies any minor.
  if (!members.length) {
    const unknown=group.youngest !== undefined && group.youngest < adultAge;
    return { rows:[],pending,blocked:unknown,reason:unknown ? messages.missing:null };
  }
  const rows=members.filter(row => !row.adult).map(minor => {
    const assignment=assignments[minor.id] ?? null;
    const guardian=assignment ? members.find(row => row.id === assignment.guardian) ?? null:null;
    const change=pending.find(row => row.member === minor.id) ?? null;
    const issues=[];
    if (!assignment) issues.push('missing');
    else {
      if (!guardian || !guardian.adult) issues.push('guardian');
      if (assignment.confirmation?.version !== route.briefingVersion) issues.push('briefing');
      if (change?.unavailable) issues.push('pending');
    }
    return { member:minor,guardian,assignment,change,issues };
  });
  const first=rows.flatMap(row => row.issues.map(issue => ({ row,issue })))
    .sort((a,b) => priority.indexOf(a.issue)-priority.indexOf(b.issue))[0];
  const blocked=rows.some(row => row.issues.length > 0);
  return { rows,pending,blocked,reason:blocked ? messages[first.issue]:null };
}

export function guardianRows(group,route) {
  return guardianshipState(group,route).rows.map(row => ({
    member:{ id:row.member.id,name:row.member.name,age:row.member.age },
    guardian:row.guardian ? { id:row.guardian.id,name:row.guardian.name } : null,
    confirmation:row.assignment?.confirmation ?? null,
    revision:row.assignment?.revision ?? null,
    pending:row.change ? {
      rev:row.change.rev,fromName:row.change.fromName,toName:row.change.toName,unavailable:row.change.unavailable,
    }:null,
    issues:row.issues,
  }));
}

export function guestSummary(group,route) {
  const info=guardianshipState(group,route);
  const rows=info.rows;
  if (!group.members?.length) {
    if (!info.blocked) return null;
    return { required:false,blocked:true,reason:info.reason,version:route.briefingVersion,
      line:'预约未登记团员名单，无法确认陪同成年人。',pendingLine:null,pending:0 };
  }
  if (!rows.length) return { required:false,blocked:false,reason:null,line:null,pendingLine:null,pending:0,version:route.briefingVersion };
  const adults=[...new Set(rows.map(row => row.guardian?.name).filter(Boolean))];
  const confirmers=[...new Set(rows.map(row => row.assignment?.confirmation?.by).filter(Boolean))];
  const pending=[...info.pending].sort((a,b) => b.rev-a.rev)[0];
  return {
    required:true,blocked:info.blocked,reason:info.reason,version:route.briefingVersion,
    line:adults.length
      ? rows.length+' 位未成年团员由 '+adults.join('、')+' 负责陪同；安全告知 v'
        +route.briefingVersion+' 由 '+confirmers.join('、')+' 确认。'
      : rows.length+' 位未成年团员尚未指定陪同成年人。',
    pendingLine:pending
      ? pending.memberName+' 的监护变更'+(pending.toName ? '待 '+pending.toName+' 确认后生效':'尚无接替人')
        +(pending.unavailable ? '（原监护人已明确不能陪同）':'')+'。'
      : null,
    pending:info.pending.length,
  };
}
