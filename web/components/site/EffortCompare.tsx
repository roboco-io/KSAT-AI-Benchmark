import Link from 'next/link';
import type { EffortFamily, EffortScope } from '@/lib/effort-view.mjs';
import { modelPath } from '@/lib/site-routes.mjs';
import { EffortBadge, ScoreDelta } from './primitives';
import styles from './EffortCompare.module.css';

const score = (s: EffortScope | null) => (s ? `${s.score}` : '–');
const times = (r: number | null) => (r === null ? '–' : `${r >= 10 ? Math.round(r) : Math.round(r * 10) / 10}배`);

// 같은 모델을 추론 강도(effort)만 바꿔 다시 푼 결과를 기준 실행과 나란히 놓는다.
export function EffortCompare({ year, families, headingId }: { year: number; families: EffortFamily[]; headingId: string }) {
  if (families.length === 0) return null;
  const variants = families.flatMap((f) => f.variants.map((v) => ({ f, v })));
  const comparable = variants.filter(({ v }) => v.delta.total !== null);
  const up = comparable.filter(({ v }) => v.delta.total! > 0).length;
  const down = comparable.filter(({ v }) => v.delta.total! < 0).length;
  const hasP4 = variants.some(({ f, v }) => f.baseScopes.period4 || v.scopes.period4);
  const routeNote = variants.some(({ v }) => v.routeDiffers);
  const limited = variants.filter(({ v }) => v.limitNotes.length > 0);
  return (
    <div>
      <h2 id={headingId}>추론 강도를 올리면 점수가 달라지는가</h2>
      <p className={styles.lede}>
        같은 모델을 추론 강도(effort) 설정만 높여 같은 문항으로 다시 푼 결과다. 변화는 높인 실행의 점수에서 기준 실행의 점수를 뺀 값이다.
        {comparable.length > 0 && ` 전 과목을 마친 ${comparable.length}개 비교 중 총점이 오른 것은 ${up}개, 내린 것은 ${down}개, 같은 것은 ${comparable.length - up - down}개다.`}
        {' '}각 실행은 한 번씩만 수행했으므로 몇 점 차이는 실행 간 변동일 수 있다.
      </p>
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col" className={styles.left}>모델</th>
              <th scope="col" className={styles.left}>기준 → 높인 설정</th>
              <th scope="col">1-3교시</th>
              <th scope="col">변화</th>
              {hasP4 && <th scope="col">4교시</th>}
              {hasP4 && <th scope="col">변화</th>}
              {hasP4 && <th scope="col">총점 변화</th>}
              <th scope="col">풀이 시간</th>
              <th scope="col">출력 토큰</th>
            </tr>
          </thead>
          <tbody>
            {variants.map(({ f, v }) => (
              <tr key={v.id}>
                <th scope="row" className={styles.left}>
                  <Link href={modelPath(year, f.base)}>{f.base}</Link>
                  {v.routeDiffers && <sup className={styles.mark}>*</sup>}
                  {v.limitNotes.length > 0 && <sup className={styles.mark}>†</sup>}
                </th>
                <td className={styles.left}>
                  <EffortBadge effort={f.baseEffort} /> <span aria-hidden="true">→</span>{' '}
                  <Link href={modelPath(year, v.id)} aria-label={`${v.id} 상세`}><EffortBadge effort={v.effort} /></Link>
                </td>
                <td>{score(f.baseScopes.main)} → {score(v.scopes.main)}</td>
                <td><ScoreDelta value={v.delta.main} /></td>
                {hasP4 && <td>{v.period4Pending ? `${score(f.baseScopes.period4)} → 진행 중` : `${score(f.baseScopes.period4)} → ${score(v.scopes.period4)}`}</td>}
                {hasP4 && <td><ScoreDelta value={v.delta.period4} /></td>}
                {hasP4 && <td className={styles.total}><ScoreDelta value={v.delta.total} /></td>}
                <td>{times(v.wallRatio)}</td>
                <td>{times(v.outputRatio)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={styles.note}>
        풀이 시간과 출력 토큰은 기준 실행 대비 배수이고, 두 실행이 같은 범위를 모두 마쳤을 때만 표시한다. 출력 토큰에는 추론 토큰이 포함된다.
        {routeNote && ' * 표시는 기준 실행과 실행 경로가 다른 비교다. 추론 강도와 경로가 함께 바뀌었으므로 점수 차이를 추론 강도의 효과로만 볼 수 없다.'}
      </p>
      {limited.length > 0 && (
        <p className={styles.note}>
          † 표시는 높인 실행이 기준 실행의 제한 안에서 끝나지 않아, 제한을 올려 미제출 묶음만 다시 푼 비교다. 기준 실행은 원래 제한으로 풀었다.{' '}
          {limited.map(({ f, v }) => `${f.base}(${v.limitNotes.join('; ')})`).join(', ')}.
        </p>
      )}
    </div>
  );
}
