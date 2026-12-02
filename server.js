import dotenv from "dotenv";

dotenv.config({ path: ".env.local" });

import crypto from "crypto";
import express from "express";
import { createCanvas } from "canvas";

const app = express();

const CAPTCHA_TTL_MS = 2 * 60 * 1000;
const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const captchaStore = new Map();

setInterval(() => {
    const now = Date.now();
    for (const [id, item] of captchaStore.entries()) {
        if (item.expiresAt <= now) {
            captchaStore.delete(id);
        }
    }
}, 30 * 1000);

function generateCode(length = 5) {
    let result = "";
    for (let i = 0; i < length; i++) {
        result += CHARS[crypto.randomInt(0, CHARS.length)];
    }
    return result;
}

function renderCaptchaImage(code) {
    const width = 180;
    const height = 56;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#18181c";
    ctx.fillRect(0, 0, width, height);

    for (let i = 0; i < 160; i++) {
        ctx.fillStyle = `rgba(255, 255, 255, ${0.08 + Math.random() * 0.25})`;
        ctx.fillRect(Math.random() * width, Math.random() * height, 2, 2);
    }

    for (let i = 0; i < 5; i++) {
        ctx.strokeStyle = `rgba(${100 + Math.random() * 140}, ${140 + Math.random() * 100}, 220, 0.45)`;
        ctx.lineWidth = 1.2 + Math.random() * 1.2;
        ctx.beginPath();
        ctx.moveTo(Math.random() * width, Math.random() * height);
        ctx.bezierCurveTo(
            Math.random() * width,
            Math.random() * height,
            Math.random() * width,
            Math.random() * height,
            Math.random() * width,
            Math.random() * height
        );
        ctx.stroke();
    }

    const step = width / (code.length + 1);
    for (let i = 0; i < code.length; i++) {
        const x = step * (i + 1) + (Math.random() * 6 - 3);
        const y = height / 2 + 8 + (Math.random() * 6 - 3);

        ctx.save();
        ctx.translate(x, y);
        ctx.rotate((Math.random() - 0.5) * 0.45);
        ctx.font = "bold 26px monospace";
        ctx.fillStyle = i % 2 === 0 ? "#ffffff" : "#8fd3c8";
        ctx.textAlign = "center";
        ctx.fillText(code[i], 0, 0);
        ctx.restore();
    }

    return canvas.toDataURL("image/png");
}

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

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`Captcha server listening on http://0.0.0.0:${PORT}`);
});
