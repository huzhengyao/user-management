/** Settings editor. Its opened version stays fixed so concurrent edits cannot be overwritten. */
module.exports = function createSettingsComponents({ React, Panel, Button, save }) {
  const { createElement: h, useState } = React
  const formatTime = value => new Date(value).toLocaleString()

  function OwnerPicker({ users, value, onChange }) {
    return h('label', null, '指定所有者',
      h('select', { value, onChange: event => onChange(event.target.value) },
        h('option', { value: '' }, '请选择'),
        users.filter(user => !user.disabled).map(user =>
          h('option', { key: user.id, value: user.id }, user.username)),
      ),
    )
  }

  function MemberPicker({ users, ownerId, members, onChange }) {
    function toggle(userId, checked) {
      onChange(checked ? [...members, userId] : members.filter(id => id !== userId))
    }
    return h('div', null,
      h('h3', null, '获准参与成员'),
      users.filter(user => !user.disabled && user.id !== ownerId).map(user =>
        h('label', { key: user.id },
          h('input', {
            type: 'checkbox', checked: members.includes(user.id),
            onChange: event => toggle(user.id, event.target.checked),
          }),
          ' ', user.username,
        )),
    )
  }

  function AnnouncementHistory({ revisions }) {
    return h('div', null,
      h('h3', null, '公告历史'),
      [...revisions].reverse().map((revision, index) =>
        h('div', { key: index, className: 'um-collab-comment' },
          h('div', { className: 'um-collab-muted' },
            revision.username, ' · ', formatTime(revision.time)),
          h('p', null, revision.content || '（空公告）'),
        )),
    )
  }

  function Settings({ sessionId, collaborationState, close }) {
    const [announcement, setAnnouncement] = useState(collaborationState.announcement)
    const [mode, setMode] = useState(collaborationState.mode)
    const [members, setMembers] = useState(collaborationState.members)
    const [ownerId, setOwnerId] = useState('')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const [openedVersion] = useState(collaborationState.version)
    const isOwner = collaborationState.owner?.id === collaborationState.viewer.id
    const canAssignOwner = !collaborationState.owner && collaborationState.viewer.role === 'admin'
    const canManageMembers = isOwner || canAssignOwner
    const canEditAnnouncement = collaborationState.mode === 'public' || isOwner

    async function saveSettings() {
      setBusy(true)
      setError('')
      try {
        const changes = { version: openedVersion }
        if (canEditAnnouncement) changes.announcement = announcement
        if (canManageMembers) {
          changes.mode = mode
          changes.members = members
          if (canAssignOwner) changes.ownerId = ownerId
        }
        await save(sessionId, '/settings', changes)
        close()
      } catch (error) {
        setError(error.message)
      } finally {
        setBusy(false)
      }
    }

    return h(Panel, { title: '会话公告与参与设置', close },
      h('p', { className: 'um-collab-muted' },
        '所有登录用户均可阅读本会话。受限参与只限制发言、评论及执行操作，不代表内容保密。'),
      h('p', null, '所有者：', collaborationState.owner?.username || '历史会话，待管理员指定'),
      h('label', null, '参与方式',
        h('select', {
          value: mode, disabled: !isOwner,
          onChange: event => setMode(event.target.value),
        },
        h('option', { value: 'public' }, 'Public · 公开参与'),
        h('option', { value: 'private' }, 'Private · 受限参与')),
      ),
      canAssignOwner && h(OwnerPicker, {
        users: collaborationState.users, value: ownerId, onChange: setOwnerId,
      }),
      canManageMembers && h(MemberPicker, {
        users: collaborationState.users, ownerId: collaborationState.owner?.id,
        members, onChange: setMembers,
      }),
      h('h3', null, '公告'),
      h('textarea', {
        'aria-label': '会话公告', value: announcement, maxLength: 10000,
        disabled: !canEditAnnouncement,
        onChange: event => setAnnouncement(event.target.value),
      }),
      error && h('p', { className: 'um-collab-error', role: 'alert' }, error),
      (canManageMembers || canEditAnnouncement) && h(Button, {
        onClick: saveSettings,
        disabled: busy || (canAssignOwner && !ownerId),
      }, busy ? '保存中…' : '保存'),
      h(AnnouncementHistory, { revisions: collaborationState.announcements }),
    )
  }

  return { Settings, MemberPicker, AnnouncementHistory }
}
