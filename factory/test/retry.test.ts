import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HttpError, retryable } from '../src/github.ts'

test('a read is retried on a timeout, a dropped connection or a 5xx', () => {
  const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' })
  assert.equal(retryable(timeout), true)
  assert.equal(retryable(new TypeError('terminated')), true)
  assert.equal(retryable(new HttpError('POST /graphql: 502', 502)), true)
})

test('a 4xx or a GraphQL error is not retried', () => {
  assert.equal(retryable(new HttpError('GET /x: 403', 403)), false)
  assert.equal(retryable(new HttpError('GET /x: 404', 404)), false)
  assert.equal(retryable(new Error('GraphQL: something')), false)
})
