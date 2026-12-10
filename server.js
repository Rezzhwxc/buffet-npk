/**
 * Сервер: прокси к 1С, авторизация по коду и сессии в HttpOnly cookie.
 * Порядок разделов:
 * 1. Конфигурация
 * 2. Запросы к 1С
 * 3. Сессии
 * 4. Капча
 * 5. Эндпоинты авторизации
 * 6. Прокси-роуты к 1С
 * 7. Запуск
 */

import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import crypto from "crypto";
import express from "express";
import { createCanvas } from "canvas";

const app = express();
app.use(express.json());

app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");

    if (req.path.startsWith("/api/auth")) {
        res.setHeader("Cache-Control", "no-store");
    }

    next();
});

app.use((err, req, res, next) => {
    if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
        return res.status(400).json({ error: "Некорректный формат данных в запросе" });
    }
    next(err);
});

// ==================== 1. КОНФИГУРАЦИЯ ====================
const PORT = process.env.PORT || 3000;
const ONEC_BASE_URL = (process.env.ONEC_BASE_URL || "http://100.125.44.46/InfoBase/hs/api").replace(/\/+$/, "");
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const COOKIE_SECURE = process.env.COOKIE_SECURE === "true" ? "; Secure" : "";

const CAPTCHA_TTL_MS = 2 * 60 * 1000;
const CHARS = "абвгдежзиклмнопрстуфхцчшщэюя";
const ID_RE = /^\d+$/;

const IMAGE_CACHE_TTL_MS = 60 * 60 * 1000;
const IMAGE_CODE_RE = /^[A-Za-zА-Яа-яЁё0-9_-]{1,32}$/;

const captchaStore = new Map();
const rateLimitStore = new Map();
const verifyLimitStore = new Map();
const imageCache = new Map();

setInterval(() => {
    const now = Date.now();
    for (const [id, item] of captchaStore.entries()) {
        if (item.expiresAt <= now) captchaStore.delete(id);
    }
    for (const [key, item] of rateLimitStore.entries()) {
        if (item.resetAt <= now) rateLimitStore.delete(key);
    }
    for (const [key, item] of verifyLimitStore.entries()) {
        if (item.resetAt <= now) verifyLimitStore.delete(key);
    }
    for (const [code, entry] of imageCache.entries()) {
        if (entry.expiresAt <= now) imageCache.delete(code);
    }
}, 30 * 1000).unref?.();

function sanitizeControlChars(value) {
    return String(value ?? "")
        .replace(/[\x00-\x1F\x7F]+/g, " ")
        .trim();
}

/** Возвращает нормализованный ID сотрудника или "" для некорректного. */
function parseEmployeeId(value) {
    const employeeId = sanitizeControlChars(value);
    return ID_RE.test(employeeId) && Number(employeeId) > 0 ? employeeId : "";
}

function buildOneCHeaders(accept = "application/json") {
    const headers = {
        "Accept": accept
    };

    if (accept === "application/json") {
        headers["Content-Type"] = "application/json";
    }

    if (process.env.API_LOGIN && process.env.API_PASSWORD) {
        const credentials = Buffer
            .from(`${process.env.API_LOGIN}:${process.env.API_PASSWORD}`)
            .toString("base64");
        headers.Authorization = `Basic ${credentials}`;
    }

    if (process.env.API_SECRET) {
        headers["X-Api-Secret"] = process.env.API_SECRET;
    }

    return headers;
}

// ==================== 2. ЗАПРОСЫ К 1С ====================

class OneCError extends Error {
    constructor(message, status = 502) {
        super(message);
        this.name = "OneCError";
        this.status = status;
    }
}

async function call1C(path, method = "GET", body = null, timeoutMs = 15000) {
    const options = {
        method,
        headers: buildOneCHeaders("application/json"),
        signal: AbortSignal.timeout(timeoutMs)
    };
    if (body) {
        options.body = JSON.stringify(body);
    }

    let response;

    try {
        response = await fetch(`${ONEC_BASE_URL}${path}`, options);
    } catch {
        throw new OneCError("1С недоступна. Проверьте подключение к серверу", 502);
    }

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new OneCError(
            data.message || data.error || `Ошибка 1С: HTTP ${response.status}`,
            response.status
        );
    }

    // 1С может вернуть 200 с признаком неуспеха — трактуем это как ошибку.
    if (data && data.success === false) {
        throw new OneCError(data.message || "Операция отклонена сервисом 1С", 400);
    }

    return data;
}

function sendOneCError(res, error, fallbackMessage) {
    const status = [400, 429, 500].includes(error?.status) ? error.status : 502;

    res.status(status).json({
        error: error?.message || fallbackMessage
    });
}

