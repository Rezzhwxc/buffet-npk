/**
 * Сервер: прокси к 1С, авторизация по коду и сессии в HttpOnly cookie.
 * Порядок разделов:
 * 1. Настройка Express и общие заголовки
 * 2. Конфигурация и вспомогательные функции
 * 3. Запросы к 1С
 * 4. Сессии (HttpOnly cookie)
 * 5. Капча
 * 6. Эндпоинты авторизации
 * 7. Прокси-роуты к 1С
 * 8. Запуск
 */

import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import crypto from "crypto";
import express from "express";
import { createCanvas } from "canvas";

/* ==================== 1. НАСТРОЙКА EXPRESS И ОБЩИЕ ЗАГОЛОВКИ ==================== */

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "50kb" }));

// Общие защитные заголовки для всех ответов API.
app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");

    // Ответы авторизации нельзя кэшировать.
    if (req.path.startsWith("/api/auth")) {
        res.setHeader("Cache-Control", "no-store");
    }

    next();
});

// Ошибки разбора JSON и слишком большие тела возвращаем понятным текстом, а не страницей Express.
app.use((err, req, res, next) => {
    if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
        return res.status(400).json({ error: "Некорректный формат данных в запросе" });
    }

    if (err?.type === "entity.too.large") {
        return res.status(413).json({ error: "Запрос слишком большой" });
    }

    next(err);
});

/* ==================== 2. КОНФИГУРАЦИЯ И ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ ==================== */

const PORT = process.env.PORT || 3000;
const ONEC_BASE_URL = (process.env.ONEC_BASE_URL || "http://100.125.44.46/InfoBase/hs/api").replace(/\/+$/, "");

if (!process.env.SESSION_SECRET) {
    console.warn("SESSION_SECRET не задан: используется случайный ключ, сессии сбросятся после перезапуска");
}

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const COOKIE_SECURE = process.env.COOKIE_SECURE === "true" ? "; Secure" : "";

const CAPTCHA_TTL_MS = 2 * 60 * 1000;
const CAPTCHA_TTL_LIMIT = 5000;
const CHARS = "абвгдежзиклмнопрстуфхцчшщэюя";
const ID_RE = /^\d+$/;
const ID_MAX_LENGTH = 10;

const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const MAX_CODE_REQUESTS = 5;
const MAX_CODE_VERIFY_ATTEMPTS = 20;
const AUTH_CODE_TIMEOUT_MS = 60 * 1000;

const IMAGE_CACHE_TTL_MS = 60 * 60 * 1000;
const IMAGE_CACHE_LIMIT = 500;
const IMAGE_CACHE_MAX_TOTAL_BYTES = 100 * 1024 * 1024;
const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_CODE_RE = /^[A-Za-zА-Яа-яЁё0-9_-]{1,32}$/;

const MAX_ORDER_COMMENT_LENGTH = 200;
const MAX_ORDER_LOCATION_LENGTH = 120;
const MAX_ORDER_ITEM_CODE_LENGTH = 64;

// Небольшие хранилища в памяти: капча, лимиты попыток и кэш картинок.
const captchaStore = new Map();
const rateLimitStore = new Map();
const verifyLimitStore = new Map();
const imageCache = new Map();
let imageCacheBytes = 0;

// Кладёт картинку в кэш, вытесняя старые записи по количеству и общему размеру.
function setImageCache(code, entry) {
    const previous = imageCache.get(code);
    if (previous) {
        imageCache.delete(code);
        imageCacheBytes -= previous.buffer.length;
    }

    while (
        imageCache.size >= IMAGE_CACHE_LIMIT ||
        imageCacheBytes + entry.buffer.length > IMAGE_CACHE_MAX_TOTAL_BYTES
    ) {
        const oldestKey = imageCache.keys().next().value;
        if (oldestKey === undefined) break;

        const oldest = imageCache.get(oldestKey);
        imageCache.delete(oldestKey);
        imageCacheBytes -= oldest?.buffer?.length || 0;
    }

    imageCache.set(code, entry);
    imageCacheBytes += entry.buffer.length;
}

// Периодическая чистка устаревших записей, чтобы хранилища не росли бесконечно.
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
        if (entry.expiresAt <= now) {
            imageCache.delete(code);
            imageCacheBytes -= entry.buffer.length;
        }
    }
    imageCacheBytes = Math.max(0, imageCacheBytes);
}, 30 * 1000).unref?.();

