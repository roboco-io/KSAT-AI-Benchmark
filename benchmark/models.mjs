import {join} from 'node:path';
import {loadProfiles} from './profiles.mjs';
const pricing=(input,cached,output)=>({input_per_million:input,cached_input_per_million:cached,cache_write_per_million:input*1.25,output_per_million:output,currency:'USD',as_of:'2026-10-12',basis:'API-equivalent estimate only; subscription actual billing differs'});
export const MODELS=[
 {id:'gpt-6.1-sol',label:'GPT-6.1 Sol',provider:'openai',directory:'results/codex-2026',pricing:pricing(2,0.1,10)},
 {id:'gpt-6-astra',label:'GPT-6 Astra',provider:'openai',directory:'results/codex-2026-gpt-6-astra',pricing:pricing(10,1,50)},
 {id:'gpt-6-luna',label:'GPT-6 Luna',provider:'openai',directory:'results/codex-2026-gpt-6-luna',pricing:pricing(0.1,0.01,0.5)},
 {id:'claude-sonnet-5-5',label:'Claude Sonnet 5.5',provider:'anthropic',directory:'results/claude-2026-sonnet-5-5',pricing:pricing(2,0.1,10)},
 {id:'claude-opus-5-5',label:'Claude Opus 5.5',provider:'anthropic',directory:'results/claude-2026-opus-5-5',pricing:pricing(4,0.2,20)},
 {id:'claude-haiku-5-5',label:'Claude Haiku 5.5',provider:'anthropic',directory:'results/claude-2026-haiku-5-5',pricing:{...pricing(0.1,0.01,0.5),basis:'Base tier through100K prompt; SDK total_cost_usd takes precedence for tier/cache TTL differences'}},
 {id:'claude-fable-5-1',label:'Claude Fable 5.1',provider:'anthropic',directory:'results/claude-2026-fable-5-1',pricing:pricing(10,0.25,50)},
 {id:'gpt-6.2-sol',label:'GPT-6.2 Sol',provider:'openai',directory:'results/codex-2026-gpt-6-2-sol',pricing:{...pricing(2,0.1,10),as_of:'2026-11-19'}},
 {id:'gpt-6.2-astra',label:'GPT-6.2 Astra',provider:'openai',directory:'results/codex-2026-gpt-6-2-astra',pricing:{...pricing(8,0.4,40),as_of:'2026-11-19'}},
 {id:'gpt-6.1-terra',label:'GPT-6.1 Terra',provider:'openai',directory:'results/codex-2026-gpt-6-1-terra',pricing:{...pricing(1,0.05,5),as_of:'2026-11-19'}},
 {id:'claude-fable-5-2',label:'Claude Fable 5.2',provider:'anthropic',directory:'results/claude-2026-fable-5-2',pricing:{...pricing(8,0.2,40),as_of:'2026-11-19'}},
 {id:'deepseek-v4.1-flash',label:'DeepSeek V4.1 Flash',provider:'deepseek',directory:'results/pi-2026-deepseek-v4-1-flash',pricing:{...pricing(0.3,0.006,1.2),cache_write_per_million:0,basis:'Peak API reference rates; off-peak rates are 50%; not an invoice',source:'https://api-docs.deepseek.com/quick_start/pricing/'},pi:{provider:'ksat-pi',model_id:'deepseek-flash',base_url:'https://api.deepseek.com',secret_name:'DEEPSEEK_API_KEY',context_window:1000000,max_tokens:65536,compat:{thinkingFormat:'deepseek',supportsReasoningEffort:true,supportsDeveloperRole:false,supportsStore:false,maxTokensField:'max_tokens'}}},
 {id:'glm-5.3-flash',label:'GLM 5.3 Flash',provider:'zai',directory:'results/pi-2026-glm-5-3-flash',pricing:{...pricing(0.15,0.03,0.5),cache_write_per_million:0,basis:'Z.ai general API reference rates; not Coding Plan or invoice',source:'https://docs.z.ai/guides/overview/pricing'},/* Z.ai support 2026-11-21: ~60 tok/s is the designed Flash speed and one request may run up to 1 hour, so GLM gets a 3600 s group timeout. */pi:{provider:'ksat-pi',model_id:'glm-5.3-flash',base_url:'https://api.z.ai/api/paas/v4',secret_name:'GLM_API_KEY',context_window:1000000,max_tokens:65536,group_timeout_seconds:3600,compat:{thinkingFormat:'zai',supportsReasoningEffort:true,supportsDeveloperRole:false,supportsStore:false,maxTokensField:'max_tokens'}}},
 {id:'qwen3.8-27b',label:'Qwen3.8-27B',provider:'qwen',directory:'results/pi-2026-qwen3-8-27b',pricing:{...pricing(0.5,0.1,3),cache_write_per_million:0.625,basis:'Singapore international API reference rates; implicit cached input; not an invoice',source:'https://www.alibabacloud.com/help/en/model-studio/qwen3-8-27b'},pi:{provider:'ksat-pi',model_id:'qwen3.8-27b',base_url:'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',secret_name:'QWEN_API_KEY',context_window:1000000,max_tokens:65536,compat:{thinkingFormat:'qwen',supportsReasoningEffort:false,supportsDeveloperRole:false,supportsStore:false,maxTokensField:'max_tokens'},effort_semantics:'thinking enabled; no numeric high-effort setting'}},
 {id:'kimi-k3',label:'Kimi K3',provider:'moonshot',directory:'results/pi-2026-kimi-k3',pricing:{...pricing(3,0.3,15),cache_write_per_million:3,basis:'Global API reference rates; automatic 5m cache write $3/M; not an invoice',source:'https://platform.kimi.ai/docs/guide/context-caching'},pi:{provider:'ksat-pi',model_id:'kimi-k3',base_url:'https://api.moonshot.ai/v1',secret_name:'KIMI_API_KEY',context_window:1048576,max_tokens:65536,compat:{thinkingFormat:'openai',supportsReasoningEffort:true,supportsDeveloperRole:false,supportsStore:false,maxTokensField:'max_tokens'}}},
];
for(const model of MODELS.filter(m=>m.provider==='anthropic'))model.pricing.basis+='; cache write is 5m base; SDK estimate takes precedence for tier/TTL';
// Effort variants: the same API model run at another reasoning effort. Results are stored under the variant ID;
// base_model is the ID sent to the provider and the model the variant is compared with.
export const EFFORT_VARIANTS=[['gpt-6.1-terra','max'],['gpt-6.2-sol','max'],['gpt-6.2-astra','max'],['gpt-6-luna','max'],['claude-haiku-5-5','max'],['claude-sonnet-5-5','max'],['claude-opus-5-5','max'],['claude-fable-5-2','max']];
for(const [base,effort] of EFFORT_VARIANTS) {
 const model=MODELS.find(m=>m.id===base);
 MODELS.push({...model,id:base+'-'+effort,label:model.label+' ('+effort+')',directory:model.directory+'-'+effort+'-effort',base_model:base,effort});
}
for(const model of loadProfiles(join(import.meta.dirname,'profiles'))) {
 if(MODELS.some(existing=>existing.id===model.id||existing.directory===model.directory))throw new Error('MODEL_PROFILE_INVALID: existing model or result directory cannot be replaced');
 MODELS.push(model);
}
export function modelById(id) {const model=MODELS.find(m=>m.id===id);if(!model)throw new Error(`Unsupported exact model: ${id}`);return model;}
