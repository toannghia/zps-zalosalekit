import crypto from "node:crypto";

// ---------- Mật khẩu (scrypt) ----------

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltB64, hashB64] = stored.split("$");
  if (scheme !== "scrypt" || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = crypto.scryptSync(password, Buffer.from(saltB64, "base64"), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

// ---------- Token đăng nhập (HMAC-SHA256, dạng payload.signature) ----------

export type TokenPayload = { uid: number; ver: number; exp: number };

function deriveKey(secret: string, purpose: string): Buffer {
  return Buffer.from(crypto.hkdfSync("sha256", secret, "zps-salekit", purpose, 32));
}

export function createTokenService(secret: string) {
  const key = deriveKey(secret, "auth-token");
  const sign = (data: string) => crypto.createHmac("sha256", key).update(data).digest("base64url");
  return {
    issue(payload: TokenPayload): string {
      const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
      return `${body}.${sign(body)}`;
    },
    verify(token: string): TokenPayload | null {
      const [body, sig] = token.split(".");
      if (!body || !sig) return null;
      const expected = Buffer.from(sign(body));
      const given = Buffer.from(sig);
      if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
      try {
        const payload = JSON.parse(Buffer.from(body, "base64url").toString()) as TokenPayload;
        if (typeof payload.uid !== "number" || payload.exp < Date.now()) return null;
        return payload;
      } catch {
        return null;
      }
    },
  };
}

// ---------- Mã hoá phiên Zalo khi lưu DB (AES-256-GCM) ----------
// Phiên Zalo (cookie + imei) tương đương mật khẩu: ai có nó là điều khiển được tài khoản.

export function createSecretBox(secret: string) {
  const key = deriveKey(secret, "zalo-credentials");
  return {
    seal(plain: string): string {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
      const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
      return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), enc.toString("base64")].join(".");
    },
    open(sealed: string): string {
      const [ver, ivB64, tagB64, encB64] = sealed.split(".");
      if (ver !== "v1" || !ivB64 || !tagB64 || !encB64) throw new Error("Dữ liệu mã hoá không hợp lệ");
      const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
      decipher.setAuthTag(Buffer.from(tagB64, "base64"));
      return Buffer.concat([decipher.update(Buffer.from(encB64, "base64")), decipher.final()]).toString("utf8");
    },
  };
}
