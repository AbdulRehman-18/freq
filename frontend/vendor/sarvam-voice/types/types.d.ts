/**
 * Audio encoding types
 */
export declare enum AudioEncoding {
    LINEAR16 = "audio/wav"
}
/**
 * Supported input sample rates for audio sent to the server
 */
export declare const SUPPORTED_INPUT_SAMPLE_RATES: readonly [8000, 16000];
export type InputSampleRate = (typeof SUPPORTED_INPUT_SAMPLE_RATES)[number];
/**
 * Default input sample rate
 */
export declare const DEFAULT_INPUT_SAMPLE_RATE: InputSampleRate;
/**
 * @deprecated Use DEFAULT_INPUT_SAMPLE_RATE instead
 */
export declare const INPUT_SAMPLE_RATE: 16000;
/**
 * Supported output sample rates for audio received from the server
 */
export declare const SUPPORTED_OUTPUT_SAMPLE_RATES: readonly [16000, 22050];
export type OutputSampleRate = (typeof SUPPORTED_OUTPUT_SAMPLE_RATES)[number];
/**
 * Supported sample rates (alias for output sample rates for backward compatibility)
 * @deprecated Use SUPPORTED_OUTPUT_SAMPLE_RATES or SUPPORTED_INPUT_SAMPLE_RATES instead
 */
export declare const SUPPORTED_SAMPLE_RATES: readonly [16000, 22050];
/**
 * @deprecated Use InputSampleRate or OutputSampleRate instead
 */
export type SampleRate = InputSampleRate | OutputSampleRate;
/**
 * Validate input sample rate
 */
export declare function validateInputSampleRate(value: number): InputSampleRate;
/**
 * Validate output sample rate
 */
export declare function validateOutputSampleRate(value: number): OutputSampleRate;
/**
 * @deprecated Use validateInputSampleRate or validateOutputSampleRate instead
 */
export declare function validateSampleRate(value: number): SampleRate;
/**
 * Server message categories
 */
export declare enum ServerMsgCategory {
    MEDIA = "media",
    ACTION = "action",
    SYSTEM = "system",
    EVENT = "event"
}
/**
 * Message status
 */
export declare enum MsgStatus {
    PENDING = "pending",
    COMPLETED = "completed",
    FAILED = "failed"
}
/**
 * Client message categories
 */
export declare enum ClientMsgCategory {
    MEDIA = "media",
    ACTION = "action",
    SYSTEM = "system"
}
/**
 * Message origin
 */
export declare enum MsgOrigin {
    SERVER = "server",
    CLIENT = "client"
}
/**
 * Server message types
 */
export declare enum ServerMsgType {
    AUDIO_CHUNK = "server.media.audio_chunk",
    AUDIO = "server.media.audio",
    TEXT = "server.media.text",
    TEXT_CHUNK = "server.media.text_chunk",
    PING = "server.system.ping",
    INTERACTION_END = "server.action.interaction_end",
    INTERACTION_CONNECTED = "server.action.interaction_connected",
    USER_SPEECH_START = "server.event.user_speech_start",
    USER_SPEECH_END = "server.event.user_speech_end",
    USER_INTERRUPT = "server.event.user_interrupt",
    VARIABLE_UPDATE = "server.event.variable_update",
    LANGUAGE_CHANGE = "server.event.language_change",
    STATE_TRANSITION = "server.event.state_transition",
    TRANSCRIPTION = "server.event.transcription",
    KB_QUERY = "server.event.kb_query",
    TOOL_CALL = "server.event.tool_call"
}
/**
 * Client message types
 */
export declare enum ClientMsgType {
    AUDIO_CHUNK = "client.media.audio_chunk",
    TEXT = "client.media.text",
    TEXT_CHUNK = "client.media.text_chunk",
    AUDIO = "client.media.audio",
    INTERACTION_START = "client.action.interaction_start",
    INTERACTION_END = "client.action.interaction_end",
    VARIABLE_UPDATE = "client.action.variable_update",
    LANGUAGE_CHANGE = "client.action.language_change",
    STATE_TRANSITION = "client.action.state_transition",
    PONG = "client.system.pong"
}
/**
 * Interaction type
 */
export declare enum InteractionType {
    CHAT = "chat",
    CALL = "call"
}
/**
 * User identifier type
 */
export declare enum UserIdentifierType {
    PHONE_NUMBER = "phone_number",
    EMAIL = "email",
    CUSTOM = "custom",
    UNKNOWN = "unknown"
}
export type Platform = "browser" | "node" | "react-native";
/**
 * Role of the speaker in a transcript
 */
export declare enum Role {
    USER = "user",
    BOT = "bot"
}
