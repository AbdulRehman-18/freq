/**
 * Audio queue for managing asynchronous audio message processing.
 *
 * Paces delivery of audio chunks to the playback interface at near-real-time
 * speed. After sending each chunk, the queue sleeps for approximately the
 * chunk's playback duration (minus a small headroom) before sending the next.
 * This prevents dumping all buffered audio at once while keeping the playback
 * buffer fed smoothly.
 */
import { ServerAudioChunkMsg } from "../types";
export declare class AudioQueue {
    private queue;
    private shouldStop;
    private processing;
    private handler;
    private resolveWaiting?;
    private sampleRate;
    private headroomMs;
    private sleepTimer?;
    private resolveSleep?;
    constructor(handler: (msg: ServerAudioChunkMsg) => Promise<void>, options?: {
        sampleRate?: number;
        /** Ms subtracted from chunk duration to keep the buffer fed ahead of playback */
        headroomMs?: number;
    });
    /**
     * Add an audio message to the queue
     */
    enqueue(msg: ServerAudioChunkMsg): void;
    /**
     * Start processing the queue
     */
    start(): void;
    /**
     * Stop processing the queue
     */
    stop(): void;
    /**
     * Clear all pending messages from the queue
     */
    clear(): void;
    /**
     * Get the current queue length
     */
    get length(): number;
    /**
     * Calculate playback duration of a chunk in milliseconds from its PCM data.
     * 16-bit PCM = 2 bytes per sample.
     */
    private chunkDurationMs;
    private cancelSleep;
    private sleep;
    /**
     * Process messages from the queue, pacing delivery to match playback speed.
     */
    private processQueue;
}
