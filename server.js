require("dotenv").config();

const express = require("express");
const path = require("node:path");
const crypto = require("node:crypto");
const fs = require("node:fs");
const Database = require("better-sqlite3");

const app = express();
const PORT = process.env.PORT || 3000;

// Google Sheets для книги
const GOOGLE_SHEETS_URL = process.env.GOOGLE_SHEETS_URL;
const GOOGLE_SHEETS_SECRET = process.env.GOOGLE_SHEETS_SECRET;

// Отдельная Google Sheets для открыток
const POSTCARD_GOOGLE_SHEETS_URL =
    process.env.POSTCARD_GOOGLE_SHEETS_URL;

const POSTCARD_GOOGLE_SHEETS_SECRET =
    process.env.POSTCARD_GOOGLE_SHEETS_SECRET;

// Отдельные таблицы электронного и аудиоиздания
const EBOOK_GOOGLE_SHEETS_URL = process.env.EBOOK_GOOGLE_SHEETS_URL;
const EBOOK_GOOGLE_SHEETS_SECRET = process.env.EBOOK_GOOGLE_SHEETS_SECRET;
const AUDIO_GOOGLE_SHEETS_URL = process.env.AUDIO_GOOGLE_SHEETS_URL;
const AUDIO_GOOGLE_SHEETS_SECRET = process.env.AUDIO_GOOGLE_SHEETS_SECRET;

// Отдельная таблица для книги «Шаг королевы»
const STEP_QUEEN_GOOGLE_SHEETS_URL =
    process.env.STEP_QUEEN_GOOGLE_SHEETS_URL;
const STEP_QUEEN_GOOGLE_SHEETS_SECRET =
    process.env.STEP_QUEEN_GOOGLE_SHEETS_SECRET;

const YOOKASSA_SHOP_ID = process.env.YOOKASSA_SHOP_ID;
const YOOKASSA_SECRET_KEY = process.env.YOOKASSA_SECRET_KEY;

const SITE_URL = (process.env.SITE_URL || "https://solooksshop.ru")
    .replace(/\/+$/, "");

const BOOK_AMOUNT = 1900;
const POSTCARD_AMOUNT = 250;
const EBOOK_AMOUNT = 1000; 
const AUDIO_AMOUNT = 1000;
const DIGITAL_BOOK_AMOUNT = 1000;
const STEP_QUEEN_AMOUNT = 1200;
const PAYMENT_TIME_MS = 15 * 60 * 1000;

// Версии документов. Меняй при публикации новой редакции.
const OFFER_VERSION = "2026-10-28";
const PERSONAL_DATA_CONSENT_VERSION = "2026-10-28";

const dbPath =
    process.env.DB_PATH || path.join(__dirname, "orders.db");

const db = new Database(dbPath);
db.pragma("journal_mode = WAL");

// ==========================================
// 1. ТАБЛИЦЫ SQLITE И МИГРАЦИЯ
// ==========================================

db.exec(`
    CREATE TABLE IF NOT EXISTS orders (
        order_id TEXT PRIMARY KEY,
        full_name TEXT NOT NULL,
        phone TEXT NOT NULL,
        city TEXT NOT NULL DEFAULT '',
        postcode TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        social TEXT,
        amount INTEGER NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        delivery_method TEXT NOT NULL DEFAULT '',
        payment_id TEXT,
        expires_at TEXT,
        google_sheets_sent INTEGER NOT NULL DEFAULT 0,

        offer_accepted INTEGER NOT NULL DEFAULT 0,
        personal_data_consent INTEGER NOT NULL DEFAULT 0,
        offer_version TEXT,
        consent_version TEXT,
        consented_at TEXT
    )
`);

db.exec(`
    CREATE TABLE IF NOT EXISTS digital_orders (
        order_id TEXT PRIMARY KEY,
        product_type TEXT NOT NULL,
        full_name TEXT NOT NULL,
        phone TEXT NOT NULL,
        email TEXT NOT NULL,
        social TEXT NOT NULL DEFAULT '',
        amount INTEGER NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payment_id TEXT,
        expires_at TEXT,
        google_sheets_sent INTEGER NOT NULL DEFAULT 0,
        offer_accepted INTEGER NOT NULL DEFAULT 0,
        personal_data_consent INTEGER NOT NULL DEFAULT 0,
        offer_version TEXT,
        consent_version TEXT,
        consented_at TEXT
    );

    CREATE TABLE IF NOT EXISTS postcard_orders (
        order_id TEXT PRIMARY KEY,
        phone TEXT NOT NULL,
        postal_address TEXT NOT NULL,
        postcard_number INTEGER NOT NULL DEFAULT 1,
        amount INTEGER NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payment_id TEXT,
        expires_at TEXT,
        google_sheets_sent INTEGER NOT NULL DEFAULT 0,

        offer_accepted INTEGER NOT NULL DEFAULT 0,
        personal_data_consent INTEGER NOT NULL DEFAULT 0,
        offer_version TEXT,
        consent_version TEXT,
        consented_at TEXT
    )
`);

// Заказы книги «Шаг королевы»
db.exec(`
    CREATE TABLE IF NOT EXISTS step_queen_orders (
        order_id TEXT PRIMARY KEY,
        full_name TEXT NOT NULL,
        phone TEXT NOT NULL,
        city TEXT NOT NULL DEFAULT '',
        delivery_method TEXT NOT NULL DEFAULT '',
        social TEXT,
        amount INTEGER NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payment_id TEXT,
        expires_at TEXT,
        google_sheets_sent INTEGER NOT NULL DEFAULT 0,

        offer_accepted INTEGER NOT NULL DEFAULT 0,
        personal_data_consent INTEGER NOT NULL DEFAULT 0,
        offer_version TEXT,
        consent_version TEXT,
        consented_at TEXT
    )
`);

function addMissingColumns(tableName, definitions) {
    // Имена таблиц здесь задаются только самим сервером.
    const columns = db.prepare(
        `PRAGMA table_info(${tableName})`
    ).all();

    const existing = new Set(
        columns.map(column => column.name)
    );

    for (const [name, definition] of definitions) {
        if (!existing.has(name)) {
            db.exec(
                `ALTER TABLE ${tableName} ADD COLUMN ${name} ${definition}`
            );
        }
    }
}

// Обновляем старую базу без удаления существующих заказов.
const orderColumns = [
    ["city", "TEXT NOT NULL DEFAULT ''"],
    ["delivery_method", "TEXT NOT NULL DEFAULT ''"],
    ["payment_id", "TEXT"],
    ["expires_at", "TEXT"],
    ["google_sheets_sent", "INTEGER NOT NULL DEFAULT 0"],
    ["offer_accepted", "INTEGER NOT NULL DEFAULT 0"],
    ["personal_data_consent", "INTEGER NOT NULL DEFAULT 0"],
    ["offer_version", "TEXT"],
    ["consent_version", "TEXT"],
    ["consented_at", "TEXT"]
];

addMissingColumns("orders", orderColumns);
addMissingColumns("step_queen_orders", orderColumns);

addMissingColumns("postcard_orders", [
    ["postcard_number", "INTEGER NOT NULL DEFAULT 1"],
    ["payment_id", "TEXT"],
    ["expires_at", "TEXT"],
    ["google_sheets_sent", "INTEGER NOT NULL DEFAULT 0"],
    ["offer_accepted", "INTEGER NOT NULL DEFAULT 0"],
    ["personal_data_consent", "INTEGER NOT NULL DEFAULT 0"],
    ["offer_version", "TEXT"],
    ["consent_version", "TEXT"],
    ["consented_at", "TEXT"]
]);

db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_payment_id
    ON orders(payment_id)
    WHERE payment_id IS NOT NULL
`);

db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_postcard_orders_payment_id
    ON postcard_orders(payment_id)
    WHERE payment_id IS NOT NULL
`);

