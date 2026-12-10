// 같은 모델을 다른 추론 강도(effort)로 푼 결과를 묶어, 기준 실행 대비 점수 변화를 계산한다.
// 기준은 묶음의 원래 모델(`baseModel` 이 가리키는 id)이고, 변형은 `baseModel` 을 가진 모델이다.
export const EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh', 'max'];

const rank = (effort) => {
  const i = EFFORT_ORDER.indexOf(effort ?? '');
  return i < 0 ? EFFORT_ORDER.length : i;
};

// 1-3교시, 4교시, 전체의 점수와 만점. 4교시가 없는 모델은 총점이 1-3교시만의 값이므로 전체를 비워 둔다.
function scopes(m) {
  // 1-3교시 풀이가 끝나지 않은 실행의 점수는 일부 문항만 채점된 값이므로 1-3교시와 전체를 비교하지 않는다.
  const main = m.incomplete ? null
    : m.main ? {score: m.main.score, max: m.main.max}
    : m.score !== null ? {score: m.score, max: m.maxScore} : null;
  const period4 = m.period4 ? {score: m.period4.score, max: m.period4.max} : null;
  const total = m.main && !m.incomplete ? {score: m.score, max: m.maxScore} : null;
  return {main, period4, total};
}

const delta = (a, b) => (a && b && a.max === b.max ? b.score - a.score : null);
const ratio = (a, b) => (a && b && a > 0 ? b / a : null);

// 두 실행이 같은 범위를 끝까지 풀었을 때만 시간·토큰을 비교한다.
const comparable = (a, b) => !a.incomplete && !b.incomplete && !!a.main === !!b.main && !a.period4Pending && !b.period4Pending;

export function effortFamilies(models) {
  const byId = new Map(models.map((m) => [m.id, m]));
  const families = new Map();
  for (const m of models) {
    if (!m.baseModel) continue;
    const base = byId.get(m.baseModel);
    if (!base) continue;
    const s = scopes(m);
    if (!s.main && !s.period4) continue;
    if (!families.has(base.id)) families.set(base.id, {base: base.id, baseEffort: base.effort ?? null, baseScopes: scopes(base), variants: []});
    const b = scopes(base);
    families.get(base.id).variants.push({
      id: m.id, effort: m.effort ?? null, scopes: s,
      delta: {main: delta(b.main, s.main), period4: delta(b.period4, s.period4), total: delta(b.total, s.total)},
      // 비용·시간·토큰은 두 실행이 같은 범위를 풀었을 때만 비교한다.
      wallRatio: comparable(base, m) ? ratio(base.wallSeconds, m.wallSeconds) : null,
      outputRatio: comparable(base, m) ? ratio(base.outputTokens, m.outputTokens) : null,
      routeDiffers: (base.engine ?? '') !== (m.engine ?? ''),
      period4Pending: !!m.period4Pending && !m.period4,
      limitNotes: m.limitNotes ?? [],
    });
  }
  const list = [...families.values()];
  for (const f of list) f.variants.sort((a, b) => rank(a.effort) - rank(b.effort) || a.id.localeCompare(b.id));
  return list.sort((a, b) => models.findIndex((m) => m.id === a.base) - models.findIndex((m) => m.id === b.base));
}

// 순위표 행에 붙일 값: 변형 모델 id → 기준 모델과 비교 가능한 가장 넓은 범위의 점수 차.
export function effortDeltas(models) {
  const out = {};
  for (const f of effortFamilies(models)) {
    for (const v of f.variants) {
      const scope = v.delta.total !== null ? 'total' : v.delta.main !== null ? 'main' : v.delta.period4 !== null ? 'period4' : null;
      if (scope) out[v.id] = {base: f.base, baseEffort: f.baseEffort, scope, delta: v.delta[scope]};
    }
  }
  return out;
}

// 서로 다른 모델의 수. 추론 강도만 다른 변형은 원래 모델과 하나로 센다.
export function distinctModelCount(models) {
  return new Set(models.map((m) => m.baseModel ?? m.id)).size;
}
