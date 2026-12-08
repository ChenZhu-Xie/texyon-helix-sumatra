const assert=require('node:assert/strict');
const {PreviewPolicy}=require('./preview-policy.cjs');
let now=0;
const make=()=>new PreviewPolicy({}, {},()=>now);
assert.equal(new PreviewPolicy({},null).decision('a').reason,'preview-baseline-unavailable');
const p=make();assert.equal(p.decision('a').reason,'preview-baseline-unavailable');
p.native('a',8000,4);assert.equal(p.state.nativeMs,2000);
assert.equal(p.warm('a',3000,600,2,300).allowed,true);assert.equal(p.idleLimit(),60000);
for(let i=0;i<3;i++)assert.equal(p.preview('a',600,310).allowed,true);
assert.equal(p.idleLimit(),Infinity);assert.ok(p.state.debtMs<0);
// Persisted measured gains survive a process restart, but not a new scope.
const restored=new PreviewPolicy({},JSON.parse(JSON.stringify(p.state)),()=>now);
assert.equal(restored.decision('a').allowed,true);assert.equal(restored.decision('b').reason,'preview-baseline-unavailable');
const slow=make();slow.native('a',2000,1);slow.warm('a',1000,400,1,300);
assert.equal(slow.preview('a',2100,300).allowed,true);assert.equal(slow.preview('a',2200,300).reason,'preview-no-benefit');
assert.equal(slow.decision('a').allowed,false);
const expensive=make();expensive.native('a',1000,1);assert.equal(expensive.warm('a',10000,500,1,300).reason,'preview-preparation-cost');
const settling=make();settling.native('a',1000,1);assert.equal(settling.warm('a',1000,1800,2,300).reason,'preview-settle-cost');
const memory=make();memory.native('a',2000,1);assert.equal(memory.warm('a',500,100,1,700).reason,'preview-memory-budget');
const unknown=make();unknown.native('a',2000,1);assert.equal(unknown.warm('a',500,100,1,null).reason,'preview-memory-unavailable');
assert.equal(unknown.decision('a').reason,'preview-cooldown');assert.equal(unknown.state.disabled,undefined);
const cancelled=make();cancelled.native('a',2000,1);cancelled.cancelled('a',100);cancelled.cancelled('a',200);
assert.equal(cancelled.decision('a').reason,'preview-cooldown');assert.equal(cancelled.state.cancelledPreparationMs,300);
now=300001;assert.equal(cancelled.decision('a').allowed,true);
cancelled.warm('a',1000,100,1,300);assert.equal(cancelled.state.debtMs,1300);
const jumping=make();jumping.native('a',2000,1);jumping.warm('a',1000,100,1,300);
jumping.preview('a',500,300);assert.equal(jumping.nativeAfterPreview('a').allowed,true);
jumping.preview('a',500,300);assert.equal(jumping.nativeAfterPreview('a').reason,'preview-frequent-native-refresh');
assert.equal(jumping.state.totalSavingMs,-1000);
assert.equal(jumping.state.nativeRefreshMs,4000);
const actualRefresh=make();actualRefresh.native('a',1000,1);actualRefresh.nativeAfterPreview('a',4500);assert.equal(actualRefresh.state.debtMs,4500);
const unused=make();unused.native('a',2000,1);unused.warm('a',1000,100,1,300);unused.idle();assert.equal(unused.decision('a').reason,'preview-cooldown');
const retry=make();retry.native('a',2000,1);
assert.equal(retry.timedOut('a',5030).temporary,true);assert.equal(retry.retryDelay(),300000);
assert.equal(retry.preparation('a',5000).reason,'preview-cooldown');
const restart=new PreviewPolicy({},JSON.parse(JSON.stringify(retry.state)),()=>now);
now+=300000;assert.equal(restart.retryDelay(),0);assert.equal(restart.preparation('a',5000).allowed,true);assert.equal(restart.retryDelay(),null);
assert.equal(restart.warm('a',3460,500,1,240).allowed,true);assert.equal(restart.state.debtMs,8490);
assert.equal(restart.timedOut('a',5010).reason,'preview-retry-budget');assert.equal(restart.retryDelay(),null);
const bounded=make();bounded.native('a',2000,1);bounded.cancelled('a',8000);bounded.timedOut('a',3000);now+=300000;
assert.equal(bounded.preparation('a',5000).reason,'preview-retry-cost');assert.equal(bounded.retryDelay(),null);
const neverRetry=new PreviewPolicy({timeoutRetryLimit:0},{},()=>now);neverRetry.native('a',2000,1);assert.equal(neverRetry.timedOut('a',5000).reason,'preview-retry-budget');
const memoryRetry=make();memoryRetry.native('a',2000,1);memoryRetry.timedOut('a',5000);now+=300000;memoryRetry.preparation('a',5000);
assert.equal(memoryRetry.warm('a',1000,100,1,1024).reason,'preview-memory-budget');assert.equal(memoryRetry.retryDelay(),null);
const cancelledBudget=make();cancelledBudget.native('a',2000,1);
cancelledBudget.cancelled('a',6000);cancelledBudget.cancelled('a',6000);assert.equal(cancelledBudget.decision('a').reason,'preview-retry-budget');
const explicitBudget=make();explicitBudget.native('a',10000,1);assert.equal(explicitBudget.preparation('a',20000).allowed,true,'Explicit initial budgets are not retry budgets');
assert.equal(restart.decision('new-environment').reason,'preview-baseline-unavailable');assert.equal(restart.state.timeouts,undefined);
const project=new PreviewPolicy({projectPreparationLimitMs:12000,projectPreparationLimit:3,projectWindowMs:10000},{},()=>now);
for(const key of ['preamble-A','bibliography-B']){
 project.native(key,2000,1);assert.equal(project.preparation(key,5000).allowed,true);project.timedOut(key,5000);
}
project.native('environment-C',2000,1);assert.equal(project.preparation('environment-C',5000).reason,'preview-project-budget');
assert.equal(project.state.project.spentMs,10000);assert.equal(project.state.project.attempts,2);assert.equal(project.retryDelay(5000),10000);
const persistent=new PreviewPolicy(project.options,JSON.parse(JSON.stringify(project.state)),()=>now);
persistent.native('changed-config-D',2000,1);assert.equal(persistent.preparation('changed-config-D',5000).reason,'preview-project-budget');
now+=10000;assert.equal(persistent.preparation('changed-config-D',5000).allowed,true);persistent.finishPreparation(300);
assert.equal(persistent.state.project.spentMs,300);assert.equal(persistent.state.project.attempts,1);
// Every started preparation consumes an attempt, including successes, ordinary
// failures and stale sources. Only its measured time replaces the reservation.
const successes=new PreviewPolicy({projectPreparationLimit:2},{},()=>now);
for(const key of ['A','B']){successes.native(key,2000,1);successes.preparation(key,5000);successes.warm(key,300,100,1,200);}
successes.native('C',2000,1);assert.equal(successes.preparation('C',5000).reason,'preview-project-budget');assert.equal(successes.state.project.spentMs,600);
const crash=new PreviewPolicy({projectPreparationLimitMs:6000},{},()=>now);crash.native('a',2000,1);crash.preparation('a',5000);
const reboot=new PreviewPolicy(crash.options,JSON.parse(JSON.stringify(crash.state)),()=>now);reboot.native('b',2000,1);
assert.equal(reboot.state.project.active,undefined);assert.equal(reboot.state.project.spentMs,5000);assert.equal(reboot.preparation('b',5000).reason,'preview-project-budget');
assert.equal(successes.decision('C').allowed,true,'Project budget only blocks new preparation, not a resident preview');
console.log('PASS measured preview policy');
