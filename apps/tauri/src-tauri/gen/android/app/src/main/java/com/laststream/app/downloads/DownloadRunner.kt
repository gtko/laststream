package com.laststream.app.downloads

import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

typealias TransferRun = (TransferRequest, () -> Boolean, (Progress) -> Unit, ((() -> Unit)?) -> Unit) -> TransferResult

interface JobCallbacks {
    fun onProgress(p: Progress)
    fun onDone(r: TransferResult)
    fun onError(code: String)
}

fun interface RunnerListener {
    fun onState(jobs: List<JobSnapshot>)
}

class DownloadRunner(maxParallel: Int = MAX_PARALLEL, private val replaceWaitMs: Long = REPLACE_WAIT_MS) {
    companion object {
        const val MAX_PARALLEL = 4
        const val REPLACE_WAIT_MS = 40_000L

        val shared = DownloadRunner()
    }

    private class Job(val id: String, val title: String, val callbacks: JobCallbacks) {
        val cancelled = AtomicBoolean(false)
        val finished = CountDownLatch(1)
        @Volatile var forcedCode: String? = null
        @Volatile var done = 0L
        @Volatile var total: Long? = null
        @Volatile var abort: (() -> Unit)? = null

        fun cancel() {
            cancelled.set(true)
            try { abort?.invoke() } catch (_: Exception) { }
        }

        fun register(a: (() -> Unit)?) {
            abort = a
            if (a != null && cancelled.get()) try { a() } catch (_: Exception) { }
        }
    }

    private val lock = Any()
    private val jobs = LinkedHashMap<String, Job>()
    @Volatile private var listener: RunnerListener? = null
    private val pool = ThreadPoolExecutor(maxParallel, maxParallel, 30, TimeUnit.SECONDS, LinkedBlockingQueue()) { r ->
        Thread(r, "laststream-download").apply { isDaemon = true }
    }.apply { allowCoreThreadTimeOut(true) }

    fun setListener(l: RunnerListener?) { listener = l }

    fun activeCount(): Int = synchronized(lock) { jobs.size }

    fun isActive(): Boolean = activeCount() > 0

    fun snapshot(): List<JobSnapshot> = synchronized(lock) { jobs.values.map { JobSnapshot(it.title, it.done, it.total) } }

    private fun notifyState() { listener?.onState(snapshot()) }

    fun start(req: TransferRequest, title: String, callbacks: JobCallbacks, gate: () -> Boolean, run: TransferRun) {
        val job = Job(req.id, title, callbacks)
        job.total = req.bytesTotal
        val previous = synchronized(lock) {
            val old = jobs[req.id]
            old?.cancel()
            jobs[req.id] = job
            old
        }
        notifyState()
        pool.execute {
            var outcomeCode: String? = null
            var result: TransferResult? = null
            try {
                val oldEnded = previous?.finished?.await(replaceWaitMs, TimeUnit.MILLISECONDS) ?: true
                when {
                    !oldEnded -> outcomeCode = DownloadCode.NETWORK
                    job.cancelled.get() -> outcomeCode = DownloadCode.CANCELLED
                    !safeGate(gate) -> outcomeCode = DownloadCode.NETWORK
                    else -> result = run(req, { job.cancelled.get() }, { p ->
                        job.done = p.bytesDone
                        if (p.bytesTotal != null) job.total = p.bytesTotal
                        callbacks.onProgress(p)
                        notifyState()
                    }, job::register)
                }
            } catch (e: Throwable) {
                outcomeCode = DownloadLogic.codeOf(e)
            }
            if (outcomeCode == DownloadCode.CANCELLED) outcomeCode = job.forcedCode ?: outcomeCode
            synchronized(lock) { if (jobs[req.id] === job) jobs.remove(req.id) }
            try {
                if (result != null) callbacks.onDone(result) else callbacks.onError(outcomeCode ?: DownloadCode.STORE_FAILED)
            } finally {
                job.finished.countDown()
                notifyState()
            }
        }
    }

    private fun safeGate(gate: () -> Boolean): Boolean = try { gate() } catch (_: Throwable) { false }

    fun cancel(id: String, code: String? = null): CountDownLatch? {
        val job = synchronized(lock) { jobs[id] } ?: return null
        if (code != null) job.forcedCode = code
        job.cancel()
        return job.finished
    }

    fun cancelAll(code: String? = null) {
        val all = synchronized(lock) { jobs.values.toList() }
        for (j in all) {
            if (code != null) j.forcedCode = code
            j.cancel()
        }
    }

    fun cancelAndAwait(id: String, timeoutMs: Long): Boolean {
        val latch = cancel(id) ?: return true
        return latch.await(timeoutMs, TimeUnit.MILLISECONDS)
    }
}