db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_step_queen_orders_payment_id
    ON step_queen_orders(payment_id)
    WHERE payment_id IS NOT NULL
`);

// ==========================================
// 2. ПРОВЕРКА ЮРИДИЧЕСКИХ СОГЛАСИЙ
// ==========================================

// HTML-формы отправляют отмеченный checkbox как "on".
// JSON-форма может отправлять true.
// Не принимаем произвольные строки за согласие.
function checkboxIsAccepted(value) {
    return (
        value === true ||
        value === "true" ||
        value === "on" ||
        value === "1"
    );
}

function hasRequiredConsents(body) {
    return (
        checkboxIsAccepted(body?.offerAccepted) &&
        checkboxIsAccepted(body?.personalDataConsent)
    );
}

function consentError(res) {
    return res.status(400).json({
        error:
            "Для оформления заказа необходимо принять оферту " +
            "и отдельно дать согласие на обработку персональных данных.",
        message:
            "Для оформления заказа необходимо принять оферту " +
            "и отдельно дать согласие на обработку персональных данных."
    });
}

// ==========================================
// 3. EXPRESS
// ==========================================

app.use(express.json({ limit: "7mb" }));
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/status", (req, res) => {
    res.json({
        message: "Сервер работает!",
        database: "SQLite подключена",
        bookGoogleSheets:
            GOOGLE_SHEETS_URL && GOOGLE_SHEETS_SECRET
                ? "Настроена"
                : "Не настроена",
        postcardGoogleSheets:
            POSTCARD_GOOGLE_SHEETS_URL &&
            POSTCARD_GOOGLE_SHEETS_SECRET
                ? "Настроена"
                : "Не настроена",
        ebookGoogleSheets:
            EBOOK_GOOGLE_SHEETS_URL && EBOOK_GOOGLE_SHEETS_SECRET
                ? "Настроена" : "Не настроена",
        audioGoogleSheets:
            AUDIO_GOOGLE_SHEETS_URL && AUDIO_GOOGLE_SHEETS_SECRET
                ? "Настроена" : "Не настроена",
        stepQueenGoogleSheets:
            STEP_QUEEN_GOOGLE_SHEETS_URL && STEP_QUEEN_GOOGLE_SHEETS_SECRET
                ? "Настроена" : "Не настроена",
        payment:
            YOOKASSA_SHOP_ID && YOOKASSA_SECRET_KEY
                ? "Ключи ЮKassa настроены"
                : "Не настроены ключи ЮKassa"
    });
});

// ==========================================
// НОВОСТИ САЙТА И ЗАКРЫТАЯ АДМИНКА
// ==========================================
const NEWS_UPLOAD_DIR = path.join(__dirname, "public", "uploads", "news");
fs.mkdirSync(NEWS_UPLOAD_DIR, { recursive: true });
app.use("/uploads/news", express.static(NEWS_UPLOAD_DIR));

db.exec(`
    CREATE TABLE IF NOT EXISTS news (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        excerpt TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL,
        image TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'draft',
        published_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
`);

db.exec(`
CREATE TABLE IF NOT EXISTS promo_codes (
 id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL, product_type TEXT NOT NULL,
 original_amount INTEGER NOT NULL, sale_amount INTEGER NOT NULL, discount_amount INTEGER NOT NULL,
 max_uses INTEGER NOT NULL DEFAULT 1, used_count INTEGER NOT NULL DEFAULT 0,
 status TEXT NOT NULL DEFAULT 'active', reserved_order_id TEXT, reserved_until TEXT, used_order_id TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS promo_redemptions (
 order_id TEXT PRIMARY KEY, code TEXT NOT NULL, product_type TEXT NOT NULL, amount INTEGER NOT NULL,
 expires_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'reserved', created_at TEXT NOT NULL
);
`);
// Миграция лимита активаций для уже существующих промокодов.
const promoColumns = new Set(db.prepare("PRAGMA table_info(promo_codes)").all().map(column => column.name));
if (!promoColumns.has("max_uses")) {
    db.exec("ALTER TABLE promo_codes ADD COLUMN max_uses INTEGER NOT NULL DEFAULT 1");
}
if (!promoColumns.has("used_count")) {
    db.exec("ALTER TABLE promo_codes ADD COLUMN used_count INTEGER NOT NULL DEFAULT 0");
    db.exec("UPDATE promo_codes SET used_count = (SELECT COUNT(*) FROM promo_redemptions WHERE promo_redemptions.code = promo_codes.code AND promo_redemptions.product_type = promo_codes.product_type AND promo_redemptions.status = 'used')");
}
// Если база была создана со старым глобальным UNIQUE(code), перестраиваем
// таблицу без потери промокодов, истории и идентификаторов.
const hasGlobalPromoCodeUnique = db.prepare("PRAGMA index_list(promo_codes)").all().some(index => {
    if (!index.unique) return false;
    const columns = db.prepare(`PRAGMA index_info("${index.name.replace(/"/g, '""')}")`).all();
    return columns.length === 1 && columns[0].name === "code";
});
if (hasGlobalPromoCodeUnique) {
    db.transaction(() => {
        db.exec("ALTER TABLE promo_codes RENAME TO promo_codes_old_unique");
        db.exec(`
            CREATE TABLE promo_codes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                code TEXT NOT NULL,
                product_type TEXT NOT NULL,
                original_amount INTEGER NOT NULL,
                sale_amount INTEGER NOT NULL,
                discount_amount INTEGER NOT NULL,
                max_uses INTEGER NOT NULL DEFAULT 1,
                used_count INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'active',
                reserved_order_id TEXT,
                reserved_until TEXT,
                used_order_id TEXT,
                created_at TEXT NOT NULL
            )
        `);
        db.exec(`
            INSERT INTO promo_codes (
                id, code, product_type, original_amount, sale_amount, discount_amount,
                max_uses, used_count, status, reserved_order_id, reserved_until, used_order_id, created_at
            )
            SELECT
                id, code, product_type, original_amount, sale_amount, discount_amount,
                COALESCE(max_uses, 1), COALESCE(used_count, 0), status,
                reserved_order_id, reserved_until, used_order_id, created_at
            FROM promo_codes_old_unique
        `);
        db.exec("DROP TABLE promo_codes_old_unique");
    })();
}
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_promo_codes_code_product_type ON promo_codes(code, product_type)");
// Старые бронирования остаются в promo_redemptions, а код снова становится доступен.
db.exec("UPDATE promo_codes SET status = CASE WHEN used_count >= max_uses THEN 'used' ELSE 'active' END, reserved_order_id = NULL, reserved_until = NULL WHERE status = 'reserved'");

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || "";
const ADMIN_SESSION_MS = 7 * 24 * 60 * 60 * 1000;

function safeEqual(a, b) {
    const aa = Buffer.from(String(a));
    const bb = Buffer.from(String(b));
    return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}
