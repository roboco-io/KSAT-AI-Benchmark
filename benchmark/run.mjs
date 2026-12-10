import {sameExceptLimits} from './limits.mjs';
import {Codex} from '@openai/codex-sdk';
import {buildSolverPrompt} from './solver-prompt.mjs';
import {readFileSync,writeFileSync,mkdirSync,existsSync,mkdtempSync,appendFileSync} from 'node:fs';
import {resolve,join,basename} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {validateAnswers,mergeSubmitted,addUsage,estimateCost,fatalStreamError,attemptsRemaining,openUserRetry,elapsedWall,verifyResume,runBatches,createPacer} from './core.mjs';
import {modelById} from './models.mjs';
import {modelForYear,yearPaths} from './academic-years.mjs';
import {codexSubscriptionStatus,subscriptionEnvironment,claudeAccountFingerprint,assertFreshClaudeProof} from './subscription.mjs';
import {claudeEvents} from './claude-adapter.mjs';
import {piEvents,PI_HTTP_IDLE_TIMEOUT_MS} from './pi-adapter.mjs';
import {agyEvents,assertAgySubscription,AGY_MIN_VERSION,AGY_IMAGE_MAX_SIDE_PX} from './agy-adapter.mjs';
import {readPiSecret} from './pi-env.mjs';
import {splitSolverGroups,applySplitRecovery} from './recovery.mjs';
import {sourcePath} from './source-path.mjs';
import {renderPages} from './render.mjs';
import {acquireRunLock} from './run-lock.mjs';
import {repeatedInspectionBlock,inspectionScope} from './moderation.mjs';
import {loadTranscriptManifest,groupTranscript,verifyTranscripts,TRANSCRIPT_FORMAT_VERSION} from './transcript.mjs';

