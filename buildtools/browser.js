import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { application } from '../station/server.js';
import { instrument } from './profile.js';

const action=(page,name) => page.getByRole('button',{ name,exact:true });
const heading=(page,name) => page.getByRole('heading',{ name,exact:true });
const ready=(page,version) => page.locator('[data-sequence="'+version+'"]').waitFor();

async function get(origin,path) {
  const response=await fetch(origin+'/api/'+path);
  assert.equal(response.status,200,path);
  return response.json();
}
async function booking(client,origin,{ budget=true }={}) {
  await client.step('游客手机冷开',async page => {
    await page.goto(origin);
    await heading(page,'归途步道服务台').waitFor();
    await action(page,'选择青石观景道').waitFor();
    const scripts=page.locator('script[src]');
    assert.equal(await scripts.count(),1);
    if (budget) {
      const body=await page.evaluate(() => performance.getEntriesByType('resource')
        .filter(row => new URL(row.name).pathname.startsWith('/js/'))
        .reduce((sum,row) => sum+row.encodedBodySize,0));
      assert.ok(body <= 14336,'cold script '+body+' bytes');
    }
  },true);
  await client.step('选时段按需打开告知',async page => {
    await action(page,'选择青石观景道').click();
    await action(page,'查阅完整安全告知').click();
    await heading(page,'青石观景道 · 安全告知').waitFor();
    await page.getByLabel('团队人数').fill('4');
    await page.getByLabel('最小年龄').fill('20');
    await page.getByLabel('团队简称').fill('晨行队');
    await page.getByLabel('告知确认人').fill('晨行领队');
    await page.getByLabel('已确认安全告知').check();
  });
  await client.step('原预约回执丢失后的重试',async page => {
    let key;
    await page.route('**/api/operate',async route => {
      key=route.request().headers()['x-operation-id'];
      const response=await route.fetch();
      assert.equal(response.status(),201);
      await route.abort('connectionreset');
    },{ times:1 });
    await action(page,'确认预约').click();
    await action(page,'重试原办理').waitFor();
    const next=page.waitForResponse(response => response.url().endsWith('/api/operate'));
    await action(page,'重试原办理').click();
    const response=await next;
    assert.equal(response.status(),200);
    assert.equal(response.request().headers()['x-operation-id'],key);
    await ready(page,1);
    await heading(page,'预约有效').waitFor();
  });
}
async function family(client,origin) {
  await client.step('家庭冷开只见基础状态与待确认提示',async page => {
    await page.goto(origin);
    // A fresh household ticket: the earlier visitor keeps their own tab credential.
    await page.evaluate(() => sessionStorage.removeItem('trail-ticket'));
    await page.reload();
    await page.getByRole('button',{ name:'选择蕨溪环道',exact:true }).waitFor();
    await action(page,'选择蕨溪环道').click();
    await page.getByLabel('团队人数').fill('3');
    await page.getByLabel('最小年龄').fill('10');
    await page.getByLabel('团队简称').fill('溪边之家');
    await action(page,'有未成年团员 · 逐位登记').click();
    await page.getByLabel('第 1 位姓名').fill('林成年');
    await page.getByLabel('第 1 位年龄').fill('41');
    await page.getByLabel('第 2 位姓名').fill('周接替');
    await page.getByLabel('第 2 位年龄').fill('33');
    await page.getByLabel('第 3 位姓名').fill('林小满');
    await page.getByLabel('第 3 位年龄').fill('10');
    await page.getByLabel('第 3 位陪同成年人').fill('林成年');
    await page.getByLabel('告知确认人').fill('林成年');
    await page.getByLabel('已确认安全告知').check();
    await action(page,'确认预约').click();
    await ready(page,3);
    await heading(page,'预约有效').waitFor();
    await page.getByText('1 位未成年团员由 林成年 负责陪同；安全告知 v1 由 林成年 确认。').waitFor();
    // The roster and briefing detail wait for the visitor to open them.
    assert.equal(await page.getByText('林小满',{ exact:false }).count(),0);
    assert.equal(await page.getByRole('button',{ name:'查阅陪同与告知',exact:true }).count(),1);
  },true);
  await client.step('原监护人明确不能陪同，变更等待接替确认',async page => {
    await action(page,'查阅陪同与告知').click();
    await page.getByText('林小满（10 岁） · 陪同 林成年').waitFor();
    await action(page,'变更陪同成年人').click();
    await page.getByLabel('接替的成年团员').selectOption({ label:'周接替（33 岁）' });
    await page.getByLabel('原监护人 林成年 已明确不能陪同').check();
    await action(page,'提交监护变更').click();
    await page.getByText('林小满 的监护变更待 周接替 确认后生效').waitFor();
    await page.getByText('原监护人已明确不能陪同，监护变更尚未生效',{ exact:false }).first().waitFor();
  });
  await client.step('家庭原号页冷开先见待确认提示',async page => {
    await page.reload();
    await page.getByText('原监护人已明确不能陪同，监护变更尚未生效',{ exact:false }).first().waitFor();
    await page.getByText('林小满 的监护变更待 周接替 确认后生效').waitFor();
    // Only the summary is on the cold page; the roster waits for a deliberate open.
    assert.equal(await page.getByText('林小满（10 岁）',{ exact:false }).count(),0);
    assert.equal(await page.getByText('接替人已确认陪同责任',{ exact:false }).count(),0);
  },true);
}
async function familyConfirm(client,origin) {
  await client.step('接替人重新阅读后确认变更',async page => {
    await page.goto(origin);
    await ready(page,4);
    await action(page,'办理监护变更').click();
    await page.getByText('林小满 的监护变更待 周接替 确认后生效。').waitFor();
    await action(page,'记录周接替的确认').click();
    await page.getByRole('alert').filter({ hasText:'接替人需要确认陪同责任' }).waitFor();
    await page.getByLabel('接替人已确认陪同责任').check();
    await page.getByLabel('接替人已重新确认安全告知 v1').check();
    await action(page,'记录周接替的确认').click();
    await ready(page,5);
    await page.getByText('1 位未成年团员由 周接替 负责陪同；安全告知 v1 由 周接替 确认。').waitFor();
  },true);
}
async function admit(entrance,origin) {
  await entrance.step('现场打开入场核验',async page => {
    await page.goto(origin+'/entry');
    await ready(page,1);
    await action(page,'办理 T0001').click();
    await page.getByLabel('办理分钟').fill('510');
    await page.getByLabel('现场人数').fill('3');
    await page.getByLabel('现场说明').fill('现场核对');
    await action(page,'确认入场').click();
    await page.getByRole('alert').filter({ hasText:'现场人数与预约不一致' }).waitFor();
    await page.getByLabel('现场人数').fill('4');
    await action(page,'确认入场').click();
    await ready(page,2);
    await page.getByText('当前没有待办团队。').waitFor();
  },true);
}
async function familyPending(entrance,origin) {
  await entrance.step('变更未生效时旧页不能放行',async page => {
    await page.goto(origin+'/entry');
    await ready(page,4);
    await page.getByRole('button',{ name:/办理 T0002/ }).click();
    await page.getByRole('alert').filter({ hasText:'原监护人已明确不能陪同' }).waitFor();
    assert.equal(await action(page,'确认入场').isDisabled(),true);
    // Even a reloaded rota keeps the seat held and the entry blocked.
    await action(page,'刷新岗位待办').click();
    await page.getByRole('button',{ name:/办理 T0002/ }).click();
    await page.getByRole('alert').filter({ hasText:'原监护人已明确不能陪同' }).waitFor();
    const held=await get(origin,'home');
    assert.equal(held.routes.find(row => row.id === 'fern').slots[0].remaining,9);
  });
}
async function familyGate(entrance,origin) {
  await entrance.step('现场按有效监护关系核对家庭团',async page => {
    await page.goto(origin+'/entry');
    await ready(page,5);
    await page.getByRole('button',{ name:/办理 T0002/ }).click();
    await page.getByText('未成年团员 1 位','exact:false').waitFor();
    await action(page,'查看有效监护关系').click();
    await page.getByRole('table',{ name:'未成年团员与监护关系' })
      .getByRole('row',{ name:/林小满.*周接替.*v1.*周接替/ }).waitFor();
    await page.getByLabel('现场人数').fill('3');
    await page.getByLabel('办理分钟').fill('520');
    await page.getByLabel('现场说明').fill('按接替人确认的监护关系放行');
    await action(page,'确认入场').click();
    await ready(page,6);
  },true);
}
async function closure(ops,origin) {
  await ops.step('关闭后仍需核对在途',async page => {
    await page.goto(origin+'/control');
    await ready(page,6);
    await page.getByLabel('步道',{ exact:true }).selectOption('fern');
    await page.getByLabel('调整依据').fill('合成天气提示');
    await page.getByLabel('操作分钟').fill('600');
    await action(page,'发布开放说明').click();
    await ready(page,7);
    await page.getByLabel('推进分钟').fill('670');
    await action(page,'推进现场时钟').click();
    await ready(page,8);
  },true);
  await ops.step('打开未归还和时间曲线',async page => {
    await action(page,'核对尚未归还团队').click();
    await page.getByRole('table',{ name:'尚未归还团队' }).getByText('10 分钟').waitFor();
    await action(page,'查看入离场变化').click();
    await action(page,'渲染在途曲线').click();
    await page.locator('canvas').waitFor();
  });
}
async function returned(exit,origin) {
  await exit.step('关闭步道仍可确认全员归还',async page => {
    await page.goto(origin+'/return');
    await ready(page,8);
    await action(page,'办理 T0001').click();
    await page.getByLabel('归还情形').selectOption('early');
    await page.getByLabel('现场说明').fill('全员按现场要求折返归还');
    await page.getByLabel('办理分钟').fill('675');
    await action(page,'确认归还').click();
    await ready(page,9);
  },true);
  await exit.step('家庭团在关闭中按全部人员归还',async page => {
    await page.goto(origin+'/return');
    await ready(page,9);
    await action(page,'办理 T0002').click();
    await page.getByLabel('现场说明').fill('家庭团全员撤回核验台');
    await page.getByLabel('办理分钟').fill('680');
    await action(page,'确认归还').click();
    await ready(page,10);
    await page.getByText('当前没有待办团队。').waitFor();
  },true);
}
async function finishAudit(ops,origin) {
  let csv;
  await ops.step('旧版核对和实际归还归属',async page => {
    await action(page,'检查名额和现场计数').click();
    await page.getByLabel('核验步道').selectOption('ridge');
    await page.getByRole('table',{ name:'分段名额核对' }).waitFor();
    await action(page,'核对逐次入离场').click();
    await page.getByRole('table',{ name:'逐次入离场' }).getByText('T0001').waitFor();
    const start=page.waitForEvent('download');
    await page.getByRole('link',{ name:'下载本版 CSV' }).click();
    const download=await start;
    const pieces=[];
    for await (const portion of await download.createReadStream()) pieces.push(portion);
    csv=Buffer.concat(pieces).toString();
    assert.ok(csv.includes('"8","演练分钟","670"'));
    await action(page,'刷新当班记录').click();
    await ready(page,10);
    await action(page,'翻阅当班原据').click();
    await page.getByLabel('页长').selectOption('12');
    const ledger=page.getByRole('table',{ name:'现场原据' });
    await ledger.getByText('归还',{ exact:true }).first().waitFor();
    await ledger.getByText('监护确认',{ exact:true }).waitFor();
    await ledger.getByText('按接替人确认的监护关系放行').waitFor();
  });
  const frozen=await get(origin,'report?version=8');
  const current=await get(origin,'report');
  const check=await get(origin,'reconcile?route=ridge');
  assert.equal(frozen.totals.inside,7);
  assert.equal(frozen.totals.late,7);
  assert.equal(current.totals.inside,0);
  assert.equal(current.totals.returned,7);
  assert.equal(current.totals.early,4);
  assert.deepEqual(check.routes[0].entries.map(row => row.running),[4,0]);
  assert.equal(check.routes[0].returnedLate[0].delay,15);
  return { csv,current,frozen,check };
}
async function run(browser,mode) {
  const server=application(resolve('dist',mode));
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const clients=[];
  try {
    for (const mobile of [true,false,false,false]) clients.push(await instrument(browser,mobile));
    const [visitor,entry,ops,exit]=clients;
    await booking(visitor,base,{ budget:mode === 'split' });
    await admit(entry,base);
    await family(visitor,base);
    await familyPending(entry,base);
    await familyConfirm(visitor,base);
    await familyGate(entry,base);
    await closure(ops,base);
    await visitor.step('家庭团核对关闭告知与在途',async page => {
      await action(page,'刷新预约状态').click();
      await ready(page,8);
      await heading(page,'在途').waitFor();
      await page.getByText('步道暂缓开放。合成天气提示').waitFor();
      await page.getByText('1 位未成年团员由 周接替 负责陪同').waitFor();
    });
    await returned(exit,base);
    await visitor.step('重新打开原凭证',async page => {
      await page.reload();
      await ready(page,10);
      await heading(page,'已归还').waitFor();
    },true);
    const result=await finishAudit(ops,base);
    const profiles=await Promise.all(clients.map(client => client.finish()));
    for (const profile of profiles) {
      assert.deepEqual(profile.faults,[]);
      assert.ok(profile.coverage.length);
      assert.ok(profile.phases.every(row => !row.overflow));
    }
      return { result,profiles };
  } finally {
    await Promise.all(clients.map(client => client.close()));
    await new Promise(resolve => server.close(resolve));
  }
}
function validateSplit(manifest,data) {
  const first=data.profiles[0].phases[0];
  const requested=new Set(first.scripts.rows.map(row => row.path));
  const sources=manifest.scripts.filter(row => requested.has(row.url)).flatMap(row => row.sources);
  assert.ok(sources.includes('web/book.js'));
  assert.ok(!sources.some(path => /\/(gate|control|journal|chart|notice|reconcile|care|reserve)\.js$/.test(path)));
  assert.ok(data.profiles[0].phases[1].scripts.rows.some(row => row.path.includes('/notice-')));
  // The family ticket's pending hint is visible before the care module is fetched.
  const familyCold=data.profiles[0].phases.find(row => row.name.startsWith('家庭冷开'));
  assert.ok(familyCold);
  assert.ok(!familyCold.scripts.rows.some(row => row.path.includes('/care-')));
  const care=data.profiles[0].phases.find(row => row.name.startsWith('原监护人明确不能陪同'));
  assert.ok(care.scripts.rows.some(row => row.path.includes('/care-')));

  const trend=data.profiles[2].phases[1].scripts.rows;
  assert.ok(trend.some(row => row.path.includes('/chart-')));
  assert.ok(trend.some(row => row.path.includes('/pending-')));
}
const browser=await chromium.launch({ args:['--no-sandbox','--disable-dev-shm-usage'] });
try {
  const manifest=JSON.parse(await readFile('dist/split/manifest.json','utf8'));
  const split=await run(browser,'split');
  const single=await run(browser,'single');
  assert.deepEqual(split.result,single.result);
  validateSplit(manifest,split);
  const first=split.profiles[0].phases[0].scripts.bytes;
  const all=single.profiles[0].phases[0].scripts.bytes;
  assert.ok(first < all*.75);
  console.log(JSON.stringify({ chromium:browser.version(),coldScript:{ split:first,single:all },
    split:split.profiles,single:single.profiles,result:split.result },null,2));
} finally { await browser.close(); }
