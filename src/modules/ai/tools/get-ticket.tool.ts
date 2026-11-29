import { Types } from 'mongoose';
import { z } from 'zod';
import { Ticket, TicketComment } from 'src/schemas';
import { AiTool } from './types';
import { daysBetween } from './shared';

const input = z.object({
  ticketId: z.string().nullable(),
  code: z.string().nullable(),
});

type Named = { name?: string } | null;

type LeanTicket = Omit<Ticket, 'assigneeId' | 'createdBy'> & {
  _id: Types.ObjectId;
  assigneeId: Named;
  createdBy: Named;
  createdAt: Date;
  updatedAt: Date;
};

type LeanComment = Omit<TicketComment, 'createdBy'> & {
  createdBy: Named;
  createdAt: Date;
};

const MAX_COMMENTS = 40;
// The whole thread has to fit a local model's context next to everything else
const MAX_COMMENT_CHARS = 1000;
const MAX_THREAD_CHARS = 8000;

const clip = (text: string) =>
  text.length > MAX_COMMENT_CHARS
    ? `${text.slice(0, MAX_COMMENT_CHARS)}… (cut)`
    : text;

// Takes comments newest first, keeps the latest ones that fit (they say where
// the ticket stands now) and returns them in chronological order.
const toThread = (newestFirst: LeanComment[]) => {
  const thread: {
    by: string | null;
    at: Date;
    depth: number;
    content: string;
    images: number;
  }[] = [];
  let chars = 0;
  for (const c of newestFirst) {
    const content = clip(c.content);
    chars += content.length;
    if (chars > MAX_THREAD_CHARS) break;
    thread.unshift({
      by: c.createdBy?.name ?? null,
      at: c.createdAt,
      depth: c.depth,
      content,
      images: c.imgUrls?.length ?? 0,
    });
  }
  return thread;
};

export const getTicketTool: AiTool<typeof input> = {
  input,
  definition: {
    name: 'get_ticket',
    description:
      'Get full detail of one ticket by id or by code (e.g. OPS-000123): description, cause, note, asset items, image count, and the comment thread in chronological order. A long thread only includes the latest comments; commentCount is the total.',
    strict: true,
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: ['ticketId', 'code'],
      properties: {
        ticketId: { type: ['string', 'null'] },
        code: { type: ['string', 'null'] },
      },
    } as never,
  },
  async run({ ticketId, code }, { ticketModel, commentModel }) {
    const filter =
      ticketId && Types.ObjectId.isValid(ticketId)
        ? { _id: ticketId }
        : code
          ? { code: code.trim().toUpperCase() }
          : null;
    if (!filter) return { error: 'Provide ticketId or code.' };

    const t = await ticketModel
      .findOne(filter)
      .populate([
        { path: 'assigneeId', select: 'name' },
        { path: 'createdBy', select: 'name' },
        { path: 'assetItemIds', select: 'code name serialNumber status' },
      ])
      .lean<LeanTicket>();
    if (!t) return { error: 'Ticket not found.' };

    const commentFilter = { ticketId: t._id, isDeleted: false };
    const [commentCount, newest] = await Promise.all([
      commentModel.countDocuments(commentFilter),
      commentModel
        .find(commentFilter)
        .sort({ createdAt: -1 })
        .limit(MAX_COMMENTS)
        .populate({ path: 'createdBy', select: 'name' })
        .lean<LeanComment[]>(),
    ]);
    const comments = toThread(newest);

    return {
      id: String(t._id),
      code: t.code,
      title: t.title,
      description: t.description ?? null,
      type: t.type,
      priority: t.priority,
      status: t.status,
      cause: t.cause ?? null,
      note: t.note ?? null,
      assignee: t.assigneeId?.name ?? null,
      createdBy: t.createdBy?.name ?? null,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      dueAt: t.dueAt ?? null,
      closedAt: t.closedAt ?? null,
      daysOpen: daysBetween(t.createdAt),
      imageCount: t.imageUrls?.length ?? 0,
      assetItems: t.assetItemIds ?? [],
      commentCount,
      ...(comments.length < commentCount
        ? {
            commentsNote: `Only the latest ${comments.length} of ${commentCount} comments are listed.`,
          }
        : {}),
      comments,
    };
  },
};
