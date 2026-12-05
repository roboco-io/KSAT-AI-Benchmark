#!/usr/bin/env node
/**
 * Isolated reasoning-budget experiment runner (2027 KSAT period 4, 6 subjects, 120 questions).
 * Design: research/reasoning-budget/PLAN.md.
 *
 * Writes ONLY under research/reasoning-budget/runs/. Never touches results/, web/ or benchmark runs.
 * Reuses the benchmark Pi adapter, literal-secret reader, transcript loader and answer validation.
 * Every request is recorded once as success or failure; a failed request is not retried, except a
 * provider rejection that used no tokens within a few seconds (see PLAN.md section 6).
 */
import {readFileSync,appendFileSync,mkdirSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {validateAnswers,addUsage,estimateCost,fatalStreamError} from '../../benchmark/core.mjs';
import {modelById} from '../../benchmark/models.mjs';
import {modelForYear,yearPaths} from '../../benchmark/academic-years.mjs';
import {piEvents} from '../../benchmark/pi-adapter.mjs';
import {readPiSecret} from '../../benchmark/pi-env.mjs';
import {sourcePath} from '../../benchmark/source-path.mjs';
import {buildSolverPrompt} from '../../benchmark/solver-prompt.mjs';
import {loadTranscriptManifest,groupTranscript,verifyTranscripts} from '../../benchmark/transcript.mjs';

const STUDY=resolve(import.meta.dirname),ROOT=resolve(STUDY,'../..'),RUNS=join(STUDY,'runs');
const LEDGER=join(RUNS,'attempts.jsonl');
const YEAR=2027,SESSION='period4',BASE_MODEL='solar-mini-4-5';
const SUBJECTS=['korean_history','ethics_thought','physics1','chemistry1','life_science2','earth_science1'];
const EFFORTS=['high','max'],BATCHES=[20,4,1];
const PROBE={subjects:['physics1','life_science2'],max_tokens:[49152,98304]};
const COST_CAP_USD=15,TIMEOUT_MS=900000,INSTANT_FAIL_SECONDS=10,PAUSE_MS=300000,MAX_REQUEUES=5;
const arg=(name,fallback)=>{const i=process.argv.indexOf(name);return i>=0?process.argv[i+1]:fallback;};
const REPS=Number(arg('--reps',3)),CONCURRENCY=Number(arg('--concurrency',6)),DRY=process.argv.includes('--dry-run');
const hash=value=>createHash('sha256').update(value).digest('hex');

const authorization=JSON.parse(readFileSync(join(ROOT,'.runtime/pi-api-authorization.json'),'utf8'));
if(!authorization.allowed_models?.includes(BASE_MODEL)||!authorization.amendments?.some(a=>a.study==='reasoning-budget'))throw new Error('PI_BLOCKED: the reasoning-budget study has not been authorized for API billing');

const base=modelForYear(modelById(BASE_MODEL),YEAR,SESSION);
if(base.input!=='text'||!base.pi)throw new Error('This study needs the text-transcript Pi route');
const paths=yearPaths(YEAR,SESSION);
const dataset=JSON.parse(readFileSync(join(ROOT,paths.dataset),'utf8'));
const sourcePaths=[...new Set(dataset.solver_groups.flatMap(g=>[g.pdf_path,g.transcript_path].filter(Boolean)))].sort();
const sourceHashes=Object.fromEntries(sourcePaths.map(p=>[p,hash(readFileSync(sourcePath(ROOT,p)))]));
const transcript=loadTranscriptManifest(ROOT,YEAR,SESSION);
verifyTranscripts(ROOT,transcript.manifest,dataset.solver_groups,sourceHashes);
const prompt=buildSolverPrompt(YEAR,3,SESSION);
const schema={type:'object',properties:{answers:{type:'array',items:{type:'object',properties:{question_id:{type:'string'},decision:{type:'string',enum:['answered','abstained']},answer:{type:['integer','null']},explanation:{type:'string'},abstain_reason:{type:['string','null'],enum:[null,'uncertain','unreadable','budget_exhausted','unsupported_input']}},required:['question_id','decision','answer','explanation','abstain_reason'],additionalProperties:false}}},required:['answers'],additionalProperties:false};

function modelFor(effort,maxTokens) {
 const pi={...base.pi,...(effort==='max'?{thinking_level_map:{high:'max'},effort_semantics:'max'}:{}),...(maxTokens?{max_tokens:maxTokens}:{})};
 return {...base,pi};
}
function tasks() {
 const list=[];
 for(const subject of SUBJECTS) {
  const group=dataset.solver_groups.find(g=>g.id===`2027-p4-${subject}`);
  if(!group||group.question_ids.length!==20)throw new Error(`Unexpected solver group: ${subject}`);
  for(const effort of EFFORTS)for(const batch of BATCHES)for(let rep=1;rep<=REPS;rep++)for(let i=0;i<20;i+=batch)
   list.push({key:`${effort}|b${batch}|r${rep}|${subject}|${i/batch+1}`,study:'main',effort,batch,rep,subject,max_tokens:base.pi.max_tokens,group,question_ids:group.question_ids.slice(i,i+batch)});
 }
 for(const subject of PROBE.subjects)for(const maxTokens of PROBE.max_tokens) {
  const group=dataset.solver_groups.find(g=>g.id===`2027-p4-${subject}`);
  list.push({key:`probe|high|b20|mt${maxTokens}|${subject}`,study:'probe',effort:'high',batch:20,rep:1,subject,max_tokens:maxTokens,group,question_ids:group.question_ids});
 }
 return list;
}
// Deterministic shuffle so conditions are interleaved in time (time-of-day effects do not line up with conditions).
function shuffled(list) {
 return list.map(t=>({t,k:hash('reasoning-budget-v1|'+t.key)})).sort((a,b)=>a.k<b.k?-1:1).map(x=>x.t);
}

mkdirSync(RUNS,{recursive:true});
const done=new Set(existsSync(LEDGER)?readFileSync(LEDGER,'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l)).filter(r=>r.final).map(r=>r.key):[]);
let spent=existsSync(LEDGER)?readFileSync(LEDGER,'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l)).reduce((u,r)=>addUsage(u,r.usage??{}),{}):{};
const queue=shuffled(tasks()).filter(t=>!done.has(t.key));
console.log(`tasks total ${tasks().length}, already recorded ${done.size}, to run ${queue.length}, concurrency ${CONCURRENCY}`);
if(DRY){const by={};for(const t of tasks()){const k=`${t.study} ${t.effort} b${t.batch}`;by[k]=(by[k]||0)+1;}console.log(by);process.exit(0);}

const apiKey=readPiSecret(base.pi.secret_name);
let consecutiveInstant=0,pausedUntil=0,stop=null;
const requeues=new Map();

async function solve(task) {
 const questions=dataset.questions.filter(q=>task.question_ids.includes(q.id));
 const text=groupTranscript(ROOT,transcript.manifest,task.group,sourceHashes);
 const allowed=questions.map(({id,number,section,kind})=>({question_id:id,number,section,kind}));
 const input=prompt+'\n요청 문항:\n'+JSON.stringify(allowed)+'\n\n'+text.text;
 const record={key:task.key,study:task.study,effort:task.effort,batch:task.batch,rep:task.rep,subject:task.subject,max_tokens:task.max_tokens,question_ids:task.question_ids,api_model:base.pi.model_id,started_at:new Date().toISOString(),usage:{},status:'error',final:true};
 const started=Date.now();let final='';
 try {
  const events=piEvents({model:modelFor(task.effort,task.max_tokens===base.pi.max_tokens?null:task.max_tokens),prompt:input,images:[],schema,signal:AbortSignal.timeout(TIMEOUT_MS),timeoutMs:TIMEOUT_MS,apiKey});
  for await(const event of events) {
   if(event.type==='turn.completed')record.usage=addUsage(record.usage,event.usage);
   if(event.type==='item.completed'&&event.item.type==='agent_message')final=event.item.text;
   const fatal=fatalStreamError(event);if(fatal)throw new Error(fatal);
  }
  const answers=validateAnswers(JSON.parse(final).answers,questions);
  record.answers=Object.fromEntries(Object.entries(answers).map(([id,a])=>[id,{decision:a.decision,answer:a.answer,abstain_reason:a.abstain_reason,explanation:a.explanation}]));
  record.status='completed';
 } catch(error) {record.error=String(error.message).slice(0,300);}
 record.time_seconds=(Date.now()-started)/1000;
 const noTokens=!(record.usage.input_tokens>0||record.usage.output_tokens>0);
 // A rejection with no tokens within seconds is a provider-side refusal, not an outcome of the condition: ask again later.
 if(record.status==='error'&&noTokens&&record.time_seconds<INSTANT_FAIL_SECONDS) {
  const n=(requeues.get(task.key)??0)+1;requeues.set(task.key,n);
  record.final=n>MAX_REQUEUES;record.instant_rejection=true;
  if(++consecutiveInstant>=3){pausedUntil=Date.now()+PAUSE_MS;consecutiveInstant=0;console.log(`3 instant rejections in a row: pausing ${PAUSE_MS/1000}s`);}
  if(!record.final)queue.push(task);
 } else consecutiveInstant=0;
 spent=addUsage(spent,record.usage);
 appendFileSync(LEDGER,JSON.stringify(record)+'\n');
 console.log(`${record.status==='completed'?'ok ':'ERR'} ${task.key} ${Math.round(record.time_seconds)}s reasoning=${record.usage.reasoning_output_tokens??'-'} out=${record.usage.output_tokens??'-'}${record.error?' '+record.error.slice(0,70):''}`);
 if(estimateCost(spent,base.pricing)>=COST_CAP_USD)stop='cost cap reached';
}

async function worker() {
 for(;;) {
  if(stop)return;
  const wait=pausedUntil-Date.now();if(wait>0)await new Promise(r=>setTimeout(r,wait));
  const task=queue.shift();if(!task)return;
  await solve(task);
 }
}
await Promise.all(Array.from({length:CONCURRENCY},worker));
console.log(`${stop?'STOPPED: '+stop:'DONE'}; estimated cost so far US$${estimateCost(spent,base.pricing).toFixed(4)} (list price, response usage)`);
