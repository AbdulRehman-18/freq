/**
 * Base WebSocket manager for conversational AI agents.
 *
 * This module provides the base SocketManager class with common WebSocket
 * connection management, message routing, and event handling logic.
 */
import type { ClientMsgBase, Platform } from "../types";
import { AgentState, InteractionConfig, ServerEventBase, ServerInteractionConnectedEvent, ServerInteractionEndEvent, ServerPingMsg, ServerTextChunkMsg, ServerTextMsgType, ServerTranscriptMsg, StateCallback, TelemetryCallback, TelemetryEventName, TelemetryEventProperties } from "../types";
export declare abstract class SocketManager {
    protected apiKey: string;
    protected config: InteractionConfig;
    protected baseUrl: string;
    protected interactionId?: string;
    protected referenceId?: string;
    protected customHeaders?: Record<string, string>;
    protected eventCallback?: (event: ServerEventBase) => Promise<void>;
    protected textCallback?: (msg: ServerTextChunkMsg | ServerTextMsgType) => Promise<void>;
    protected transcriptCallback?: (msg: ServerTranscriptMsg) => Promise<void>;
    protected startCallback?: () => Promise<void>;
    protected endCallback?: () => Promise<void>;
    protected stateCallback?: StateCallback;
    protected telemetryCallback?: TelemetryCallback;
    protected ws?: any;
    protected shouldStop: boolean;
    protected websocketSendQueue: ClientMsgBase[];
    protected disconnectedEvent?: {
        resolve: () => void;
        promise: Promise<void>;
    };
    protected connectedEvent?: {
        resolve: () => void;
        promise: Promise<void>;
    };
    protected currentState: AgentState;
    protected sessionStartTime?: number;
    protected wsConnectStartTime?: number;
    protected signedUrlStartTime?: number;
    protected firstAudioSent: boolean;
    protected firstAudioReceived: boolean;
    protected sessionEndInitiator?: "user" | "agent" | "network" | "error";
    protected offlineStartTime?: number;
    protected boundOfflineHandler?: () => void;
    protected boundOnlineHandler?: () => void;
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
     * Emit a telemetry event to the consumer's callback.
     * No-op if telemetryCallback is not provided.
     */
    protected emitTelemetry<K extends TelemetryEventName>(name: K, properties: K extends keyof TelemetryEventProperties ? TelemetryEventProperties[K] : Record<string, unknown>): void;
    /**
     * Get the reference ID (call SID)
     */
    get reference_id(): string;
    set reference_id(referenceId: string);
    /**
     * Check if the WebSocket connection is closed
     */
    protected isWsClosed(): boolean;
    /**
     * Start the conversation session.
     *
     * This method:
     * 1. Gets a signed WebSocket URL via HTTP GET
     * 2. Connects to the WebSocket
     * 3. Sends the interaction_start message
     * 4. Starts the message receive loop
     */
    start(): Promise<void>;
    /**
     * Stop the conversation session.
     *
     * This method:
     * - Closes the WebSocket connection
     * - Cancels background tasks
     * - Cleans up resources
     */
    stop(): Promise<void>;
    /**
     * Hook for subclasses to perform cleanup on stop
     */
    protected onStop(): Promise<void>;
    /**
     * Wait until the WebSocket disconnects or the agent is stopped
     */
    waitForDisconnect(): Promise<void>;
    /**
     * Wait until the WebSocket connection is established.
     *
     * @param timeout - Maximum seconds to wait. If null, wait indefinitely.
     * @returns True if the connection is established within the timeout, false otherwise.
     */
    waitForConnect(timeout?: number): Promise<boolean>;
    /**
     * Check if the WebSocket is currently connected.
     *
     * @returns True if connected, false otherwise
     */
    isConnected(): boolean;
    /**
     * Get the current interaction identifier for clients.
     *
     * In this SDK, the server associates the interaction with a server-side
     * call session identifier. We expose the same value for client reference.
     */
    getInteractionId(): string | undefined;
    /**
     * Get the current agent state
     */
    getState(): AgentState;
    /**
     * Set the agent state and notify callback if changed
     */
    protected setState(newState: AgentState): void;
    /**
     * Create a promise-based event
     */
    protected createEvent(): {
        resolve: () => void;
        promise: Promise<void>;
    };
    /**
     * Construct the URL for getting signed WebSocket URL
     */
    protected constructUrl(): string;
    /**
     * Helper to add query parameters to a URL string (React Native compatible)
     */
    protected addQueryParam(urlStr: string, key: string, value: string): string;
    /**
     * Add common user identifier params to URL string
     */
    protected addUserIdentifierParamsToString(urlStr: string): string;
    /**
     * Append required query params for the WebSocket connect URL
     * Note: user_identifier params are already added in getSignedUrl()
     */
    protected augmentWsUrlWithParams(wsUrl: string): string;
    /**
     * Get authenticated WebSocket URL and reference id from the API.
     *
     * Makes an HTTP GET request to get a time-limited signed URL for
     * secure WebSocket connections without exposing the API key.
     *
     * @returns A tuple of (signed_websocket_url, reference_id)
     * @throws Error if the HTTP request fails
     */
    protected getSignedUrl(): Promise<{
        signedUrl: string;
        referenceId: string;
    }>;
    /**
     * Add custom headers to API requests.
     * Merges any custom headers provided in constructor options.
     */
    protected addCustomHeaders(headers: Record<string, string>): void;
    /**
     * Hook for subclasses to modify the signed URL
     */
    protected modifySignedUrlString(url: string): string;
    /**
     * Flush send queue to WebSocket
     */
    protected flushSendQueue(): Promise<void>;
    /**
     * Check if we're running in a React Native environment.
     */
    private isReactNative;
    /**
     * Start listening to network online/offline events.
     * Works in browser environments only (React Native should use NetInfo).
     */
    protected startNetworkMonitoring(): void;
    /**
     * Stop listening to network events and clean up.
     */
    protected stopNetworkMonitoring(): void;
    /**
     * Main WebSocket loop for receiving and processing messages
     */
    protected runWebSocketLoop(wsUrl: string): Promise<void>;
    /**
     * Hook for subclasses to perform actions after WebSocket opens
     */
    protected onWebSocketOpen(): Promise<void>;
    /**
     * Send the interaction start message
     */
    protected sendInteractionStart(): Promise<void>;
    /**
     * Route incoming messages to appropriate handlers
     */
    protected routeMessage(message: any): Promise<void>;
    /**
     * Hook for subclasses to handle custom message types
     */
    protected handleCustomMessage(message: any): Promise<void>;
    /**
     * Handle text message from the agent
     */
    protected handleText(textMsg: ServerTextChunkMsg | ServerTextMsgType): Promise<void>;
    /**
     * Handle transcript message from the agent
     */
    protected handleTranscript(transcriptMsg: ServerTranscriptMsg): Promise<void>;
    /**
     * Handle event message from the agent
     */
    protected handleEvent(event: ServerEventBase): Promise<void>;
    /**
     * Handle interaction connected event from server
     */
    protected handleInteractionStartAcknowledgement(event: ServerInteractionConnectedEvent): Promise<void>;
    /**
     * Handle interaction end message
     */
    protected handleInteractionEnd(_endMsg: ServerInteractionEndEvent): Promise<void>;
    /**
     * Handle ping message and send pong response
     */
    protected handlePing(pingMsg: ServerPingMsg): Promise<void>;
}
