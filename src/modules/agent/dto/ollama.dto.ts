// Shapes of Ollama `POST /api/chat` (only the fields we use).
export interface OllamaToolCall {
  function: { name: string; arguments: Record<string, unknown> };
}

export interface OllamaMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  // Reasoning, returned separately from `content` when `think: true`
  thinking?: string;
  tool_calls?: OllamaToolCall[];
  // Only on `role: 'tool'` messages
  tool_name?: string;
}

export interface OllamaTool {
  type: 'function';
  function: { name: string; description?: string; parameters: unknown };
}

// One NDJSON line of a `stream: true` response
export interface OllamaChatChunk {
  message?: OllamaMessage;
  done: boolean;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
}
