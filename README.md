# Fyndelis

E-posta merkezli iş başvurusu takip uygulaması. **Find Your Next.**

Mevcut özellikler: davetli Google girişi, salt okunur Gmail bağlantısı, elle tarama, kural tabanlı sınıflandırma, belirsiz iletileri mevcut başvuruyla ilişkilendirme/yok sayma, manuel başvuru yönetimi ve hesap silme. Periyodik senkronizasyon ve hatırlatmalar henüz yok.

## Gereksinimler

- Node.js 22.12 veya ustu
- npm 10 veya üstü

## Kurulum

```powershell
npm install
```

Web ortam örneğini kopyalayın:

```powershell
Copy-Item .env.example .env.local
```

API için `apps/api/.dev.vars` dosyasını oluşturun; bu dosyayı repoya eklemeyin. Geliştirme sırasında gereken ayarlar: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REDIRECT_URI`, `SESSION_SECRET`, `DEV_ALLOWED_EMAILS` ve `APP_URL`. `SESSION_SECRET` için uzun ve rastgele bir değer kullanın. Üretimde bu değerleri Cloudflare Worker secrets olarak tanımlayın; OAuth callback URL'leri ve `APP_URL` HTTPS olmalıdır.

## Geliştirme

Web uygulaması ve API ayrı terminallerde çalışır:

```powershell
npm run dev:frontend
npm run dev:api
```

Vite, `/api` isteklerini `127.0.0.1:8787` adresindeki Wrangler Worker'a yönlendirir. Worker yerel D1 bağlantısını Wrangler ile açar. `/health` endpoint'i veritabanında salt okunur `SELECT 1` sorgusuyla bağlantıyı denetler.

## Kontroller

```powershell
npm run lint
npm run test:frontend
npm run test:worker
npm run build
```

Uzak ortama deploy etmeden önce `apps/api/wrangler.toml` içindeki D1 veritabanı kimliğini gerçek Cloudflare D1 kaydıyla değiştirin ve sırları Worker secrets olarak ekleyin. OAuth bilgileri ve kullanıcı verileri repoya dahil edilmemelidir. Güvenli oturum çerezleri HTTPS üzerinden sunulur.