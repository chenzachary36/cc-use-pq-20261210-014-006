import { routes,labels,slotOf } from '../trail/catalog.js';
import { choices,isClosed,nextStatus } from '../trail/availability.js';
import { guestSummary,guardianRows,guardianshipState } from '../trail/guardians.js';
import { entryReadiness,returnReadiness } from './checkpoint.js';
import { owned } from './operations.js';
import { integer,lookup } from '../trail/guards.js';

function basic(group,at) {
  const phase=nextStatus(group,at);
  const route=routes[group.route];
  const slot=slotOf(group.route,group.slot);
  return {
    id:group.id,route:group.route,title:route.title,slot:group.slot,
    window:{ start:slot.start,last:slot.last,end:slot.end },
    phase,status:labels[phase],people:group.people,reserved:group.reserved,
    admitted:group.admitted,returned:group.returned,cancelled:group.cancelled,
    returnReason:group.returnReason,contact:group.contact,briefingVersion:route.briefingVersion,
  };
}
export function home(state) {
  return { sequence:state.sequence,minute:state.minute,routes:choices(state) };
}
export function visitor(state,id,proof) {
  const group=owned(state,id,proof);
  const route=routes[group.route];
  const summary=guestSummary(group,route);
  return {
    sequence:state.sequence,minute:state.minute,...basic(group,state.minute),
    closed:isClosed(state,group.route),notice:state.closures[group.route]?.reason ?? null,
    guardianship:summary,
    // The full roster and briefing text stay out of the cold ticket; they load on demand.
    guardians:summary?.required ? 'on-demand':null,
  };
}
export function guardians(state,id,proof,{ version }={}) {
  const group=owned(state,id,proof);
  const route=routes[group.route];
  // Without an explicit version the visitor reads the current briefing.
  const requested=version ?? route.briefingVersion;
  integer(requested,1,route.briefingVersion,'告知版本');
  if (requested !== route.briefingVersion) {
    return { sequence:state.sequence,id:group.id,version:requested,current:route.briefingVersion,
      title:route.title,briefing:null,outdated:true,rows:[],adults:[] };
  }
  return {
    sequence:state.sequence,id:group.id,version:requested,current:route.briefingVersion,
    title:route.title,briefing:route.briefing,outdated:false,
    confirmedBy:group.briefing?.by ?? null,
    rows:guardianRows(group,route),
    adults:(group.members ?? []).filter(row => row.adult).map(row => ({ id:row.id,name:row.name,age:row.age })),
  };
}
export function desk(state,mode) {
  const groups=Object.values(state.groups).map(group => {
    const route=routes[group.route];
    const care=guardianshipState(group,route);
    return {
      ...basic(group,state.minute),contact:group.contact,
      closed:isClosed(state,group.route),
      readiness:mode === 'entry' ? entryReadiness(state,group):returnReadiness(state,group),
      // The rota only carries counts; names and briefing text wait for a chosen team.
      guardians:{ required:care.rows.length > 0,minors:care.rows.length,blocked:care.blocked,
        pending:care.pending.length,reason:care.reason },
    };
  });
  return {
    sequence:state.sequence,minute:state.minute,
    eligible:groups.filter(group => group.phase === (mode === 'entry' ? 'held':'inside')),
    routes:choices(state).map(({ id,title,closed }) => ({ id,title,closed })),
  };
}
export function gateTeam(state,id) {
  const group=lookup(state.groups,id,'预约');
  const route=routes[group.route];
  return {
    sequence:state.sequence,minute:state.minute,id:group.id,contact:group.contact,
    title:route.title,window:basic(group,state.minute).window,
    briefingVersion:route.briefingVersion,briefing:route.briefing,
    guardianship:guestSummary(group,route),
    minors:guardianRows(group,route).map(row => ({ id:row.member.id,name:row.member.name,age:row.member.age })),
    rows:guardianRows(group,route).map(row => ({
      memberName:row.member.name,age:row.member.age,guardianName:row.guardian?.name ?? null,
      revision:row.revision,briefingVersion:row.confirmation?.version ?? null,
      confirmedBy:row.confirmation?.by ?? null,confirmedMinute:row.confirmation?.minute ?? null,
      pending:row.pending,issues:row.issues,
    })),
    changes:(group.guardianChanges ?? []).map(row => ({ ...row })),
    confirmations:(group.confirmations ?? []).map(row => ({ ...row })),
    admittedGuardians:state.events.find(event => event.action === 'admit' && event.id === group.id)?.guardianship ?? null,
  };
}
export function record(state,id) {
  const group=lookup(state.groups,id,'预约');
  const route=routes[group.route];
  return {
    sequence:state.sequence,minute:state.minute,...basic(group,state.minute),
    contact:group.contact,youngest:group.youngest,admissionNote:group.admissionNote,returnNote:group.returnNote,
    briefing:{ version:route.briefingVersion,by:group.briefing?.by ?? null,minute:group.briefing?.minute ?? null },
    guardianship:guestSummary(group,route),
    guardianRows:guardianRows(group,route),
    changes:(group.guardianChanges ?? []).map(row => ({ ...row })),
    confirmations:(group.confirmations ?? []).map(row => ({ ...row })),
    admittedGuardians:state.events.find(event => event.action === 'admit' && event.id === group.id)?.guardianship ?? null,
  };
}
export function evidence(state,{ id,after=0,size=12 }) {
  integer(after,0,state.sequence,'起点');
  integer(size,1,40,'页长');
  if (id) lookup(state.groups,id,'预约');
  const rows=state.events.filter(event => event.sequence > after && (!id || event.id === id));
  const selected=rows.slice(0,size);
  return { sequence:state.sequence,rows:selected,next:rows.length > size ? selected.at(-1).sequence : null };
}
