import type { AiCard, AiMessage } from 'src/schemas';
import type { OllamaMessage } from './dto/ollama.dto';

// A card is all the user saw of a tool call, and only final messages are
// stored. Replaying the call lets the model resolve "assign the first one".
const replayCard = (card: AiCard): OllamaMessage[] => {
  let name: string;
  let args: Record<string, unknown>;
  let result: unknown;

  if (card.type === 'ticket_ranking') {
    name = 'present_ranking';
    args = card.data as Record<string, unknown>;
    result = { shown: true };
  } else if (card.type === 'user_choice') {
    name = 'assign_ticket';
    args = { code: (card.data as { ticket?: string }).ticket };
    result = card.data;
  } else {
    return [];
  }

  return [
    {
      role: 'assistant',
      content: '',
      tool_calls: [{ function: { name, arguments: args } }],
    },
    { role: 'tool', tool_name: name, content: JSON.stringify(result) },
  ];
};

// Also accepts conversations created by AiService: its tool_result turns are
// user messages without a string `content` or a displayText.
const toChatMessages = (message: AiMessage): OllamaMessage[] => {
  if (message.role === 'user') {
    const content =
      typeof message.content === 'string'
        ? message.content
        : message.displayText;
    return content ? [{ role: 'user', content }] : [];
  }

  const replayed = (message.cards ?? []).flatMap(replayCard);
  return message.displayText
    ? [...replayed, { role: 'assistant', content: message.displayText }]
    : replayed;
};

// Stored messages -> turns (a question and everything answering it), limited to
// the last `maxMessages` stored messages. A turn is kept or dropped as a whole,
// so a tool call is never separated from its result.
export const toHistoryTurns = (
  messages: AiMessage[],
  maxMessages: number,
): OllamaMessage[][] => {
  const visible = messages
    .map(toChatMessages)
    .filter(group => group.length > 0)
    .slice(-maxMessages);

  const turns: OllamaMessage[][] = [];
  for (const group of visible) {
    if (group[0].role === 'user') turns.push([...group]);
    else turns.at(-1)?.push(...group);
  }
  return turns;
};
