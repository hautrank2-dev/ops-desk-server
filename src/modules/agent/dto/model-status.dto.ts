// Response shape of Ollama `GET /api/tags` (only the fields we use).
export interface OllamaTagsResponse {
  models?: Array<{ name: string; model?: string }>;
}

export interface AgentModelStatus {
  model: string;
  // The Ollama server answered
  reachable: boolean;
  // The model has been pulled (present in /api/tags)
  installed: boolean;
  // Ready to use = reachable && installed
  ok: boolean;
  // Models currently available, to hint when `installed` is false
  available: string[];
  error?: string;
}
