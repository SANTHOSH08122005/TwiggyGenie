import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { POST as signupPOST } from "@/app/api/auth/signup/route";
import { POST as loginPOST } from "@/app/api/auth/login/route";
import { POST as logoutPOST } from "@/app/api/auth/logout/route";
import { GET as meGET } from "@/app/api/auth/me/route";
import { GET as profileGET, PATCH as profilePATCH } from "@/app/api/profile/route";
import { POST as rotateTokenPOST } from "@/app/api/profile/token/route";
import { POST as evalTokenPOST } from "@/app/api/eval/token/route";
import { hashToken } from "@/server/auth/tokens";

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

describeDb("Phase 1 database & route integration tests", () => {
  const prisma = new PrismaClient();
  const createdUserIds: string[] = [];

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it("has seeded 120 restaurants (R001..R120) and 3,000 dishes (D0001..D3000)", async () => {
    const [rCount, dCount, r001, d0001] = await Promise.all([
      prisma.restaurant.count(),
      prisma.dish.count(),
      prisma.restaurant.findUnique({ where: { id: "R001" } }),
      prisma.dish.findUnique({ where: { id: "D0001" } }),
    ]);

    expect(rCount).toBe(120);
    expect(dCount).toBe(3000);
    expect(r001?.id).toBe("R001");
    expect(d0001?.id).toBe("D0001");
    expect(d0001?.restaurantId).toBe("R001");
  }, 15_000);

  it("supports signup, HttpOnly cookie session, profile update, token rotation, logout, and login without leaking secrets", async () => {
    const email = `phase1-${Date.now()}@example.com`;
    const signupRes = await signupPOST(
      new Request("http://localhost:3000/api/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email,
          password: "strongpassword123",
          name: "Phase1 Tester",
          address: "100 Indiranagar",
          city: "Bengaluru",
          diet: "veg",
          allergens: ["peanut"],
          defaultBudget: 500,
        }),
      })
    );

    expect(signupRes.status).toBe(201);
    const setCookie = signupRes.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("twiggy_session=");
    expect(setCookie.toLowerCase()).toContain("httponly");

    const signupBody = await signupRes.json();
    createdUserIds.push(signupBody.user.id);
    expect(signupBody.user.passwordHash).toBeUndefined();
    expect(signupBody.user.password_hash).toBeUndefined();
    expect(signupBody.mcp_token.startsWith("twg_")).toBe(true);

    const cookiePair = setCookie.split(";")[0]!;

    // Authenticate with cookie
    const meRes = await meGET(
      new Request("http://localhost:3000/api/auth/me", {
        headers: { cookie: cookiePair },
      })
    );
    expect(meRes.status).toBe(200);
    expect((await meRes.json()).user.email).toBe(email);

    // Profile PATCH
    const patchRes = await profilePATCH(
      new Request("http://localhost:3000/api/profile", {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          cookie: cookiePair,
        },
        body: JSON.stringify({ diet: "jain", allergens: ["peanut", "fish"] }),
      })
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()).user;
    expect(patched.diet).toBe("jain");
    expect(patched.unverified_allergens).toEqual(["fish"]);

    // Token rotation revokes old web-mcp token
    const rotateRes = await rotateTokenPOST(
      new Request("http://localhost:3000/api/profile/token", {
        method: "POST",
        headers: { cookie: cookiePair },
      })
    );
    expect(rotateRes.status).toBe(201);
    const rotated = await rotateRes.json();
    expect(rotated.token).not.toBe(signupBody.mcp_token);

    const oldTokenRes = await profileGET(
      new Request("http://localhost:3000/api/profile", {
        headers: { authorization: `Bearer ${signupBody.mcp_token}` },
      })
    );
    expect(oldTokenRes.status).toBe(401);

    const newTokenRes = await profileGET(
      new Request("http://localhost:3000/api/profile", {
        headers: { authorization: `Bearer ${rotated.token}` },
      })
    );
    expect(newTokenRes.status).toBe(200);

    // Logout revokes cookie session
    const logoutRes = await logoutPOST(
      new Request("http://localhost:3000/api/auth/logout", {
        method: "POST",
        headers: { cookie: cookiePair },
      })
    );
    expect(logoutRes.status).toBe(200);

    const postLogoutRes = await meGET(
      new Request("http://localhost:3000/api/auth/me", {
        headers: { cookie: cookiePair },
      })
    );
    expect(postLogoutRes.status).toBe(401);

    // Login succeeds with correct password and fails with wrong password
    const badLogin = await loginPOST(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password: "wrongpassword" }),
      })
    );
    expect(badLogin.status).toBe(401);

    const goodLogin = await loginPOST(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password: "strongpassword123" }),
      })
    );
    expect(goodLogin.status).toBe(200);
  }, 20_000);

  it.each(["veg", "jain", "eggetarian", "nonveg"] as const)(
    "POST /api/eval/token creates fresh user & SHA-256 hashed token for diet=%s",
    async (diet) => {
      const res = await evalTokenPOST(
        new Request("http://localhost:3000/api/eval/token", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": `127.0.0.${Math.floor(Math.random() * 200) + 1}`,
          },
          body: JSON.stringify({
            diet,
            allergens: ["peanut"],
            city: "Bengaluru",
            budget: 500,
          }),
        })
      );

      expect(res.status).toBe(201);
      const body = await res.json();
      expect(typeof body.token).toBe("string");
      expect(body.token.startsWith("twg_")).toBe(true);
      expect(Object.keys(body)).toEqual(["token"]);

      const stored = await prisma.apiToken.findUnique({
        where: { tokenHash: hashToken(body.token) },
        include: { user: true },
      });
      expect(stored).not.toBeNull();
      expect(stored?.tokenHash).not.toBe(body.token);
      expect(stored?.user.diet).toBe(diet);
      expect(stored?.user.allergens).toEqual(["peanut"]);
      expect(stored?.user.isEvalUser).toBe(true);
      expect(stored?.user.city).toBe("Bengaluru");
      expect(stored?.user.defaultBudget).toBe(500);
      if (stored) createdUserIds.push(stored.userId);
    }
  );
});
