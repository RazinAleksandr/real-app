// node scripts/both-phones.test.mjs
import assert from 'node:assert/strict';
import { missing } from './both-phones.mjs';

const swift = 'ios/Real/SettingsView.swift';
const kotlin = 'android/app/src/main/kotlin/local/real/phone/SettingsScreen.kt';
const cases = [
  [['server/index.js', 'web/src/components/Mobile.jsx'], '', null], // no app's screens
  [[swift, kotlin], '', null],
  [[swift], '', 'Android'],
  [[kotlin], 'Text', 'iPhone'],
  [[swift], 'Text\n- **Android:** has it already', null],
  [[kotlin], 'iPhone: #262', null],
  [[swift], 'Android:\niPhone: done', 'Android'], // an empty line, and the other app's
  [[swift], '<!-- Android: why -->', 'Android'], // the template
  [['ios/Real/Fixtures.swift', 'ios/RealUITests/A.swift'], '', null], // demo data and tests
  [['android/app/src/main/kotlin/local/real/phone/Demo.kt', 'android/core/src/main/kotlin/realkit/Api.kt'], '', null],
];
for (const [files, body, want] of cases) assert.equal(missing(files, body), want, `${files} · ${body}`);
console.log(`both-phones ${cases.length}/${cases.length}`);
