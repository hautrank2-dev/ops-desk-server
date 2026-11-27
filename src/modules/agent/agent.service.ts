import { Injectable, Logger } from '@nestjs/common';
import {
  HttpClient,
  HttpClientError,
  HttpNetworkError,
  HttpResponseError,
  HttpTimeoutError,
  InjectHttpClient,
} from '@nestjs/http-client';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'crypto';
import type { Response } from 'express';
import { Model } from 'mongoose';
import type { Readable } from 'stream';
import {
  AiCard,
  AiConversation,
  AiConversationDocument,
  AiMessage,
  Asset,
  Item,
  Ticket,
  TicketComment,
  User,
} from 'src/schemas';
import { AI_TOOL_MAP, AI_TOOLS, AiToolDeps } from '../ai/tools';
import { AgentChatDto } from './dto/chat.dto';
import { AgentModelStatus, OllamaTagsResponse } from './dto/model-status.dto';
import {
  ChatRoundResult,
  OllamaChatChunk,
  OllamaMessage,
  OllamaTool,
  OllamaToolCall,
} from './dto/ollama.dto';
import { AGENT_SYSTEM_PROMPT } from './prompts/system';

// Max tool rounds per question; the last round sends no tools, so the model
// has to answer with text.
const MAX_TOOL_ROUNDS = 8;
const MAX_HISTORY_MESSAGES = 20;
// Ollama's default context is small and it truncates silently; the system
// prompt, tool schemas and ticket lists need more room.
const NUM_CTX = 8192;
// Thinking tokens count against this limit too
const NUM_PREDICT = 4096;
// Wait for the response headers (includes loading the model into memory)
const HEADERS_TIMEOUT_MS = 90_000;
// Whole question, all tool rounds included
const TOTAL_TIMEOUT_MS = 180_000;

type WriteEvent = (event: string, data: unknown) => void;