function makeAdminToken() {
    const expires = Date.now() + ADMIN_SESSION_MS;
    const payload = String(expires);
    const signature = crypto.createHmac("sha256", ADMIN_SESSION_SECRET).update(payload).digest("hex");
    return `${payload}.${signature}`;
}
function isAdmin(req) {
    if (!ADMIN_PASSWORD || !ADMIN_SESSION_SECRET) return false;
    const token = req.headers.cookie?.split(";").map(x => x.trim()).find(x => x.startsWith("news_admin="))?.slice("news_admin=".length);
    if (!token) return false;
    const [expires, signature] = token.split(".");
    if (!expires || !signature || !/^\d+$/.test(expires) || Number(expires) < Date.now()) return false;
    const expected = crypto.createHmac("sha256", ADMIN_SESSION_SECRET).update(expires).digest("hex");
    return safeEqual(signature, expected);
}
function requireAdmin(req, res, next) {
    if (!isAdmin(req)) return res.status(401).json({ error: "Требуется вход в админку." });
    next();
}
const PROMO_PRODUCT_PRICES = { book: BOOK_AMOUNT, step_queen: STEP_QUEEN_AMOUNT };
function normalizePromoCode(value) { return String(value || "").trim().toUpperCase().replace(/\s+/g, ""); }
function getPromoForCheckout(code, productType) {
    const normalized = normalizePromoCode(code);
    if (!normalized) return null;
    const promo = db.prepare("SELECT * FROM promo_codes WHERE code=? AND product_type=?").get(normalized, productType);
    if (!promo || promo.status !== "active") {
        throw new Error("Промокод не найден, отключён или больше недоступен.");
    }
    if (promo.product_type !== productType) {
        throw new Error("Этот промокод предназначен для другой книги.");
    }
    if (promo.original_amount !== PROMO_PRODUCT_PRICES[productType]) {
        throw new Error("Промокод больше не соответствует актуальной цене книги.");
    }
    const usage = db.prepare("SELECT COUNT(*) AS total FROM promo_redemptions WHERE code = ? AND product_type = ? AND status IN ('reserved', 'used')").get(normalized, productType);
    if (usage.total >= promo.max_uses) {
        throw new Error("Лимит активаций этого промокода исчерпан.");
    }
    return promo;
}

const reservePromoCode = db.transaction((code, productType, orderId, expiresAt) => {
    const normalized = normalizePromoCode(code);
    if (!normalized) return null;
    const promo = getPromoForCheckout(normalized, productType);
    db.prepare("INSERT INTO promo_redemptions(order_id, code, product_type, amount, expires_at, status, created_at) VALUES (?, ?, ?, ?, ?, 'reserved', ?)")
        .run(orderId, normalized, productType, promo.sale_amount, expiresAt, new Date().toISOString());
    return promo;
});

function releasePromoReservation(orderId, status = "released") {
    db.prepare("UPDATE promo_redemptions SET status = ? WHERE order_id = ? AND status = 'reserved'").run(status, orderId);
}

function markPromoUsed(orderId) {
    const redemption = db.prepare("SELECT code, product_type FROM promo_redemptions WHERE order_id = ? AND status = 'reserved'").get(orderId);
    if (!redemption) return true;
    return db.transaction(() => {
        const promoUpdate = db.prepare("UPDATE promo_codes SET used_count = used_count + 1, status = CASE WHEN status = 'active' AND used_count + 1 >= max_uses THEN 'used' ELSE status END WHERE code = ? AND product_type = ?").run(redemption.code, redemption.product_type);
        if (promoUpdate.changes !== 1) return false;
        const redemptionUpdate = db.prepare("UPDATE promo_redemptions SET status = 'used' WHERE order_id = ? AND status = 'reserved'").run(orderId);
        return redemptionUpdate.changes === 1;
    })();
}
function slugify(value) {
    return String(value || "news").toLowerCase().trim()
        .replace(/ё/g, "e").replace(/[^a-zа-я0-9]+/gi, "-").replace(/^-+|-+$/g, "") || "news";
}
function publicNewsQuery() {
    return db.prepare(`SELECT id,title,slug,excerpt,image,published_at,created_at
        FROM news WHERE status='published' AND (published_at IS NULL OR published_at <= ?)
        ORDER BY COALESCE(published_at, created_at) DESC, id DESC`);
}

app.post("/api/admin/login", (req, res) => {
    if (!ADMIN_PASSWORD || !ADMIN_SESSION_SECRET) {
        return res.status(503).json({ error: "Админка не настроена. Добавьте ADMIN_PASSWORD и ADMIN_SESSION_SECRET в .env." });
    }
    if (!safeEqual(req.body?.password || "", ADMIN_PASSWORD)) {
        return res.status(401).json({ error: "Неверный пароль." });
    }
    res.setHeader("Set-Cookie", `news_admin=${makeAdminToken()}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${ADMIN_SESSION_MS / 1000}`);
    return res.json({ ok: true });
});
app.post("/api/admin/logout", (req, res) => {
    res.setHeader("Set-Cookie", "news_admin=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0");
    res.json({ ok: true });
});
app.get("/api/admin/check", requireAdmin, (req, res) => res.json({ ok: true }));
app.get("/api/admin/promo-codes", requireAdmin, (req, res) => {
    const items = db.prepare("SELECT promo_codes.*, (SELECT COUNT(*) FROM promo_redemptions WHERE promo_redemptions.code = promo_codes.code AND promo_redemptions.product_type = promo_codes.product_type AND promo_redemptions.status = 'reserved') AS reserved_count FROM promo_codes ORDER BY id DESC").all();
    res.json(items);
});
app.post("/api/admin/promo-codes", requireAdmin, (req,res)=>{
 const productType=String(req.body?.productType||"");
 const originalAmount=PROMO_PRODUCT_PRICES[productType];
 const saleAmount=Number(req.body?.saleAmount);
 const maxUses=Number(req.body?.maxUses);
 const mode=String(req.body?.mode||"auto");
 if(!originalAmount)return res.status(400).json({error:"Выберите одну из двух печатных книг."});
 if(!Number.isInteger(saleAmount)||saleAmount<1||saleAmount>=originalAmount)return res.status(400).json({error:`Цена по промокоду должна быть от 1 до ${originalAmount-1} ₽.`});
 if(!Number.isInteger(maxUses)||maxUses<1||maxUses>100000)return res.status(400).json({error:"Количество активаций должно быть целым числом от 1 до 100 000."});
 if(!["auto","manual"].includes(mode))return res.status(400).json({error:"Выберите способ создания промокода."});
 let code;
 if(mode==="manual"){
  code=normalizePromoCode(req.body?.code);
  if(!/^[A-ZА-ЯЁ0-9_-]{3,32}$/.test(code))return res.status(400).json({error:"Ручной промокод должен содержать от 3 до 32 символов: латинские или русские буквы, цифры, дефис или подчёркивание."});
  if(db.prepare("SELECT 1 FROM promo_codes WHERE code=? AND product_type=?").get(code,productType))return res.status(409).json({error:"Такой промокод уже создан для этой книги. Для другой книги этот же код использовать можно."});
 }else{
  for(let attempt=0;attempt<10;attempt++){
   const candidate="SOLO-"+crypto.randomBytes(4).toString("hex").toUpperCase();
   if(!db.prepare("SELECT 1 FROM promo_codes WHERE code=? AND product_type=?").get(candidate,productType)){code=candidate;break;}
  }
  if(!code)return res.status(500).json({error:"Не удалось сгенерировать уникальный промокод. Попробуйте ещё раз."});
 }
 try{
  db.prepare("INSERT INTO promo_codes(code,product_type,original_amount,sale_amount,discount_amount,max_uses,used_count,status,created_at) VALUES(?,?,?,?,?,?,0,'active',?)")
   .run(code,productType,originalAmount,saleAmount,originalAmount-saleAmount,maxUses,new Date().toISOString());
 }catch(error){
  if(error.code==="SQLITE_CONSTRAINT_UNIQUE")return res.status(409).json({error:"Такой промокод уже создан для этой книги. Для другой книги этот же код использовать можно."});
  throw error;
 }
 res.status(201).json({code,productType,originalAmount,saleAmount,discountAmount:originalAmount-saleAmount,maxUses});
});
app.post("/api/admin/promo-codes/:id/disable",requireAdmin,(req,res)=>{
 const result=db.prepare("UPDATE promo_codes SET status='disabled' WHERE id=? AND status='active'").run(Number(req.params.id));
 if(!result.changes)return res.status(409).json({error:"Промокод уже использован или отключён."});
 res.json({ok:true});
});
app.get("/api/promo/validate",(req,res)=>{
 try{
  const productType=String(req.query.productType||"");
  if(!PROMO_PRODUCT_PRICES[productType])return res.status(400).json({error:"Неизвестная книга."});
  const promo=getPromoForCheckout(req.query.code,productType);
  if(!promo)return res.json({valid:false,message:"Введите промокод."});
  res.json({valid:true,originalAmount:promo.original_amount,amount:promo.sale_amount,discount:promo.discount_amount});
 }catch(error){res.status(400).json({valid:false,error:error.message});}
});
app.get("/api/admin/news", requireAdmin, (req, res) => {
    res.json(db.prepare("SELECT * FROM news ORDER BY updated_at DESC, id DESC").all());
});
app.post("/api/admin/news", requireAdmin, (req, res) => {
    const { title, excerpt = "", content, image = "", status = "draft", publishedAt = "" } = req.body || {};
    if (!String(title || "").trim() || !String(content || "").trim()) return res.status(400).json({ error: "Заполните заголовок и текст новости." });
    const now = new Date().toISOString();
    let slug = slugify(title);
    if (db.prepare("SELECT id FROM news WHERE slug=?").get(slug)) slug += "-" + Date.now().toString(36);
    const result = db.prepare(`INSERT INTO news(title,slug,excerpt,content,image,status,published_at,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?)`).run(String(title).trim(), slug, String(excerpt), String(content).trim(), String(image), status === "published" ? "published" : "draft", publishedAt || (status === "published" ? now : null), now, now);
    res.status(201).json({ id: result.lastInsertRowid, slug });
});
app.put("/api/admin/news/:id", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const old = db.prepare("SELECT * FROM news WHERE id=?").get(id);
    if (!old) return res.sendStatus(404);
    const b = req.body || {};
    const title = String(b.title ?? old.title).trim();
    const content = String(b.content ?? old.content).trim();
    if (!title || !content) return res.status(400).json({ error: "Заголовок и текст обязательны." });
    const status = b.status === "published" ? "published" : "draft";
    const publishedAt = b.publishedAt !== undefined ? (b.publishedAt || null) : old.published_at;
    db.prepare(`UPDATE news SET title=?,excerpt=?,content=?,image=?,status=?,published_at=?,updated_at=? WHERE id=?`)
        .run(title, String(b.excerpt ?? old.excerpt), content, String(b.image ?? old.image), status, publishedAt || (status === "published" ? new Date().toISOString() : null), new Date().toISOString(), id);
    res.json({ ok: true });
});
app.delete("/api/admin/news/:id", requireAdmin, (req, res) => {
    const item = db.prepare("SELECT image FROM news WHERE id=?").get(Number(req.params.id));
    if (!item) return res.sendStatus(404);
    db.prepare("DELETE FROM news WHERE id=?").run(Number(req.params.id));
    if (item.image?.startsWith("/uploads/news/")) {
        const file = path.join(NEWS_UPLOAD_DIR, path.basename(item.image));
        try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch {}
    }
    res.json({ ok: true });
});
app.post("/api/admin/upload", requireAdmin, (req, res) => {
    const data = String(req.body?.data || "");
    const match = data.match(/^data:image\/(jpeg|png|webp|gif);base64,([a-z0-9+/=]+)$/i);
    if (!match) return res.status(400).json({ error: "Поддерживаются JPG, PNG, WEBP и GIF." });
    const buffer = Buffer.from(match[2], "base64");
    if (!buffer.length || buffer.length > 5 * 1024 * 1024) return res.status(413).json({ error: "Фото должно быть не больше 5 МБ." });
    const ext = match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase();
    const filename = `${crypto.randomUUID()}.${ext}`;
    fs.writeFileSync(path.join(NEWS_UPLOAD_DIR, filename), buffer, { flag: "wx" });
    res.status(201).json({ url: `/uploads/news/${filename}` });
});
app.get("/api/news", (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 0, 0), 100);
    let rows = publicNewsQuery().all(new Date().toISOString());
    if (limit) rows = rows.slice(0, limit);
    res.json(rows);
});
app.get("/api/news/:slug", (req, res) => {
    const row = db.prepare(`SELECT * FROM news WHERE slug=? AND status='published'
        AND (published_at IS NULL OR published_at <= ?)`).get(req.params.slug, new Date().toISOString());
    if (!row) return res.sendStatus(404);
    res.json(row);
});
app.get("/news", (req, res) => res.sendFile(path.join(__dirname, "public", "news.html")));
app.get("/news/:slug", (req, res) => res.redirect(301, `/news?post=${encodeURIComponent(req.params.slug)}`));
app.get("/admin", (req, res) => res.sendFile(path.join(__dirname, "public", "admin.html")));

