import type { Request } from "express";

export function singleRouteParam(value: unknown): string {
  return typeof value === "string" ? value : "";
}

type RequestUser = { id?: unknown; _id?: unknown };

function requestUser(req: Request): RequestUser | undefined {
  const user = (req as unknown as { user?: unknown }).user;
  return user && typeof user === "object" ? user as RequestUser : undefined;
}

export function requestObjectId(req: Request): unknown {
  return requestUser(req)?._id;
}

export function requestUserId(req: Request): string {
  const user = requestUser(req);
  return String(user?.id || user?._id || "");
}
