#!/usr/bin/env node
/*
 * 버전 올리기: node scripts/bump-version.js 1.1.0
 *  - app.js 의 APP_VERSION
 *  - sw.js 의 CACHE 이름 (바뀌어야 설치된 앱이 새 파일을 받음)
 *  - CHANGELOG.md 의 [Unreleased] → [1.1.0] - 오늘 날짜
 */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const v = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(v || '')) {
  console.error('사용법: node scripts/bump-version.js <주.부.수정>  예) 1.1.0');
  process.exit(1);
}
function edit(file, re, to) {
  const p = path.join(root, file);
  const s = fs.readFileSync(p, 'utf8');
  if (!re.test(s)) { console.error(`${file}: 바꿀 자리를 찾지 못했습니다 (${re})`); process.exit(1); }
  fs.writeFileSync(p, s.replace(re, to));
  console.log(`✓ ${file}`);
}
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
edit('app.js', /const APP_VERSION = '[^']*'/, `const APP_VERSION = '${v}'`);
edit('sw.js', /const CACHE = 'gagyebu-v[^']*'/, `const CACHE = 'gagyebu-v${v}'`);
edit('CHANGELOG.md', /## \[Unreleased\]\n/, `## [Unreleased]\n\n## [${v}] - ${today}\n`);
console.log(`\n버전 ${v} 준비 완료. 다음:\n  git add -A && git commit -m "v${v}: <요약>" && git tag v${v} && git push && git push --tags`);