const root=resolve(import.meta.dirname,'..');
const yearIndex=process.argv.indexOf('--year');
const year=yearIndex>=0?Number(process.argv[yearIndex+1]):2026;
const sessionIndex=process.argv.indexOf('--session');
const session=sessionIndex>=0?process.argv[sessionIndex+1]:'main';
const paths=yearPaths(year,session);
const dataset=JSON.parse(readFileSync(join(root,paths.dataset),'utf8'));
if(dataset.academic_year!==year||(dataset.session??'main')!==session)throw new Error('Dataset academic year or session mismatch');
const runTag=`${year}${session==='main'?'':`-${session}`}`;
const hash=s=>createHash('sha256').update(s).digest('hex');
const modelArg=process.argv.indexOf('--model');const selected=modelForYear(modelById(modelArg>=0?process.argv[modelArg+1]:'gpt-6.1-sol'),year,session);
const groupArg=process.argv.indexOf('--group');const requestedGroup=groupArg>=0?process.argv[groupArg+1]:null;
const retryArg=process.argv.indexOf('--user-retry');const userRetryNote=retryArg>=0?process.argv[retryArg+1]:null;
if(userRetryNote!==null&&!requestedGroup)throw new Error('RETRY_BLOCKED: --user-retry requires --group');
const retryBatchArg=process.argv.indexOf('--retry-per-question');const retryPerQuestion=retryBatchArg>=0;
if(retryPerQuestion&&userRetryNote===null)throw new Error('RETRY_BLOCKED: --retry-per-question requires --user-retry');
let allowedGroups=requestedGroup?dataset.solver_groups.filter(g=>g.id===requestedGroup):dataset.solver_groups;
if(!allowedGroups.length)throw new Error('Unknown solver group');
const once=process.argv.includes('--once');
// Text-only models receive the frozen transcript instead of page images; see exams/transcripts/README.md.
const textInput=selected.input==='text';
const recoveryIndex=process.argv.indexOf('--recover-with-batches');
const requestedBatchSize=recoveryIndex>=0?Number(process.argv[recoveryIndex+1]):null;
// Google without Pi runs on the Google AI Ultra subscription through agy ACP (see benchmark/agy-adapter.mjs).
const agy=selected.agent==='antigravity';
if(agy&&(selected.provider!=='google'||!selected.google?.model_id||textInput))throw new Error('ANTIGRAVITY_BLOCKED: agy route needs an explicit Gemini model id and image input');
if(!['openai','anthropic'].includes(selected.provider)&&!selected.pi&&!agy)throw new Error('RUNTIME_BLOCKED: this provider requires a verified Pi profile');
const runDir=join(root,selected.directory);mkdirSync(runDir,{recursive:true});
const statePath=join(runDir,'run.json');
if(existsSync(statePath)&&JSON.parse(readFileSync(statePath,'utf8')).completed){console.log(`ALREADY COMPLETE: ${selected.id}; preserving locked answers`);process.exit(0);}
const releaseLock=acquireRunLock(join(root,'.runtime/locks',(year===2026&&session==='main'?selected.id:`${runTag}-${selected.id}`)+'.json'),existsSync(statePath)?JSON.parse(readFileSync(statePath,'utf8')):{});
process.once('exit',releaseLock);
const apiModel=selected.base_model&&!selected.pi&&!agy?selected.base_model:selected.id; // effort variants call their base model
const protocol={model:selected.id,provider:selected.provider,effort:selected.effort??'high',...(apiModel!==selected.id?{api_model:apiModel}:{}),sdk_version:selected.pi?'Pi CLI 0.87.1':agy?`agy ${AGY_MIN_VERSION}+ (ACP)`:selected.provider==='openai'?'0.162.1':'0.3.296',tools:agy?'agy built-in tools present and cannot be disabled; any tool call invalidates the attempt':'disabled',input:textInput?`frozen text transcription of the original PDF, format version ${TRANSCRIPT_FORMAT_VERSION}`:'original PDF rendered at 200 DPI',english_listening:textInput?'official transcript transcribed as text':'official transcript rendered as images',max_iterations:3,group_timeout_seconds:selected.pi?.group_timeout_seconds??(agy?selected.google?.group_timeout_seconds:undefined)??(selected.pi||agy||selected.provider==='openai'?900:600),concurrency:2,cost_limit_usd:25,subscription_only:!selected.pi,api_key_fallback:false,...(agy?{agent:'Antigravity CLI',api_model:selected.google.model_id,image_max_side_px:AGY_IMAGE_MAX_SIDE_PX}:{})};
if(selected.pi) {
 const authorization=join(root,'.runtime/pi-api-authorization.json');
 if(!existsSync(authorization)||!JSON.parse(readFileSync(authorization,'utf8')).allowed_models?.includes(selected.id))throw new Error('PI_BLOCKED: this model has not been authorized for API billing');
 protocol.agent='Pi';protocol.api_model=selected.pi.model_id;protocol.api_base_url=selected.pi.base_url;protocol.max_output_tokens=selected.pi.max_tokens;protocol.effort_semantics=selected.pi.effort_semantics||'high';if(typeof selected.pi.thinking_level_map?.high==='string')protocol.effort=selected.pi.thinking_level_map.high;protocol.output_format='prompted JSON; no tools';protocol.image_resize=false;if(selected.pi.min_request_interval_ms)protocol.min_request_interval_ms=selected.pi.min_request_interval_ms;protocol.route_hash=hash(JSON.stringify({route:selected.pi,pricing:selected.pricing}));
 readPiSecret(selected.pi.secret_name);
}
if(selected.provider==='anthropic') {
 const guard=join(root,'.runtime/claude-subscription-only.json');
 if(!existsSync(guard))throw new Error('SUBSCRIPTION_BLOCKED: Claude extra paid usage OFF has not been confirmed');
 assertFreshClaudeProof(JSON.parse(readFileSync(guard,'utf8')),claudeAccountFingerprint());
}
const datasetHash=hash(readFileSync(join(root,paths.dataset)));
const sourcePaths=[...new Set(dataset.solver_groups.flatMap(g=>[g.pdf_path,g.transcript_path].filter(Boolean)))].sort();
const sourceHashes=Object.fromEntries(sourcePaths.map(p=>[p,hash(readFileSync(sourcePath(root,p)))]));
const sourceManifest=JSON.parse(readFileSync(join(root,paths.manifest),'utf8'));
for(const p of sourcePaths)if(sourceManifest.files.find(f=>f.path===p)?.sha256!==sourceHashes[p])throw new Error(`Source integrity check failed: ${p}`);
const transcript=textInput?loadTranscriptManifest(root,year,session):null;
if(transcript){verifyTranscripts(root,transcript.manifest,dataset.solver_groups,sourceHashes);protocol.transcript_manifest_hash=transcript.hash;}
let state=existsSync(statePath)?JSON.parse(readFileSync(statePath,'utf8')):{schema_version:2,prompt_version:textInput?3:2,run_id:`${runTag}-pre-exam-${selected.pi?'pi':agy?'antigravity':selected.provider==='openai'?'codex':'claude'}-${selected.id}`,academic_year:year,...(session==='main'?{}:{session}),phase:'pre_exam',started_at:new Date().toISOString(),protocol,dataset_hash:datasetHash,answers:{},errors:{},groups:{},iterations:[],usage:{},wall_time_seconds:0};
if(state.dataset_hash!==datasetHash)throw new Error('Resume refused: input changed. Preserve existing run and start a new run directory.');
// User-decided limit change for a subscription run (--user-limits <note> [--timeout-seconds N] [--cost-limit-usd N]).
// The earlier protocol is archived in protocol_history; later invocations reuse the recorded limits.
const flag=name=>{const i=process.argv.indexOf(name);return i>=0?process.argv[i+1]:null;};
const limitNote=flag('--user-limits');
if(limitNote!==null) {
 if(selected.pi)throw new Error('LIMITS_BLOCKED: user limit changes apply only to subscription runs');
 const next={group_timeout_seconds:Number(flag('--timeout-seconds')??state.user_limits?.group_timeout_seconds??protocol.group_timeout_seconds),cost_limit_usd:Number(flag('--cost-limit-usd')??state.user_limits?.cost_limit_usd??protocol.cost_limit_usd)};
 if(!limitNote.trim()||!Number.isSafeInteger(next.group_timeout_seconds)||next.group_timeout_seconds<60||next.group_timeout_seconds>3600||!Number.isFinite(next.cost_limit_usd)||next.cost_limit_usd<=0||next.cost_limit_usd>100)throw new Error('LIMITS_BLOCKED: note, timeout 60-3600 seconds and reference cost cap up to 100 USD are required');
 if(Object.values(state.groups).flatMap(g=>g.attempts||[]).some(a=>a.status==='running'))throw new Error('LIMITS_BLOCKED: finish the running attempts first');
 if(state.user_limits?.group_timeout_seconds!==next.group_timeout_seconds||state.user_limits?.cost_limit_usd!==next.cost_limit_usd) {
  const changedAt=new Date().toISOString();
  // Archive the limits that applied before the change; for a new run that is the default protocol.
  state.protocol_history=[...(state.protocol_history??[]),{cause:'user_limit_change',changed_at:changedAt,note:limitNote,protocol:{...state.protocol}}];
  state.user_limits={...next,note:limitNote,changed_at:changedAt};
 }
}
if(state.user_limits) {
 protocol.group_timeout_seconds=state.user_limits.group_timeout_seconds;protocol.cost_limit_usd=state.user_limits.cost_limit_usd;
 // Only the two limits may differ from the stored protocol; any other difference is still refused.
 if(!sameExceptLimits(state.protocol,protocol))throw new Error('Resume refused: protocol changed. Preserve existing run and start a new run directory.');
 if(limitNote!==null)state.protocol=protocol;
}
const batchSize=requestedBatchSize??state.protocol.batch_max_questions;
if(batchSize!==undefined&&batchSize!==null) {
 if(!selected.pi)throw new Error('RECOVERY_BLOCKED: split recovery requires an authorized Pi API run');
 if(!state.protocol.batch_max_questions) {
  const attempts=Object.values(state.groups).flatMap(g=>g.attempts);
  if(state.blocked_reason||!state.finished_at||attempts.some(a=>a.status==='running')||!attempts.some(a=>/PI_TURN_FAILED|PI_ABORTED/.test(a.error||'')))throw new Error('RECOVERY_BLOCKED: finish the original run before one controlled execution-error recovery');
 }
 protocol.batch_max_questions=batchSize;protocol.recovery_policy='one_split_recovery_pass';
 applySplitRecovery(state,protocol);
 allowedGroups=splitSolverGroups(allowedGroups,batchSize);
}else if(JSON.stringify(state.protocol)!==JSON.stringify(protocol))throw new Error('Resume refused: protocol changed. Preserve existing run and start a new run directory.');
const save=()=>{state.updated_at=new Date().toISOString();writeFileSync(statePath+'.tmp',JSON.stringify(state,null,2)+'\n');execFileSync('mv',[statePath+'.tmp',statePath]);};
const renderDir=join(root,`.runtime/${year}-pages`);mkdirSync(renderDir,{recursive:true});
const eventsDir=join(root,'.runtime/events');mkdirSync(eventsDir,{recursive:true});
function render(pdf,pages) {
 return renderPages({root,renderDir,pdf,pages,sourceHashes});
}

