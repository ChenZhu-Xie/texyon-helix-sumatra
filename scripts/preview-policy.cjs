// Measurements guide auto routing only. No engine-specific correctness claims.
class PreviewPolicy {
 constructor(options={},saved={},now=()=>Date.now()){
  this.options={minSavingRatio:0.2,minSavingMs:100,maxResidentMiB:512,memorySampleMs:10000,paybackEdits:8,poorSamples:2,cancelLimit:2,cooldownMs:300000,unprovenIdleMs:60000,timeoutRetryLimit:1,failedPreparationLimitMs:12000,...options};
  for(const [name,value] of Object.entries(this.options))if(!Number.isFinite(value)||value<0)throw Error('Invalid previewPolicy.'+name);
  if(this.options.minSavingRatio>=1||this.options.maxResidentMiB===0||this.options.paybackEdits<1||this.options.poorSamples<1||this.options.cancelLimit<1)throw Error('Invalid previewPolicy thresholds');
  this.state=saved&&saved.version===1?saved:{};this.now=now;
 }
 scope(key){if(this.state.key!==key)this.state={version:1,key};return this.state;}
 native(key,elapsedMs,passes){const s=this.scope(key);if(passes>0&&elapsedMs>0){const estimate=elapsedMs/passes;s.nativeMs=s.nativeMs?Math.min(s.nativeMs,estimate):estimate;s.nativeSamples=(s.nativeSamples||0)+1;}}
 decision(key){
  const s=this.scope(key);
  if(s.disabled)return {allowed:false,reason:s.disabled};
  if(s.cooldownUntil>this.now())return {allowed:false,reason:'preview-cooldown'};
  if(!s.nativeMs)return {allowed:false,reason:'preview-baseline-unavailable'};
  return {allowed:true};
 }
 disable(reason){this.state.disabled=reason;return {allowed:false,reason};}
 retryDelay(){
  const s=this.state;
  if(!s.retryPending||s.disabled)return null;
  return Math.max(0,(s.cooldownUntil||0)-this.now());
 }
 preparation(key,budgetMs){
  const decision=this.decision(key);if(!decision.allowed)return decision;
  const s=this.state;
  if(s.failedPreparationMs>0&&s.failedPreparationMs+budgetMs>this.options.failedPreparationLimitMs)return this.disable('preview-retry-cost');
  s.retryPending=false;
  return decision;
 }
 timedOut(key,elapsedMs){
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
  const s=this.scope(key),cost=elapsedMs+Math.max(0,s.debtMs||0)+(s.pendingCancelledMs||0);
  s.warmupMs=elapsedMs;s.debtMs=cost;s.pendingCancelledMs=0;s.cancelled=0;s.retryPending=false;s.previews=0;s.poor=0;s.nativeRefreshes=0;s.totalSavingMs=0;
  const memory=this.memory(residentMiB);if(!memory.allowed)return memory;
  // A fullPass alone is a lower bound: real previews also compile and export.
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
 cancelled(key,elapsedMs){
  const s=this.scope(key);s.cancelled=(s.cancelled||0)+1;s.cancelledPreparationMs=(s.cancelledPreparationMs||0)+elapsedMs;this.failedPreparation(elapsedMs);
  if(s.failedPreparationMs>=this.options.failedPreparationLimitMs){this.disable('preview-retry-budget');return;}
  if(s.cancelled>=this.options.cancelLimit)s.cooldownUntil=this.now()+this.options.cooldownMs;
 }
 idleLimit(){const s=this.state;return s.previews>0&&s.debtMs<=0?Infinity:this.options.unprovenIdleMs;}
 idle(){if(this.idleLimit()!==Infinity)this.state.cooldownUntil=this.now()+this.options.cooldownMs;}
}
module.exports={PreviewPolicy};
