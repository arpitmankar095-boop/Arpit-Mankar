export enum AssistantStatus {
  IDLE = 'IDLE',
  AWAITING_WAKE_WORD = 'AWAITING_WAKE_WORD',
  LISTENING = 'LISTENING',
  PROCESSING = 'PROCESSING',
  SPEAKING = 'SPEAKING',
}

export interface Transcription {
    source: 'user' | 'assistant';
    text: string;
}
