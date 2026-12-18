/** Shared vocabulary and persisted data contract; no HTTP, filesystem or dsh calls. */

/**
 * @typedef {'pending'|'draft'|'rejected'|'sent'} CommentStatus
 * pending: not processed; draft: selected for quotation (editor insertion may fail);
 * rejected: author declined; sent: the complete quote was in an accepted prompt.
 *
 * @typedef {Object} CollaborationDocument
 * @property {string} sessionId
 * @property {number} version Optimistic version for all metadata updates.
 * @property {{id: string, username: string}|null} owner
 * @property {'public'|'private'} mode Participation policy, never read visibility.
 * @property {string[]} members IDs allowed to participate in Private sessions.
 * @property {string} announcement
 * @property {Object[]} announcements Previous announcement revisions.
 * @property {Object[]} comments Each entry has messageId, author and CommentStatus.
 * @property {Object<string, Object>} hidden Display-only message tombstones.
 * @property {Object[]} audit Collaboration operations, separate from runtime history.
 */

export class CollaborationError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function rejectOperation(status, message) {
  throw new CollaborationError(status, message)
}

export function requireId(value) {
  if (typeof value !== 'string' || !value || value.length > 256) {
    rejectOperation(400, '标识无效')
  }
  return value
}

export function normalizeText(value, maximumLength) {
  if (typeof value !== 'string' || value.length > maximumLength) {
    rejectOperation(400, '内容无效或过长')
  }
  return value.trim()
}

/** @returns {CollaborationDocument} */
export function emptyDocument(sessionId) {
  return {
    sessionId,
    version: 0,
    owner: null,
    mode: 'public',
    members: [],
    announcement: '',
    announcements: [],
    comments: [],
    hidden: {},
    audit: [],
  }
}
