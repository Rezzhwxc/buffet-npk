import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import crypto from "crypto";
import express from "express";
import { createCanvas } from "canvas";

const app = express();
app.use(express.json());

// ==================== КОНФИГУРАЦИЯ ====================
const PORT = process.env.PORT || 3000;
const ONEC_BASE_URL = (process.env.ONEC_BASE_URL || "http://100.125.44.46/InfoBase/hs/api").replace(/\/+$/, "");
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const CAPTCHA_TTL_MS = 2 * 60 * 1000;
const CHARS = "абвгдежзиклмнопрстуфхцчшщэюя";
const ID_RE = /^\d+$/;

const captchaStore = new Map();
const rateLimitStore = new Map();

setInterval(() => {
    const now = Date.now();
    for (const [id, item] of captchaStore.entries()) {
        if (item.expiresAt <= now) captchaStore.delete(id);
    }
    for (const [key, item] of rateLimitStore.entries()) {
        if (item.resetAt <= now) rateLimitStore.delete(key);
    }
}, 30 * 1000);

// ==================== ЗАПРОСЫ К 1С ====================

async function call1C(path, method = "GET", body = null) {
    const headers = {
        "Accept": "application/json",
        "Content-Type": "application/json"
    };

    if (process.env.API_LOGIN && process.env.API_PASSWORD) {
        const credentials = Buffer
            .from(`${process.env.API_LOGIN}:${process.env.API_PASSWORD}`)
            .toString("base64");
        headers.Authorization = `Basic ${credentials}`;
    }

    if (process.env.API_SECRET) {
        headers["X-Api-Secret"] = process.env.API_SECRET;
    }

    const options = { method, headers };
    if (body) {
        options.body = JSON.stringify(body);
    }

    const response = await fetch(`${ONEC_BASE_URL}${path}`, options);
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(data.error || data.message || `Ошибка 1С: HTTP ${response.status}`);
    }

    return data;
}

// ==================== СЕССИИ (HTTP-ONLY COOKIE) ====================

function signSession(employeeId) {
    const payload = JSON.stringify({
        employeeId: String(employeeId),
        exp: Date.now() + SESSION_TTL_MS
    });
    const encoded = Buffer.from(payload).toString("base64url");
    const sig = crypto.createHmac("sha256", SESSION_SECRET).update(encoded).digest("base64url");
    return `${encoded}.${sig}`;
}

function verifySession(cookieHeader) {
    if (!cookieHeader) return null;

    const match = cookieHeader.match(/(?:^|;\s*)npk_session=([^;]+)/);
    if (!match) return null;

    const [encoded, sig] = match[1].split(".");
    if (!encoded || !sig) return null;

    const expectedSig = crypto.createHmac("sha256", SESSION_SECRET).update(encoded).digest("base64url");
    if (sig.length !== expectedSig.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
        return null;
    }

    try {
        const data = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
        if (!data.employeeId || data.exp <= Date.now()) return null;
        return data.employeeId;
    } catch {
        return null;
    }
}

