/**
 * Agent state tracking types
 */
/**
 * Possible states of the conversation agent
 */
export declare enum AgentState {
    /** Agent is not connected */
    IDLE = "idle",
    /** Agent is connecting to the server */
    CONNECTING = "connecting",
    /** Agent has connected but not yet ready */
    CONNECTED = "connected",
    /** Agent is listening for user input */
    LISTENING = "listening",
    /** Agent is speaking/responding */
    SPEAKING = "speaking",
    /** Agent encountered an error */
    ERROR = "error"
}
/**
 * Callback type for state changes
 */
export type StateCallback = (newState: AgentState, previousState: AgentState) => void;