// ==================== 3. СЕССИИ (HTTP-ONLY COOKIE) ====================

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
        return { employeeId: data.employeeId, legacyName: Boolean(data.name) };
    } catch {
        return null;
    }
}

function setSessionCookie(res, employeeId) {
    const token = signSession(employeeId);
    res.setHeader("Set-Cookie", [
        `npk_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${COOKIE_SECURE}`
    ]);
}

function clearSessionCookie(res) {
    res.setHeader("Set-Cookie", [
        `npk_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${COOKIE_SECURE}`
    ]);
}

function requireAuth(req, res, next) {
    const session = verifySession(req.headers.cookie);
    if (!session) {
        return res.status(401).json({ error: "Требуется авторизация" });
    }
    req.employeeId = session.employeeId;
    next();
}

// ==================== 4. КАПЧА ====================

function generateCode(length = 5) {
    let result = "";
    for (let i = 0; i < length; i++) {
        result += CHARS[crypto.randomInt(0, CHARS.length)];
    }
    return result;
}

const normalizeCaptcha = str =>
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

app.get("/api/captcha/new", (req, res) => {
    const captchaId = crypto.randomUUID();
    const code = generateCode();
    const image = renderCaptchaImage(code);

    // Ограничиваем размер хранилища, чтобы его нельзя было забить запросами.
    if (captchaStore.size >= 5000) {
        const oldestId = captchaStore.keys().next().value;
        captchaStore.delete(oldestId);
    }

    captchaStore.set(captchaId, {
        code,
        expiresAt: Date.now() + CAPTCHA_TTL_MS
    });

    res.json({ captchaId, image });
});

// ==================== 5. ЭНДПОИНТЫ АВТОРИЗАЦИИ ====================

app.post("/api/auth/request-code", async (req, res) => {
    const employeeId = parseEmployeeId(req.body?.employeeId);
    const captchaId = sanitizeControlChars(req.body?.captchaId);
    const captchaCode = sanitizeControlChars(req.body?.captchaCode);

    if (!employeeId) {
        return res.status(400).json({
            error: "ID должен состоять только из цифр",
            field: "authInput"
        });
    }

    const stored = captchaStore.get(captchaId);
    captchaStore.delete(captchaId);

    if (!stored || stored.expiresAt <= Date.now()) {
        return res.status(400).json({
            error: "Капча устарела, обновите её",
            field: "captchaInput"
        });
    }

    if (normalizeCaptcha(captchaCode) !== normalizeCaptcha(stored.code)) {
        return res.status(400).json({
            error: "Неверный код с картинки",
            field: "captchaInput"
        });
    }

    const now = Date.now();
    const limit = rateLimitStore.get(employeeId) || { count: 0, resetAt: now + 10 * 60 * 1000 };

    if (limit.count >= 5) {
        return res.status(429).json({
            error: "Слишком много попыток. Подождите 10 минут"
        });
    }

    limit.count++;
    rateLimitStore.set(employeeId, limit);

    try {
        const data = await call1C("/auth/code", "POST", {
            employeeId: Number(employeeId)
        }, 30000);

        res.json({
            ok: true,
            expiresIn: Number(data.expiresIn) || 300
        });
    } catch (error) {
        console.error("1С /auth/code:", error.message);
        sendOneCError(res, error, "Не удалось отправить код на почту");
    }
});

app.post("/api/auth/verify-code", async (req, res) => {
    const employeeId = parseEmployeeId(req.body?.employeeId);
    const code = String(req.body?.code || "").trim();

    if (!employeeId) {
        return res.status(400).json({ error: "Некорректный ID сотрудника" });
    }

    if (!/^\d{8}$/.test(code)) {
        return res.status(400).json({ error: "Код должен состоять из 8 цифр" });
    }

    const now = Date.now();
    const attempt = verifyLimitStore.get(employeeId) || { count: 0, resetAt: now + 10 * 60 * 1000 };

    if (attempt.count >= 20) {
        return res.status(429).json({
            error: "Слишком много попыток ввода кода. Подождите 10 минут"
        });
    }

    attempt.count++;
    verifyLimitStore.set(employeeId, attempt);

    try {
        const data = await call1C("/auth/verify", "POST", {
            employeeId: Number(employeeId),
            code
        });

        verifyLimitStore.delete(employeeId);

        const verifiedId = String(data.employeeId ?? employeeId);

        setSessionCookie(res, verifiedId);

        res.json({
            ok: true,
            employeeId: verifiedId
        });
    } catch (error) {
        console.error("1С /auth/verify:", error.message);
        sendOneCError(res, error, "Не удалось подтвердить код");
    }
});

