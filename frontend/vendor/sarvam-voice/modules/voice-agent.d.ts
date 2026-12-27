/**
 * Voice-based conversational AI agent implementation.
 *
 * This module provides the VoiceAgent class for managing real-time
 * voice conversations with audio input/output capabilities.
 *
 * For browser environments, you can use:
 * - PassthroughAudioInterface: Direct audio playback (auto-created by default)
 * - BufferedAudioInterface: Buffered playback for low internet connections
 */
import { SocketManager } from "./socket-manager";
import { AsyncAudioInterface, AudioLevelCallback, Platform, StateCallback, TelemetryCallback } from "../types";
import { ServerAudioChunkMsg, ServerEventBase, ServerTextChunkMsg, ServerTextMsgType, ServerTranscriptMsg, InteractionConfig } from "../types";
export declare class VoiceAgent extends SocketManager {
    private audioInterface?;
    private audioCallback?;
    private audioLevelCallback?;
    private audioQueue;
    private audioWarningLogged;
    private _isMuted;
    private silenceInterval;
    private silenceChunk;
    private static readonly SILENCE_RMS_THRESHOLD;
    private utteranceCompleted;
    private playbackAudioMs;
    private playbackStartedAt;
    private playbackDrainTimer;
    constructor(options: {
        apiKey: string;
        config: InteractionConfig;
        audioInterface?: AsyncAudioInterface;
        audioCallback?: (msg: ServerAudioChunkMsg) => Promise<void>;
        audioLevelCallback?: AudioLevelCallback;
        eventCallback?: (event: ServerEventBase) => Promise<void>;
        startCallback?: () => Promise<void>;
        endCallback?: () => Promise<void>;
        textCallback?: (msg: ServerTextChunkMsg | ServerTextMsgType) => Promise<void>;
        transcriptCallback?: (msg: ServerTranscriptMsg) => Promise<void>;
        stateCallback?: StateCallback;
        telemetryCallback?: TelemetryCallback;
        baseUrl?: string;
        platform?: Platform;
        customHeaders?: Record<string, string>;
    });
    private static readonly SILENCE_CHUNK_MS;
    private static readonly SILENCE_INTERVAL_MS;
    /**
     * Get or create a pre-computed 30ms silence chunk (all zeros).
     * At 16kHz: 30ms = 480 samples = 960 bytes of Int16 PCM zeros
     * At 8kHz: 30ms = 240 samples = 480 bytes of Int16 PCM zeros
     */
    private getSilenceChunk;
    /**
     * Start the silence-sending interval loop.
     * Sends a 30ms silence chunk every 25ms while muted (~40 packets/sec).
     */
    private startSilenceLoop;
    /**
     * Stop the silence-sending interval loop.
     */
    private stopSilenceLoop;
    /**
     * Mute the microphone at the SDK level.
     * Real audio from the mic is dropped and continuous 10ms silence chunks
     * are sent to the server to keep the VAD stable.
     */
    mute(): void;
    /**
     * Unmute the microphone at the SDK level.
     * Real audio from the mic resumes being sent to the server.
     */
    unmute(): void;
    /**
     * Check whether the microphone is currently muted.
     */
    get isMuted(): boolean;
    /**
     * Calculate RMS (Root Mean Square) amplitude of audio data.
     * Used to detect if audio contains actual speech vs silence.
     *
     * @param audioBase64 - Base64 encoded audio data (16-bit PCM)
     * @returns RMS value between 0 and 1
     */
    private calculateRMS;
    /**
     * Check if audio contains actual speech (not silence)
     */
    private hasActualSpeech;
    /**
     * Calculate RMS/peak and dBFS from 16-bit PCM audio bytes.
     */
    private calculateAudioLevel;
    /**
     * Send an audio chunk to the agent.
     *
     * @param audioData - Raw 16-bit PCM mono audio bytes at the configured input_sample_rate
     * @throws Error if WebSocket is not connected
     */
    sendAudio(audioData: Uint8Array): Promise<void>;
    /**
     * Override to modify the signed URL with input and output sample rates.
     * The server will accept audio at the input sample rate and return audio at the output sample rate.
     */
    protected modifySignedUrlString(url: string): string;
    /**
     * Override to set interaction type to "call"
     * Note: user_identifier params are already added in getSignedUrl(), don't add again
     */
    protected augmentWsUrlWithParams(wsUrl: string): string;
    /**
     * Override to stop audio interface, queue, and silence loop
     */
    protected onStop(): Promise<void>;
    /**
     * Override to start audio interface and processing queue
     */
    protected onWebSocketOpen(): Promise<void>;
    /**
     * Override to handle audio chunks and user interrupts
     */
    protected handleCustomMessage(message: any): Promise<void>;
    /**
     * Handle audio message from the agent
     */
    private handleAudio;
    private clearPlaybackDrainTimer;
    /**
     * Schedule LISTENING transition based on how much audio was pushed to playback.
     * Called when COMPLETED arrives. Calculates remaining playback time from the
     * total audio duration minus how long we've been playing, plus a buffer for
     * the ring buffer prebuffer delay.
     */
    private scheduleListeningTransition;
    private resetPlaybackTracking;
    /**
     * Override to reset audio warning flag
     */
    start(): Promise<void>;
}