function setSessionCookie(res, employeeId) {
    const token = signSession(employeeId);
    res.setHeader("Set-Cookie", [
        `npk_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
    ]);
}

function clearSessionCookie(res) {
    res.setHeader("Set-Cookie", [
        "npk_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
    ]);
}

function requireAuth(req, res, next) {
    const employeeId = verifySession(req.headers.cookie);
    if (!employeeId) {
        return res.status(401).json({ error: "Требуется авторизация" });
    }
    req.employeeId = employeeId;
    next();
}

// ==================== ВОЛНОВАЯ КИРИЛЛИЧЕСКАЯ КАПТЧА ====================

function generateCode(length = 5) {
    let result = "";
    for (let i = 0; i < length; i++) {
        result += CHARS[crypto.randomInt(0, CHARS.length)];
    }
    return result;
}

const normalizeCaptcha = (str) =>
    String(str || "")
        .trim()
        .toLowerCase()
        .replace(/ё/g, "е");

function renderCaptchaImage(code) {
    const width = 220;
    const height = 74;

    const rawCanvas = createCanvas(width, height);
    const rawCtx = rawCanvas.getContext("2d");

    const bgColor = { r: 246, g: 247, b: 250 };
    rawCtx.fillStyle = `rgb(${bgColor.r}, ${bgColor.g}, ${bgColor.b})`;
    rawCtx.fillRect(0, 0, width, height);

    rawCtx.fillStyle = "rgba(220, 224, 240, 0.45)";
    rawCtx.beginPath();
    rawCtx.ellipse(width * 0.3, height * 0.4, 75, 55, 0.2, 0, Math.PI * 2);
    rawCtx.fill();

    rawCtx.fillStyle = "#0b0b0d";
    rawCtx.textBaseline = "middle";

    let cursorX = 28;
    for (let i = 0; i < code.length; i++) {
        const ch = code[i];
        const fontSize = 38 + crypto.randomInt(-2, 3);
        const angle = (Math.random() - 0.5) * 0.28;

        rawCtx.save();
        rawCtx.translate(cursorX, height / 2 + crypto.randomInt(-3, 4));
        rawCtx.rotate(angle);
        rawCtx.font = `${fontSize}px "Times New Roman", "DejaVu Serif", Georgia, serif`;
        rawCtx.fillText(ch, 0, 0);
        rawCtx.restore();

        const charWidth = rawCtx.measureText(ch).width;
        cursorX += Math.max(22, charWidth * 0.78);
    }

    const srcData = rawCtx.getImageData(0, 0, width, height);
    const outCanvas = createCanvas(width, height);
    const outCtx = outCanvas.getContext("2d");
    const dstData = outCtx.createImageData(width, height);

    const ampY = 6.5 + Math.random() * 2.5;
    const freqY = 0.045 + Math.random() * 0.015;
    const phaseY = Math.random() * Math.PI * 2;

    const ampX = 3.5 + Math.random() * 2.0;
    const freqX = 0.07 + Math.random() * 0.02;
    const phaseX = Math.random() * Math.PI * 2;

    const src = srcData.data;
    const dst = dstData.data;

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const srcX = Math.round(x + Math.sin(y * freqX + phaseX) * ampX);
            const srcY = Math.round(y + Math.sin(x * freqY + phaseY) * ampY);

            const dstIdx = (y * width + x) * 4;

            if (srcX >= 0 && srcX < width && srcY >= 0 && srcY < height) {
                const srcIdx = (srcY * width + srcX) * 4;
                dst[dstIdx] = src[srcIdx];
                dst[dstIdx + 1] = src[srcIdx + 1];
                dst[dstIdx + 2] = src[srcIdx + 2];
                dst[dstIdx + 3] = 255;
            } else {
                dst[dstIdx] = bgColor.r;
                dst[dstIdx + 1] = bgColor.g;
                dst[dstIdx + 2] = bgColor.b;
                dst[dstIdx + 3] = 255;
            }
        }
    }

    outCtx.putImageData(dstData, 0, 0);
    return outCanvas.toDataURL("image/png");
}

// ==================== ЭНДПОИНТЫ АВТОРИЗАЦИИ ====================

app.get("/api/captcha/new", (req, res) => {
    const captchaId = crypto.randomUUID();
    const code = generateCode();
    const image = renderCaptchaImage(code);

    captchaStore.set(captchaId, {
        code,
        expiresAt: Date.now() + CAPTCHA_TTL_MS
    });

    res.json({ captchaId, image });
});

app.post("/api/auth/request-code", async (req, res) => {
    const employeeId = String(req.body?.employeeId || "").trim();
    const captchaId = String(req.body?.captchaId || "").trim();
    const captchaCode = String(req.body?.captchaCode || "").trim();

    if (!ID_RE.test(employeeId)) {
        return res.status(400).json({ error: "ID должен состоять только из цифр", field: "authInput" });
    }

    const stored = captchaStore.get(captchaId);
    captchaStore.delete(captchaId);

    if (!stored || stored.expiresAt <= Date.now()) {
        return res.status(400).json({ error: "Каптча устарела, обновите её", field: "captchaInput" });
    }

    if (normalizeCaptcha(captchaCode) !== normalizeCaptcha(stored.code)) {
        return res.status(400).json({ error: "Неверный код с картинки", field: "captchaInput" });
    }

    const now = Date.now();
    const limit = rateLimitStore.get(employeeId) || { count: 0, resetAt: now + 10 * 60 * 1000 };
    if (limit.count >= 5) {
        return res.status(429).json({ error: "Слишком много попыток. Подождите 10 минут" });
    }
    limit.count++;
    rateLimitStore.set(employeeId, limit);

    // Пока API 1С для отправки кода не готово — запрос к 1С закомментирован:
    // try {
    //     const result1C = await call1C("/auth/request-code", "POST", { employeeId });
    //     res.json({ ok: true, maskedEmail: result1C.maskedEmail || "" });
    // } catch (error) {
    //     res.status(400).json({ error: error.message || "Сотрудник не найден", field: "authInput" });
    // }

    res.json({ ok: true, maskedEmail: "" });
});

app.post("/api/auth/verify-code", async (req, res) => {
    const employeeId = String(req.body?.employeeId || "").trim();
    const code = String(req.body?.code || "").trim();

    if (!ID_RE.test(employeeId) || !/^\d{6}$/.test(code)) {
        return res.status(400).json({ error: "Некорректный формат кода" });
    }

    // Пока API 1С для проверки кода не готово — запрос к 1С закомментирован:
    // try {
    //     await call1C("/auth/verify-code", "POST", { employeeId, code });
    //     setSessionCookie(res, employeeId);
    //     res.json({ ok: true, employeeId });
    // } catch (error) {
    //     res.status(400).json({ error: error.message || "Неверный код подтверждения" });
    // }

    setSessionCookie(res, employeeId);
    res.json({ ok: true, employeeId });
});

app.get("/api/auth/me", (req, res) => {
    const employeeId = verifySession(req.headers.cookie);
    if (!employeeId) {
        return res.status(401).json({ authorized: false });
    }
    res.json({ authorized: true, employeeId });
});

app.post("/api/auth/logout", (req, res) => {
    clearSessionCookie(res);
    res.json({ ok: true });
});

// ==================== ПРОКСИ-РОУТЫ К 1С ====================

app.get("/api/menu", async (req, res) => {
    try {
        const menu = await call1C("/menu", "GET");
        res.json(menu);
    } catch (error) {
        res.status(502).json({ error: "Не удалось получить меню из 1С" });
    }
});

app.get("/api/locations", async (req, res) => {
    try {
        const locations = await call1C("/locations", "GET");
        res.json(locations);
    } catch (error) {
        res.status(502).json({ error: "Не удалось получить кабинеты из 1С" });
    }
});

app.get("/api/orders", requireAuth, async (req, res) => {
    try {
        const orders = await call1C(`/orders?employeeId=${encodeURIComponent(req.employeeId)}`, "GET");
        res.json(orders);
    } catch (error) {
        res.status(502).json({ error: "Ошибка загрузки заказов" });
    }
});

app.post("/api/orders", requireAuth, async (req, res) => {
    try {
        const order = await call1C("/orders", "POST", {
            employeeId: req.employeeId,
            items: req.body.items
        });
        res.json(order);
    } catch (error) {
        res.status(400).json({ error: error.message || "Не удалось оформить заказ" });
    }
});

app.listen(PORT, () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
});