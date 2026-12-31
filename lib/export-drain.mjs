/**
 * Wait for the socket to drain, so a big export costs one row of memory rather than the whole file.
 *
 * res.write() returning false means the kernel buffer is full and Node is now queueing the rest in
 * USER space. The loop below ignored that return value and never yielded, so the event loop never
 * turned and not one byte reached the wire until the last row had been generated: measured at 60k
 * activity rows, the loop ended with 14.8 MB still sitting in socket.writableLength and RSS up
 * from 45 MB to 175 MB. At 400k rows it was 99 MB queued and 440 MB RSS, and then the final flush
 * failed with writev EINVAL — the client got zero bytes and the server log said nothing at all.
 * v1.7.0 moved the copy off the heap and into the socket's write queue; it did not remove it.
 *
 * Rejects rather than hanging if the client goes away, so a cancelled download is not a wedged
 * request holding a SQLite cursor open.
 */
// A false write is backpressure, not a promise of a future drain event. On Node's HTTP
// response, writableNeedDrain can remain true even when the response queue is empty and no
// further drain event is emitted. Waiting forever in that state pins the SQLite cursor.
// Only recheck the *response queue*, never bypass a genuinely buffered write or a closed socket.
export const drainOnce = (res) => new Promise((resolve, reject) => {
  let settled = false, timer
  const done = (err) => {
    if (settled) return
    settled = true
    clearInterval(timer)
    res.off('drain', ok); res.off('close', gone); res.off('error', fail); res.off('finish', gone)
    err ? reject(err) : resolve()
  }
  const gone = () => done(new Error('the download was cancelled'))
  const fail = (e) => done(e)
  const closed = () => res.destroyed || res.closed || res.writableEnded || res.socket?.destroyed
  const ok = () => closed() ? gone() : done()
  const check = () => {
    if (closed()) gone()
    else if (res.writableLength === 0) done()
  }
  res.once('drain', ok); res.once('close', gone); res.once('error', fail); res.once('finish', gone)
  // Install listeners before checking so neither close nor drain can be lost at the boundary.
  // A low-frequency fallback handles Node versions that miss the event as the queue empties.
  timer = setInterval(check, 100)
  check()
})
