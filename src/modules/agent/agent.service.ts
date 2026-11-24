import { Injectable } from '@nestjs/common';
import {
  HttpClient,
  HttpClientError,
  InjectHttpClient,
} from '@nestjs/http-client';
import { AgentChatDto } from './dto/chat.dto';
import { AgentModelStatus, OllamaTagsResponse } from './dto/model-status.dto';
import { Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { AiConversation, AiConversationDocument } from 'src/schemas';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

@Injectable()
export class AgentService {
  constructor(
    @InjectHttpClient('agent') private readonly agentHttpClient: HttpClient,
    private readonly configSvc: ConfigService,
    @InjectModel(AiConversation.name)
    private readonly conversationModel: Model<AiConversationDocument>,
  ) {}

  async streamChat(
    userId: string,
    dto: AgentChatDto,
    req: Request,
    res: Response,
  ) {
    const modelName = this.configSvc.getOrThrow<string>(
      'agent.model',
      'qwen3:4b',
    );
    const modelStatus = await this.checkModel(modelName);

    if (!modelStatus.ok) {
      throw new Error(
        `Model "${modelName}" is not available: ${modelStatus.error}`,
      );
    }

    const endpoint = '/v1/chat/completions';

    const writeEvent = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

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
        res.end();
        return;
      }
    } else {
      conversation = await this.conversationModel.create({
        userId,
        title: null,
        messages: [],
      });
    }
  }

  async checkHealth() {
    const checkRes = await this.agentHttpClient.get('');

    if (checkRes.status !== 200) {
      throw new Error('Agent service is not healthy');
    }

    return { status: 'ok' };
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
}

