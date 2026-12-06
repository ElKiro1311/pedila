'use strict'
// Minimal bridge between the screen (sandboxed, no Node) and the main process.
const { contextBridge, ipcRenderer } = require('electron')

const call = (ch, ...args) => ipcRenderer.invoke(ch, ...args)

contextBridge.exposeInMainWorld('hp', {
  lang: ipcRenderer.sendSync('hp:lang'),
  init: () => call('hp:init'),
  sessions: conn => call('hp:sessions', conn),
  transcript: (conn, sid) => call('hp:transcript', conn, sid),
  attach: (conn, sid) => call('hp:attach', conn, sid),
  newChat: (conn, opts) => call('hp:new', conn, opts || {}),
  send: (conn, sid, text, attachments) => call('hp:send', conn, sid, text, attachments || []),
  stop: (conn, sid) => call('hp:stop', conn, sid),
  answer: (conn, key, value) => call('hp:answer', conn, key, value),
  models: (conn, refresh) => call('hp:models', conn, Boolean(refresh)),
  login: (user, pass) => call('hp:login', user, pass),
  logout: () => call('hp:logout'),
  retry: conn => call('hp:retry', conn),
  settings: patch => call('hp:settings', patch || null),
  viewing: (conn, sid, title) => call('hp:viewing', conn, sid, title || ''),
  archived: conn => call('hp:archived', conn),
  search: (conn, q) => call('hp:search', conn, q),
  mutate: (conn, sid, op, value) => call('hp:mutate', conn, sid, op, value),
  attachImage: (conn, sid, b64, name) => call('hp:attach-image', conn, sid, b64, name),
  usage: conn => call('hp:usage', conn),
  modelUsage: conn => call('hp:model-usage', conn),
  active: conn => call('hp:active', conn),
  subagents: (conn, sid) => call('hp:subagents', conn, sid),
  chatOptions: (conn, sid, opts) => call('hp:chat-options', conn, sid, opts || null),
  logError: text => call('hp:log-error', String(text || '')),
  quotas: (conn, fresh) => call('hp:quotas', conn, Boolean(fresh)),
  quotasInstall: (conn, force) => call('hp:quotas-install', conn, Boolean(force)),
  quotasUpdate: (conn, force) => call('hp:quotas-update', conn, Boolean(force)),
  media: (conn, file) => call('hp:media', conn, file),
  exportChat: (name, markdown) => call('hp:export', name, markdown),
  updateCheck: () => call('hp:update-check'),
  updateInstall: () => call('hp:update-install'),
  hermesUpdates: () => call('hp:hermes-updates'),
  hermesCheck: conn => call('hp:hermes-check', conn),
  hermesUpdate: conn => call('hp:hermes-update', conn),
  hermesWorking: conn => call('hp:hermes-working', conn),
  hermesRestart: conn => call('hp:hermes-restart', conn),
  uiState: st => call('hp:ui-state', st || {}),
  petsSearch: params => call('hp:pets-search', params || {}),
  petsInstalled: () => call('hp:pets-installed'),
  petUse: slug => call('hp:pet-use', slug),
  openLogs: () => call('hp:open-logs'),
  testNotify: () => call('hp:test-notify'),
  onEvent: cb => {
    const h = (_e, evt) => cb(evt)
    ipcRenderer.on('hp:event', h)
    return () => ipcRenderer.removeListener('hp:event', h)
  }
})
