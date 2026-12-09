// Measurements guide auto routing only. No engine-specific correctness claims.
const measurements=['nativeMs','nativeSamples','disabled','cooldownUntil','retryPending','timeouts','failedPreparationMs','pendingCancelledMs','residentMiB','warmupMs','debtMs','cancelled','previews','poor','nativeRefreshes','totalSavingMs','previewMs','nativeRefreshMs','cancelledPreparationMs','convergenceMs','convergenceSamples'];
const historyEntry=(state,usedAt)=>Object.fromEntries([['key',state.key],['usedAt',usedAt],...measurements.filter(name=>Object.hasOwn(state,name)).map(name=>[name,state[name]])]);
class PreviewPolicy {
 constructor(options={},saved={},now=()=>Date.now()){
  this.options={minSavingRatio:0.2,minSavingMs:100,maxResidentMiB:512,memorySampleMs:10000,paybackEdits:8,poorSamples:2,cancelLimit:2,cooldownMs:300000,unprovenIdleMs:60000,timeoutRetryLimit:1,failedPreparationLimitMs:12000,projectPreparationLimitMs:30000,projectPreparationLimit:6,projectWindowMs:1800000,configHistoryLimit:4,configHistoryMs:1800000,...options};
  for(const [name,value] of Object.entries(this.options))if(!Number.isFinite(value)||value<0)throw Error('Invalid previewPolicy.'+name);
  if(this.options.minSavingRatio>=1||this.options.maxResidentMiB===0||this.options.paybackEdits<1||this.options.poorSamples<1||this.options.cancelLimit<1||this.options.projectPreparationLimitMs===0||this.options.projectPreparationLimit<1||this.options.projectWindowMs===0)throw Error('Invalid previewPolicy thresholds');
  if(!Number.isInteger(this.options.configHistoryLimit)||this.options.configHistoryLimit>16)throw Error('Invalid previewPolicy.configHistoryLimit');
  this.state=saved&&saved.version===1?saved:{};this.now=now;
  // An interrupted process keeps its full reservation charged. It must not
  // refund a preparation whose completion was never recorded.
  if(this.state.project)delete this.state.project.active;
  this.pruneHistory();
 }
 pruneHistory(){
  const now=this.now();
  this.state.history=(Array.isArray(this.state.history)?this.state.history:[])
   .filter(entry=>entry&&typeof entry.key==='string'&&entry.key!==this.state.key&&Number.isFinite(entry.usedAt)&&now>=entry.usedAt&&now-entry.usedAt<this.options.configHistoryMs)
   .filter((entry,index,all)=>all.findIndex(other=>other.key===entry.key)===index)
   .slice(0,this.options.configHistoryLimit).map(entry=>historyEntry(entry,entry.usedAt));
 }
 scope(key){
  this.pruneHistory();
  if(this.state.key!==key){
   const {project,history,...current}=this.state;
   const restored=history.find(entry=>entry.key===key),remaining=history.filter(entry=>entry.key!==key);
   // Only small policy measurements are retained: never a project reservation,
   // engine readiness, source buffers, or a recursively nested history.
   if(current.key)remaining.unshift(historyEntry(current,this.now()));
   this.state={...(restored||{}),version:1,key,history:remaining.slice(0,this.options.configHistoryLimit),...(project?{project}:{})};
   delete this.state.usedAt;
  }
  return this.state;
 }
 project(){
  const s=this.state;s.version=1;
  if(!s.project||(!s.project.active&&this.now()-s.project.windowStart>=this.options.projectWindowMs))s.project={windowStart:this.now(),spentMs:0,attempts:0};
  return s.project;
 }
 projectDecision(budgetMs=0){
  const p=this.project();
  if(p.scanTimeouts>this.options.timeoutRetryLimit)return {allowed:false,temporary:true,reason:'preview-project-scan-budget',retryAfterMs:Math.max(1,p.windowStart+this.options.projectWindowMs-this.now())};
  if(p.scanCooldownUntil>this.now())return {allowed:false,temporary:true,reason:'preview-scan-cooldown',retryAfterMs:p.scanCooldownUntil-this.now()};
  const spent=p.spentMs-(p.active?.phase==='scan'?p.active.reservedMs:0);
  if(p.attempts>=this.options.projectPreparationLimit||spent>=this.options.projectPreparationLimitMs||spent+budgetMs>this.options.projectPreparationLimitMs)return {allowed:false,temporary:true,reason:'preview-project-budget',retryAfterMs:Math.max(1,p.windowStart+this.options.projectWindowMs-this.now())};
  return {allowed:true};
 }
 beginScan(budgetMs){
  const decision=this.projectDecision(budgetMs);if(!decision.allowed)return decision;
  const p=this.project();if(p.active)throw Error('Preparation already active');
  p.spentMs+=budgetMs;p.scans=(p.scans||0)+1;p.active={reservedMs:budgetMs,phase:'scan'};
  return decision;
 }
 scanTimedOut(elapsedMs){
  this.finishPreparation(elapsedMs);const p=this.project();p.scanTimeouts=(p.scanTimeouts||0)+1;p.scanCooldownUntil=this.now()+this.options.cooldownMs;this.state.retryPending=true;
  const decision=this.projectDecision();return {status:'warmup-disabled',reason:p.scanTimeouts>this.options.timeoutRetryLimit?decision.reason:'preview-scan-timeout-cooldown',retryAfterMs:decision.retryAfterMs??this.options.cooldownMs};
 }
 finishPreparation(elapsedMs){
  const p=this.state.project;if(!p?.active)return;
  p.spentMs=Math.max(0,p.spentMs-p.active.reservedMs+Math.max(0,elapsedMs));delete p.active;
 }
 native(key,elapsedMs,passes){const s=this.scope(key);if(passes>0&&elapsedMs>0){const estimate=elapsedMs/passes;s.nativeMs=s.nativeMs?Math.min(s.nativeMs,estimate):estimate;s.nativeSamples=(s.nativeSamples||0)+1;}}
 decision(key){
  const s=this.scope(key);
  if(s.disabled)return {allowed:false,reason:s.disabled};
  if(s.cooldownUntil>this.now())return {allowed:false,reason:'preview-cooldown'};
  if(!s.nativeMs)return {allowed:false,reason:'preview-baseline-unavailable'};
  return {allowed:true};
 }
 disable(reason){this.state.disabled=reason;return {allowed:false,reason};}
 retryDelay(budgetMs=0){
  const s=this.state;
  if(!s.retryPending||s.disabled)return null;
  const project=this.projectDecision(budgetMs);
  return Math.max(0,(s.cooldownUntil||0)-this.now(),project.retryAfterMs||0);
 }
 preparation(key,budgetMs){
  const s=this.scope(key);
  const project=this.projectDecision(budgetMs);
  if(!project.allowed){s.retryPending=true;return project;}
  const decision=this.decision(key);if(!decision.allowed)return decision;
  if(s.failedPreparationMs>0&&s.failedPreparationMs+budgetMs>this.options.failedPreparationLimitMs)return this.disable('preview-retry-cost');
  s.retryPending=false;
  const ledger=this.project();ledger.attempts++;ledger.spentMs+=budgetMs-(ledger.active?.phase==='scan'?ledger.active.reservedMs:0);ledger.active={reservedMs:budgetMs};
  return decision;
 }
 timedOut(key,elapsedMs){
  this.finishPreparation(elapsedMs);
  const s=this.scope(key);s.timeouts=(s.timeouts||0)+1;
  this.failedPreparation(elapsedMs);
  if(s.timeouts>this.options.timeoutRetryLimit||s.failedPreparationMs>=this.options.failedPreparationLimitMs)return this.disable('preview-retry-budget');
  s.cooldownUntil=this.now()+this.options.cooldownMs;s.retryPending=true;
  return {allowed:false,temporary:true,reason:'preview-timeout-cooldown',retryAfterMs:this.options.cooldownMs};
 }
 failedPreparation(elapsedMs){
  const s=this.state,cost=Math.max(0,elapsedMs);
  s.failedPreparationMs=(s.failedPreparationMs||0)+cost;s.pendingCancelledMs=(s.pendingCancelledMs||0)+cost;
 }
 memory(residentMiB){
  this.state.residentMiB=residentMiB;
  if(!Number.isFinite(residentMiB)||residentMiB<=0){this.state.cooldownUntil=this.now()+this.options.cooldownMs;return {allowed:false,reason:'preview-memory-unavailable',temporary:true};}
  if(residentMiB>this.options.maxResidentMiB)return this.disable('preview-memory-budget');
  return {allowed:true};
 }
 warm(key,elapsedMs,settleMs,passes,residentMiB){
  this.finishPreparation(elapsedMs);
  const s=this.scope(key),cost=elapsedMs+Math.max(0,s.debtMs||0)+(s.pendingCancelledMs||0);
  s.warmupMs=elapsedMs;s.debtMs=cost;s.pendingCancelledMs=0;s.cancelled=0;s.retryPending=false;s.previews=0;s.poor=0;s.nativeRefreshes=0;s.totalSavingMs=0;
  const memory=this.memory(residentMiB);if(!memory.allowed)return memory;
  // Blocking passes or deferred compile alone are only lower bounds; actual
  // previews also export and background convergence is charged separately.
  const lowerBound=settleMs/Math.max(1,passes),saving=s.nativeMs-lowerBound;
  if(saving<this.options.minSavingMs||saving<s.nativeMs*this.options.minSavingRatio)return this.disable('preview-settle-cost');
  if(cost>saving*this.options.paybackEdits)return this.disable('preview-preparation-cost');
  return {allowed:true,trial:true};
 }
 preview(key,elapsedMs,residentMiB){
  const s=this.scope(key),memory=this.memory(residentMiB);if(!memory.allowed)return memory;
  s.previews=(s.previews||0)+1;s.previewMs=elapsedMs;
  const saving=s.nativeMs-elapsedMs;s.totalSavingMs=(s.totalSavingMs||0)+saving;s.debtMs=(s.debtMs||0)-saving;
  if(saving<this.options.minSavingMs||saving<s.nativeMs*this.options.minSavingRatio){
   s.poor=(s.poor||0)+1;if(s.poor>=this.options.poorSamples)return this.disable('preview-no-benefit');
  }else{
   s.poor=0;if(s.debtMs>saving*this.options.paybackEdits)return this.disable('preview-preparation-cost');
  }
  return {allowed:true,trial:s.debtMs>0};
 }
 nativeAfterPreview(key,elapsedMs){
  const s=this.scope(key);s.nativeRefreshes=(s.nativeRefreshes||0)+1;
  const cost=Number.isFinite(elapsedMs)&&elapsedMs>0?elapsedMs:(s.nativeMs||0);s.nativeRefreshMs=(s.nativeRefreshMs||0)+cost;
  s.totalSavingMs=(s.totalSavingMs||0)-cost;s.debtMs=(s.debtMs||0)+cost;
  if(s.nativeRefreshes>=2&&s.nativeRefreshes/Math.max(1,s.previews)>=0.5)return this.disable('preview-frequent-native-refresh');
  return {allowed:true};
 }
 background(key,elapsedMs){
  const s=this.scope(key),cost=Math.max(0,elapsedMs);s.convergenceSamples=(s.convergenceSamples||0)+1;s.convergenceMs=(s.convergenceMs||0)+cost;
  s.debtMs=(s.debtMs||0)+cost;s.totalSavingMs=(s.totalSavingMs||0)-cost;
 }
 cancelled(key,elapsedMs){
  this.finishPreparation(elapsedMs);
  const s=this.scope(key);s.cancelled=(s.cancelled||0)+1;s.cancelledPreparationMs=(s.cancelledPreparationMs||0)+elapsedMs;this.failedPreparation(elapsedMs);
  if(s.failedPreparationMs>=this.options.failedPreparationLimitMs){this.disable('preview-retry-budget');return;}
  if(s.cancelled>=this.options.cancelLimit)s.cooldownUntil=this.now()+this.options.cooldownMs;
 }
 idleLimit(){const s=this.state;return s.previews>0&&s.debtMs<=0?Infinity:this.options.unprovenIdleMs;}
 idle(){if(this.idleLimit()!==Infinity)this.state.cooldownUntil=this.now()+this.options.cooldownMs;}
}
module.exports={PreviewPolicy};
