import { beforeEach, describe, expect, it, vi } from "vitest";

// `identity.ts` es un módulo de servidor: se neutralizan `server-only` y la
// base de datos. Las funciones bajo prueba son reglas puras o transacciones
// cuyo cliente se sustituye por un doble.
vi.mock("server-only", () => ({}));

const activityMock = vi.hoisted(() => ({ recordActivity: vi.fn() }));

const prismaMock = vi.hoisted(() => ({
  invitation: { findUnique: vi.fn(), updateMany: vi.fn() },
  user: { findUnique: vi.fn() },
  membership: { upsert: vi.fn() },
  $transaction: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/prisma-client", () => ({ prisma: prismaMock }));
vi.mock("@/server/safety/activity", () => activityMock);

import {
  INVITATION_TTL_DAYS,
  acceptInvitationForUser,
  hashInvitationToken,
  invitationIsUsable,
  normalizeEmail,
} from "./identity";

const FUTURE = new Date(Date.now() + 24 * 60 * 60 * 1000);
const PAST = new Date(Date.now() - 1000);

function baseInvitation(overrides: Record<string, unknown> = {}) {
  return {
    id: "inv_1",
    businessId: "biz_1",
    email: "ana@example.com",
    role: "AGENT",
    tokenHash: "hash",
    expiresAt: FUTURE,
    acceptedAt: null,
    revokedAt: null,
    invitedById: "admin_1",
    createdAt: new Date(),
    business: { id: "biz_1", name: "Clínica Lumen" },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  activityMock.recordActivity.mockResolvedValue(undefined);
  prismaMock.$transaction.mockImplementation(async (fn: (tx: typeof prismaMock) => unknown) => fn(prismaMock));
  prismaMock.membership.upsert.mockResolvedValue({});
});

describe("normalizeEmail", () => {
  it("recorta y pasa a minúsculas", () => {
    expect(normalizeEmail("  Ana@Example.COM ")).toBe("ana@example.com");
  });
});

describe("hashInvitationToken", () => {
  it("es determinístico y no guarda el token crudo", () => {
    const raw = "token-secreto-de-invitacion";
    const hash = hashInvitationToken(raw);
    expect(hash).toBe(hashInvitationToken(raw));
    expect(hash).not.toContain(raw);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("dos tokens distintos producen hashes distintos", () => {
    expect(hashInvitationToken("token-a")).not.toBe(hashInvitationToken("token-b"));
  });

  it("la invitación dura siete días", () => {
    expect(INVITATION_TTL_DAYS).toBe(7);
  });
});

describe("invitationIsUsable", () => {
  it("acepta una invitación pendiente y vigente", () => {
    expect(invitationIsUsable({ acceptedAt: null, revokedAt: null, expiresAt: FUTURE })).toBe(true);
  });

  it("rechaza una invitación ya aceptada", () => {
    expect(invitationIsUsable({ acceptedAt: new Date(), revokedAt: null, expiresAt: FUTURE })).toBe(false);
  });

  it("rechaza una invitación revocada", () => {
    expect(invitationIsUsable({ acceptedAt: null, revokedAt: new Date(), expiresAt: FUTURE })).toBe(false);
  });

  it("rechaza una invitación expirada", () => {
    expect(invitationIsUsable({ acceptedAt: null, revokedAt: null, expiresAt: PAST })).toBe(false);
  });

  it("rechaza una invitación que expira exactamente ahora", () => {
    expect(invitationIsUsable({ acceptedAt: null, revokedAt: null, expiresAt: new Date(Date.now()) })).toBe(false);
  });
});

describe("acceptInvitationForUser", () => {
  function arrangePending() {
    prismaMock.invitation.findUnique.mockResolvedValue(baseInvitation());
    prismaMock.user.findUnique.mockResolvedValue({ id: "user_1", email: "ana@example.com" });
  }

  it("crea la membresía con el rol de la invitación", async () => {
    arrangePending();
    prismaMock.invitation.updateMany.mockResolvedValue({ count: 1 });

    const result = await acceptInvitationForUser({ invitationId: "inv_1", userId: "user_1" });

    expect(result.ok).toBe(true);
    expect(prismaMock.invitation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "inv_1", acceptedAt: null, revokedAt: null }),
      }),
    );
    expect(prismaMock.membership.upsert).toHaveBeenCalledWith({
      where: { userId_businessId: { userId: "user_1", businessId: "biz_1" } },
      create: { userId: "user_1", businessId: "biz_1", role: "AGENT" },
      update: {},
    });
  });

  it("una invitación solo se puede consumir una vez", async () => {
    arrangePending();
    let claims = 0;
    prismaMock.invitation.updateMany.mockImplementation(async () => ({ count: claims++ === 0 ? 1 : 0 }));

    const first = await acceptInvitationForUser({ invitationId: "inv_1", userId: "user_1" });
    const second = await acceptInvitationForUser({ invitationId: "inv_1", userId: "user_1" });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false);
    expect(prismaMock.membership.upsert).toHaveBeenCalledTimes(1);
  });

  it("rechaza una invitación emitida para otro correo", async () => {
    prismaMock.invitation.findUnique.mockResolvedValue(baseInvitation({ email: "otra@example.com" }));
    prismaMock.user.findUnique.mockResolvedValue({ id: "user_1", email: "ana@example.com" });

    const result = await acceptInvitationForUser({ invitationId: "inv_1", userId: "user_1" });

    expect(result.ok).toBe(false);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(prismaMock.membership.upsert).not.toHaveBeenCalled();
  });

  it("rechaza una invitación expirada antes de tocar la base", async () => {
    prismaMock.invitation.findUnique.mockResolvedValue(baseInvitation({ expiresAt: PAST }));
    prismaMock.user.findUnique.mockResolvedValue({ id: "user_1", email: "ana@example.com" });

    const result = await acceptInvitationForUser({ invitationId: "inv_1", userId: "user_1" });

    expect(result.ok).toBe(false);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });
});
