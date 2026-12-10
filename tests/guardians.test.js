import assert from 'node:assert/strict';
import test from 'node:test';
import { empty,transition } from '../station/operations.js';
import { desk,gateTeam,guardians,record,visitor } from '../station/views.js';
import { guestSummary,guardianshipState } from '../trail/guardians.js';
import { routes } from '../trail/catalog.js';

function team(extra={}) {
  return { route:'ridge',slot:'early',people:3,youngest:13,contact:'溪边之家',confirmed:true,
    members:[
      { name:'林成年',age:41 },
      { name:'周接替',age:33 },
      { name:'林小满',age:13,guardian:'林成年' },
    ],confirmedBy:'林成年',...extra };
}
function session() {
  let snapshot=empty();
  const proofs=new Map();
  function step(action,fields={}) {
    const next=transition(snapshot,{ action,sequence:snapshot.sequence,minute:snapshot.minute,...fields });
    snapshot=next.state;
    return next.receipt;
  }
  function reject(action,fields,code,status) {
    const prior=snapshot;
    assert.throws(() => step(action,fields),error => error.code === code && (!status || error.status === status));
    assert.equal(snapshot,prior);
  }
  function reserve(extra={}) {
    const proof='guardian-proof-'+String(snapshot.next);
    const receipt=step('reserve',{ proof,minute:420,...team(),...extra });
    proofs.set(receipt.id,proof);
    return receipt.id;
  }
  function refuse(extra,code,status) {
    reject('reserve',{ proof:'ok-guardian-proof-z',minute:snapshot.minute,...team(),...extra },code,status);
  }
  return { state:()=>snapshot,proof:id=>proofs.get(id),step,reject,reserve,refuse };
}

test('预约登记逐位年龄与陪同成年人，未成年团员各有有效监护与告知确认',() => {
  const run=session();
  const id=run.reserve();
  const group=run.state().groups[id];
  assert.equal(group.phase,'held');
  assert.equal(group.members.length,3);
  const info=guardianshipState(group,routes.ridge);
  assert.deepEqual(info.rows.map(row => [row.member.name,row.guardian.name,row.assignment.confirmation.by]),[
    ['林小满','林成年','林成年'],
  ]);
  assert.equal(info.blocked,false);
  assert.deepEqual(guestSummary(group,routes.ridge),{
    required:true,blocked:false,reason:null,version:1,
    line:'1 位未成年团员由 林成年 负责陪同；安全告知 v1 由 林成年 确认。',
    pendingLine:null,pending:0,
  });
  assert.equal(record(run.state(),id).guardianRows[0].guardian.name,'林成年');
});

test('监护关系在预约时校验：名单、年龄、成年陪同人与告知确认',() => {
  const run=session();
  // A team declaring a minor without a roster is refused as needing a guardian.
  run.refuse({ members:undefined,youngest:13 },'guardian');
  run.refuse({ members:undefined,youngest:17,people:2 },'guardian');
  // An adult-only roster records no guardianship at all.
  const adults=run.step('reserve',{ proof:'ok-guardian-proof-e',minute:420,route:'ridge',slot:'early',
    people:2,youngest:30,contact:'成年团',confirmed:true,members:[{ name:'甲',age:30 },{ name:'乙',age:35 }] });
  assert.equal(adults.id,'T0001');
  assert.equal(guestSummary(run.state().groups[adults.id],routes.ridge).required,false);
  assert.deepEqual(run.state().groups[adults.id].guardians,{});
  run.refuse({ members:[{ name:'甲',age:40 },{ name:'乙',age:30 }] },'members');
  run.refuse({ members:[{ name:'甲',age:40 },{ name:'乙',age:30 },{ name:'丙',age:31 }],youngest:13 },'members');
  run.refuse({ members:[{ name:'甲',age:40 },{ name:'乙',age:30 },{ name:'丙',age:11,guardian:'甲' }] },'age');
  run.refuse({ members:[{ name:'甲',age:40 },{ name:'乙',age:30 },{ name:'丙',age:13 }] },'guardian');
  run.refuse({ members:[{ name:'甲',age:40 },{ name:'乙',age:30 },{ name:'丙',age:13,guardian:'丙' }] },'guardian');
  run.refuse({ members:[{ name:'甲',age:40 },{ name:'甲',age:30 },{ name:'丙',age:13,guardian:'甲' }] },'members');
  // A minor as the only adult candidate cannot accompany.
  run.refuse({ members:[{ name:'甲',age:40 },{ name:'乙',age:16 },{ name:'丙',age:13,guardian:'乙' }],
    youngest:13 },'guardian');
  // The six remaining seats fill up; one more minor team is refused by capacity.
  const rest=run.step('reserve',{ proof:'ok-guardian-proof-f',minute:421,route:'ridge',slot:'early',
    people:6,youngest:13,contact:'第二团',confirmed:true,confirmedBy:'甲',
    members:[{ name:'甲',age:40 },{ name:'乙',age:30 },{ name:'丙',age:13,guardian:'甲' },
      { name:'丁',age:35 },{ name:'戊',age:13,guardian:'丁' },{ name:'己',age:14,guardian:'丁' }] });
  assert.equal(rest.id,'T0002');
  run.refuse({ people:1,youngest:40,members:[{ name:'甲',age:40 }] },'capacity');
});

