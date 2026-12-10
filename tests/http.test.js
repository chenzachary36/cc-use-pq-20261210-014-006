import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp,mkdir,rm,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { application } from '../station/server.js';

const base={ action:'reserve',route:'ridge',slot:'early',people:4,youngest:20,proof:'http-visit-proof',contact:'合成核验团',confirmed:true,minute:420,sequence:0 };
const family={ action:'reserve',route:'ridge',slot:'early',people:3,youngest:13,proof:'http-family-proof',
  contact:'溪边之家',confirmed:true,minute:420,sequence:0,confirmedBy:'林成年',
  members:[{ name:'林成年',age:41 },{ name:'周接替',age:33 },{ name:'林小满',age:13,guardian:'林成年' }] };
async function setup(t) {
  const root=await mkdtemp(join(tmpdir(),'trail-http-'));
  const app=application(root);
  await new Promise((resolve,reject) => { app.once('error',reject); app.listen(0,'127.0.0.1',resolve); });
  t.after(async () => {
    await new Promise(resolve => app.close(resolve));
    await rm(root,{ recursive:true,force:true });
  });
  const send=(path,options) => fetch('http://127.0.0.1:'+app.address().port+path,options);
  const get=async(path,status=200,error) => {
    const response=await send('/api/'+path);
    assert.equal(response.status,status);
    const data=await response.json();
    if (error) assert.equal(data.code,error);
    return data;
  };
  return { send,get,root };
}
function post(body,id='http-operation-one') {
  return { method:'POST',headers:{ 'Content-Type':'application/json','X-Operation-Id':id },body:JSON.stringify(body) };
}
async function expect(response,status,code) {
  assert.equal(response.status,status);
  const data=await response.json();
  if (code) assert.equal(data.code,code);
  return data;
}

test('公开入口处理名额、岗位、关闭、冻结复盘的完整交错',async t => {
  const { send,get }=await setup(t);
  const start=await get('home');
  assert.equal(start.routes.find(row => row.id === 'ridge').slots[0].remaining,8);
  const create=await expect(await send('/api/operate',post(base)),201);
  assert.equal(create.id,'T0001');
  await get('visitor?id=T0001',403,'proof');
  const read=await expect(await send('/api/visitor?id=T0001',{ headers:{ 'X-Visit-Proof':base.proof } }),200);
  assert.equal(read.phase,'held');
  assert.equal(read.proof,undefined);
  const entered={ action:'admit',id:create.id,station:'entry',people:4,minute:510,sequence:1,note:'现场实际进入' };
  const done=await expect(await send('/api/operate',post(entered,'http-operation-two')),201);
  assert.equal(done.sequence,2);
  const replay=await expect(await send('/api/operate',post(entered,'http-operation-two')),200);
  assert.deepEqual(replay,done);
  await expect(await send('/api/operate',post({ ...entered,people:3 },'http-operation-two')),409,'replay');
  const close={ action:'alert',route:'ridge',station:'control',closed:true,minute:520,sequence:2,note:'合成天气' };
  await expect(await send('/api/operate',post(close,'http-operation-three')),201);
  const notice=await get('notice?route=ridge');
  assert.equal(notice.notice.closed,true);
  assert.equal(notice.notice.reason,'合成天气');
  const older=await get('report?version=1');
  assert.equal(older.totals.held,4);
  assert.equal(older.totals.inside,0);
  const live=await get('return');
  assert.equal(live.eligible[0].closed,true);
  assert.equal(live.eligible[0].readiness.ready,true);
  await expect(await send('/api/operate',post({ action:'return',id:create.id,station:'return',
    people:4,minute:530,sequence:3,note:'全团回到核验台',reason:'early' },'http-operation-four')),201);
  const original=await get('pending?version=3&route=ridge');
  assert.equal(original.rows[0].people,4);
  assert.equal((await get('pending')).rows.length,0);
  assert.equal((await get('reconcile?route=ridge')).routes[0].running,0);
  const exportFile=await send('/api/report.csv?version=3');
  assert.equal(exportFile.status,200);
  assert.match(exportFile.headers.get('content-disposition'),/trail-summary.csv/);
  const text=await exportFile.text();
  assert.match(text,/"核对版次","3"/);
  assert.match(text,/"青石观景道","4","0","4","0"/);
});

