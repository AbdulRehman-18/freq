/**
 * Unified conversational AI agent using factory pattern.
 *
 * This module provides a single ConversationAgent class that internally
 * instantiates the appropriate agent type (VoiceAgent or TextAgent) based
 * on the interaction_type in the configuration.
 */
import { VoiceAgent } from "./modules/voice-agent";
import { TextAgent } from "./modules/text-agent";
import { AgentState, AsyncAudioInterface, AudioLevelCallback, Platform, StateCallback, TelemetryCallback } from "./types";
import { InteractionConfig, ServerAudioChunkMsg, ServerEventBase, ServerTextChunkMsg, ServerTextMsgType, ServerTranscriptMsg } from "./types";
export declare class ConversationAgent {
    private agent;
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
    /**
     * Get the reference ID (call SID)
     */
    get reference_id(): string;
    set reference_id(referenceId: string);
    /**
     * Start the conversation session
     */
    start(): Promise<void>;
    /**
     * Stop the conversation session
     */
    stop(): Promise<void>;
    /**
     * Wait until the WebSocket disconnects
     */
    waitForDisconnect(): Promise<void>;
    /**
     * Wait until the WebSocket connection is established
     */
    waitForConnect(timeout?: number): Promise<boolean>;
    /**
     * Check if the WebSocket is currently connected
     */
    isConnected(): boolean;
    /**
     * Get the current interaction identifier
     */
    getInteractionId(): string | undefined;
    /**
     * Get the current agent state
     */
    getState(): AgentState;
    /**
     * Send audio data (only available for voice/call interactions)
     */
    sendAudio(audioData: Uint8Array): Promise<void>;
    /**
     * Send text message (only available for text/chat interactions)
     */
    sendText(text: string): Promise<void>;
    /**
     * Mute the microphone at the SDK level (only available for voice/call interactions).
     * When muted, real audio from the mic is dropped and continuous 10ms silence
     * chunks are sent to the server to keep the VAD stable.
     */
    mute(): void;
    /**
     * Unmute the microphone at the SDK level (only available for voice/call interactions).
     * Real audio from the mic resumes being sent to the server.
     */
    unmute(): void;
    /**
     * Check whether the microphone is currently muted.
     * Returns false for text/chat interactions.
     */
    isMuted(): boolean;
    /**
     * Get the underlying agent instance type
     */
    getAgentType(): "voice" | "text";
    /**
     * Check if this is a voice agent
     */
    isVoiceAgent(): this is {
        agent: VoiceAgent;
    };
    /**
     * Check if this is a text agent
     */
    isTextAgent(): this is {
        agent: TextAgent;
    };
}
export declare function createConversation(config: InteractionConfig, apiKey: string, options?: {
    audioInterface?: AsyncAudioInterface;
    audioCallback?: (msg: ServerAudioChunkMsg) => Promise<void>;
    eventCallback?: (event: ServerEventBase) => Promise<void>;
    textCallback?: (msg: ServerTextChunkMsg | ServerTextMsgType) => Promise<void>;
    transcriptCallback?: (msg: ServerTranscriptMsg) => Promise<void>;
    stateCallback?: StateCallback;
    telemetryCallback?: TelemetryCallback;
    startCallback?: () => Promise<void>;
    endCallback?: () => Promise<void>;
    baseUrl?: string;
    platform?: Platform;
    customHeaders?: Record<string, string>;
}): Promise<ConversationAgent>;