test('原监护人不能陪同且变更未确认时不能放行，名额保留并可指定接替',() => {
  const run=session();
  const id=run.reserve();
  const proof=run.proof(id);
  run.reject('change',{ id,proof,member:'M1' },'member');
  run.reject('change',{ id,proof,member:'M3',to:'M3' },'guardian');
  run.reject('change',{ id,proof,member:'M3',to:'M1' },'guardian');
  // Naming a successor without the owner's notice keeps the original relationship visible and usable.
  const pending=run.step('change',{ id,proof,member:'M3',to:'M2',minute:425 });
  assert.equal(pending.guardianship.blocked,false);
  assert.equal(pending.guardianship.pending,1);
  assert.equal(run.state().groups[id].guardians.M3.guardian,'M1');
  run.reject('change',{ id,proof,member:'M3',to:'M2',rev:9,minute:426 },'stale-change',409);
  run.step('withdraw',{ id,proof,member:'M3',rev:1,minute:427 });
  run.reject('change',{ id,proof,member:'M3' },'guardian');
  const receipt=run.step('change',{ id,proof,member:'M3',to:'M2',unavailable:true,minute:430 });
  assert.equal(receipt.guardianship.pending,1);
  const group=run.state().groups[id];
  const view=visitor(run.state(),id,proof);
  assert.equal(view.guardianship.blocked,true);
  assert.equal(view.guardianship.reason,'原监护人已明确不能陪同，监护变更尚未生效');
  assert.equal(group.guardians.M3.guardian,'M1');
  assert.equal(group.phase,'held');
  // The booking keeps its seat while the change is being settled.
  assert.equal(desk(run.state(),'entry').eligible[0].guardians.blocked,true);
  assert.equal(desk(run.state(),'entry').eligible[0].readiness.ready,false);
  run.reject('admit',{ id,station:'entry',people:3,note:'照常放行',minute:510 },'guardian',409);
  assert.equal(run.state().groups[id].phase,'held');
  assert.equal(run.state().groups[id].admitted,null);
  // A stale revision cannot confirm after the household proposes another successor.
  run.reject('confirm',{ id,proof,member:'M3',rev:3,confirmed:true,accepted:true,version:1 },'stale-change',409);
  const second=run.step('change',{ id,proof,member:'M3',to:'M2',rev:2,minute:440 });
  assert.equal(second.guardianship.pending,1);
  assert.equal(run.state().groups[id].guardianChanges.length,3);
  assert.deepEqual(run.state().groups[id].guardianChanges.map(row => row.status),['withdrawn','superseded','pending']);
});