// Возвращает актуальный счётчик попыток: истёкшее окно начинается заново.
function getLimitEntry(store, key, now) {
    const entry = store.get(key);
    if (!entry || entry.resetAt <= now) {
        return { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
    }
    return entry;
}

// Убирает управляющие символы и лишние пробелы по краям строки.
function sanitizeControlChars(value) {
    return String(value ?? "")
        .replace(/[\x00-\x1F\x7F]+/g, " ")
        .trim();
}

/**
 * Возвращает нормализованный ID сотрудника или "" для некорректного.
 * Ограничение длины не даёт передать в 1С слишком большое число.
 */
function parseEmployeeId(value) {
    const employeeId = sanitizeControlChars(value);

    if (!ID_RE.test(employeeId) || employeeId.length > ID_MAX_LENGTH) {
        return "";
    }

    const numericId = Number(employeeId);
    return Number.isSafeInteger(numericId) && numericId > 0 ? employeeId : "";
}

// Заголовки запроса к 1С: Basic-авторизация и секретный ключ из .env.local.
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

/* ==================== 3. ЗАПРОСЫ К 1С ==================== */

// Единый тип ошибки для всех неудачных обращений к 1С.
class OneCError extends Error {
    constructor(message, status = 502) {
        super(message);
        this.name = "OneCError";
        this.status = status;
    }
}

// Запрос к 1С с таймаутом и единой обработкой ошибок.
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
    } catch (error) {
        // Таймаут и сетевая ошибка — разные ситуации, и пользователю нужен разный текст.
        const isTimeout = error?.name === "TimeoutError" || error?.name === "AbortError";
        const oneCError = new OneCError(
            isTimeout
                ? "Сервер 1С не ответил вовремя. Попробуйте ещё раз чуть позже"
                : "1С недоступна. Проверьте подключение к серверу",
            isTimeout ? 504 : 502
        );

        // Причину сохраняем для лога, но не отдаём её клиенту.
        oneCError.cause = error;
        throw oneCError;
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

// Отдаёт клиенту понятную ошибку 1С, не пропуская наружу неожиданные статусы.
function sendOneCError(res, error, fallbackMessage) {
    const status = [400, 429, 500, 504].includes(error?.status) ? error.status : 502;

    res.status(status).json({
        error: error?.message || fallbackMessage
    });
}

/* ==================== 4. СЕССИИ (HTTP-ONLY COOKIE) ==================== */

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
        const employeeId = parseEmployeeId(data?.employeeId);

        if (!employeeId || !Number.isFinite(data?.exp) || data.exp <= Date.now()) {
            return null;
        }

        return { employeeId, legacyName: Boolean(data.name) };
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

/* ==================== 5. КАПЧА ==================== */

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
    if (captchaStore.size >= CAPTCHA_TTL_LIMIT) {
        const oldestId = captchaStore.keys().next().value;
        captchaStore.delete(oldestId);
    }

    captchaStore.set(captchaId, {
        code,
        expiresAt: Date.now() + CAPTCHA_TTL_MS
    });

    res.json({ captchaId, image });
});

/* ==================== 6. ЭНДПОИНТЫ АВТОРИЗАЦИИ ==================== */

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
    const limit = getLimitEntry(rateLimitStore, employeeId, now);

    if (limit.count >= MAX_CODE_REQUESTS) {
        return res.status(429).json({
            error: "Слишком много попыток. Подождите 10 минут"
        });
    }

    limit.count++;
    rateLimitStore.set(employeeId, limit);

    try {
        // Отправка письма в 1С может занимать дольше обычного, поэтому таймаут увеличен.
        const data = await call1C("/auth/code", "POST", {
            employeeId: Number(employeeId)
        }, AUTH_CODE_TIMEOUT_MS);

        res.json({
            ok: true,
            expiresIn: Number(data.expiresIn) || 300
        });
    } catch (error) {
        console.error("1С /auth/code:", error.message, error.cause?.code || error.cause?.name || "");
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
    const attempt = getLimitEntry(verifyLimitStore, employeeId, now);

    if (attempt.count >= MAX_CODE_VERIFY_ATTEMPTS) {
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

        // Доверяем только корректному ID: если 1С вернула что-то другое, остаётся исходный.
        const verifiedId = parseEmployeeId(data.employeeId) || employeeId;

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

/* ==================== 7. ПРОКСИ-РОУТЫ К 1С ==================== */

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

        const arrayBuffer = await response.arrayBuffer();
        if (!arrayBuffer.byteLength || arrayBuffer.byteLength > IMAGE_MAX_BYTES) {
            return res.status(404).end();
        }

        const buffer = Buffer.from(arrayBuffer);

        // Пропускаем только настоящие image/*-типы, иначе подставляем image/jpeg.
        const rawContentType = (response.headers.get("content-type") || "")
            .split(";")[0]
            .trim()
            .toLowerCase();
        const contentType = /^image\/[a-z0-9.+-]+$/.test(rawContentType)
            ? rawContentType
            : "image/jpeg";

        setImageCache(rawCode, {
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

app.post("/api/orders", requireAuth, async (req, res) => {
    const location = sanitizeControlChars(req.body?.location).slice(0, MAX_ORDER_LOCATION_LENGTH);
    const comment = sanitizeControlChars(req.body?.comment).slice(0, MAX_ORDER_COMMENT_LENGTH);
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

    // Оставляем от позиции только код и целое количество в допустимых пределах.
    const normalizedItems = items.map(item => ({
        code: sanitizeControlChars(item?.code).slice(0, MAX_ORDER_ITEM_CODE_LENGTH),
        qty: Math.trunc(Number(item?.qty))
    }));

    if (normalizedItems.some(item => !item.code || !Number.isFinite(item.qty) || item.qty < 1 || item.qty > 99)) {
        return res.status(400).json({ error: "Некорректный состав заказа" });
    }

    try {
        const order = await call1C("/orders", "POST", {
            employeeId: sanitizeControlChars(req.employeeId),
            location,
            comment,
            items: normalizedItems
        });
        res.json(order);
    } catch (error) {
        console.error("1С /orders:", error.message);
        sendOneCError(res, error, "Не удалось оформить заказ");
    }
});

// Неизвестные /api-маршруты отвечают JSON, а не HTML-страницей Express.
app.use("/api", (req, res) => {
    res.status(404).json({ error: "Маршрут не найден" });
});

// Последний обработчик ошибок: не отдаём клиенту стек и внутренние детали.
app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);

    const status = Number.isInteger(err?.status) && err.status >= 400 && err.status < 500
        ? err.status
        : 500;

    if (status >= 500) {
        console.error("Необработанная ошибка сервера:", err);
    }

    const message = status === 500
        ? "Внутренняя ошибка сервера"
        : status === 413
            ? "Запрос слишком большой"
            : "Некорректный запрос";

    res.status(status).json({ error: message });
});

/* ==================== 8. ЗАПУСК ==================== */

app.listen(PORT, () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
});