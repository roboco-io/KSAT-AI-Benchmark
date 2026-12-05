#!/usr/bin/env node
// Analysis for research/reasoning-budget (see PLAN.md). Reads runs/attempts.jsonl, writes outputs/analysis.json.
// A failed request scores 0 for every question in it ("as run"); "answered" accuracy excludes failed requests.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
const STUDY=resolve(import.meta.dirname),ROOT=resolve(STUDY,'../..');
const rows=readFileSync(join(STUDY,'runs/attempts.jsonl'),'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l)).filter(r=>r.final);
const dataset=JSON.parse(readFileSync(join(ROOT,'exams/datasets/2027-ksat-period4.json'),'utf8'));
const answerKey=new Map(dataset.questions.map(q=>[q.id,q.correct_answer]));
const HIGH_CAP=32768,OUTPUT_CAP=65536;
const SUBJECTS=['korean_history','ethics_thought','physics1','chemistry1','life_science2','earth_science1'];
const EFFORTS=['high','max'],BATCHES=[20,4,1],REPS=[1,2,3];
const reasoning=r=>r.usage?.reasoning_output_tokens??0;
// "capped": high stopped reasoning at its 32,768 ceiling; max ran into the 65,536 output limit.
const capped=r=>r.effort==='high'?reasoning(r)>=HIGH_CAP-8:(r.usage?.output_tokens??0)>=OUTPUT_CAP-8||/output token limit/.test(r.error??'');
const main=rows.filter(r=>r.study==='main');

// One record per (effort, batch, rep, question).
const items=[];
for(const r of main)for(const id of r.question_ids) {
 const a=r.status==='completed'?r.answers[id]:null;
 items.push({effort:r.effort,batch:r.batch,rep:r.rep,subject:r.subject,id,request_ok:r.status==='completed',capped:capped(r),
  correct:a?.decision==='answered'&&a.answer===answerKey.get(id)?1:0,abstained:a?.decision==='abstained'?1:0,
  reasoning_per_question:reasoning(r)/r.question_ids.length});
}
const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
const round=(x,n=1)=>x===null?null:Number(x.toFixed(n));
const pct=a=>round(mean(a)*100);
const cellOf=(effort,batch,subject)=>items.filter(i=>i.effort===effort&&i.batch===batch&&(!subject||i.subject===subject));
const requestsOf=(effort,batch,subject)=>main.filter(r=>r.effort===effort&&r.batch===batch&&(!subject||r.subject===subject));

function cellSummary(effort,batch,subject) {
 const it=cellOf(effort,batch,subject),rq=requestsOf(effort,batch,subject);
 const perRep=REPS.map(rep=>it.filter(i=>i.rep===rep).reduce((s,i)=>s+i.correct,0));
 return {effort,batch,...(subject?{subject}:{}),requests:rq.length,failed_requests:rq.filter(r=>r.status!=='completed').length,capped_requests:rq.filter(capped).length,
  questions_per_rep:it.length/REPS.length,correct_per_rep:perRep,accuracy_as_run:pct(it.map(i=>i.correct)),accuracy_answered:pct(it.filter(i=>i.request_ok).map(i=>i.correct)),
  abstained:it.reduce((s,i)=>s+i.abstained,0),reasoning_tokens_per_question:Math.round(mean(rq.map(reasoning))*rq.length/it.length),
  reasoning_tokens_per_request_median:rq.map(reasoning).sort((a,b)=>a-b)[Math.floor(rq.length/2)],reasoning_tokens_per_request_max:Math.max(...rq.map(reasoning))};
}

// Paired difference over the 120 questions (each question's mean correctness over 3 repeats), with a bootstrap over questions.
function seeded(seed){let s=seed;return()=>{s=(s*1664525+1013904223)%4294967296;return s/4294967296;};}
function paired(a,b,filter=()=>true) {
 const ids=[...new Set(items.filter(filter).map(i=>i.id))];
 const score=(sel,id)=>mean(items.filter(i=>i.id===id&&i.effort===sel.effort&&i.batch===sel.batch).map(i=>i.correct));
 const diffs=ids.map(id=>score(b,id)-score(a,id));
 const rand=seeded(20261205),boot=[];
 for(let n=0;n<4000;n++){let s=0;for(let k=0;k<diffs.length;k++)s+=diffs[Math.floor(rand()*diffs.length)];boot.push(s/diffs.length);}
 boot.sort((x,y)=>x-y);
 return {from:`${a.effort} b${a.batch}`,to:`${b.effort} b${b.batch}`,questions:ids.length,difference_points:round(mean(diffs)*100),ci95:[round(boot[100]*100),round(boot[3899]*100)],
  improved:diffs.filter(d=>d>0).length,worsened:diffs.filter(d=>d<0).length};
}
const sel=(effort,batch)=>({effort,batch});
const science=i=>['physics1','chemistry1','life_science2','earth_science1'].includes(i.subject);

// Capped vs uncapped requests inside the same cell: does accuracy track the cap rather than the nominal setting?
function byCap(effort,batch) {
 const rq=requestsOf(effort,batch).filter(r=>r.status==='completed');
 const acc=list=>{const q=list.flatMap(r=>r.question_ids.map(id=>r.answers[id]?.answer===answerKey.get(id)?1:0));return {requests:list.length,questions:q.length,accuracy:q.length?pct(q):null};};
 return {effort,batch,capped:acc(rq.filter(capped)),uncapped:acc(rq.filter(r=>!capped(r)))};
}

// Accuracy by reasoning tokens available per question, pooled over all cells (completed requests only).
const bins=[[0,1000],[1000,2000],[2000,4000],[4000,8000],[8000,16000],[16000,70000]];
const doseResponse=bins.map(([lo,hi])=>{const it=items.filter(i=>i.request_ok&&i.reasoning_per_question>=lo&&i.reasoning_per_question<hi);
 const part=effort=>{const x=it.filter(i=>i.effort===effort);return {questions:x.length,accuracy:x.length?pct(x.map(i=>i.correct)):null};};
 return {reasoning_tokens_per_question:`${lo}-${hi}`,questions:it.length,accuracy:it.length?pct(it.map(i=>i.correct)):null,high:part('high'),max:part('max')};});

// Rival hypothesis (context interference): max b4 vs max b1 restricted to questions whose b4 request was not capped in that repeat.
const b4ok=new Set(items.filter(i=>i.effort==='max'&&i.batch===4&&i.request_ok&&!i.capped).map(i=>`${i.rep}|${i.id}`));
const pair=items.filter(i=>i.effort==='max'&&i.batch===1&&b4ok.has(`${i.rep}|${i.id}`)&&i.request_ok&&!i.capped);
const pairKeys=new Set(pair.map(i=>`${i.rep}|${i.id}`));
const interference={comparison:'max b4 vs max b1, same repeat and question, both requests completed below the output limit',pairs:pair.length,
 accuracy_b4:pct(items.filter(i=>i.effort==='max'&&i.batch===4&&pairKeys.has(`${i.rep}|${i.id}`)).map(i=>i.correct)),accuracy_b1:pct(pair.map(i=>i.correct))};

const probe=rows.filter(r=>r.study==='probe').map(r=>({subject:r.subject,max_tokens:r.max_tokens,status:r.status,error:r.error??null,reasoning_tokens:reasoning(r),output_tokens:r.usage?.output_tokens??null}));
const usage=rows.reduce((u,r)=>({input_tokens:u.input_tokens+(r.usage?.input_tokens??0),output_tokens:u.output_tokens+(r.usage?.output_tokens??0)}),{input_tokens:0,output_tokens:0});
const failures={};for(const r of main.filter(r=>r.status!=='completed')){const kind=/output token limit/.test(r.error)?'output token limit':/JSON answer array/.test(r.error)?'no complete JSON answer':/USAGE_INVALID/.test(r.error)?'usage record invalid':'invalid answer item';const k=`${r.effort} b${r.batch}`;(failures[k]??={})[kind]=(failures[k][kind]??0)+1;}

const analysis={generated_at:new Date().toISOString(),model:'solar-mini-4-5-261203',requests:rows.length,window:{first:rows.map(r=>r.started_at).sort()[0],last:rows.map(r=>r.started_at).sort().at(-1)},
 usage,estimated_cost_usd_list_price:round((usage.input_tokens*0.1+usage.output_tokens*0.4)/1e6,4),
 cells:EFFORTS.flatMap(e=>BATCHES.map(b=>cellSummary(e,b))),
 cells_by_subject:SUBJECTS.flatMap(s=>EFFORTS.flatMap(e=>BATCHES.map(b=>cellSummary(e,b,s)))),
 failures,probe,
 paired:{
  batch_effect_high:[paired(sel('high',20),sel('high',4)),paired(sel('high',4),sel('high',1)),paired(sel('high',20),sel('high',1))],
  batch_effect_max:[paired(sel('max',20),sel('max',4)),paired(sel('max',4),sel('max',1)),paired(sel('max',20),sel('max',1))],
  effort_effect:BATCHES.map(b=>paired(sel('high',b),sel('max',b))),
  effort_effect_b1_science:paired(sel('high',1),sel('max',1),science),
  effort_effect_b1_non_science:paired(sel('high',1),sel('max',1),i=>!science(i)),
  batch_effect_high_korean_history:paired(sel('high',20),sel('high',1),i=>i.subject==='korean_history'),
 },
 capped_vs_uncapped:EFFORTS.flatMap(e=>BATCHES.map(b=>byCap(e,b))),dose_response:doseResponse,interference};
mkdirSync(join(STUDY,'outputs'),{recursive:true});
writeFileSync(join(STUDY,'outputs/analysis.json'),JSON.stringify(analysis,null,1)+'\n');
const {cells_by_subject,...brief}=analysis;
console.log(JSON.stringify(brief,null,1));
console.log('by subject: accuracy_as_run / capped_requests / failed_requests');
for(const s of SUBJECTS)console.log(s.padEnd(15),cells_by_subject.filter(c=>c.subject===s).map(c=>`${c.effort} b${c.batch}: ${c.accuracy_as_run} (${c.capped_requests}c,${c.failed_requests}f)`).join(' | '));
