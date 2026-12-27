/**
 * Message types index - exports all message types and utilities
 */
export * from "./base";
export * from "./types";
export * from "./text";
export * from "./audio";
export * from "./events";
export * from "./actions";
export * from "./system";
export * from "./config";
export * from "./state";
export * from "./errors";
export * from "./telemetry";
import { ServerTextChunkMsg, ServerTextMsg, ServerTranscriptMsg } from "./text";
import { ServerAudioChunkMsg } from "./audio";
import { ServerInteractionEndEvent, ServerInteractionConnectedEvent, ServerUserInterruptEvent } from "./events";
import { ServerPingMsg } from "./system";
/**
 * Union type for all server messages
 */
export type ServerMsg = ServerTextChunkMsg | ServerTextMsg | ServerTranscriptMsg | ServerAudioChunkMsg | ServerUserInterruptEvent | ServerInteractionConnectedEvent | ServerInteractionEndEvent | ServerPingMsg;
/**
 * Union type for all client messages
 */
export type ClientMsg = import("./text").ClientTextChunkMsg | import("./text").ClientTextMsg | import("./audio").ClientAudioChunkMsg | import("./audio").ClientAudioMsg | import("./actions").ClientInteractionStartMsg | import("./actions").ClientInteractionEndMsg | import("./system").ClientPongMsg;
