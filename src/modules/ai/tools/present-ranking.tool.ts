import { Types } from 'mongoose';
import { z } from 'zod';
import { AiTool } from './types';

const input = z.object({
  title: z.string(),
  items: z.array(
    z.object({
      ticketId: z.string(),
      code: z.string(),
      title: z.string(),
      priority: z.string(),
      status: z.string(),
      score: z.number(),
      reasons: z.array(z.string()),
    }),
  ),
});

export type TicketRankingCard = z.infer<typeof input>;

type RankingResult = TicketRankingCard & {
  shown: boolean;
  // Mã model đưa vào nhưng không có trong DB
  notFound?: string[];
  error?: string;
};

// Model gọi tool này để giao danh sách xếp hạng dạng có cấu trúc; server phát
// sự kiện `card` cho client render TicketRankingCard. Model chỉ quyết định thứ
// tự, điểm và lý do: id, mã, tiêu đề, priority, status luôn lấy từ DB vì model
// (nhất là model nhỏ) có thể chép sai hoặc bịa.
export const presentRankingTool: AiTool<typeof input> = {
  input,
  definition: {
    name: 'present_ranking',
    description:
      'Show a ranked list of tickets to the user as an interactive card. Call it ONCE, after gathering data, whenever the answer is a ranking or prioritised list of tickets. Use only ticket ids and codes returned by other tools; tickets that do not exist are left out. score is 0-100 (higher = harder and more urgent); reasons are 1-3 short phrases in the user language.',
    strict: true,
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'items'],
      properties: {
        title: { type: 'string' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: [
              'ticketId',
              'code',
              'title',
              'priority',
              'status',
              'score',
              'reasons',
            ],
            properties: {
              ticketId: { type: 'string' },
              code: { type: 'string' },
              title: { type: 'string' },
              priority: { type: 'string' },
              status: { type: 'string' },
              score: { type: 'integer' },
              reasons: { type: 'array', items: { type: 'string' } },
            },
          },
        },
      },
    } as never,
  },
  toCard: output => {
    const { shown, title, items } = output as RankingResult;
    return shown
      ? { type: 'ticket_ranking', data: { title, items } }
      : undefined;
  },
  async run({ title, items }, { ticketModel }): Promise<RankingResult> {
    const normalize = (code: string) => code.trim().toUpperCase();
    const tickets = await ticketModel
      .find({
        $or: [
          { code: { $in: items.map(i => normalize(i.code)) } },
          {
            _id: {
              $in: items
                .map(i => i.ticketId)
                .filter(id => Types.ObjectId.isValid(id)),
            },
          },
        ],
      })
      .select('code title priority status')
      .lean();
    const byCode = new Map(tickets.map(t => [t.code, t]));
    const byId = new Map(tickets.map(t => [String(t._id), t]));

    const ranked = new Map<string, TicketRankingCard['items'][number]>();
    const notFound: string[] = [];
    for (const item of items) {
      // Mã ưu tiên hơn id: chuỗi id 24 ký tự dễ bị chép sai
      const ticket =
        byCode.get(normalize(item.code)) ?? byId.get(item.ticketId);
      if (!ticket) {
        notFound.push(item.code);
        continue;
      }
      const ticketId = String(ticket._id);
      if (ranked.has(ticketId)) continue;
      ranked.set(ticketId, {
        ticketId,
        code: ticket.code,
        title: ticket.title,
        priority: ticket.priority,
        status: ticket.status,
        score: Math.max(0, Math.min(100, Math.round(item.score))),
        reasons: item.reasons,
      });
    }

    return {
      shown: ranked.size > 0,
      title,
      items: [...ranked.values()],
      ...(notFound.length ? { notFound } : {}),
      ...(ranked.size
        ? {}
        : {
            error:
              'None of these tickets exist. Use codes returned by search_tickets.',
          }),
    };
  },
};