// ==========================================
// 4. API ЮKASSA
// ==========================================

async function yookassaRequest(url, options = {}) {
    if (!YOOKASSA_SHOP_ID || !YOOKASSA_SECRET_KEY) {
        throw new Error("Не настроены ключи ЮKassa в .env");
    }

    const auth = Buffer.from(
        `${YOOKASSA_SHOP_ID}:${YOOKASSA_SECRET_KEY}`
    ).toString("base64");

    const response = await fetch(
        `https://api.yookassa.ru/v3${url}`,
        {
            ...options,
            headers: {
                Authorization: `Basic ${auth}`,
                ...(options.headers || {})
            },
            signal: AbortSignal.timeout(15000)
        }
    );

    const text = await response.text();
    let result;

    try {
        result = JSON.parse(text);
    } catch {
        throw new Error("ЮKassa вернула непонятный ответ.");
    }

    if (!response.ok) {
        console.error("Ошибка ЮKassa:", response.status, result);
        throw new Error(`Ошибка ЮKassa: HTTP ${response.status}`);
    }

    return result;
}

// ==========================================
// 5. SQLITE: ЗАПРОСЫ
// ==========================================

// Книга
const saveBookOrder = db.prepare(`
    INSERT INTO orders (
        order_id,
        full_name,
        phone,
        city,
        postcode,
        address,
        social,
        amount,
        status,
        created_at,
        delivery_method,
        expires_at,
        offer_accepted,
        personal_data_consent,
        offer_version,
        consent_version,
        consented_at
    )
    VALUES (
        @orderId,
        @fullName,
        @phone,
        @city,
        '',
        '',
        @social,
        @amount,
        @status,
        @createdAt,
        @deliveryMethod,
        @expiresAt,
        @offerAccepted,
        @personalDataConsent,
        @offerVersion,
        @consentVersion,
        @consentedAt
    )
`);

const updateBookPayment = db.prepare(`
    UPDATE orders
    SET payment_id = ?
    WHERE order_id = ?
`);

const findBookOrder = db.prepare(`
    SELECT * FROM orders WHERE order_id = ?
`);

const findBookOrderByPayment = db.prepare(`
    SELECT * FROM orders WHERE payment_id = ?
`);

// Открытки
const savePostcardOrder = db.prepare(`
    INSERT INTO postcard_orders (
        order_id,
        phone,
        postal_address,
        postcard_number,
        amount,
        status,
        created_at,
        expires_at,
        offer_accepted,
        personal_data_consent,
        offer_version,
        consent_version,
        consented_at
    )
    VALUES (
        @orderId,
        @phone,
        @postalAddress,
        @postcardNumber,
        @amount,
        @status,
        @createdAt,
        @expiresAt,
        @offerAccepted,
        @personalDataConsent,
        @offerVersion,
        @consentVersion,
        @consentedAt
    )
`);

const updatePostcardPayment = db.prepare(`
    UPDATE postcard_orders
    SET payment_id = ?
    WHERE order_id = ?
`);

const findPostcardOrder = db.prepare(`
    SELECT * FROM postcard_orders WHERE order_id = ?
`);

const findPostcardOrderByPayment = db.prepare(`
    SELECT * FROM postcard_orders WHERE payment_id = ?
`);

