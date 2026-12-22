'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  parseJointPracticeId,
  jointPracticeParticipantActive,
  jointPracticeParticipantInvited,
} = require('../api/services/jointPracticeAccess');

assert.equal(parseJointPracticeId('12'), 12);
assert.equal(parseJointPracticeId(12), 12);
assert.equal(parseJointPracticeId('0'), null);
assert.equal(parseJointPracticeId('-3'), null);
assert.equal(parseJointPracticeId('12abc'), null);
assert.equal(parseJointPracticeId(''), null);
assert.equal(parseJointPracticeId(undefined), null);

assert.equal(jointPracticeParticipantActive(null), false);
assert.equal(jointPracticeParticipantActive({ user_id: 'a', left_at: null }), true);
assert.equal(jointPracticeParticipantActive({ user_id: 'a', left_at: '2026-12-22T00:00:00Z' }), false);
assert.equal(jointPracticeParticipantInvited(null), false);
assert.equal(jointPracticeParticipantInvited({ user_id: 'a', left_at: '2026-12-22T00:00:00Z' }), true);

const server = fs.readFileSync(path.join(__dirname, '../api/server.js'), 'utf8');
for (const route of [
  "app.get('/api/joint-practice/:id/messages'",
  "app.post('/api/joint-practice/:id/join'",
  "app.post('/api/joint-practice/:id/leave'",
  "app.post('/api/joint-practice/:id/messages'",
]) {
  const start = server.indexOf(route);
  assert.ok(start >= 0, route + ' missing');
  const next = server.indexOf('\napp.', start + route.length);
  const block = server.slice(start, next === -1 ? undefined : next);
  assert.match(block, /loadJointPracticeParticipant/, route + ' must load the participant row');
  assert.match(block, /jointPracticeDenied/, route + ' must refuse callers who are not in the session');
  assert.doesNotMatch(block, /INSERT INTO joint_practice_participants/, route + ' must not enroll a stranger');
}

console.log('JOINT_PRACTICE_ACCESS_PASS');
