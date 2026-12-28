// node scripts/phone-parity.test.mjs
import assert from 'node:assert/strict';
import { missing } from './phone-parity.mjs';

const swift = 'ios/Real/SettingsView.swift';
const page = 'web/src/components/MobileSettings.jsx';
assert.equal(missing(['server/index.js', 'web/src/components/Sidebar.jsx'], ''), null, 'no phone screens');
assert.equal(missing([swift, page], ''), null, 'both');
assert.equal(missing([swift], ''), 'Android');
assert.equal(missing([page], 'Text'), 'iPhone');
assert.equal(missing([swift], 'Text\n- **Android:** has it already'), null);
assert.equal(missing([page], 'iPhone: #262'), null);
assert.equal(missing([swift], 'Android:\niPhone: done'), 'Android', 'an empty line, and the other app');
assert.equal(missing([swift], '<!-- Android: why -->'), 'Android', 'the template');
assert.equal(missing(['ios/Real/Fixtures.swift', 'ios/RealUITests/A.swift'], ''), null, 'demo data and tests');
console.log('phone-parity 9/9');
