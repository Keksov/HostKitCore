// track-editor-detach TD2.1 (TD-D3): unit tests for the transport-free half of the bridge's
// request-response — the pending-by-id registry. The transport itself (BroadcastChannel + window
// timers) is not exercised here; what IS pinned down is every way an answer can fail to arrive,
// because that is the part a detached panel shows the user.
// Run (part of the verify procedure, see AGENTS.md):
//   cd HostKitCore && bun run test
import { describe, expect, test } from 'bun:test'

import { FAST_CLOCK_TEST_MS, installFastClock } from '../app/fast-clock.testing'
import { createParentLiveness, createPendingPanelRequests } from './use-panel-bridge'

/** A hand-driven clock: the timeout fires exactly when the test says so, never by wall time. */
function manualTimers(): { setTimer: (fn: () => void, ms: number) => unknown; clearTimer: (h: unknown) => void; fire: () => void; armed: () => number } {
  const timers = new Map<number, () => void>()
  let seq = 0
  return {
    setTimer: (fn): unknown => {
      seq += 1
      timers.set(seq, fn)
      return seq
    },
    clearTimer: (handle): void => {
      timers.delete(handle as number)
    },
    fire: (): void => {
      for (const [id, fn] of [...timers]) {
        timers.delete(id)
        fn()
      }
    },
    armed: (): number => timers.size,
  }
}

describe('createPendingPanelRequests (TD2.1)', () => {
  test('ok:true resolves the waiting promise with the result', async () => {
    const clock = manualTimers()
    const pending = createPendingPanelRequests(clock)
    const answer = pending.create('r1')
    pending.settle({ requestId: 'r1', ok: true, result: '<voice>…</voice>' })
    expect(await answer).toBe('<voice>…</voice>')
    expect(pending.pendingCount()).toBe(0)
    // The timer is disarmed with the request — a settled id must not fire later.
    expect(clock.armed()).toBe(0)
  })

  test('ok:false rejects with the parent’s own message', async () => {
    const pending = createPendingPanelRequests(manualTimers())
    const answer = pending.create('r1')
    pending.settle({ requestId: 'r1', ok: false, error: 'voice 3 is not in the document' })
    await expect(answer).rejects.toThrow('voice 3 is not in the document')
  })

  test('a refusal with no message still rejects (never resolves with undefined)', async () => {
    const pending = createPendingPanelRequests(manualTimers())
    const answer = pending.create('r1')
    pending.settle({ requestId: 'r1', ok: false })
    await expect(answer).rejects.toThrow('panel-request failed')
  })

  test('an answer nobody waits for is ignored, and a late duplicate cannot settle twice', async () => {
    const pending = createPendingPanelRequests(manualTimers())
    const answer = pending.create('r1')
    pending.settle({ requestId: 'r1', ok: true, result: 1 })
    // Both of these used to be the same bug in disguise: a second settle for a live id, and an
    // answer for an id from a previous life of the child window.
    pending.settle({ requestId: 'r1', ok: false, error: 'too late' })
    pending.settle({ requestId: 'unknown', ok: true, result: 2 })
    pending.settle({ ok: true, result: 3 })
    expect(await answer).toBe(1)
  })

  test('silence rejects on the timeout, naming the wait', async () => {
    const clock = manualTimers()
    const pending = createPendingPanelRequests({ ...clock, timeoutMs: 15000 })
    const answer = pending.create('r1')
    expect(pending.pendingCount()).toBe(1)
    clock.fire()
    await expect(answer).rejects.toThrow('no answer in 15000 ms')
    expect(pending.pendingCount()).toBe(0)
  })

  test('a late answer after the timeout is harmless', async () => {
    const clock = manualTimers()
    const pending = createPendingPanelRequests(clock)
    const answer = pending.create('r1')
    clock.fire()
    await expect(answer).rejects.toThrow(/no answer/u)
    pending.settle({ requestId: 'r1', ok: true, result: 'слишком поздно' })
    expect(pending.pendingCount()).toBe(0)
  })

  test('dispose rejects everything still waiting — no promise is left hanging', async () => {
    const clock = manualTimers()
    const pending = createPendingPanelRequests(clock)
    const first = pending.create('r1')
    const second = pending.create('r2')
    pending.rejectAll('panel bridge disposed')
    await expect(first).rejects.toThrow('panel bridge disposed')
    await expect(second).rejects.toThrow('panel bridge disposed')
    expect(pending.pendingCount()).toBe(0)
    expect(clock.armed()).toBe(0)
  })

  test('requests are independent: one id settling leaves the others waiting', async () => {
    const clock = manualTimers()
    const pending = createPendingPanelRequests(clock)
    const first = pending.create('r1')
    const second = pending.create('r2')
    pending.settle({ requestId: 'r2', ok: true, result: 'вторая' })
    expect(await second).toBe('вторая')
    expect(pending.pendingCount()).toBe(1)
    pending.settle({ requestId: 'r1', ok: true, result: 'первая' })
    expect(await first).toBe('первая')
  })
})

// load-aware-deadlines LAD2.5 (F-0151): the main window is silent because it has no processor to run on. The detached one
// must neither call its request lost nor close itself with the user's unfinished input.
describe('LAD2.5: the bridge is patient while the machine has no free processor', () => {
  test('a request answered after 30 s of starvation is answered; plain silence still ends in 15 s', async () => {
    const clock = installFastClock()
    try {
      const pending = createPendingPanelRequests()
      const late = pending.create('late')
      await clock.starve(30_000)
      pending.settle({ requestId: 'late', ok: true, result: 'дошло' })
      expect(await late).toBe('дошло')

      const from = performance.now()
      await expect(pending.create('lost')).rejects.toThrow('no answer in 15000 ms')
      expect(performance.now() - from).toBeLessThan(25_000)
    } finally {
      clock.restore()
    }
  }, FAST_CLOCK_TEST_MS)

  test('the heartbeat is silent for 30 s of starvation: the window stays; silent on a free machine: it closes', async () => {
    const clock = installFastClock()
    try {
      const parent = createParentLiveness()
      parent.seen()
      await clock.starve(30_000)
      expect(parent.isLost()).toBe(false)
      await clock.sleep(9_000)
      expect(parent.isLost()).toBe(true)
      parent.seen()
      expect(parent.isLost()).toBe(false)
    } finally {
      clock.restore()
    }
  }, FAST_CLOCK_TEST_MS)

  test('silence and goodbye keep their numbers; a hello after goodbye re-adopts; a tab opened by hand is left alone', () => {
    let at = 0
    const parent = createParentLiveness(() => at)
    at = 1_000_000
    expect(parent.isLost()).toBe(false)
    parent.seen()
    at += 7_000
    expect(parent.isLost()).toBe(false)
    at += 1
    expect(parent.isLost()).toBe(true)
    parent.seen()
    parent.gone()
    at += 4_999
    expect(parent.isLost()).toBe(false)
    parent.seen()
    at += 5_001
    expect(parent.isLost()).toBe(false)
    parent.gone()
    at += 5_000
    expect(parent.isLost()).toBe(true)
  })
})