// Книга «Шаг королевы»
const saveStepQueenOrder = db.prepare(`
    INSERT INTO step_queen_orders (
        order_id,
        full_name,
        phone,
        city,
        delivery_method,
        social,
        amount,
        status,
        created_at,
        expires_at,
        offer_accepted,
        personal_data_consent,
        offer_version,
        consent_version,
        consented_at
    )
    VALUES (
        @orderId,
        @fullName,
        @phone,
        @city,
        @deliveryMethod,
        @social,
        @amount,
        @status,
        @createdAt,
        @expiresAt,
        @offerAccepted,
        @personalDataConsent,
        @offerVersion,
        @consentVersion,
        @consentedAt
    )
`);

const updateStepQueenPayment = db.prepare(`
    UPDATE step_queen_orders
    SET payment_id = ?
    WHERE order_id = ?
`);

const findStepQueenOrder = db.prepare(`
    SELECT * FROM step_queen_orders WHERE order_id = ?
`);

const findStepQueenOrderByPayment = db.prepare(`
    SELECT * FROM step_queen_orders WHERE payment_id = ?
`);

const saveDigitalOrder = db.prepare(`
    INSERT INTO digital_orders (
        order_id, product_type, full_name, phone, email, social,
        amount, status, created_at, expires_at, offer_accepted,
        personal_data_consent, offer_version, consent_version, consented_at
    ) VALUES (
        @orderId, @productType, @fullName, @phone, @email, @social,
        @amount, @status, @createdAt, @expiresAt, 1, 1,
        @offerVersion, @consentVersion, @consentedAt
    )
`);

const findDigitalOrder = db.prepare(`
    SELECT * FROM digital_orders WHERE order_id = ?
`);

// ==========================================
// 6. GOOGLE SHEETS
// ==========================================

async function postToGoogleSheets(url, secret, payload) {
    if (!url || !secret) {
        throw new Error(
            "Google Sheets для этого типа заказа не настроена."
        );
    }

    const response = await fetch(url, {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            ...payload,
            secret
        }),
        signal: AbortSignal.timeout(20000)
    });

    const text = await response.text();

    console.log("Google Sheets HTTP:", response.status);
    console.log("Google Sheets ответ:", text.slice(0, 500));

    let result;

    try {
        result = JSON.parse(text);
    } catch {
        throw new Error(
            `Google Sheets вернула не JSON. HTTP ${response.status}`
        );
    }

    if (!response.ok || result.ok !== true) {
        throw new Error(
            `Google Sheets HTTP ${response.status}: ${
                result.error || "неизвестная ошибка"
            }`
        );
    }

    return result;
}

async function sendBookToGoogleSheets(order) {
    return postToGoogleSheets(
        GOOGLE_SHEETS_URL,
        GOOGLE_SHEETS_SECRET,
        {
            orderType: "book",
            orderId: order.order_id,
            fullName: order.full_name,
            phone: order.phone,
            city: order.city || "",
            deliveryMethod: order.delivery_method,
            postcode: order.postcode || "",
            address: order.address || "",
            social: order.social || "",
            amount: order.amount,
            status: "paid",
            createdAt: order.created_at
        }
    );
}

async function sendPostcardToGoogleSheets(order) {
    return postToGoogleSheets(
        POSTCARD_GOOGLE_SHEETS_URL,
        POSTCARD_GOOGLE_SHEETS_SECRET,
        {
            orderType: "postcard",
            orderId: order.order_id,
            phone: order.phone,
            postalAddress: order.postal_address,
            postcardNumber: order.postcard_number,
            amount: order.amount,
            status: "paid",
            createdAt: order.created_at
        }
    );
}

async function sendStepQueenToGoogleSheets(order) {
    return postToGoogleSheets(
        STEP_QUEEN_GOOGLE_SHEETS_URL,
        STEP_QUEEN_GOOGLE_SHEETS_SECRET,
        {
            orderType: "step_queen",
            orderId: order.order_id,
            fullName: order.full_name,
            phone: order.phone,
            city: order.city || "",
            deliveryMethod: order.delivery_method || "",
            social: order.social || "",
            amount: order.amount,
            status: "paid",
            createdAt: order.created_at
        }
    );
}

async function sendDigitalOrderToGoogleSheets(order) {
    const isEbook = order.product_type === "ebook";
    return postToGoogleSheets(
        isEbook ? EBOOK_GOOGLE_SHEETS_URL : AUDIO_GOOGLE_SHEETS_URL,
        isEbook ? EBOOK_GOOGLE_SHEETS_SECRET : AUDIO_GOOGLE_SHEETS_SECRET,
        {
            orderType: order.product_type,
            orderId: order.order_id,
            fullName: order.full_name,
            phone: order.phone,
            email: order.email,
            social: order.social || "",
            amount: order.amount,
            status: "paid",
            createdAt: order.created_at
        }
    );
}

// ==========================================
// 7. ПОВТОРНАЯ ОТПРАВКА ОПЛАЧЕННЫХ ЗАКАЗОВ
// ==========================================

async function sendPaidOrdersToSheets() {
    const books = db.prepare(`
        SELECT * FROM orders
        WHERE status = 'paid' AND google_sheets_sent = 0
    `).all();

    const postcards = db.prepare(`
        SELECT * FROM postcard_orders
        WHERE status = 'paid' AND google_sheets_sent = 0
    `).all();

    const stepQueenOrders = db.prepare(`
        SELECT * FROM step_queen_orders
        WHERE status = 'paid' AND google_sheets_sent = 0
    `).all();

    const digitalOrders = db.prepare(`
        SELECT * FROM digital_orders
        WHERE status = 'paid' AND google_sheets_sent = 0
    `).all();

    for (const order of books) {
        try {
            await sendBookToGoogleSheets(order);

            db.prepare(`
                UPDATE orders
                SET google_sheets_sent = 1
                WHERE order_id = ? AND status = 'paid'
            `).run(order.order_id);

            console.log(
                "Заказ книги отправлен в Google:",
                order.order_id
            );
        } catch (error) {
            console.error(
                "Ошибка отправки книги в Google:",
                error.message
            );
        }
    }

    for (const order of postcards) {
        try {
            await sendPostcardToGoogleSheets(order);

            db.prepare(`
                UPDATE postcard_orders
                SET google_sheets_sent = 1
                WHERE order_id = ? AND status = 'paid'
            `).run(order.order_id);

            console.log(
                "Заказ открытки отправлен в отдельную таблицу:",
                order.order_id
            );
        } catch (error) {
            console.error(
                "Ошибка отправки открытки в Google:",
                error.message
            );
        }
    }

    // «Шаг королевы» — если отдельная таблица не настроена, пропускаем без спама в логах.
    if (STEP_QUEEN_GOOGLE_SHEETS_URL && STEP_QUEEN_GOOGLE_SHEETS_SECRET) {
        for (const order of stepQueenOrders) {
            try {
                await sendStepQueenToGoogleSheets(order);

                db.prepare(`
                    UPDATE step_queen_orders
                    SET google_sheets_sent = 1
                    WHERE order_id = ? AND status = 'paid'
                `).run(order.order_id);

                console.log(
                    "Заказ «Шаг королевы» отправлен в Google:",
                    order.order_id
                );
            } catch (error) {
                console.error(
                    "Ошибка отправки «Шаг королевы» в Google:",
                    error.message
                );
            }
        }
    }

    for (const order of digitalOrders) {
        try {
            await sendDigitalOrderToGoogleSheets(order);
            db.prepare(`
                UPDATE digital_orders
                SET google_sheets_sent = 1
                WHERE order_id = ? AND status = 'paid'
            `).run(order.order_id);
            console.log("Цифровой заказ отправлен в Google:", order.order_id);
        } catch (error) {
            console.error("Ошибка отправки цифрового заказа:", error.message);
        }
    }
}

// ==========================================
// 8. ИСТЕЧЕНИЕ СРОКА ОПЛАТЫ
// ==========================================