app.get("/api/auth/me", (req, res) => {
    const session = verifySession(req.headers.cookie);
    if (!session) {
        return res.status(401).json({ authorized: false });
    }
    // Старый cookie мог содержать ФИО — заменяем его сессией только с ID.
    if (session.legacyName) {
        setSessionCookie(res, session.employeeId);
    }

    res.json({
        authorized: true,
        employeeId: session.employeeId
    });
});

app.post("/api/auth/logout", (req, res) => {
    clearSessionCookie(res);
    res.json({ ok: true });
});

// ==================== 6. ПРОКСИ-РОУТЫ К 1С ====================

/**
 * Регистрирует GET-роут, который проксирует запрос в 1С.
 * @param {string} route   путь на нашем сервере
 * @param {(req: import("express").Request) => string} buildPath  путь в 1С
 * @param {string} fallbackMessage  текст ошибки, если 1С не ответила
 * @param {{ auth?: boolean }} options  требовать ли авторизацию
 */
function proxyGet(route, buildPath, fallbackMessage, { auth = false } = {}) {
    const handler = async (req, res) => {
        try {
            res.json(await call1C(buildPath(req), "GET"));
        } catch (error) {
            sendOneCError(res, error, fallbackMessage);
        }
    };

    app.get(route, ...(auth ? [requireAuth, handler] : [handler]));
}

proxyGet("/api/menu", () => "/menu", "Не удалось получить меню из 1С");

proxyGet("/api/locations", () => "/locations", "Не удалось получить кабинеты из 1С");

app.get("/api/image", async (req, res) => {
    const rawCode = sanitizeControlChars(req.query?.code);
    if (!rawCode || !IMAGE_CODE_RE.test(rawCode)) {
        return res.status(400).json({ error: "Некорректный код товара" });
    }

    const now = Date.now();
    const cached = imageCache.get(rawCode);
    if (cached && cached.expiresAt > now) {
        res.setHeader("Content-Type", cached.contentType);
        res.setHeader("Cache-Control", "public, max-age=3600");
        return res.send(cached.buffer);
    }

    try {
        const response = await fetch(
            `${ONEC_BASE_URL}/image?code=${encodeURIComponent(rawCode)}`,
            {
                method: "GET",
                headers: buildOneCHeaders("*/*"),
                signal: AbortSignal.timeout(15000)
            }
        );

        if (!response.ok) {
            return res.status(response.status === 404 ? 404 : 502).end();
        }

        const buffer = Buffer.from(await response.arrayBuffer());
        if (!buffer.length) {
            return res.status(404).end();
        }

        const contentType = response.headers.get("content-type") || "image/jpeg";

        if (imageCache.size >= 500) {
            const oldestKey = imageCache.keys().next().value;
            imageCache.delete(oldestKey);
        }

        imageCache.set(rawCode, {
            buffer,
            contentType,
            expiresAt: now + IMAGE_CACHE_TTL_MS
        });

        res.setHeader("Content-Type", contentType);
        res.setHeader("Cache-Control", "public, max-age=3600");
        return res.send(buffer);
    } catch {
        return res.status(502).end();
    }
});

proxyGet(
    "/api/orders/history",
    req => {
        const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
        return `/orders/history?employeeId=${encodeURIComponent(req.employeeId)}&limit=${limit}`;
    },
    "Ошибка загрузки истории заказов",
    { auth: true }
);

proxyGet(
    "/api/orders",
    req => `/orders?employeeId=${encodeURIComponent(req.employeeId)}`,
    "Ошибка загрузки заказов",
    { auth: true }
);

app.post("/api/orders", requireAuth, async (req, res) => {
    const location = sanitizeControlChars(req.body?.location);
    const items = Array.isArray(req.body?.items) ? req.body.items : [];

    if (!items.length) {
        return res.status(400).json({ error: "Корзина пуста" });
    }

    if (items.length > 100) {
        return res.status(400).json({ error: "Слишком много позиций в заказе" });
    }

    if (!location) {
        return res.status(400).json({ error: "Не выбран кабинет доставки" });
    }

    const normalizedItems = items.map(item => ({
        code: sanitizeControlChars(item?.code),
        qty: Math.trunc(Number(item?.qty)) || 1
    }));

    if (normalizedItems.some(item => !item.code || item.qty < 1 || item.qty > 99)) {
        return res.status(400).json({ error: "Некорректный состав заказа" });
    }

    try {
        const order = await call1C("/orders", "POST", {
            employeeId: sanitizeControlChars(req.employeeId),
            location,
            items: normalizedItems
        });
        res.json(order);
    } catch (error) {
        res.status(400).json({ error: error.message || "Не удалось оформить заказ" });
    }
});

// ==================== 7. ЗАПУСК ====================

app.listen(PORT, () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
});