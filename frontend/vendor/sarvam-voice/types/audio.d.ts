import { ClientMsgBase, ServerMsgBase } from "./base";
import { AudioEncoding, ClientMsgType, InputSampleRate, MsgStatus, OutputSampleRate, ServerMsgType } from "./types";
/**
 * Client audio chunk message
 */
export interface ClientAudioChunkMsg extends ClientMsgBase {
    type: ClientMsgType.AUDIO_CHUNK;
    audio_base64: string;
    format: AudioEncoding;
    sample_rate: InputSampleRate;
}
/**
 * Client audio message
 */
export interface ClientAudioMsg extends ClientMsgBase {
    type: ClientMsgType.AUDIO;
    audio_base64: string;
    format: AudioEncoding;
    sample_rate: InputSampleRate;
}
/**
 * Server audio chunk message
 */
export interface ServerAudioChunkMsg extends ServerMsgBase {
    type: ServerMsgType.AUDIO_CHUNK;
    audio_base64: string;
    format: AudioEncoding;
    sample_rate?: OutputSampleRate;
    status: MsgStatus;
}
/**
 * Audio data type - Uint8Array works in both Node.js and browser environments
 * Node.js Buffer extends Uint8Array, so it's compatible
 */
export type AudioData = Uint8Array;
/**
 * Direction of audio: input (microphone) or output (server response)
 */
export type AudioDirection = "input" | "output";
/**
 * Audio level stats derived from PCM data.
 * Values are normalized to 0..1 (RMS/peak) and dBFS (negative).
 */
export type AudioLevel = {
    direction: AudioDirection;
    rms: number;
    peak: number;
    db: number;
    sampleRate: number;
};
export type AudioLevelCallback = (level: AudioLevel) => void;
/**
 * @deprecated Use AudioLevel instead
 */
export type InputAudioLevel = {
    rms: number;
    peak: number;
    db: number;
    frameCount: number;
    sampleRate: number;
};
/**
 * @deprecated Use AudioLevelCallback instead
 */
export type InputAudioLevelCallback = (level: InputAudioLevel) => void;
/**
 * Asynchronous AudioInterface for handling audio input and output
 * Use this interface with AsyncSamvaadAgent (asynchronous conversation)
 */
export interface AsyncAudioInterface {
    /**
     * Starts the audio interface.
     * Called one time before the conversation starts.
     * The `input_callback` should be called regularly with input audio chunks from
     * the user. The audio should be in 16-bit PCM mono format. Recommended
     * chunk size is around 20 milliseconds.
     *
     * @param inputCallback - Asynchronous callback to send audio chunks to the server.
     *   Takes audio data (bytes) and frame count (int) as parameters.
     *   This callback is provided by the AsyncSamvaadAgent Class.
     *   This callback takes the bytes and sends it to the server
     */
    start(inputCallback: (audioData: AudioData, frameCount: number) => Promise<void>): Promise<void>;
    /**
     * Stops the audio interface.
     * Called one time after the conversation ends. Should clean up any resources
     * used by the audio interface and stop any audio streams. Do not call the
     * `inputCallback` from `start` after this method is called.
     */
    stop(): Promise<void>;
    /**
     * Output audio to the user.
     * The `audio` input is in 16-bit PCM mono format. Implementations can
     * choose to do additional buffering. This method should return quickly and must
     * not block the event loop.
     *
     * @param audio - Audio data in 16-bit PCM mono format
     * @param sampleRate - Sample rate of the audio in Hz (e.g., 16000, 8000)
     */
    output(audio: AudioData, sampleRate?: number): Promise<void>;
    /**
     * Interruption signal to stop any audio output.
     * User has interrupted the agent and all previously buffered audio output should
     * be stopped.
     *
     * Implementations may return void or Promise<void>. Callers should await
     * if they need to ensure the interrupt completes before proceeding.
     */
    interrupt(): void | Promise<void>;
}
