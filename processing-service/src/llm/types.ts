// LLM Client abstraction types for the AI Recruitment Platform

export interface LLMPrompt {
  system: string;
  user: string;
}

export type JSONSchema = Record<string, unknown>;

export interface LLMClient {
  complete<T>(prompt: LLMPrompt, schema: JSONSchema): Promise<T>;
  embed(text: string): Promise<number[]>;
}
