import { InputSampleRate, InteractionType, OutputSampleRate } from "./types";
import { SarvamToolLanguageName } from "./language";
/**
 * Custom app overrides
 */
export interface CustomAppOverrides {
    agent_variables?: Record<string, any>;
    initial_language_name?: SarvamToolLanguageName;
    initial_bot_message?: string;
    initial_state_name?: string;
}
/**
 * Configuration used to start an interaction
 * This config is used to build the actual start message (ClientInteractionStartMsg)
 */
export interface InteractionConfig extends CustomAppOverrides {
    user_identifier_type: string;
    user_identifier: string;
    org_id: string;
    workspace_id: string;
    app_id: string;
    version?: number;
    interaction_type: InteractionType;
    /**
     * Input sample rate for audio sent to the server.
     * Supported values: 8000 or 16000 Hz.
     * Default: 16000 Hz.
     */
    input_sample_rate: InputSampleRate;
    /**
     * Output sample rate for audio received from the server.
     * Supported values: 16000 or 22050 Hz.
     */
    output_sample_rate: OutputSampleRate;
}
