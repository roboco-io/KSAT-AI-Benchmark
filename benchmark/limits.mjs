// A user-decided limit change (run.mjs --user-limits) may alter only these two protocol fields.
const strip=p=>JSON.stringify({...p,group_timeout_seconds:null,cost_limit_usd:null});
export function sameExceptLimits(stored,next) {return Boolean(stored&&next)&&strip(stored)===strip(next);}