function expireUnpaidOrders() {
    const now = new Date().toISOString();

    const books = db.prepare(`
        UPDATE orders
        SET status = 'expired'
        WHERE status = 'pending'
          AND expires_at IS NOT NULL
          AND expires_at <= ?
    `).run(now);

    const postcards = db.prepare(`
        UPDATE postcard_orders
        SET status = 'expired'
        WHERE status = 'pending'
          AND expires_at IS NOT NULL
          AND expires_at <= ?
    `).run(now);

    const stepQueen = db.prepare(`
        UPDATE step_queen_orders
        SET status = 'expired'
        WHERE status = 'pending'
          AND expires_at IS NOT NULL
          AND expires_at <= ?
    `).run(now);

    const digital = db.prepare(`
        UPDATE digital_orders
        SET status = 'expired'
        WHERE status = 'pending'
          AND expires_at IS NOT NULL
          AND expires_at <= ?
    `).run(now);
    const expiredPromos=db.prepare("SELECT order_id FROM promo_redemptions WHERE status='reserved' AND expires_at<=?").all(now);
    for(const item of expiredPromos)releasePromoReservation(item.order_id,"expired");

    const total =
        books.changes +
        postcards.changes +
        stepQueen.changes +
        digital.changes;

    if (total > 0) {
        console.log("Истёк срок оплаты заказов:", total);
    }
}

// ==========================================
// 9. СОЗДАНИЕ ЗАКАЗА КНИГИ — 1200 ₽
// ==========================================

app.post("/api/create-order", async (req, res) => {
    const {
        fullName,
        phone,
        city,
        deliveryMethod,
        social
    } = req.body || {};

    // Проверяем согласия на стороне сервера.
    if (!hasRequiredConsents(req.body)) {
        return consentError(res);
    }

    if (
        typeof fullName !== "string" || !fullName.trim() ||
        typeof phone !== "string" || !phone.trim() ||
        typeof city !== "string" || !city.trim() ||
        typeof deliveryMethod !== "string" ||
        !deliveryMethod.trim() ||
        (social !== undefined && typeof social !== "string")
    ) {
        return res.status(400).json({
            message:
                "Заполни ФИО, телефон, город и способ доставки."
        });
    }

    if (
        fullName.trim().length > 200 ||
        phone.trim().length > 50 ||
        city.trim().length > 100 ||
        deliveryMethod.trim().length > 200 ||
        (typeof social === "string" && social.length > 500)
    ) {
        return res.status(400).json({
            message: "Некоторые поля слишком длинные."
        });
    }

    if (!YOOKASSA_SHOP_ID || !YOOKASSA_SECRET_KEY) {
        return res.status(503).json({
            message: "Оплата временно недоступна. Попробуй позже."
        });
    }

    const now = new Date();
    const orderId=crypto.randomUUID();
    const expiresAt=new Date(now.getTime()+PAYMENT_TIME_MS).toISOString();
    let promo=null;
    try{promo=reservePromoCode(req.body?.promoCode,"book",orderId,expiresAt);}
    catch(error){return res.status(400).json({message:error.message});}
    const order = {
        orderId: orderId,
        fullName: fullName.trim(),
        phone: phone.trim(),
        city: city.trim(),
        deliveryMethod: deliveryMethod.trim(),
        social: typeof social === "string" ? social.trim() : "",
        amount: promo ? promo.sale_amount : BOOK_AMOUNT,
        status: "pending",
        createdAt: now.toISOString(),
        expiresAt: expiresAt,

        offerAccepted: 1,
        personalDataConsent: 1,
        offerVersion: OFFER_VERSION,
        consentVersion: PERSONAL_DATA_CONSENT_VERSION,
        consentedAt: now.toISOString()
    };

    try {
        saveBookOrder.run(order);

        const payment = await yookassaRequest("/payments", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Idempotence-Key": order.orderId
            },
            body: JSON.stringify({
                amount: {
                    value: order.amount.toFixed(2),
                    currency: "RUB"
                },
                capture: true,
                confirmation: {
                    type: "redirect",
                    return_url: `${SITE_URL}/book-ural.html?payment=return`
                },
                description:
                    `Предзаказ книги. Заказ ${order.orderId}`,
                metadata: {
                    order_id: order.orderId,
                    order_type: "book"
                }
            })
        });

        if (
            !payment.id ||
            !payment.confirmation ||
            !payment.confirmation.confirmation_url
        ) {
            throw new Error(
                "ЮKassa не вернула ссылку для оплаты."
            );
        }

        updateBookPayment.run(payment.id, order.orderId);

        console.log("Создан заказ книги:", order.orderId);
        console.log("Город:", order.city);
        console.log("Создан платёж:", payment.id);
        console.log(
            "Согласия записаны для заказа книги:",
            order.orderId,
            order.consentedAt
        );

        return res.status(201).json({
            orderId: order.orderId,
            amount: order.amount,
            status: "pending",
            paymentUrl: payment.confirmation.confirmation_url,
            expiresAt: order.expiresAt,
            message:
                "Заказ создан. Оплатите его в течение 15 минут."
        });
    } catch (error) {
        console.error(
            "Ошибка создания заказа книги:",
            error.message
        );

        db.prepare(`
            UPDATE orders
            SET status = 'payment_error'
            WHERE order_id = ? AND status = 'pending'
        `).run(order.orderId);
        releasePromoReservation(order.orderId,"payment_error");

        return res.status(502).json({
            message:
                "Не удалось создать платёж. Попробуй позже."
        });
    }
});

// ==========================================
// 10. СОЗДАНИЕ ЗАКАЗА ОТКРЫТКИ — 250 ₽
// ==========================================

app.post("/api/postcard/create-payment", async (req, res) => {
    const { phone, postalAddress, postcardNumber } = req.body || {};

    // Проверяем согласия на стороне сервера.
    if (!hasRequiredConsents(req.body)) {
        return consentError(res);
    }

    if (
        !Number.isInteger(Number(postcardNumber)) ||
        Number(postcardNumber) < 1 || Number(postcardNumber) > 6
    ) {
        return res.status(400).json({
            error: "Укажи номер открытки от 1 до 6."
        });
    }

    if (
        typeof phone !== "string" || !phone.trim() ||
        typeof postalAddress !== "string" ||
        !postalAddress.trim()
    ) {
        return res.status(400).json({
            error:
                "Укажи номер телефона и адрес почтового отделения."
        });
    }

    const cleanPhone = phone.trim();
    const cleanAddress = postalAddress.trim();
    const digits = cleanPhone.replace(/\D/g, "");

    if (digits.length < 10 || digits.length > 15) {
        return res.status(400).json({
            error: "Проверь номер телефона."
        });
    }

    if (
        cleanPhone.length > 50 ||
        cleanAddress.length > 1000 ||
        cleanAddress.length < 5
    ) {
        return res.status(400).json({
            error:
                "Проверь телефон и адрес почтового отделения."
        });
    }

    if (
        !YOOKASSA_SHOP_ID ||
        !YOOKASSA_SECRET_KEY ||
        !POSTCARD_GOOGLE_SHEETS_URL ||
        !POSTCARD_GOOGLE_SHEETS_SECRET
    ) {
        return res.status(503).json({
            error:
                "Оплата или таблица открыток не настроена на сервере."
        });
    }

    const now = new Date();

    const order = {
        orderId: crypto.randomUUID(),
        phone: cleanPhone,
        postalAddress: cleanAddress,
        postcardNumber: Number(postcardNumber),
        amount: POSTCARD_AMOUNT,
        status: "pending",
        createdAt: now.toISOString(),
        expiresAt: new Date(
            now.getTime() + PAYMENT_TIME_MS
        ).toISOString(),

        offerAccepted: 1,
        personalDataConsent: 1,
        offerVersion: OFFER_VERSION,
        consentVersion: PERSONAL_DATA_CONSENT_VERSION,
        consentedAt: now.toISOString()
    };

    try {
        savePostcardOrder.run(order);

        const payment = await yookassaRequest("/payments", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Idempotence-Key": order.orderId
            },
            body: JSON.stringify({
                amount: {
                    value: POSTCARD_AMOUNT.toFixed(2),
                    currency: "RUB"
                },
                capture: true,
                confirmation: {
                    type: "redirect",
                    return_url:
                        `${SITE_URL}/?postcard_payment=return`
                },
                description:
                    `Открытка № ${order.postcardNumber}. Заказ ${order.orderId}`,
                metadata: {
                    order_id: order.orderId,
                    order_type: "postcard"
                }
            })
        });

        if (
            !payment.id ||
            !payment.confirmation ||
            !payment.confirmation.confirmation_url
        ) {
            throw new Error(
                "ЮKassa не вернула ссылку для оплаты."
            );
        }

        updatePostcardPayment.run(
            payment.id,
            order.orderId
        );

        console.log(
            "Создан заказ открытки:",
            order.orderId
        );
        console.log(
            "Создан платёж открытки:",
            payment.id
        );
        console.log(
            "Согласия записаны для заказа открытки:",
            order.orderId,
            order.consentedAt
        );

        return res.status(201).json({
            orderId: order.orderId,
            amount: order.amount,
            status: "pending",
            paymentUrl: payment.confirmation.confirmation_url,
            expiresAt: order.expiresAt,
            message:
                "Заказ создан. Оплатите его в течение 15 минут."
        });
    } catch (error) {
        console.error(
            "Ошибка создания заказа открытки:",
            error.message
        );

        db.prepare(`
            UPDATE postcard_orders
            SET status = 'payment_error'
            WHERE order_id = ? AND status = 'pending'
        `).run(order.orderId);

        return res.status(502).json({
            error:
                "Не удалось создать платёж. Попробуй позже."
        });
    }
});