test('接替人重新阅读确认后变更生效，实际放行使用有效监护关系且原告知可核查',() => {
  const run=session();
  const id=run.reserve();
  const proof=run.proof(id);
  run.step('change',{ id,proof,member:'M3',to:'M2',unavailable:true,minute:430 });
  run.reject('confirm',{ id,proof,member:'M3',rev:1,confirmed:true,accepted:false,version:1 },'responsibility');
  run.reject('confirm',{ id,proof,member:'M3',rev:1,confirmed:false,accepted:true,version:1 },'briefing');
  run.reject('confirm',{ id,proof,member:'M3',rev:1,confirmed:true,accepted:true,version:2 },'briefing');
  const changed=run.step('confirm',{ id,proof,member:'M3',rev:1,confirmed:true,accepted:true,version:1,minute:450 });
  assert.equal(changed.guardianship.blocked,false);
  assert.equal(changed.guardianship.line,'1 位未成年团员由 周接替 负责陪同；安全告知 v1 由 周接替 确认。');
  const group=run.state().groups[id];
  assert.equal(group.guardians.M3.guardian,'M2');
  assert.equal(group.guardians.M3.confirmation.by,'周接替');
  assert.equal(group.guardians.M3.revision,1);
  assert.deepEqual(group.guardianChanges.map(row => [row.status,row.confirmedBy]),[['effective','周接替']]);
  const gate=gateTeam(run.state(),id);
  assert.deepEqual(gate.minors.map(row => row.name),['林小满']);
  assert.deepEqual(gate.rows.map(row => [row.memberName,row.guardianName,row.revision,row.briefingVersion,row.confirmedBy]),[
    ['林小满','周接替',1,1,'周接替'],
  ]);
  assert.equal(gate.admittedGuardians,null);
  run.step('admit',{ id,station:'entry',people:3,note:'现场核对',minute:510 });
  const after=gateTeam(run.state(),id);
  assert.equal(after.admittedGuardians.line,'1 位未成年团员由 周接替 负责陪同；安全告知 v1 由 周接替 确认。');
  const frozen=record(run.state(),id);
  assert.equal(frozen.changes[0].fromName,'林成年');
  assert.equal(frozen.changes[0].toName,'周接替');
  assert.equal(frozen.changes[0].status,'effective');
  assert.equal(frozen.confirmations[0].by,'周接替');
  assert.equal(frozen.admittedGuardians.line,after.admittedGuardians.line);
  // Once inside, the household can no longer rewrite the guardianship.
  run.reject('change',{ id,proof,member:'M3',to:'M1',minute:511 },'phase',409);
});

test('旧页面与新确认交错的策略：放行按提交时最新有效关系，重复确认不重复生效',() => {
  const run=session();
  const id=run.reserve();
  const proof=run.proof(id);
  // A stale page submits a proposal after a newer one already exists.
  run.step('change',{ id,proof,member:'M3',to:'M2',unavailable:true,minute:430 });
  run.reject('change',{ id,proof,member:'M3',to:'M2',rev:9,minute:431 },'stale-change');
  // Even though the old page still shows the original guardian as valid, admission checks current state.
  run.reject('admit',{ id,station:'entry',people:3,note:'旧页放行',minute:510 },'guardian');
  run.step('confirm',{ id,proof,member:'M3',rev:1,confirmed:true,accepted:true,version:1,minute:440 });
  run.reject('confirm',{ id,proof,member:'M3',rev:1,confirmed:true,accepted:true,version:1,minute:441 },'change',409);
  const receipt=run.step('admit',{ id,station:'entry',people:3,note:'现场核对',minute:510 });
  assert.equal(receipt.guardianship.line,'1 位未成年团员由 周接替 负责陪同；安全告知 v1 由 周接替 确认。');
  const events=run.state().events.filter(event => event.action === 'admit');
  assert.equal(events[0].guardianship.line,receipt.guardianship.line);
  const evidence=run.state().events.map(event => event.action);
  assert.deepEqual(evidence,['reserve','change','confirm','admit']);
  const recordView=record(run.state(),id);
  assert.equal(recordView.admittedGuardians.line,receipt.guardianship.line);
});