const prompt=buildSolverPrompt(year,state.prompt_version??1,session);
const schema={type:'object',properties:{answers:{type:'array',items:{type:'object',properties:{question_id:{type:'string'},decision:{type:'string',enum:['answered','abstained']},answer:{type:['integer','null']},explanation:{type:'string'},abstain_reason:{type:['string','null'],enum:[null,'uncertain','unreadable','budget_exhausted','unsupported_input']}},required:['question_id','decision','answer','explanation','abstain_reason'],additionalProperties:false}}},required:['answers'],additionalProperties:false};
verifyResume(state,protocol,datasetHash,hash(prompt),sourceHashes);
state.prompt_hash=hash(prompt);state.source_hashes=sourceHashes;save();
if(state.blocked_reason){delete state.blocked_reason;save();} // Each resumed request re-verifies authentication/quota before input.
const sdk=selected.provider==='openai'?new Codex({env:subscriptionEnvironment(),codexPathOverride:join(root,'benchmark/codex-isolated.sh'),config:{features:{shell_tool:false,unified_exec:false,apps:false,plugins:false,multi_agent:false,browser_use:false,computer_use:false,code_mode:false},web_search:'disabled'}}):null;
const invocationController=new AbortController();
const stopInvocation=()=>{state.blocked_reason='RUN_INTERRUPTED: interrupted by process signal; resume explicitly';invocationController.abort(new Error(state.blocked_reason));};
process.once('SIGINT',stopInvocation);process.once('SIGTERM',stopInvocation);
const pace=createPacer(selected.pi?.min_request_interval_ms);
async function solveGroup(group,iteration) {
 if(state.blocked_reason||invocationController.signal.aborted)return;
 const questions=dataset.questions.filter(q=>group.question_ids.includes(q.id)&&!state.answers[q.id]);
 if(!questions.length)return;
 if(estimateCost(state.usage,selected.pricing)>=protocol.cost_limit_usd)throw new Error('Estimated cost limit reached');
 if(selected.provider==='openai') {
  try{const proof=await codexSubscriptionStatus();state.billing={method:proof.method,api_key_used:false,purchased_credits_available:false,included_usage_verified:true,verified_at:proof.verified_at};save();}
  catch(error){state.blocked_reason=error.message;save();invocationController.abort(error);throw error;}
 }else if(agy) {
  try{const proof=assertAgySubscription();state.billing={method:'google_ai_ultra_subscription_agy',api_key_used:false,ai_credits_fallback:false,agy_version:proof.version,verified_at:new Date().toISOString()};save();}
  catch(error){state.blocked_reason=error.message;save();invocationController.abort(error);throw error;}
 }else if(selected.pi) {
  state.billing={method:'pi_api',api_key_used:true,subscription_only:false,user_authorized:true,api_model:selected.pi.model_id,api_endpoint:selected.pi.base_url,reference_cost_is_invoice:false};
  readPiSecret(selected.pi.secret_name);save();
 }else {
  try{assertFreshClaudeProof(JSON.parse(readFileSync(join(root,'.runtime/claude-subscription-only.json'),'utf8')),claudeAccountFingerprint());}
  catch(error){state.blocked_reason=error.message;save();invocationController.abort(error);throw error;}
  state.billing={method:'claude_subscription',api_key_used:false,extra_usage_disabled:true,verification:'live_UI_disabled_extra_usage_and_SDK_accountInfo'};
 }
 const text=textInput?groupTranscript(root,transcript.manifest,group,sourceHashes):null;
 const images=textInput?[]:render(group.pdf_path,group.pages);
 if(!textInput&&group.transcript_path){const info=execFileSync('pdfinfo',[sourcePath(root,group.transcript_path)],{encoding:'utf8'});const n=Number(info.match(/^Pages:\s+(\d+)/m)[1]);images.push(...render(group.transcript_path,Array.from({length:n},(_,i)=>i+1)));}
 const allowed=questions.map(({id,number,section,kind})=>({question_id:id,number,section,kind}));
 const input=[{type:'text',text:prompt+'\n요청 문항:\n'+JSON.stringify(allowed)+(text?'\n\n'+text.text:'')},...images.map(path=>({type:'local_image',path}))];
 const thread=sdk?.startThread({model:apiModel,modelReasoningEffort:protocol.effort,workingDirectory:mkdtempSync(join(tmpdir(),'ksat-solver-')),skipGitRepoCheck:true,sandboxMode:'read-only',approvalPolicy:'never',networkAccessEnabled:false,webSearchMode:'disabled'});
 const started=Date.now();const attempt={iteration,started_at:new Date().toISOString(),question_ids:questions.map(q=>q.id),...(selected.pi?{http_idle_timeout_ms:PI_HTTP_IDLE_TIMEOUT_MS}:{}),...(userRetry!==null?{user_retry:userRetry}:{}),...(text?{input_encoding:`UTF-8 Markdown transcript, format version ${TRANSCRIPT_FORMAT_VERSION}`,transcript_hashes:text.hashes}:{image_encoding:'lossless WebP, original 200 DPI pixels',image_hashes:images.map(p=>hash(readFileSync(p)))}),usage:{},time_seconds:0,thread_id:null,status:'running'};
 const logPath=join(eventsDir,`${selected.id}-${group.id}-${iteration}-${Date.now()}.jsonl`);
 state.groups[group.id]??={attempts:[]};
 if(group.original_id)state.groups[group.id].original_group_id=group.original_id;state.groups[group.id].attempts.push(attempt);save();
 console.log(`[iteration ${iteration}] ${group.id}: ${questions.length} questions, ${text?`${text.hashes.length} transcript pages`:`${images.length} images`}`);
 let final='';let modelStart=null,modelEnd=null;
 try {
  await pace(); // provider per-second request limit; waiting is not counted against the group timeout
  const signal=AbortSignal.any([AbortSignal.timeout(protocol.group_timeout_seconds*1000),invocationController.signal]);
  const events=thread?(await thread.runStreamed(input,{outputSchema:schema,signal})).events:agy?agyEvents({model:selected,prompt:input[0].text,images,schema,signal,timeoutMs:protocol.group_timeout_seconds*1000}):selected.pi?piEvents({model:selected,prompt:input[0].text,images,schema,signal,timeoutMs:protocol.group_timeout_seconds*1000,apiKey:readPiSecret(selected.pi.secret_name)}):claudeEvents({model:apiModel,effort:protocol.effort,prompt:input[0].text,images,schema,signal,timeoutMs:protocol.group_timeout_seconds*1000});
  for await(const event of events) {
   appendFileSync(logPath,JSON.stringify(event)+'\n');
   modelStart??=Date.now();if(event.type==='turn.completed'||(event.type==='item.completed'&&event.item?.type==='agent_message'))modelEnd=Date.now();
   if(event.type==='thread.started'){attempt.thread_id=event.thread_id;save();}
   if(event.type==='turn.completed'){attempt.usage=addUsage(attempt.usage,event.usage);state.usage=addUsage(state.usage,event.usage);if(Number.isFinite(event.estimated_cost_usd))attempt.estimated_cost_usd=event.estimated_cost_usd;save();}
   if(event.type==='item.completed'&&event.item.type==='agent_message')final=event.item.text;
   if(event.type==='item.started'&&['command_execution','mcp_tool_call','web_search','file_change'].includes(event.item.type))throw new Error('Tool execution violates locked protocol');
   const fatal=fatalStreamError(event);if(fatal)throw new Error(fatal);
  }
  const answers=validateAnswers(JSON.parse(final).answers,questions);
  state.answers=mergeSubmitted(state.answers,answers);
  for(const id of Object.keys(answers))delete state.errors[id];
  attempt.response=final;attempt.status='completed';
  for(const q of questions)if(!answers[q.id])state.errors[q.id]={status:'error',message:'Missing answer in structured response'};
  console.log(`${group.id}: submitted ${Object.keys(answers).length}, abstained ${Object.values(answers).filter(a=>a.decision==='abstained').length}`);
 } catch(error) {
  attempt.status='error';attempt.error=String(error.message);
  if(!(attempt.usage?.input_tokens>0||attempt.usage?.output_tokens>0)){
   // Failed request without reported usage: the provider may still bill input and reasoning tokens.
   attempt.api_usage_unknown=true;
   const same=(state.groups[group.id].attempts||[]).filter(a=>a!==attempt&&a.usage?.input_tokens>0&&JSON.stringify(a.question_ids)===JSON.stringify(attempt.question_ids));
   if(same.length)attempt.estimated_input_tokens=Math.max(...same.map(a=>a.usage.input_tokens));
  }
  for(const q of questions)state.errors[q.id]={status:'error',message:attempt.error};
  if(repeatedInspectionBlock(state.groups[group.id].attempts)) {
   const scope=inspectionScope(attempt.error)||'unspecified';
   state.groups[group.id].retry_stopped={reason:'provider_content_inspection',scope,recorded_at:new Date().toISOString()};
   for(const q of questions)state.errors[q.id].detail=`제공자 ${scope==='output'?'출력':scope==='input'?'입력':'콘텐츠'} 검사 차단 반복으로 재시도 종료. 모델 기권과 구분한 실행 오류입니다.`;
  }
  console.log(`${group.id}: execution error: ${attempt.error.slice(0,200)}`);
  // agy cannot turn its tools off, so a tool call only invalidates that attempt (retried); elsewhere it stops the run.
  if(agy&&/^TOOL_BLOCKED/.test(attempt.error))attempt.invalidated_reason='agy_tool_call';
  else if(/^(SUBSCRIPTION_BLOCKED|PI_BLOCKED|AGY_BLOCKED|MODEL_MISMATCH|TOOL_BLOCKED)/.test(attempt.error)){state.blocked_reason=attempt.error;invocationController.abort(error);}
 } finally {attempt.time_seconds=(Date.now()-started)/1000;if(modelStart!==null&&modelEnd!==null)attempt.model_time_seconds=(modelEnd-modelStart)/1000;attempt.finished_at=new Date().toISOString();save();}
}
const userRetry=userRetryNote!==null?openUserRetry(state,requestedGroup,{note:userRetryNote,batchSize:retryPerQuestion?1:undefined}):null;if(userRetry!==null)save();
// Per-question retry: each unsubmitted question of the group becomes its own request (ids never reuse earlier split ids).
if(retryPerQuestion)allowedGroups=dataset.solver_groups.filter(g=>g.id===requestedGroup).flatMap(g=>g.question_ids.filter(id=>!state.answers[id]).map(id=>({...g,id:`${g.id}--retry${userRetry}-${id.split('-').pop()}`,original_id:g.id,question_ids:[id]})));
const invocationStart=Date.now(),baseWall=state.wall_time_seconds;
const heartbeat=setInterval(()=>{state.wall_time_seconds=elapsedWall(baseWall,invocationStart,Date.now());save();},10000);
try {
 for(let i=1;i<=(once?1:protocol.max_iterations);i++) {
  if(state.blocked_reason)break;
  const pending=allowedGroups.filter(g=>g.question_ids.some(id=>!state.answers[id])&&attemptsRemaining(state.groups[g.id]?.attempts,protocol.max_iterations,userRetry)>0&&!repeatedInspectionBlock(state.groups[g.id]?.attempts)&&(!g.original_id||!repeatedInspectionBlock(state.groups[g.original_id]?.attempts)));
  if(!pending.length)break;
  state.iterations.push({iteration:i,started_at:new Date().toISOString(),pending_groups:pending.map(g=>g.id)});save();
  await runBatches(pending,protocol.concurrency,invocationController,()=>Boolean(state.blocked_reason),g=>solveGroup(g,i));
 }
} finally {
 process.removeListener('SIGINT',stopInvocation);process.removeListener('SIGTERM',stopInvocation);
 clearInterval(heartbeat);state.wall_time_seconds=elapsedWall(baseWall,invocationStart,Date.now());
 state.completed=dataset.questions.every(q=>state.answers[q.id]);state.finished_at=new Date().toISOString();save();
 console.log(`RALPH ${state.completed?'COMPLETE':'INCOMPLETE'} ${selected.id}: ${Object.keys(state.answers).length}/${dataset.questions.length}, API-equivalent $${estimateCost(state.usage,selected.pricing).toFixed(4)}`);
}
if(!state.completed&&!allowedGroups.every(g=>g.question_ids.every(id=>state.answers[id])))process.exitCode=1;
