// Publish the stage 2 reasoning-effort report to the website bundle. Copies files only; never calls models.
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const source = path.dirname(fileURLToPath(import.meta.url));
const destination = path.resolve(source, '../../web/public/research/reasoning-budget');
const text = await readFile(path.join(source, 'REPORT-stage2.md'), 'utf8');

// The report page shows REPORT-stage2.md section by section.
const [head, ...rest] = text.split(/\n(?=## )/);
const [titleLine, ...introLines] = head.trim().split('\n');
const sections = rest.map(block => block.trim())
  .map((block, index) => ({ id: `s${String(index + 1).padStart(2, '0')}`, heading: block.split('\n')[0].slice(3), text: block }));
const title = titleLine.replace(/^# /, '').replace(/^실험 보고서 2단계: /, '');
const report = { title, intro: introLines.join('\n').trim(), sections };
// Counts stated in section 1 of the report; publication.test.mjs checks them against the report text.
const summary = { title, publishedAt: '2026-12-15', models: 15, completed: 13, raised: 11, lowered: 2 };

await mkdir(destination, { recursive: true });
for (const file of ['REPORT-stage2.md', 'PLAN-stage2.md', 'REPORT.md', 'PLAN.md', 'og.png', 'og.svg']) await copyFile(path.join(source, file), path.join(destination, file));
await writeFile(path.join(destination, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
await writeFile(path.join(destination, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(`Published reasoning-budget study: ${sections.length} sections`);
