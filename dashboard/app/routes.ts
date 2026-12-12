import { get, post, route } from 'remix/routes'

export const routes = route({
  mermaid: get('/vendor/mermaid.min.js'),
  home: '/',
  changes: get('/changes'),
  version: get('/version'),
  mine: get('/mine'),
  // every open issue and PR by status (app/statusboard.ts)
  pipeline: get('/pipeline'),
  authDevice: post('/auth/device'),
  authToken: post('/auth/token'),
  // a bare number means the first repository in manager.yaml
  prShort: '/pr/:number',
  issueShort: '/issue/:number',
  report: '/pr/:repo/:number',
  diff: '/pr/:repo/:number/diff',
  file: get('/pr/:repo/:number/file'),
  approved: post('/pr/:repo/:number/approved'),
  refresh: post('/pr/:repo/:number/refresh'),
  reviewed: post('/reviewed'),
  snooze: post('/pr/:repo/:number/snooze'),
  issue: '/issue/:repo/:number',
  issueSnooze: post('/issue/:repo/:number/snooze'),
  issueAnalyse: post('/issue/:repo/:number/analyse'),
  issueCard: get('/issue/:repo/:number/card'),
  decisions: '/decisions',
  issuesRefresh: post('/issues/refresh'),
})