// ==========================================
// 10.1 СОЗДАНИЕ ЗАКАЗА КНИГИ «ШАГ КОРОЛЕВЫ» — 1200 ₽
// ==========================================

app.post("/api/step-queen/create-order", async (req, res) => {
    const {
        fullName,
        phone,
        city,
        deliveryMethod,
        social
    } = req.body || {};

    if (!hasRequiredConsents(req.body)) {
        return consentError(res);
    }

    if (
        typeof fullName !== "string" || !fullName.trim() ||
        typeof phone !== "string" || !phone.trim() ||
        typeof city !== "string" || !city.trim() ||
        typeof deliveryMethod !== "string" ||
        !deliveryMethod.trim() ||
        (social !== undefined && typeof social !== "string")
    ) {
        return res.status(400).json({
            message:
                "Заполни ФИО, телефон, город и способ доставки."
        });
    }

    if (
        fullName.trim().length > 200 ||
        phone.trim().length > 50 ||
        city.trim().length > 100 ||
        deliveryMethod.trim().length > 200 ||
        (typeof social === "string" && social.length > 500)
    ) {
        return res.status(400).json({
            message: "Некоторые поля слишком длинные."
        });
    }

    if (!YOOKASSA_SHOP_ID || !YOOKASSA_SECRET_KEY) {
        return res.status(503).json({
            message: "Оплата временно недоступна. Попробуй позже."
        });
    }

    const now = new Date();
    const orderId=crypto.randomUUID();
    const expiresAt=new Date(now.getTime()+PAYMENT_TIME_MS).toISOString();
    let promo=null;
    try{promo=reservePromoCode(req.body?.promoCode,"step_queen",orderId,expiresAt);}
    catch(error){return res.status(400).json({message:error.message});}

    const order = {
        orderId: orderId,
        fullName: fullName.trim(),
        phone: phone.trim(),
        city: city.trim(),
        deliveryMethod: deliveryMethod.trim(),
        social: typeof social === "string" ? social.trim() : "",
        amount: promo ? promo.sale_amount : STEP_QUEEN_AMOUNT,
        status: "pending",
        createdAt: now.toISOString(),
        expiresAt: expiresAt,

        offerAccepted: 1,
        personalDataConsent: 1,
        offerVersion: OFFER_VERSION,
        consentVersion: PERSONAL_DATA_CONSENT_VERSION,
        consentedAt: now.toISOString()
    };

    try {
        saveStepQueenOrder.run(order);

        const payment = await yookassaRequest("/payments", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Idempotence-Key": order.orderId
            },
            body: JSON.stringify({
                amount: {
                    value: order.amount.toFixed(2),
                    currency: "RUB"
                },
                capture: true,
                confirmation: {
                    type: "redirect",
                    return_url:
                        `${SITE_URL}/book-step-queen.html?payment=return`
                },
                description:
                    `Предзаказ книги «Шаг королевы». Заказ ${order.orderId}`,
                metadata: {
                    order_id: order.orderId,
                    order_type: "step_queen"
                }
            })
        });

        if (
            !payment.id ||
            !payment.confirmation ||
            !payment.confirmation.confirmation_url
        ) {
            throw new Error(
                "ЮKassa не вернула ссылку для оплаты."
            );
        }

        updateStepQueenPayment.run(payment.id, order.orderId);

        console.log("Создан заказ «Шаг королевы»:", order.orderId);
        console.log("Создан платёж:", payment.id);
        console.log(
            "Согласия записаны для «Шаг королевы»:",
            order.orderId,
            order.consentedAt
        );

        return res.status(201).json({
            orderId: order.orderId,
            amount: order.amount,
            status: "pending",
            paymentUrl: payment.confirmation.confirmation_url,
            expiresAt: order.expiresAt,
            message:
                "Заказ создан. Оплатите его в течение 15 минут."
        });
    } catch (error) {
        console.error(
            "Ошибка создания заказа «Шаг королевы»:",
            error.message
        );

        db.prepare(`
            UPDATE step_queen_orders
            SET status = 'payment_error'
            WHERE order_id = ? AND status = 'pending'
        `).run(order.orderId);
        releasePromoReservation(order.orderId,"payment_error");

        return res.status(502).json({
            message:
                "Не удалось создать платёж. Попробуй позже."
        });
    }
});

// ==========================================
// ЦИФРОВЫЕ ВЕРСИИ: PDF И АУДИО — 700 ₽
// ==========================================

