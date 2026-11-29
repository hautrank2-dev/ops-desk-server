import type { OllamaMessage, OllamaTool } from './dto/ollama.dto';

// Ollama has no tokenizer endpoint and truncates an oversized prompt silently,
// so sizes are estimated, on the high side for English text and JSON.
const CHARS_PER_TOKEN = 3;
// What is left of a tool result that has to be cut
const MIN_TOOL_RESULT_CHARS = 600;
export const TRUNCATED_NOTE =
  '\n[Result cut off: too long. Use narrower filters or a smaller limit.]';

export const estimateTokens = (value: unknown): number =>
  Math.ceil(JSON.stringify(value).length / CHARS_PER_TOKEN);

const sizeOf = (messages: OllamaMessage[]) =>
  messages.reduce((sum, message) => sum + estimateTokens(message), 0);

// Shrinks the current question's messages to `budget`: old reasoning goes
// first, then tool results are cut, oldest first.
const shrink = (messages: OllamaMessage[], budget: number) => {
  if (sizeOf(messages) <= budget) return messages;

  const lastAssistant = messages.map(m => m.role).lastIndexOf('assistant');
  const result = messages.map((message, index) =>
    message.thinking && index !== lastAssistant
      ? { ...message, thinking: undefined }
      : message,
  );

  for (let i = 0; i < result.length; i++) {
    const over = sizeOf(result) - budget;
    if (over <= 0) break;

    const { role, content } = result[i];
    if (role !== 'tool') continue;
    const keep = Math.max(
      MIN_TOOL_RESULT_CHARS,
      content.length - over * CHARS_PER_TOKEN - TRUNCATED_NOTE.length,
    );
    if (keep + TRUNCATED_NOTE.length >= content.length) continue;
    result[i] = {
      ...result[i],
      content: content.slice(0, keep) + TRUNCATED_NOTE,
    };
  }
  return result;
};

// The messages to send: system prompt, as many recent history turns as fit,
// then the current question. The input arrays are not modified.
export const fitContext = ({
  system,
  history,
  current,
  tools,
  maxTokens,
}: {
  system: OllamaMessage;
  history: OllamaMessage[][];
  current: OllamaMessage[];
  tools?: OllamaTool[];
  maxTokens: number;
}): OllamaMessage[] => {
  const available =
    maxTokens - estimateTokens(system) - estimateTokens(tools ?? []);

  // Room is held for the previous turn (follow-ups refer to it) unless it is
  // too big to be worth cutting the current results for.
  const previous = sizeOf(history.at(-1) ?? []);
  const reserved = previous <= available / 3 ? previous : 0;
  const fitted = shrink(current, available - reserved);

  let room = available - sizeOf(fitted);
  let first = history.length;
  while (first > 0 && sizeOf(history[first - 1]) <= room) {
    room -= sizeOf(history[--first]);
  }

  return [system, ...history.slice(first).flat(), ...fitted];
};
