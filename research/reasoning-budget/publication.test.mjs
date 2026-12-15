import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const publication = new URL('../../web/public/research/reasoning-budget/', import.meta.url);

test('publication preserves the report and matches its summary counts', () => {
  const source = readFileSync(new URL('REPORT-stage2.md', import.meta.url), 'utf8');
  assert.deepEqual(readFileSync(new URL('REPORT-stage2.md', publication), 'utf8'), source);
  const report = JSON.parse(readFileSync(new URL('report.json', publication)));
  for (const section of report.sections) assert.ok(source.includes(section.text), section.heading);
  assert.ok(!source.includes('~'), 'tilde breaks GFM rendering');
  const summary = JSON.parse(readFileSync(new URL('summary.json', publication)));
  assert.ok(source.includes(`${summary.models}개 모델 가운데 ${summary.completed}개 모델이 본시험과 4교시를 모두 끝냈다`));
  assert.ok(source.includes(`${summary.completed}개 모델 가운데 ${summary.raised}개 모델의 총점(1276점 만점)이 올랐고 ${summary.lowered}개 모델이 내렸다`));
});

test('static export contains the report and links it from the home page', { skip: !existsSync(new URL('web/out/index.html', root)) }, () => {
  const html = readFileSync(new URL('web/out/research/reasoning-budget.html', root), 'utf8');
  const home = readFileSync(new URL('web/out/index.html', root), 'utf8');
  assert.match(home, /href="\/KSAT-AI-Benchmark\/research\/reasoning-budget.html"/);
  assert.match(html, /추론 강도를 최고 단계로 올리면 수능 점수가 달라지는가/);
  assert.match(html, /property="og:image" content="https:\/\/roboco\.io\/KSAT-AI-Benchmark\/research\/reasoning-budget\/og\.png"/);
  assert.ok(existsSync(new URL('web/out/research/reasoning-budget/og.png', root)), 'og.png');
  for (const id of ['s01', 's07', 'research-downloads']) assert.ok(html.includes(`id="${id}"`), id);
  const links = [...html.matchAll(/href="(\/KSAT-AI-Benchmark\/research\/reasoning-budget\/[^"#]+)"/g)];
  assert.ok(links.length >= 4);
  for (const [, link] of links) assert.ok(existsSync(new URL(`web/out${link.replace('/KSAT-AI-Benchmark', '')}`, root)), link);
});