test('撤回未确认的变更后恢复原监护人，旧告知确认仍可核查',() => {
  const run=session();
  const id=run.reserve();
  const proof=run.proof(id);
  run.step('change',{ id,proof,member:'M3',to:'M2',unavailable:true,minute:430 });
  run.step('withdraw',{ id,proof,member:'M3',rev:1,minute:435 });
  const view=visitor(run.state(),id,proof);
  assert.equal(view.guardianship.blocked,false);
  assert.equal(view.guardianship.pending,0);
  assert.equal(view.guardianship.line,'1 位未成年团员由 林成年 负责陪同；安全告知 v1 由 林成年 确认。');
  const group=run.state().groups[id];
  assert.equal(group.guardians.M3.guardian,'M1');
  assert.equal(group.guardianChanges[0].status,'withdrawn');
  run.step('admit',{ id,station:'entry',people:3,note:'现场核对',minute:510 });
  assert.equal(guardians(run.state(),id,proof).rows[0].guardian.name,'林成年');
});

test('告知版本更新后须由陪同人重新确认才可放行',() => {
  const run=session();
  const id=run.reserve();
  const proof=run.proof(id);
  const group=run.state().groups[id];
  const tampered={ ...run.state() };
  tampered.groups={ ...tampered.groups,[id]:{ ...group,guardians:{ M3:{ ...group.guardians.M3,
    confirmation:{ ...group.guardians.M3.confirmation,version:0 } } } } };
  const view=visitor(tampered,id,proof);
  assert.equal(view.guardianship.blocked,true);
  assert.equal(view.guardianship.reason,'安全告知已更新，需重新阅读确认');
  assert.equal(desk(tampered,'entry').eligible[0].guardians.blocked,true);
});

test('未指派陪同的旧预约在入场前被拦下，名额与状态保持',() => {
  const state=empty();
  state.groups.T0001={
    id:'T0001',proof:'x',route:'ridge',slot:'early',people:2,youngest:13,contact:'旧预约',
    phase:'held',reserved:420,admitted:null,returned:null,cancelled:null,admissionNote:null,
    returnNote:null,returnReason:null,members:[{ id:'M1',name:'旧成年',age:40,adult:true },
      { id:'M2',name:'旧少年',age:13,adult:false }],guardians:{},briefing:{ version:1,by:'旧成年',minute:420 },
    guardianChanges:[],confirmations:[],guardianRevision:0,
  };
  const deskView=desk(state,'entry');
  assert.equal(deskView.eligible[0].guardians.blocked,true);
  assert.equal(deskView.eligible[0].readiness.reason,'尚有未成年团员未指定陪同成年人');
  assert.throws(() => transition(state,{ action:'admit',sequence:0,minute:510,id:'T0001',
    station:'entry',people:2,note:'核验' }),{ code:'guardian' });
  assert.equal(state.groups.T0001.phase,'held');
});

test('未登记团员名单的旧预约若声明有未成年人，同样不能放行',() => {
  const state=empty();
  state.groups.T0001={
    id:'T0001',proof:'x',route:'ridge',slot:'early',people:2,youngest:13,contact:'旧预约',
    phase:'held',reserved:420,admitted:null,returned:null,cancelled:null,admissionNote:null,
    returnNote:null,returnReason:null,
  };
  const view=desk(state,'entry');
  assert.equal(view.eligible[0].guardians.blocked,true);
  assert.equal(view.eligible[0].readiness.reason,'尚有未成年团员未指定陪同成年人');
  assert.equal(guestSummary(state.groups.T0001,routes.ridge).required,false);
  assert.throws(() => transition(state,{ action:'admit',sequence:0,minute:510,id:'T0001',
    station:'entry',people:2,note:'核验' }),{ code:'guardian' });
  // An adult-only legacy booking keeps working without a roster.
  const adults=structuredClone(state);
  adults.groups.T0001.youngest=30;
  assert.equal(desk(adults,'entry').eligible[0].guardians.blocked,false);
  assert.equal(guestSummary(adults.groups.T0001,routes.ridge),null);
});
