import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import prisma from "../lib/prisma.js";
import { JWT_SECRET, requireAuth, requireAdmin } from "../lib/auth.js";

const router = Router();

// POST /api/auth/login
router.post("/login", async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    res.status(400).json({ error: "Username and password are required" });
    return;
  }

  const user = await prisma.user.findUnique({ where: { username } });

  if (!user || !user.active) {
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }

  const valid = await bcrypt.compare(password, user.password);
  if (!valid) {
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }

  const token = jwt.sign(
    { sub: user.id, username: user.username, role: user.role },
    JWT_SECRET,
    { expiresIn: "7d" }
  );

  res.json({
    token,
    user: {
      id: user.id,
      username: user.username,
      full_name: user.fullName,
      role: user.role,
      active: user.active,
      created_at: user.createdAt.toISOString(),
    },
  });
});

// POST /api/auth/signup — public self-registration (creates staff user)
router.post("/signup", async (req, res) => {
  const { username, password, full_name } = req.body;

  if (!username || !password || !full_name) {
    res.status(400).json({ error: "username, password, and full_name are required" });
    return;
  }

  if (password.length < 6) {
    res.status(400).json({ error: "Password must be at least 6 characters" });
    return;
  }

  const existing = await prisma.user.findUnique({ where: { username } });
  if (existing) {
    res.status(409).json({ error: "Username already taken" });
    return;
  }

  const hashed = await bcrypt.hash(password, 12);
  const user = await prisma.user.create({
    data: {
      username,
      password: hashed,
      fullName: full_name,
      role: "staff",
    },
  });

  const token = jwt.sign(
    { sub: user.id, username: user.username, role: user.role },
    JWT_SECRET,
    { expiresIn: "7d" }
  );

  res.status(201).json({
    token,
    user: {
      id: user.id,
      username: user.username,
      full_name: user.fullName,
      role: user.role,
      active: user.active,
      created_at: user.createdAt.toISOString(),
    },
  });
});

// POST /api/auth/register  (admin-only)
router.post("/register", requireAuth, requireAdmin, async (req, res) => {
  const { username, password, full_name, role } = req.body;

  if (!username || !password || !full_name) {
    res.status(400).json({ error: "username, password, and full_name are required" });
    return;
  }

  const existing = await prisma.user.findUnique({ where: { username } });
  if (existing) {
    res.status(409).json({ error: "Username already taken" });
    return;
  }

  const hashed = await bcrypt.hash(password, 12);
  const user = await prisma.user.create({
    data: {
      username,
      password: hashed,
      fullName: full_name,
      role: role ?? "staff",
    },
  });

  res.status(201).json({
    id: user.id,
    username: user.username,
    full_name: user.fullName,
    role: user.role,
    active: user.active,
    created_at: user.createdAt.toISOString(),
  });
});

// GET /api/auth/me — get current user from token
router.get("/me", requireAuth, async (req, res) => {
  const userId = (req as unknown as { userId: string }).userId;
  const user = await prisma.user.findUnique({ where: { id: userId } });

  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  res.json({
    id: user.id,
    username: user.username,
    full_name: user.fullName,
    role: user.role,
    active: user.active,
    created_at: user.createdAt.toISOString(),
  });
});

// POST /api/auth/seed — creates default admin if no users exist (first-run only)
router.post("/seed", async (_req, res) => {
  const count = await prisma.user.count();
  if (count > 0) {
    res.status(400).json({ error: "Users already exist" });
    return;
  }

  const hashed = await bcrypt.hash("admin123", 12);
  const admin = await prisma.user.create({
    data: {
      username: "admin",
      password: hashed,
      fullName: "System Administrator",
      role: "admin",
    },
  });

  res.status(201).json({
    message: "Default admin created",
    username: admin.username,
    password: "admin123",
  });
});

export default router;
