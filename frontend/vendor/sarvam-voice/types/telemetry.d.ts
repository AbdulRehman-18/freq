/**
 * Telemetry types for SDK event tracking and analytics.
 *
 * Consumers can provide a telemetryCallback to receive internal SDK events
 * for analytics, monitoring, and debugging purposes (e.g., New Relic, PostHog, Datadog).
 */
/**
 * All telemetry event names emitted by the SDK
 */
export type TelemetryEventName = "signed_url_requested" | "signed_url_received" | "signed_url_failed" | "ws_connecting" | "ws_connected" | "ws_disconnected" | "ws_error" | "network_offline" | "network_online" | "session_started" | "session_ended" | "interaction_connected" | "first_audio_packet_sent" | "first_audio_packet_received" | "audio_interface_started" | "audio_interface_stopped" | "user_muted" | "user_unmuted" | "user_interrupted" | "state_changed" | "error";
/**
 * Typed properties for each telemetry event
 */
export interface TelemetryEventProperties {
    signed_url_requested: Record<string, never>;
    signed_url_received: {
        durationMs: number;
    };
    signed_url_failed: {
        error: string;
        durationMs: number;
    };
    ws_connecting: Record<string, never>;
    ws_connected: {
        durationMs: number;
    };
    ws_disconnected: {
        code?: number;
        reason?: string;
        wasClean?: boolean;
    };
    ws_error: {
        error: string;
    };
    network_offline: Record<string, never>;
    network_online: {
        offlineDurationMs?: number;
    };
    session_started: Record<string, never>;
    session_ended: {
        durationMs: number;
        initiatedBy: "user" | "agent" | "network" | "error";
        reason?: string;
    };
    interaction_connected: {
        interactionId: string;
    };
    first_audio_packet_sent: {
        latencyMs: number;
    };
    first_audio_packet_received: {
        latencyMs: number;
    };
    audio_interface_started: Record<string, never>;
    audio_interface_stopped: Record<string, never>;
    user_muted: Record<string, never>;
    user_unmuted: Record<string, never>;
    user_interrupted: Record<string, never>;
    state_changed: {
        from: string;
        to: string;
    };
    error: {
        type: string;
        message: string;
        code?: string;
    };
}
/**
 * A telemetry event emitted by the SDK
 */
export interface TelemetryEvent<K extends TelemetryEventName = TelemetryEventName> {
    /** Event name */
    name: K;
    /** Unix timestamp in milliseconds */
    timestamp: number;
    /** Reference ID (call SID) if available */
    sessionId?: string;
    /** Interaction ID if available */
    interactionId?: string;
    /** Event-specific properties */
    properties: K extends keyof TelemetryEventProperties ? TelemetryEventProperties[K] : Record<string, unknown>;
}
/**
 * Callback function for receiving telemetry events.
 *
 * @example
 * ```typescript
 * const agent = new ConversationAgent({
 *   // ... other options
 *   telemetryCallback: (event) => {
 *     // Send to New Relic
 *     if (typeof newrelic !== 'undefined') {
 *       newrelic.addPageAction(`sarvam_${event.name}`, {
 *         ...event.properties,
 *         sessionId: event.sessionId,
 *         interactionId: event.interactionId,
 *       });
 *     }
 *   }
 * });
 * ```
 */
export type TelemetryCallback = (event: TelemetryEvent) => void;
