import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";

export const JWT_SECRET = process.env.JWT_SECRET || "hims-dev-secret-change-in-production";

interface JwtPayload {
  sub: string;
  username: string;
  role: string;
}

/**
 * Express middleware that verifies the JWT from the Authorization header.
 * Attaches `userId` and `userRole` to the request object.
 */
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Missing or invalid authorization header" });
    return;
  }

  const token = header.slice(7);
  try {
    const payload = jwt.verify(token, JWT_SECRET) as JwtPayload;
    (req as unknown as Record<string, unknown>).userId = payload.sub;
    (req as unknown as Record<string, unknown>).userRole = payload.role;
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
}

/**
 * Middleware that requires the user to have the "admin" role.
 * Must be applied after `requireAuth`.
 */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const role = (req as unknown as { userRole: string }).userRole;
  if (role !== "admin") {
    res.status(403).json({ error: "Admin access required" });
    return;
  }
  next();
}
