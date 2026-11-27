import { TicketStatus } from 'src/schemas';

export const OPEN_STATUSES = [
  TicketStatus.New,
  TicketStatus.Assigned,
  TicketStatus.Doing,
  TicketStatus.Waiting,
];

// Strict tool schema không cho `enum` đi cùng `type: [..., 'null']` — enum
// nullable phải viết bằng anyOf.
export const nullableEnum = (values: string[], description?: string) => ({
  anyOf: [{ type: 'string', enum: values }, { type: 'null' }],
  ...(description ? { description } : {}),
});

export const nullableEnumArray = (values: string[], description?: string) => ({
  anyOf: [
    { type: 'array', items: { type: 'string', enum: values } },
    { type: 'null' },
  ],
  ...(description ? { description } : {}),
});

// A small model tends to count the listed rows instead of reading `total`, so a
// cut-off result says it in words.
export const truncatedNote = (total: number, returned: number) =>
  returned < total
    ? {
        note: `${total} records match; only ${returned} are listed here. The count is ${total}.`,
      }
    : {};

const DAY_MS = 24 * 60 * 60 * 1000;

export const daysBetween = (from: Date | undefined, to = new Date()) =>
  from ? Math.floor((to.getTime() - new Date(from).getTime()) / DAY_MS) : null;
