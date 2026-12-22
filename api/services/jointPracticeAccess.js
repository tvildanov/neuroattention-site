'use strict';

/** Session ids are SERIAL integers. Reject NaN, zero, and non-numeric path values. */
function parseJointPracticeId(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const text = String(raw).trim();
  if (!/^[1-9][0-9]*$/.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) ? id : null;
}

/** Invitees are inserted at create time. A missing row means the caller was never invited. */
function jointPracticeParticipantActive(row) {
  return Boolean(row) && row.left_at == null;
}

function jointPracticeParticipantInvited(row) {
  return Boolean(row);
}

module.exports = {
  parseJointPracticeId,
  jointPracticeParticipantActive,
  jointPracticeParticipantInvited,
};
