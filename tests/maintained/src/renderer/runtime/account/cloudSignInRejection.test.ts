import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { AppError } from '@velaros/core/error'

import { resolveCloudSeatConflict } from '../../../../../../src/renderer/src/runtime/account/cloudSignInRejection.pure'

void describe('resolveCloudSeatConflict', () => {
  void test('extracts the occupying device from a seat-occupied error', () => {
    const error = new AppError('DESKTOP_OFFLINE_SEAT_OCCUPIED', '座位被占用。', undefined, {
      occupiedBy: {
        deviceName: 'MacBook Pro',
        platform: 'macOS',
        lastSeenAt: '2026-07-15T00:00:00.000Z',
      },
    })
    assert.deepEqual(resolveCloudSeatConflict(error), {
      deviceName: 'MacBook Pro',
      platform: 'macOS',
      lastSeenAt: '2026-07-15T00:00:00.000Z',
      serverMessage: '座位被占用。',
    })
  })

  void test('tolerates missing device details and ignores other errors', () => {
    const bare = resolveCloudSeatConflict(
      new AppError('DESKTOP_OFFLINE_SEAT_OCCUPIED', '座位被占用。')
    )
    assert.deepEqual(bare, {
      deviceName: null,
      platform: null,
      lastSeenAt: null,
      serverMessage: '座位被占用。',
    })
    assert.equal(resolveCloudSeatConflict(new AppError('AUTH', '未登录。')), null)
  })
})
