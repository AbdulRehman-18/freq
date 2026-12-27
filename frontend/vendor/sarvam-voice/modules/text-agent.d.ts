/**
 * Text-based conversational AI agent implementation.
 *
 * This module provides the TextAgent class for managing real-time
 * text conversations using WebSocket connections.
 */
import { SocketManager } from "./socket-manager";
import { Platform, StateCallback, TelemetryCallback } from "../types";
import { ServerEventBase, ServerTextChunkMsg, ServerTextMsgType, ServerTranscriptMsg, InteractionConfig } from "../types";
export declare class TextAgent extends SocketManager {
    constructor(options: {
        apiKey: string;
        config: InteractionConfig;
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
     * Send a text message to the agent.
     *
     * @param text - The text message to send
     * @throws Error if WebSocket is not connected
     */
    sendText(text: string): Promise<void>;
}
