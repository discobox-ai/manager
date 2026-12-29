import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FetchGitHub } from '../src/github.ts'

test("a security mirror's REST calls carry its own token; everything else the ordinary one (owner, 2026-12-29)", () => {
  FetchGitHub.repoTokens.set('o/app-security', 'sec')
  try {
    assert.equal(FetchGitHub.tokenFor('/repos/o/app-security/issues/3/comments', 'ord'), 'sec')
    assert.equal(FetchGitHub.tokenFor('/repos/o/app-security', 'ord'), 'sec')
    assert.equal(FetchGitHub.tokenFor('/repos/o/app-security?x=1', 'ord'), 'sec')
    assert.equal(FetchGitHub.tokenFor('/repos/o/app/issues', 'ord'), 'ord')
    assert.equal(FetchGitHub.tokenFor('/repos/o/app-security-other/issues', 'ord'), 'ord')
    assert.equal(FetchGitHub.tokenFor('/graphql', 'ord'), 'ord')
    assert.equal(FetchGitHub.tokenFor('/search/issues', 'ord'), 'ord')
  } finally {
    FetchGitHub.repoTokens.clear()
  }
})