test('HTTP 输入解析、拒绝与资源缓存合同',async t => {
  const { send,get,root }=await setup(t);
  await expect(await send('/api/operate',{ method:'POST',body:'普通字串' }),415,'format');
  await expect(await send('/api/operate',{ ...post(base),body:'{' }),400,'json');
  await expect(await send('/api/operate',{ ...post(base),body:'null' }),400,'json');
  await expect(await send('/api/operate',{ ...post(base),body:'[]' }),400,'json');
  await expect(await send('/api/operate',post({ ...base,contact:'过'.repeat(4000) })),413,'body');
  await expect(await send('/api/operate',post({ ...base,minute:419 })),422,'number');
  await expect(await send('/api/operate',post(base)),201);
  assert.equal((await get('home')).sequence,1);
  await get('report?version=-1',422,'number');
  await get('report?version=2',422,'number');
  await get('evidence?size=1.0',422,'number');
  await get('pending?route=unknown',404,'missing');
  await get('unavailable',404,'path');
  await expect(await send('/api/home',{ method:'POST' }),405,'method');
  await mkdir(join(root,'js'));
  await writeFile(join(root,'js/trail-sample.js'),'export const landmark = 1;');
  await writeFile(join(root,'index.html'),'<title>归途核验</title>');
  await writeFile(join(root,'style.css'),'body{margin:0}');
  for (const path of ['/','/entry','/return','/control','/record?id=T0001']) {
    const response=await send(path);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.match(await response.text(),/归途核验/);
  }
  const bundle=await send('/js/trail-sample.js');
  assert.match(bundle.headers.get('cache-control'),/immutable/);
  assert.equal(await bundle.text(),'export const landmark = 1;');
  const sheet=await send('/style.css');
  assert.equal(sheet.headers.get('content-type'),'text/css; charset=utf-8');
});

test('HTTP 家庭预约的监护确认、变更及旧页面交错',async t => {
  const { send,get }=await setup(t);
  const create=await expect(await send('/api/operate',post(family,'family-operation-one')),201);
  assert.equal(create.id,'T0001');
  assert.equal(create.guardianship.line,'1 位未成年团员由 林成年 负责陪同；安全告知 v1 由 林成年 确认。');
  const proof={ headers:{ 'X-Visit-Proof':family.proof } };
  const cold=await expect(await send('/api/visitor?id=T0001',proof),200);
  assert.equal(cold.guardianship.required,true);
  assert.equal(cold.guardians,'on-demand');
  assert.equal(cold.members,undefined);
  assert.equal(cold.guardianRows,undefined);
  const detail=await expect(await send('/api/guardians?id=T0001&version=1',proof),200);
  assert.match(detail.briefing,/依工作人员指引折返/);
  assert.deepEqual(detail.adults.map(row => row.name),['林成年','周接替']);
  assert.equal(detail.rows[0].member.name,'林小满');
  await get('guardians?id=T0001&version=2',422,'number');
  await expect(await send('/api/guardians?id=T0001'),403,'proof');
  const deskEntry=await get('entry');
  assert.equal(deskEntry.eligible[0].guardians.blocked,false);
  assert.equal(deskEntry.eligible[0].guardians.minors,1);
  const proposal=await expect(await send('/api/operate',post({ action:'change',id:'T0001',proof:family.proof,
    member:'M3',to:'M2',unavailable:true,minute:430,sequence:1 },'family-operation-two')),201);
  assert.equal(proposal.guardianship.blocked,true);
  assert.equal((await get('entry')).eligible[0].readiness.reason,'原监护人已明确不能陪同，监护变更尚未生效');
  await expect(await send('/api/operate',post({ action:'admit',id:'T0001',station:'entry',people:3,
    minute:510,sequence:2,note:'照常放行' },'family-operation-three')),409,'guardian');
  // The seat is still held: nobody else can reserve the three places.
  const home=await get('home');
  assert.equal(home.routes.find(row => row.id === 'ridge').slots[0].remaining,5);
  const confirmed=await expect(await send('/api/operate',post({ action:'confirm',id:'T0001',proof:family.proof,
    member:'M3',rev:1,version:1,confirmed:true,accepted:true,minute:520,sequence:2 },'family-operation-four')),201);
  assert.equal(confirmed.guardianship.blocked,false);
  assert.equal(confirmed.guardianship.line,'1 位未成年团员由 周接替 负责陪同；安全告知 v1 由 周接替 确认。');
  const gate=await get('gate?id=T0001');
  assert.deepEqual(gate.rows.map(row => [row.memberName,row.guardianName,row.briefingVersion,row.confirmedBy]),[
    ['林小满','周接替',1,'周接替'],
  ]);
  const entered=await expect(await send('/api/operate',post({ action:'admit',id:'T0001',station:'entry',people:3,
    minute:530,sequence:3,note:'按有效监护关系放行' },'family-operation-five')),201);
  assert.equal(entered.guardianship.line,'1 位未成年团员由 周接替 负责陪同；安全告知 v1 由 周接替 确认。');
  const recordView=await get('record?id=T0001');
  assert.equal(recordView.changes[0].status,'effective');
  assert.equal(recordView.changes[0].fromName,'林成年');
  assert.equal(recordView.changes[0].toName,'周接替');
  assert.equal(recordView.confirmations[0].by,'周接替');
  assert.equal(recordView.admittedGuardians.line,entered.guardianship.line);
  const ledger=await get('evidence?id=T0001&size=30');
  assert.deepEqual(ledger.rows.map(row => row.action),['reserve','change','confirm','admit']);
  assert.equal(ledger.rows[3].guardianship.line,entered.guardianship.line);
  const stale=await send('/api/visitor?id=T0009',proof);
  assert.equal(stale.status,404);
});