async function createDigitalPayment(req, res, productType) {
    const { fullName, phone, email, social } = req.body || {};

    if (!hasRequiredConsents(req.body)) return consentError(res);

    // Проверяем каждое поле отдельно, чтобы клиент получил точную причину отказа.
    const fieldErrors = {};

    if (typeof fullName !== "string" || !fullName.trim()) {
        fieldErrors.fullName = "Сервер не получил ФИО. Обновите страницу и введите ФИО заново.";
    } else if (fullName.trim().length < 5 || fullName.trim().length > 200) {
        fieldErrors.fullName = "ФИО должно содержать от 5 до 200 символов.";
    }

    if (typeof phone !== "string" || !phone.trim()) {
        fieldErrors.phone = "Сервер не получил номер телефона. Введите телефон заново.";
    } else {
        const phoneDigits = phone.replace(/\D/g, "");
        if (phoneDigits.length < 10 || phoneDigits.length > 15) {
            fieldErrors.phone = "Телефон должен содержать от 10 до 15 цифр.";
        }
    }

    if (typeof email !== "string" || !email.trim()) {
        fieldErrors.email = "Сервер не получил адрес электронной почты.";
    } else if (email.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        fieldErrors.email = "Сервер считает адрес электронной почты некорректным. Проверьте формат name@example.com.";
    }

    if (social !== undefined && typeof social !== "string") {
        fieldErrors.social = "Поле соцсети передано в неверном формате. Очистите его и попробуйте снова.";
    } else if (typeof social === "string" && social.length > 500) {
        fieldErrors.social = "Ссылка или имя пользователя в соцсети слишком длинные (максимум 500 символов).";
    }

    if (Object.keys(fieldErrors).length > 0) {
        console.warn("Отклонён цифровой заказ: ошибка проверки полей", {
            productType,
            fields: Object.keys(fieldErrors),
            receivedTypes: {
                fullName: typeof fullName,
                phone: typeof phone,
                email: typeof email,
                social: typeof social
            }
        });
        return res.status(400).json({
            error: Object.values(fieldErrors).join(" "),
            fieldErrors
        });
    }

    if (
        fullName.trim().length > 200 || phone.trim().length > 50 ||
        email.trim().length > 254 ||
        (typeof social === "string" && social.length > 500)
    ) {
        return res.status(400).json({ error: "Некоторые поля слишком длинные." });
    }

    const sheetReady = productType === "ebook"
        ? EBOOK_GOOGLE_SHEETS_URL && EBOOK_GOOGLE_SHEETS_SECRET
        : AUDIO_GOOGLE_SHEETS_URL && AUDIO_GOOGLE_SHEETS_SECRET;

    if (!YOOKASSA_SHOP_ID || !YOOKASSA_SECRET_KEY || !sheetReady) {
        return res.status(503).json({
            error: "Оплата или таблица этого цифрового издания ещё не настроена."
        });
    }

    const now = new Date();
    const order = {
        orderId: crypto.randomUUID(),
        productType,
        fullName: fullName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        social: typeof social === "string" ? social.trim() : "",
        amount: DIGITAL_BOOK_AMOUNT,
        status: "pending",
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + PAYMENT_TIME_MS).toISOString(),
        offerVersion: OFFER_VERSION,
        consentVersion: PERSONAL_DATA_CONSENT_VERSION,
        consentedAt: now.toISOString()
    };

    try {
        saveDigitalOrder.run(order);
        const label = productType === "ebook" ? "Электронная книга PDF" : "Аудиокнига";
        const payment = await yookassaRequest("/payments", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Idempotence-Key": order.orderId
            },
            body: JSON.stringify({
                amount: { value: DIGITAL_BOOK_AMOUNT.toFixed(2), currency: "RUB" },
                capture: true,
                confirmation: {
                    type: "redirect",
                    return_url: `${SITE_URL}/book-ural.html?digital_payment=return`
                },
                description: `${label}. Заказ ${order.orderId}`,
                metadata: { order_id: order.orderId, order_type: productType }
            })
        });

        if (!payment.id || !payment.confirmation?.confirmation_url) {
            throw new Error("ЮKassa не вернула ссылку для оплаты.");
        }

        db.prepare("UPDATE digital_orders SET payment_id = ? WHERE order_id = ?")
            .run(payment.id, order.orderId);

        return res.status(201).json({
            orderId: order.orderId,
            amount: order.amount,
            paymentUrl: payment.confirmation.confirmation_url,
            expiresAt: order.expiresAt,
            message: "Заказ создан. Оплатите его в течение 15 минут."
        });
    } catch (error) {
        console.error("Ошибка цифрового заказа:", error.message);
        db.prepare("UPDATE digital_orders SET status = 'payment_error' WHERE order_id = ?")
            .run(order.orderId);
        return res.status(502).json({ error: "Не удалось создать платёж. Попробуй позже." });
    }
}

app.post("/api/ebook/create-payment", (req, res) =>
    createDigitalPayment(req, res, "ebook")
);

app.post("/api/audio/create-payment", (req, res) =>
    createDigitalPayment(req, res, "audio")
);

// ==========================================
// 11. УВЕДОМЛЕНИЯ ЮKASSA
// ==========================================

app.post("/api/yookassa-webhook", async (req, res) => {
    try {
        const notification = req.body || {};
        const paymentId = notification.object?.id;

        if (!paymentId) {
            return res.sendStatus(200);
        }

        // Получаем реальное состояние платежа от ЮKassa.
        const payment = await yookassaRequest(
            `/payments/${encodeURIComponent(paymentId)}`
        );

        if (
            payment.status !== "succeeded" ||
            payment.paid !== true
        ) {
            return res.sendStatus(200);
        }

        const orderId = payment.metadata?.order_id;
        const orderType = payment.metadata?.order_type;

        if (
            !orderId ||
            !["book", "postcard", "ebook", "audio", "step_queen"].includes(orderType)
        ) {
            console.error(
                "Нет корректных метаданных платежа:",
                paymentId
            );
            return res.sendStatus(200);
        }

        let order;

        if (orderType === "postcard") {
            order = findPostcardOrder.get(orderId);
        } else if (orderType === "ebook" || orderType === "audio") {
            order = findDigitalOrder.get(orderId);
        } else if (orderType === "step_queen") {
            order = findStepQueenOrder.get(orderId);
        } else {
            order = findBookOrder.get(orderId);
        }

        if (!order) {
            console.error("Заказ не найден:", orderId);
            return res.sendStatus(200);
        }

        const paidAmount = Math.round(
            Number(payment.amount?.value) * 100
        );

        const expectedAmount = order.amount * 100;

        if (
            order.payment_id !== paymentId ||
            paidAmount !== expectedAmount
        ) {
            console.error(
                "Не совпали ID или сумма платежа:",
                paymentId
            );
            return res.sendStatus(200);
        }

        const promoRedemption=db.prepare("SELECT status FROM promo_redemptions WHERE order_id=?").get(orderId);
        if(promoRedemption&&promoRedemption.status!=="reserved")return res.sendStatus(200);
        // Обновляем только заказ с проверенным платежом.
        if (orderType === "postcard") {
            db.prepare(`
                UPDATE postcard_orders
                SET status = 'paid'
                WHERE order_id = ?
                  AND payment_id = ?
                  AND status != 'paid'
            `).run(orderId, paymentId);
        } else if (orderType === "ebook" || orderType === "audio") {
            db.prepare(`
                UPDATE digital_orders
                SET status = 'paid'
                WHERE order_id = ? AND payment_id = ? AND status != 'paid'
            `).run(orderId, paymentId);
        } else if (orderType === "step_queen") {
            db.prepare(`
                UPDATE step_queen_orders
                SET status = 'paid'
                WHERE order_id = ? AND payment_id = ? AND status != 'paid'
            `).run(orderId, paymentId);
        } else {
            db.prepare(`
                UPDATE orders
                SET status = 'paid'
                WHERE order_id = ?
                  AND payment_id = ?
                  AND status != 'paid'
            `).run(orderId, paymentId);
        }

        if(!markPromoUsed(orderId)){
            console.error("Не удалось подтвердить использование промокода:",orderId);
            return res.sendStatus(200);
        }
        console.log(
            `Оплата подтверждена (${orderType}):`,
            orderId
        );

        await sendPaidOrdersToSheets();

        return res.sendStatus(200);
    } catch (error) {
        console.error(
            "Ошибка обработки уведомления ЮKassa:",
            error.message
        );

        return res.sendStatus(500);
    }
});

// ==========================================
// 12. ФОНОВЫЕ ЗАДАЧИ
// ==========================================

expireUnpaidOrders();

sendPaidOrdersToSheets().catch(error => {
    console.error(
        "Стартовая отправка в Google:",
        error.message
    );
});

const expiryTimer = setInterval(
    expireUnpaidOrders,
    30000
);

const sheetsTimer = setInterval(() => {
    sendPaidOrdersToSheets().catch(error => {
        console.error(
            "Ошибка фоновой отправки:",
            error.message
        );
    });
}, 60000);

// ==========================================
// 13. ЗАПУСК И ЗАВЕРШЕНИЕ
// ==========================================

const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Сайт запущен на порту ${PORT}`);
});

function shutdown() {
    clearInterval(expiryTimer);
    clearInterval(sheetsTimer);

    server.close(() => {
        db.close();
        process.exit(0);
    });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);