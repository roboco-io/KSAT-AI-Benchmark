import type { Metadata } from 'next';
import report from '@/public/research/reasoning-budget/report.json';
import summary from '@/public/research/reasoning-budget/summary.json';
import { RobocoBrand } from '@/components/RobocoBrand';
import { ThemeControl } from '@/components/ThemeControl';
import { ResearchContent } from '@/components/ResearchContent';
import styles from '../common-errors/report.module.css';

const basePath = process.env.NODE_ENV === 'production' ? '/KSAT-AI-Benchmark' : '';
const assets = `${basePath}/research/reasoning-budget`;
const url = 'https://roboco.io/KSAT-AI-Benchmark/research/reasoning-budget.html';
// Thumbnail for link previews: drawn by Codex in headless mode from the report summary, chosen by the user (2026-12-15).
const image = { url: 'https://roboco.io/KSAT-AI-Benchmark/research/reasoning-budget/og.png', width: 1200, height: 630, alt: '답안지 옆에서 크게 솟는 로켓과 조금만 뜨는 로켓, 시계와 동전 더미로 추론 강도 실험을 표현한 그림' };
const description = 'AI 모델의 추론 강도를 기준 설정에서 최고 단계로 올려 2027학년도 수능 본시험과 4교시를 다시 풀게 하고, 점수·풀이 시간·출력 토큰·환산 비용이 어떻게 달라졌는지 비교했습니다. 조건 차이와 한계를 함께 공개합니다.';

export const metadata: Metadata = {
  title: `${summary.title} | KSAT AI Benchmark 연구`, description,
  alternates: { canonical: url },
  openGraph: { type: 'article', title: summary.title, description, url, publishedTime: '2026-12-15T00:00:00+09:00', images: [image] },
  twitter: { card: 'summary_large_image', title: summary.title, description, images: [image.url] },
};

const contents = report.sections.map(section => [section.id, section.heading.replace(/^\d+\.\s*/, '')])
  .concat([['research-downloads', '보고서와 계획서']]);

export default function ReasoningBudgetPage() {
  return <div className={`benchmark-shell ${styles.shell}`}>
    <a className="skip-link" href="#research-article">연구 본문으로 이동</a>
    <header className="site-header"><RobocoBrand /><nav aria-label="주요 메뉴"><a href={`${basePath}/`}>모델 성적표</a><a href={`${basePath}/#research`}>연구</a><a href="#research-downloads">자료 다운로드</a><ThemeControl /></nav></header>
    <main>
      <header className={styles.hero}><p className={styles.meta}>수능 AI Benchmark 연구 · <time dateTime="2026-12-15">2026년 12월 15일</time></p>
        <h1>{summary.title}</h1><p className={styles.lead}>전 과목을 끝낸 모델 {summary.completed}개 가운데 {summary.raised}개의 총점이 올랐습니다. 기준 설정의 점수가 낮은 모델일수록 많이 올랐고, 출력 토큰과 풀이 시간은 크게 늘었습니다.</p>
        <p className={styles.scope}>2027학년도 본시험 147문항과 4교시 360문항 · 모델 {summary.models}개 · 조건마다 1회 실행 · 임시 채점 · 비용 문제로 일부 실행을 끝내지 않고 중단</p>
      </header>
      <div className={styles.layout}>
        <aside className={styles.sidebar}><nav aria-label="연구 목차"><strong>이 보고서에서</strong>{contents.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}</nav><a href={`${assets}/REPORT-stage2.md`} download>보고서 Markdown 다운로드</a></aside>
        <article id="research-article" className={styles.prose}>
          <section><ResearchContent text={report.intro} assetRoot={assets} sectionId="summary" /></section>
          {report.sections.map(section => <section key={section.id}><ResearchContent text={section.text} assetRoot={assets} sectionId={section.id} /></section>)}
          <section id="research-downloads"><h2>보고서와 계획서</h2><p>이 실험은 두 단계로 진행했습니다. 1단계는 모델 한 개(Solar Mini 4.5)에서 추론 강도와 묶음 크기를 함께 바꿔 본 실험이고, 2단계가 이 페이지의 본문입니다. 모델별 점수 비교 표는 대시보드 2027학년도 화면의 추론 강도 비교 절에도 있습니다.</p>
            <ul className={styles.downloads}>
              <li><a href={`${assets}/REPORT-stage2.md`} download>2단계 보고서 Markdown</a><span><a href={`${assets}/PLAN-stage2.md`} download>2단계 계획서</a></span></li>
              <li><a href={`${assets}/REPORT.md`} download>1단계 보고서 Markdown</a><span><a href={`${assets}/PLAN.md`} download>1단계 계획서</a></span></li>
              <li><a href={`${basePath}/2027#effort`}>대시보드의 추론 강도 비교 표</a><span>기준 설정과 높인 설정의 점수 · 풀이 시간 · 출력 토큰</span></li>
            </ul>
          </section>
        </article>
      </div>
    </main><footer><span>roboco · KSAT AI Benchmark 연구</span><a href={`${basePath}/#research`}>대시보드 연구 섹션</a></footer>
  </div>;
}
