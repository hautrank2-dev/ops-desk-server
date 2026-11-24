import { UserRole } from 'src/schemas';

export type JwtPayload = {
  userId: string;
  username: string;
  token: string;
  role: UserRole;
  iat: number;
  exp: number;
};