@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);
  private readonly toolDeps: AiToolDeps;

  constructor(
    @InjectHttpClient('agent') private readonly agentHttpClient: HttpClient,
    private readonly configSvc: ConfigService,
    @InjectModel(AiConversation.name)
    private readonly conversationModel: Model<AiConversationDocument>,
    @InjectModel(Ticket.name) ticketModel: Model<Ticket>,
    @InjectModel(TicketComment.name) commentModel: Model<TicketComment>,
    @InjectModel(User.name) userModel: Model<User>,
    @InjectModel(Asset.name) assetModel: Model<Asset>,
    @InjectModel(Item.name) itemModel: Model<Item>,
  ) {
    this.toolDeps = {
      ticketModel,
      commentModel,
      userModel,
      assetModel,
      itemModel,
    };
  }

  // SSE: meta (conversationId) -> (thinking | text | tool | card)* ->
  // done (usage) | error. Same contract as AiService.streamChat.
  // The controller has already sent the headers, so every failure must be
  // reported as an `error` event instead of being thrown.
  async streamChat(
    userId: string,
    dto: AgentChatDto,
    res: Response,
  ): Promise<void> {
    const writeEvent: WriteEvent = (event, data) => {
      if (res.writableEnded || res.destroyed) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    // `res` (not `req`) closes when the client disconnects mid-response
    const clientAbort = new AbortController();
    const onClientClose = () => clientAbort.abort();
    res.on('close', onClientClose);
    const signal = AbortSignal.any([
      clientAbort.signal,
      AbortSignal.timeout(TOTAL_TIMEOUT_MS),
    ]);

    try {
      const modelName = this.getModelName();
      const modelStatus = await this.checkModel(modelName);
      if (!modelStatus.ok) {
        writeEvent('error', {
          message: `Model "${modelName}" is not available: ${modelStatus.error}`,
        });
        return;
      }

      let conversation: AiConversationDocument | null;
      if (dto.conversationId) {
        conversation = await this.conversationModel.findOne({
          _id: dto.conversationId,
          userId,
        });
        if (!conversation) {
          writeEvent('error', {
            message:
              'Cannot find conversation with the provided ID for this user.',
          });
          return;
        }
      } else {
        conversation = await this.conversationModel.create({
          userId,
          title: null,
          messages: [],
        });
      }

      writeEvent('meta', { conversationId: String(conversation._id) });

      const contextLines = [`Current datetime: ${new Date().toISOString()}`];
      if (dto.context?.route) contextLines.push(`Page: ${dto.context.route}`);
      if (dto.context?.ticketId)
        contextLines.push(`Ticket: ${dto.context.ticketId}`);
      const userContent = `${contextLines.join('\n')}\n\n${dto.message}`;

      const messages: OllamaMessage[] = [
        { role: 'system', content: AGENT_SYSTEM_PROMPT },
        ...this.toHistory(conversation.messages),
        { role: 'user', content: userContent },
      ];
      const userMessage: AiMessage = {
        role: 'user',
        content: userContent,
        displayText: dto.message,
        createdAt: new Date(),
      };

      const tools = this.getOllamaTool();
      const usage = { input_tokens: 0, output_tokens: 0 };
      const texts: string[] = [];
      const cards: AiCard[] = [];

      for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
        const turn = await this.chatRound(
          {
            model: modelName,
            messages,
            tools: round === MAX_TOOL_ROUNDS ? undefined : tools,
          },
          signal,
          writeEvent,
        );
        usage.input_tokens += turn.inputTokens;
        usage.output_tokens += turn.outputTokens;
        if (turn.message.content) texts.push(turn.message.content);
        messages.push(turn.message);

        if (turn.doneReason === 'length') {
          writeEvent('error', {
            message: 'The answer was cut off because it is too long.',
          });
        }

        const toolCalls = turn.message.tool_calls ?? [];
        if (!toolCalls.length) break;

        // One at a time: a small model may repeat a write tool in one turn
        for (const call of toolCalls) {
          signal.throwIfAborted();
          const { content, card } = await this.runTool(
            call,
            userId,
            writeEvent,
          );
          if (card) cards.push(card);
          messages.push({
            role: 'tool',
            tool_name: call.function.name,
            content,
          });
        }
      }

      const answer = texts.join('\n\n').trim();
      if (!answer && !cards.length) {
        writeEvent('error', { message: 'The model returned an empty answer.' });
        writeEvent('done', { usage });
        return;
      }

      // Only the question and the final answer are stored (plain strings, so
      // the same conversation stays readable by /ai endpoints).
      conversation.messages.push(userMessage, {
        role: 'assistant',
        content: answer || '(card shown to the user)',
        displayText: answer,
        cards: cards.length ? cards : undefined,
        createdAt: new Date(),
      });
      conversation.title ??= dto.message.trim().slice(0, 60);
      await conversation.save();

      writeEvent('done', { usage });
    } catch (error) {
      if (clientAbort.signal.aborted) return;
      this.logger.error(error instanceof Error ? error.stack : String(error));
      writeEvent('error', { message: this.describeError(error) });
    } finally {
      res.off('close', onClientClose);
      res.end();
    }
  }

  checkHealth(): Promise<AgentModelStatus> {
    return this.checkModel(this.getModelName());
  }

  // Checks that Ollama is up and `modelName` has been pulled (GET /api/tags).
  // Never throws: returns a status so the caller decides how to handle it.
  // A name without a tag (e.g. "qwen3") is treated as "qwen3:latest", like Ollama.
  async checkModel(modelName: string): Promise<AgentModelStatus> {
    const status: AgentModelStatus = {
      model: modelName,
      reachable: false,
      installed: false,
      ok: false,
      available: [],
    };

    try {
      const res =
        await this.agentHttpClient.get<OllamaTagsResponse>('/api/tags');
      status.reachable = true;
      status.available = (res.data.models ?? []).map(m => m.name);

      const wanted = modelName.includes(':')
        ? modelName
        : `${modelName}:latest`;
      status.installed = status.available.includes(wanted);
      status.ok = status.installed;

      if (!status.installed) {
        status.error = `Model "${modelName}" is not installed. Run: ollama pull ${modelName}`;
      }
    } catch (error) {
      status.error =
        error instanceof HttpClientError
          ? `Cannot connect to Agent: ${error.message}`
          : error instanceof Error
            ? error.message
            : 'Unknown error';
    }

    return status;
  }

  private getModelName(): string {
    return this.configSvc.getOrThrow<string>('agent.model');
  }

  // One call to /api/chat: forwards the deltas to the client and returns the
  // assembled assistant message.
  private async chatRound(
    body: { model: string; messages: OllamaMessage[]; tools?: OllamaTool[] },
    signal: AbortSignal,
    writeEvent: WriteEvent,
  ): Promise<ChatRoundResult> {
    const response = await this.agentHttpClient.post('/api/chat', {
      json: {
        ...body,
        stream: true,
        // `false` makes qwen3 leak its reasoning into `content`
        think: true,
        options: { num_ctx: NUM_CTX, num_predict: NUM_PREDICT },
      },
      responseType: 'stream',
      timeout: HEADERS_TIMEOUT_MS,
      signal,
    });

    let content = '';
    let thinking = '';
    const toolCalls: OllamaToolCall[] = [];

    for await (const chunk of this.readNdjson(response.data)) {
      if (chunk.error) throw new Error(chunk.error);

      const delta = chunk.message;
      if (delta?.thinking) {
        thinking += delta.thinking;
        writeEvent('thinking', { text: delta.thinking });
      }
      if (delta?.content) {
        content += delta.content;
        writeEvent('text', { text: delta.content });
      }
      if (delta?.tool_calls) toolCalls.push(...delta.tool_calls);

      if (chunk.done) {
        const message: OllamaMessage = {
          role: 'assistant',
          content,
          thinking: thinking || undefined,
          tool_calls: toolCalls.length ? toolCalls : undefined,
        };
        return {
          message,
          doneReason: chunk.done_reason,
          inputTokens: chunk.prompt_eval_count ?? 0,
          outputTokens: chunk.eval_count ?? 0,
        };
      }
    }

    throw new Error('The AI response ended unexpectedly.');
  }

  // A network chunk may hold several lines or only part of one
  private async *readNdjson(stream: Readable): AsyncGenerator<OllamaChatChunk> {
    const decoder = new TextDecoder();
    let buffer = '';

    for await (const chunk of stream) {
      buffer += decoder.decode(chunk as Uint8Array, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim()) yield JSON.parse(line) as OllamaChatChunk;
      }
    }
    if (buffer.trim()) yield JSON.parse(buffer) as OllamaChatChunk;
  }

  // Stored messages -> plain chat messages. Also accepts conversations created
  // by AiService: its tool_result turns have an empty displayText.
  private toHistory(messages: AiMessage[]): OllamaMessage[] {
    return messages
      .map(m => ({
        role: m.role,
        content:
          m.role === 'user' && typeof m.content === 'string'
            ? m.content
            : m.displayText,
      }))
      .filter(m => !!m.content)
      .slice(-MAX_HISTORY_MESSAGES);
  }

  // Same tools as the Claude assistant, in Ollama's function format
  private getOllamaTool(): OllamaTool[] {
    return AI_TOOLS.map(({ definition }) => ({
      type: 'function',
      function: {
        name: definition.name,
        description: definition.description,
        parameters: definition.input_schema,
      },
    }));
  }

  private async runTool(
    call: OllamaToolCall,
    userId: string,
    writeEvent: WriteEvent,
  ): Promise<{ content: string; card?: AiCard }> {
    const id = randomUUID();
    const { name } = call.function;
    const fail = (message: string) => {
      writeEvent('tool', { id, name, status: 'error' });
      return { content: `Error: ${message}` };
    };

    const tool = AI_TOOL_MAP.get(name);
    if (!tool) return fail(`Unknown tool: ${name}`);
    writeEvent('tool', { id, name, status: 'running' });

    // The schemas expect `null` for unused filters; local models tend to omit
    // those keys instead.
    const args = { ...call.function.arguments };
    const { properties = {} } = tool.definition.input_schema as {
      properties?: Record<string, unknown>;
    };
    for (const key of Object.keys(properties)) args[key] ??= null;

    const parsed = tool.input.safeParse(args);
    if (!parsed.success) return fail(`Invalid input: ${parsed.error.message}`);

    try {
      const output = await tool.run(parsed.data, { ...this.toolDeps, userId });
      writeEvent('tool', { id, name, status: 'done' });
      const card: AiCard | undefined = tool.card
        ? { type: tool.card, data: parsed.data }
        : tool.toCard?.(output);
      if (card) writeEvent('card', card);
      return { content: JSON.stringify(output), card };
    } catch (error) {
      return fail(error instanceof Error ? error.message : 'Tool failed');
    }
  }

  private describeError(error: unknown): string {
    if (
      error instanceof HttpTimeoutError ||
      (error instanceof Error && error.name === 'TimeoutError')
    ) {
      return 'The AI service took too long to answer, please try again.';
    }
    if (error instanceof HttpNetworkError) {
      return 'Cannot connect to the AI service, please try again.';
    }
    if (error instanceof HttpResponseError) {
      return `AI service error (HTTP ${error.status}).`;
    }
    return 'Unexpected error while generating the answer.';
  }
}
