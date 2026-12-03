import { type StreamingAsrRequest } from "./asr";
import { OPENAI_REALTIME_WHISPER_MODEL_ID } from "./openai-models";
import { getProviderLanguageHint } from "./provider-language";
import {
  getOpenAiRealtimeTranscriptionDelay,
  type OpenAiRealtimeTranscriptionDelay
} from "./realtime-latency";

/**
 * Strictly typed payload for OpenAI's GA realtime transcription session.
 * `gpt-realtime-whisper` rejects `prompt` and requires omitting `turn_detection`
 * (VoxType commits audio manually when the hotkey releases).
 */
export interface OpenAiRealtimeSessionUpdate {
  type: "session.update";
  session: {
    type: "transcription";
    audio: {
      input: {
        format: {
          type: "audio/pcm";
          rate: 24000;
        };
        turn_detection?: never;
        transcription: {
          model: typeof OPENAI_REALTIME_WHISPER_MODEL_ID;
          language: string | undefined;
          delay: OpenAiRealtimeTranscriptionDelay;
          prompt?: never;
        };
      };
    };
  };
}

export function buildOpenAiRealtimeSessionUpdate(
  language: StreamingAsrRequest["language"],
  latencyPreset: StreamingAsrRequest["latencyPreset"]
): OpenAiRealtimeSessionUpdate {
  const languageHint = getProviderLanguageHint("openai", language);

  return {
    type: "session.update",
    session: {
      type: "transcription",
      audio: {
        input: {
          format: {
            type: "audio/pcm",
            rate: 24000
          },
          transcription: {
            model: OPENAI_REALTIME_WHISPER_MODEL_ID,
            language: languageHint.parameterValue ?? undefined,
            delay: getOpenAiRealtimeTranscriptionDelay(latencyPreset)
          }
        }
      }
    }
  };
}
